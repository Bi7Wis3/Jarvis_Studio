// NC output for GRBL milling machines: plain G0/G1, millimetres, work offsets, spindle and coolant.

import { jobWorkOffsets, workOffsetCode, workOffsetProblem, type CamJob, type MillOperation, type Vec3 } from './job';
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

type PostEntry = { operation: MillOperation; path: Toolpath; before?: string[] };

/** The operations in the order they are cut at the job's work offsets (see `MultipleOffsets`). */
export function offsetOrder<T extends { operation: MillOperation }>(job: Pick<CamJob, 'workOffset' | 'multipleOffsets'>, paths: T[]): { entry: T; offset: number }[] {
    const offsets = jobWorkOffsets(job);
    const order = job.multipleOffsets?.order ?? 'preserve';
    if (offsets.length < 2 || order === 'preserve') {
        return offsets.flatMap((offset) => paths.map((entry) => ({ entry, offset })));
    }
    if (order === 'operation') {
        return paths.flatMap((entry) => offsets.map((offset) => ({ entry, offset })));
    }
    // By tool: the tools in the order first used, each tool's operations at every offset in turn.
    const tools: number[] = [];
    for (const p of paths) {
        const n = num(p.operation.tool.nc, 'number');
        if (!tools.includes(n)) {
            tools.push(n);
        }
    }
    return tools.flatMap((n) => {
        const group = paths.filter((p) => num(p.operation.tool.nc, 'number') === n);
        return offsets.flatMap((offset) => group.map((entry) => ({ entry, offset })));
    });
}

/** `before`: lines of manual NC steps that come before an operation; `tail`: those after the last one. */
export function postGrbl(job: CamJob, paths: PostEntry[], tail: string[] = []): PostResult {
    if (!paths.length) {
        throw new Error('There is no toolpath to post');
    }
    const offsetProblem = workOffsetProblem(job);
    if (offsetProblem) {
        throw new Error(offsetProblem);
    }
    const offsets = jobWorkOffsets(job);
    const several = offsets.length > 1;
    const codes = offsets.map(workOffsetCode).join(', ');
    const warnings: string[] = [];
    if (several) {
        warnings.push(`The job is cut ${offsets.length} times, at ${codes}: set each work offset's zero on its own piece before running. `
            + 'Between offsets the tool goes up and across at the next operation\'s first height in the new offset, so keep their Z zeros about level');
    }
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
    for (const { entry: { operation: op, path, before }, offset } of offsetOrder(job, paths)) {
        const n = num(op.tool.nc, 'number');
        if (before?.length) {
            lines.push(...before);
            // A line of the user's own may have changed the feedrate.
            feed = '';
        }
        lines.push(comment(several ? `${op.name} - ${workOffsetCode(offset)}` : op.name), ...noteComments(op.notes));
        if (tool !== null && tool !== n) {
            lines.push('M5', 'M9', comment(several ? `Change to T${n}, set Z zero again in ${codes}, then resume` : `Change to T${n}, set Z zero again, then resume`), 'M0');
            spindle = '';
            coolant = false;
            const warning = several ? `The program stops at each tool change: change the tool and set Z zero for it in every work offset used (${codes}) before resuming`
                : 'The program stops at each tool change: change the tool and set Z zero for it before resuming';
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
        if (offset > 0) {
            lines.push(workOffsetCode(offset));
        }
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
