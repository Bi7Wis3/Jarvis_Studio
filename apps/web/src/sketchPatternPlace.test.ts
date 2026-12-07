import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchGeometry } from '@jarvis/core';
import { loadSolver, pointOf, solveGeometry } from './solver';
import { circularSketchPattern, linearSketchPattern } from './sketchPattern';
import { syncPatterns } from './sketchPatternRecord';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

type Pt = [number, number];

const seed = (): SketchGeometry => ({
    points: [{ id: 'a', u: 30, v: -2 }, { id: 'b', u: 31, v: 1 }, { id: 'c', u: 33, v: 1 }, { id: 'd', u: 34, v: -2 }, { id: 'm', u: 32, v: 0 }],
    curves: [
        { id: 'l1', kind: 'line', a: 'a', b: 'b' }, { id: 'l2', kind: 'line', a: 'b', b: 'c' }, { id: 'l3', kind: 'line', a: 'c', b: 'd' },
        { id: 'o', kind: 'circle', center: 'm', radius: 0.4 },
    ],
    constraints: [],
} as SketchGeometry);
const ALL = ['l1', 'l2', 'l3', 'o'];

const made = (r: ReturnType<typeof circularSketchPattern>): SketchGeometry => {
    expect('g' in r).toBe(true);
    return (r as { g: SketchGeometry }).g;
};
const at = (g: SketchGeometry, id: string): Pt => {
    const p = pointOf(g, id)!;
    return [p.u, p.v];
};
const turned = (p: Pt, degrees: number): Pt => {
    const a = (degrees * Math.PI) / 180;
    return [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
};
const close = (p: Pt, q: Pt) => {
    expect(p[0]).toBeCloseTo(q[0], 6);
    expect(p[1]).toBeCloseTo(q[1], 6);
};
/** The copy of an original's point in the instance at `i` (, `j`). */
const copy = (g: SketchGeometry, i: number, of: string, j = 0) =>
    g.patterns![0].placed!.find((x) => x.at[0] === i && x.at[1] === j)!.points.find(([from]) => from === of)![1];

describe('pattern instances placed from the original', () => {
    it('makes a long circular pattern without a relation per instance, and solves it at once', () => {
        const g = made(circularSketchPattern(seed(), ALL, { count: 300, angle: 360, centre: [0, 0] }));
        expect(g.curves.filter((c) => !c.construction).length).toBe(4 * 300);
        // Only the skeleton: the spokes equal, and the angle between them.
        expect(g.constraints.length).toBe(2);
        const t = performance.now();
        const solved = solveGeometry(g);
        expect(performance.now() - t).toBeLessThan(2000);
        expect(solved.ok).toBe(true);
        // The original's own freedom and the skeleton's (its radius and where it starts), whatever the count.
        expect(solved.dof).toBe(solveGeometry(made(circularSketchPattern(seed(), ALL, { count: 3, angle: 360, centre: [0, 0] }))).dof);
        close(at(solved.geometry, copy(g, 75, 'b')), turned([31, 1], 90));
    });

    it('moves every instance with the original', () => {
        const g = made(circularSketchPattern(seed(), ALL, { count: 6, angle: 360, centre: [0, 0] }));
        const moved: SketchGeometry = {
            ...g,
            points: g.points.map((p) => (p.id === 'b' ? { ...p, u: 31.4, v: 1.8 } : p)),
            curves: g.curves.map((c) => (c.id === 'o' ? { ...c, radius: 0.9 } : c)),
        } as SketchGeometry;
        const solved = solveGeometry(moved);
        expect(solved.ok).toBe(true);
        for (let k = 1; k < 6; k++) {
            close(at(solved.geometry, copy(g, k, 'b')), turned(at(solved.geometry, 'b'), 60 * k));
        }
        const circles = g.patterns![0].placed!.map((x) => x.curves.find(([from]) => from === 'o')![1]);
        for (const id of circles) {
            expect(solved.geometry.curves.find((c) => c.id === id)).toMatchObject({ radius: 0.9 });
        }
    });

    it('spaces the instances again when the angle dimension changes', () => {
        const g = made(circularSketchPattern(seed(), ALL, { count: 4, angle: 30, equal: false, centre: [0, 0] }));
        const angle = g.constraints.find((k) => k.kind === 'angle')!;
        const wider = { ...g, constraints: g.constraints.map((k) => (k === angle ? { ...k, value: 45 } : k)) } as SketchGeometry;
        const solved = solveGeometry(wider);
        expect(solved.ok).toBe(true);
        const first = at(solved.geometry, 'c');
        for (let k = 1; k < 4; k++) {
            const here = at(solved.geometry, copy(g, k, 'c'));
            expect(Math.hypot(...here)).toBeCloseTo(Math.hypot(...first), 6);
            const between = Math.abs(Math.atan2(first[0] * here[1] - first[1] * here[0], first[0] * here[0] + first[1] * here[1]));
            expect((between * 180) / Math.PI).toBeCloseTo(45 * k, 5);
        }
    });

    it('drags the original when an instance is dragged', () => {
        const g = made(circularSketchPattern(seed(), ALL, { count: 4, angle: 360, centre: [0, 0] }));
        // The instance a quarter turn on: its copy of b is pulled outward.
        const target = turned([31.6, 1.2], 90);
        const solved = solveGeometry(g, { targets: [{ point: copy(g, 1, 'b'), u: target[0], v: target[1] }] });
        expect(solved.ok).toBe(true);
        close(at(solved.geometry, 'b'), [31.6, 1.2]);
        close(at(solved.geometry, copy(g, 1, 'b')), target);
        close(at(solved.geometry, copy(g, 2, 'b')), turned([31.6, 1.2], 180));
    });

    it('keeps what is related to an instance on it', () => {
        const g0 = made(circularSketchPattern(seed(), ALL, { count: 4, angle: 360, centre: [0, 0] }));
        const end = copy(g0, 2, 'd');
        const g: SketchGeometry = {
            ...g0,
            points: [...g0.points, { id: 'x', u: -30, v: 5 }, { id: 'y', u: -40, v: 9 }],
            curves: [...g0.curves, { id: 'extra', kind: 'line', a: 'x', b: 'y' }],
            constraints: [...g0.constraints, { id: 'kx', kind: 'coincident', a: 'x', b: end }],
        } as SketchGeometry;
        const moved = { ...g, points: g.points.map((p) => (p.id === 'd' ? { ...p, u: 35, v: -3 } : p)) };
        const solved = solveGeometry(moved);
        expect(solved.ok).toBe(true);
        close(at(solved.geometry, end), turned(at(solved.geometry, 'd'), 180));
        close(at(solved.geometry, 'x'), at(solved.geometry, end));
    });

    it('follows the spacing dimensions of a linear pattern in both directions', () => {
        const g = made(linearSketchPattern(seed(), ALL, { count: 12, spacing: 6, angle: 0, count2: 10, spacing2: 5, angle2: 90 }));
        expect(g.curves.filter((c) => !c.construction).length).toBe(4 * 120);
        const lengths = g.constraints.filter((k) => k.kind === 'length');
        expect(lengths.length).toBe(2);
        const wider = { ...g, constraints: g.constraints.map((k) => (k === lengths[0] ? { ...k, value: 7 } : k === lengths[1] ? { ...k, value: 4 } : k)) } as SketchGeometry;
        const solved = solveGeometry(wider);
        expect(solved.ok).toBe(true);
        const b = at(solved.geometry, 'b');
        close(at(solved.geometry, copy(g, 11, 'b', 9)), [b[0] + 7 * 11, b[1] + 4 * 9]);
        close(at(solved.geometry, copy(g, 3, 'm', 0)), [at(solved.geometry, 'm')[0] + 21, at(solved.geometry, 'm')[1]]);
    });

    it('leaves a skipped instance out, and forgets a deleted one', () => {
        const g = made(circularSketchPattern(seed(), ALL, { count: 5, angle: 360, centre: [0, 0], skip: [1, 3] }));
        expect(g.patterns![0].placed!.map((x) => x.at[0])).toEqual([2, 4]);
        const gone = new Set(g.patterns![0].placed![0].curves.map(([, id]) => id));
        const less = syncPatterns({ ...g, curves: g.curves.filter((c) => !gone.has(c.id)) });
        expect(less.patterns![0].placed!.map((x) => x.at[0])).toEqual([4]);
        expect(solveGeometry(less).ok).toBe(true);
    });
});
