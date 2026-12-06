import { describe, expect, it } from 'vitest';
import { MODEST_FEED, type JobGeometry } from './job';
import { newParallelOperation, parallelToolpath, type ParallelOperation } from './parallel3d';
import {
    ballMill, bigPart, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, wedgeShape, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { cellSize } from './simulate';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
const wedge = wedgeShape(-10, 10, -18, 18, 9, plate, -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};

const op = (tool: CamTool, change?: (o: ParallelOperation) => void) => {
    const o = newParallelOperation('p', 'Parallel1', tool);
    change?.(o);
    return o;
};

const plan = (shape: Shape, o: ParallelOperation): Toolpath => {
    const { g, s } = setup(shape);
    return parallelToolpath(o, g, s);
};

describe('3D parallel', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newParallelOperation('p', 'Parallel1', ballMill(6));
        expect(o.type).toBe('parallel3d');
        expect(o.parallel).toMatchObject({ tolerance: 0.02, stepover: 0.6, passAngle: 0, direction: 'both', multipleDepths: false, maxStepdown: 1.5, machineOutside: false });
        expect(o.heights.bottom).toEqual({ mode: 'model bottom', offset: 0 });
        expect(o.heights.top).toEqual({ mode: 'stock top', offset: 0 });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('never gouges the true shape with flat, ball and bull-nose tools', () => {
        const slack = Math.SQRT2 * RES;
        const worst: string[] = [];
        for (const [name, shape] of [['box', boxOnPlate], ['dome', dome], ['wedge', wedge]] as const) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => {
                    x.parallel.stepover = 1.2;
                    x.parallel.passAngle = name === 'dome' ? 30 : 0;
                });
                const path = plan(shape, o);
                // The wedge's own drop-cutter holds away from its ends in Y.
                const where = name === 'wedge' ? (_x: number, y: number) => Math.abs(y) < 18 - 3 - slack : undefined;
                // The model is sampled at cell centres: a sloped top ending at an edge reads up to its slope times half
                // a cell low there (the wedge's slope is 0.45).
                const sampled = name === 'wedge' ? 0.45 * RES / 2 : 0;
                const g = worstGouge(path, tool, shape, slack, 0.08, o.parallel.tolerance + sampled, where);
                worst.push(`${name} ${tool.type}: ${g.depth.toFixed(4)} at ${g.at}`);
                expect(g.depth, `${name} ${tool.type} at ${g.at}`).toBeLessThan(1e-3);
            }
        }
        console.log('parallel worst gouge beyond one cell sideways:', worst.join('; '));
    });

    it('covers the part: passes a stepover apart at most, every model cell passed near enough', () => {
        const o = op(ballMill(6));
        const path = plan(dome, o);
        const ys = [...new Set(feedPieces(path, ['cut']).map((pc) => Number(pc.to[1].toFixed(6))))].sort((a, b) => a - b);
        let gap = 0;
        for (let i = 1; i < ys.length; i++) {
            gap = Math.max(gap, ys[i] - ys[i - 1]);
        }
        expect(gap).toBeLessThanOrEqual(o.parallel.stepover + 1e-9);
        // Every model cell within half a stepover and a cell of the tool's centre path.
        const { s } = setup(dome);
        const bucket = new Map<string, [number, number][]>();
        for (const { from, to } of feedPieces(path, ['cut'])) {
            const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.1));
            for (let i = 0; i <= n; i++) {
                const x = from[0] + (to[0] - from[0]) * i / n;
                const y = from[1] + (to[1] - from[1]) * i / n;
                const key = `${Math.floor(x)},${Math.floor(y)}`;
                (bucket.get(key) ?? bucket.set(key, []).get(key)!).push([x, y]);
            }
        }
        const reach = o.parallel.stepover / 2 + cellSize(s.grid);
        let missed = 0;
        for (let j = 0; j < s.grid.ny; j++) {
            for (let i = 0; i < s.grid.nx; i++) {
                if (!(s.model[j * s.grid.nx + i] > -Infinity)) {
                    continue;
                }
                const x = s.grid.x0 + (i + 0.5) * s.grid.cellX;
                const y = s.grid.y0 + (j + 0.5) * s.grid.cellY;
                let near = false;
                for (let a = -1; a <= 1 && !near; a++) {
                    for (let b = -1; b <= 1 && !near; b++) {
                        near = (bucket.get(`${Math.floor(x) + a},${Math.floor(y) + b}`) ?? []).some((q) => Math.hypot(q[0] - x, q[1] - y) <= reach);
                    }
                }
                if (!near) {
                    missed++;
                }
            }
        }
        expect(missed).toBe(0);
    });

    it('starts and ends at clearance height and zig-zags with the tool down between passes', () => {
        const o = op(ballMill(6));
        const path = plan(boxOnPlate, o);
        const { g } = setup(boxOnPlate);
        const clearance = g.stock.max[2] + 15;
        expect(clearanceEnds(path)).toEqual([clearance, clearance]);
        // One entry from above; every other pass linked with the tool down.
        const entries = (p: Toolpath) => p.moves.filter((m, i) => m.kind === 'plunge' && p.moves[i - 1]?.kind === 'rapid').length;
        expect(entries(path)).toBe(1);
        expect(path.lowestZ).toBeGreaterThanOrEqual(g.model.min[2] - 1e-9);
        // With no stay-down distance every pass is entered again from above.
        const apart = plan(boxOnPlate, op(ballMill(6), (x) => {
            x.linking.stayDown = 0;
        }));
        const passes = Math.ceil((36 + 6) / 0.6 - 1e-9) + 1;
        expect(entries(apart)).toBe(passes);
    });

    it('cuts one way when asked: climb runs every pass the same way', () => {
        const path = plan(boxOnPlate, op(ballMill(6), (x) => {
            x.parallel.direction = 'climb';
        }));
        // Clockwise spindle, passes stepping +Y: climb runs -X along every pass.
        for (const { from, to } of feedPieces(path, ['cut'])) {
            if (Math.abs(to[1] - from[1]) < 1e-9 && Math.abs(to[0] - from[0]) > 1e-6) {
                expect(to[0]).toBeLessThan(from[0]);
            }
        }
    });

    it('leaves out the stretches clear of the part unless asked to machine outside', () => {
        // A dome alone: around it the tool would be at the floor.
        const lone = domeShape(0, 0, 12, { x0: -1, y0: -1, x1: 1, y1: 1, top: 0 }, -5);
        const g = jobFor(lone, 2, 1);
        const s = surfaceOf(lone, g, RES);
        const inside = parallelToolpath(op(ballMill(6)), g, s);
        // The dome's edge counts as one cell further out: walls are covered to the next cell centre.
        for (const { to } of feedPieces(inside, ['cut'])) {
            expect(Math.hypot(to[0], to[1])).toBeLessThan(12 + 3 + 0.3 + 1.5 * RES);
        }
        const all = parallelToolpath(op(ballMill(6), (x) => {
            x.parallel.machineOutside = true;
        }), g, s);
        const far = feedPieces(all, ['cut']).some(({ to }) => Math.hypot(to[0], to[1]) > 16);
        expect(far).toBe(true);
        expect(Math.min(...feedPieces(all, ['cut']).map(({ to }) => to[2]))).toBeCloseTo(g.model.min[2], 6);
    });

    it('roughs in levels when asked, never below each level, and leaves stock when asked', () => {
        const o = op(flatMill(6), (x) => {
            x.parallel.multipleDepths = true;
            x.parallel.maxStepdown = 3;
            x.parallel.stepover = 2;
        });
        const path = plan(boxOnPlate, o);
        const zs = new Set(feedPieces(path, ['cut']).map(({ to }) => Number(to[2].toFixed(6))));
        // Stock top 9, levels 6, 3, 0 and the bottom; the box top 8 is cut at every level above it.
        for (const z of [6, 8, 3, 0]) {
            expect(zs.has(z), `${z}`).toBe(true);
        }
        const left = plan(boxOnPlate, op(flatMill(6), (x) => {
            x.parallel.stockToLeave = true;
            x.parallel.axialStock = 0.5;
            x.parallel.radialStock = 0.3;
            x.parallel.stepover = 2;
            // Thinning may move a pass by the tolerance, also beside the rounded edge of the stock left.
            x.parallel.tolerance = 0.00001;
        }));
        let seen = 0;
        for (const { from, to } of feedPieces(left, ['cut'])) {
            for (let i = 0; i <= 20; i++) {
                const q = [0, 1, 2].map((k) => from[k] + (to[k] - from[k]) * i / 20);
                if (Math.abs(q[0]) < 2.5 && Math.abs(q[1]) < 1.5) {
                    expect(q[2]).toBeCloseTo(8.5, 4);
                    seen++;
                }
            }
        }
        expect(seen).toBeGreaterThan(0);
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        expect(() => parallelToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Parallel needs a milling tool');
        const noDia = flatMill(6);
        noDia.body = { ...noDia.body, diameter: 0 };
        expect(() => parallelToolpath(op(noDia), g, s)).toThrow('The tool has no diameter');
        expect(() => parallelToolpath(op(ballMill(), (x) => { x.parallel.stepover = 0; }), g, s)).toThrow('The stepover must be more than 0');
        expect(() => parallelToolpath(op(ballMill(), (x) => {
            x.parallel.stockToLeave = true;
            x.parallel.radialStock = -1;
        }), g, s)).toThrow('The stock to leave cannot be less than 0');
        expect(() => parallelToolpath(op(ballMill(), (x) => {
            x.parallel.multipleDepths = true;
            x.parallel.maxStepdown = 0;
        }), g, s)).toThrow('The maximum stepdown must be more than 0');
        expect(() => parallelToolpath(op(ballMill(), (x) => { x.feeds.cutting = 0; }), g, s)).toThrow('feedrates must be more than 0');
        const empty = { ...s, model: new Float32Array(s.model.length).fill(-Infinity) };
        expect(() => parallelToolpath(op(ballMill()), g, empty)).toThrow('There is no model to machine');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        let t0 = performance.now();
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const tSurface = performance.now() - t0;
        t0 = performance.now();
        const path = parallelToolpath(op(ballMill(6)), g, s);
        const tPlan = performance.now() - t0;
        console.log(`parallel 120 mm: surface ${Math.round(tSurface)} ms (${s.grid.nx} x ${s.grid.ny} cells of ${cellSize(s.grid).toFixed(3)} mm), plan ${Math.round(tPlan)} ms, ${path.moves.length} moves`);
        expect(tPlan).toBeLessThan(20000);
    });
});
