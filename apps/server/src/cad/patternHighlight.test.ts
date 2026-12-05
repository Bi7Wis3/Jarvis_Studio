import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PRINT, type Feature, type Shape } from '@jarvis/core';
import { CadKernel, type MeshData } from './kernel.js';

const SLOW = 180_000;

let kernel: CadKernel;

beforeAll(() => {
    kernel = CadKernel.start();
});

afterAll(async () => {
    await kernel.close();
});

const plate: Shape = { kind: 'box', size: [140, 4, 30], radius: 0 };
const hole: Feature = { id: 'h', op: 'hole', spec: { kind: 'plain', diameter: 3 }, position: [-60, 2, 0] };

async function highlight(pattern: Feature, shape: Shape = plate): Promise<MeshData> {
    const { change } = await kernel.meshWithChange({ shape, features: [hole, pattern] }, DEFAULT_PRINT, { from: 1, to: 1 }, undefined, 'normal', true);
    expect(change).toBeTruthy();
    return change!;
}

const span = (m: MeshData, axis: 0 | 1 | 2): [number, number] => {
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = axis; i < m.positions.length; i += 3) {
        lo = Math.min(lo, m.positions[i]);
        hi = Math.max(hi, m.positions[i]);
    }
    return [lo, hi];
};

describe('the highlight of a pattern in a preview', () => {
    it('shows a long row of holes as the first one repeated, like a short row worked out hole by hole', async () => {
        // Three holes: each one's removed material worked out. Twelve: the first copy's, repeated.
        const few = await highlight({ id: 'p', op: 'pattern', kind: 'linear', features: ['h'], direction: 'x', count: 3, spacing: 10 });
        const many = await highlight({ id: 'p', op: 'pattern', kind: 'linear', features: ['h'], direction: 'x', count: 12, spacing: 10 });
        expect(many.indices.length / 11).toBe(few.indices.length / 2);
        expect(Math.max(...many.indices)).toBe(many.positions.length / 3 - 1);
        expect(new Set(many.triFace).size).toBe((new Set(few.triFace).size / 2) * 11);
        // The copies stand at x = -50 to 50; the seed at -60 is not part of what the pattern does.
        const radius = (span(few, 0)[1] - span(few, 0)[0] - 10) / 2;
        expect(span(many, 0)[0]).toBeCloseTo(-50 - radius, 3);
        expect(span(many, 0)[1]).toBeCloseTo(50 + radius, 3);
        // Through the plate, no further.
        expect(span(many, 1)[0]).toBeCloseTo(-2, 3);
        expect(span(many, 1)[1]).toBeCloseTo(2, 3);
    }, SLOW);

    it('turns the copies of a pattern around an axis', async () => {
        const round: Feature = { id: 'p', op: 'pattern', kind: 'circular', features: ['h'], axis: 'y', count: 12 };
        const many = await highlight(round, { kind: 'box', size: [140, 4, 140], radius: 0 });
        // Eleven copies on a circle of radius 60 about the vertical.
        expect(span(many, 0)[1]).toBeGreaterThan(60);
        expect(span(many, 2)[1]).toBeGreaterThan(60);
        expect(span(many, 2)[0]).toBeLessThan(-60);
        expect(new Set(many.triFace).size % 11).toBe(0);
    }, SLOW);

    it('works every copy out when the first one misses the body', async () => {
        // On the narrow plate only the copy opposite the seed cuts anything.
        const one = await highlight({ id: 'p', op: 'pattern', kind: 'circular', features: ['h'], axis: 'y', count: 12 });
        expect(span(one, 0)[0]).toBeGreaterThan(55);
        expect(Math.abs(span(one, 2)[0])).toBeLessThan(3);
    }, SLOW);
});
