// The one printer connected at a time: its state, the controls of the panel, and streaming a g-code file to it.
// Every command refuses plainly when the printer is not connected; moving, extruding, homing and levelling also wait
// until no print is running. Commands answer a promise that settles when the printer has acknowledged them; the
// routes answer at once and the web follows the state.

import { existsSync, readFileSync } from 'node:fs';
import {
    gcodeCommand, gcodeLinesToStream, gcodeParam, newPrinterState, PRINTER_CONSOLE_LINES, type MarlinReply, type PrinterConnection,
    type PrinterConsoleLine, type PrinterState, type TemperatureReport,
} from '@jarvis/core/print';
import { checkedAddress, checkedName, type PrinterConnectionStore } from './connectionStore.js';
import { MarlinLink, type LinkOptions, type SendOptions } from './marlinLink.js';

export type Axis = 'x' | 'y' | 'z';
const AXES: Axis[] = ['x', 'y', 'z'];

export const LIMITS = {
    nozzle: 300, bed: 120, jog: 1000, extrude: 200, feed: 30_000, extrudeFeed: 6000, speed: [10, 500], flow: [50, 200], babystep: 0.5,
} as const;

export interface PrinterServiceOptions {
    /** The path of a g-code file in the exports folder by name, null for a name that is not one. */
    gcodePath: (file: string) => string | null;
    store: PrinterConnectionStore;
    link?: Pick<LinkOptions, 'shortTimeout' | 'longTimeout' | 'connectTimeout'>;
    /** After opening: wait for this long a silence (a board that resets talks for a while), at most settleMax. */
    settle?: number;
    settleMax?: number;
    /** M105 every so often when the firmware does not report temperatures itself. */
    pollInterval?: number;
}

interface Run {
    file: string;
    lines: string[];
    index: number;
    startedAt: number;
    pausedAt: number | null;
    pausedTotal: number;
    state: 'printing' | 'paused' | 'finishing';
    pausing: { resolve: () => void; reject: (e: Error) => void }[] | null;
    cancel: boolean;
    wake: (() => void) | null;
    /** The file's modes, followed as it streams, so pause and resume leave them as the file had them. */
    extrusion: 'absolute' | 'relative';
    positioning: 'absolute' | 'relative';
    done: Promise<void>;
}

const fmt = (v: number) => String(Number(v.toFixed(4)));

function finite(value: unknown, what: string): number {
    const v = typeof value === 'string' && value.trim() ? Number(value) : value;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new Error(`Give ${what} as a number`);
    }
    return v;
}

function within(value: unknown, what: string, min: number, max: number, unit = ''): number {
    const v = finite(value, what);
    if (v < min || v > max) {
        throw new Error(`${what[0].toUpperCase()}${what.slice(1)} must be from ${min} to ${max}${unit}`);
    }
    return v;
}

const noop = () => { };

export class PrinterService {
    private state: PrinterState = newPrinterState();
    private link: MarlinLink | null = null;
    private run: Run | null = null;
    private homedAxes = new Set<Axis>();
    private poll: NodeJS.Timeout | null = null;
    private lastHeard = 0;
    private closing: 'emergency' | 'disconnect' | null = null;

    constructor(private options: PrinterServiceOptions) { }

    get connections(): PrinterConnectionStore {
        return this.options.store;
    }

    /** The state as the web shows it. */
    snapshot(): PrinterState {
        const s = this.state;
        const run = this.run;
        const print = run ? {
            file: run.file, line: run.index, lines: run.lines.length, percent: run.lines.length ? Math.floor((run.index / run.lines.length) * 1000) / 10 : 0,
            startedAt: run.startedAt, state: run.state, elapsed: (run.pausedAt ?? Date.now()) - run.startedAt - run.pausedTotal,
        } : null;
        return structuredClone({ ...s, homed: AXES.every((a) => this.homedAxes.has(a)), print });
    }

    consoleLines(): PrinterConsoleLine[] {
        return structuredClone(this.state.console);
    }

    // --- Connecting ------------------------------------------------------------------------------------------------

