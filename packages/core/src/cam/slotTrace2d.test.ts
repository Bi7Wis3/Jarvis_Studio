// Slot backoff distance and trace compensation to the left or right of the line.

import { describe, expect, it } from 'vitest';
import type { Chain, OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { insideLoop, toLine } from './offset';
import { newSlotOperation, slotToolpath } from './slot';
import type { Move, Toolpath } from './toolpath';
import { newTool } from './tools';
import { newTraceOperation, traceToolpath } from './trace';

const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const mill = (diameter = 6) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter, 'corner-radius': 0 };
    t.motion = { ...t.motion, 'cutting-feedrate': 600, 'plunge-feedrate': 150 };
    return t;
};

const regions = (r: PlanarRegion[]): OperationGeometry => ({ regions: r, holes: [], problems: [] });
const chains = (c: Chain[]): OperationGeometry => ({ regions: [], holes: [], chains: c, problems: [] });
const cuts = (path: Toolpath): { from: Vec3; to: Vec3; m: Move }[] =>
    path.moves.flatMap((m, i) => i > 0 && m.kind === 'cut' ? [{ from: path.moves[i - 1].to, to: m.to, m }] : []);
const along = (a: Vec3, b: Vec3, n = 8): P2[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
const strip = <T extends object>(o: T, key: keyof T): T => {
    const copy = structuredClone(o);
    delete copy[key];
    return copy;
};

// A slot 6 mm wide from x = -10 to x = 10 (round ends), floor at z = -4.
const slotOutline = (): P2[] => {
    const pts: P2[] = [];
    for (let i = 0; i <= 16; i++) {
        const a = -Math.PI / 2 + Math.PI * i / 16;
        pts.push([10 + 3 * Math.cos(a), 3 * Math.sin(a)]);
    }
    for (let i = 0; i <= 16; i++) {
        const a = Math.PI / 2 + Math.PI * i / 16;
        pts.push([-10 + 3 * Math.cos(a), 3 * Math.sin(a)]);
    }
    return pts;
};
const slot: PlanarRegion = { z: -4, outer: slotOutline(), holes: [] };

describe('slot and trace options', { timeout: 60000 }, () => {
    it('backs off along the slot before going up', () => {
        const o = newSlotOperation('s', 'Slot1', mill());
        expect(o.slot.backoffDistance).toBe(0);
        const plain = slotToolpath(o, g, regions([slot]));
        // 0 and absent cut the same.
        expect(slotToolpath({ ...o, slot: strip(o.slot, 'backoffDistance') }, g, regions([slot])).moves).toEqual(plain.moves);
        o.slot.backoffDistance = 1.5;
        const backed = slotToolpath(o, g, regions([slot]));
        const n = plain.moves.map((m) => m.kind).lastIndexOf('cut');
        // Everything up to the last cut is as before, then one move back along the slot at the floor.
        expect(backed.moves.slice(0, n + 1)).toEqual(plain.moves.slice(0, n + 1));
        const end = plain.moves[n].to;
        const back = backed.moves[n + 1];
        expect(back.kind).toBe('cut');
        expect(back.feed).toBe(o.feeds.cutting);
        expect(back.to[2]).toBeCloseTo(-4, 9);
        expect(Math.abs(back.to[1] - end[1])).toBeLessThan(1e-6);
        expect(Math.abs(back.to[0] - end[0])).toBeCloseTo(1.5, 6);
        // Back towards the middle of the slot, then straight up.
        expect(Math.abs(back.to[0])).toBeLessThan(Math.abs(end[0]));
        const up = backed.moves[n + 2];
        expect(up.to[0]).toBeCloseTo(back.to[0], 9);
        expect(up.to[1]).toBeCloseTo(back.to[1], 9);
        expect(up.to[2]).toBeGreaterThan(-4);
        // Never further than the slot's length.
        o.slot.backoffDistance = 100;
        const far = slotToolpath(o, g, regions([slot]));
        const all = far.moves[n + 1];
        expect(Math.abs(all.to[0] - end[0])).toBeCloseTo(Math.abs(2 * end[0]), 4);
        o.slot.backoffDistance = -1;
        expect(() => slotToolpath(o, g, regions([slot]))).toThrow(/backoff distance/);
    });

    const line: Chain = { points: [[0, 0, -2], [20, 0, -2], [20, 10, -2]], closed: false };
    const square: Chain = { points: [[0, 0, -3], [20, 0, -3], [20, 20, -3], [0, 20, -3]], closed: true };
    const traceOp = (compensation?: 'center' | 'left' | 'right') => {
        const o = newTraceOperation('t', 'Trace1', mill());
        o.trace.tolerance = 0.001;
        if (compensation) {
            o.trace.compensation = compensation;
        } else {
            delete o.trace.compensation;
        }
        return o;
    };

    it('keeps the centre trace as it was', () => {
        expect(newTraceOperation('t', 'Trace1', mill()).trace.compensation).toBe('center');
        for (const c of [line, square]) {
            expect(traceToolpath(traceOp('center'), g, chains([c])).moves).toEqual(traceToolpath(traceOp(), g, chains([c])).moves);
        }
    });

    it('runs beside an open line on its left or right by the tool radius', () => {
        const xy = line.points.map((q): P2 => [q[0], q[1]]);
        for (const side of ['left', 'right'] as const) {
            const path = traceToolpath(traceOp(side), g, chains([line]));
            const run = cuts(path);
            expect(run.length).toBeGreaterThanOrEqual(side === 'left' ? 2 : 3);
            for (const { from, to } of run) {
                expect(to[2]).toBeCloseTo(-2, 9);
                for (const q of along(from, to)) {
                    // The outer corner is rounded within the tolerance.
                    expect(toLine(q, xy)).toBeGreaterThanOrEqual(3 - 1e-6);
                    expect(toLine(q, xy)).toBeLessThanOrEqual(3 + 0.002);
                }
            }
            // Along the first leg (y = 0, going +x) the left is +y.
            const first = run[0].from;
            expect(first[0]).toBeCloseTo(0, 6);
            expect(first[1]).toBeCloseTo(side === 'left' ? 3 : -3, 6);
            const last = run[run.length - 1].to;
            expect(last[0]).toBeCloseTo(side === 'left' ? 17 : 23, 6);
            expect(last[1]).toBeCloseTo(10, 6);
        }
    });

    it('runs inside or outside a closed line by the tool radius, the way it was picked', () => {
        const loop = square.points.map((q): P2 => [q[0], q[1]]);
        const ring = [...loop, loop[0]];
        // The square runs counter-clockwise: left is inside.
        for (const [side, inside] of [['left', true], ['right', false]] as const) {
            const run = cuts(traceToolpath(traceOp(side), g, chains([square])));
            let turn = 0;
            for (const { from, to } of run) {
                expect(to[2]).toBeCloseTo(-3, 9);
                turn += from[0] * to[1] - to[0] * from[1];
                for (const q of along(from, to)) {
                    expect(insideLoop(q, loop)).toBe(inside);
                    expect(toLine(q, ring)).toBeGreaterThanOrEqual(3 - 1e-6);
                    expect(toLine(q, ring)).toBeLessThanOrEqual(3 + 0.002);
                }
            }
            // Counter-clockwise, as picked, closed, and starting next to the first point.
            expect(turn).toBeGreaterThan(0);
            expect(run[0].from).toEqual(run[run.length - 1].to);
            expect(Math.hypot(run[0].from[0], run[0].from[1])).toBeLessThan(3 * Math.SQRT2 + 0.01);
        }
        // Clockwise as picked: left is outside.
        const cw: Chain = { points: [...square.points].reverse(), closed: true };
        const run = cuts(traceToolpath(traceOp('left'), g, chains([cw])));
        expect(run.every(({ to }) => !insideLoop([to[0], to[1]], loop))).toBe(true);
        // A tool too big for the inside.
        const small: Chain = { points: [[0, 0, -3], [4, 0, -3], [4, 4, -3], [0, 4, -3]], closed: true };
        expect(() => traceToolpath(traceOp('left'), g, chains([small]))).toThrow(/does not fit inside/);
    });

    it('takes each point\'s height from the nearest point of a sloped line', () => {
        const slope: Chain = { points: [[0, 0, -1], [20, 0, -5]], closed: false };
        const run = cuts(traceToolpath(traceOp('right'), g, chains([slope])));
        expect(run.length).toBeGreaterThan(0);
        for (const { to } of run) {
            expect(to[1]).toBeCloseTo(-3, 6);
            expect(to[2]).toBeCloseTo(-1 - 4 * to[0] / 20, 9);
        }
        expect(run[run.length - 1].to[2]).toBeCloseTo(-5, 9);
    });
});
