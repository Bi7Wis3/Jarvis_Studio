import { describe, expect, it } from 'vitest';
import { defaultStock, defaultWcs, jobGeometry, jobWorkOffsets, newFaceOperation, toModel, wcsProblem, workOffsetProblem, type CamJob, type FaceOperation, type StockBody, type Vec3, type Wcs } from './job';
import { fixtureWarnings, placedPositions, sketchStockBody, stockTopAt, stockTopOf } from './jobBodies';
import { postGrbl } from './post';
import { stockGrid, stockHeights } from './simulate';
import { newTool } from './tools';
import { faceToolpath } from './toolpath';

// A 40 x 10 x 20 mm block (x, y up, z).
const block = [0, 0, 0, 40, 10, 20];

const job = (over: Partial<CamJob> = {}): CamJob => ({
    id: 'j', name: 'Job 1', type: 'milling', comment: '', part: 'p', stock: defaultStock(), wcs: defaultWcs(),
    program: 'block', programComment: '', workOffset: 1, operations: [], ...over,
});

/** A box as a mesh: 8 corners and 12 triangles. */
function boxMesh(lo: Vec3, hi: Vec3): { positions: number[]; indices: number[] } {
    const positions: number[] = [];
    for (let k = 0; k < 8; k++) {
        positions.push(k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]);
    }
    const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    return { positions, indices: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]) };
}

const near = (a: readonly number[], b: readonly number[], digits = 9) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));