    async connect(target: { id?: unknown; host?: unknown; port?: unknown; name?: unknown }): Promise<PrinterState> {
        if (this.link || this.state.link === 'connecting') {
            throw new Error('A printer is already connected: disconnect it first');
        }
        let connection: PrinterConnection | { id: null; name: string; host: string; port: number };
        if (typeof target.id === 'string' && target.id) {
            connection = this.options.store.get(target.id);
        } else {
            connection = { id: null, name: checkedName(target.name), ...checkedAddress(target.host, target.port) };
        }
        const console = this.state.console;
        this.state = { ...newPrinterState(), console, link: 'connecting', connection: { ...connection } };
        this.homedAxes.clear();
        this.closing = null;
        this.note(`Connecting to ${connection.name}`);
        try {
            this.link = await MarlinLink.open({
                host: connection.host, port: connection.port, ...this.options.link,
                onLine: (line, reply, quiet) => this.heard(line, reply, quiet),
                onSent: (line, quiet) => this.sent(line, quiet),
                onClose: (error) => this.closed(error),
            });
        } catch (error) {
            this.fail(error instanceof Error ? error.message : String(error));
            throw error;
        }
        try {
            await this.settle();
            await this.link.send('M115');
            if (this.state.capabilities.AUTOREPORT_TEMP) {
                await this.link.send('M155 S2');
            } else {
                this.poll = setInterval(() => this.pollTemperatures(), this.options.pollInterval ?? 2000);
            }
            await this.link.send('M105', { quiet: true });
            await this.link.send('M114', { quiet: true });
        } catch (error) {
            // The link is closed and the state says why.
            throw new Error(this.state.message ?? (error instanceof Error ? error.message : String(error)));
        }
        this.state.link = 'connected';
        this.note(`Connected${this.state.firmware ? ` to ${this.state.firmware}` : ''}`);
        return this.snapshot();
    }

    /** Waits for the printer to fall quiet after the link opens (a `start` and its greeting, or nothing at all). */
    private async settle(): Promise<void> {
        const quiet = this.options.settle ?? 1000;
        const until = Date.now() + (this.options.settleMax ?? 5000);
        this.lastHeard = Date.now();
        while (this.link && !this.link.closed && Date.now() < until && Date.now() - this.lastHeard < quiet) {
            await new Promise((r) => setTimeout(r, 50));
        }
        if (!this.link || this.link.closed) {
            throw new Error(this.state.message ?? 'The printer closed the link');
        }
    }

    disconnect(): PrinterState {
        if (this.run) {
            throw new Error('A print is running: cancel it first, or use the emergency stop');
        }
        if (this.link) {
            this.closing = 'disconnect';
            this.link.close();
        } else {
            this.state.link = 'disconnected';
            this.state.message = null;
        }
        return this.snapshot();
    }

    /** M112 at once, past everything waiting; the link closes and the printer needs a reset. */
    emergencyStop(): PrinterState {
        const link = this.connected();
        this.closing = 'emergency';
        link.emergency('M112');
        return this.snapshot();
    }

    close(): void {
        if (this.link) {
            this.closing = 'disconnect';
            this.link.close();
        }
    }

    // --- Link events -----------------------------------------------------------------------------------------------

    private log(direction: PrinterConsoleLine['direction'], text: string): void {
        const lines = this.state.console;
        lines.push({ direction, text, at: Date.now() });
        if (lines.length > PRINTER_CONSOLE_LINES) {
            lines.splice(0, lines.length - PRINTER_CONSOLE_LINES);
        }
    }

    /** A line of the studio's own in the console. */
    private note(text: string): void {
        this.log('note', text);
    }

    private sent(line: string, quiet: boolean): void {
        if (!quiet) {
            this.log('sent', line);
        }
        this.observe(line);
    }

