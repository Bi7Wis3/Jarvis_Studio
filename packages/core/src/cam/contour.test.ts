import { describe, expect, it } from 'vitest';
import { contourToolpath, newContourOperation } from './contour';
import type { OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { insideLoop, loopArea, toLoops } from './offset';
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
    t.motion = { ...t.motion, 'cutting-feedrate': 600, 'plunge-feedrate': 150 };
    return t;
};

const square = (half: number, cx = 0, cy = 0): P2[] => [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]];
const cw = (loop: P2[]): P2[] => [...loop].reverse();
const picked = (regions: PlanarRegion[]): OperationGeometry => ({ regions, holes: [], problems: [] });

// A 20 x 20 mm boss standing 5 mm on the floor; and a 20 x 20 mm opening in a 60 x 60 mm plate.
const boss: PlanarRegion = { z: -5, outer: square(10), holes: [] };
const plate: PlanarRegion = { z: -5, outer: square(30), holes: [cw(square(10))] };
const rim: PlanarRegion = { z: -5, outer: [], holes: [cw(square(10))] };

// One depth, unless a test asks for more.
const op = () => {
    const o = newContourOperation('c', 'Contour1', mill());
    o.contour.multipleDepths = false;
    return o;
};

/** Every move of a kind with the point it starts from. */
const pieces = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3; m: Move }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to, m }] : []);

/** Points along a move, ends included. */
const along = (a: Vec3, b: Vec3, n = 10): P2[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);

