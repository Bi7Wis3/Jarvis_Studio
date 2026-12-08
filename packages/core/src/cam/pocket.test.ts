import { describe, expect, it } from 'vitest';
import type { Chain, OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { insideRegion, loopArea, toLoops } from './offset';
import { newPocketOperation, pocketToolpath } from './pocket';
import type { Move, Toolpath } from './toolpath';
import { newTool } from './tools';

const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const mill = (diameter = 6, corner = 0) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter, 'corner-radius': corner };
    t.motion = { ...t.motion, 'cutting-feedrate': 600, 'plunge-feedrate': 150 };
    return t;
};

const rect = (w: number, h: number, cx = 0, cy = 0): P2[] => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
const circle = (r: number, cx: number, cy: number, n = 64): P2[] =>
    Array.from({ length: n }, (_, i) => [cx + r * Math.cos(-2 * Math.PI * i / n), cy + r * Math.sin(-2 * Math.PI * i / n)] as P2);
const picked = (regions: PlanarRegion[]): OperationGeometry => ({ regions, holes: [], problems: [] });

// A 40 x 30 mm pocket 5 mm deep with a round island of radius 4.
const pocket: PlanarRegion = { z: -5, outer: rect(40, 30), holes: [circle(4, 6, 2)] };
const loops = (r: PlanarRegion) => [r.outer, ...r.holes];
const floor = (r: PlanarRegion) => ({ outer: r.outer, holes: r.holes });

// One depth, unless a test asks for more.
const op = () => {
    const o = newPocketOperation('p', 'Pocket1', mill());
    o.pocket.multipleDepths = false;
    return o;
};

const pieces = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3 }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to }] : []);
const along = (a: Vec3, b: Vec3, n = 8): P2[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);

/** Every feed move below the top keeps the tool's edge at least `clear` off the walls and islands. */
function keepsClear(path: Toolpath, region: PlanarRegion, clear: number) {
    for (const { from, to } of pieces(path, ['cut', 'plunge', 'lead'])) {
        if (Math.min(from[2], to[2]) >= 0) {
            continue;
        }
        for (const q of along(from, to)) {
            expect(insideRegion(q, floor(region)), `${q}`).toBe(true);
            expect(toLoops(q, loops(region)).d, `${q}`).toBeGreaterThanOrEqual(clear - 1e-6);
        }
    }
}

/** Grid points of the floor the tool centre can reach that no cut at the bottom passes within `reach` of. */
function uncut(path: Toolpath, region: PlanarRegion, radius: number, reach: number, step = 0.4): P2[] {
    const z = path.lowestZ;
    const cuts = pieces(path, ['cut', 'plunge']).filter(({ from, to }) => from[2] === z && to[2] === z);
    const missed: P2[] = [];
    const xs = region.outer.map((p) => p[0]);
    const ys = region.outer.map((p) => p[1]);
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) {
        for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
            const q: P2 = [x, y];
            if (!insideRegion(q, floor(region)) || toLoops(q, loops(region)).d < radius) {
                continue;
            }
            const near = cuts.some(({ from, to }) => toLoops(q, [[[from[0], from[1]], [to[0], to[1]]]]).d <= reach + 1e-6);
            if (!near) {
                missed.push(q);
            }
        }
    }
    return missed;
}