    /** What a command sent changes in the state. */
    private observe(line: string): void {
        const s = this.state;
        const command = gcodeCommand(line);
        const S = gcodeParam(line, 'S');
        const has = (letter: string) => new RegExp(`\\s${letter}`, 'i').test(` ${line.replace(/^N\d+\s+/, '').replace(/\*\d+$/, '')}`);
        switch (command) {
            case 'M82': s.extrusion = 'absolute'; break;
            case 'M83': s.extrusion = 'relative'; break;
            case 'M104': case 'M109': {
                const t = S ?? gcodeParam(line, 'R');
                if (t !== null) {
                    s.nozzle.target = t;
                }
                break;
            }
            case 'M140': case 'M190': {
                const t = S ?? gcodeParam(line, 'R');
                if (t !== null) {
                    s.bed.target = t;
                }
                break;
            }
            case 'M106': s.fan = Math.round(((S ?? 255) / 255) * 100); break;
            case 'M107': s.fan = 0; break;
            case 'M220': if (S !== null) s.speed = S; break;
            case 'M221': if (S !== null) s.flow = S; break;
            case 'M290': s.babystep = Number((s.babystep + (gcodeParam(line, 'Z') ?? 0)).toFixed(4)); break;
            case 'G28': {
                const named = AXES.filter((a) => has(a));
                for (const a of named.length ? named : AXES) {
                    this.homedAxes.add(a);
                }
                break;
            }
            case 'M18': case 'M84': {
                const named = AXES.filter((a) => has(a));
                // M84 S<seconds> only sets the idle time; M84 E alone leaves X, Y and Z on.
                if (!has('S') && (named.length || !has('E'))) {
                    for (const a of named.length ? named : AXES) {
                        this.homedAxes.delete(a);
                    }
                }
                break;
            }
        }
    }

    private temperatures(t: TemperatureReport): void {
        for (const key of ['nozzle', 'bed'] as const) {
            const v = t[key];
            if (v) {
                this.state[key].current = v.current;
                if (v.target !== null) {
                    this.state[key].target = v.target;
                }
            }
        }
    }

    private heard(line: string, reply: MarlinReply, quiet: boolean): void {
        this.lastHeard = Date.now();
        const s = this.state;
        const silent = quiet || reply.kind === 'temperature' || (reply.kind === 'busy' && this.run !== null);
        if (!silent) {
            this.log('received', line);
        }
        switch (reply.kind) {
            case 'ok':
                if (reply.temperatures) {
                    this.temperatures(reply.temperatures);
                }
                break;
            case 'temperature':
                this.temperatures(reply.temperatures);
                break;
            case 'position':
                s.position = { x: reply.x, y: reply.y, z: reply.z, e: reply.e };
                break;
            case 'firmware':
                s.firmware = reply.name || null;
                s.machine = reply.machine;
                s.firmwareFields = reply.fields;
                break;
            case 'capability':
                s.capabilities[reply.name] = reply.enabled;
                break;
            case 'error':
                if (reply.fatal) {
                    s.needsReset = true;
                    this.fail(`The printer stopped: ${reply.message}. Reset it (power or the reset button), then connect again`);
                    this.link?.close();
                }
                break;
            case 'start':
                if (s.link === 'connected') {
                    // A reset mid-session: line numbers, homing and anything in flight are lost.
                    this.fail('The printer restarted: connect again');
                    this.link?.close();
                }
                break;
            case 'action':
                this.action(reply.action);
                break;
        }
    }

    /** `//action:` lines: the printer (its screen, a filament sensor) asks the host. */
    private action(action: string): void {
        const run = this.run;
        if (action === 'pause' && run?.state === 'printing' && !run.pausing) {
            this.pause().catch(noop);
        } else if (action === 'resume' && run?.state === 'paused') {
            this.resume().catch(noop);
        } else if (action === 'cancel' && run) {
            this.cancel().catch(noop);
        } else if (action === 'disconnect' && this.link) {
            this.fail('The printer asked to disconnect');
            this.link.close();
        }
    }

    /** The link is gone: on purpose, or with an error. */
    private closed(error: string | null): void {
        if (this.poll) {
            clearInterval(this.poll);
            this.poll = null;
        }
        this.link = null;
        const run = this.run;
        if (this.closing === 'emergency') {
            this.state.needsReset = true;
            this.homedAxes.clear();
            this.fail('Emergency stop (M112): the printer is halted. Reset it (power or the reset button), then connect again');
        } else if (this.closing === 'disconnect' && !error) {
            this.state.link = 'disconnected';
            this.state.message = null;
            this.note('Disconnected');
        } else if (this.state.link !== 'error') {
            const reason = error ?? 'The link to the printer was closed';
            this.fail(run ? `${reason}, at line ${run.index} of ${run.lines.length}: the print is over` : reason);
        }
        this.closing = null;
        this.endRun(run, 'The print is over: the link to the printer is gone');
    }

    private fail(message: string): void {
        this.state.link = 'error';
        this.state.message = message;
        this.note(message);
        this.endRun(this.run, message);
    }

