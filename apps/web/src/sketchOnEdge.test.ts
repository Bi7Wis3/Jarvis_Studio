// On Edge: converted and copied curves are fully defined on the curve they come from, stay on it when they are
// trimmed or split, and follow it when its sketch changes.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Feature, Sketch, SketchGeometry, SourceCurve } from '@jarvis/core';
import { closestParam, pointAt } from '@jarvis/core/curveIntersect';
import { loadSolver, pointOf, solveGeometry } from './solver';
import { addConstraint, addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { addModelCurves, otherSketchCurves } from './sketchModel';
import { followSources, isOnEdge, keepOnEdge, linkToSources, sourceGeom, type Source } from './sketchOnEdge';
import { followers } from './sketchLinks';
import { regionAt, regionsOf } from './regionPick';
import { splitAt, trimAt } from './sketchEdit';
import { planeFrame } from './sketchMath';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const line: SourceCurve = { kind: 'line', a: [0, 0], b: [40, 10] };
const bezier: SourceCurve = { kind: 'bezier', poles: [[0, 0], [10, 20], [30, 20], [40, 0]] };
const kinds: SourceCurve[] = [
    line, bezier,
    { kind: 'circle', center: [3, 4], radius: 6 },
    { kind: 'arc', center: [0, 0], start: [10, 0], end: [0, 10] },
    { kind: 'ellipse', center: [1, 2], major: [11, 7], minor: 4 },
    { kind: 'ellipseArc', center: [0, 0], major: [10, 0], minor: 5, start: [10, 0], end: [0, 5] },
    { kind: 'conic', start: [0, 0], apex: [10, 10], end: [20, 0], rho: 0.4 },
    { kind: 'bspline', degree: 3, poles: [[0, 0], [5, 9], [12, 9], [20, -3], [28, 4]] },
];
const from = (curve: SourceCurve): Source => ({ id: 's1/c1', curve });
const take = (curve: SourceCurve, base: SketchGeometry = EMPTY_GEOMETRY) => addModelCurves(base, [curve], { onEdge: [from(curve)] });
const state = (g: SketchGeometry) => {
    const r = solveGeometry(g);
    return { ok: r.ok, dof: r.dof, redundant: r.redundant };
};
const DEFINED = { ok: true, dof: 0, redundant: [] };
const P = (g: SketchGeometry, id: string): [number, number] => [pointOf(g, id)!.u, pointOf(g, id)!.v];
const offSource = (p: [number, number], s: SourceCurve) => {
    const geom = sourceGeom(s)!;
    const q = pointAt(geom, closestParam(geom, p));
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
};

describe('On edge', () => {
    it.each(kinds.map((k) => [k.kind, k] as const))('fully defines a copied %s with one relation', (_name, curve) => {
        const { g } = take(curve);
        expect(g.constraints).toHaveLength(1);
        expect(g.constraints[0]).toMatchObject({ kind: 'onEdge', from: { step: 's1', curve: 'c1' } });
        expect(state(g)).toEqual(DEFINED);
    });

    it('shares the corner of two copied lines without holding it twice', () => {
        const other: SourceCurve = { kind: 'line', a: [40, 10], b: [40, 30] };
        const { g } = take(other, take(line).g);
        expect(g.points).toHaveLength(3);
        expect(state(g)).toEqual(DEFINED);
    });

    for (const curve of [line, bezier]) {
        it(`keeps a trimmed ${curve.kind} defined, its cut end on both the source and the line that cut it`, () => {
            const made = take(curve);
            const cutter = addLine(made.g, { at: [20, -20] }, { at: [20, 40] });
            let before = addConstraint(cutter.g, { kind: 'vertical', line: cutter.id }).g;
            const cut = before.curves.find((c) => c.id === cutter.id)!;
            const foot = cut.kind === 'line' ? cut.a : '';
            before = addConstraint(before, { kind: 'distance', a: foot, b: 'origin', axis: 'v', value: 20 }).g;
            const free = solveGeometry(before).dof;
            const g = keepOnEdge(before, trimAt(before, made.ids[0], [35, 8])!.g);
            const k = g.constraints.find(isOnEdge)!;
            expect(k.cutEnd).toBe(true);
            const r = solveGeometry(g);
            expect(r).toMatchObject({ ok: true, dof: free, redundant: [] });
            // Move the cutter: the cut end goes with it, along the source.
            const c = g.curves.find((x) => x.id === made.ids[0])!;
            const end = c.kind === 'line' ? c.b : c.kind === 'styleSpline' ? c.points[c.points.length - 1] : '';
            const moved = solveGeometry({
                ...r.geometry, constraints: [...r.geometry.constraints, { id: 'kx', kind: 'distance', a: foot, b: 'origin', axis: 'u', value: 14 }],
            });
            expect(moved.ok).toBe(true);
            const p = P(moved.geometry, end);
            expect(p[0]).toBeCloseTo(14, 6);
            expect(offSource(p, curve)).toBeLessThan(1e-8);
            if (c.kind === 'styleSpline') {
                const mine: SourceCurve = { kind: 'bezier', poles: c.points.map((id) => P(moved.geometry, id)) };
                [0.2, 0.5, 0.8].forEach((t) => expect(offSource(pointAt(sourceGeom(mine)!, t), curve)).toBeLessThan(1e-8));
            }
        });

        it(`puts both pieces of a split ${curve.kind} on the source; only the split point slides`, () => {
            const made = take(curve);
            const g = keepOnEdge(made.g, (splitAt(made.g, made.ids[0], [20, 10]) as { g: SketchGeometry }).g);
            expect(g.curves).toHaveLength(2);
            expect(g.constraints.filter(isOnEdge)).toHaveLength(2);
            expect(state(g)).toEqual({ ok: true, dof: 1, redundant: [] });
        });
    }

    it('splits a copied circle and arc the same way', () => {
        const circle = take(kinds[2]);
        const two = keepOnEdge(circle.g, (splitAt(circle.g, circle.ids[0], [9, 4], [-3, 4]) as { g: SketchGeometry }).g);
        expect(state(two)).toEqual({ ok: true, dof: 2, redundant: [] });
        const arc = take(kinds[3]);
        const g = keepOnEdge(arc.g, (splitAt(arc.g, arc.ids[0], [7, 7]) as { g: SketchGeometry }).g);
        expect(state(g)).toEqual({ ok: true, dof: 1, redundant: [] });
    });

    it('follows its source, whole and cut', () => {
        for (const [was, now] of [
            [line, { kind: 'line', a: [0, 5], b: [40, 25] }],
            [bezier, { kind: 'bezier', poles: [[0, 5], [10, 30], [30, 25], [44, 2]] }],
            [kinds[2], { kind: 'circle', center: [5, 5], radius: 9 }],
            [kinds[4], { kind: 'ellipse', center: [2, 2], major: [2, 14], minor: 3 }],
        ] as [SourceCurve, SourceCurve][]) {
            const made = take(was);
            const r = followSources(made.g, [from(now)]);
            expect(r.moved).toBe(1);
            expect(state(r.g)).toEqual(DEFINED);
            expect(solveGeometry(r.g).geometry.points).toEqual(r.g.points);
            expect(addModelCurves(EMPTY_GEOMETRY, [now]).g.points.map((p) => [p.u, p.v]))
                .toEqual(r.g.points.map((p) => [expect.closeTo(p.u, 8), expect.closeTo(p.v, 8)]));
            if (was.kind === 'line' || was.kind === 'bezier') {
                const cut = keepOnEdge(made.g, (splitAt(made.g, made.ids[0], [20, 10]) as { g: SketchGeometry }).g);
                const f = followSources(cut, [from(now)]);
                const solved = solveGeometry(f.g);
                expect(solved).toMatchObject({ ok: true, dof: 1, redundant: [] });
                solved.geometry.curves.forEach((c) => {
                    const ends = c.kind === 'line' ? [c.a, c.b] : c.kind === 'styleSpline' ? [c.points[0], c.points[c.points.length - 1]] : [];
                    ends.forEach((id) => expect(offSource(P(solved.geometry, id), now)).toBeLessThan(1e-8));
                });
            }
        }
    });

    it('says when the source is gone, and leaves the curve where it was', () => {
        const { g } = take(line);
        const r = followSources(g, []);
        expect(r.lost).toHaveLength(1);
        expect(r.g).toBe(g);
    });

    it('links copies that were made without the relation', () => {
        const free = addModelCurves(EMPTY_GEOMETRY, [line, bezier]);
        const r = linkToSources(free.g, free.ids, [from(line), { id: 's1/c2', curve: bezier }]);
        expect(r.linked).toEqual(free.ids);
        expect(state(r.g)).toEqual(DEFINED);
    });

    it('saves the sketches that follow a changed one with it, and those that follow them', () => {
        const sketch = (geometry: SketchGeometry): Sketch => ({ plane: 'front', profiles: [], geometry });
        const base = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [20, 0] }).g;
        const features: Feature[] = [{ id: 's1', op: 'sketch', name: 'Sketch1', sketch: sketch(base) } as Feature];
        for (const id of ['s2', 's3']) {
            const sources = otherSketchCurves(features.slice(-1), planeFrame('front', 0, features));
            const g = addModelCurves(EMPTY_GEOMETRY, sources.map((s) => s.curve), { onEdge: sources }).g;
            features.push({ id, op: 'sketch', name: id, sketch: sketch(g) } as Feature);
        }
        const changed = sketch({ ...base, points: base.points.map((p, i) => (i ? { ...p, u: 30, v: 8 } : { ...p, u: 0, v: 3 })) });
        const r = followers(features, 's1', changed);
        expect(r.failed).toEqual([]);
        expect(r.updates.map((u) => u.id)).toEqual(['s2', 's3']);
        r.updates.forEach((u) => expect(u.sketch!.geometry!.points.map((p) => [p.u, p.v])).toEqual([[0, 3], [30, 8]]));
        expect(followers(features, 's1', sketch(base)).updates).toEqual([]);
    });

    it('moves the region an extrude uses along with the sketch that follows', () => {
        const ring = (v: number): SketchGeometry => ({
            points: [{ id: 'm', u: v, v: 0 }], curves: [{ id: 'c', kind: 'circle', center: 'm', radius: 5 }], constraints: [],
        });
        const sketch = (geometry: SketchGeometry): Sketch => ({ plane: 'front', profiles: [], geometry, regions: regionsOf(geometry) });
        const features = [{ id: 's1', op: 'sketch', sketch: sketch(ring(0)) } as Feature];
        const sources = otherSketchCurves(features, planeFrame('front', 0, features));
        const copy = addModelCurves(EMPTY_GEOMETRY, sources.map((s) => s.curve), { onEdge: sources }).g;
        features.push({ id: 's2', op: 'sketch', sketch: sketch(copy) } as Feature,
            { id: 'e1', op: 'extrude', sketchRef: 's2', distance: 3, regions: [[1, 1]] } as unknown as Feature);
        const r = followers(features, 's1', sketch(ring(50)));
        expect(r.failed).toEqual([]);
        expect(r.updates.map((u) => u.id)).toEqual(['s2', 'e1']);
        expect(regionAt(r.updates[0].sketch!.regions!, r.updates[1].regions![0])).toBe(0);
    });
});
