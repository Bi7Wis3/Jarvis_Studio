import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PRINT, type Feature, type Shape } from '@jarvis/core';
import { orientationFrame, projectedFrame } from '@jarvis/core/drawing';
import type { ViewGeometry } from '@jarvis/core/drawingCompose';
import { CadKernel } from './kernel.js';
import { chainLoops } from './drawingView.js';

const SLOW = 120_000;
let kernel: CadKernel;

beforeAll(() => {
    kernel = CadKernel.start();
}, SLOW);

afterAll(async () => {
    await kernel.close();
});

// A sharp 40 x 20 x 30 box centred on the origin with a through hole of radius 5 along Z (front to back).
const box: Shape = { kind: 'box', size: [40, 20, 30], radius: 0 };
const hole: Feature = { id: 'h', op: 'cut', shape: { kind: 'cylinder', radius: 5, height: 60, bevel: 0 }, position: [0, 0, 0], rotation: [90, 0, 0] } as Feature;
const part = { shape: box, features: [hole] };

function extent(g: ViewGeometry): [number, number] {
    const [lo, hi] = g.box!;
    return [hi[0] - lo[0], hi[1] - lo[1]];
}

describe('drawing view projection', () => {
    it('projects the front view with the hole as a visible circle and its sides hidden in the top view', async () => {
        const front = await kernel.drawingView([{ part }], DEFAULT_PRINT, [{ shape: 0, matrix: null }], { frame: orientationFrame('front') });
        const [w, h] = extent(front);
        expect(w).toBeCloseTo(40, 4);
        expect(h).toBeCloseTo(20, 4);
        const circles = front.edges.filter((e) => e.s.t === 'circle' && e.vis);
        expect(circles.length).toBeGreaterThan(0);
        expect(front.circles.some((c) => Math.abs(c.r - 5) < 1e-6 && c.full)).toBe(true);
        // Box corners are vertices with their model position.
        expect(front.points.some((p) => Math.abs(p.p[0] - 20) < 1e-6 && Math.abs(p.p[1] - 10) < 1e-6 && Math.abs(p.m[2] - 15) < 1e-6)).toBe(true);

        const top = await kernel.drawingView([{ part }], DEFAULT_PRINT, [{ shape: 0, matrix: null }],
            { frame: projectedFrame(orientationFrame('front'), [0, 1], 'third') });
        const [tw, td] = extent(top);
        expect(tw).toBeCloseTo(40, 4);
        expect(td).toBeCloseTo(30, 4);
        // The hole's walls run front to back, behind the top face: hidden lines.
        expect(top.edges.some((e) => !e.vis && e.s.t === 'line')).toBe(true);
    }, SLOW);

    it('makes draft-quality views on the mesh, with the same outline and hidden lines', async () => {
        const top = await kernel.drawingView([{ part }], DEFAULT_PRINT, [{ shape: 0, matrix: null }],
            { frame: projectedFrame(orientationFrame('front'), [0, 1], 'third'), quality: 'draft' });
        const [tw, td] = extent(top);
        expect(tw).toBeCloseTo(40, 2);
        expect(td).toBeCloseTo(30, 2);
        // The box's edges come out as straight lines; the hole's walls are hidden behind the top face.
        expect(top.edges.filter((e) => e.vis && e.s.t === 'line').length).toBeGreaterThanOrEqual(4);
        expect(top.edges.some((e) => !e.vis)).toBe(true);
        // A hole seen end on still gives its circle for dimensions and center marks.
        const front = await kernel.drawingView([{ part }], DEFAULT_PRINT, [{ shape: 0, matrix: null }], { frame: orientationFrame('front'), quality: 'draft' });
        expect(front.circles.some((c) => Math.abs(c.r - 5) < 1e-6)).toBe(true);
        expect(front.edges.every((e) => e.vis)).toBe(true);
    }, SLOW);

    it('cuts a section and gives the cut faces as loops for hatching', async () => {
        // Cut through the middle along X, looking from above (sight -Y): the cut face is 40 x 30 less the hole.
        const g = await kernel.drawingView([{ part }], DEFAULT_PRINT, [{ shape: 0, matrix: null }], {
            frame: orientationFrame('top'),
            section: { origin: [0, 0, 0], sight: [0, -1, 0], depth: null, slice: false },
        });
        expect(g.cut.length).toBe(2);
        const areas = g.cut.map((loop) => Math.abs(loop.reduce((s, p, i) => {
            const q = loop[(i + 1) % loop.length];
            return s + p[0] * q[1] - q[0] * p[1];
        }, 0) / 2)).sort((a, b) => b - a);
        // Two loops of the face: the outline (40 x 30) and the hole's two sides seen on the cut... the hole cut along
        // its axis leaves two rectangles of 15 x 30 each side of it.
        expect(areas[0] + areas[1]).toBeCloseTo(40 * 30 - 10 * 30, 0);
    }, SLOW);

    it('places copies of the assembly with their matrices', async () => {
        const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];
        const g = await kernel.drawingView([{ part: { shape: box } }], DEFAULT_PRINT,
            [{ shape: 0, matrix: null }, { shape: 0, matrix: moved }], { frame: orientationFrame('front') });
        expect(extent(g)[0]).toBeCloseTo(140, 4);
    }, SLOW);
});

describe('chainLoops', () => {
    it('joins pieces end to end, either way round', () => {
        const loops = chainLoops([[[0, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 1], [0, 1]], [[0, 1], [0, 0]]]);
        expect(loops).toHaveLength(1);
        expect(loops[0]).toHaveLength(4);
    });
});
