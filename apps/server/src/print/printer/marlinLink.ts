// The TCP link to a Marlin printer behind a serial-to-network bridge, and Marlin's flow control: one command in
// flight at a time, the next written only after its `ok`. `busy:` lines keep a slow command alive; numbered lines are
// kept so a `Resend` can be answered; emergency commands are written at once, past the queue.

import { Socket } from 'node:net';
import { gcodeCommand, numberedLine, parseMarlinLine, type MarlinReply } from '@jarvis/core/print';

/** Commands that may legitimately take minutes: homing, levelling, heating waits, waiting for moves, dwells, pauses. */
const LONG = new Set(['G4', 'G28', 'G29', 'G33', 'G34', 'G35', 'M0', 'M1', 'M48', 'M109', 'M190', 'M191', 'M303', 'M400', 'M600']);

export interface SendOptions {
    /** Number and checksum the line (printing). */
    numbered?: boolean;
    /** Put it before the commands waiting (pause and cancel sequences). */
    front?: boolean;
    /** Keep it and its `ok` out of the console (polls, streamed lines). */
    quiet?: boolean;
}

export interface LinkOptions {
    host: string;
    port: number;
    /** Every line from the printer, read. `quiet` when it is the `ok` of a quiet command. */
    onLine: (line: string, reply: MarlinReply, quiet: boolean) => void;
    /** Every line written to the printer. */
    onSent: (line: string, quiet: boolean) => void;
    /** The link closed: null when closed on purpose, else why. Called once. */
    onClose: (error: string | null) => void;
    /** ms to wait for an `ok` (or a `busy:`) for most commands, and for long ones. */
    shortTimeout?: number;
    longTimeout?: number;
    connectTimeout?: number;
}

interface Queued {
    command: string;
    options: SendOptions;
    resolve: (lines: string[]) => void;
    reject: (error: Error) => void;
}

interface InFlight extends Queued {
    lines: string[];
    timeout: number;
}

/** A socket error's code (ECONNREFUSED ...), never its message: that names the address, which stays private. */
const reason = (error: Error & { code?: string }) => error.code ?? 'network error';

/** Numbered lines kept for resending. */
const HISTORY = 200;

export class MarlinLink {
    private socket: Socket;
    private buffer = '';
    private queue: Queued[] = [];
    private flight: InFlight | null = null;
    private timer: NodeJS.Timeout | null = null;
    private nextLine = 1;
    private history = new Map<number, string>();
    private resend: number[] = [];
    /** `ok`s still to come for commands written past the queue (M108). */
    private owed = 0;
    private owedTimer: NodeJS.Timeout | null = null;
    private ended = false;
    readonly shortTimeout: number;
    readonly longTimeout: number;

    private constructor(private options: LinkOptions, socket: Socket) {
        this.socket = socket;
        this.shortTimeout = options.shortTimeout ?? 20_000;
        this.longTimeout = options.longTimeout ?? 15 * 60_000;
        socket.setEncoding('latin1');
        socket.setNoDelay(true);
        socket.on('data', (chunk: string) => this.received(chunk));
        socket.on('error', (error) => this.end(`The link to the printer failed (${reason(error)})`));
        socket.on('close', () => this.end('The printer closed the link'));
    }

    /** Opens the socket; fails plainly when nothing answers. */
    static open(options: LinkOptions): Promise<MarlinLink> {
        return new Promise((resolve, reject) => {
            const socket = new Socket();
            const timeout = setTimeout(() => {
                socket.destroy();
                reject(new Error('The printer did not answer at that address'));
            }, options.connectTimeout ?? 5000);
            socket.once('error', (error) => {
                clearTimeout(timeout);
                socket.destroy();
                reject(new Error(`Could not reach the printer (${reason(error)})`));
            });
            socket.connect(options.port, options.host, () => {
                clearTimeout(timeout);
                socket.removeAllListeners('error');
                resolve(new MarlinLink(options, socket));
            });
        });
    }

    get closed(): boolean {
        return this.ended;
    }

    /** The command waiting for its `ok`, as written; null when none. */
    inFlight(): string | null {
        return this.flight?.command ?? null;
    }

    /** Commands waiting, the one in flight included. */
    pending(): number {
        return this.queue.length + (this.flight ? 1 : 0);
    }

    /** Is a command like this one waiting or in flight? */
    has(command: string): boolean {
        return this.flight?.command === command || this.queue.some((q) => q.command === command);
    }

    /** Queues a command; answers the lines the printer sent while it was in flight, its `ok` last. */
    send(command: string, options: SendOptions = {}): Promise<string[]> {
        return this.sendAll([[command, options]], !!options.front)[0];
    }

    /** Queues commands together, in this order, at the end or before the commands waiting. */
    sendAll(commands: [string, SendOptions][], front = false): Promise<string[]>[] {
        if (this.ended) {
            return commands.map(() => Promise.reject(new Error('The printer is not connected')));
        }
        const items: Queued[] = [];
        const promises = commands.map(([command, options]) => new Promise<string[]>((resolve, reject) => {
            items.push({ command, options, resolve, reject });
        }));
        if (front) {
            this.queue.unshift(...items);
        } else {
            this.queue.push(...items);
        }
        this.pump();
        return promises;
    }

