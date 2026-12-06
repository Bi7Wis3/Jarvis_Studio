import { describe, expect, it } from 'vitest';
import { exactDrop, triangleIndex } from './dropExact';
import { MODEST_FEED, type JobGeometry } from './job';
import { newPencilOperation, pencilToolpath, type PencilOperation } from './pencil3d';
import {
    ballMill, bigPart, boxMesh, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, wedgeMesh, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { toolProfile } from './simulate';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const flatPlate = prismShape([plate], -5);
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
/** A step: the plate with its +X half 6 mm higher. */
const step = prismShape([plate, { x0: 0, y0: -18, x1: 18, y1: 18, top: 6 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};
const op = (tool: CamTool, change?: (o: PencilOperation) => void) => {
    const o = newPencilOperation('p', 'Pencil1', tool);
    change?.(o);
    return o;
};
const plan = (shape: Shape, o: PencilOperation): Toolpath => {
    const { g, s } = setup(shape);
    return pencilToolpath(o, g, s);
};
/** Entries from above: one for every separate line. */
const entries = (p: Toolpath) => p.moves.filter((m, i) => m.kind === 'plunge' && p.moves[i - 1]?.kind === 'rapid').length;

describe('3D pencil', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newPencilOperation('p', 'Pencil1', ballMill(3));
        expect(o.type).toBe('pencil3d');
        expect(o.pencil).toMatchObject({ tolerance: 0.02, bitangencyAngle: 20, minimumLength: 1 });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('runs one line along the foot of a step, where the tool touches wall and floor, on the floor', () => {
        for (const tool of [ballMill(6), flatMill(6), bullMill(6, 1)]) {
            const path = plan(step, op(tool));
            const cuts = feedPieces(path, ['cut']);
            expect(entries(path), tool.type).toBe(1);
            // Beyond the ends of the wall the line goes on round them, so only its straight part is checked.
            for (const { to } of cuts.filter((c) => Math.abs(c.to[1]) < 17 && Math.abs(c.from[1]) < 17)) {
                // The tool's side touches the wall: its middle a radius away, its tip on the floor.
                expect(to[0], tool.type).toBeCloseTo(-3, 0);
                expect(to[2], tool.type).toBeLessThan(tool.type === 'flat end mill' ? 0.05 : 0.4);
            }
            expect(cuts.some((c) => c.to[1] < -15) && cuts.some((c) => c.to[1] > 15)).toBe(true);
            const ys = cuts.map(({ to }) => to[1]);
            expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(30);
        }
    });

    it('goes round the foot of a boss and of a dome', () => {
        for (const [shape, radius] of [[boxOnPlate, null], [dome, Math.sqrt(15 * 15 - 3 * 3)]] as const) {
            const path = plan(shape, op(ballMill(6)));
            const cuts = feedPieces(path, ['cut']).filter(({ to }) => to[2] < 0.5);
            // All the way round: points of the path out to every side.
            for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
                expect(Math.max(...cuts.map(({ to }) => sign * to[axis]))).toBeGreaterThan(6);
            }
            const length = cuts.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
            expect(length).toBeGreaterThan(50);
            if (radius) {
                for (const { to } of cuts) {
                    expect(Math.abs(Math.hypot(to[0], to[1]) - radius)).toBeLessThan(0.6);
                }
            }
        }
    });

    it('never gouges the true shape', () => {
        const slack = Math.SQRT2 * RES;
        for (const shape of [step, boxOnPlate, dome]) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool);
                const g = worstGouge(plan(shape, o), tool, shape, slack, 0.08, o.pencil.tolerance);
                expect(g.depth, `${tool.type} at ${g.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('keeps to a fine tolerance along the feet of slanting walls and a slope', () => {
        // Boxes and a wedge turned 23.7 degrees, so no wall lies along the grid; the reference is the exact drop on the triangles.
        const turn = (m: number[]) => m.map((v, i) => i % 3 === 0 ? v * Math.cos(0.4136) - m[i + 1] * Math.sin(0.4136) : i % 3 === 1 ? m[i - 1] * Math.sin(0.4136) + v * Math.cos(0.4136) : v);
        const mesh = [...flatPlate.mesh, ...turn([...boxMesh(-11, -6, -5, -2, 8, 5.4321), ...wedgeMesh(1, 11, -9, 3, -5, 0, 6.789)])];
        const min = [0, 1, 2].map((k) => Math.min(...mesh.filter((_v, i) => i % 3 === k)));
        const max = [0, 1, 2].map((k) => Math.max(...mesh.filter((_v, i) => i % 3 === k)));
        const shape = { mesh, model: { min, max } } as unknown as Shape;
        const g = jobFor(shape, 2, 1);
        const s = surfaceOf(shape, g, RES);
        const index = triangleIndex(mesh, null, g.frame);
        for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
            const o = op(tool, (x) => {
                x.pencil.tolerance = 0.001;
            });
            const path = pencilToolpath(o, g, s);
            const drop = exactDrop(index, toolProfile(tool), { floor: -Infinity });
            let worst = 0;
            for (const { from, to } of feedPieces(path)) {
                const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.02));
                for (let i = 0; i <= n; i++) {
                    const t = i / n;
                    worst = Math.max(worst, drop(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t) - (from[2] + (to[2] - from[2]) * t));
                }
            }
            // Straight down, on a slope: more than the distance across it.
            expect(worst, tool.type).toBeLessThan(0.003);
        }
    });

    it('starts and ends at clearance height', () => {
        const { g } = setup(step);
        const clearance = g.stock.max[2] + 15;
        expect(clearanceEnds(plan(step, op(ballMill(6))))).toEqual([clearance, clearance]);
    });

    it('says so when there is no corner, and refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        expect(() => plan(flatPlate, op(ballMill(6)))).toThrow('No inside corners were found');
        expect(() => pencilToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Pencil needs a milling tool');
        expect(() => pencilToolpath(op(ballMill(), (x) => { x.pencil.bitangencyAngle = 0; }), g, s)).toThrow('between 0 and 180');
        expect(() => pencilToolpath(op(ballMill(), (x) => { x.pencil.minimumLength = -1; }), g, s)).toThrow('cannot be less than 0');
        const empty = { ...s, model: new Float32Array(s.model.length).fill(-Infinity) };
        expect(() => pencilToolpath(op(ballMill()), g, empty)).toThrow('There is no model to machine');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = pencilToolpath(op(ballMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`pencil 120 mm: ${s.grid.nx} x ${s.grid.ny}, plan ${Math.round(t)} ms, ${path.moves.length} moves, ${entries(path)} lines entered`);
        expect(t).toBeLessThan(20000);
    });
});