describe('2D contour', () => {
    it('leaves tabs at the bottom: the tool lifts over each, at the lower levels only', () => {
        const big: PlanarRegion = { z: -5, outer: square(30), holes: [] };
        const o = op();
        Object.assign(o.contour, { multipleDepths: true, maxStepdown: 2.5, tabs: true, tabShape: 'rectangular', tabWidth: 6, tabHeight: 2, tabDistance: 50 });
        const path = contourToolpath(o, g, picked([big]));
        const fed = pieces(path, ['cut', 'plunge', 'lead']);
        // The stretches at the tabs' top (z -3): about 259 mm of pass at 50 mm apart is 5 tabs.
        const tops = fed.filter(({ from, to }) => Math.abs(from[2] + 3) < 1e-9 && Math.abs(to[2] + 3) < 1e-9);
        const flat = (list: typeof fed) => list.reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        // Each lift is the tab's width and the tool's diameter long: 5 x 12 mm.
        expect(flat(tops)).toBeCloseTo(60, 6);
        const ups = fed.filter(({ from, to }) => Math.abs(from[2] + 5) < 1e-9 && Math.abs(to[2] + 3) < 1e-9);
        expect(ups).toHaveLength(5);
        // At the bottom the rest of the turn is cut, and nothing under the lifts.
        const low = fed.filter(({ from, to, m }) => m.kind === 'cut' && Math.abs(from[2] + 5) < 1e-9 && Math.abs(to[2] + 5) < 1e-9);
        const turn = flat(fed.filter(({ from, to, m }) => m.kind === 'cut' && Math.abs(from[2] + 2.5) < 1e-9 && Math.abs(to[2] + 2.5) < 1e-9));
        expect(flat(low)).toBeCloseTo(turn - 60, 6);
        expect(path.lowestZ).toBeCloseTo(-5, 9);
        // The first level is above the tabs: one unbroken turn.
        expect(fed.filter(({ to }) => Math.abs(to[2] + 2.5) < 1e-9).length).toBeGreaterThan(4);

        // Triangular: up and down along the path, never straight down into the material after the first plunge.
        o.contour.tabShape = 'triangular';
        const tri = pieces(contourToolpath(o, g, picked([big])), ['cut', 'plunge']);
        const peaks = tri.filter(({ to }) => Math.abs(to[2] + 3) < 1e-9);
        expect(peaks).toHaveLength(5);
        const straightDown = tri.filter(({ from, to }) => to[2] < from[2] - 1e-9 && Math.hypot(to[0] - from[0], to[1] - from[1]) < 1e-9 && from[2] < -2.5 + 1e-9);
        expect(straightDown).toEqual([]);

        // Tabs that cannot fit say so.
        o.contour.tabDistance = 5;
        expect(() => contourToolpath(o, g, picked([big]))).toThrow(/tabs do not fit/);
    });

    it('keeps the tool edge on the outline of a boss and never nearer', () => {
        const path = contourToolpath(op(), g, picked([boss]));
        const cuts = pieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(4);
        for (const { from, to } of cuts) {
            expect(toLoops([to[0], to[1]], [boss.outer]).d).toBeLessThanOrEqual(3 + 0.01 + 1e-6);
            for (const q of along(from, to)) {
                expect(toLoops(q, [boss.outer]).d).toBeGreaterThanOrEqual(3 - 1e-6);
            }
        }
        // The corners are cut round: the tool reaches each corner of the boss.
        for (const corner of boss.outer) {
            const nearest = Math.min(...cuts.flatMap(({ from, to }) => along(from, to, 50)).map((q) => Math.hypot(q[0] - corner[0], q[1] - corner[1])));
            expect(nearest).toBeLessThanOrEqual(3 + 0.01 + 1e-6);
        }
        expect(Math.min(...cuts.map((c) => c.to[2]))).toBe(-5);
    });

    it('keeps the tool inside an opening and off its walls', () => {
        for (const region of [plate, rim]) {
            const path = contourToolpath(op(), g, picked([region]));
            const inside = pieces(path, ['cut']).filter(({ to }) => insideLoop([to[0], to[1]], region.holes[0]));
            for (const { from, to } of inside) {
                expect(toLoops([to[0], to[1]], region.holes).d).toBeLessThanOrEqual(3 + 0.01 + 1e-6);
                for (const q of along(from, to)) {
                    expect(toLoops(q, region.holes).d).toBeGreaterThanOrEqual(3 - 1e-6);
                }
            }
            expect(inside.length).toBeGreaterThan(4);
            if (region === rim) {
                // Only the opening is cut when only its rim is picked.
                expect(pieces(path, ['cut', 'lead', 'plunge']).every(({ to }) => insideLoop([to[0], to[1]], rim.holes[0]))).toBe(true);
            } else {
                expect(pieces(path, ['cut']).some(({ to }) => !insideLoop([to[0], to[1]], square(30)))).toBe(true);
            }
        }
    });

    it('leads in and out off the material', () => {
        for (const region of [boss, rim]) {
            const loop = region === boss ? boss.outer : rim.holes[0];
            const path = contourToolpath(op(), g, picked([region]));
            const leads = pieces(path, ['lead', 'plunge']);
            expect(leads.filter((l) => l.m.kind === 'lead').length).toBeGreaterThan(4);
            for (const { from, to } of leads) {
                for (const q of along(from, to)) {
                    expect(toLoops(q, [loop]).d).toBeGreaterThanOrEqual(3 - 1e-6);
                    expect(insideLoop(q, loop)).toBe(region === rim);
                }
            }
        }
    });

    it('shrinks the leads in a small opening, or goes straight down on the path', () => {
        const small: PlanarRegion = { z: -5, outer: [], holes: [cw(square(3.5))] };
        const o = op();
        o.contour.leadIn = { on: true, radius: 5, sweep: 90, length: 5 };
        const path = contourToolpath(o, g, picked([small]));
        for (const { from, to } of pieces(path, ['lead', 'plunge', 'cut'])) {
            for (const q of along(from, to)) {
                expect(toLoops(q, small.holes).d).toBeGreaterThanOrEqual(3 - 1e-6);
                expect(insideLoop(q, small.holes[0])).toBe(true);
            }
        }
    });

    it('climbs clockwise round a boss and counter-clockwise in an opening, and the reverse otherwise', () => {
        const sense = (region: PlanarRegion, change: (o: ReturnType<typeof op>) => void) => {
            const o = op();
            change(o);
            const cuts = pieces(contourToolpath(o, g, picked([region])), ['cut']).map(({ to }) => [to[0], to[1]] as P2);
            return Math.sign(loopArea(cuts));
        };
        expect(sense(boss, () => {})).toBe(-1);
        expect(sense(boss, (o) => { o.contour.direction = 'conventional'; })).toBe(1);
        expect(sense(boss, (o) => { o.feeds.clockwise = false; })).toBe(1);
        expect(sense(rim, () => {})).toBe(1);
        expect(sense(rim, (o) => { o.contour.direction = 'conventional'; })).toBe(-1);
    });

    it('steps down and leaves stock where asked', () => {
        const o = op();
        Object.assign(o.contour, { multipleDepths: true, maxStepdown: 2 });
        const levels = (path: Toolpath) => [...new Set(pieces(path, ['cut']).map(({ to }) => to[2]))];
        expect(levels(contourToolpath(o, g, picked([boss])))).toEqual([-2, -4, -5]);
        Object.assign(o.contour, { stockToLeave: true, radialStock: 0.5, axialStock: 0.2 });
        const path = contourToolpath(o, g, picked([boss]));
        expect(levels(path)).toEqual([-2, -4, -4.8]);
        for (const { from, to } of pieces(path, ['cut'])) {
            for (const q of along(from, to)) {
                expect(toLoops(q, [boss.outer]).d).toBeGreaterThanOrEqual(3.5 - 1e-6);
            }
        }
    });

    it('takes roughing passes further out first', () => {
        const o = op();
        Object.assign(o.contour, { roughingPasses: true, roughingCount: 2, roughingStepover: 1 });
        const path = contourToolpath(o, g, picked([boss]));
        // The distance of the cut points in the middle of each side from the boss, pass by pass.
        const passes: number[] = [];
        for (const { to } of pieces(path, ['cut'])) {
            const d = Number(toLoops([to[0], to[1]], [boss.outer]).d.toFixed(3));
            if (passes[passes.length - 1] !== d && [3, 4, 5].includes(d)) {
                passes.push(d);
            }
        }
        expect(passes).toEqual([5, 4, 3]);
    });

    it('rapids only at the retract height or above, except straight down to the feed height', () => {
        const o = op();
        o.heights.feed = { mode: 'top', offset: 2 };
        o.contour.multipleDepths = true;
        const path = contourToolpath(o, g, picked([boss, plate]));
        path.moves.forEach((m, i) => {
            if (m.kind === 'rapid' && i > 0 && m.to[2] < 5 - 1e-9) {
                const from = path.moves[i - 1].to;
                expect([m.to[0], m.to[1]]).toEqual([from[0], from[1]]);
                expect(m.to[2]).toBeGreaterThanOrEqual(2 - 1e-9);
                expect(path.moves[i + 1].kind).toBe('plunge');
            }
        });
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
    });

    it('refuses an opening narrower than the tool', () => {
        const narrow: PlanarRegion = { z: -5, outer: square(30), holes: [cw(square(2.9, 5, 5))] };
        expect(() => contourToolpath(op(), g, picked([narrow]))).toThrow('The tool does not fit into the opening at X5 Y5');
        expect(() => contourToolpath(op(), g, picked([]))).toThrow('Pick the faces');
    });
});
