// The On Edge relation (SolidWorks: what Convert Entities puts on an entity): a curve taken over from another sketch
// or from the model is held whole on the curve it came from. Trimmed or split, each piece stays on it and only the
// cut end can slide along it. When the source sketch changes, the curve follows (followSources). The solver holds
// points of lines, circles and ellipses itself; on a spline a cut end is held to the spline's tangent, solved again
// until it stays (settleOnEdge).

import type { SketchConstraint, SketchCurve, SketchGeometry, SourceCurve } from '@jarvis/core';
import { closestParam, domainOf, pointAt, type CurveGeom } from '@jarvis/core/curveIntersect';
import { bezierRange } from '@jarvis/core/curveSplit';
import { conicWeight, ellipseAxes, ellipseParam } from '@jarvis/core/curves';
import { curveEndIds, curvePointIds } from './sketchCurves';

type Pt = [number, number];
export type OnEdge = Extract<SketchConstraint, { kind: 'onEdge' }>;

/** Positions and shapes this near (mm) are the same. */
const SAME = 1e-6;
const TAU = 2 * Math.PI;

const dist = (p: Pt, q: Pt) => Math.hypot(q[0] - p[0], q[1] - p[1]);
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

export const isOnEdge = (c: SketchConstraint): c is OnEdge => c.kind === 'onEdge';

/** The source curve in the form the curve maths takes. */
export function sourceGeom(s: SourceCurve): CurveGeom | null {
    switch (s.kind) {
        case 'line':
            return { kind: 'line', a: s.a, b: s.b };
        case 'circle':
            return { kind: 'circle', c: s.center, r: s.radius };
        case 'arc': {
            const at = (p: Pt) => Math.atan2(p[1] - s.center[1], p[0] - s.center[0]);
            return { kind: 'circle', c: s.center, r: dist(s.center, s.start), from: at(s.start), sweep: norm(at(s.end) - at(s.start)) || TAU };
        }
        case 'ellipse':
            return { kind: 'ellipse', e: ellipseAxes(s.center, s.major, s.minor) };
        case 'ellipseArc': {
            const e = ellipseAxes(s.center, s.major, s.minor);
            const from = ellipseParam(e, s.start);
            return { kind: 'ellipse', e, from, sweep: norm(ellipseParam(e, s.end) - from) || TAU };
        }
        case 'bezier':
            return { kind: 'bezier', pieces: [{ poles: s.poles, t0: 0, t1: 1 }] };
        case 'conic':
            return { kind: 'conic', p0: s.start, p1: s.apex, p2: s.end, w: conicWeight(s.rho) };
        default:
            return null;
    }
}

const endsOfSource = (s: SourceCurve): [Pt, Pt] | null => {
    switch (s.kind) {
        case 'line': return [s.a, s.b];
        case 'arc':
        case 'ellipseArc':
        case 'conic': return [s.start, s.end];
        case 'bezier':
        case 'bspline': return [s.poles[0], s.poles[s.poles.length - 1]];
        default: return null;
    }
};

/** Whether a cut end can slide along this source; on the others a piece is held as it was cut. */
const slides = (s: SourceCurve) => s.kind !== 'conic' && s.kind !== 'bspline';

/** The infinite line, or the whole circle or ellipse, that a point may slide on. */
const carrier = (g: CurveGeom): CurveGeom => (g.kind === 'line' ? { ...g, infinite: true }
    : g.kind === 'circle' ? { kind: 'circle', c: g.c, r: g.r } : g.kind === 'ellipse' ? { kind: 'ellipse', e: g.e } : g);

