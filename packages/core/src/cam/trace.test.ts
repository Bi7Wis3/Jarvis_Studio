import { describe, expect, it } from 'vitest';
import type { Chain, OperationGeometry } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import type { Toolpath } from './toolpath';
import { newTool } from './tools';
import { newTraceOperation, traceOffsets, traceToolpath } from './trace';

const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const mill = () => {
    const t = newTool('ball end mill', 't', 1);
    t.body = { ...t.body, diameter: 3 };
    return t;
};

const picked = (chains: Chain[]): OperationGeometry => ({ regions: [], holes: [], chains, problems: [] });
const op = () => newTraceOperation('t', 'Trace1', mill());

// A run that climbs and falls in Z: from (0, 0, -3) over (10, 0, -1) to (10, 10, -4).
const hill: Chain = { points: [[0, 0, -3], [5, 0, -2], [10, 0, -1], [10, 5, -2.5], [10, 10, -4]], closed: false };
const ring: Chain = { points: [[20, 20, -2], [30, 20, -2.5], [30, 30, -2], [20, 30, -1.5]], closed: true };

const cutting = (path: Toolpath): Vec3[][] => {
    // Runs of cutting moves, each with the point it starts from.
    const out: Vec3[][] = [];
    path.moves.forEach((m, i) => {
        if (m.kind !== 'cut') {
            return;
        }
        const from = path.moves[i - 1].to;
        const last = out[out.length - 1];
        if (last && last[last.length - 1] === from) {
            last.push(m.to);
        } else {
            out.push([from, m.to]);
        }
    });
    return out;
};

const shifted = (pts: Vec3[], dz: number): Vec3[] => pts.map((q) => [q[0], q[1], q[2] + dz]);

