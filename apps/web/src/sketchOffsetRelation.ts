// The Offset relation (SolidWorks: an offset stays linked to its original): an offset line, arc or circle held at the
// distance of the offset's one construction rib, which carries its dimension. One relation per offset curve and no
// helper geometry per curve in the sketch.

import type { SketchPrimitive } from '@salusoft89/planegcs';
import type { SketchConstraint, SketchCurve, SketchGeometry } from '@jarvis/core';
import { curvePointIds } from './sketchCurves';

type Pt = [number, number];
type Base = { id: string; temporary?: boolean };
export type OffsetRelation = Extract<SketchConstraint, { kind: 'offset' }>;

const pid = (id: string) => `p:${id}`;
const cid = (id: string) => `c:${id}`;

const curve = (g: SketchGeometry, id: string): SketchCurve | undefined => g.curves.find((c) => c.id === id);
const at = (g: SketchGeometry, id: string): Pt | null => {
    if (id === 'origin') {
        return [0, 0];
    }
    const p = g.points.find((q) => q.id === id);
    return p ? [p.u, p.v] : null;
};
const dist = (p: Pt, q: Pt) => Math.hypot(q[0] - p[0], q[1] - p[1]);
const round = (c: SketchCurve | undefined): c is Extract<SketchCurve, { kind: 'arc' | 'circle' }> => c?.kind === 'arc' || c?.kind === 'circle';

function radiusOf(g: SketchGeometry, c: Extract<SketchCurve, { kind: 'arc' | 'circle' }>): number | null {
    if (c.kind === 'circle') {
        return c.radius;
    }
    const [m, s] = [at(g, c.center), at(g, c.start)];
    return m && s ? dist(m, s) : null;
}

/**
 * Whether the rib itself holds this offset curve at its distance: it runs across the original (from one of its
 * points, or a point held on it) to a point of the offset curve. The relation then only keeps the direction.
 */
export function heldByRib(g: SketchGeometry, c: OffsetRelation): boolean {
    const [a, b, rib] = [curve(g, c.a), curve(g, c.b), curve(g, c.rib)];
    if (!a || !b || rib?.kind !== 'line' || !curvePointIds(b).includes(rib.b)) {
        return false;
    }
    return curvePointIds(a).includes(rib.a)
        || g.constraints.some((k) => k.kind === 'pointOnCurve' && !k.suppressed && k.point === rib.a && k.curve === a.id);
}

/**
 * PlaneGCS primitives of one Offset relation. A line stays parallel to its original; an arc or circle keeps its
 * centre. Unless the rib holds it already, a rib of the solver's own (a hidden point on the original and a hidden line
 * from it to the offset's first point, square across, equal to the rib) keeps the distance: the same system the
 * drawn ribs gave, which holds at joints where the offset touches its neighbour (a distance taken straight to a
 * number locks up there), with nothing drawn.
 */
export function offsetPrimitives(g: SketchGeometry, c: OffsetRelation, base: Base): SketchPrimitive[] {
    const [a, b, rib] = [curve(g, c.a), curve(g, c.b), curve(g, c.rib)];
    if (!a || !b || rib?.kind !== 'line') {
        return [];
    }
    const lines = a.kind === 'line' && b.kind === 'line';
    if (!lines && !(round(a) && round(b))) {
        return [];
    }
    const out: SketchPrimitive[] = [];
    if (a.kind === 'line' && b.kind === 'line') {
        out.push({ ...base, type: 'parallel', l1_id: cid(a.id), l2_id: cid(b.id) });
    } else if (round(a) && round(b) && a.center !== b.center) {
        out.push({ ...base, id: `${base.id}:c`, type: 'p2p_coincident', p1_id: pid(a.center), p2_id: pid(b.center) });
    }
    const end = b.kind === 'line' ? b.a : b.kind === 'arc' ? b.start : null;
    const j = end ? at(g, end) : null;
    if (heldByRib(g, c) || !end || !j) {
        return out;
    }
    // The hidden rib starts at the foot of the offset's first point on the original.
    let foot: Pt | null = null;
    if (a.kind === 'line') {
        const [p, q] = [at(g, a.a), at(g, a.b)];
        if (p && q) {
            const l2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 || 1;
            const t = ((j[0] - p[0]) * (q[0] - p[0]) + (j[1] - p[1]) * (q[1] - p[1])) / l2;
            foot = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        }
    } else if (round(a)) {
        const [m, r] = [at(g, a.center), radiusOf(g, a)];
        if (m && r !== null) {
            const d = dist(m, j) || 1;
            foot = [m[0] + ((j[0] - m[0]) / d) * r, m[1] + ((j[1] - m[1]) / d) * r];
        }
    }
    if (!foot) {
        return out;
    }
    const [footId, lineId] = [`${base.id}:foot`, `${base.id}:rib`];
    out.push(
        { id: footId, type: 'point', x: foot[0], y: foot[1], fixed: false },
        { id: lineId, type: 'line', p1_id: footId, p2_id: pid(end) },
        a.kind === 'line' ? { ...base, id: `${base.id}:on`, type: 'point_on_line_pl', p_id: footId, l_id: cid(a.id) }
            : a.kind === 'arc' ? { ...base, id: `${base.id}:on`, type: 'point_on_arc', p_id: footId, a_id: cid(a.id) }
                : { ...base, id: `${base.id}:on`, type: 'point_on_circle', p_id: footId, c_id: cid(a.id) },
        a.kind === 'line' ? { ...base, id: `${base.id}:sq`, type: 'perpendicular_ll', l1_id: lineId, l2_id: cid(a.id) }
            : { ...base, id: `${base.id}:sq`, type: 'point_on_line_pl', p_id: pid((a as { center: string }).center), l_id: lineId },
        { ...base, id: `${base.id}:d`, type: 'equal_length', l1_id: lineId, l2_id: cid(c.rib) },
    );
    return out;
}

/** How far the relation is from holding (mm), for the check after a solve; null when it cannot be measured. */
export function offsetResidual(g: SketchGeometry, c: OffsetRelation): number | null {
    const [a, b, rib] = [curve(g, c.a), curve(g, c.b), curve(g, c.rib)];
    const [p, q] = rib?.kind === 'line' ? [at(g, rib.a), at(g, rib.b)] : [null, null];
    if (!a || !b || !p || !q) {
        return null;
    }
    const d = dist(p, q);
    if (a.kind === 'line' && b.kind === 'line') {
        const [a0, a1, b0, b1] = [at(g, a.a), at(g, a.b), at(g, b.a), at(g, b.b)];
        if (!a0 || !a1 || !b0 || !b1) {
            return null;
        }
        const la = dist(a0, a1) || 1;
        const lb = dist(b0, b1) || 1;
        const u: Pt = [(a1[0] - a0[0]) / la, (a1[1] - a0[1]) / la];
        const off = (x: Pt) => Math.abs((x[0] - a0[0]) * u[1] - (x[1] - a0[1]) * u[0]);
        // Out of parallel: how far the far end strays sideways, per unit of length.
        const skew = Math.abs(((b1[0] - b0[0]) * u[1] - (b1[1] - b0[1]) * u[0]) / lb);
        return Math.abs(off(b0) - d) + skew;
    }
    if (!round(a) || !round(b)) {
        return null;
    }
    const [ra, rb, ma, mb] = [radiusOf(g, a), radiusOf(g, b), at(g, a.center), at(g, b.center)];
    return ra === null || rb === null || !ma || !mb ? null : Math.abs(Math.abs(rb - ra) - d) + dist(ma, mb);
}
