import { describe, expect, it } from 'vitest';
import type { JobGeometry, Vec3 } from './job';
import { compare, modelHeights, Simulation, stockGrid, toolProfile, profileHeight, toolSolid, CELL_GOUGE, CELL_REST, type SimOperationInput } from './simulate';
import type { Move, Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

// Stock 40 x 40 x 20, top at Z 0.
const geometry = (size = 40, depth = 20): JobGeometry => ({
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-size / 2 + 1, -size / 2 + 1, -depth], max: [size / 2 - 1, size / 2 - 1, -1] },
    stock: { min: [-size / 2, -size / 2, -depth], max: [size / 2, size / 2, 0] },
});

const tool = (type: string, diameter: number, extra: Record<string, number> = {}): CamTool => {
    const t = newTool(type, type, 1);
    t.body = { ...t.body, diameter, ...extra };
    return t;
};

const path = (moves: Move[]): Toolpath => ({ moves, cuttingMinutes: 0, lowestZ: Math.min(...moves.map((m) => m.to[2])) });
const rapid = (x: number, y: number, z: number): Move => ({ kind: 'rapid', to: [x, y, z] });
const cut = (x: number, y: number, z: number, feed = 600): Move => ({ kind: 'cut', to: [x, y, z], feed });
const op = (t: CamTool, moves: Move[], id = 'a'): SimOperationInput => ({ id, name: id, tool: t, path: path(moves), rpm: 10000 });

const run = (ops: SimOperationInput[], resolution = 0.1, g = geometry()) => {
    const s = new Simulation({ geometry: g, operations: ops, resolution });
    s.advanceTo(s.moves.length);
    return s;
};
const height = (s: Simulation, x: number, y: number) => {
    const g = s.grid;
    const i = Math.floor((x - g.x0) / g.cellX);
    const j = Math.floor((y - g.y0) / g.cellY);
    return s.heights[j * g.nx + i];
};

