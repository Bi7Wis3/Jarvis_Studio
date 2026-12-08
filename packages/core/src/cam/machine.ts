// Machine profiles: what a job is checked against and which output it gets. Kept on this computer, apart from projects.

import { isManualOperation, isTurnOperation, type CamOperation, type JobGeometry } from './job';
import { OPERATION_KINDS } from './operations';
import type { Toolpath } from './toolpath';

export const MACHINE_POSTS = ['grbl'] as const;

export interface Machine {
    id: string;
    name: string;
    maker: string;
    kind: 'milling';
    /** Travel of X, Y and Z in mm; 0 where it is not limited or not known. */
    travel: [number, number, number];
    /** Highest spindle speed in rpm; 0 when not known. */
    maxRpm: number;
    /** Highest feedrate to cut at, in mm/min; 0 when not set. A light machine wants it low. */
    maxFeed: number;
    post: typeof MACHINE_POSTS[number];
}

export const newMachine = (id: string, name: string): Machine => ({ id, name, maker: '', kind: 'milling', travel: [0, 0, 0], maxRpm: 0, maxFeed: 0, post: 'grbl' });

/** What a job asks of the machine that it cannot do. Warnings, not errors: the limits may be set loosely. */
export function machineWarnings(machine: Machine, geometry: JobGeometry, operations: { name: string; rpm: number; feed?: number; path: Toolpath | null }[]): string[] {
    const out: string[] = [];
    const size = (v: number) => Number(v.toFixed(3));
    const axes = ['X', 'Y', 'Z'];
    for (const i of [0, 1, 2]) {
        const limit = machine.travel[i];
        if (!(limit > 0)) {
            continue;
        }
        const stock = geometry.stock.max[i] - geometry.stock.min[i];
        if (stock > limit + 1e-9) {
            out.push(`The stock is ${size(stock)} mm in ${axes[i]}, more than the ${size(limit)} mm ${machine.name} travels`);
            continue;
        }
        // A loop, not Math.max(...): a long toolpath has more moves than a call can take as arguments.
        let low = Infinity;
        let high = -Infinity;
        for (const o of operations) {
            for (const m of o.path?.moves ?? []) {
                low = Math.min(low, m.to[i]);
                high = Math.max(high, m.to[i]);
            }
        }
        const span = high >= low ? high - low : 0;
        if (span > limit + 1e-9) {
            out.push(i === 2
                ? `The tool moves over ${size(span)} mm in Z (clearance height down to the deepest cut), more than the ${size(limit)} mm ${machine.name} travels, before any tool length`
                : `The tool moves over ${size(span)} mm in ${axes[i]}, more than the ${size(limit)} mm ${machine.name} travels`);
        }
    }
    if (machine.maxRpm > 0) {
        for (const o of operations) {
            if (o.rpm > machine.maxRpm + 1e-9) {
                out.push(`${o.name} runs at ${size(o.rpm)} rpm, more than the ${size(machine.maxRpm)} rpm of ${machine.name}`);
            }
        }
    }
    if (machine.maxFeed > 0) {
        for (const o of operations) {
            if ((o.feed ?? 0) > machine.maxFeed + 1e-9) {
                out.push(`${o.name} cuts at ${size(o.feed!)} mm/min, more than the ${size(machine.maxFeed)} mm/min set for ${machine.name}`);
            }
        }
    }
    return out;
}

/**
 * A new operation's feeds and speed brought within the machine: a tool's library values may be meant for a stronger
 * one. A lower spindle speed takes the feeds down with it (the same cut per tooth); then each feed is capped.
 */
export function fitToMachine<T extends CamOperation>(op: T, machine: Machine | null): T {
    return fittedOp(op, machine) as T;
}

// Turning operations keep their own speeds within the job's spindle limits; a milling machine has no say in them.
function fittedOp(op: CamOperation, machine: Machine | null): CamOperation {
    if (!machine || isTurnOperation(op) || isManualOperation(op)) {
        return op;
    }
    const f = op.feeds;
    const rpm = machine.maxRpm > 0 ? Math.min(f.rpm, machine.maxRpm) : f.rpm;
    const slower = f.rpm > 0 ? rpm / f.rpm : 1;
    const cap = (feed: number) => Number((machine.maxFeed > 0 ? Math.min(feed * slower, machine.maxFeed) : feed * slower).toFixed(4));
    const fitted = { ...op, feeds: { ...f, rpm, cutting: cap(f.cutting), leadIn: cap(f.leadIn), leadOut: cap(f.leadOut), plunge: cap(f.plunge), ...(f.retract !== undefined ? { retract: cap(f.retract) } : {}) } };
    // Finish and reduced feedrates of the 2D operations are capped alike (Face keeps its finish feedrate as it was).
    const key = OPERATION_KINDS[fitted.type].key;
    const own = (fitted as unknown as Record<string, Record<string, unknown>>)[key];
    let result: CamOperation = fitted;
    if (fitted.type !== 'face' && own && (typeof own.finishFeed === 'number' || own.feedOptimization)) {
        const opt = own.feedOptimization as { feed: number } | undefined;
        result = {
            ...fitted,
            [key]: { ...own, ...(typeof own.finishFeed === 'number' ? { finishFeed: cap(own.finishFeed) } : {}), ...(opt ? { feedOptimization: { ...opt, feed: cap(opt.feed) } } : {}) },
        } as CamOperation;
    }
    // The moves between an adaptive clearing's cuts have a feedrate of their own.
    if (result.type === 'adaptive3d') {
        return { ...result, adaptive3d: { ...result.adaptive3d, noEngagementFeed: cap(result.adaptive3d.noEngagementFeed) } };
    }
    return result.type === 'adaptive2d' ? { ...result, adaptive: { ...result.adaptive, noEngagementFeed: cap(result.adaptive.noEngagementFeed) } } : result;
}
