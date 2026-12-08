// Segment with the Equidistant relation: one relation per group, no construction chord per point
// (SOLIDWORKS_REFERENCE.md Part B: Point, Segment), and groups of the old form (chords, all Equal) turned into it when
// the sketch is opened.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { loadSolver, pointOf, solveGeometry } from './solver';
import { addCircle, addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { segmentEntity, syncSegments } from './sketchSegment';
import { unmetConstraints } from './sketchCheck';
import { hasOldSegments, rebuildOldSegments, segmentUpgradeNotice } from './sketchSegmentUpgrade';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

type Pt = [number, number];
const at = (g: SketchGeometry, id: string): Pt => {
    const p = pointOf(g, id)!;
    return [p.u, p.v];
};
const made = (r: ReturnType<typeof segmentEntity>) => {
    if ('error' in r) {
        throw new Error(r.error);
    }
    return r;
};
const sound = (g: SketchGeometry) => {
    const r = solveGeometry(g);
    expect(r.ok).toBe(true);
    expect(r.redundant).toEqual([]);
    expect(unmetConstraints(r.geometry)).toEqual([]);
    return r;
};
/** The gaps between neighbours (round to the first again when `closed`). */
const gaps = (g: SketchGeometry, ids: string[], closed: boolean) => (closed ? ids : ids.slice(0, -1)).map((id, i) => {
    const [a, b] = [at(g, id), at(g, ids[(i + 1) % ids.length])];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
});

describe('equidistant relation', () => {
    it('spaces 60 points on a line, a circle and an arc with one relation and no chords', () => {
        const l = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [120, 0] });
        const c = addCircle(EMPTY_GEOMETRY, { at: [0, 0] }, 20);
        for (const [g0, id, dof] of [[l.g, l.id, 4], [c.g, c.id, 4]] as const) {
            const r = made(segmentEntity(g0, id, 60, 'points'));
            expect(r.g.curves.filter((k) => k.construction && k.kind === 'line')).toHaveLength(0);
            expect(r.g.constraints.filter((k) => k.kind === 'equidistant')).toHaveLength(1);
            expect(r.g.constraints.filter((k) => k.kind === 'equal')).toHaveLength(0);
            const t = performance.now();
            const s = sound(r.g);
            expect(performance.now() - t).toBeLessThan(1000);
            // The entity's own freedom, and round a circle where the first point is.
            expect(s.dof).toBe(dof);
        }
    });

    it('keeps the spacing when the entity is resized or moved', () => {
        const l = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [12, 0] });
        const r = made(segmentEntity(l.g, l.id, 5, 'points'));
        const line = r.g.curves[0] as { a: string; b: string };
        const pulled = { ...r.g, points: r.g.points.map((p) => (p.id === line.b ? { ...p, u: 30, v: 6, fixed: true } : p)) };
        const s = sound(pulled);
        const spaced = gaps(s.geometry, [line.a, ...r.points, line.b], false);
        spaced.forEach((d) => expect(d).toBeCloseTo(spaced[0], 6));
        const c = addCircle(EMPTY_GEOMETRY, { at: [0, 0] }, 10);
        const rc = made(segmentEntity(c.g, c.id, 7, 'points'));
        const bigger = sound({ ...rc.g, curves: rc.g.curves.map((k) => (k.kind === 'circle' ? { ...k, radius: 15 } : k)),
            constraints: [...rc.g.constraints, { id: 'kr', kind: 'radius', curve: c.id, value: 15 }] });
        const round = gaps(bigger.geometry, rc.points, true);
        round.forEach((d) => expect(d).toBeCloseTo(2 * 15 * Math.sin(Math.PI / 7), 6));
    });

    it('cuts an arc and a circle into equal pieces without chords', () => {
        const c = addCircle(EMPTY_GEOMETRY, { at: [0, 0] }, 10);
        for (const n of [2, 3, 60]) {
            const r = made(segmentEntity(c.g, c.id, n, 'segments'));
            expect(r.g.curves.filter((k) => k.construction)).toHaveLength(0);
            expect(r.g.curves.filter((k) => k.kind === 'arc')).toHaveLength(n);
            sound(r.g);
        }
    });
});

