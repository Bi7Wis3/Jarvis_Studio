// Offset Entities with the Offset relation: one relation per offset piece and no helper rib per piece
// (SOLIDWORKS_REFERENCE.md Part B: Offset Entities, "offsets stay linked to the original"), and offsets of the old
// form (a rib per piece) turned into it when the sketch is opened.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchConstraint, SketchCurve, SketchGeometry } from '@jarvis/core';
import { loadSolver, pointOf, solveGeometry } from './solver';
import { offsetEntities } from './sketchEdit';
import { unmetConstraints } from './sketchCheck';
import { heldByRib } from './sketchOffsetRelation';
import { hasOldOffsets, offsetUpgradeNotice, rebuildOldOffsets } from './sketchOffsetUpgrade';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

type Pt = [number, number];

/** An open zigzag of n lines. */
function zigzag(n: number): { g: SketchGeometry; ids: string[] } {
    const points = Array.from({ length: n + 1 }, (_, i) => ({ id: `z${i}`, u: i * 2, v: i % 2 ? 1 : 0 }));
    const curves = Array.from({ length: n }, (_, i): SketchCurve => ({ id: `zl${i}`, kind: 'line', a: `z${i}`, b: `z${i + 1}` }));
    return { g: { points, curves, constraints: [] }, ids: curves.map((c) => c.id) };
}

/** A closed regular polygon of n lines. */
function ring(n: number, r = 50): { g: SketchGeometry; ids: string[] } {
    const points = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, u: r * Math.cos((2 * Math.PI * i) / n), v: r * Math.sin((2 * Math.PI * i) / n) }));
    const curves = Array.from({ length: n }, (_, i): SketchCurve => ({ id: `rl${i}`, kind: 'line', a: `r${i}`, b: `r${(i + 1) % n}` }));
    return { g: { points, curves, constraints: [] }, ids: curves.map((c) => c.id) };
}

/** A U: a line down, a half circle along the bottom (touching both lines), a line up; or a slot-like closed loop. */
function u(closed = false): SketchGeometry {
    return {
        points: [{ id: 'a', u: 0, v: 20 }, { id: 'b', u: 0, v: 0 }, { id: 'c', u: 20, v: 0 }, { id: 'd', u: 20, v: 20 }, { id: 'm', u: 10, v: 0 },
            ...(closed ? [{ id: 'n', u: 10, v: 20 }] : [])],
        curves: [
            { id: 'l1', kind: 'line', a: 'a', b: 'b' }, { id: 'arc', kind: 'arc', center: 'm', start: 'b', end: 'c' }, { id: 'l2', kind: 'line', a: 'c', b: 'd' },
            ...(closed ? [{ id: 'top', kind: 'arc', center: 'n', start: 'd', end: 'a' } as SketchCurve] : []),
        ],
        constraints: [],
    };
}

const made = (r: ReturnType<typeof offsetEntities>): SketchGeometry => {
    if ('error' in r) {
        throw new Error(r.error);
    }
    return r.g;
};
const at = (g: SketchGeometry, id: string): Pt => {
    const p = pointOf(g, id)!;
    return [p.u, p.v];
};
const offsets = (g: SketchGeometry) => g.constraints.filter((k): k is Extract<SketchConstraint, { kind: 'offset' }> => k.kind === 'offset');
const sound = (g: SketchGeometry) => {
    const r = solveGeometry(g);
    expect(r.ok).toBe(true);
    expect(r.redundant).toEqual([]);
    expect(unmetConstraints(r.geometry)).toEqual([]);
    return r;
};
/** Distance from p to the infinite line through a and b. */
const toLine = (p: Pt, a: Pt, b: Pt) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Every offset line's ends at distance d from its original's line. */
function allAt(g: SketchGeometry, d: number): void {
    for (const k of offsets(g)) {
        const [a, b] = [g.curves.find((c) => c.id === k.a)!, g.curves.find((c) => c.id === k.b)!];
        if (a.kind === 'line' && b.kind === 'line') {
            expect(toLine(at(g, b.a), at(g, a.a), at(g, a.b))).toBeCloseTo(d, 6);
            expect(toLine(at(g, b.b), at(g, a.a), at(g, a.b))).toBeCloseTo(d, 6);
        }
    }
}

