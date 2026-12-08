// The Equidistant relation of the Segment tool (SolidWorks: equidistant points): points in order, each as far from
// the next as the next is from the one after. One relation for the whole group, without the construction chords that
// used to carry the spacing.

import type { SketchPrimitive } from '@salusoft89/planegcs';
import type { SketchConstraint, SketchGeometry } from '@jarvis/core';

type Base = { id: string; temporary?: boolean };
export type EquidistantRelation = Extract<SketchConstraint, { kind: 'equidistant' }>;

const pid = (id: string) => `p:${id}`;

/**
 * PlaneGCS primitives: each inner point on the perpendicular bisector of its neighbours (equal chords; on a line,
 * with the points held on it, the middle). Round a closed entity the last point's neighbour is the first, and one
 * bisector is left out (the rest imply it); two points round a circle are opposite: the centre on their chord.
 */
export function equidistantPrimitives(c: EquidistantRelation, base: Base): SketchPrimitive[] {
    const p = c.points;
    if (c.closed && p.length === 2) {
        return c.centre ? [{ ...base, type: 'point_on_line_ppp', p_id: pid(c.centre), lp1_id: pid(p[0]), lp2_id: pid(p[1]) }] : [];
    }
    const out: SketchPrimitive[] = [];
    const last = c.closed ? p.length - 1 : p.length - 2;
    for (let k = 1; k <= last; k++) {
        out.push({
            ...base, ...(k > 1 ? { id: `${base.id}:${k}` } : {}),
            type: 'point_on_perp_bisector_ppp', p_id: pid(p[k]), lp1_id: pid(p[k - 1]), lp2_id: pid(p[(k + 1) % p.length]),
        });
    }
    return out;
}

/** How far the spacing is from equal (mm): the longest chord less the shortest; null when a point is gone. */
export function equidistantResidual(g: SketchGeometry, c: EquidistantRelation): number | null {
    const at = c.points.map((id) => g.points.find((q) => q.id === id));
    if (at.some((q) => !q)) {
        return null;
    }
    const n = c.closed && at.length > 2 ? at.length : at.length - 1;
    if (n < 2) {
        if (c.closed && at.length === 2 && c.centre) {
            const m = g.points.find((q) => q.id === c.centre);
            const [a, b] = [at[0]!, at[1]!];
            return m ? Math.abs((b.u - a.u) * (m.v - a.v) - (b.v - a.v) * (m.u - a.u)) / (Math.hypot(b.u - a.u, b.v - a.v) || 1) : null;
        }
        return 0;
    }
    const chords = Array.from({ length: n }, (_, k) => {
        const [a, b] = [at[k]!, at[(k + 1) % at.length]!];
        return Math.hypot(b.u - a.u, b.v - a.v);
    });
    return Math.max(...chords) - Math.min(...chords);
}
