import { beforeAll, describe, expect, it } from 'vitest';
import { makeBox, makeCylinder, type Shape3D } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import { flowPasses, type FlowFace, type Frame } from '@jarvis/core/cam';
import { initOC } from './build.js';
import { camGeometry } from './camGeometry.js';

const SLOW = 120_000;
const TOL = 0.01;
const opts = { sameDiameter: false, tolerance: TOL, flow: true };
// Model is Y-up. Machining Z along +Y; X along +X; Y = Z x X = -Z of the model.
const TOP: Frame = { x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0], origin: [0, 0, 0] };

/** A 40 x 10 x 20 block (x -20..20, y 0..10, z -10..10), the same with an 8 mm hole down its middle, and a 10 mm round bar 20 long up Y. */
let block: Shape3D;
let holed: Shape3D;
let bar: Shape3D;

beforeAll(async () => {
    await initOC();
    block = makeBox([-20, 0, -10], [20, 10, 10]);
    holed = makeBox([-20, 0, -10], [20, 10, 10]).cut(makeCylinder(4, 12, [0, -1, 0], [0, 1, 0])).simplify();
    bar = makeCylinder(5, 20, [0, 0, 0], [0, 1, 0]);
}, SLOW);

const TOP_FACE = { at: [-15, 10, 5] as Vec3, normal: [0, 1, 0] as Vec3 };
const read = (shape: Shape3D, faces: { at: Vec3; normal?: Vec3 }[], edges?: Vec3[]) => camGeometry(shape, TOP, { faces, ...(edges ? { edges } : {}) }, opts);
const corners = (f: FlowFace): Vec3[] => {
    const [n, m] = [f.points.length - 1, f.points[0].length - 1];
    return [f.points[0][0], f.points[n][0], f.points[0][m], f.points[n][m]];
};
const key = (q: Vec3) => q.map((c) => Math.round(c * 1e6) / 1e6 + 0).join(' ');

describe('CAM geometry for flow (kernel)', () => {
    it('gives a flat rectangular face as a regular grid with its corners in machining coordinates', () => {
        const g = read(block, [TOP_FACE]);
        expect(g.problems).toEqual([]);
        expect(g.flowFaces).toHaveLength(1);
        const f = g.flowFaces![0];
        // Flat: the first, coarsest grid is within any tolerance.
        expect(f.points.length).toBe(9);
        expect(f.points[0].length).toBe(9);
        expect(corners(f).map(key).sort()).toEqual([[-20, -10, 10], [-20, 10, 10], [20, -10, 10], [20, 10, 10]].map((q) => key(q as Vec3)).sort());
        // Evenly spread: each row steps by the same amount.
        const step = (i: number) => f.points[i + 1][0].map((c, k) => c - f.points[i][0][k]);
        for (let i = 0; i < 8; i++) {
            step(i).forEach((c, k) => expect(c).toBeCloseTo(step(0)[k], 9));
        }
        // The edges run around the whole range.
        for (const q of f.boundary.flat()) {
            expect(Math.min(q[0], 1 - q[0], q[1], 1 - q[1])).toBeLessThan(1e-9);
        }
        expect(flowPasses(f, 'u', 4).every((pass) => pass.length === 1)).toBe(true);
    });

    it('gives a round face rows around the axis and along it, fine enough for the tolerance', () => {
        const g = read(bar, [{ at: [5, 10, 0], normal: [1, 0, 0] }]);
        expect(g.problems).toEqual([]);
        const f = g.flowFaces![0];
        for (const q of f.points.flat()) {
            expect(Math.hypot(q[0], q[1])).toBeCloseTo(5, 9);
        }
        // U goes around (one row is a circle at one height), V along the axis (one column at one place).
        const row = f.points.map((col) => col[3]);
        expect(new Set(row.map((q) => q[2].toFixed(9))).size).toBe(1);
        expect(Math.max(...row.map((q) => q[0])) - Math.min(...row.map((q) => q[0]))).toBeCloseTo(10, 6);
        const column = f.points[5];
        expect(new Set(column.map((q) => `${q[0].toFixed(9)} ${q[1].toFixed(9)}`)).size).toBe(1);
        expect(Math.min(...column.map((q) => q[2]))).toBeCloseTo(0, 9);
        expect(Math.max(...column.map((q) => q[2]))).toBeCloseTo(20, 9);
        // Around: chords within the tolerance of radius 5; along: straight, so the coarsest grid.
        const n = f.points.length - 1;
        expect(5 * (1 - Math.cos(Math.PI / n))).toBeLessThanOrEqual(TOL);
        expect(f.points[0].length).toBe(9);
        // The seam on both sides of the range: every pass around is whole.
        expect(flowPasses(f, 'u', 4).map((pass) => pass.length)).toEqual([1, 1, 1, 1, 1]);
    });

    it('leaves out the points of a face outside its trimmed edges: a hole in it, a round flat face', () => {
        const g = read(holed, [TOP_FACE]);
        expect(g.problems).toEqual([]);
        const f = g.flowFaces![0];
        for (const along of ['u', 'v'] as const) {
            const passes = flowPasses(f, along, 8);
            // Across the middle the hole splits the pass in two, each ending at the hole's rim.
            const middle = passes[4];
            expect(middle.length).toBe(2);
            const rim = (q: Vec3) => Math.hypot(q[0], q[1]);
            expect(rim(middle[0][middle[0].length - 1])).toBeCloseTo(4, 1);
            expect(rim(middle[1][0])).toBeCloseTo(4, 1);
            for (const q of passes.flat(2)) {
                expect(rim(q)).toBeGreaterThan(4 - 0.02);
            }
        }
        const disc = read(bar, [{ at: [1, 20, 1], normal: [0, 1, 0] }]).flowFaces![0];
        const all = flowPasses(disc, 'u', 6).flat(2);
        expect(all.length).toBeGreaterThan(0);
        for (const q of all) {
            expect(Math.hypot(q[0], q[1])).toBeLessThan(5 + 0.02);
        }
        // The middle pass runs across the whole disc.
        const across = flowPasses(disc, 'u', 6)[3][0];
        expect(Math.hypot(across[0][0] - across[across.length - 1][0], across[0][1] - across[across.length - 1][1])).toBeCloseTo(10, 1);
    });

    it('refuses picked edges and a lost face', () => {
        const g = read(block, [TOP_FACE, { at: [0, 50, 0], normal: [0, 1, 0] }], [[0, 10, 10]]);
        expect(g.problems).toContain('Flow follows faces: take the edges out of the selection');
        expect(g.problems).toContain('Face 2 was not found on the model (it may have changed)');
        expect(g.flowFaces).toHaveLength(1);
    });
});
