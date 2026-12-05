import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PRINT, type Shape } from '@jarvis/core';
import { CadKernel } from './kernel.js';
import { measureReport } from '../hostTools.js';

const SLOW = 120_000;
let kernel: CadKernel;

beforeAll(() => {
    kernel = CadKernel.start();
}, SLOW);

afterAll(async () => {
    await kernel.close();
});

// A sharp 20 x 10 x 20 box centred on the origin, and a plain cylinder of radius 5 and height 20 standing on Y.
const box: Shape = { kind: 'box', size: [20, 10, 20], radius: 0 };
const cylinder: Shape = { kind: 'cylinder', radius: 5, height: 20, bevel: 0 };
const moved = (x: number, y = 0, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
// A quarter turn about Y (x -> -z, z -> x), as three.js writes it, then 100 along X.
const turned = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 100, 0, 0, 1];
const close = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('exact measure', () => {
    it('measures faces of two copies as placed: sizes, gap and angle', async () => {
        const result = await kernel.measure([{ part: { shape: box } }], DEFAULT_PRINT, [
            { shape: 0, matrix: null, ref: { kind: 'face', at: [10, 0, 0], normal: [1, 0, 0] } },
            { shape: 0, matrix: moved(100), ref: { kind: 'face', at: [-10, 0, 0], normal: [-1, 0, 0] } },
        ]);
        const [a, b] = result.items;
        expect(a).toMatchObject({ kind: 'face', surface: 'plane', normal: [1, 0, 0] });
        close((a as { area: number }).area, 200);
        expect(b).toMatchObject({ kind: 'face', surface: 'plane', normal: [-1, 0, 0] });
        close(result.pair!.minimum!.distance, 80);
        close(result.pair!.planeDistance!, 80);
        close(result.pair!.angle!.degrees, 0);
    }, SLOW);

    it('turns items with their copy, and gives circles, vertices and centre distances', async () => {
        const result = await kernel.measure([{ part: { shape: box } }, { part: { shape: cylinder } }], DEFAULT_PRINT, [
            { shape: 0, matrix: turned, ref: { kind: 'face', at: [10, 0, 0], normal: [1, 0, 0] } },
            { shape: 1, matrix: moved(50), ref: { kind: 'edge', at: [5, 10, 0] } },
            { shape: 0, matrix: null, ref: { kind: 'vertex', at: [10, 5, 10] } },
        ]);
        const [face, circle, vertex] = result.items;
        expect(face).toMatchObject({ kind: 'face', surface: 'plane' });
        (face as { normal: number[] }).normal.forEach((v, i) => close(v, [0, 0, -1][i]));
        expect(circle).toMatchObject({ kind: 'edge', curve: 'circle' });
        close((circle as { radius: number }).radius, 5);
        (circle as { centre: number[] }).centre.forEach((v, i) => close(v, [50, 10, 0][i]));
        close((circle as { length: number }).length, 10 * Math.PI);
        expect(vertex).toEqual({ kind: 'vertex', point: [10, 5, 10] });
        expect(result.totals!.length).toBeCloseTo(10 * Math.PI, 6);

        const pair = await kernel.measure([{ part: { shape: box } }, { part: { shape: cylinder } }], DEFAULT_PRINT, [
            { shape: 0, matrix: null, ref: { kind: 'point', at: [0, 10, 0] } },
            { shape: 1, matrix: moved(50), ref: { kind: 'edge', at: [5, 10, 0] } },
        ]);
        close(pair.pair!.minimum!.distance, 45);
        close(pair.pair!.centres!.distance, 50);
        const text = measureReport(pair, ['Box', 'Pin']);
        expect(text).toContain('Minimum distance: 45 mm');
        expect(text).toContain('Centre to centre: 50 mm');
    }, SLOW);

    it('says when an item is not on the part', async () => {
        const result = await kernel.measure([{ part: { shape: box } }], DEFAULT_PRINT, [
            { shape: 0, matrix: null, ref: { kind: 'face', at: [500, 0, 0] } },
        ]);
        expect(result.items[0].kind).toBe('error');
        expect(measureReport(result, ['Box'])).toContain('1. Box: not found');
    }, SLOW);
});

describe('interference', () => {
    it('finds shared volume between placed copies, and touching pairs when asked', async () => {
        // Boxes 20 x 10 x 20: the second overlaps the first by 5 along X; the third touches the second.
        const components = [{ shape: 0, matrix: null }, { shape: 0, matrix: moved(15) }, { shape: 0, matrix: moved(35) }];
        const found = await kernel.interference([{ part: { shape: box } }], DEFAULT_PRINT, components, {});
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ a: { component: 0 }, b: { component: 1 }, kind: 'interference' });
        close(found[0].volume, 5 * 10 * 20, 1e-3);
        expect(found[0].mesh!.indices.length).toBeGreaterThan(0);
        const touching = await kernel.interference([{ part: { shape: box } }], DEFAULT_PRINT, components, { coincidence: true });
        expect(touching.map((f) => f.kind)).toEqual(['interference', 'coincident']);
    }, SLOW);
});