describe('trace', () => {
    it('follows a 3D chain exactly at its own height plus the offset', () => {
        const o = op();
        o.trace.axialOffset = -0.25;
        const path = traceToolpath(o, g, picked([hill]));
        const runs = cutting(path);
        expect(runs).toHaveLength(1);
        expect(runs[0]).toEqual(shifted(hill.points, -0.25));
        // Entry: above the start at clearance, retract and feed height, then down at the plunge feed.
        expect(path.moves[0]).toEqual({ kind: 'rapid', to: [0, 0, 15] });
        const plunge = path.moves.find((m) => m.kind === 'plunge')!;
        expect(plunge.to).toEqual([0, 0, -3.25]);
        expect(plunge.feed).toBe(o.feeds.plunge);
        expect(path.lowestZ).toBeCloseTo(-4.25, 12);
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
    });

    it('extends open runs along their end directions', () => {
        const o = op();
        o.trace.passExtension = 2;
        const [run] = cutting(traceToolpath(o, g, picked([hill])));
        const first = run[0];
        const d = Math.hypot(5, 1);
        expect(first[0]).toBeCloseTo(-2 * 5 / d, 12);
        expect(first[1]).toBeCloseTo(0, 12);
        expect(first[2]).toBeCloseTo(-3 - 2 * 1 / d, 12);
        const last = run[run.length - 1];
        const e = Math.hypot(5, 1.5);
        expect(last[0]).toBeCloseTo(10, 12);
        expect(last[1]).toBeCloseTo(10 + 2 * 5 / e, 12);
        expect(last[2]).toBeCloseTo(-4 - 2 * 1.5 / e, 12);
        expect(run.slice(1, -1)).toEqual(hill.points);
    });

    it('steps down in several passes, back and forth or always from the same end', () => {
        const o = op();
        Object.assign(o.trace, { axialPasses: true, stepdowns: 3, maxStepdown: 0.5, axialOffset: -1 });
        expect(traceOffsets(o.trace)).toEqual([0, -0.5, -1]);
        const path = traceToolpath(o, g, picked([hill]));
        const runs = cutting(path);
        expect(runs.map((r) => r[0])).toEqual([[0, 0, -3], [0, 0, -3.5], [0, 0, -4]]);
        // Always from the same end: a retract between the levels.
        const rapidsUp = path.moves.filter((m) => m.kind === 'rapid' && Math.abs(m.to[2] - 5) < 1e-9);
        expect(rapidsUp.length).toBeGreaterThanOrEqual(3);

        o.trace.bothWays = true;
        const both = traceToolpath(o, g, picked([hill]));
        const back = cutting(both);
        expect(back[0]).toEqual(shifted(hill.points, 0));
        expect(back[1]).toEqual(shifted([...hill.points].reverse(), -0.5));
        expect(back[2]).toEqual(shifted(hill.points, -1));
        // Between levels straight down at the plunge feed, no retract.
        const between = both.moves.slice(both.moves.findIndex((m) => m.kind === 'cut'), both.moves.map((m) => m.kind).lastIndexOf('cut'));
        expect(between.some((m) => m.kind === 'rapid')).toBe(false);
        expect(between.filter((m) => m.kind === 'plunge').map((m) => m.to)).toEqual([[10, 10, -4.5], [0, 0, -4]]);

        o.trace.repeatFinishingPass = true;
        expect(traceOffsets(o.trace)).toEqual([0, -0.5, -1, -1]);
        // The repeat runs straight on from the end of the last level, back over it.
        const again = traceToolpath(o, g, picked([hill])).moves.filter((m) => m.kind === 'cut');
        expect(again).toHaveLength(4 * (hill.points.length - 1));
        expect(again.at(-1)!.to).toEqual([0, 0, -4]);
    });

    it('goes once round a closed chain from its first point', () => {
        const o = op();
        Object.assign(o.trace, { axialPasses: true, stepdowns: 2, maxStepdown: 0.3, passExtension: 5 });
        const path = traceToolpath(o, g, picked([ring]));
        const runs = cutting(path);
        expect(runs).toHaveLength(2);
        expect(runs[0]).toEqual(shifted([...ring.points, ring.points[0]], 0.3));
        expect(runs[1]).toEqual(shifted([...ring.points, ring.points[0]], 0));
        // Round again from where it ended: straight down.
        const plunges = path.moves.filter((m) => m.kind === 'plunge').map((m) => m.to);
        expect(plunges).toEqual([[20, 20, -1.7], [20, 20, -2]]);
    });

    it('traces several chains, lifting between them, and ends at the clearance height', () => {
        const path = traceToolpath(op(), g, picked([hill, ring]));
        const runs = cutting(path);
        expect(runs).toHaveLength(2);
        const i = path.moves.findIndex((m) => m.kind === 'rapid' && m.to[0] === 20 && m.to[1] === 20);
        expect(path.moves[i].to[2]).toBeGreaterThanOrEqual(5);
        expect(path.moves[i - 1].to[2]).toBeGreaterThanOrEqual(5);
        expect(path.moves[path.moves.length - 1].to).toEqual([20, 20, 15]);
    });

    it('refuses bad input', () => {
        expect(() => traceToolpath(op(), g, picked([]))).toThrow('Pick the edges to trace');
        expect(() => traceToolpath(op(), g, { regions: [], holes: [], problems: [] })).toThrow('Pick the edges to trace');
        const o = op();
        Object.assign(o.trace, { axialPasses: true, stepdowns: 1.5 });
        expect(() => traceToolpath(o, g, picked([hill]))).toThrow(/stepdowns/);
        Object.assign(o.trace, { stepdowns: 2, maxStepdown: 0 });
        expect(() => traceToolpath(o, g, picked([hill]))).toThrow(/stepdown must be more than 0/);
        Object.assign(o.trace, { axialPasses: false, passExtension: -1 });
        expect(() => traceToolpath(o, g, picked([hill]))).toThrow(/extension/);
        o.trace.passExtension = 0;
        o.trace.axialOffset = 20;
        expect(() => traceToolpath(o, g, picked([hill]))).toThrow(/above the retract height/);
        o.trace.axialOffset = 0;
        o.feeds.plunge = 0;
        expect(() => traceToolpath(o, g, picked([hill]))).toThrow(/feedrates/);
        expect(() => traceToolpath(newTraceOperation('t', 'T', newTool('turning general', 't', 1)), g, picked([hill]))).toThrow(/needs a milling tool/);
    });
});
