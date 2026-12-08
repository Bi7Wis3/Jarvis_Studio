import { describe, expect, it } from 'vitest';
import { adaptiveToolpath, newAdaptiveOperation } from './adaptive';
import type { OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { insideRegion, loopArea, toLoops, toSegment } from './offset';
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
const lShape: PlanarRegion = { z: -5, outer: [[0, 0], [30, 0], [30, 12], [12, 12], [12, 30], [0, 30]], holes: [] };
const slot: PlanarRegion = { z: -5, outer: rect(30, 6.4), holes: [] };

// One depth, unless a test asks for more.
const op = (diameter = 6) => {
    const o = newAdaptiveOperation('a', 'Adaptive1', mill(diameter));
    o.adaptive.multipleDepths = false;
    return o;
};

// The default plan of the island pocket, made once for the tests that only read it.
let island: Toolpath | null = null;
const islandPath = (): Toolpath => island ??= adaptiveToolpath(op(), g, picked([pocket]));

const pieces = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3; kind: Move['kind'] }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to, kind: m.kind }] : []);
const along = (a: Vec3, b: Vec3, n = 8): P2[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
const standingAt = (r: PlanarRegion, z: number): P2[][] => r.holes.filter((_h, i) => {
    const top = r.holeTops?.[i];
    return typeof top !== 'number' || top > z + 1e-9;
});

/** Every feed move below the top of the stock keeps the tool centre in the area its edge may reach: no gouge. */
function keepsClear(path: Toolpath, region: PlanarRegion, radius: number, tolerance: number) {
    let worst = Infinity;
    const outside: P2[] = [];
    for (const { from, to } of pieces(path, ['cut', 'plunge', 'lead'])) {
        if (Math.min(from[2], to[2]) >= 0) {
            continue;
        }
        const holes = standingAt(region, Math.min(from[2], to[2]));
        for (const q of along(from, to)) {
            if (!insideRegion(q, { outer: region.outer, holes })) {
                outside.push(q);
            }
            worst = Math.min(worst, toLoops(q, [region.outer, ...holes]).d);
        }
    }
    expect(outside).toEqual([]);
    expect(worst).toBeGreaterThanOrEqual(radius - tolerance - 1e-6);
}

interface Sim {
    /** Widest fresh material met across the tool by a cut or lead after the entry. */
    width: number;
    widthAt: P2 | null;
    /** Floor the tool can reach and left standing. */
    leftover: P2[];
    /** Moves at the lift height that pass over material. */
    liftHits: P2[];
}

/**
 * Removes material on a grid following the moves of one level in order. Each 'cut' or 'lead' move at the level after
 * the entry is measured over windows of two cells of travel: the fresh cells met in a window (each counted where the
 * tool first touches it), projected across the direction of travel, give the width of cut.
 */
function simulate(path: Toolpath, region: PlanarRegion, level: number, slabTop: number, radius: number, tolerance: number, cell: number): Sim {
    const holes = standingAt(region, level);
    const floor = { outer: region.outer, holes };
    const xs = region.outer.map((q) => q[0]);
    const ys = region.outer.map((q) => q[1]);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    const nx = Math.ceil((Math.max(...xs) - x0) / cell);
    const ny = Math.ceil((Math.max(...ys) - y0) / cell);
    const centre = (i: number, j: number): P2 => [x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell];
    const material = new Uint8Array(nx * ny);
    const removed = new Uint8Array(nx * ny);
    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
            material[i * ny + j] = insideRegion(centre(i, j), floor) ? 1 : 0;
        }
    }
    /** The cells within r of the segment ab, with how far along it the disc of radius r first reaches each. */
    const capsule = (a: P2, b: P2, r: number, visit: (index: number, c: P2, t: number) => void) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const u: P2 = len > 1e-12 ? [(b[0] - a[0]) / len, (b[1] - a[1]) / len] : [1, 0];
        const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - r - x0) / cell));
        const i1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + r - x0) / cell));
        const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r - y0) / cell));
        const j1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + r - y0) / cell));
        for (let i = i0; i <= i1; i++) {
            const cx = x0 + (i + 0.5) * cell - a[0];
            for (let j = j0; j <= j1; j++) {
                const cy = y0 + (j + 0.5) * cell - a[1];
                const along = cx * u[0] + cy * u[1];
                const perp2 = cx * cx + cy * cy - along * along;
                if (perp2 > r * r) {
                    continue;
                }
                const half = Math.sqrt(r * r - perp2);
                if (along + half < 0 || along - half > len) {
                    continue;
                }
                visit(i * ny + j, [cx + a[0], cy + a[1]], Math.max(0, along - half));
            }
        }
    };
    const remove = (a: P2, b: P2) => capsule(a, b, radius, (index) => {
        removed[index] = 1;
    });

    let width = 0;
    let widthAt: P2 | null = null;
    const liftHits: P2[] = [];
    let entry: P2[] = [];
    let lastWasRamp = false;
    // Path travelled while measuring, and the window open on it.
    let travelled = 0;
    let window: { s0: number; p0: P2; cells: P2[] } | null = null;
    const flush = (end: P2) => {
        const w = window!;
        const dx = end[0] - w.p0[0];
        const dy = end[1] - w.p0[1];
        const l = Math.hypot(dx, dy);
        if (l > 1e-9 && w.cells.length) {
            const n: P2 = [-dy / l, dx / l];
            const bins = new Set(w.cells.map((c) => Math.floor(((c[0] - end[0]) * n[0] + (c[1] - end[1]) * n[1]) / cell)));
            if (bins.size * cell > width) {
                width = bins.size * cell;
                widthAt = end;
            }
        }
        window = { s0: w.s0 + 2 * cell, p0: end, cells: [] };
    };
    const onEntry = (q: P2) => entry.length > 1 && entry.some((a, i) => i > 0 && toSegment(q, entry[i - 1], a).d <= tolerance + 1e-6);

    path.moves.forEach((m, k) => {
        if (k === 0) {
            return;
        }
        const from = path.moves[k - 1].to;
        const to = m.to;
        const a: P2 = [from[0], from[1]];
        const b: P2 = [to[0], to[1]];
        const low = Math.min(from[2], to[2]);
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (low >= slabTop - 1e-9 || low < level - 1e-9) {
            window = null;
            lastWasRamp = false;
            return;
        }
        if (len > 1e-9 && from[2] > level + 1e-9 && Math.abs(from[2] - to[2]) < 1e-9 && m.kind !== 'plunge') {
            // At the lift height: nothing of the level may stand under the tool.
            capsule(a, b, radius - tolerance - cell, (index, c) => {
                if (material[index] && !removed[index]) {
                    liftHits.push(c);
                }
            });
            window = null;
            lastWasRamp = false;
            return;
        }
        if (m.kind === 'plunge' && len > 1e-9) {
            if (!lastWasRamp) {
                entry = [a];
            }
            entry.push(b);
            remove(a, b);
            window = null;
            lastWasRamp = true;
            return;
        }
        lastWasRamp = false;
        if (len < 1e-9 || m.kind === 'rapid' || m.kind === 'plunge' || (onEntry(a) && onEntry(b))) {
            remove(a, b);
            window = null;
            return;
        }
        const fresh: { c: P2; t: number }[] = [];
        capsule(a, b, radius, (index, c, t) => {
            if (material[index] && !removed[index]) {
                removed[index] = 1;
                fresh.push({ c, t });
            }
        });
        fresh.sort((u, v) => u.t - v.t);
        window ??= { s0: travelled, p0: a, cells: [] };
        const at = (s: number): P2 => [a[0] + (b[0] - a[0]) * (s - travelled) / len, a[1] + (b[1] - a[1]) * (s - travelled) / len];
        for (const { c, t } of fresh) {
            while (travelled + t >= window.s0 + 2 * cell) {
                flush(at(window.s0 + 2 * cell));
            }
            window.cells.push(c);
        }
        while (window.s0 + 2 * cell <= travelled + len) {
            flush(at(window.s0 + 2 * cell));
        }
        travelled += len;
    });

    // Floor the tool can reach: within (radius - tolerance - one cell) of a tool centre that keeps off the walls. Discs
    // about the edge of those centres cover it all.
    const centres = new Uint8Array(nx * ny);
    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
            const q = centre(i, j);
            centres[i * ny + j] = insideRegion(q, floor) && toLoops(q, [region.outer, ...holes]).d >= radius + tolerance ? 1 : 0;
        }
    }
    const reachable = new Uint8Array(centres);
    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
            const edge = centres[i * ny + j] && (i === 0 || j === 0 || i === nx - 1 || j === ny - 1
                || !centres[(i - 1) * ny + j] || !centres[(i + 1) * ny + j] || !centres[i * ny + j - 1] || !centres[i * ny + j + 1]);
            if (edge) {
                const q = centre(i, j);
                capsule(q, q, radius - tolerance - cell, (index) => {
                    reachable[index] = 1;
                });
            }
        }
    }
    const leftover: P2[] = [];
    for (let index = 0; index < nx * ny; index++) {
        if (reachable[index] && material[index] && !removed[index]) {
            leftover.push(centre(Math.floor(index / ny), index % ny));
        }
    }
    return { width, widthAt, leftover, liftHits };
}