describe('stock of a job', () => {
    it('keeps a job saved before these settings exactly as it was', () => {
        const g = jobGeometry(job(), block);
        expect(Object.keys(g)).toEqual(['frame', 'model', 'stock']);
        expect(g.frame).toEqual({ x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0], origin: [20, 11, 10] });
        expect(g.stock).toEqual({ min: [-21, -11, -11], max: [21, 11, 0] });
        expect(g.model).toEqual({ min: [-20, -10, -11], max: [20, 10, -1] });
    });

    it('sizes the automatic box with each offset mode and the cylinder from the part or fixed', () => {
        const none = jobGeometry(job({ stock: { ...defaultStock(), mode: 'none' } }), block);
        expect(none.stock).toEqual({ min: [-20, -10, -10], max: [20, 10, 0] });
        const all = jobGeometry(job({ stock: { ...defaultStock(), mode: 'all', all: [1, 2, 3, 4, 5, 6] } }), block);
        expect([0, 1, 2].map((k) => all.stock.max[k] - all.stock.min[k])).toEqual([43, 27, 21]);
        const fixed = jobGeometry(job({ stock: { ...defaultStock(), shape: 'cylinder', axis: 'x', diameter: 30, all: [2, 3, 0, 0, 0, 0] } }), block);
        expect(fixed.round!.radius).toBe(15);
        expect(fixed.stock.max[0] - fixed.stock.min[0]).toBe(45);
    });

    it('takes a solid as the stock: its box, and its top for the simulation', () => {
        // A blank 60 x 14 x 30 around the block, with a step: the half at -X is 4 mm lower.
        const low = boxMesh([-10, -2, -5], [20, 8, 25]);
        const high = boxMesh([20, -2, -5], [50, 12, 25]);
        const body: StockBody = { kind: 'mesh', positions: [...low.positions, ...high.positions], indices: [...low.indices, ...high.indices.map((i) => i + 8)] };
        const g = jobGeometry(job({ stock: { ...defaultStock(), shape: 'solid', solid: 'blank' } }), block, body);
        // Origin on the stock box's top centre: model (20, 12, 10).
        expect(g.frame.origin).toEqual([20, 12, 10]);
        expect(g.stock).toEqual({ min: [-30, -15, -14], max: [30, 15, 0] });
        const top = stockTopOf(g, body);
        expect(top.nx * top.ny).toBeLessThanOrEqual(40000);
        expect(stockTopAt(top, -15, 0)).toBeCloseTo(-4, 4);
        expect(stockTopAt(top, 15, 0)).toBeCloseTo(0, 4);
        // The simulation starts from it.
        const grid = stockGrid(g.stock, 1);
        const heights = stockHeights({ ...g, stockTop: top }, grid);
        expect(heights[Math.floor(grid.ny / 2) * grid.nx + 2]).toBeCloseTo(-4, 4);
        expect(heights[Math.floor(grid.ny / 2) * grid.nx + grid.nx - 3]).toBeCloseTo(0, 4);
        expect(() => jobGeometry(job({ stock: { ...defaultStock(), shape: 'solid' } }), block)).toThrow('Choose the part that is the stock');
    });

    it('extrudes a sketch into the part from the stock offset, through it, or as thick as given, either way', () => {
        // An L on the block's top (model Y 10): 50 x 30 with the corner at +X +Z cut away.
        const loops: [number, number][][] = [[[-5, -5], [45, -5], [45, 10], [20, 10], [20, 25], [-5, 25]]];
        const plane = { origin: [0, 10, 0] as Vec3, u: [1, 0, 0] as Vec3, v: [0, 0, 1] as Vec3, normal: [0, 1, 0] as Vec3 };
        const through = sketchStockBody(loops, plane, { sketchOffset: 1, thickness: 0 }, block);
        expect(through).toMatchObject({ from: 1, to: -10 });
        const g = jobGeometry(job({ stock: { ...defaultStock(), shape: 'sketch', sketch: 's' } }), block, through);
        expect([0, 1, 2].map((k) => g.stock.max[k] - g.stock.min[k])).toEqual([50, 30, 11]);
        expect(g.frame.origin).toEqual([20, 11, 10]);
        const top = stockTopOf(g, through);
        // Model (10, 0) is inside the L, model (35, 20) in the cut-away corner (machining y is model -Z).
        expect(stockTopAt(top, 10 - 20, -(0 - 10))).toBeCloseTo(0, 4);
        expect(stockTopAt(top, 35 - 20, -(20 - 10))).toBeCloseTo(-11, 4);
        expect(sketchStockBody(loops, plane, { sketchOffset: 1, thickness: 5 }, block)).toMatchObject({ from: 1, to: -4 });
        // Reversed: out of the top, so only the offset is left when no thickness is given.
        expect(sketchStockBody(loops, plane, { sketchOffset: 1, thickness: 0, reverse: true }, block)).toMatchObject({ from: -1, to: 0 });
        expect(() => sketchStockBody(loops, plane, { sketchOffset: 0, thickness: 0, reverse: true }, block)).toThrow('no thickness');
    });

    it('extrudes a sketch on a tilted plane, its top seen along the tool', () => {
        const r = Math.SQRT1_2;
        const body: StockBody = {
            kind: 'prism', loops: [[[-5, -5], [5, -5], [5, 5], [-5, 5]]],
            origin: [0, 0, 0], u: [1, 0, 0], v: [0, r, -r], normal: [0, r, r], from: 0, to: 10,
        };
        const g = jobGeometry(job({ stock: { ...defaultStock(), shape: 'sketch', sketch: 's' } }), block, body);
        // The highest corner: v 5, w 10.
        expect(g.frame.origin[1]).toBeCloseTo(15 * r, 9);
        const top = stockTopOf(g, body);
        const j = Math.floor((3 - top.y0) / top.cellY);
        const cy = top.y0 + (j + 0.5) * top.cellY;
        // Machining y is model -Z, from the middle of the box (model Z 5r): at model Z = c the column reaches up to
        // Y = min(5/r + c, 10/r - c).
        const c = 5 * r - cy;
        expect(stockTopAt(top, 0, cy)).toBeCloseTo(Math.min(5 / r + c, 10 / r - c) - 15 * r, 3);
    });
});

