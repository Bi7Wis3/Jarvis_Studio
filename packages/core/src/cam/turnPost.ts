// NC output for the owner's lathe: GRBL 1.1g "L-Mega" lathe fork. Millimetres, X as a RADIUS from the spindle
// centre line, feeds in mm/min (no G95), no constant surface speed (G96), no cycles (G76, G8x), no M6, no
// tool-nose compensation in the control (it is in the toolpath). Threads are single G33 passes.
//
// G33 as the firmware copy reads it (grbl/gcode.c of grbl-L-Mega-edge): "G33 Z.. K.." with K the pitch in mm per
// revolution; an F word on a G33 line is refused; each G33 line waits for index pulses and starts in sync, so one
// pass is one line. G33 needs $40 (pulses per revolution) set and hard limits on.

import { noteComments } from './manager';
import { num, type CamTool } from './tools';
import type { TurnMachine, TurnPath, TurnPoint } from './turning';

export interface TurnPostHeader {
    program: string;
    comment?: string;
    /** The job's notes, written as comments at the top. */
    notes?: string;
    /** 1 is G54. */
    workOffset: number;
    machine?: TurnMachine;
    /** Seconds to wait after the spindle starts or changes speed. Default 2. */
    spindleDelay?: number;
}

export interface TurnPostOperation {
    name: string;
    tool: CamTool;
    path: TurnPath;
    /** The operation's notes, written as comments under its name. */
    notes?: string;
    /** Lines of manual NC steps that come before this operation. */
    before?: string[];
}

export interface TurnPostResult {
    code: string;
    warnings: string[];
    /** Estimated minutes: feeds and dwells, rapids (when the machine's rapid rates are known), threading sync waits. */
    minutes: { cutting: number; rapid: number; total: number };
}

const word = (v: number): string => {
    const s = v.toFixed(6).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
};

const comment = (s: string): string => `(${s.replace(/[()]/g, ' ').replace(/[^\x20-\x7e]/g, '?').trim().slice(0, 70)})`;

// G33 waits for this many index pulses (firmware config.h) before each pass.
const SYNC_REVOLUTIONS = 3;