describe('offset relation', () => {
    it('offsets a 60-line chain with one Offset relation per line and two ribs, not one rib per line', () => {
        const z = zigzag(60);
        const g = made(offsetEntities(z.g, [z.ids[0]], { distance: 0.3 }));
        expect(g.curves.filter((c) => c.construction)).toHaveLength(2);
        expect(offsets(g)).toHaveLength(60);
        expect(g.points.length - z.g.points.length).toBe(61);
        expect(g.constraints.filter((k) => k.kind === 'equal')).toHaveLength(0);
        const r = sound(g);
        // The offset adds nothing free: its distance is held by the dimension.
        expect(r.dof).toBe(solveGeometry(z.g).dof);
        allAt(r.geometry, 0.3);
        // A new distance moves every piece.
        const dim = g.constraints.find((k) => k.kind === 'length')!;
        const r2 = sound({ ...r.geometry, constraints: r.geometry.constraints.map((k) => (k.id === dim.id ? { ...k, value: 0.45 } : k)) });
        allAt(r2.geometry, 0.45);
    });

    it('offsets a closed ring both ways with the one rib', () => {
        const ringG = ring(60);
        const g = made(offsetEntities(ringG.g, [ringG.ids[0]], { distance: 1, both: true }));
        expect(g.curves.filter((c) => c.construction)).toHaveLength(1);
        expect(offsets(g)).toHaveLength(120);
        // Only the first piece is held by the rib itself.
        expect(offsets(g).filter((k) => heldByRib(g, k))).toHaveLength(1);
        const r = sound(g);
        expect(r.dof).toBe(solveGeometry(ringG.g).dof);
        allAt(r.geometry, 1);
    });

    it('holds at joints where the offset touches its neighbour (a line along an arc)', () => {
        const g0 = u();
        const before = solveGeometry(g0).dof;
        for (const [pick, d] of [['l1', 3], ['arc', 3], ['l2', 3], ['l1', -2]] as const) {
            const g = made(offsetEntities(g0, [pick], { distance: d }));
            expect(sound(g).dof).toBe(before);
        }
    });

    it('follows the original when it moves', () => {
        const z = zigzag(6);
        const g = sound(made(offsetEntities(z.g, [z.ids[0]], { distance: 0.5 }))).geometry;
        const moved = { ...g, points: g.points.map((p) => (p.id === 'z3' ? { ...p, u: p.u + 0.4, v: p.v - 0.7, fixed: true } : p)) };
        const r = sound(moved);
        allAt(r.geometry, 0.5);
    });
});