function foot(g: CurveGeom, p: Pt): Pt {
    if (g.kind === 'line') {
        const d: Pt = [g.b[0] - g.a[0], g.b[1] - g.a[1]];
        const t = ((p[0] - g.a[0]) * d[0] + (p[1] - g.a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1);
        return [g.a[0] + d[0] * t, g.a[1] + d[1] * t];
    }
    return pointAt(g, closestParam(g, p));
}

const at = (g: SketchGeometry, id: string): Pt | null => {
    const p = g.points.find((q) => q.id === id);
    return p ? [p.u, p.v] : null;
};

const curveIn = (g: SketchGeometry, id: string) => g.curves.find((c) => c.id === id);

// ---- What the solver is told --------------------------------------------------------------------------------------

export type EdgeHold =
    /** The point stays at p; with `axis` only that coordinate (its curve holds the other). */
    | { by: string; point: string; kind: 'point'; p: Pt; axis?: 'u' | 'v' }
    | { by: string; curve: string; kind: 'radius'; radius: number }
    /** The point slides on the line through a and b. */
    | { by: string; point: string; kind: 'line'; a: Pt; b: Pt };

const across = (d: Pt): 'u' | 'v' => (Math.abs(d[0]) >= Math.abs(d[1]) ? 'u' : 'v');

/** What the On Edge relations of a sketch hold, each point once however many of them share it. */
export function edgeHolds(g: SketchGeometry): EdgeHold[] {
    const relations = g.constraints.filter((c): c is OnEdge => isOnEdge(c) && !c.suppressed);
    if (!relations.length) {
        return [];
    }
    const locked = new Set(g.constraints.flatMap((k) => (k.kind === 'fix' && !k.axis && !k.suppressed ? [k.point] : [])));
    const whole = new Map<string, EdgeHold>();
    const part: EdgeHold[] = [];
    const onCircle = new Set<string>();
    const fix = (by: string, point: string, p: Pt | null) => {
        if (p && !locked.has(point) && !whole.has(point)) {
            whole.set(point, { by, point, kind: 'point', p });
        }
    };
    for (const k of relations) {
        const c = curveIn(g, k.curve);
        if (!c) {
            continue;
        }
        const ends = curveEndIds(c);
        const cut = [!!k.cutStart, !!k.cutEnd].map((x) => x && slides(k.was));
        // Held where the source is, so nothing that moves the curve takes it off its edge.
        const own = k.cutStart || k.cutEnd ? null : pointsOf(k.was, c);
        const round = pointsOf(k.was, c);
        const corners = endsOfSource(k.was);
        const place = (id: string): Pt | null => {
            const p = at(g, id);
            const end = p && ends.includes(id) && !(k.cutStart && id === ends[0]) && !(k.cutEnd && id === ends[1]) ? corners : null;
            return end ? (dist(p!, end[0]) <= dist(p!, end[1]) ? end[0] : end[1]) : own?.get(id) ?? p;
        };
        const radius = k.was.kind === 'circle' ? k.was.radius : k.was.kind === 'arc' ? dist(k.was.center, k.was.start) : 0;
        if (c.kind === 'circle') {
            fix(k.id, c.center, round.get(c.center) ?? null);
            part.push({ by: k.id, curve: c.id, kind: 'radius', radius });
        } else if (c.kind === 'arc') {
            const m = round.get(c.center) ?? at(g, c.center)!;
            fix(k.id, c.center, m);
            // A piece that shares an end with another piece of the circle has its radius from there.
            if (!ends.some((id) => onCircle.has(`${c.center}:${id}`))) {
                part.push({ by: k.id, curve: c.id, kind: 'radius', radius });
            }
            ends.forEach((id) => onCircle.add(`${c.center}:${id}`));
            ends.forEach((id, i) => {
                const p = place(id);
                if (!cut[i] && p) {
                    // Its radius holds it one way already.
                    part.push({ by: k.id, point: id, kind: 'point', p, axis: across([p[1] - m[1], p[0] - m[0]]) });
                }
            });
        } else if (c.kind === 'ellipse' || c.kind === 'ellipseArc') {
            const [m, minor] = [round.get(c.center), round.get(c.minor)];
            fix(k.id, c.center, m ?? null);
            fix(k.id, c.major, round.get(c.major) ?? null);
            if (m && minor) {
                part.push({ by: k.id, point: c.minor, kind: 'point', p: minor, axis: across([minor[0] - m[0], minor[1] - m[1]]) });
            }
            const e = sourceGeom(k.was);
            ends.forEach((id, i) => {
                const p = place(id);
                if (!cut[i] && p && e?.kind === 'ellipse') {
                    const t = closestParam(carrier(e), p);
                    const q = pointAt(carrier(e), t + 1e-4);
                    part.push({ by: k.id, point: id, kind: 'point', p, axis: across([q[0] - p[0], q[1] - p[1]]) });
                }
            });
        } else {
            curvePointIds(c).filter((id) => !ends.includes(id)).forEach((id) => fix(k.id, id, place(id)));
            const geom = sourceGeom(k.was);
            ends.forEach((id, i) => {
                const p = at(g, id);
                if (!cut[i] || !geom || !p) {
                    fix(k.id, id, place(id));
                    return;
                }
                if (geom.kind === 'line') {
                    part.push({ by: k.id, point: id, kind: 'line', a: geom.a, b: geom.b });
                    return;
                }
                const t = closestParam(geom, p);
                const [q0, q1] = [pointAt(geom, Math.max(0, t - 1e-5)), pointAt(geom, Math.min(1, t + 1e-5))];
                const q = pointAt(geom, t);
                const l = dist(q0, q1) || 1;
                part.push({ by: k.id, point: id, kind: 'line', a: q, b: [q[0] + (q1[0] - q0[0]) / l, q[1] + (q1[1] - q0[1]) / l] });
            });
        }
    }
    const seen = new Set<string>();
    return [...whole.values(), ...part.filter((h) => {
        if (h.kind === 'radius') {
            return true;
        }
        // Two pieces of one line or curve that share their cut end hold it once.
        const key = `${h.point}:${h.kind === 'line' ? lineKey(h.a, h.b) : h.axis}`;
        if (whole.has(h.point) || locked.has(h.point) || seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    })];
}

/** The same text for the same infinite line. */
function lineKey(a: Pt, b: Pt): string {
    const l = dist(a, b) || 1;
    let n: Pt = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    if (n[0] < -1e-9 || (Math.abs(n[0]) <= 1e-9 && n[1] < 0)) {
        n = [-n[0], -n[1]];
    }
    const r = (x: number) => (Math.round(x * 1e5) / 1e5 + 0).toFixed(5);
    return `${r(n[0])},${r(n[1])},${r(n[0] * a[0] + n[1] * a[1])}`;
}

/**
 * After a solve: cut ends of spline pieces put back on their source, and the pieces' control points with them.
 * `off`: how far the furthest end was from its source (the solver only knows the tangent there).
 */
export function settleOnEdge(g: SketchGeometry): { g: SketchGeometry; off: number } {
    let off = 0;
    const moved = new Map<string, Pt>();
    for (const k of g.constraints) {
        if (!isOnEdge(k) || k.suppressed || (!k.cutStart && !k.cutEnd) || k.was.kind !== 'bezier') {
            continue;
        }
        const c = curveIn(g, k.curve);
        const geom = sourceGeom(k.was);
        if (c?.kind !== 'styleSpline' || !geom || c.points.length !== k.was.poles.length) {
            continue;
        }
        const ends = curveEndIds(c).map((id) => at(g, id)!);
        const t = ends.map((p) => closestParam(geom, p));
        ends.forEach((p, i) => {
            off = Math.max(off, dist(p, pointAt(geom, t[i])));
        });
        if (Math.abs(t[0] - t[1]) < 1e-9) {
            continue;
        }
        const poles = t[0] < t[1] ? bezierRange(k.was.poles, t[0], t[1]) : [...bezierRange(k.was.poles, t[1], t[0])].reverse();
        c.points.forEach((id, i) => {
            const now = at(g, id)!;
            if (dist(now, poles[i] as Pt) > 1e-10) {
                moved.set(id, poles[i] as Pt);
            }
        });
    }
    return {
        g: moved.size ? { ...g, points: g.points.map((p) => (moved.has(p.id) ? { ...p, u: moved.get(p.id)![0], v: moved.get(p.id)![1] } : p)) } : g,
        off,
    };
}

// ---- Making the relation, and keeping it through edits ------------------------------------------------------------

/** Whether the curve lies on the source, all of it (an end of a line or arc may run on past the source's end). */
function liesOn(g: SketchGeometry, c: SketchCurve, was: SourceCurve): boolean {
    const geom = sourceGeom(was);
    const P = (id: string) => at(g, id);
    const pts = curvePointIds(c).map(P);
    if (pts.some((p) => !p)) {
        return false;
    }
    const on = (p: Pt | null) => !!p && !!geom && dist(p, foot(carrier(geom), p)) < SAME;
    switch (c.kind) {
        case 'line':
            return was.kind === 'line' && on(P(c.a)) && on(P(c.b));
        case 'circle':
            return was.kind === 'circle' && dist(P(c.center)!, was.center) < SAME && Math.abs(c.radius - was.radius) < SAME;
        case 'arc':
            return (was.kind === 'circle' || was.kind === 'arc') && dist(P(c.center)!, was.center) < SAME && on(P(c.start)) && on(P(c.end));
        case 'ellipse':
        case 'ellipseArc':
            return (was.kind === 'ellipse' || was.kind === 'ellipseArc') && dist(P(c.center)!, was.center) < SAME
                && [P(c.major), P(c.minor), ...curveEndIds(c).map(P)].every(on);
        case 'styleSpline': {
            if (was.kind === 'bspline') {
                return pts.length === was.poles.length && pts.every((p, i) => dist(p!, was.poles[i]) < SAME);
            }
            if (was.kind !== 'bezier' || pts.length !== was.poles.length) {
                return false;
            }
            const mine: CurveGeom = { kind: 'bezier', pieces: [{ poles: pts as Pt[], t0: 0, t1: 1 }] };
            return [0, 0.25, 0.5, 0.75, 1].every((t) => on(pointAt(mine, t)));
        }
        case 'conic': {
            const mine = sourceGeom({ kind: 'conic', start: P(c.start)!, apex: P(c.apex)!, end: P(c.end)!, rho: c.rho });
            return was.kind === 'conic' && !!mine && [0.1, 0.5, 0.9].every((t) => on(pointAt(mine, (t * Math.PI) / 2)));
        }
        default:
            return false;
    }
}

/** The relation of a curve to its source, its cut ends marked; null when the curve is not on it. */
export function onEdgeOf(g: SketchGeometry, curve: string, was: SourceCurve, from: OnEdge['from'], id: string): OnEdge | null {
    const c = curveIn(g, curve);
    if (!c || !liesOn(g, c, was)) {
        return null;
    }
    const corners = endsOfSource(was);
    const [cutStart, cutEnd] = curveEndIds(c).map((e) => !corners?.some((q) => dist(at(g, e)!, q) < SAME));
    return { id, kind: 'onEdge', curve, was, ...(from ? { from } : {}), ...(cutStart ? { cutStart } : {}), ...(cutEnd ? { cutEnd } : {}) };
}

const freshId = (g: SketchGeometry): string => {
    const used = new Set([...g.points, ...g.curves, ...g.constraints].map((x) => x.id));
    let n = 1;
    while (used.has(`ke${n}`)) {
        n++;
    }
    return `ke${n}`;
};

const shape = (c: SketchCurve) => `${c.kind}:${curvePointIds(c).join(',')}`;

/**
 * After an edit of the sketch: the pieces of a curve that was on an edge are each on that edge (trim, split, extend,
 * fillet...), and the relations the tool made to keep the pieces in line, which the edge does already, go.
 */
export function keepOnEdge(before: SketchGeometry, after: SketchGeometry): SketchGeometry {
    const relations = before.constraints.filter(isOnEdge);
    if (!relations.length || before.curves === after.curves) {
        return after;
    }
    const old = new Map(before.curves.map((c) => [c.id, shape(c)]));
    const changed = after.curves.filter((c) => old.get(c.id) !== shape(c));
    const cut = relations.filter((k) => {
        const c = curveIn(after, k.curve);
        return !c || old.get(k.curve) !== shape(c);
    });
    if (!changed.length || !cut.length) {
        return after;
    }
    let out = after;
    for (const k of cut) {
        const pieces = new Set<string>();
        const gone = new Set<string>();
        for (const c of changed) {
            const mine = out.constraints.find((x) => isOnEdge(x) && x.curve === c.id);
            if (mine && mine.id !== k.id) {
                continue;
            }
            const held = onEdgeOf(out, c.id, k.was, k.from, mine?.id ?? (out.constraints.some((x) => x.id === k.id) ? freshId(out) : k.id));
            if (held) {
                pieces.add(c.id);
                const next = k.suppressed ? { ...held, suppressed: true } : held;
                out = { ...out, constraints: mine ? out.constraints.map((x) => (x.id === mine.id ? next : x)) : [...out.constraints, next] };
                if (!slides(k.was)) {
                    curveEndIds(c).forEach((id) => gone.add(id));
                }
            } else if (mine) {
                out = { ...out, constraints: out.constraints.filter((x) => x.id !== mine.id) };
            }
        }
        const ends = new Set(out.curves.filter((c) => pieces.has(c.id)).flatMap(curveEndIds));
        out = {
            ...out,
            constraints: out.constraints.filter((x) => !(x.kind === 'pointOnCurve' && ((pieces.has(x.curve) && ends.has(x.point)) || gone.has(x.point)))
                && !(x.kind === 'equal' && pieces.has(x.a) && pieces.has(x.b))),
        };
    }
    return out;
}

// ---- Following the source ------------------------------------------------------------------------------------------

/** A curve of another sketch as it is now (sketchModel.ts otherSketchCurves): id `<step>/<curve>`. */
export interface Source {
    id: string;
    curve: SourceCurve;
}

const coords = (s: SourceCurve): number[] => Object.values(s).flatMap((v) => (typeof v === 'number' ? [v] : Array.isArray(v) ? (v as (number | Pt)[]).flat() : []));

export function sameCurve(a: SourceCurve, b: SourceCurve): boolean {
    const [p, q] = [coords(a), coords(b)];
    return a.kind === b.kind && p.length === q.length && p.every((x, i) => Math.abs(x - q[i]) < SAME);
}

/** Which curve of another sketch `curve` is, if any. */
export function sourceOf(sources: Source[], curve: SourceCurve): OnEdge['from'] {
    const hit = sources.find((s) => sameCurve(s.curve, curve));
    if (!hit) {
        return undefined;
    }
    const pieces = sources.filter((s) => s.id === hit.id);
    const at = hit.id.indexOf('/');
    return { step: hit.id.slice(0, at), curve: hit.id.slice(at + 1), ...(pieces.length > 1 ? { piece: pieces.indexOf(hit) } : {}) };
}

/** Where a point at p on `was` is on `now`, the same way along it. */
function carried(was: CurveGeom, now: CurveGeom, p: Pt): Pt {
    if (was.kind === 'line' && now.kind === 'line') {
        const d: Pt = [was.b[0] - was.a[0], was.b[1] - was.a[1]];
        const t = ((p[0] - was.a[0]) * d[0] + (p[1] - was.a[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1);
        return [now.a[0] + (now.b[0] - now.a[0]) * t, now.a[1] + (now.b[1] - now.a[1]) * t];
    }
    const [a, b] = [domainOf(was), domainOf(now)];
    const t = closestParam(was, p);
    return pointAt(now, b.t0 + ((t - a.t0) / (a.t1 - a.t0 || 1)) * (b.t1 - b.t0));
}

/** The coordinates of a source curve's points in the order a sketch curve made from it has them (curvePointIds). */
function pointsOf(s: SourceCurve, c: SketchCurve): Map<string, Pt> {
    const out = new Map<string, Pt>();
    if ((c.kind === 'circle' || c.kind === 'arc') && (s.kind === 'circle' || s.kind === 'arc')) {
        out.set(c.center, s.center);
    } else if ((c.kind === 'ellipse' || c.kind === 'ellipseArc') && (s.kind === 'ellipse' || s.kind === 'ellipseArc')) {
        const d: Pt = [s.major[0] - s.center[0], s.major[1] - s.center[1]];
        const l = Math.hypot(...d) || 1;
        out.set(c.center, s.center);
        out.set(c.major, s.major);
        out.set(c.minor, [s.center[0] - (d[1] / l) * s.minor, s.center[1] + (d[0] / l) * s.minor]);
    } else if (c.kind === 'styleSpline' && (s.kind === 'bezier' || s.kind === 'bspline')) {
        c.points.forEach((id, i) => out.set(id, s.poles[i]));
    } else if (c.kind === 'conic' && s.kind === 'conic') {
        out.set(c.apex, s.apex);
    }
    return out;
}

/**
 * The curves moved to where their sources are now, to be solved. `lost`: relations whose source is gone or became
 * another kind of curve (they keep the place they had). The same geometry when nothing changed.
 */
export function followSources(g: SketchGeometry, sources: Source[]): { g: SketchGeometry; moved: number; lost: OnEdge[] } {
    const to = new Map<string, Pt>();
    const radius = new Map<string, number>();
    const next = new Map<string, OnEdge>();
    const lost: OnEdge[] = [];
    for (const k of g.constraints) {
        if (!isOnEdge(k) || !k.from) {
            continue;
        }
        const now = sources.filter((s) => s.id === `${k.from!.step}/${k.from!.curve}`)[k.from.piece ?? 0]?.curve;
        const c = curveIn(g, k.curve);
        if (!c) {
            continue;
        }
        const cut = !!k.cutStart || !!k.cutEnd;
        if (!now || now.kind !== k.was.kind || coords(now).length !== coords(k.was).length || (cut && !slides(k.was) && !sameCurve(now, k.was))) {
            lost.push(k);
            continue;
        }
        if (sameCurve(now, k.was)) {
            continue;
        }
        const [a, b] = [sourceGeom(k.was), sourceGeom(now)];
        const corners = [endsOfSource(k.was), endsOfSource(now)];
        pointsOf(now, c).forEach((p, id) => to.set(id, p));
        if (c.kind === 'circle' && now.kind === 'circle') {
            radius.set(c.id, now.radius);
        }
        curveEndIds(c).forEach((id) => {
            const p = at(g, id)!;
            const i = corners[0]?.findIndex((q) => dist(p, q) < 1e-5) ?? -1;
            const q = i >= 0 ? corners[1]![i] : a && b ? carried(a, b, p) : null;
            if (q) {
                to.set(id, q);
            }
        });
        next.set(k.id, { ...k, was: now });
    }
    if (!next.size) {
        return { g, moved: 0, lost };
    }
    const placed: SketchGeometry = {
        ...g,
        points: g.points.map((p) => (to.has(p.id) ? { ...p, u: to.get(p.id)![0], v: to.get(p.id)![1] } : p)),
        curves: g.curves.map((c) => (c.kind === 'circle' && radius.has(c.id) ? { ...c, radius: radius.get(c.id)! } : c)),
        constraints: g.constraints.map((k) => next.get(k.id) ?? k),
    };
    return { g: settleOnEdge(placed).g, moved: next.size, lost };
}

/** Puts curves drawn on, or copied from, another sketch's curves on them again; those that have a relation keep it. */
export function linkToSources(g: SketchGeometry, curves: string[], sources: Source[]): { g: SketchGeometry; linked: string[] } {
    let out = g;
    const linked: string[] = [];
    for (const id of curves) {
        if (out.constraints.some((k) => isOnEdge(k) && k.curve === id)) {
            continue;
        }
        for (const s of sources) {
            const held = onEdgeOf(out, id, s.curve, sourceOf(sources, s.curve), freshId(out));
            if (held) {
                out = { ...out, constraints: [...out.constraints, held] };
                linked.push(id);
                break;
            }
        }
    }
    return { g: out, linked };
}