/** G-code for the L-Mega lathe from operations with their lathe moves, in order. */
export function postLatheGrbl(header: TurnPostHeader, ops: TurnPostOperation[], tail: string[] = []): TurnPostResult {
    if (!ops.length) {
        throw new Error('There is no toolpath to post');
    }
    if (!Number.isInteger(header.workOffset) || header.workOffset < 0 || header.workOffset > 6) {
        throw new Error('GRBL has six work offsets: 1 to 6 (G54 to G59), or 0 to write none');
    }
    const delay = header.spindleDelay ?? 2;
    if (!(delay >= 0)) {
        throw new Error('The spindle delay must be 0 or more seconds');
    }
    const machine = header.machine;
    const warnings: string[] = [];
    const warn = (s: string) => {
        if (!warnings.includes(s)) {
            warnings.push(s);
        }
    };
    const threading = ops.some((o) => o.path.moves.some((m) => m.kind === 'thread'));
    const lines = ['%', comment(header.program)];
    if (header.comment) {
        lines.push(comment(header.comment));
    }
    lines.push(...noteComments(header.notes));
    const tools = new Map<number, string>();
    for (const { tool, path } of ops) {
        const n = num(tool.nc, 'number');
        const key = `${tool.type} ${JSON.stringify(tool.insert)} ${tool.unit}`;
        if (tools.has(n) && tools.get(n) !== key) {
            throw new Error(`Two different tools are both T${n}: give one another number`);
        }
        if (!tools.has(n)) {
            tools.set(n, key);
            const xMin = Math.min(...ops.filter((o) => num(o.tool.nc, 'number') === n).map((o) => o.path.minX), path.minX);
            lines.push(comment(`T${n} NOSE R=${word(num(tool.insert, 'corner-radius'))} - XMIN=${word(xMin)} - ${tool.type}`));
        }
    }
    lines.push(comment('X IS A RADIUS, X0 ON THE SPINDLE CENTRE LINE'));
    lines.push(comment('NOSE RADIUS COMPENSATION IS IN THE PATH: SET TOOLS ON THEIR TIP'));
    if (threading) {
        lines.push(comment('G33 Z.. K.. - K IS THE PITCH IN MM PER REV'));
        warn('Threads are written as G33 Z.. K.. with K the pitch in mm per revolution, as the L-Mega firmware copy reads it: check the flashed build does the same, with $40 set and hard limits on');
    }
    lines.push('G90 G94', 'G21');

    let tool: number | null = null;
    let spindle = '';
    let coolant = false;
    let cutting = 0;
    let rapid = 0;
    let rpm = 0;
    for (const op of ops) {
        const n = num(op.tool.nc, 'number');
        lines.push(...(op.before ?? []), comment(op.name), ...noteComments(op.notes));
        if (tool !== null && tool !== n) {
            lines.push('M5', 'M9', comment(`Change to T${n}, set its X and Z, then resume`), 'M0');
            spindle = '';
            rpm = 0;
            coolant = false;
            warn('The program stops at each tool change: change the tool and set its X and Z before resuming');
        }
        tool = n;
        const described = op.tool.description || op.tool.type;
        lines.push(comment(`T${n} ${described} NOSE R=${word(num(op.tool.insert, 'corner-radius'))}`));
        const turn = op.path.clockwise ? 'M3' : 'M4';
        let at: TurnPoint | null = null;
        let mode = '';
        let feed = '';
        const setSpeed = (s: number) => {
            const r = Math.round(s);
            if (machine && r > machine.maxRpm) {
                warn(`A spindle speed of ${r} rpm is above the machine's ${machine.maxRpm} rpm`);
            }
            if (r === rpm && spindle.endsWith(turn)) {
                return;
            }
            rpm = r;
            const line = spindle && spindle.endsWith(turn) ? `S${r}` : `S${r} ${turn}`;
            lines.push(line);
            spindle = `S${r} ${turn}`;
            if (delay > 0) {
                lines.push(`G4 P${word(delay)}`);
                cutting += delay / 60;
            }
            mode = '';
        };
        const first = op.path.moves.find((m) => m.kind === 'speed');
        if (!first) {
            throw new Error(`${op.name} has no spindle speed`);
        }
        setSpeed(first.rpm!);
        if (header.workOffset > 0) {
            lines.push(`G${53 + header.workOffset}`);
        }
        const wet = !!op.path.coolant && op.path.coolant !== 'disabled';
        if (wet !== coolant) {
            lines.push(wet ? 'M8' : 'M9');
            coolant = wet;
        }
        for (const m of op.path.moves) {
            if (m.kind === 'speed') {
                if (at) {
                    setSpeed(m.rpm!);
                }
                continue;
            }
            if (m.kind === 'dwell') {
                if (at && m.seconds! > 0) {
                    lines.push(`G4 P${word(m.seconds!)}`);
                    cutting += m.seconds! / 60;
                    mode = '';
                }
                continue;
            }
            if (!at) {
                // Out first, then along: the tool may start anywhere.
                lines.push(`G0 X${word(m.to.x)}`, `Z${word(m.to.z)}`);
                mode = 'G0';
                at = m.to;
                continue;
            }
            const from: TurnPoint = at;
            const length = Math.hypot(m.to.z - from.z, m.to.x - from.x);
            const axes = [['X', m.to.x, from.x], ['Z', m.to.z, from.z]]
                .filter(([, to, was]) => word(to as number) !== word(was as number)).map(([axis, to]) => `${axis}${word(to as number)}`);
            at = m.to;
            if (m.kind === 'thread') {
                if (machine?.maxThreadingRpm && rpm > machine.maxThreadingRpm) {
                    warn(`Threading at ${rpm} rpm is above the ${machine.maxThreadingRpm} rpm the spindle sync is trusted to`);
                }
                const lead = m.pitch!;
                if (machine?.maxFeed && lead * rpm > machine.maxFeed) {
                    warn(`A thread of ${word(lead)} mm lead at ${rpm} rpm needs ${word(lead * rpm)} mm/min, above the machine's ${machine.maxFeed} mm/min`);
                }
                lines.push(`G33 ${axes.join(' ')} K${word(lead)}`.replace(/\s+/g, ' '));
                mode = 'G33';
                // The F in force is not used by G33, but write it again on the next feed move to be plain.
                feed = '';
                cutting += length / (lead * rpm) + SYNC_REVOLUTIONS / rpm;
                continue;
            }
            if (!axes.length) {
                continue;
            }
            if (m.feed && m.kind !== 'rapid') {
                if (machine?.maxFeed && m.feed > machine.maxFeed) {
                    warn(`A feed of ${word(m.feed)} mm/min is above the machine's ${machine.maxFeed} mm/min`);
                }
                const f = word(m.feed);
                lines.push([mode === 'G1' ? '' : 'G1', ...axes, f !== feed ? `F${f}` : ''].filter(Boolean).join(' '));
                mode = 'G1';
                feed = f;
                cutting += length / m.feed;
            } else {
                lines.push([mode === 'G0' ? '' : 'G0', ...axes].filter(Boolean).join(' '));
                mode = 'G0';
                if (machine?.rapidX && machine?.rapidZ) {
                    rapid += Math.max(Math.abs(m.to.x - from.x) / machine.rapidX, Math.abs(m.to.z - from.z) / machine.rapidZ);
                }
            }
        }
    }
    if (!(machine?.rapidX && machine?.rapidZ)) {
        warn('The machine\'s rapid rates are not set: rapid moves are left out of the time estimate');
    }
    lines.push(...tail, 'M5', 'M9', 'M30', '%');
    return { code: `${lines.join('\n')}\n`, warnings, minutes: { cutting, rapid, total: cutting + rapid } };
}
