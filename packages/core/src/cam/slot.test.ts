import { describe, expect, it } from 'vitest';
import type { OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { newSlotOperation, slotCentreLine, slotToolpath } from './slot';
import type { Move, Toolpath } from './toolpath';
import { newTool } from './tools';

const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const mill = (diameter = 6) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter, 'corner-radius': 0 };
    return t;
};

const picked = (regions: PlanarRegion[]): OperationGeometry => ({ regions, holes: [], problems: [] });

/** Points of an arc, ends included. */
const arc = (cx: number, cy: number, r: number, from: number, to: number, n = 64): P2[] =>
    Array.from({ length: n + 1 }, (_, i) => {
        const a = from + (to - from) * i / n;
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as P2;
    });

/** A straight slot with round ends from (x0, y) to (x1, y), counter-clockwise. */
const obround = (x0: number, x1: number, y: number, width: number): P2[] => [
    ...arc(x1, y, width / 2, -Math.PI / 2, Math.PI / 2),
    ...arc(x0, y, width / 2, Math.PI / 2, 3 * Math.PI / 2),
];

/** A slot bent round the origin at radius R, from angle 0 to `sweep`, with round ends. */
const curved = (R: number, sweep: number, width: number): P2[] => {
    const half = width / 2;
    const end = (a: number, from: number): P2[] => arc(R * Math.cos(a), R * Math.sin(a), half, from, from + Math.PI);
    return [
        ...end(0, Math.PI).slice(0, -1),
        ...arc(0, 0, R + half, 0, sweep, 256).slice(0, -1),
        ...end(sweep, sweep).slice(0, -1),
        ...arc(0, 0, R - half, sweep, 0, 256).slice(0, -1),
    ];
};

const fed = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3 }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to }] : []);

const op = () => newSlotOperation('s', 'Slot1', mill());

