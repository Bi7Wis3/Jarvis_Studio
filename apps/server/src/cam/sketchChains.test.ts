import { describe, expect, it } from 'vitest';
import type { Feature, Sketch, SketchCurve, SketchPoint, Vec3 } from '@jarvis/core';
import type { Frame } from '@jarvis/core/cam';
import { joinPieces } from './chains.js';
import { sketchPieces } from './sketchChains.js';

/** Machining frame: Z along the part's +Y, X along +X, origin 10 mm up. */
const frame: Frame = { origin: [0, 10, 0], x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0] };
/** Sketch plane facing +X through (1, 2, 3), u along +Y, v along +Z, moved 2 mm along its normal. */
const side = { origin: [1, 2, 3] as Vec3, normal: [1, 0, 0] as Vec3, xDir: [0, 1, 0] as Vec3 };
/** A point (u, v) of that plane in machining coordinates. */
const onSide = (u: number, v: number): Vec3 => [3 - 0, -(3 + v), 2 + u - 10];

const pts = (list: [string, number, number][]): SketchPoint[] => list.map(([id, u, v]) => ({ id, u, v }));
const sketchStep = (id: string, sketch: Partial<Sketch>, name?: string): Feature =>
    ({ id, op: 'sketch', ...(name ? { name } : {}), sketch: { plane: side, offset: 2, profiles: [], ...sketch } }) as Feature;
const geometry = (points: SketchPoint[], curves: SketchCurve[]) => ({ points, curves, constraints: [] });
const chainsOf = (features: Feature[], ids: string[], tolerance = 0.01) => {
    const { pieces, problems } = sketchPieces(features, ids, frame, tolerance);
    return { chains: joinPieces(pieces), problems };
};
const close = (a: Vec3, b: Vec3) => a.forEach((c, i) => expect(c).toBeCloseTo(b[i], 9));

