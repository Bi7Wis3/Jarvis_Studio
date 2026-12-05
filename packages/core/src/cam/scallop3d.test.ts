import { describe, expect, it } from 'vitest';
import { MODEST_FEED, type JobGeometry } from './job';
import { newScallopOperation, scallopToolpath, surfaceDistance, type ScallopOperation } from './scallop3d';
import {
    ballMill, bigPart, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, wedgeShape, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const flatPlate = prismShape([plate], -5);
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
const op = (tool: CamTool, change?: (o: ScallopOperation) => void) => {
    const o = newScallopOperation('s', 'Scallop1', tool);
    change?.(o);
    return o;
};
const plan = (shape: Shape, o: ScallopOperation): Toolpath => {
    const { g, s } = setup(shape);
    return scallopToolpath(o, g, s);
};

/** The farthest a point of the true surface z(x, y), sampled over |x|, |y| <= half, is from the cut path in 3D. */
function worstGap(path: Toolpath, half: number, z: (x: number, y: number) => number): number {
    const near = new Map<string, number[][]>();
    for (const { from, to } of feedPieces(path, ['cut'])) {
        const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 0.05));
        for (let i = 0; i <= n; i++) {
            const q = [0, 1, 2].map((k) => from[k] + (to[k] - from[k]) * i / n);
            const key = `${Math.floor(q[0])},${Math.floor(q[1])}`;
            (near.get(key) ?? near.set(key, []).get(key)!).push(q);
        }
    }
    let worst = 0;
    for (let x = -half; x <= half; x += 0.31) {
        for (let y = -half; y <= half; y += 0.31) {
            let best = Infinity;
            for (let a = -2; a <= 2; a++) {
                for (let b = -2; b <= 2; b++) {
                    for (const q of near.get(`${Math.floor(x) + a},${Math.floor(y) + b}`) ?? []) {
                        best = Math.min(best, Math.hypot(q[0] - x, q[1] - y, q[2] - z(x, y)));
                    }
                }
            }
            worst = Math.max(worst, best);
        }
    }
    return worst;
}

describe('3D scallop', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newScallopOperation('s', 'Scallop1', ballMill(6));
        expect(o.type).toBe('scallop3d');
        expect(o.scallop).toMatchObject({ tolerance: 0.02, stepover: 0.6, direction: 'climb', linkFromInsideToOutside: false });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('measures distance along the surface, never short and at most a few percent long', () => {
        const nx = 101;
        const g = { x0: 0, y0: 0, cellX: 0.1, cellY: 0.1, nx, ny: nx };
        const area = new Uint8Array(nx * nx).fill(1);
        // Flat: the distance from the edge is the nearest side's.
        const flat = surfaceDistance(new Float32Array(nx * nx), area, g);
        expect(flat[50 * nx + 50]).toBeCloseTo(5, 6);
        // A 45 degree slope along X stretches distances along X by the square root of 2.
        const slope = Float32Array.from({ length: nx * nx }, (_v, k) => (k % nx) * 0.1);
        const d = surfaceDistance(slope, area, g);
        expect(d[50 * nx + 10]).toBeCloseTo(Math.SQRT2, 2);
    });

    it('never gouges the true shape with flat, ball and bull-nose tools', () => {
        const slack = Math.SQRT2 * RES;
        for (const [name, shape] of [['box', boxOnPlate], ['dome', dome], ['wedge', wedge]] as const) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => { x.scallop.stepover = 1.2; });
                const path = plan(shape, o);
                const where = name === 'wedge' ? (_x: number, y: number) => Math.abs(y) < 18 - 3 - slack : undefined;
                const sampled = name === 'wedge' ? 0.45 * RES / 2 : 0;
                const g = worstGouge(path, tool, shape, slack, 0.08, o.scallop.tolerance + sampled, where);
                expect(g.depth, `${name} ${tool.type} at ${g.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('leaves no more than about half a stepover to the nearest pass anywhere on a flat plate and over a dome', () => {
        const o = op(ballMill(6), (x) => { x.scallop.stepover = 1.2; });
        // The tip of a ball over a flat plate is at the plate's height.
        expect(worstGap(plan(flatPlate, o), 15, () => 0)).toBeLessThan(0.6 + 2 * RES);
        // Over a dome of radius 12 with a ball of radius 3 the tool's centre rides on a sphere of radius 15.
        const onDome = (x: number, y: number) => {
            const r = Math.hypot(x, y);
            return r < 12 * 0.95 ? Math.sqrt(15 * 15 - r * r) - 3 : NaN;
        };
        const gap = worstGap(plan(dome, o), 8, onDome);
        expect(gap).toBeLessThan(0.6 + 2 * RES);
    });

    it('starts and ends at clearance height, and climbs outside in with a clockwise spindle', () => {
        const { g } = setup(flatPlate);
        const path = plan(flatPlate, op(ballMill(6), (x) => { x.scallop.stepover = 2; }));
        const clearance = g.stock.max[2] + 15;
        expect(clearanceEnds(path)).toEqual([clearance, clearance]);
        const area = (p: Toolpath) => feedPieces(p, ['cut']).reduce((a, { from, to }) => a + from[0] * to[1] - to[0] * from[1], 0);
        // Uncut stock inside, on the tool's right: clockwise seen from above.
        expect(area(path)).toBeLessThan(0);
        expect(area(plan(flatPlate, op(ballMill(6), (x) => {
            x.scallop.stepover = 2;
            x.scallop.direction = 'conventional';
        })))).toBeGreaterThan(0);
    });

    it('cuts only the outer passes when the number of stepovers is limited', () => {
        const path = plan(flatPlate, op(ballMill(6), (x) => {
            x.scallop.stepover = 1;
            x.scallop.limitStepovers = true;
            x.scallop.numberOfStepovers = 2;
        }));
        for (const { to } of feedPieces(path, ['cut'])) {
            expect(Math.max(Math.abs(to[0]), Math.abs(to[1]))).toBeGreaterThan(18 - 2 - 0.5);
        }
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        expect(() => scallopToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Scallop needs a milling tool');
        expect(() => scallopToolpath(op(ballMill(), (x) => { x.scallop.stepover = 0; }), g, s)).toThrow('The stepover must be more than 0');
        const empty = { ...s, model: new Float32Array(s.model.length).fill(-Infinity) };
        expect(() => scallopToolpath(op(ballMill()), g, empty)).toThrow('There is no model to machine');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = scallopToolpath(op(ballMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`scallop 120 mm: ${s.grid.nx} x ${s.grid.ny}, plan ${Math.round(t)} ms, ${path.moves.length} moves`);
        expect(t).toBeLessThan(20000);
    });
});