describe('simulation', () => {
    it('picks the cell size from the resolution with a cap on the cell count', () => {
        const g = stockGrid(geometry().stock, 0.1);
        expect(g.nx * g.ny).toBeLessThanOrEqual(160000);
        expect(g.cellX).toBeCloseTo(0.1, 6);
        const fine = stockGrid({ min: [0, 0, 0], max: [10, 10, 1] }, 0.05);
        expect(fine.nx).toBe(200);
    });

    it('reads tool ends', () => {
        const ball = toolProfile(tool('ball end mill', 6));
        expect(profileHeight(ball, 0)).toBe(0);
        expect(profileHeight(ball, 3)).toBeCloseTo(3, 9);
        const drill = toolProfile(tool('drill', 5, { 'taper-angle': 118, 'tip-diameter': 0 }));
        expect(drill.kind).toBe('cone');
        expect(profileHeight(drill, 2.5)).toBeCloseTo(2.5 / Math.tan(59 * Math.PI / 180), 9);
        const inch = tool('flat end mill', 0.25);
        inch.unit = 'inches';
        expect(toolProfile(inch).radius).toBeCloseTo(3.175, 9);
        expect(toolSolid(tool('flat end mill', 6)).height).toBe(60);
    });

    it('a flat end mill slot leaves a flat floor of the right width and depth', () => {
        const s = run([op(tool('flat end mill', 6), [rapid(-15, 0, 5), cut(-15, 0, -2), cut(15, 0, -2), rapid(15, 0, 5)])]);
        const c = s.cellSize;
        expect(height(s, 0, 0)).toBeCloseTo(-2, 5);
        expect(height(s, 0, 2.9)).toBeCloseTo(-2, 5);
        expect(height(s, 0, 3 + c)).toBe(0);
        expect(height(s, -18 - c, 0)).toBe(0);
        // Width: count cut cells across the slot.
        let count = 0;
        for (let y = -10; y < 10; y += c) {
            if (height(s, 0, y + c / 2) < -1) {
                count++;
            }
        }
        expect(Math.abs(count * c - 6)).toBeLessThanOrEqual(2 * c);
        expect(s.collisions).toEqual([]);
    });

    it('a ball mill leaves the right cusps between passes', () => {
        const step = 2;
        const s = run([op(tool('ball end mill', 6), [
            rapid(-15, 0, 5), cut(-15, 0, -3), cut(15, 0, -3), cut(15, step, -3), cut(-15, step, -3), rapid(-15, step, 5),
        ])], 0.05);
        // At each cell's centre: the lower of the two spheres' surfaces.
        const expected = (y: number) => Math.min(...[0, step].map((p) => Math.abs(y - p) <= 3 ? 3 - Math.sqrt(9 - (y - p) ** 2) : Infinity)) - 3;
        for (const y of [-2.5, -1, 0, 0.6, 0.98, 1, 1.02, 1.5, 3.9]) {
            const centre = s.grid.y0 + (Math.floor((y - s.grid.y0) / s.grid.cellY) + 0.5) * s.grid.cellY;
            expect(height(s, 0, y)).toBeCloseTo(expected(centre), 4);
        }
        const cusp = 3 - Math.sqrt(9 - (step / 2) ** 2);
        expect(height(s, 0, 0.99) + 3).toBeCloseTo(cusp, 1);
    });

    it('a ramping move cuts a sloped floor', () => {
        const s = run([op(tool('flat end mill', 4), [rapid(-15, 0, 5), cut(-15, 0, 0), cut(15, 0, -6), rapid(15, 0, 5)])]);
        for (const x of [-10, -5, 0, 5, 10]) {
            const expected = -(x + 15) / 30 * 6;
            // A flat end cuts at its lowest edge: up to a radius ahead along the slope, within a cell.
            const lowest = -Math.min(30, x + 15 + 2) / 30 * 6;
            expect(height(s, x, 0)).toBeLessThanOrEqual(expected + 1e-6);
            expect(height(s, x, 0)).toBeCloseTo(lowest, 1);
        }
        const ball = run([op(tool('ball end mill', 4), [rapid(-15, 0, 5), cut(-15, 0, 0), cut(15, 0, -6), rapid(15, 0, 5)])]);
        expect(ball.heights.every((h) => h <= 0)).toBe(true);
        // On the path's centre line the ball's floor is where its sphere touches the slope.
        const slope = 6 / 30;
        const z = -15 * slope - 2 * (Math.sqrt(1 + slope * slope) - 1);
        expect(height(ball, 0, 0)).toBeCloseTo(z, 1);
    });

    it('takes the exact lowest point along sloped moves for every tool end', () => {
        const tools = [tool('ball end mill', 6), tool('bull nose end mill', 6, { 'corner-radius': 1 }),
            tool('chamfer mill', 6, { 'taper-angle': 30, 'tip-diameter': 1 }), tool('drill', 6, { 'taper-angle': 118, 'tip-diameter': 0 }),
            tool('radius mill', 6, { 'corner-radius': 1.5 })];
        for (const t of tools) {
            for (const [a, b] of [[[-10, -3, -1], [8, 4, -7]], [[5, 5, -8], [-6, 1, -0.5]]] as [Vec3, Vec3][]) {
                const s = run([op(t, [rapid(a[0], a[1], 5), { kind: 'plunge', to: a, feed: 100 }, cut(b[0], b[1], b[2], 300), { kind: 'cut', to: [b[0], b[1], 5], feed: 300 }])], 0.25);
                const p = toolProfile(t);
                const g = s.grid;
                let worst = 0;
                for (let j = 1; j < g.ny; j += 7) {
                    for (let i = 1; i < g.nx; i += 7) {
                        const x = g.x0 + (i + 0.5) * g.cellX;
                        const y = g.y0 + (j + 0.5) * g.cellY;
                        // Brute force: the move in 3000 steps.
                        let best = 0;
                        for (let n = 0; n <= 3000; n++) {
                            const f = n / 3000;
                            const r = Math.hypot(x - a[0] - (b[0] - a[0]) * f, y - a[1] - (b[1] - a[1]) * f);
                            if (r <= p.radius) {
                                best = Math.min(best, a[2] + (b[2] - a[2]) * f + profileHeight(p, r));
                            }
                        }
                        worst = Math.max(worst, Math.abs(s.heights[j * g.nx + i] - Math.max(best, -20)));
                    }
                }
                expect(worst, t.type).toBeLessThan(0.01);
            }
        }
    }, 60000);

    it('a drill leaves a cone', () => {
        const d = tool('drill', 6, { 'taper-angle': 90, 'tip-diameter': 0, 'flute-length': 20 });
        const s = run([op(d, [rapid(0, 0, 5), { kind: 'plunge', to: [0, 0, -5], feed: 100 }, rapid(0, 0, 5)])], 0.05);
        // 90 degrees: a 45 degree cone, the tip at -5.
        const centre = (v: number, o: number, c: number) => o + (Math.floor((v - o) / c) + 0.5) * c;
        for (const r of [0.5, 1, 2]) {
            const at = Math.hypot(centre(r, s.grid.x0, s.grid.cellX), centre(0, s.grid.y0, s.grid.cellY));
            expect(height(s, r, 0)).toBeCloseTo(-5 + at, 4);
        }
        expect(height(s, 3.2, 0)).toBe(0);
    });

    it('stepping forward in pieces equals jumping straight there', () => {
        const ops = [op(tool('ball end mill', 6), zigzag())];
        const a = new Simulation({ geometry: geometry(), operations: ops, resolution: 0.2 });
        const b = new Simulation({ geometry: geometry(), operations: ops, resolution: 0.2 });
        const target = a.timeAt(Math.floor(a.moves.length * 0.7), 0.4);
        for (let t = 0; t < target; t += target / 37) {
            a.seek(t);
        }
        a.seek(target);
        b.seek(target);
        expect(a.position).toEqual(b.position);
        expect(maxDiff(a.heights, b.heights)).toBeLessThan(1e-4);
        expect(a.owner).toEqual(b.owner);
    });

    it('going backward then forward equals a fresh run', () => {
        const ops = [op(tool('flat end mill', 6), zigzag(), 'a'), op(tool('ball end mill', 3), zigzag(-4), 'b')];
        const a = new Simulation({ geometry: geometry(), operations: ops, resolution: 0.2 });
        a.advanceTo(a.moves.length);
        a.advanceTo(30, 0.5);
        a.advanceTo(5);
        a.advanceTo(a.moves.length - 7, 0.25);
        const fresh = new Simulation({ geometry: geometry(), operations: ops, resolution: 0.2 });
        fresh.advanceTo(fresh.moves.length - 7, 0.25);
        expect(maxDiff(a.heights, fresh.heights)).toBeLessThan(1e-4);
        expect(a.owner).toEqual(fresh.owner);
        expect(a.toolPosition()).toEqual(fresh.toolPosition());
        expect(new Set(a.owner)).toEqual(new Set([0, 1, 2]));
    });

    it('reports rapids through the stock and moves deeper than the flutes, and nothing on a clean program', () => {
        const t = tool('flat end mill', 6, { 'flute-length': 3 });
        const bad = run([op(t, [rapid(-25, 0, 5), rapid(-25, 0, -1), rapid(0, 0, -1), rapid(0, 0, 5), rapid(10, 10, 5), cut(10, 10, -5, 100), rapid(10, 10, 5)])]);
        const kinds = bad.collisions.map((c) => [c.kind, c.move]);
        expect(kinds).toEqual([['rapid into stock', 2], ['deeper than the flutes', 5]]);
        expect(bad.collisions[0].depth).toBeCloseTo(1, 4);
        expect(bad.collisions[1].depth).toBeCloseTo(5, 4);
        const clean = run([op(tool('flat end mill', 6, { 'flute-length': 20 }), zigzag())]);
        expect(clean.collisions).toEqual([]);
    });

    it('sums time and distance by hand', () => {
        const t = tool('flat end mill', 6);
        const moves: Move[] = [rapid(0, 0, 10), rapid(10, 0, 10), { kind: 'plunge', to: [10, 0, -2], feed: 120 }, cut(30, 0, -2, 600),
            { kind: 'dwell', to: [30, 0, -2], seconds: 1.5 }, { kind: 'rapid', to: [30, 0, 10], feed: 3000 }];
        const s = new Simulation({ geometry: geometry(), operations: [op(t, moves)], rapidRate: 1000 });
        const o = s.operations[0];
        expect(o.rapidDistance).toBeCloseTo(10 + 12, 9);
        expect(o.cuttingDistance).toBeCloseTo(12 + 20, 9);
        expect(o.rapidTime).toBeCloseTo(10 / 1000 * 60 + 12 / 3000 * 60, 9);
        expect(o.cuttingTime).toBeCloseTo(12 / 120 * 60 + 20 / 600 * 60, 9);
        expect(o.dwellTime).toBe(1.5);
        expect(s.totalTime).toBeCloseTo(0.6 + 0.24 + 6 + 2 + 1.5, 9);
        // Time and timeline position are inverses.
        const p = s.positionAt(4);
        expect(p.index).toBe(2);
        expect(s.timeAt(p.index, p.fraction)).toBeCloseTo(4, 9);
        s.seek(4);
        expect(s.toolPosition()![2]).toBeCloseTo(10 - 12 * (4 - 0.6) / 6, 6);
        expect(s.positionAt(1e9)).toEqual({ index: s.moves.length, fraction: 0 });
    });

    it('rasterises the model and finds a gouge and a rest strip', () => {
        const g = geometry();
        // A box from -10 to 10 in X and Y, top at Z -2; given in model coordinates with Y up (frame z = model +y).
        const frame = { x: [1, 0, 0] as Vec3, y: [0, 0, -1] as Vec3, z: [0, 1, 0] as Vec3, origin: [0, 0, 0] as Vec3 };
        const top = (x: number, y: number): Vec3 => [x, -2, -y];
        const tris = [top(-10, -10), top(10, -10), top(10, 10), top(-10, -10), top(10, 10), top(-10, 10)].flat();
        const grid = stockGrid(g.stock, 0.25);
        const model = modelHeights(tris, null, frame, grid);
        const k = (x: number, y: number) => Math.floor((y - grid.y0) / grid.cellY) * grid.nx + Math.floor((x - grid.x0) / grid.cellX);
        expect(model[k(0, 0)]).toBeCloseTo(-2, 6);
        expect(model[k(15, 0)]).toBe(-Infinity);
        // The same box through indices.
        const indexed = modelHeights([...top(-10, -10), ...top(10, -10), ...top(10, 10), ...top(-10, 10)], [0, 1, 2, 0, 2, 3], frame, grid);
        expect(indexed).toEqual(model);

        const stock = new Float32Array(model.length).fill(-2);
        stock[k(0, 0)] = -3;
        for (let y = -10; y < 10; y += grid.cellY) {
            stock[k(5, y + grid.cellY / 2)] = -1;
        }
        const result = compare(stock, model, 0.01, grid);
        expect(result.gougeCells).toBe(1);
        expect(result.state[k(0, 0)]).toBe(CELL_GOUGE);
        expect(result.deepest!.depth).toBeCloseTo(1, 6);
        expect(Math.abs(result.deepest!.x)).toBeLessThanOrEqual(grid.cellX);
        expect(result.state[k(5, 0)]).toBe(CELL_REST);
        expect(result.restVolume).toBeCloseTo(20 * grid.cellX * 1, 1);
        // Outside the model nothing counts.
        expect(result.state[k(15, 0)]).toBe(0);
    });

    it('runs 20000 moves of a 6 mm tool on a 300 x 300 grid in a few seconds', () => {
        const g = geometry(150, 30);
        const moves: Move[] = [rapid(-70, -70, 5)];
        let z = 0;
        for (let i = 0; moves.length < 20000; i++) {
            const y = -70 + (i % 140);
            z = -1 - Math.floor(i / 140) * 0.5;
            moves.push(cut(-70, y, z, 1000));
            for (let x = -63; x <= 70; x += 7) {
                moves.push(cut(x, y, z + (x % 2 ? 0 : -0.1), 1000));
            }
            moves.push(rapid(70, y, 5), rapid(-70, y + 1, 5));
        }
        moves.length = 20000;
        const t0 = performance.now();
        const s = new Simulation({ geometry: g, operations: [op(tool('flat end mill', 6), moves)], resolution: 0.5 });
        expect(s.grid.nx).toBe(300);
        s.advanceTo(s.moves.length);
        const ms = performance.now() - t0;
        // A ball end on the same sloped moves takes the exact minimum by golden section.
        const t1 = performance.now();
        const ball = new Simulation({ geometry: g, operations: [op(tool('ball end mill', 6), moves)], resolution: 0.5 });
        ball.advanceTo(ball.moves.length);
        const ballMs = performance.now() - t1;
        console.log(`20000 moves, ${s.grid.nx} x ${s.grid.ny} cells: flat ${ms.toFixed(0)} ms, ball ${ballMs.toFixed(0)} ms`);
        // Generous: the machine may be busy.
        expect(ms).toBeLessThan(20000);
        expect(ballMs).toBeLessThan(40000);
    }, 60000);
});

