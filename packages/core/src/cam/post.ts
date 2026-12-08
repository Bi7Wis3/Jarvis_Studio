// NC output for GRBL milling machines: plain G0/G1, millimetres, work offsets, spindle and coolant.

import type { CamJob, MillOperation, Vec3 } from './job';
import type { Toolpath } from './toolpath';
import { noteComments } from './manager';
import { num } from './tools';

export interface PostResult {
    code: string;
    warnings: string[];
}

const word = (v: number): string => {
    const s = v.toFixed(6).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
};

/** Comment text a controller can read: no nested brackets, plain ASCII. */
const comment = (s: string): string => `(${s.replace(/[()]/g, ' ').replace(/[^\x20-\x7e]/g, '?').trim().slice(0, 70)})`;

const SPINDLE_IN_CYCLE = 'The program stops or reverses the spindle within drilling cycles (M5, M4, M3): the spindle must reverse on M4, '
    + 'and GRBL goes on without waiting for it to stop or come up to speed';

/** `before`: lines of manual NC steps that come before an operation; `tail`: those after the last one. */
export function postGrbl(job: CamJob, paths: { operation: MillOperation; path: Toolpath; before?: string[] }[], tail: string[] = []): PostResult {
    if (!paths.length) {
        throw new Error('There is no toolpath to post');
    }
    if (!Number.isInteger(job.workOffset) || job.workOffset < 1 || job.workOffset > 6) {
        throw new Error('GRBL has work offsets 1 to 6 (G54 to G59)');
    }
    const warnings: string[] = [];
    const lines = ['%', comment(job.program || job.name)];
    if (job.programComment) {
        lines.push(comment(job.programComment));
    }
    lines.push(...noteComments(job.notes));
    const tools = new Map<number, string>();
    for (const { operation: op, path } of paths) {
        const t = op.tool;
        const n = num(t.nc, 'number');
        const z = Math.min(path.lowestZ, ...paths.filter((o) => num(o.operation.tool.nc, 'number') === n).map((o) => o.path.lowestZ));
        const described = `T${n} D=${word(num(t.body, 'diameter'))} CR=${word(num(t.body, 'corner-radius'))} - ZMIN=${word(z)} - ${t.type}`;
        const key = `${t.type} ${num(t.body, 'diameter')} ${t.unit}`;
        if (tools.has(n) && tools.get(n) !== key) {
            throw new Error(`Two different tools are both T${n}: give one another number`);
        }
        if (!tools.has(n)) {
            tools.set(n, key);
            lines.push(comment(described));
        }
    }
    lines.push('G90 G94', 'G17', 'G21');

    let tool: number | null = null;
    let spindle = '';
    let coolant = false;
    let feed = '';
    for (const { operation: op, path, before } of paths) {
        const n = num(op.tool.nc, 'number');
        if (before?.length) {
            lines.push(...before);
            // A line of the user's own may have changed the feedrate.
            feed = '';
        }
        lines.push(comment(op.name), ...noteComments(op.notes));
        if (tool !== null && tool !== n) {
            lines.push('M5', 'M9', comment(`Change to T${n}, set Z zero again, then resume`), 'M0');
            spindle = '';
            coolant = false;
            const warning = 'The program stops at each tool change: change the tool and set Z zero for it before resuming';
            if (!warnings.includes(warning)) {
                warnings.push(warning);
            }
        }
        tool = n;
        const s = `S${Math.round(op.feeds.rpm)} ${op.feeds.clockwise ? 'M3' : 'M4'}`;
        if (s !== spindle) {
            lines.push(s);
            spindle = s;
        }
        lines.push(`G${53 + job.workOffset}`);
        const wet = !!op.feeds.coolant && op.feeds.coolant !== 'disabled';
        if (wet !== coolant) {
            lines.push(wet ? 'M8' : 'M9');
            coolant = wet;
        }
        let at: Vec3 | null = null;
        let mode = '';
        for (const m of path.moves) {
            if (m.kind === 'dwell') {
                if (m.spindle) {
                    // Stopped, reversed or started again within a cycle (tapping, stop boring).
                    const set = m.spindle === 'off' ? 'M5' : `S${Math.round(op.feeds.rpm)} ${m.spindle === 'cw' ? 'M3' : 'M4'}`;
                    if (set !== spindle) {
                        lines.push(set);
                        spindle = set;
                        mode = '';
                    }
                    if (!warnings.includes(SPINDLE_IN_CYCLE)) {
                        warnings.push(SPINDLE_IN_CYCLE);
                    }
                }
                if (at && (m.seconds ?? 0) > 0) {
                    // GRBL takes the time in seconds.
                    lines.push(`G4 P${word(m.seconds!)}`);
                    mode = '';
                }
                continue;
            }
            const g = m.feed ? 'G1' : 'G0';
            const f = m.feed ? word(m.feed) : '';
            if (!at) {
                // Up first, then across: the tool may start anywhere.
                lines.push(`G0 Z${word(m.to[2])}`, `X${word(m.to[0])} Y${word(m.to[1])}`);
                mode = 'G0';
                at = m.to;
                continue;
            }
            const from: Vec3 = at;
            const axes = ['X', 'Y', 'Z'].map((axis, i) => word(m.to[i]) === word(from[i]) ? '' : `${axis}${word(m.to[i])}`).filter(Boolean);
            at = m.to;
            if (!axes.length) {
                continue;
            }
            const out = [g === mode ? '' : g, ...axes, f && f !== feed ? `F${f}` : ''].filter(Boolean).join(' ');
            mode = g;
            if (f) {
                feed = f;
            }
            lines.push(out);
        }
    }
    lines.push(...tail, 'M5', 'M9', 'M30', '%');
    return { code: `${lines.join('\n')}\n`, warnings };
}
