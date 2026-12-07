import { describe, expect, it } from 'vitest';
import { contourToolpath, newContourOperation } from './contour';
import type { Chain, OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { insideLoop, loopArea, loopLength, safeOffset, toLine, toLoops } from './offset';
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

    describe('ticked sketches', () => {
        const chain = (pts: P2[], closed: boolean, z = -5): Chain => ({ points: pts.map(([x, y]) => [x, y, z]), closed });
        const sketched = (chains: Chain[]): OperationGeometry => ({ regions: [], holes: [], problems: [], chains });
        const cutsAt = (path: Toolpath, z: number) => pieces(path, ['cut']).filter(({ from, to }) => Math.abs(from[2] - z) < 1e-9 && Math.abs(to[2] - z) < 1e-9);
        const flat = (list: { from: Vec3; to: Vec3 }[]) => list.reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);

        it('cuts around a closed outline as around a face, and inside an outline within it', () => {
            // The same square as a face and as a sketch: the same path.
            expect(contourToolpath(op(), g, sketched([chain(square(10), true)])).moves).toEqual(contourToolpath(op(), g, picked([boss])).moves);
            // A square inside a larger one is an opening: cut inside it, and around the outside of the larger one.
            const path = contourToolpath(op(), g, sketched([chain(square(30), true), chain(square(10), true)]));
            const cuts = cutsAt(path, -5);
            const inner = cuts.filter(({ to }) => Math.abs(to[0]) < 10 && Math.abs(to[1]) < 10);
            const outer = cuts.filter(({ to }) => Math.abs(to[0]) > 30 || Math.abs(to[1]) > 30);
            expect(inner.length).toBeGreaterThan(3);
            expect(outer.length).toBeGreaterThan(3);
            for (const { from, to } of cuts) {
                for (const q of along(from, to)) {
                    expect(toLoops(q, [square(30), square(10)]).d).toBeGreaterThanOrEqual(3 - 1e-6);
                }
            }
            // Reverse: inside the larger square and outside the smaller one.
            const o = op();
            o.contour.reverse = true;
            const flipped = cutsAt(contourToolpath(o, g, sketched([chain(square(30), true), chain(square(10), true)])), -5);
            for (const { to } of flipped) {
                const q: P2 = [to[0], to[1]];
                expect(insideLoop(q, square(30)) && !insideLoop(q, square(10))).toBe(true);
                expect(toLoops(q, [square(30), square(10)]).d).toBeGreaterThanOrEqual(3 - 1e-6);
            }
        });

        it('cuts beside an open line on its left, from end to end, with leads that stay on that side', () => {
            const line: P2[] = [[-20, 0], [20, 0]];
            const path = contourToolpath(op(), g, sketched([chain(line, false)]));
            const cuts = cutsAt(path, -5);
            // Climb with a clockwise spindle: the material on the right, so along +X with the tool at Y 3.
            expect(cuts.length).toBeGreaterThan(0);
            for (const { from, to } of cuts) {
                expect(to[0]).toBeGreaterThan(from[0]);
                expect(from[1]).toBeCloseTo(3, 9);
                expect(to[1]).toBeCloseTo(3, 9);
            }
            expect(cuts[0].from[0]).toBeCloseTo(-20, 9);
            expect(cuts[cuts.length - 1].to[0]).toBeCloseTo(20, 9);
            const leadMoves = pieces(path, ['lead']).filter(({ from, to }) => from[2] === -5 && to[2] === -5);
            expect(leadMoves.length).toBeGreaterThan(2);
            for (const { from, to } of [...leadMoves, ...cuts]) {
                for (const q of along(from, to)) {
                    // Never nearer the line (carried on past its ends) than the tool's radius, and never on its right.
                    expect(toLine(q, [[-1000, 0], [1000, 0]])).toBeGreaterThanOrEqual(3 - 1e-6);
                    expect(q[1]).toBeGreaterThan(0);
                }
            }
            // Conventional runs the other way on the same side; reverse puts the tool on the right.
            const o = op();
            o.contour.direction = 'conventional';
            const back = cutsAt(contourToolpath(o, g, sketched([chain(line, false)])), -5);
            expect(back.every(({ from, to }) => to[0] < from[0] && Math.abs(to[1] - 3) < 1e-9)).toBe(true);
            const r = op();
            r.contour.reverse = true;
            const right = cutsAt(contourToolpath(r, g, sketched([chain(line, false)])), -5);
            expect(right.every(({ from, to }) => to[0] < from[0] && Math.abs(to[1] + 3) < 1e-9)).toBe(true);
        });

        it('trims the inside corner of a bent open line and rounds the outside one, never nearer than the radius', () => {
            const bent: P2[] = [[-20, 0], [0, 0], [0, 20]];
            for (const reverse of [false, true]) {
                const o = op();
                Object.assign(o.contour, { reverse, tangentialExtension: 2 });
                const cuts = cutsAt(contourToolpath(o, g, sketched([chain(bent, false)])), -5);
                for (const { from, to } of cuts) {
                    for (const q of along(from, to)) {
                        expect(toLine(q, bent)).toBeGreaterThanOrEqual(3 - 1e-6);
                    }
                }
                const ends = [cuts[0].from, cuts[cuts.length - 1].to].map((q) => [Number(q[0].toFixed(6)), Number(q[1].toFixed(6))]);
                // The line is carried on 2 mm past each end.
                expect(ends).toEqual(reverse ? [[3, 22], [-22, -3]] : [[-22, 3], [-3, 22]]);
                // Inside: the corner is trimmed at (-3, 3); outside: an arc of the radius round (0, 0).
                if (!reverse) {
                    expect(cuts.some(({ to }) => Math.abs(to[0] + 3) < 1e-6 && Math.abs(to[1] - 3) < 1e-6)).toBe(true);
                } else {
                    expect(cuts.some(({ to }) => to[0] > 0 && to[1] < 0 && Math.abs(Math.hypot(to[0], to[1]) - 3) < 0.011)).toBe(true);
                }
            }
        });

        it('refuses a sketch line that is not square to the tool', () => {
            const sloped: Chain = { points: [[0, 0, -5], [10, 0, -4]], closed: false };
            expect(() => contourToolpath(op(), g, sketched([sloped]))).toThrow(/not square to the tool/);
        });
    });

    it('runs a closed pass on past its start by the finishing overlap before leading out', () => {
        const o = op();
        const plain = contourToolpath(o, g, picked([boss]));
        o.contour.finishingOverlap = 5;
        const lapped = contourToolpath(o, g, picked([boss]));
        const cut = (path: Toolpath) => pieces(path, ['cut']).filter(({ from, to }) => from[2] === -5 && to[2] === -5)
            .reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        const pass = safeOffset([{ outer: square(10), holes: [] }], 3, 0.01)[0].outer;
        expect(cut(plain)).toBeCloseTo(loopLength(pass), 6);
        expect(cut(lapped)).toBeCloseTo(loopLength(pass) + 5, 6);
        // The lead out still leaves off the material.
        for (const { from, to } of pieces(lapped, ['lead'])) {
            for (const q of along(from, to)) {
                expect(toLoops(q, [square(10)]).d).toBeGreaterThanOrEqual(3 - 1e-6);
            }
        }
    });

    it('ramps down along a closed pass, never steeper than the ramp angle nor more than the ramp stepdown a turn', () => {
        const o = op();
        Object.assign(o.contour, { multipleDepths: true, maxStepdown: 2.5, ramp: true, rampAngle: 3, rampClearance: 1, rampMaxStepdown: 0.5 });
        const path = contourToolpath(o, g, picked([boss]));
        const pass = safeOffset([{ outer: square(10), holes: [] }], 3, 0.01)[0].outer;
        const slope = Math.min(Math.tan(3 * Math.PI / 180), 0.5 / loopLength(pass));
        const ramps = pieces(path, ['plunge']).filter(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(ramps.length).toBeGreaterThan(8);
        for (const { from, to } of ramps) {
            const run = Math.hypot(to[0] - from[0], to[1] - from[1]);
            expect((from[2] - to[2]) / run).toBeLessThanOrEqual(slope * (1 + 1e-6));
            // Along the pass itself.
            const d = toLoops([to[0], to[1]], [square(10)]).d;
            expect(d).toBeGreaterThanOrEqual(3 - 1e-6);
            expect(d).toBeLessThanOrEqual(3.01 + 1e-6);
        }
        // Each level's ramp starts 1 mm above the level before (the stock top for the first) and ends on the level.
        const starts = ramps.filter((r, i) => i === 0 || ramps[i - 1].to !== r.from).map((r) => r.from[2]);
        expect(starts.map((z) => Number(z.toFixed(9)))).toEqual([1, -1.5]);
        const levels = new Set(pieces(path, ['cut']).map(({ to }) => to[2]));
        expect([...levels]).toEqual([-2.5, -5]);
        expect(path.lowestZ).toBeCloseTo(-5, 9);
    });

    it('keeps a ramp up over the tabs', () => {
        const big: PlanarRegion = { z: -5, outer: square(30), holes: [] };
        const o = op();
        Object.assign(o.contour, { multipleDepths: true, maxStepdown: 2.5, tabs: true, tabShape: 'rectangular', tabWidth: 6, tabHeight: 2, tabDistance: 50 });
        // Where the tabs are: the middle of each stretch the plain path lifts to the tabs' top (z -3) for.
        const stretches: { from: Vec3; to: Vec3 }[][] = [];
        let last: Vec3 | null = null;
        for (const piece of pieces(contourToolpath(o, g, picked([big])), ['cut'])) {
            if (piece.from[2] === -3 && piece.to[2] === -3) {
                if (last !== piece.from) {
                    stretches.push([]);
                }
                stretches[stretches.length - 1].push(piece);
                last = piece.to;
            }
        }
        const centres = stretches.map((run): P2 => {
            const half = run.reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0) / 2;
            let s = 0;
            for (const { from, to } of run) {
                const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
                if (s + l >= half) {
                    const t = (half - s) / l;
                    return [from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])];
                }
                s += l;
            }
            return [run[0].from[0], run[0].from[1]];
        });
        expect(centres).toHaveLength(5);
        Object.assign(o.contour, { ramp: true, rampAngle: 1, rampClearance: 1, rampMaxStepdown: 10 });
        const path = contourToolpath(o, g, picked([big]));
        // A long ramp: 3.5 mm down at 1 degree is about 200 mm along the pass, over several tabs.
        // The ramps: moves that go down while they go along (the flat cuts at the bottom lift as before).
        const fed = pieces(path, ['cut', 'plunge', 'lead']).filter(({ from, to }) => to[2] < from[2] - 1e-9 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(fed.length).toBeGreaterThan(20);
        for (const { from, to } of fed) {
            for (let i = 0; i <= 20; i++) {
                const q: Vec3 = [from[0] + (to[0] - from[0]) * i / 20, from[1] + (to[1] - from[1]) * i / 20, from[2] + (to[2] - from[2]) * i / 20];
                if (q[2] < -3 - 1e-9) {
                    expect(Math.min(...centres.map((c) => Math.hypot(q[0] - c[0], q[1] - c[1])))).toBeGreaterThanOrEqual(6 - 1e-6);
                }
            }
        }
        expect(path.lowestZ).toBeCloseTo(-5, 9);
    });

    it('ramps back and forth along the start of an open line', () => {
        const o = op();
        Object.assign(o.contour, { ramp: true, rampAngle: 5, rampClearance: 1, rampMaxStepdown: 10 });
        const line: P2[] = [[-20, 0], [20, 0]];
        const path = contourToolpath(o, g, { regions: [], holes: [], problems: [], chains: [{ points: line.map(([x, y]) => [x, y, -5]), closed: false }] });
        const ramps = pieces(path, ['plunge']).filter(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(ramps.length).toBeGreaterThanOrEqual(2);
        for (const { from, to } of ramps) {
            const run = Math.hypot(to[0] - from[0], to[1] - from[1]);
            expect((from[2] - to[2]) / run).toBeLessThanOrEqual(Math.tan(5 * Math.PI / 180) * (1 + 1e-6));
            expect(to[1]).toBeCloseTo(3, 9);
            expect(to[0]).toBeGreaterThanOrEqual(-20 - 1e-9);
        }
        // Down from 1 mm above the stock to the level, back at the start of the line.
        expect(ramps[0].from[2]).toBeCloseTo(1, 9);
        expect(ramps[ramps.length - 1].to).toEqual([-20, 3, -5].map((v) => expect.closeTo(v, 9)));
    });
});
