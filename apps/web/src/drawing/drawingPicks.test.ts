import { describe, expect, it } from 'vitest';
import type { ViewGeometry } from '@jarvis/core/drawingCompose';
import { dimensionKind, dimensionReady, linearOrient, projectedSide, snapAt } from './drawingPicks';

const g: ViewGeometry = {
    edges: [
        { vis: true, cls: 'sharp', s: { t: 'line', a: [0, 0], b: [10, 0] } },
        { vis: true, cls: 'sharp', s: { t: 'line', a: [10, 0], b: [10, 5] } },
    ],
    points: [{ p: [0, 0], m: [0, 0, 0] }, { p: [10, 0], m: [10, 0, 0] }],
    circles: [{ c: [5, 3], r: 1, m: [5, 3, 0], full: true }],
    cut: [],
    box: [[0, 0], [10, 5]],
};

describe('drawing picks', () => {
    it('snaps to vertices first, then edges and circles', () => {
        expect(snapAt(g, [0.1, 0.1], 0.5)).toMatchObject({ kind: 'point', p: [0, 0] });
        expect(snapAt(g, [5, 0.2], 0.5)).toMatchObject({ kind: 'line', a: [0, 0], b: [10, 0] });
        expect(snapAt(g, [5, 4.05], 0.2)).toMatchObject({ kind: 'circle', r: 1 });
        expect(snapAt(g, [5, 3.02], 0.2)).toMatchObject({ kind: 'point', p: [5, 3] });
        expect(snapAt(g, [20, 20], 0.5)).toBeNull();
    });

    it('puts projected views on the side the pointer is, diagonals in the corners', () => {
        const box: [[number, number], [number, number]] = [[0, 0], [100, 50]];
        expect(projectedSide(box, [200, 25])).toEqual([1, 0]);
        expect(projectedSide(box, [50, -40])).toEqual([0, -1]);
        expect(projectedSide(box, [150, 90])).toEqual([1, 1]);
    });

    it('chooses the dimension kind and orientation', () => {
        expect(dimensionKind([{ kind: 'circle', c: [0, 0], r: 1 }])).toBe('diameter');
        expect(dimensionKind([{ kind: 'line', a: [0, 0], b: [1, 0] }, { kind: 'line', a: [0, 1], b: [1, 1] }])).toBe('linear');
        expect(dimensionKind([{ kind: 'line', a: [0, 0], b: [1, 0] }, { kind: 'line', a: [0, 0], b: [0, 1] }])).toBe('angle');
        expect(dimensionReady([{ kind: 'point', p: [0, 0] }])).toBe(false);
        expect(linearOrient([0, 0], [10, 5], [5, 20])).toBe('horizontal');
        expect(linearOrient([0, 0], [10, 5], [20, 2])).toBe('vertical');
        expect(linearOrient([0, 0], [10, 5], [20, 20])).toBe('aligned');
    });
});