describe('shaft and holder', () => {
    // A slot along X through the middle, cut level by level down to 15 mm.
    const slot = (): Move[] => [rapid(-10, 0, 5), ...[-5, -10, -15].flatMap((z) => [cut(-10, 0, z), cut(10, 0, z), rapid(10, 0, 5), rapid(-10, 0, 5)])];
    const kinds = (t: CamTool) => {
        const s = run([op(t, slot())], 0.25);
        return [...new Set(s.collisions.map((c) => c.kind))].sort();
    };

    it('says nothing while the holder stays above the stock', () => {
        const t = tool('flat end mill', 6, { 'flute-length': 20, 'shoulder-length': 20, 'body-length': 25, 'shaft-diameter': 6 });
        t.holder = { description: 'Collet chuck', sections: [{ diameter: 30, length: 0 }, { diameter: 30, length: 20 }] };
        expect(kinds(t)).toEqual([]);
    });

    it('finds the holder in the stock beside a slot deeper than the tool sticks out', () => {
        const t = tool('flat end mill', 6, { 'flute-length': 8, 'shoulder-length': 8, 'body-length': 10, 'shaft-diameter': 6 });
        t.holder = { description: 'Collet chuck', sections: [{ diameter: 30, length: 0 }, { diameter: 30, length: 20 }] };
        const s = run([op(t, slot())], 0.25);
        const hits = s.collisions.filter((c) => c.kind === 'holder into stock');
        expect(hits.length).toBeGreaterThan(0);
        // The holder's face is 10 mm above the tip: 5 mm into the stock at the last level.
        expect(Math.max(...hits.map((c) => c.depth))).toBeCloseTo(5, 3);
        expect(s.collisions.some((c) => c.kind === 'shaft into stock')).toBe(false);
        // Played again from the start, the same is found.
        s.reset();
        s.advanceTo(s.moves.length - 1, 1);
        expect(s.collisions.filter((c) => c.kind === 'holder into stock').length).toBe(hits.length);
    });

    it('finds a shaft thicker than the cutter in the stock, and none when it is no thicker', () => {
        const thick = tool('flat end mill', 6, { 'flute-length': 8, 'shoulder-length': 8, 'body-length': 40, 'shaft-diameter': 10 });
        expect(kinds(thick)).toEqual(['shaft into stock']);
        const plain = tool('flat end mill', 6, { 'flute-length': 8, 'shoulder-length': 8, 'body-length': 40, 'shaft-diameter': 6 });
        expect(kinds(plain)).toEqual([]);
    });
});