describe('slot', () => {
    it('finds the centre line and width of a straight slot, round or square ended', () => {
        const round = slotCentreLine(obround(-20, 20, 5, 6), 0.01);
        expect(round.width).toBeCloseTo(6, 3);
        expect(round.line).toHaveLength(2);
        const ends = [...round.line].sort((a, b) => a[0] - b[0]);
        expect(ends[0][0]).toBeGreaterThan(-20 - 0.01);
        expect(ends[0][0]).toBeLessThan(-20 + 0.01);
        expect(ends[1][0]).toBeGreaterThan(20 - 0.01);
        expect(ends[1][0]).toBeLessThan(20 + 0.01);
        for (const q of round.line) {
            expect(Math.abs(q[1] - 5)).toBeLessThan(0.01);
        }
        const square = slotCentreLine([[-10, -2], [10, -2], [10, 2], [-10, 2]], 0.001);
        expect(square.width).toBeCloseTo(4, 4);
        const xs = square.line.map((q) => q[0]).sort((a, b) => a - b);
        expect(xs[0]).toBeCloseTo(-8, 3);
        expect(xs[xs.length - 1]).toBeCloseTo(8, 3);
    });

    it('follows the spine of a curved slot', () => {
        const sweep = 2 * Math.PI / 3;
        const { width, line } = slotCentreLine(curved(30, sweep, 6), 0.01);
        expect(width).toBeCloseTo(6, 2);
        expect(line.length).toBeGreaterThan(5);
        for (const q of line) {
            expect(Math.abs(Math.hypot(q[0], q[1]) - 30)).toBeLessThan(0.01);
            const a = Math.atan2(q[1], q[0]);
            expect(a).toBeGreaterThan(-0.01 / 30);
            expect(a).toBeLessThan(sweep + 0.01 / 30);
        }
        const a0 = Math.atan2(line[0][1], line[0][0]);
        const a1 = Math.atan2(line[line.length - 1][1], line[line.length - 1][0]);
        expect(Math.min(a0, a1) * 30).toBeLessThan(0.02);
        expect((sweep - Math.max(a0, a1)) * 30).toBeLessThan(0.02);
    });

    it('stays on the centre line between its ends, ramps no steeper than the ramp angle and cuts the bottom end to end', () => {
        const o = op();
        // 6 mm tool: stepdown 1.5, a slot 5 mm deep is 4 levels.
        const region: PlanarRegion = { z: -5, outer: obround(-20, 20, 0, 6), holes: [] };
        const path = slotToolpath(o, g, picked([region]));
        const moving = fed(path, ['cut', 'plunge', 'lead']);
        for (const { to } of moving) {
            expect(Math.abs(to[1])).toBeLessThan(0.01);
            expect(to[0]).toBeGreaterThan(-20 - 0.01);
            expect(to[0]).toBeLessThan(20 + 0.01);
        }
        const tan = Math.tan(2 * Math.PI / 180);
        for (const { from, to } of fed(path, ['cut', 'plunge'])) {
            const flat = Math.hypot(to[0] - from[0], to[1] - from[1]);
            if (flat > 1e-9) {
                expect(from[2] - to[2]).toBeLessThan(flat * tan + 1e-9);
            }
        }
        const levels = [...new Set(fed(path, ['cut']).filter(({ from, to }) => Math.abs(from[2] - to[2]) < 1e-12).map(({ to }) => Number(to[2].toFixed(9))))];
        expect(levels.sort((a, b) => b - a)).toEqual([-1.5, -3, -4.5, -5]);
        const bottom = fed(path, ['cut']).filter(({ from, to }) => Math.abs(from[2] + 5) < 1e-9 && Math.abs(to[2] + 5) < 1e-9);
        const xs = bottom.flatMap(({ from, to }) => [from[0], to[0]]);
        expect(Math.min(...xs)).toBeLessThan(-20 + 0.01);
        expect(Math.max(...xs)).toBeGreaterThan(20 - 0.01);
        expect(path.lowestZ).toBeCloseTo(-5, 9);
        expect(path.moves[path.moves.length - 1].to[2]).toBeCloseTo(15, 9);
    });

    it('plunges at an end with a 90 degree ramp, repeats the floor pass and leaves stock', () => {
        const o = op();
        Object.assign(o.slot, { rampAngle: 90, multipleDepths: false, repeatFinishingPass: true, stockToLeave: true, axialStock: 0.25 });
        const region: PlanarRegion = { z: -3, outer: obround(0, 10, 0, 6), holes: [] };
        const path = slotToolpath(o, g, picked([region]));
        const plunges = fed(path, ['plunge']);
        // Down to the top in air, then straight down at the end.
        expect(plunges.at(-1)!.to[2]).toBeCloseTo(-2.75, 9);
        expect(Math.hypot(plunges.at(-1)!.to[0] - plunges.at(-1)!.from[0], plunges.at(-1)!.to[1] - plunges.at(-1)!.from[1])).toBeLessThan(1e-9);
        const runs = fed(path, ['cut']).filter(({ to }) => Math.abs(to[2] + 2.75) < 1e-9);
        const length = runs.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        expect(length).toBeGreaterThan(20 - 0.04);
        expect(length).toBeLessThan(20 + 0.04);
    });

    it('cuts several slots, starting each from the nearer end', () => {
        const o = op();
        o.slot.multipleDepths = false;
        const a: PlanarRegion = { z: -2, outer: obround(-30, -10, 0, 6), holes: [] };
        const b: PlanarRegion = { z: -2, outer: obround(10, 30, 20, 8), holes: [] };
        const path = slotToolpath(o, g, picked([a, b]));
        const across = fed(path, ['rapid']).filter(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]) > 1);
        expect(across).toHaveLength(1);
        expect(across[0].from[2]).toBeGreaterThan(5 - 1e-9);
        // The single pass of the first ends at one end; the second starts at its end nearer to that.
        expect(across[0].to[0]).toBeCloseTo(10, 2);
        expect(path.moves[path.moves.length - 1].to[2]).toBeCloseTo(15, 9);
    });

    it('refuses bad input', () => {
        const region: PlanarRegion = { z: -2, outer: obround(-10, 10, 0, 5), holes: [] };
        expect(() => slotToolpath(op(), g, picked([region]))).toThrow('The tool is wider than the slot at X0 Y0');
        const o = op();
        o.slot.rampAngle = 0;
        const ok: PlanarRegion = { z: -2, outer: obround(-10, 10, 0, 6), holes: [] };
        expect(() => slotToolpath(o, g, picked([ok]))).toThrow(/ramp angle/);
        o.slot.rampAngle = 2;
        o.slot.maxStepdown = 0;
        expect(() => slotToolpath(o, g, picked([ok]))).toThrow(/stepdown/);
        o.slot.maxStepdown = 1;
        o.feeds.plunge = 0;
        expect(() => slotToolpath(o, g, picked([ok]))).toThrow(/feedrates/);
        expect(() => slotToolpath(op(), g, picked([]))).toThrow('Pick the floors of the slots');
        const turning = newTool('turning general', 't', 1);
        expect(() => slotToolpath(newSlotOperation('s', 'S', turning), g, picked([ok]))).toThrow(/needs a milling tool/);
        // A narrower tool is allowed: it runs the centre line.
        expect(() => slotToolpath(newSlotOperation('s', 'S', mill(4)), g, picked([ok]))).not.toThrow();
    });
});
