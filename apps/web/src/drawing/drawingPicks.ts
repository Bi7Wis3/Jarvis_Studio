// Picking on a drawing sheet: which view is under the pointer, what model edge, vertex or circle a click snaps to,
// the side a projected view goes, a smart dimension's kind and orientation from what was picked.

import type { DimRef, DrawingSheet, DrawingView, P2 } from '@jarvis/core/drawing';
import type { ViewGeometry, ViewPlacement } from '@jarvis/core/drawingCompose';

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function toView(at: ViewPlacement, p: P2): P2 {
    return [(p[0] - at.origin[0]) / at.scale, (p[1] - at.origin[1]) / at.scale];
}

export function toSheet(at: ViewPlacement, p: P2): P2 {
    return [at.origin[0] + p[0] * at.scale, at.origin[1] + p[1] * at.scale];
}

/** The view under a sheet point: the smallest whose outline holds it (detail views by their circle). */
export function viewAt(sheet: DrawingSheet, placed: ViewPlacement[], p: P2): DrawingView | null {
    let best: { view: DrawingView; area: number } | null = null;
    for (const at of placed) {
        const view = sheet.views.find((v) => v.id === at.id);
        if (!view || !at.box) continue;
        const [lo, hi] = at.box;
        let inside = p[0] >= lo[0] && p[0] <= hi[0] && p[1] >= lo[1] && p[1] <= hi[1];
        if (inside && view.kind === 'detail') {
            const c: P2 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
            inside = dist(c, p) <= (hi[0] - lo[0]) / 2;
        }
        const area = (hi[0] - lo[0]) * (hi[1] - lo[1]);
        if (inside && (!best || area < best.area)) {
            best = { view, area };
        }
    }
    return best?.view ?? null;
}

function segmentDistance(p: P2, a: P2, b: P2): number {
    const d = sub(b, a);
    const l2 = dot(d, d);
    const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
    return dist(p, [a[0] + d[0] * t, a[1] + d[1] * t]);
}

/** What a click at view point `p` takes: a vertex or circle centre, else a straight edge or a circle, within `tol`. */
export function snapAt(g: ViewGeometry | null, p: P2, tol: number, want: { points?: boolean; lines?: boolean; circles?: boolean } = {}): DimRef | null {
    if (!g) {
        return null;
    }
    const { points = true, lines = true, circles = true } = want;
    if (points) {
        let best: DimRef | null = null;
        let bestD = tol;
        for (const q of g.points) {
            const d = dist(q.p, p);
            if (d <= bestD) {
                bestD = d;
                best = { kind: 'point', p: q.p, m: q.m };
            }
        }
        for (const c of g.circles) {
            const d = dist(c.c, p);
            if (d <= bestD) {
                bestD = d;
                best = { kind: 'point', p: c.c, m: c.m };
            }
        }
        if (best) {
            return best;
        }
    }
    let best: DimRef | null = null;
    let bestD = tol;
    if (circles) {
        for (const c of g.circles) {
            const d = Math.abs(dist(c.c, p) - c.r);
            if (d <= bestD) {
                bestD = d;
                best = { kind: 'circle', c: c.c, r: c.r };
            }
        }
    }
    if (lines) {
        for (const e of g.edges) {
            if (e.s.t !== 'line') continue;
            const d = segmentDistance(p, e.s.a, e.s.b);
            if (d < bestD) {
                bestD = d;
                const a = e.s.a;
                const b = e.s.b;
                const ma = g.points.find((q) => dist(q.p, a) < 1e-6)?.m;
                const mb = g.points.find((q) => dist(q.p, b) < 1e-6)?.m;
                best = { kind: 'line', a, b, ...(ma ? { ma } : {}), ...(mb ? { mb } : {}) };
            }
        }
    }
    return best;
}

/** The side of a parent view a projected view goes, from where the pointer is (diagonals in the corners). */
export function projectedSide(parentBox: [P2, P2], p: P2): [number, number] {
    const [lo, hi] = parentBox;
    const c: P2 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
    const hw = Math.max(1, (hi[0] - lo[0]) / 2);
    const hh = Math.max(1, (hi[1] - lo[1]) / 2);
    const dx = (p[0] - c[0]) / hw;
    const dy = (p[1] - c[1]) / hh;
    const outX = Math.abs(dx) > 1;
    const outY = Math.abs(dy) > 1;
    if (outX && outY) {
        return [Math.sign(dx), Math.sign(dy)];
    }
    if (!outX && !outY) {
        return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx) || 1, 0] : [0, Math.sign(dy) || 1];
    }
    return outX ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
}

/** The kind of dimension the picked references make (Smart Dimension). */
export function dimensionKind(refs: DimRef[]): 'linear' | 'diameter' | 'radius' | 'angle' | null {
    if (refs.length === 1) {
        if (refs[0].kind === 'circle') return 'diameter';
        if (refs[0].kind === 'line') return 'linear';
        return null;
    }
    if (refs.length === 2) {
        const [a, b] = refs;
        if (a.kind === 'line' && b.kind === 'line') {
            const ua = sub(a.b, a.a);
            const ub = sub(b.b, b.a);
            const cross = (ua[0] * ub[1] - ua[1] * ub[0]) / ((Math.hypot(...ua) * Math.hypot(...ub)) || 1);
            return Math.abs(cross) < 1e-6 ? 'linear' : 'angle';
        }
        if (a.kind === 'circle' && b.kind === 'circle') return 'linear';
        return 'linear';
    }
    return null;
}

/** How many references a dimension of `refs` still needs before it can be placed. */
export function dimensionReady(refs: DimRef[]): boolean {
    if (refs.length === 1) {
        return refs[0].kind !== 'point';
    }
    return refs.length === 2;
}

/**
 * Orientation of a linear dimension between a and b with its text at q (sheet coordinates): above or below the
 * points horizontal, beside them vertical, and parallel to them elsewhere.
 */
export function linearOrient(a: P2, b: P2, q: P2): 'horizontal' | 'vertical' | 'aligned' {
    const lo: P2 = [Math.min(a[0], b[0]), Math.min(a[1], b[1])];
    const hi: P2 = [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    const dx = hi[0] - lo[0];
    const dy = hi[1] - lo[1];
    if (dy < 1e-6) return 'horizontal';
    if (dx < 1e-6) return 'vertical';
    const inX = q[0] >= lo[0] && q[0] <= hi[0];
    const inY = q[1] >= lo[1] && q[1] <= hi[1];
    if (inX && !inY) return 'horizontal';
    if (inY && !inX) return 'vertical';
    return 'aligned';
}

/** The two points a set of linear references spans (for orientation while placing). */
export function spanOf(refs: DimRef[]): [P2, P2] | null {
    const pointOf = (r: DimRef): P2 => (r.kind === 'point' ? r.p : r.kind === 'circle' ? r.c : [(r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2]);
    if (refs.length === 1 && refs[0].kind === 'line') {
        return [refs[0].a, refs[0].b];
    }
    if (refs.length === 2) {
        return [pointOf(refs[0]), pointOf(refs[1])];
    }
    return null;
}