// The coverage checks are heavy: room for a busy machine.
describe('2D pocket', { timeout: 30000 }, () => {
    it('makes a new operation with the documented starting values', () => {
        expect(op().pocket).toMatchObject({ stepover: 2.85, helixDiameter: 5.7, rampAngle: 2, rampClearance: 2.5, maxStepdown: 3, tolerance: 0.01 });
        expect(newPocketOperation('p', 'P', mill(6, 2)).pocket.stepover).toBe(2);
    });

    it('keeps the tool off the walls and the island', () => {
        const path = pocketToolpath(op(), g, picked([pocket]));
        keepsClear(path, pocket, 3);
        const o = op();
        Object.assign(o.pocket, { stockToLeave: true, radialStock: 0.4, finishingPass: true });
        keepsClear(pocketToolpath(o, g, picked([pocket])), pocket, 3.4);
    });

    it('passes over an island at the levels above its top', () => {
        const o = op();
        Object.assign(o.pocket, { multipleDepths: true, maxStepdown: 1 });
        // The island stands 2 mm up from the floor at -5.
        const path = pocketToolpath(o, g, picked([{ ...pocket, holeTops: [-3] }]));
        const off = (to: number[]) => Math.hypot(to[0] - 6, to[1] - 2);
        const cuts = path.moves.filter((m) => m.kind === 'cut');
        const over = cuts.filter((m) => m.to[2] >= -3 - 1e-9);
        const beside = cuts.filter((m) => m.to[2] < -3 - 1e-9);
        expect(beside.length).toBeGreaterThan(0);
        // Beside it the tool's edge stays off the island; above its top the tool goes across.
        expect(Math.min(...beside.map((m) => off(m.to)))).toBeGreaterThanOrEqual(7 - 0.01);
        expect(Math.min(...over.map((m) => off(m.to)))).toBeLessThan(5);
        // Without a top the island is kept clear of at every level.
        const always = pocketToolpath(o, g, picked([pocket])).moves.filter((m) => m.kind === 'cut');
        expect(Math.min(...always.map((m) => off(m.to)))).toBeGreaterThanOrEqual(7 - 0.01);
    });

    it('leaves the axial stock on an island top a level passes just above', () => {
        const o = op();
        Object.assign(o.pocket, { multipleDepths: true, maxStepdown: 1, stockToLeave: true, radialStock: 0, axialStock: 0.2 });
        // The island's top at -3.1: the level at -3 would leave only 0.1 on it, so it keeps clear of the island there.
        const path = pocketToolpath(o, g, picked([{ ...pocket, holeTops: [-3.1] }]));
        const off = (to: number[]) => Math.hypot(to[0] - 6, to[1] - 2);
        const cuts = path.moves.filter((m) => m.kind === 'cut');
        expect(Math.min(...cuts.filter((m) => Math.abs(m.to[2] + 3) < 1e-9).map((m) => off(m.to)))).toBeGreaterThanOrEqual(7 - 0.01);
        expect(Math.min(...cuts.filter((m) => Math.abs(m.to[2] + 2) < 1e-9).map((m) => off(m.to)))).toBeLessThan(5);
    });

    it('clears the whole floor the tool can reach', () => {
        for (const stepover of [2.85, 6]) {
            const o = op();
            o.pocket.stepover = stepover;
            const path = pocketToolpath(o, g, picked([pocket]));
            expect(uncut(path, pocket, 3, 3)).toEqual([]);
            keepsClear(path, pocket, 3);
        }
        // A tool with a corner radius leaves a flat floor only under its flat end.
        const o = newPocketOperation('p', 'P', mill(6, 1));
        o.pocket.stepover = 4;
        const path = pocketToolpath(o, g, picked([pocket]));
        expect(uncut(path, pocket, 3, 2)).toEqual([]);
    });

    it('also clears an L-shaped pocket with a sharp inside corner', () => {
        const l: PlanarRegion = { z: -5, outer: [[0, 0], [30, 0], [30, 12], [12, 12], [12, 30], [0, 30]], holes: [] };
        const path = pocketToolpath(op(), g, picked([l]));
        expect(uncut(path, l, 3, 3, 0.3)).toEqual([]);
        keepsClear(path, l, 3);
    });

    it('ramps in on a helix inside the innermost pass', () => {
        const path = pocketToolpath(op(), g, picked([pocket]));
        const helix = pieces(path, ['plunge']).filter(({ from, to }) => from[0] !== to[0] || from[1] !== to[1]);
        expect(helix.length).toBeGreaterThan(20);
        for (const { from, to } of helix) {
            const run = Math.hypot(to[0] - from[0], to[1] - from[1]);
            expect((from[2] - to[2]) / run).toBeLessThanOrEqual(Math.tan(2 * Math.PI / 180) * 1.01);
        }
        // The ramp starts 2.5 above the top of the stock and reaches the floor.
        expect(Math.max(...helix.map((h) => h.from[2]))).toBeCloseTo(2.5, 6);
        expect(Math.min(...helix.map((h) => h.to[2]))).toBeCloseTo(-5, 6);
        // The only straight plunges are into places already cut.
        const straight = pieces(path, ['plunge']).filter(({ from, to }) => from[0] === to[0] && from[1] === to[1]);
        expect(straight.every(({ to }) => to[2] >= 2.5 - 1e-9 || path.moves.some((m) => m.kind === 'cut' && m.to[0] === to[0] && m.to[1] === to[1]))).toBe(true);
    });

    it('plunges straight down where no helix fits', () => {
        const slot: PlanarRegion = { z: -5, outer: rect(30, 6.4), holes: [] };
        const path = pocketToolpath(op(), g, picked([slot]));
        const plunges = pieces(path, ['plunge']);
        expect(plunges.length).toBeGreaterThan(0);
        expect(plunges.every(({ from, to }) => from[0] === to[0] && from[1] === to[1])).toBe(true);
        keepsClear(path, slot, 3);
        const o = op();
        o.pocket.rampType = 'plunge';
        expect(pieces(pocketToolpath(o, g, picked([pocket])), ['plunge']).every(({ from, to }) => from[0] === to[0] && from[1] === to[1])).toBe(true);
    });

    it('climbs counter-clockwise along the walls', () => {
        const wall = (o: ReturnType<typeof op>) => {
            const path = pocketToolpath(o, g, picked([{ z: -5, outer: rect(40, 30), holes: [] }]));
            // The last loop is the one along the walls.
            const cuts = pieces(path, ['cut']).map(({ to }) => [to[0], to[1]] as P2).filter((q) => toLoops(q, [rect(40, 30)]).d < 3 + 0.02);
            return Math.sign(loopArea(cuts));
        };
        expect(wall(op())).toBe(1);
        const o = op();
        o.pocket.direction = 'conventional';
        expect(wall(o)).toBe(-1);
    });

    it('steps down', () => {
        const o = op();
        Object.assign(o.pocket, { multipleDepths: true, maxStepdown: 2 });
        const path = pocketToolpath(o, g, picked([pocket]));
        expect([...new Set(pieces(path, ['cut']).map(({ to }) => to[2]))]).toEqual([-2, -4, -5]);
        keepsClear(path, pocket, 3);
    });

    it('refuses a tool that does not fit, a stepover too wide and a pocket with no outline', () => {
        const small: PlanarRegion = { z: -5, outer: rect(5, 5, 10, 20), holes: [] };
        expect(() => pocketToolpath(op(), g, picked([small]))).toThrow('The tool does not fit into the pocket at X10 Y20');
        const o = op();
        o.pocket.stepover = 6.5;
        expect(() => pocketToolpath(o, g, picked([pocket]))).toThrow('at most 6 mm');
        expect(() => pocketToolpath(op(), g, picked([{ z: -5, outer: [], holes: [] }]))).toThrow('The pocket has no outline');
        const ball = newPocketOperation('p', 'P', mill(6, 3));
        expect(() => pocketToolpath(ball, g, picked([pocket]))).toThrow('flat end');
    });

    describe('ticked sketches, ramps, overlap and leads', () => {
        const chain = (pts: P2[], closed = true, z = -5): Chain => ({ points: pts.map(([x, y]) => [x, y, z]), closed });
        const sketched = (chains: Chain[]): OperationGeometry => ({ regions: [], holes: [], problems: [], chains });
        const ramps = (path: Toolpath) => pieces(path, ['plunge']).filter(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);

        it('clears inside closed sketch outlines, one inside another an island', () => {
            const path = pocketToolpath(op(), g, sketched([chain(rect(40, 30)), chain(circle(4, 6, 2))]));
            keepsClear(path, pocket, 3);
            expect(uncut(path, pocket, 3, 3)).toEqual([]);
            expect(path.lowestZ).toBeCloseTo(-5, 9);
            expect(() => pocketToolpath(op(), g, sketched([chain([[0, 0], [10, 0]], false)]))).toThrow('only closed outlines can bound a pocket');
        });

        it('ramps along the first pass with a profile ramp, inside the pocket and never steeper than set', () => {
            const o = op();
            o.pocket.rampType = 'profile';
            const path = pocketToolpath(o, g, picked([pocket]));
            const down = ramps(path);
            expect(down.length).toBeGreaterThan(4);
            for (const { from, to } of down) {
                expect((from[2] - to[2]) / Math.hypot(to[0] - from[0], to[1] - from[1])).toBeLessThanOrEqual(Math.tan(2 * Math.PI / 180) * (1 + 1e-6));
            }
            expect(Math.max(...down.map((d) => d.from[2]))).toBeCloseTo(2.5, 6);
            expect(Math.min(...down.map((d) => d.to[2]))).toBeCloseTo(-5, 6);
            keepsClear(path, pocket, 3);
            expect(uncut(path, pocket, 3, 3)).toEqual([]);
        });

        it('ramps back and forth along a straight line with a zig-zag ramp', () => {
            const o = op();
            o.pocket.rampType = 'zigzag';
            const plain: PlanarRegion = { z: -5, outer: rect(40, 30), holes: [] };
            const path = pocketToolpath(o, g, picked([plain]));
            const down = ramps(path);
            expect(down.length).toBeGreaterThan(4);
            const [a, b] = [down[0].from, down[0].to];
            for (const { from, to } of down) {
                expect((from[2] - to[2]) / Math.hypot(to[0] - from[0], to[1] - from[1])).toBeLessThanOrEqual(Math.tan(2 * Math.PI / 180) * (1 + 1e-6));
                // Always between the same two points, as long as the helical ramp diameter.
                for (const q of [from, to]) {
                    expect(Math.min(Math.hypot(q[0] - a[0], q[1] - a[1]), Math.hypot(q[0] - b[0], q[1] - b[1]))).toBeLessThan(1e-9);
                }
            }
            expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(5.7, 9);
            expect(Math.min(...down.map((d) => d.to[2]))).toBeCloseTo(-5, 6);
            keepsClear(path, plain, 3);
            expect(uncut(path, plain, 3, 3)).toEqual([]);
        });

        it('holds every turn of the helix to the maximum ramp stepdown', () => {
            const o = op();
            o.pocket.rampMaxStepdown = 0.05;
            const down = ramps(pocketToolpath(o, g, picked([{ z: -5, outer: rect(40, 30), holes: [] }])));
            expect(down.length).toBeGreaterThan(20);
            // The helix is fitted inside the innermost pass, so its radius is read off its points.
            const cx = down.reduce((sum, d) => sum + d.to[0], 0) / down.length;
            const cy = down.reduce((sum, d) => sum + d.to[1], 0) / down.length;
            const r = Math.hypot(down[0].to[0] - cx, down[0].to[1] - cy);
            expect(down.every((d) => Math.abs(Math.hypot(d.to[0] - cx, d.to[1] - cy) - r) < 0.02)).toBe(true);
            for (const { from, to } of down) {
                expect((from[2] - to[2]) / Math.hypot(to[0] - from[0], to[1] - from[1])).toBeLessThanOrEqual(0.05 / (2 * Math.PI * r) * 1.01);
            }
        });

        it('leads onto and off the finishing pass inside the pocket, and runs on past its start by the overlap', () => {
            const plain = op();
            plain.pocket.finishingPass = true;
            const o = op();
            Object.assign(o.pocket, { finishingPass: true, finishingOverlap: 4, leadIn: { on: true, radius: 1, sweep: 90, length: 1 }, sameAsLeadIn: true });
            const before = pocketToolpath(plain, g, picked([{ z: -5, outer: rect(40, 30), holes: [] }]));
            const path = pocketToolpath(o, g, picked([{ z: -5, outer: rect(40, 30), holes: [] }]));
            const leadMoves = pieces(path, ['lead']).filter(({ from, to }) => from[2] === -5 && to[2] === -5);
            expect(leadMoves.length).toBeGreaterThan(4);
            keepsClear(path, { z: -5, outer: rect(40, 30), holes: [] }, 3);
            const cut = (p: Toolpath) => pieces(p, ['cut', 'lead']).filter(({ from, to }) => from[2] === -5 && to[2] === -5 && toLoops([to[0], to[1]], [rect(40, 30)]).d < 3 + 0.02 && toLoops([from[0], from[1]], [rect(40, 30)]).d < 3 + 0.02)
                .reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
            // Along the walls: the overlap more than before (the leads touch the wall pass only where they meet it).
            expect(cut(path) - cut(before)).toBeGreaterThan(4 - 1e-6);
            expect(cut(path) - cut(before)).toBeLessThan(4 + 0.5);
            // Same as lead-in belongs to the lead-out: with the lead-out off only the lead-in is made.
            const inOnly = op();
            Object.assign(inOnly.pocket, { finishingPass: true, leadIn: { on: true, radius: 1, sweep: 90, length: 1 }, leadOut: { on: false, radius: 1, sweep: 90, length: 1 }, sameAsLeadIn: true });
            const fewer = pieces(pocketToolpath(inOnly, g, picked([{ z: -5, outer: rect(40, 30), holes: [] }])), ['lead']).filter(({ from, to }) => from[2] === -5 && to[2] === -5);
            expect(fewer.length).toBeGreaterThan(0);
            expect(fewer.length).toBeLessThan(leadMoves.length);
            // Without a finishing pass there are no leads.
            const rough = op();
            Object.assign(rough.pocket, { leadIn: { on: true, radius: 1, sweep: 90, length: 1 } });
            expect(pieces(pocketToolpath(rough, g, picked([pocket])), ['lead'])).toEqual([]);
        });
    });
});