/** All the checks on one level; returns the widest cut. */
function check(path: Toolpath, region: PlanarRegion, level: number, slabTop: number, load: number, radius = 3, tolerance = 0.05): number {
    const cell = load / 4;
    const sim = simulate(path, region, level, slabTop, radius, tolerance, cell);
    expect(sim.leftover, 'floor left standing').toEqual([]);
    expect(sim.liftHits, 'moves at the lift height over material').toEqual([]);
    return sim.width;
}

describe('2D adaptive clearing', { timeout: 60000 }, () => {
    it('makes a new operation with the documented starting values', () => {
        expect(op().adaptive).toMatchObject({
            tolerance: 0.05, optimalLoad: 1.2, minCuttingRadius: 0.6, maxStepdown: 3, direction: 'climb', stockToLeave: false,
            radialStock: 0, axialStock: 0, rampAngle: 2, helixDiameter: 5.4, rampClearance: 1, liftHeight: 0.5,
        });
        expect(op().adaptive.noEngagementFeed).toBe(op().feeds.cutting);
        expect(newAdaptiveOperation('a', 'A', mill(6)).adaptive.multipleDepths).toBe(true);
        expect(newAdaptiveOperation('a', 'A', mill(0.1)).adaptive.maxStepdown).toBe(0.1);
    });

    // The width of cut stays within twice the load in open areas, and within two and a half times it where passes
    // leave the edge of places narrower than the full rounding (the 3 mm of room beside the island); see the head of
    // adaptive.ts. One grid cell either side is the measuring error.
    const bound = (load: number) => 2 * load + 2 * (load / 4);
    const narrowBound = (load: number) => 2.5 * load + 2 * (load / 4);

    it('clears a pocket around an island without gouging, leaving no floor, at a bounded width of cut', () => {
        const path = islandPath();
        keepsClear(path, pocket, 3, 0.05);
        const width = check(path, pocket, -5, 0, 1.2);
        expect(width).toBeLessThanOrEqual(narrowBound(1.2));
        expect(width).toBeGreaterThanOrEqual(1.2 - 0.3);
        // Starts and ends at the clearance height; the bottom is the floor.
        expect(path.moves[0].to[2]).toBe(15);
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
        expect(path.lowestZ).toBe(-5);
    });

    it('clears an L-shaped pocket with a sharp inside corner', () => {
        const path = adaptiveToolpath(op(), g, picked([lShape]));
        keepsClear(path, lShape, 3, 0.05);
        const width = check(path, lShape, -5, 0, 1.2);
        expect(width).toBeLessThanOrEqual(bound(1.2));
    });

    it('holds the load with other loads and a conventional cut', () => {
        for (const [load, direction] of [[0.6, 'climb'], [2.4, 'conventional']] as const) {
            const o = op();
            Object.assign(o.adaptive, { optimalLoad: load, direction });
            const path = adaptiveToolpath(o, g, picked([pocket]));
            keepsClear(path, pocket, 3, 0.05);
            const width = check(path, pocket, -5, 0, load);
            expect(width).toBeLessThanOrEqual(narrowBound(load));
        }
    });

    it('ramps along a slot too narrow for a helix, and cuts only thin strips after the ramp', () => {
        const path = adaptiveToolpath(op(), g, picked([slot]));
        keepsClear(path, slot, 3, 0.05);
        const ramp = pieces(path, ['plunge']).filter(({ from, to }) => from[0] !== to[0] || from[1] !== to[1]);
        expect(ramp.length).toBeGreaterThan(0);
        for (const { from, to } of ramp) {
            const run = Math.hypot(to[0] - from[0], to[1] - from[1]);
            expect((from[2] - to[2]) / run).toBeLessThanOrEqual(Math.tan(2 * Math.PI / 180) * 1.0001);
        }
        const width = check(path, slot, -5, 0, 1.2);
        expect(width).toBeLessThanOrEqual(bound(1.2));
    });

    it('ramps in on a helix that starts the ramp clearance above the top', () => {
        const path = islandPath();
        const helix = pieces(path, ['plunge']).filter(({ from, to }) => from[0] !== to[0] || from[1] !== to[1]);
        expect(helix.length).toBeGreaterThan(20);
        for (const { from, to } of helix) {
            const run = Math.hypot(to[0] - from[0], to[1] - from[1]);
            expect((from[2] - to[2]) / run).toBeLessThanOrEqual(Math.tan(2 * Math.PI / 180) * 1.01);
        }
        expect(Math.max(...helix.map((h) => h.from[2]))).toBeCloseTo(1, 6);
        expect(Math.min(...helix.map((h) => h.to[2]))).toBeCloseTo(-5, 6);
        // The helix is as wide as asked: 5.4 mm across.
        const xs = helix.map((h) => h.to[0]);
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(5.4, 1);
    });

    it('steps down, the same plan at each level, and passes over an island below the upper levels', () => {
        const o = op();
        Object.assign(o.adaptive, { multipleDepths: true, maxStepdown: 2 });
        const path = adaptiveToolpath(o, g, picked([pocket]));
        expect([...new Set(pieces(path, ['cut']).map(({ to }) => to[2]))]).toEqual([-2, -4, -5]);
        const xy = (z: number) => pieces(path, ['cut']).filter(({ to }) => to[2] === z).map(({ to }) => `${to[0]},${to[1]}`);
        expect(xy(-4)).toEqual(xy(-2));
        expect(xy(-5)).toEqual(xy(-2));
        keepsClear(path, pocket, 3, 0.05);
        check(path, pocket, -2, 0, 1.2);
        check(path, pocket, -5, -4, 1.2);

        // The island stands 2 mm up from the floor at -5: the levels above its top go across it.
        Object.assign(o.adaptive, { maxStepdown: 1 });
        const low: PlanarRegion = { ...pocket, holeTops: [-3] };
        const over = adaptiveToolpath(o, g, picked([low]));
        keepsClear(over, low, 3, 0.05);
        const off = (to: number[]) => Math.hypot(to[0] - 6, to[1] - 2);
        const cuts = pieces(over, ['cut']).map(({ to }) => to);
        expect(Math.min(...cuts.filter((to) => to[2] >= -3 - 1e-9).map(off))).toBeLessThan(2);
        expect(Math.min(...cuts.filter((to) => to[2] < -3 - 1e-9).map(off))).toBeGreaterThanOrEqual(7 - 0.05 - 1e-6);
        check(over, low, -2, -1, 1.2);
        check(over, low, -5, -4, 1.2);
    });

    it('leaves the axial stock on an island top a level passes just above', () => {
        const o = op();
        Object.assign(o.adaptive, { multipleDepths: true, maxStepdown: 1, stockToLeave: true, radialStock: 0, axialStock: 0.2 });
        // The island's top at -3.1: the level at -3 would leave only 0.1 on it, so it keeps clear of the island there.
        const low: PlanarRegion = { ...pocket, holeTops: [-3.1] };
        const off = (to: number[]) => Math.hypot(to[0] - 6, to[1] - 2);
        const cuts = pieces(adaptiveToolpath(o, g, picked([low])), ['cut']).map(({ to }) => to);
        expect(Math.min(...cuts.filter((to) => Math.abs(to[2] + 3) < 1e-9).map(off))).toBeGreaterThanOrEqual(7 - 0.05 - 1e-6);
        expect(Math.min(...cuts.filter((to) => Math.abs(to[2] + 2) < 1e-9).map(off))).toBeLessThan(2);
    });

    it('climbs counter-clockwise along the walls, and the other way when asked', () => {
        const wall = (o: ReturnType<typeof op>) => {
            const path = adaptiveToolpath(o, g, picked([{ z: -5, outer: rect(40, 30), holes: [] }]));
            const cuts = pieces(path, ['cut']).map(({ to }) => [to[0], to[1]] as P2).filter((q) => toLoops(q, [rect(40, 30)]).d < 3 + 0.02);
            return Math.sign(loopArea(cuts));
        };
        expect(wall(op())).toBe(1);
        const o = op();
        o.adaptive.direction = 'conventional';
        expect(wall(o)).toBe(-1);
        const ccw = op();
        ccw.feeds.clockwise = false;
        expect(wall(ccw)).toBe(-1);
    });

    it('plans a 60 x 40 mm pocket with a 6 mm tool quickly', () => {
        const big: PlanarRegion = { z: -5, outer: rect(60, 40), holes: [] };
        const t0 = performance.now();
        const path = adaptiveToolpath(op(), g, picked([big]));
        const ms = performance.now() - t0;
        console.log('60 x 40 pocket planned in', ms.toFixed(0), 'ms');
        expect(ms).toBeLessThan(2000);
        const width = check(path, big, -5, 0, 1.2);
        expect(width).toBeLessThanOrEqual(bound(1.2));
    });

    it('refuses bad input in plain words', () => {
        const turning = op();
        turning.tool = { ...turning.tool, type: 'turning general' };
        expect(() => adaptiveToolpath(turning, g, picked([pocket]))).toThrow('Adaptive clearing needs a milling tool');
        expect(() => adaptiveToolpath(op(0), g, picked([pocket]))).toThrow('The tool has no diameter');
        expect(() => adaptiveToolpath(newAdaptiveOperation('a', 'A', mill(6, 3)), g, picked([pocket]))).toThrow('flat end');
        const slow = op();
        slow.feeds.cutting = 0;
        expect(() => adaptiveToolpath(slow, g, picked([pocket]))).toThrow('feedrates must be more than 0');
        const idle = op();
        idle.adaptive.noEngagementFeed = -1;
        expect(() => adaptiveToolpath(idle, g, picked([pocket]))).toThrow('feedrates must be more than 0');
        const none = op();
        none.adaptive.optimalLoad = 0;
        expect(() => adaptiveToolpath(none, g, picked([pocket]))).toThrow('The optimal load must be more than 0');
        const wide = op();
        wide.adaptive.optimalLoad = 6.5;
        expect(() => adaptiveToolpath(wide, g, picked([pocket]))).toThrow('at most 6 mm');
        expect(() => adaptiveToolpath(newAdaptiveOperation('a', 'A', mill(6, 2)), g, picked([{ z: -5, outer: rect(20, 14), holes: [] }]))).not.toThrow();
        const bull = newAdaptiveOperation('a', 'A', mill(6, 2));
        bull.adaptive.optimalLoad = 2.5;
        expect(() => adaptiveToolpath(bull, g, picked([pocket]))).toThrow('at most 2 mm');
        expect(() => adaptiveToolpath(op(), g, picked([]))).toThrow('Pick the floor of the pocket');
        expect(() => adaptiveToolpath(op(), g, picked([{ z: -5, outer: [], holes: [] }]))).toThrow('The pocket has no outline');
        const small: PlanarRegion = { z: -5, outer: rect(5, 5, 10, 20), holes: [] };
        expect(() => adaptiveToolpath(op(), g, picked([small]))).toThrow('The tool does not fit into the pocket at X10 Y20');
        const tight: PlanarRegion = { z: -5, outer: rect(6.2, 6.2, 10, 20), holes: [] };
        expect(() => adaptiveToolpath(op(), g, picked([tight]))).toThrow('There is no room to ramp into the pocket at X10 Y20');
    });
});