describe('work coordinates from picks', () => {
    const tilted = { kind: 'face' as const, at: [10, 8, 10] as Vec3, dir: [0, 0.6, 0.8] as Vec3 };

    it('lays Z along a tilted face\'s normal and X along the chosen model axis square to it', () => {
        const wcs: Wcs = { ...defaultWcs(), orientation: 'selection', zPick: tilted };
        const g = jobGeometry(job({ wcs }), block);
        near(g.frame.z, [0, 0.6, 0.8]);
        near(g.frame.x, [1, 0, 0]);
        near(g.frame.y, [0, 0.8, -0.6]);
        // The stock box is the block's in the tilted frame, its top 1 mm over the highest corner.
        const along = (p: Vec3) => p[1] * 0.6 + p[2] * 0.8;
        expect(g.model.max[2] - g.model.min[2]).toBeCloseTo(along([0, 10, 20]) - along([0, 0, 0]), 9);
        expect(g.stock.max[2]).toBeCloseTo(0, 9);
        expect(along(toModel(g.frame, [0, 0, g.stock.max[2]]))).toBeCloseTo(along([0, 10, 20]) + 1, 9);
    });

    it('takes X from a picked edge, flips either axis, and refuses X along Z', () => {
        const edge = { kind: 'edge' as const, at: [0, 5, 0] as Vec3, dir: [0, -4, 3] as Vec3 };
        const g = jobGeometry(job({ wcs: { ...defaultWcs(), orientation: 'selection', zPick: tilted, xPick: edge } }), block);
        near(g.frame.x, [0, -0.8, 0.6]);
        near(g.frame.y, [1, 0, 0]);
        const flipped = jobGeometry(job({ wcs: { ...defaultWcs(), orientation: 'selection', zPick: tilted, xPick: edge, flipZ: true, flipX: true } }), block);
        near(flipped.frame.z, [0, -0.6, -0.8]);
        near(flipped.frame.x, [0, 0.8, -0.6]);
        const along = { kind: 'edge' as const, at: [0, 0, 0] as Vec3, dir: [0, 3, 4] as Vec3 };
        expect(wcsProblem({ ...defaultWcs(), orientation: 'selection', zPick: tilted, xPick: along })).toBe('The X axis cannot lie along the Z axis');
        expect(wcsProblem({ ...defaultWcs(), orientation: 'selection' })).toMatch(/^Click a flat face or an edge/);
    });

    it('puts the origin on a picked vertex or the part\'s origin', () => {
        const vertex = { kind: 'vertex' as const, at: [40, 10, 0] as Vec3, point: [40, 10, 0] as Vec3 };
        const g = jobGeometry(job({ wcs: { ...defaultWcs(), orientation: 'selection', zPick: tilted, from: 'selection', originPick: vertex } }), block);
        near(g.frame.origin, [40, 10, 0]);
        near(toModel(g.frame, [0, 0, 0]), [40, 10, 0]);
        const atOrigin = jobGeometry(job({ wcs: { ...defaultWcs(), from: 'origin' } }), block);
        expect(atOrigin.frame.origin).toEqual([0, 0, 0]);
        expect(atOrigin.model).toEqual({ min: [0, -20, 0], max: [40, 0, 10] });
        expect(wcsProblem({ ...defaultWcs(), from: 'selection' })).toBe('Click a vertex or a round edge on the part for the origin');
    });
});