describe('sketches as lines to follow', () => {
    it('joins an open polyline of lines into one open run, leaving construction lines out', () => {
        const g = geometry(pts([['a', 0, 0], ['b', 10, 0], ['c', 10, 5], ['d', 20, 5], ['x', 0, 50]]), [
            { id: 'l2', kind: 'line', a: 'c', b: 'b' },
            { id: 'l1', kind: 'line', a: 'a', b: 'b' },
            { id: 'l3', kind: 'line', a: 'c', b: 'd' },
            { id: 'k', kind: 'line', a: 'a', b: 'x', construction: true },
        ]);
        const { chains, problems } = chainsOf([sketchStep('s1', { geometry: g })], ['s1']);
        expect(problems).toEqual([]);
        expect(chains).toHaveLength(1);
        expect(chains[0].closed).toBe(false);
        const ends = [chains[0].points[0], chains[0].points[chains[0].points.length - 1]];
        expect(chains[0].points).toHaveLength(4);
        // Either way round, from (0, 0) to (20, 5); never out to the construction line's end.
        const [first, last] = ends[0][1] === onSide(0, 0)[1] && Math.abs(ends[0][2] - onSide(0, 0)[2]) < 1e-9 ? ends : [ends[1], ends[0]];
        close(first, onSide(0, 0));
        close(last, onSide(20, 5));
        expect(chains[0].points.some((p) => Math.abs(p[1] - onSide(0, 50)[1]) < 1e-6)).toBe(false);
    });

    it('samples an arc within the tolerance, counter-clockwise from its start to its end', () => {
        const g = geometry(pts([['c', 0, 0], ['s', 10, 0], ['e', 0, 10]]), [{ id: 'a', kind: 'arc', center: 'c', start: 's', end: 'e' }]);
        const tolerance = 0.01;
        const { chains } = chainsOf([sketchStep('s1', { geometry: g })], ['s1'], tolerance);
        expect(chains).toHaveLength(1);
        const run = chains[0].points;
        close(run[0], onSide(10, 0));
        close(run[run.length - 1], onSide(0, 10));
        // Even steps whose sagitta is within the tolerance: every point on the circle, every chord's middle close to it.
        const step = 2 * Math.acos(1 - tolerance / 10);
        expect(run.length).toBe(Math.ceil((Math.PI / 2) / step) + 1);
        const back = (p: Vec3): [number, number] => [p[2] + 10 - 2, -p[1] - 3];
        for (let i = 0; i < run.length; i++) {
            expect(Math.hypot(...back(run[i]))).toBeCloseTo(10, 9);
            if (i > 0) {
                const [a, b] = [back(run[i - 1]), back(run[i])];
                expect(10 - Math.hypot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)).toBeLessThanOrEqual(tolerance + 1e-9);
            }
        }
    });

    it('makes a closed run of a rectangle drawn as four lines, and of a rectangle profile written without geometry', () => {
        const g = geometry(pts([['a', 0, 0], ['b', 30, 0], ['c', 30, 20], ['d', 0, 20]]), [
            { id: 'l1', kind: 'line', a: 'a', b: 'b' }, { id: 'l2', kind: 'line', a: 'b', b: 'c' },
            { id: 'l3', kind: 'line', a: 'c', b: 'd' }, { id: 'l4', kind: 'line', a: 'd', b: 'a' },
        ]);
        const drawn = chainsOf([sketchStep('s1', { geometry: g })], ['s1']).chains;
        expect(drawn).toHaveLength(1);
        expect(drawn[0]).toMatchObject({ closed: true });
        expect(drawn[0].points).toHaveLength(4);
        const written = chainsOf([sketchStep('s2', { profiles: [{ kind: 'rect', center: [15, 10], width: 30, height: 20 }] })], ['s2']).chains;
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({ closed: true });
        expect(written[0].points).toHaveLength(4);
        for (const corner of [onSide(0, 0), onSide(30, 0), onSide(30, 20), onSide(0, 20)]) {
            expect(written[0].points.some((p) => p.every((c, i) => Math.abs(c - corner[i]) < 1e-9))).toBe(true);
        }
    });

    it('closes a circle on itself and keeps an open path profile open', () => {
        const g = geometry(pts([['c', 5, 5]]), [{ id: 'k', kind: 'circle', center: 'c', radius: 3 }]);
        const circle = chainsOf([sketchStep('s1', { geometry: g })], ['s1']).chains;
        expect(circle).toHaveLength(1);
        expect(circle[0].closed).toBe(true);
        const path = chainsOf([sketchStep('s2', { open: [{ kind: 'path', start: [0, 0], segments: [{ kind: 'line', to: [10, 0] }, { kind: 'arc', to: [20, 0], through: [15, 5] }] }] })], ['s2']).chains;
        expect(path).toHaveLength(1);
        expect(path[0].closed).toBe(false);
        close(path[0].points[path[0].points.length - 1], onSide(20, 0));
        // The arc bulges to v = 5 at its middle, as drawn (within the 0.01 mm tolerance).
        const top = Math.max(...path[0].points.map((p) => -p[1] - 3));
        expect(top).toBeLessThanOrEqual(5 + 1e-9);
        expect(top).toBeGreaterThan(5 - 0.01);
    });

    it('follows splines, partial ellipses and conics through their own end points', () => {
        const g = geometry(pts([['a', 0, 0], ['m', 5, 4], ['b', 10, 0], ['apex', 15, 10], ['c', 20, 0], ['E', 25, 0], ['M', 30, 0], ['N', 25, 3]]), [
            { id: 's', kind: 'spline', points: ['a', 'm', 'b'] },
            { id: 'q', kind: 'conic', start: 'b', end: 'c', apex: 'apex', rho: 0.3 },
            // Counter-clockwise from (20, 0) round the bottom to (30, 0).
            { id: 'e', kind: 'ellipseArc', center: 'E', major: 'M', minor: 'N', start: 'c', end: 'M' },
        ]);
        const { chains, problems } = chainsOf([sketchStep('s1', { geometry: g })], ['s1'], 0.001);
        expect(problems).toEqual([]);
        expect(chains).toHaveLength(1);
        close(chains[0].points[0], onSide(0, 0));
        close(chains[0].points[chains[0].points.length - 1], onSide(30, 0));
        expect(chains[0].points.some((p) => p.every((c, i) => Math.abs(c - onSide(5, 4)[i]) < 1e-6))).toBe(true);
        const vs = chains[0].points.map((p) => -p[1] - 3);
        expect(Math.min(...vs)).toBeCloseTo(-3, 3);
        expect(Math.max(...vs)).toBeGreaterThan(3);
    });

    it('reports a sketch that is gone, and one with only construction lines, in plain words', () => {
        const g = geometry(pts([['a', 0, 0], ['b', 1, 0]]), [{ id: 'l', kind: 'line', a: 'a', b: 'b', construction: true }]);
        const { pieces, problems } = sketchPieces([sketchStep('s1', { geometry: g }, 'Guides')], ['gone', 's1'], frame, 0.01);
        expect(pieces).toEqual([]);
        expect(problems).toEqual(['Sketch 1 of the chosen sketches is no longer in the part', 'Guides has no lines to follow']);
    });

    it('places a sketch on a named plane by the part history before it', () => {
        // The top plane, 4 mm up: u along +X, the plane at part Y 4, so machining Z -6.
        const g = geometry(pts([['a', 1, 2], ['b', 3, 2]]), [{ id: 'l', kind: 'line', a: 'a', b: 'b' }]);
        const { chains } = chainsOf([{ id: 's1', op: 'sketch', sketch: { plane: 'top', offset: 4, profiles: [], geometry: g } } as Feature], ['s1']);
        expect(chains).toHaveLength(1);
        expect(chains[0].points.every((p) => Math.abs(p[2] + 6) < 1e-9)).toBe(true);
        expect(chains[0].points.map((p) => p[0]).sort()).toEqual([1, 3]);
    });
});