/** The group as the old Segment tool made it: Equal construction chords between neighbours in place of the relation. */
function oldForm(g: SketchGeometry): SketchGeometry {
    let out = g;
    const segments = [];
    for (const group of g.segments ?? []) {
        const k = g.constraints.find((x) => x.id === group.relation) as Extract<SketchConstraint, { kind: 'equidistant' }>;
        const ids = k.points;
        const pairs = ids.slice(1).map((id, i): [string, string] => [ids[i], id]);
        if (k.closed && ids.length > 2) {
            pairs.push([ids[ids.length - 1], ids[0]]);
        }
        const chords = pairs.map((_, i) => `cold${group.id}${i}`);
        out = {
            ...out,
            curves: [...out.curves, ...pairs.map(([a, b], i) => ({ id: chords[i], kind: 'line' as const, a, b, construction: true }))],
            constraints: [
                ...out.constraints.filter((x) => x.id !== k.id),
                ...chords.slice(1).map((id, i): SketchConstraint => ({ id: `kold${group.id}${i}`, kind: 'equal', a: chords[0], b: id })),
                ...(k.centre ? [{ id: `kold${group.id}c`, kind: 'pointOnCurve', point: k.centre, curve: chords[0] } as SketchConstraint] : []),
            ],
        };
        const { relation: _, ...rest } = group;
        segments.push({ ...rest, chords });
    }
    return { ...out, segments };
}

describe('segment groups of the old form, on opening', () => {
    it('puts one Equidistant relation in place of the chords, everything where it was', () => {
        const line = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [12, 0] });
        const circle = addCircle(EMPTY_GEOMETRY, { at: [3, 1] }, 10);
        for (const [g0, id, n, mode] of [
            [line.g, line.id, 5, 'points'], [circle.g, circle.id, 7, 'points'], [circle.g, circle.id, 2, 'points'], [circle.g, circle.id, 4, 'segments'],
        ] as const) {
            const now = solveGeometry(made(segmentEntity(g0, id, n, mode)).g).geometry;
            const old = oldForm(now);
            expect(hasOldSegments(old)).toBe(true);
            expect(sound(old).ok).toBe(true);
            const up = rebuildOldSegments(old);
            expect(up.rebuilt).toBe(1);
            expect(hasOldSegments(up.g)).toBe(false);
            expect(up.g.curves.filter((c) => c.construction)).toHaveLength(0);
            const s = sound(up.g);
            for (const p of s.geometry.points) {
                const q = old.points.find((x) => x.id === p.id)!;
                expect(Math.hypot(p.u - q.u, p.v - q.v)).toBeLessThan(1e-6);
            }
            // The group still works: deleting a point re-spaces the rest.
            const group = up.g.segments![0];
            if (mode === 'points' && n > 2) {
                const gone = group.points[0];
                const less = syncSegments({
                    ...up.g, points: up.g.points.filter((p) => p.id !== gone),
                    constraints: up.g.constraints.filter((k) => !JSON.stringify(k).includes(`"${gone}"`)),
                });
                expect(less.segments![0].points).toHaveLength(n - 1);
                sound(less);
            }
        }
    });

    it('leaves a group alone when a relation uses one of its chords', () => {
        const l = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [12, 0] });
        const old = oldForm(made(segmentEntity(l.g, l.id, 3, 'points')).g);
        const chord = old.segments![0].chords[1];
        const used = { ...old, constraints: [...old.constraints, { id: 'kmine', kind: 'length', line: chord, value: 3 } as SketchConstraint] };
        const up = rebuildOldSegments(used);
        expect(up.rebuilt).toBe(0);
        expect(up.g).toBe(used);
        expect(segmentUpgradeNotice(up)).toBe('1 segment group in the old form was left with its chords (relations or dimensions refer to their chords).');
        expect(segmentUpgradeNotice(rebuildOldSegments(old))).toBe('1 segment group now uses the Equidistant relation: 4 construction chords are gone.');
    });
});
