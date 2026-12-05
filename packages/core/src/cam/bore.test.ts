import { describe, expect, it } from 'vitest';
import { boreToolpath, newBoreOperation } from './bore';
import type { HoleGeometry, OperationGeometry } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import type { Toolpath } from './toolpath';
import { newTool } from './tools';

// Stock from Z -20 to 0: retract 5, clearance 15.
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

const hole = (x: number, y: number, diameter = 20, bottom = -5): HoleGeometry => ({ x, y, diameter, top: 0, bottom, through: false });
const picked = (holes: HoleGeometry[]): OperationGeometry => ({ regions: [], holes, problems: [] });
const op = (diameter = 6) => newBoreOperation('b', 'Bore1', mill(diameter));

const feeds = (path: Toolpath) =>
    path.moves.flatMap((m, i) => i > 0 && m.kind !== 'rapid' && m.kind !== 'dwell' ? [{ from: path.moves[i - 1].to, to: m.to, kind: m.kind }] : []);
const off = (p: Vec3, h: HoleGeometry) => Math.hypot(p[0] - h.x, p[1] - h.y);

/** The largest distance of the tool centre from the hole's axis, sampled along every feed move. */
function farthest(path: Toolpath, h: HoleGeometry): number {
    let most = 0;
    for (const { from, to } of feeds(path)) {
        for (let t = 0; t <= 1; t += 0.1) {
            most = Math.max(most, off([from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1]), 0], h));
        }
    }
    return most;
}

/** Signed angle swept by the cutting moves around the hole's axis, positive counter-clockwise. */
function swept(path: Toolpath, h: HoleGeometry): number {
    let total = 0;
    for (const { from, to, kind } of feeds(path)) {
        if (kind === 'cut') {
            const a = Math.atan2(from[1] - h.y, from[0] - h.x);
            const b = Math.atan2(to[1] - h.y, to[0] - h.x);
            total += Math.atan2(Math.sin(b - a), Math.cos(b - a));
        }
    }
    return total;
}