function zigzag(z = -2): Move[] {
    const moves: Move[] = [rapid(-15, -10, 5), { kind: 'plunge', to: [-15, -10, z], feed: 100 }];
    for (let y = -10, i = 0; y <= 10; y += 2.5, i++) {
        moves.push(cut(i % 2 ? -15 : 15, y, z), cut(i % 2 ? -15 : 15, y + 2.5, z - 0.5));
    }
    const last = moves[moves.length - 1].to;
    moves.push(rapid(last[0], last[1], 5));
    return moves;
}

function maxDiff(a: Float32Array, b: Float32Array): number {
    let m = 0;
    a.forEach((v, i) => {
        m = Math.max(m, Math.abs(v - b[i]));
    });
    return m;
}

describe('round stock in the simulation', () => {
    it('starts a standing cylinder at the top inside its circle and at the bottom outside it', () => {
        const g: JobGeometry = { ...geometry(), round: { axis: 'z', radius: 20, centre: [0, 0, -10] } };
        const s = run([], 0.5, g);
        expect(height(s, 0, 0)).toBeCloseTo(0);
        expect(height(s, 19, 0)).toBeCloseTo(0);
        expect(height(s, 19.5, 19.5)).toBeCloseTo(-20);
        s.reset();
        expect(height(s, 19.5, 19.5)).toBeCloseTo(-20);
    });

    it('starts a lying cylinder at its curved top, and counts a rapid into it, not past it', () => {
        // Along X: radius 10 about Y 0, Z -10 (top at Z 0, bottom at -20).
        const g: JobGeometry = { ...geometry(), stock: { min: [-20, -10, -20], max: [20, 10, 0] }, round: { axis: 'x', radius: 10, centre: [0, 0, -10] } };
        const s = run([], 0.25, g);
        expect(height(s, 5, 0.1)).toBeCloseTo(0, 1);
        // At the cell's centre (Y 6.125 for a 0.25 mm cell holding Y 6).
        expect(height(s, -12, 6)).toBeCloseTo(-10 + Math.sqrt(100 - 6.125 ** 2), 4);
        expect(height(s, 0, 9.95)).toBeLessThan(-8);
        // A rapid at Z -3 over Y 9 passes above the curved surface (-5.6 there); over Y 0 it runs into it.
        const clear = run([op(tool('flat end mill', 1), [rapid(-15, 9, 5), rapid(-15, 9, -3), rapid(15, 9, -3)])], 0.25, g);
        expect(clear.collisions.filter((c) => c.kind === 'rapid into stock')).toEqual([]);
        const into = run([op(tool('flat end mill', 1), [rapid(-25, 0, 5), rapid(-25, 0, -3), rapid(15, 0, -3)])], 0.25, g);
        expect(into.collisions.some((c) => c.kind === 'rapid into stock')).toBe(true);
    });
});