    private endRun(run: Run | null, reason: string): void {
        if (!run || this.run !== run) {
            return;
        }
        this.run = null;
        run.cancel = true;
        for (const p of run.pausing ?? []) {
            p.reject(new Error(reason));
        }
        run.pausing = null;
        run.wake?.();
    }

    private pollTemperatures(): void {
        const link = this.link;
        if (link && !link.closed && this.state.link === 'connected' && !link.has('M105')) {
            link.send('M105', { quiet: true }).catch(noop);
        }
    }

    // --- Controls --------------------------------------------------------------------------------------------------

    private connected(): MarlinLink {
        if (!this.link || this.link.closed || this.state.link !== 'connected') {
            throw new Error('The printer is not connected');
        }
        return this.link;
    }

    /** Connected and not printing: for moving, extruding, homing and levelling. */
    private idle(): MarlinLink {
        const link = this.connected();
        if (this.run) {
            throw new Error('A print is running: moving, extruding, homing and levelling wait until it is over');
        }
        return link;
    }

    /** Sends commands one after the other, kept together in the queue; settles when the last is acknowledged. */
    private async commands(link: MarlinLink, list: (string | [string, SendOptions])[], front = false): Promise<void> {
        const items = list.map((c) => (typeof c === 'string' ? [c, {}] as [string, SendOptions] : c));
        await Promise.all(link.sendAll(items, front));
    }

    jog(input: { axis?: unknown; distance?: unknown; feed?: unknown }): Promise<void> {
        const link = this.idle();
        const axis = String(input.axis ?? '').toLowerCase() as Axis;
        if (!AXES.includes(axis)) {
            throw new Error('Jog x, y or z');
        }
        const distance = within(input.distance, 'the distance', -LIMITS.jog, LIMITS.jog, ' mm');
        if (distance === 0) {
            throw new Error('Give a distance other than 0');
        }
        const feed = input.feed === undefined ? (axis === 'z' ? 600 : 3000) : within(input.feed, 'the feed', 0, LIMITS.feed, ' mm/min');
        if (feed <= 0) {
            throw new Error('Give a feed above 0');
        }
        return this.commands(link, ['G91', `G1 ${axis.toUpperCase()}${fmt(distance)} F${fmt(feed)}`, 'G90', ['M114', { quiet: true }]]);
    }

    home(input: { axes?: unknown } = {}): Promise<void> {
        const link = this.idle();
        const axes = input.axes ?? [];
        if (!Array.isArray(axes) || axes.some((a) => !AXES.includes(String(a).toLowerCase() as Axis))) {
            throw new Error('Home some of x, y and z, or leave the axes out for all');
        }
        const named = AXES.filter((a) => axes.map((x) => String(x).toLowerCase()).includes(a));
        const command = named.length && named.length < 3 ? `G28 ${named.map((a) => a.toUpperCase()).join(' ')}` : 'G28';
        return this.commands(link, [command, ['M114', { quiet: true }]]);
    }

    motorsOff(): Promise<void> {
        return this.commands(this.idle(), ['M84']);
    }

    temperature(input: { nozzle?: unknown; bed?: unknown }): Promise<void> {
        const link = this.connected();
        const list: string[] = [];
        if (input.nozzle !== undefined && input.nozzle !== null) {
            list.push(`M104 S${fmt(within(input.nozzle, 'the nozzle temperature', 0, LIMITS.nozzle, ' °C'))}`);
        }
        if (input.bed !== undefined && input.bed !== null) {
            list.push(`M140 S${fmt(within(input.bed, 'the bed temperature', 0, LIMITS.bed, ' °C'))}`);
        }
        if (!list.length) {
            throw new Error('Give the nozzle or bed temperature (0 turns it off)');
        }
        return this.commands(link, list);
    }

    coolDown(): Promise<void> {
        return this.commands(this.connected(), ['M104 S0', 'M140 S0', 'M107']);
    }

    fan(input: { percent?: unknown }): Promise<void> {
        const link = this.connected();
        const percent = within(input.percent, 'the fan speed', 0, 100, ' %');
        return this.commands(link, [percent === 0 ? 'M107' : `M106 S${Math.round((percent * 255) / 100)}`]);
    }

