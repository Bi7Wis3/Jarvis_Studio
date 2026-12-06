import { describe, expect, it } from 'vitest';
import { adaptive3dToolpath, newAdaptive3dOperation, routeThrough, type Adaptive3dOperation } from './adaptive3d';
import { MODEST_FEED, type JobGeometry, type Vec3 } from './job';
import {
    ballMill, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { profileHeight } from './simulate';
import { type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
// A block with a closed pocket 14 x 12, its floor at 4.
const pocketBlock = prismShape([
    { x0: -15, y0: -15, x1: 15, y1: -6, top: 10 }, { x0: -15, y0: 6, x1: 15, y1: 15, top: 10 },
    { x0: -15, y0: -6, x1: -7, y1: 6, top: 10 }, { x0: 7, y0: -6, x1: 15, y1: 6, top: 10 },
    { x0: -7, y0: -6, x1: 7, y1: 6, top: 4 },
], -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};
const op = (tool: CamTool, change?: (o: Adaptive3dOperation) => void) => {
    const o = newAdaptive3dOperation('a', 'Adaptive1', tool);
    // Down to the plate's top and the stock left on it.
    o.heights.bottom = { mode: 'model bottom', offset: 5.5 };
    o.adaptive3d.maxStepdown = 4;
    change?.(o);
    return o;
};
/**
 * A round housing like a real part: a disc of radius 65 and height 31 with a pocket of radius 57 down to 5, three
 * bosses of radius 5 up to 12 on its floor, and through holes (smaller than the 6 mm tool, so its drop is the same
 * with or without them). The true drop leaves the holes out.
 */
function bowlShape(): Shape {
    const holes = [
        ...[45, 135, 225, 315].map((d) => ({ x: 40 * Math.cos(d * Math.PI / 180), y: 40 * Math.sin(d * Math.PI / 180), r: 2.5 })),
        ...[0, 90, 180, 270].map((d) => ({ x: 61 * Math.cos(d * Math.PI / 180), y: 61 * Math.sin(d * Math.PI / 180), r: 1.5 })),
    ];
    const bosses = [0, 120, 240].map((d) => ({ x: 25 * Math.cos(d * Math.PI / 180), y: 25 * Math.sin(d * Math.PI / 180) }));
    const mesh: number[] = [];
    const at = (r: number, a: number, z: number) => [r * Math.cos(a), r * Math.sin(a), z];
    const ring = (r0: number, r1: number, z: number) => {
        const steps = 720;
        for (let r = r0; r < r1 - 1e-9; r += 0.5) {
            const rr = Math.min(r1, r + 0.5);
            for (let k = 0; k < steps; k++) {
                const a0 = 2 * Math.PI * k / steps;
                const a1 = 2 * Math.PI * (k + 1) / steps;
                const m = (r + rr) / 2;
                const am = (a0 + a1) / 2;
                if (holes.some((h) => Math.hypot(m * Math.cos(am) - h.x, m * Math.sin(am) - h.y) < h.r)) {
                    continue;
                }
                mesh.push(...at(r, a0, z), ...at(rr, a0, z), ...at(rr, a1, z));
                if (r > 0) {
                    mesh.push(...at(r, a0, z), ...at(rr, a1, z), ...at(r, a1, z));
                }
            }
        }
    };
    ring(57, 65, 31);
    ring(0, 57, 5);
    for (const b of bosses) {
        for (let k = 0; k < 96; k++) {
            const a0 = 2 * Math.PI * k / 96;
            const a1 = 2 * Math.PI * (k + 1) / 96;
            mesh.push(b.x, b.y, 12, b.x + 5 * Math.cos(a0), b.y + 5 * Math.sin(a0), 12, b.x + 5 * Math.cos(a1), b.y + 5 * Math.sin(a1), 12);
        }
    }
    // The underside, so the model starts at 0.
    mesh.push(-65, -65, 0, -64.9, -65, 0, -65, -64.9, 0);
    const parts = (x: number, y: number) => {
        const r = Math.hypot(x, y);
        return [
            { top: 31, d: Math.max(57 - r, r - 65, 0) },
            { top: 5, d: Math.max(r - 57, 0) },
            ...bosses.map((b) => ({ top: 12, d: Math.max(Math.hypot(x - b.x, y - b.y) - 5, 0) })),
        ];
    };
    return {
        mesh,
        height: (x, y) => Math.max(-Infinity, ...parts(x, y).filter((q) => q.d === 0).map((q) => q.top)),
        drop: (p, x, y) => Math.max(-Infinity, ...parts(x, y).filter((q) => q.d <= p.radius).map((q) => q.top - profileHeight(p, q.d))),
        model: { min: [-65, -65, 0], max: [65, 65, 31] },
    };
}
const plans = new Map<string, Toolpath>();
const plan = (shape: Shape, o: Adaptive3dOperation): Toolpath => {
    const key = `${shape.model.max} ${shape.mesh.length} ${o.tool.type} ${JSON.stringify([o.adaptive3d, o.heights])}`;
    if (!plans.has(key)) {
        const { g, s } = setup(shape);
        plans.set(key, adaptive3dToolpath(o, g, s));
    }
    return plans.get(key)!;
};

/**
 * Plays the path on a coarse stock of cells: for every level, which cells a flat tool of this radius has passed over.
 * Returns the widest bite taken by a cutting move (how far into uncut stock the tool's side reaches, measured from the
 * newly cut cells), and any plunge or rapid that went into uncut stock.
 */
function play(path: Toolpath, g: JobGeometry, radius: number, cell = 0.2) {
    const nx = Math.ceil((g.stock.max[0] - g.stock.min[0]) / cell);
    const ny = Math.ceil((g.stock.max[1] - g.stock.min[1]) / cell);
    // The height of the stock over each cell.
    const top = new Float32Array(nx * ny).fill(g.stock.max[2]);
    let rapidHits = 0;
    let plungeHits = 0;
    // The most any cell of stock is lowered by one move.
    let bite = 0;
    const widths: number[] = [];
    let area = 0;
    let travel = 0;
    path.moves.forEach((m, i) => {
        if (!i) {
            return;
        }
        const a = path.moves[i - 1].to;
        const b = m.to;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        let deepest = 0;
        if (m.kind !== 'cut' || Math.abs(a[2] - b[2]) > 1e-6) {
            area = 0;
            travel = 0;
        }
        // Above the stock there is nothing to touch.
        if (Math.min(a[2], b[2]) >= g.stock.max[2] - 1e-9) {
            return;
        }
        const n = Math.max(1, Math.ceil(len / (cell / 4)));
        for (let k = 1; k <= n; k++) {
            const q = [0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * k / n) as Vec3;
            let cut = 0;
            // Newly cut cells well inside the tool: the rim is left out, for the cells' coarseness and the slivers
            // roughing leaves.
            let deep = 0;
            const r = radius;
            for (let y = Math.max(0, Math.floor((q[1] - r - g.stock.min[1]) / cell)); y <= Math.min(ny - 1, Math.floor((q[1] + r - g.stock.min[1]) / cell)); y++) {
                for (let x = Math.max(0, Math.floor((q[0] - r - g.stock.min[0]) / cell)); x <= Math.min(nx - 1, Math.floor((q[0] + r - g.stock.min[0]) / cell)); x++) {
                    if (Math.hypot(g.stock.min[0] + (x + 0.5) * cell - q[0], g.stock.min[1] + (y + 0.5) * cell - q[1]) <= r && top[y * nx + x] > q[2] + 1e-4) {
                        if (Math.hypot(g.stock.min[0] + (x + 0.5) * cell - q[0], g.stock.min[1] + (y + 0.5) * cell - q[1]) <= radius - cell - 0.15) {
                            deep++;
                        }
                        if (Math.hypot(g.stock.min[0] + (x + 0.5) * cell - q[0], g.stock.min[1] + (y + 0.5) * cell - q[1]) <= radius) {
                            deepest = Math.max(deepest, top[y * nx + x] - q[2]);
                        }
                        top[y * nx + x] = q[2];
                        cut++;
                    }
                }
            }
            const straightDown = len < 1e-6 && b[2] < a[2];
            if (deep > 2 && m.kind === 'rapid') {
                rapidHits++;
            } else if (deep > 2 && straightDown) {
                plungeHits++;
            }
            if (m.kind === 'cut' && Math.abs(a[2] - b[2]) < 1e-6) {
                // The newly cut area per length of travel is the width of cut.
                area += cut * cell * cell;
                travel += len / n;
                if (travel >= 1) {
                    widths.push(area / travel);
                    area = 0;
                    travel = 0;
                }
            }
        }
        bite = Math.max(bite, deepest);
    });
    widths.sort((u, v) => u - v);
    const at = (share: number) => widths[Math.min(widths.length - 1, Math.floor(share * widths.length))] ?? 0;
    return { bite, top, nx, ny, rapidHits, plungeHits, typical: at(0.5), high: at(0.99), worstWidth: at(1) };
}

describe('3D adaptive clearing', { timeout: 300000 }, () => {
    it('makes a new operation with light starting values', () => {
        const o = newAdaptive3dOperation('a', 'Adaptive1', flatMill(6));
        expect(o.type).toBe('adaptive3d');
        expect(o.adaptive3d).toMatchObject({ optimalLoad: 1.2, maxStepdown: 1.5, direction: 'climb', stockToLeave: true, radialStock: 0.5, axialStock: 0.5 });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('clears round a boss from beside the stock: no helix, no plunge or rapid into stock, floor cleared', () => {
        const path = plan(boxOnPlate, op(flatMill(6)));
        const { g } = setup(boxOnPlate);
        const result = play(path, g, 3);
        expect(result.rapidHits).toBe(0);
        expect(result.plungeHits).toBe(0);
        // The floor at 0.5 (the stock left) everywhere beyond the boss's skin and a little.
        let high = 0;
        for (let y = 0; y < result.ny; y++) {
            for (let x = 0; x < result.nx; x++) {
                const px = g.stock.min[0] + (x + 0.5) * 0.2;
                const py = g.stock.min[1] + (y + 0.5) * 0.2;
                if (Math.hypot(Math.max(Math.abs(px) - 6, 0), Math.max(Math.abs(py) - 4, 0)) > 1.5 && result.top[y * result.nx + x] > 0.5 + 1e-3) {
                    high++;
                }
            }
        }
        expect(high).toBeLessThan(0.002 * result.nx * result.ny);
        // The width of cut stays near the load, well short of the tool's width.
        console.log(`boss: width of cut, typical ${result.typical.toFixed(2)}, 99 % ${result.high.toFixed(2)}, widest ${result.worstWidth.toFixed(2)}`);
        expect(result.high).toBeLessThan(2.1);
        expect(result.worstWidth).toBeLessThan(3);
    });

    it('enters a closed pocket by a helix and clears it', () => {
        const path = plan(pocketBlock, op(flatMill(6), (x) => {
            x.heights.bottom = { mode: 'model bottom', offset: 9.5 };
        }));
        const { g } = setup(pocketBlock);
        const result = play(path, g, 3);
        expect(result.rapidHits).toBe(0);
        expect(result.plungeHits).toBe(0);
        // The middle of the pocket comes down to its floor and the stock left on it.
        const at = (x: number, y: number) => result.top[Math.floor((y - g.stock.min[1]) / 0.2) * result.nx + Math.floor((x - g.stock.min[0]) / 0.2)];
        for (const [x, y] of [[0, 0], [4, 3], [-4, -3], [5.5, 0], [0, 4.5]]) {
            expect(at(x, y), `${x},${y}`).toBeLessThanOrEqual(4.5 + 1e-3);
        }
        console.log(`pocket: width of cut, typical ${result.typical.toFixed(2)}, 99 % ${result.high.toFixed(2)}, widest ${result.worstWidth.toFixed(2)}`);
        const sloped = path.moves.filter((m, i) => m.kind === 'plunge' && i && Math.hypot(m.to[0] - path.moves[i - 1].to[0], m.to[1] - path.moves[i - 1].to[1]) > 1e-3);
        expect(sloped.length).toBeGreaterThan(20);
    });

    it('never gouges, keeping the stock to leave', () => {
        const slack = Math.SQRT2 * RES;
        for (const shape of [boxOnPlate, dome, pocketBlock]) {
            for (const tool of [flatMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => {
                    if (shape === pocketBlock) {
                        x.heights.bottom = { mode: 'model bottom', offset: 9.5 };
                    }
                });
                const found = worstGouge(plan(shape, o), tool, shape, slack, 0.1, o.adaptive3d.tolerance);
                expect(found.depth, `${tool.type} at ${found.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('cuts in levels, and starts and ends at clearance height', () => {
        const path = plan(boxOnPlate, op(flatMill(6)));
        const { g } = setup(boxOnPlate);
        const zs = new Set(feedPieces(path, ['cut']).map(({ to }) => Number(to[2].toFixed(4))));
        expect([...zs].sort((a, b) => b - a)).toEqual([5, 1, 0.5]);
        const clearance = g.stock.max[2] + 15;
        expect(clearanceEnds(path)).toEqual([clearance, clearance]);
    });

    it('clears a bowl with 10 mm of stock round it, never more than a stepdown deep at once, in good time', () => {
        const bowl = bowlShape();
        const g = jobFor(bowl, 10, 0);
        const s = surfaceOf(bowl, g, 0.37);
        const o = newAdaptive3dOperation('a', 'Adaptive1', flatMill(6));
        const t0 = performance.now();
        const path = adaptive3dToolpath(o, g, s);
        const t = performance.now() - t0;
        const result = play(path, g, 3, 0.37);
        expect(result.bite).toBeLessThanOrEqual(o.adaptive3d.maxStepdown + o.adaptive3d.tolerance);
        console.log(`bowl: ${s.grid.nx} x ${s.grid.ny}, plan ${Math.round(t)} ms, ${path.moves.length} moves, ${path.cuttingMinutes.toFixed(0)} min; width typical ${result.typical.toFixed(2)}, 99 % ${result.high.toFixed(2)}, widest ${result.worstWidth.toFixed(2)}; rapid hits ${result.rapidHits}, plunge hits ${result.plungeHits}`);
        expect(t).toBeLessThan(30000);
        expect(result.high).toBeLessThan(2.4);
        // About the area to clear over the load, level by level, and not many times that.
        expect(path.cuttingMinutes).toBeLessThan(1650);
        expect(result.rapidHits).toBe(0);
        expect(result.plungeHits).toBe(0);
    });

    it('links round what is in the way when that is short enough', () => {
        // A wall along x = 5 from y = -10 to 3.
        const ok = (q: [number, number]) => !(Math.abs(q[0] - 5) < 0.5 && q[1] > -10 && q[1] < 3);
        expect(routeThrough([0, -1], [0, 1], ok, 1, 25)).toEqual([[0, 1]]);
        const round = routeThrough([0, 0], [10, 0], ok, 1, 25)!;
        expect(round.length).toBeGreaterThan(1);
        expect(round[round.length - 1]).toEqual([10, 0]);
        expect(Math.max(...round.map((q) => q[1]))).toBeGreaterThanOrEqual(3);
        expect(routeThrough([0, 0], [10, 0], ok, 1, 11)).toBeNull();
    });

    it('keeps clear, lower down, of what a level had to leave', () => {
        // A closed slot too narrow for the entry helix: nothing of it is cut at any level.
        const narrow = prismShape([
            { x0: -15, y0: -15, x1: 15, y1: -3.75, top: 10 }, { x0: -15, y0: 3.75, x1: 15, y1: 15, top: 10 },
            { x0: -15, y0: -3.75, x1: -8, y1: 3.75, top: 10 }, { x0: 8, y0: -3.75, x1: 15, y1: 3.75, top: 10 },
            { x0: -8, y0: -3.75, x1: 8, y1: 3.75, top: 0 },
        ], -5);
        const o = op(flatMill(6), (x) => {
            x.adaptive3d.maxStepdown = 1.5;
            x.heights.bottom = { mode: 'model bottom', offset: 5.5 };
        });
        const path = plan(narrow, o);
        const result = play(path, setup(narrow).g, 3);
        expect(result.bite).toBeLessThanOrEqual(1.5 + o.adaptive3d.tolerance);
        expect(result.rapidHits).toBe(0);
        expect(result.plungeHits).toBe(0);
    });

    it('takes the walls to the stock to leave, within a thousandth of a millimetre', () => {
        const [x0, y0, x1, y1] = [-8.1234, -5.4321, 6.5678, 7.2468];
        const boss = prismShape([{ x0: -20, y0: -20, x1: 20, y1: 20, top: 0 }, { x0, y0, x1, y1, top: 6 }], -5);
        const o = op(flatMill(6), (x) => {
            x.adaptive3d.stockToLeave = false;
            x.adaptive3d.tolerance = 0.001;
            x.adaptive3d.maxStepdown = 3;
        });
        let nearest = Infinity;
        const path = plan(boss, o);
        path.moves.forEach((m, i) => {
            if (!i) {
                return;
            }
            const a = path.moves[i - 1].to;
            const n = Math.max(1, Math.ceil(Math.hypot(m.to[0] - a[0], m.to[1] - a[1], m.to[2] - a[2]) / 0.02));
            for (let k = 0; k <= n; k++) {
                const [x, y, z] = [0, 1, 2].map((c) => a[c] + (m.to[c] - a[c]) * k / n);
                if (z < 5.999) {
                    nearest = Math.min(nearest, Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)));
                }
            }
        });
        expect(nearest).toBeGreaterThan(3 - 0.001);
        expect(nearest).toBeLessThan(3 + 0.002);
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        const run = (o: Adaptive3dOperation) => () => adaptive3dToolpath(o, g, s);
        expect(() => adaptive3dToolpath(op(flatMill()), g, { ...s, model: new Float32Array(s.model.length).fill(-Infinity) })).toThrow('There is no model to machine');
        expect(run({ ...op(flatMill()), tool: newTool('turning general', 't', 1) })).toThrow('needs a milling tool');
        expect(run({ ...op(flatMill()), tool: ballMill(6) })).toThrow('needs a tool with a flat end');
        expect(run(op(flatMill(), (x) => { x.adaptive3d.optimalLoad = 0; }))).toThrow('The optimal load must be more than 0');
        expect(run(op(flatMill(), (x) => { x.adaptive3d.optimalLoad = 7; }))).toThrow('at most 6 mm');
        expect(run(op(flatMill(), (x) => { x.adaptive3d.maxStepdown = 0; }))).toThrow('The maximum stepdown must be more than 0');
    });
});