describe('work offsets', () => {
    const mill = (n: number) => {
        const t = newTool('flat end mill', `t${n}`, n);
        t.body = { ...t.body, diameter: 6, 'corner-radius': 0 };
        t.motion = { ...t.motion, 'spindle-rpm': 24000 };
        return t;
    };
    const made = (op: FaceOperation) => ({ operation: op, path: faceToolpath(op, jobGeometry(job(), block)) });
    const a = newFaceOperation('a', 'A', mill(1));
    const b = newFaceOperation('b', 'B', mill(2));
    const c = newFaceOperation('c', 'C', mill(1));
    const sequence = (code: string) => code.split('\n').filter((l) => /^\([ABC] - G5\d\)$/.test(l));

    it('writes the job once per work offset, in the order chosen', () => {
        const three = (order: 'preserve' | 'operation' | 'tool') => postGrbl(job({ workOffset: 2, multipleOffsets: { count: 3, increment: 1, order } }), [made(a), made(b), made(c)]);
        expect(sequence(three('preserve').code)).toEqual(['(A - G55)', '(B - G55)', '(C - G55)', '(A - G56)', '(B - G56)', '(C - G56)', '(A - G57)', '(B - G57)', '(C - G57)']);
        expect(sequence(three('operation').code)).toEqual(['(A - G55)', '(A - G56)', '(A - G57)', '(B - G55)', '(B - G56)', '(B - G57)', '(C - G55)', '(C - G56)', '(C - G57)']);
        const byTool = three('tool');
        expect(sequence(byTool.code)).toEqual(['(A - G55)', '(C - G55)', '(A - G56)', '(C - G56)', '(A - G57)', '(C - G57)', '(B - G55)', '(B - G56)', '(B - G57)']);
        // One tool change by tool; each operation's moves start with the offset it is cut at.
        expect(byTool.code.match(/\nM0\n/g)).toHaveLength(1);
        expect(byTool.code).toContain('(B - G56)\nG56\n');
        expect(byTool.warnings.join(' ')).toContain('G55, G56, G57');
        const steps = postGrbl(job({ multipleOffsets: { count: 3, increment: 2, order: 'preserve' } }), [made(a)]).code;
        expect(steps.split('\n').filter((l) => /^G5\d$/.test(l))).toEqual(['G54', 'G56', 'G58']);
    });

    it('writes no work offset for 0 and refuses offsets GRBL does not have', () => {
        const none = postGrbl(job({ workOffset: 0 }), [made(a)]).code;
        expect(none).not.toMatch(/^G5[4-9]$/m);
        expect(postGrbl(job({ workOffset: 6 }), [made(a)]).code).toMatch(/^G59$/m);
        expect(() => postGrbl(job({ workOffset: 7 }), [made(a)])).toThrow('G54 to G59');
        expect(() => postGrbl(job({ workOffset: 5, multipleOffsets: { count: 3, increment: 1, order: 'preserve' } }), [made(a)])).toThrow('would be work offset 7');
        expect(workOffsetProblem({ workOffset: 0, multipleOffsets: { count: 2, increment: 1, order: 'tool' } })).toBe('Multiple work offsets need a first work offset of 1 or more');
        expect(jobWorkOffsets({ workOffset: 3 })).toEqual([3]);
    });
});

describe('fixtures', () => {
    it('warns where the tool reaches into a fixture seen from above, and not where it stays clear', () => {
        const g = jobGeometry(job(), block);
        const t = newTool('flat end mill', 't', 1);
        t.body = { ...t.body, diameter: 6 };
        // A clamp on the block's +X end, 4 mm over its top (model X 30 to 40, Y up to 14).
        const clamp = boxMesh([30, 10, 5], [40, 14, 15]);
        const path = (z: number) => ({ moves: [{ kind: 'rapid' as const, to: [-30, 0, z] as Vec3 }, { kind: 'cut' as const, to: [30, 0, z] as Vec3, feed: 100 }], cuttingMinutes: 1, lowestZ: z });
        const hits = fixtureWarnings(g.frame, [{ name: 'Clamp', ...clamp }], [{ name: 'Low', tool: t, path: path(-1) }, { name: 'High', tool: t, path: path(5) }]);
        expect(hits).toHaveLength(1);
        const at = /^Low: the tool reaches into the fixture Clamp near X, Y, Z ([\d.-]+), 0, -1 mm$/.exec(hits[0]);
        // The clamp starts at machining X 10; the tool's 3 mm radius (and the grid's cells) reach it a little before.
        expect(Number(at![1])).toBeGreaterThanOrEqual(6);
        expect(Number(at![1])).toBeLessThan(7.01);
    });

    it('places another part against the job\'s part through both parts\' places', () => {
        // The other part 10 along X and turned 90 degrees about Y; the job's part 5 along Z.
        const out = placedPositions([1, 0, 0], { position: [10, 0, 0], rotation: [0, 90, 0] }, { position: [0, 0, 5], rotation: [0, 0, 0] });
        near(Array.from(out), [10, 0, -6]);
    });
});