/** The sketch as the old offset tool made it: a rib from a point held on the original to each piece, equal to the first. */
function oldForm(g: SketchGeometry): SketchGeometry {
    let out = g;
    const first = g.constraints.find((k) => k.kind === 'length')!;
    const firstRib = (first as { line: string }).line;
    let n = 0;
    const fresh = (p: string) => {
        n += 1;
        return `${p}old${n}`;
    };
    for (const k of offsets(g)) {
        const [a, b] = [out.curves.find((c) => c.id === k.a)!, out.curves.find((c) => c.id === k.b)!];
        out = { ...out, constraints: out.constraints.filter((x) => x.id !== k.id) };
        const add = (...list: SketchConstraint[]) => {
            out = { ...out, constraints: [...out.constraints, ...list] };
        };
        if (a.kind === 'line' && b.kind === 'line') {
            add({ id: fresh('k'), kind: 'parallel', a: b.id, b: a.id });
        }
        if (heldByRib(g, k)) {
            continue;
        }
        const end = b.kind === 'line' ? b.a : (b as { start: string }).start;
        const p = at(out, end);
        let foot: Pt;
        if (a.kind === 'line') {
            const [s, e] = [at(out, a.a), at(out, a.b)];
            const t = ((p[0] - s[0]) * (e[0] - s[0]) + (p[1] - s[1]) * (e[1] - s[1])) / ((e[0] - s[0]) ** 2 + (e[1] - s[1]) ** 2);
            foot = [s[0] + (e[0] - s[0]) * t, s[1] + (e[1] - s[1]) * t];
        } else {
            const arc = a as Extract<SketchCurve, { kind: 'arc' }>;
            const [m, s] = [at(out, arc.center), at(out, arc.start)];
            const r = Math.hypot(s[0] - m[0], s[1] - m[1]);
            const l = Math.hypot(p[0] - m[0], p[1] - m[1]);
            foot = [m[0] + ((p[0] - m[0]) / l) * r, m[1] + ((p[1] - m[1]) / l) * r];
        }
        const [fp, rib] = [fresh('p'), fresh('c')];
        out = { ...out, points: [...out.points, { id: fp, u: foot[0], v: foot[1] }], curves: [...out.curves, { id: rib, kind: 'line', a: fp, b: end, construction: true }] };
        add(
            { id: fresh('k'), kind: 'pointOnCurve', point: fp, curve: a.id },
            a.kind === 'line' ? { id: fresh('k'), kind: 'perpendicular', a: rib, b: a.id } : { id: fresh('k'), kind: 'pointOnCurve', point: (a as { center: string }).center, curve: rib },
            { id: fresh('k'), kind: 'equal', a: rib, b: firstRib },
        );
    }
    return out;
}

describe('offsets of the old form, on opening', () => {
    it('turns each rib into an Offset relation, with everything where it was', () => {
        const z = zigzag(20);
        const g = solveGeometry(made(offsetEntities(z.g, [z.ids[0]], { distance: 0.3, both: true }))).geometry;
        const old = oldForm(g);
        expect(old.curves.filter((c) => c.construction).length).toBeGreaterThan(30);
        expect(hasOldOffsets(old)).toBe(true);
        const up = rebuildOldOffsets(old);
        expect(up.rebuilt).toBe(1);
        expect(up.left).toEqual([]);
        expect(up.g.curves.filter((c) => c.construction)).toHaveLength(4);
        expect(offsets(up.g)).toHaveLength(38);
        expect(hasOldOffsets(up.g)).toBe(false);
        const r = sound(up.g);
        for (const p of r.geometry.points) {
            const q = old.points.find((x) => x.id === p.id)!;
            expect(Math.hypot(p.u - q.u, p.v - q.v)).toBeLessThan(1e-6);
        }
        expect(offsetUpgradeNotice(up)).toBe('1 offset now uses Offset relations: 38 helper ribs are gone.');
    });

    it('turns the ribs of an offset along arcs, joints touching', () => {
        const g = solveGeometry(made(offsetEntities(u(), ['l1'], { distance: 3 }))).geometry;
        const up = rebuildOldOffsets(oldForm(g));
        expect(up.rebuilt).toBe(1);
        expect(up.g.curves.filter((c) => c.construction)).toHaveLength(2);
        sound(up.g);
    });

    it('leaves an offset alone when a dimension or a feature uses one of its ribs', () => {
        const z = zigzag(5);
        const old = oldForm(solveGeometry(made(offsetEntities(z.g, [z.ids[0]], { distance: 0.3 }))).geometry);
        const rib = old.curves.find((c) => c.construction && c.id.includes('old'))!;
        const dimmed: SketchGeometry = { ...old, constraints: [...old.constraints, { id: 'kmine', kind: 'horizontal', line: rib.id }] };
        const up = rebuildOldOffsets(dimmed);
        expect(up.rebuilt).toBe(0);
        expect(up.left).toEqual([{ root: expect.any(String), reason: 'referred' }]);
        expect(up.g).toBe(dimmed);
        expect(rebuildOldOffsets(old, new Set([rib.id])).rebuilt).toBe(0);
        expect(offsetUpgradeNotice(up)).toBe('1 offset in the old form was left with its ribs (relations or dimensions refer to their ribs).');
    });
});