    /** Starts numbering again: `N0 M110 N0`, the next numbered line is N1. */
    async resetNumbering(): Promise<void> {
        await this.send('M110 N0', { numbered: true });
    }

    /**
     * Writes a command at once, past the queue. M112 then drops everything waiting and closes the link (the printer
     * halts and needs a reset); others (M108, M410) are answered with an `ok` of their own, which is waited for
     * before the next command is written.
     */
    emergency(command: string): void {
        if (this.ended) {
            return;
        }
        this.write(command, false);
        if (gcodeCommand(command) === 'M112') {
            this.end('Emergency stop', true);
            return;
        }
        this.owed++;
        this.armOwed();
    }

    /** Closes the link on purpose; commands waiting fail. */
    close(): void {
        this.end(null);
    }

    private armOwed(): void {
        if (this.owedTimer) {
            clearTimeout(this.owedTimer);
        }
        // If the printer never answers the extra ok, carry on after a while rather than stall.
        this.owedTimer = setTimeout(() => {
            this.owed = 0;
            this.owedTimer = null;
            this.pump();
        }, this.shortTimeout);
    }

    private pump(): void {
        if (this.ended || this.flight || this.owed > 0) {
            return;
        }
        const next = this.queue.shift();
        if (!next) {
            return;
        }
        let text = next.command;
        if (next.options.numbered) {
            const isReset = /^M110\s+N0\b/i.test(next.command);
            const n = isReset ? 0 : this.nextLine;
            text = numberedLine(n, next.command);
            this.nextLine = n + 1;
            if (isReset) {
                this.history.clear();
            }
            this.history.set(n, text);
            this.history.delete(n - HISTORY);
        }
        const timeout = LONG.has(gcodeCommand(next.command)) ? this.longTimeout : this.shortTimeout;
        this.flight = { ...next, command: text, lines: [], timeout };
        this.write(text, !!next.options.quiet);
        this.arm();
    }

    private write(text: string, quiet: boolean): void {
        this.socket.write(`${text}\n`, 'latin1');
        this.options.onSent(text, quiet);
    }

    private arm(): void {
        if (this.timer) {
            clearTimeout(this.timer);
        }
        const flight = this.flight;
        if (!flight) {
            return;
        }
        this.timer = setTimeout(() => {
            this.end(`The printer did not answer "${flight.command}" within ${Math.round(flight.timeout / 1000)} s`);
        }, flight.timeout);
    }

    private received(chunk: string): void {
        this.buffer += chunk;
        let at: number;
        while ((at = this.buffer.indexOf('\n')) >= 0) {
            const line = this.buffer.slice(0, at).replace(/\r$/, '').trim();
            this.buffer = this.buffer.slice(at + 1);
            if (line) {
                this.handle(line);
            }
            if (this.ended) {
                return;
            }
        }
    }

    private handle(line: string): void {
        const reply = parseMarlinLine(line);
        const flight = this.flight;
        let quiet = false;
        flight?.lines.push(line);
        if (reply.kind === 'busy') {
            this.arm();
        } else if (reply.kind === 'resend') {
            const last = this.nextLine - 1;
            if (!this.history.has(reply.line) || reply.line > last) {
                this.options.onLine(line, reply, false);
                this.end(`The printer asked for line ${reply.line} again, which is not kept`);
                return;
            }
            this.resend = [];
            for (let n = reply.line; n <= last; n++) {
                this.resend.push(n);
            }
        } else if (reply.kind === 'ok') {
            if (this.resend.length) {
                // Marlin answers a Resend with an ok: that is the go-ahead to write the asked line again.
                const n = this.resend.shift()!;
                this.write(this.history.get(n)!, !!flight?.options.quiet);
                this.arm();
            } else if (flight) {
                quiet = !!flight.options.quiet;
                this.flight = null;
                if (this.timer) {
                    clearTimeout(this.timer);
                    this.timer = null;
                }
                this.options.onLine(line, reply, quiet);
                flight.resolve(flight.lines);
                this.pump();
                return;
            } else if (this.owed > 0) {
                this.owed--;
                if (!this.owed && this.owedTimer) {
                    clearTimeout(this.owedTimer);
                    this.owedTimer = null;
                }
                this.options.onLine(line, reply, false);
                this.pump();
                return;
            }
        }
        this.options.onLine(line, reply, quiet);
    }

    private end(error: string | null, emergency = false): void {
        if (this.ended) {
            return;
        }
        this.ended = true;
        for (const t of [this.timer, this.owedTimer]) {
            if (t) {
                clearTimeout(t);
            }
        }
        const failure = new Error(emergency ? 'Emergency stop: the command was not sent' : error ?? 'The link to the printer was closed');
        const waiting = [...(this.flight ? [this.flight] : []), ...this.queue];
        this.flight = null;
        this.queue = [];
        if (emergency) {
            // Let M112 leave before the socket goes.
            this.socket.end();
            setTimeout(() => this.socket.destroy(), 500).unref();
        } else {
            this.socket.destroy();
        }
        this.options.onClose(emergency ? null : error);
        for (const w of waiting) {
            w.reject(failure);
        }
    }
}
