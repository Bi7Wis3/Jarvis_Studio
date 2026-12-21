import { beforeAll, describe, expect, it } from 'vitest';
import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { curveOf, loadSolver, pointOf } from './solver';
import { resizeCircle } from './sketchCircleResize';

beforeAll(async () => {
    await loadSolver();
});

// Two circles with their centres on a centre line whose top end is fixed, mirrored about a second centre line,
// all four equal: nothing but the automatic relations.
const sketch = (): SketchGeometry => ({
    points: [
        { id: 'a1', u: 10, v: 50 }, { id: 'a2', u: 10, v: 0 }, { id: 'm1', u: 20, v: 50 }, { id: 'm2', u: 20, v: 0 },
        { id: 'c1', u: 10, v: 33.5 }, { id: 'c2', u: 10, v: 11.5 }, { id: 'c3', u: 30, v: 33.5 }, { id: 'c4', u: 30, v: 11.5 },
    ],
    curves: [
        { id: 'la', kind: 'line', a: 'a1', b: 'a2', construction: true }, { id: 'lm', kind: 'line', a: 'm1', b: 'm2', construction: true },
        { id: 'k1', kind: 'circle', center: 'c1', radius: 1.9 }, { id: 'k2', kind: 'circle', center: 'c2', radius: 1.9 },
        { id: 'k3', kind: 'circle', center: 'c3', radius: 1.9 }, { id: 'k4', kind: 'circle', center: 'c4', radius: 1.9 },
    ],
    constraints: [
        { id: 'r1', kind: 'pointOnCurve', point: 'c1', curve: 'la' }, { id: 'r2', kind: 'pointOnCurve', point: 'c2', curve: 'la' },
        { id: 'r3', kind: 'symmetric', a: 'c1', b: 'c3', about: 'lm' }, { id: 'r4', kind: 'symmetric', a: 'c2', b: 'c4', about: 'lm' },
        { id: 'r5', kind: 'equal', a: 'k1', b: 'k3' }, { id: 'r6', kind: 'equal', a: 'k2', b: 'k4' }, { id: 'r7', kind: 'equal', a: 'k1', b: 'k2' },
        { id: 'r8', kind: 'fix', point: 'a1' }, { id: 'r9', kind: 'fix', point: 'm1' },
    ] as SketchConstraint[],
});

describe('dragging a circle by its edge', () => {
    it('resizes it and its equals, and moves no point', () => {
        const g = sketch();
        const r = resizeCircle(g, 'k1', [10 + 3.25, 33.5]);
        expect(r).not.toBeNull();
        for (const id of ['k1', 'k2', 'k3', 'k4']) {
            expect((curveOf(r!.geometry, id) as { radius: number }).radius).toBeCloseTo(3.25, 6);
        }
        for (const p of g.points) {
            const now = pointOf(r!.geometry, p.id)!;
            expect([now.u, now.v]).toEqual([p.u, p.v]);
        }
        expect(r!.geometry.constraints.map((k) => k.id)).toEqual(g.constraints.map((k) => k.id));
    });
    it('leaves a circle with a driving dimension as it is, unless dimensions give way', () => {
        const g = sketch();
        g.constraints.push({ id: 'd1', kind: 'diameter', curve: 'k1', value: 3.8 } as SketchConstraint);
        expect(resizeCircle(g, 'k1', [15, 33.5])).toBeNull();
        const r = resizeCircle(g, 'k1', [15, 33.5], true);
        expect((curveOf(r!.geometry, 'k1') as { radius: number }).radius).toBeCloseTo(5, 6);
        expect((r!.geometry.constraints.find((k) => k.id === 'd1') as { value: number }).value).toBeCloseTo(10, 9);
    });
});