describe('bore', () => {
    it('makes a new operation with modest starting values', () => {
        const o = op(6);
        expect(o.bore).toMatchObject({ pitch: 1, stepover: 2.4, stepovers: 1, finishingStepover: 0.2, direction: 'climb', tolerance: 0.01 });
        expect(op(2).bore.pitch).toBe(0.5);
        expect(o.heights.top).toEqual({ mode: 'hole top', offset: 0 });
        expect(o.heights.bottom).toEqual({ mode: 'hole bottom', offset: 0 });
    });

    it('runs a helix down the wall, then a flat turn at the bottom, without leaving the hole', () => {
        // Small enough for one helix: a wider hole gets helixes further in first.
        const h = hole(3, 4, 11.0002);
        const path = boreToolpath(op(), g, picked([h]));
        const wall = 5.5001 - 3;
        expect(farthest(path, h)).toBeLessThanOrEqual(wall + 1e-9);
        const cuts = path.moves.filter((m) => m.kind === 'cut');
        expect(Math.max(...cuts.map((m) => off(m.to, h)))).toBeCloseTo(wall, 9);
        expect(path.lowestZ).toBeCloseTo(-5, 12);
        // 5 turns down and one flat turn at the bottom.
        expect(swept(path, h)).toBeCloseTo(6 * 2 * Math.PI, 6);
        const flat = feeds(path).filter((p) => p.kind === 'cut' && p.from[2] === -5 && p.to[2] === -5);
        const angle = swept({ moves: [{ kind: 'rapid', to: flat[0].from }, ...flat.map((p) => ({ kind: 'cut' as const, to: p.to }))], cuttingMinutes: 0, lowestZ: 0 }, h);
        expect(Math.abs(angle)).toBeCloseTo(2 * Math.PI, 6);
        // The descent is even: Z falls with the angle.
        const helix = feeds(path).filter((p) => p.kind === 'cut' && p.from[2] > -5);
        expect(helix.every((p) => p.to[2] <= p.from[2] + 1e-12)).toBe(true);
        expect(path.moves[0]).toEqual({ kind: 'rapid', to: [3, 4, 15] });
        expect(path.moves[path.moves.length - 1].to).toEqual([3, 4, 15]);
    });

    it('keeps the straight pieces within the tolerance of the circle', () => {
        const h = hole(0, 0, 11);
        const o = op();
        o.bore.tolerance = 0.001;
        const cuts = feeds(boreToolpath(o, g, picked([h]))).filter((p) => p.kind === 'cut');
        for (const { from, to } of cuts) {
            const mid: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 0];
            expect(2.5 - off(mid, h)).toBeLessThanOrEqual(0.001 + 1e-9);
        }
    });

    it('turns counter-clockwise when climbing with a clockwise spindle, and the other way otherwise', () => {
        const h = hole(0, 0);
        const o = op();
        expect(swept(boreToolpath(o, g, picked([h])), h)).toBeGreaterThan(0);
        o.bore.direction = 'conventional';
        expect(swept(boreToolpath(o, g, picked([h])), h)).toBeLessThan(0);
        o.feeds.clockwise = false;
        expect(swept(boreToolpath(o, g, picked([h])), h)).toBeGreaterThan(0);
        o.bore.direction = 'climb';
        expect(swept(boreToolpath(o, g, picked([h])), h)).toBeLessThan(0);
    });

    it('runs the multiple passes from the inside outwards, and the finishing pass last', () => {
        const h = hole(0, 0, 30);
        const o = op();
        Object.assign(o.bore, { multiplePasses: true, stepovers: 2, stepover: 3, finishingPass: true, finishingStepover: 0.5, repeatFinishingPass: true });
        const path = boreToolpath(o, g, picked([h]));
        // Each helix starts with a lead from the centre out to it.
        const radii = feeds(path).filter((p) => p.kind === 'lead' && off(p.from, h) < 1e-9 && off(p.to, h) > 1e-9).map((p) => off(p.to, h));
        expect(radii.map((r) => Number(r.toFixed(9)))).toEqual([1.5, 5.5, 8.5, 11.5, 12, 12]);
        expect(farthest(path, h)).toBeLessThanOrEqual(12 + 1e-9);
    });

    it('skips passes that would fall inside the centre', () => {
        const h = hole(0, 0, 10);
        const o = op();
        Object.assign(o.bore, { multiplePasses: true, stepovers: 3, stepover: 1.5 });
        const path = boreToolpath(o, g, picked([h]));
        const radii = feeds(path).filter((p) => p.kind === 'lead' && off(p.from, h) < 1e-9 && off(p.to, h) > 1e-9).map((p) => off(p.to, h));
        expect(radii.map((r) => Number(r.toFixed(9)))).toEqual([0.5, 2]);
    });

    it('clears the hole from solid: helixes further in come first, so no core or ring is left standing', () => {
        // A 30 mm hole with a 6 mm tool: the wall helix is at radius 12.
        const path = boreToolpath(op(), g, picked([hole(0, 0, 30)]));
        const radii: number[] = [];
        for (const m of path.moves) {
            const r = Math.hypot(m.to[0], m.to[1]);
            if (m.kind === 'cut' && Math.abs(m.to[2] + 5) < 1e-9 && !radii.some((x) => Math.abs(x - r) < 1e-6)) {
                radii.push(r);
            }
        }
        expect(radii[radii.length - 1]).toBeCloseTo(12, 6);
        // The first leaves nothing in the middle (its radius is under the tool's), and each next one overlaps the last.
        expect(radii[0]).toBeLessThan(3);
        radii.slice(1).forEach((r, i) => {
            expect(r).toBeGreaterThan(radii[i]);
            expect(r - radii[i]).toBeLessThan(6);
        });
    });

    it('keeps the stock to leave off the wall', () => {
        const h = hole(0, 0);
        const o = op();
        Object.assign(o.bore, { stockToLeave: true, radialStock: 0.3 });
        const path = boreToolpath(o, g, picked([h]));
        expect(farthest(path, h)).toBeCloseTo(6.7, 9);
    });

    it('bores several holes nearest first, with a retract between them, and ends at the clearance height', () => {
        const holes = [hole(0, 0), hole(50, 0), hole(25, 0)];
        const path = boreToolpath(op(), g, picked(holes));
        const order = path.moves.filter((m) => m.kind === 'cut').map((m) => holes.findIndex((h) => off(m.to, h) < 8))
            .filter((i, j, all) => all.indexOf(i) === j);
        expect(order).toEqual([0, 2, 1]);
        // Every move across between holes is at the retract height or above.
        path.moves.forEach((m, i) => {
            const q = path.moves[i - 1]?.to;
            if (q && Math.hypot(m.to[0] - q[0], m.to[1] - q[1]) > 10) {
                expect(m.kind).toBe('rapid');
                expect(q[2]).toBeGreaterThanOrEqual(5);
                expect(m.to[2]).toBeGreaterThanOrEqual(5);
            }
        });
        for (const h of holes) {
            const mine = { moves: path.moves.filter((m) => off(m.to, h) < 8), cuttingMinutes: 0, lowestZ: 0 };
            expect(farthest(mine, h)).toBeLessThanOrEqual(7 + 1e-9);
        }
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
    });

    it('refuses what cannot be bored', () => {
        const o = op();
        expect(() => boreToolpath(o, g, picked([]))).toThrow('Pick the holes to bore');
        expect(() => boreToolpath(o, g, picked([hole(1, 2, 6)]))).toThrow('The tool does not fit into the hole at X1 Y2');
        expect(() => boreToolpath(o, g, picked([hole(1, 2, 5)]))).toThrow('The tool does not fit into the hole at X1 Y2');
        expect(() => boreToolpath(o, g, picked([hole(3, 4, 0)]))).toThrow('The pick at X3 Y4 is a point');
        const pitch = op();
        pitch.bore.pitch = 0;
        expect(() => boreToolpath(pitch, g, picked([hole(0, 0)]))).toThrow('pitch');
        const step = op();
        Object.assign(step.bore, { multiplePasses: true, stepover: 0 });
        expect(() => boreToolpath(step, g, picked([hole(0, 0)]))).toThrow('stepover');
        const stock = op();
        Object.assign(stock.bore, { stockToLeave: true, radialStock: -1 });
        expect(() => boreToolpath(stock, g, picked([hole(0, 0)]))).toThrow('stock to leave');
        const feed = op();
        feed.feeds.cutting = 0;
        expect(() => boreToolpath(feed, g, picked([hole(0, 0)]))).toThrow('feedrates');
        const turning = newBoreOperation('b', 'B', newTool('turning general', 't', 1));
        expect(() => boreToolpath(turning, g, picked([hole(0, 0)]))).toThrow('milling tool');
    });
});