    /** Pushes filament (length above 0) or pulls it back (below 0), in relative extrusion. */
    extrude(input: { length?: unknown; feed?: unknown }): Promise<void> {
        const link = this.idle();
        const length = within(input.length, 'the length', -LIMITS.extrude, LIMITS.extrude, ' mm');
        if (length === 0) {
            throw new Error('Give a length other than 0');
        }
        const feed = input.feed === undefined ? 300 : within(input.feed, 'the feed', 0, LIMITS.extrudeFeed, ' mm/min');
        if (feed <= 0) {
            throw new Error('Give a feed above 0');
        }
        // Back to absolute only when it was known to be absolute; otherwise it stays relative (the state says so).
        const back = this.state.extrusion === 'absolute' ? ['M82'] : [];
        return this.commands(link, ['M83', `G1 E${fmt(length)} F${fmt(feed)}`, ...back]);
    }

    speed(input: { percent?: unknown }): Promise<void> {
        const link = this.connected();
        const v = within(input.percent, 'the speed', LIMITS.speed[0], LIMITS.speed[1], ' %');
        if (!Number.isInteger(v)) {
            throw new Error('Give the speed as a whole percent');
        }
        return this.commands(link, [`M220 S${v}`]);
    }

    flow(input: { percent?: unknown }): Promise<void> {
        const link = this.connected();
        const v = within(input.percent, 'the flow', LIMITS.flow[0], LIMITS.flow[1], ' %');
        if (!Number.isInteger(v)) {
            throw new Error('Give the flow as a whole percent');
        }
        return this.commands(link, [`M221 S${v}`]);
    }

    babystep(input: { z?: unknown }): Promise<void> {
        const link = this.connected();
        const z = within(input.z, 'the baby-step', -LIMITS.babystep, LIMITS.babystep, ' mm');
        if (z === 0) {
            throw new Error('Give a baby-step other than 0');
        }
        return this.commands(link, [`M290 Z${fmt(z)}`]);
    }

    /** Bed levelling (G29), homing first when not homed. */
    level(): Promise<void> {
        const link = this.idle();
        if (this.state.capabilities.AUTOLEVEL === false) {
            throw new Error('The printer\'s firmware has no automatic bed levelling (Cap:AUTOLEVEL:0)');
        }
        const homed = AXES.every((a) => this.homedAxes.has(a));
        return this.commands(link, [...(homed ? [] : ['G28']), 'G29', ['M114', { quiet: true }]]);
    }

    /** One line typed in the console. M112 is the emergency stop; M108 and M410 are written at once. */
    command(input: { line?: unknown }): Promise<string[]> {
        const link = this.connected();
        const line = typeof input.line === 'string' ? input.line.trim() : '';
        if (!line) {
            throw new Error('Type a command');
        }
        if (/[\r\n]/.test(line)) {
            throw new Error('Send one line at a time');
        }
        const command = gcodeCommand(line);
        if (command === 'M112') {
            this.emergencyStop();
            return Promise.resolve([]);
        }
        if (command === 'M108' || command === 'M410') {
            link.emergency(line);
            return Promise.resolve([]);
        }
        if (command === 'M110') {
            throw new Error('Line numbers are the studio\'s to set: M110 is not sent from the console');
        }
        return link.send(line);
    }

    // --- Printing --------------------------------------------------------------------------------------------------

    /** Streams a g-code file of the exports folder; settles when the print is over (done, cancelled or failed). */
    print(input: { file?: unknown }): Promise<void> {
        const link = this.connected();
        if (this.run) {
            throw new Error('A print is already running');
        }
        const file = typeof input.file === 'string' ? input.file : '';
        const path = this.options.gcodePath(file);
        if (!path || !existsSync(path)) {
            throw new Error('There is no g-code file of that name in the exports folder');
        }
        const lines = gcodeLinesToStream(readFileSync(path, 'utf8'));
        if (!lines.length) {
            throw new Error('The file has no g-code to print');
        }
        const run: Run = {
            file, lines, index: 0, startedAt: Date.now(), pausedAt: null, pausedTotal: 0, state: 'printing', pausing: null, cancel: false,
            wake: null, extrusion: this.state.extrusion ?? 'absolute', positioning: 'absolute', done: Promise.resolve(),
        };
        this.run = run;
        this.note(`Printing ${file} (${lines.length} lines)`);
        run.done = this.stream(link, run);
        return run.done;
    }

    /** The commands that put back the file's own modes after a pause or resume sequence. */
    private modes(run: Run): string[] {
        return [run.positioning === 'relative' ? 'G91' : 'G90', run.extrusion === 'relative' ? 'M83' : 'M82'];
    }

    private async stream(link: MarlinLink, run: Run): Promise<void> {
        const live = () => this.run === run && !link.closed;
        try {
            await link.resetNumbering();
            while (live()) {
                if (run.cancel) {
                    break;
                }
                if (run.pausing) {
                    // Retract and lift clear of the print (M83 first, so E moves relative whatever the file set).
                    await this.commands(link, ['M83', 'G91', 'G1 E-2 F1800', 'G1 Z5 F600', ...this.modes(run)], true);
                    run.state = 'paused';
                    run.pausedAt = Date.now();
                    const waiting = run.pausing;
                    run.pausing = null;
                    this.note('Paused');
                    waiting.forEach((p) => p.resolve());
                    await new Promise<void>((resolve) => {
                        run.wake = resolve;
                    });
                    run.wake = null;
                    continue;
                }
                if (run.index >= run.lines.length) {
                    break;
                }
                const line = run.lines[run.index];
                const command = gcodeCommand(line);
                if (command === 'M82' || command === 'M83') {
                    run.extrusion = command === 'M82' ? 'absolute' : 'relative';
                } else if (command === 'G90' || command === 'G91') {
                    run.positioning = command === 'G90' ? 'absolute' : 'relative';
                }
                await link.send(line, { numbered: true, quiet: true });
                run.index++;
            }
            if (!live()) {
                return;
            }
            if (!run.cancel) {
                run.state = 'finishing';
                await link.send('M400', { quiet: true });
            }
            if (!live()) {
                return;
            }
            if (run.cancel) {
                await this.commands(link, ['M104 S0', 'M140 S0', 'M107', 'M83', 'G91', 'G1 E-2 F1800', 'G1 Z10 F600', 'G90', 'M84 X Y E'], true);
                this.note(`The print of ${run.file} was cancelled at line ${run.index} of ${run.lines.length}`);
            } else {
                this.note(`The print of ${run.file} is done`);
            }
            this.run = null;
        } catch {
            // The link is gone; closed() has said why and ended the run.
            this.endRun(run, 'The print is over: the link to the printer is gone');
        }
    }

    private printing(): Run {
        this.connected();
        if (!this.run) {
            throw new Error('No print is running');
        }
        return this.run;
    }

    /** Stops feeding lines after the one in flight, then retracts and lifts; settles once paused. */
    pause(): Promise<void> {
        const run = this.printing();
        if (run.state === 'paused' || run.pausing) {
            throw new Error('The print is already paused');
        }
        if (run.state === 'finishing' || run.cancel) {
            throw new Error('The print is finishing: there is nothing left to pause');
        }
        return new Promise((resolve, reject) => {
            run.pausing = [{ resolve, reject }];
        });
    }

    /** Lowers and primes again, then goes on feeding lines. */
    async resume(): Promise<void> {
        const run = this.printing();
        if (run.state !== 'paused') {
            throw new Error('The print is not paused');
        }
        const link = this.connected();
        run.state = 'printing';
        const pausedAt = run.pausedAt ?? Date.now();
        try {
            await this.commands(link, ['M83', 'G91', 'G1 Z-5 F600', 'G1 E2 F1800', ...this.modes(run)], true);
        } finally {
            run.pausedTotal += Date.now() - pausedAt;
            run.pausedAt = null;
            this.note('Resumed');
            run.wake?.();
        }
    }

    /** Stops feeding lines, then turns the heaters and fan off, retracts, lifts and turns X, Y and E off. */
    cancel(): Promise<void> {
        const run = this.printing();
        if (run.cancel) {
            return run.done;
        }
        run.cancel = true;
        run.pausing?.forEach((p) => p.reject(new Error('The print was cancelled')));
        run.pausing = null;
        // A heating wait in flight would hold the cancel back until hot: M108 ends the wait.
        const flight = this.link?.inFlight() ?? '';
        if (['M109', 'M190', 'M191'].includes(gcodeCommand(flight))) {
            this.link?.emergency('M108');
        }
        run.wake?.();
        return run.done;
    }
}
