// Sketch editing tools as pure functions of the geometry: trim, extend, fillet, chamfer, offset, mirror, linear and
// circular patterns, and the centre-point arc and centre rectangle. Each returns the new geometry (to be solved and
// committed by the sketcher) or an error to show.

import type { SketchConstraint, SketchCurve, SketchGeometry } from '@jarvis/core';
import { AXIS_U, AXIS_V, ORIGIN, curveOf, pointOf } from './solver';
import { addConstraint, addRect, constraintRefs, extentHeld, geometryEntities, newId, placePoint, type NewConstraint, type PointRef } from './sketchGeometry';
import { dist, entityPoints, type NewEntity, type Pt } from './sketchMath';
import { intersections } from './snapping';
import { CURVE_NOUN, curveEndIds, curvePointIds, holdsPoints, isExtra, mapCurvePoints } from './sketchCurves';
import { isModelLock, sketchLockSource } from './sketchModel';
import { withoutRepeatedSymmetry } from './sketchLock';
import { cutsAlong, extendCurve, extendRefusal, geomOfCurve, splitCurve, trimCurve } from './sketchCut';
import { chainHasCurves, curveChain, curveSideDistance, offsetCurveChains } from './sketchCurveOffset';
import { endlessEnds, isEndless, trimEndless } from './sketchInfinite';


/** A curve resolved to coordinates, as the snapping intersection maths takes it. */
type AnyShape = Parameters<typeof intersections>[0];
/** Lines, circles and arcs: the curves the edit tools themselves change. */
type Shape = Exclude<AnyShape, { kind: 'poly' }>;

export type EditResult = { g: SketchGeometry } | { error: string };

const TAU = 2 * Math.PI;
/** Positions closer than this are the same point. */
const SAME = 1e-5;

const P = (g: SketchGeometry, id: string): Pt => {
    const p = pointOf(g, id);
    return p ? [p.u, p.v] : [0, 0];
};
const norm = (a: number) => ((a % TAU) + TAU) % TAU;
const angleOf = (c: Pt, p: Pt) => Math.atan2(p[1] - c[1], p[0] - c[0]);
const polar = (c: Pt, r: number, a: number): Pt => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
const unit = (p: Pt, q: Pt): Pt => {
    const d = dist(p, q) || 1;
    return [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
};

/** The points a curve is built on (same as in sketchGeometry, which does not export it). */
export function curvePoints(c: SketchCurve): string[] {
    return curvePointIds(c);
}

/** The two end points of an open curve; none for a circle or ellipse. */
function endsOf(c: SketchCurve): string[] {
    return curveEndIds(c);
}

/**
 * Says that an edit tool does not handle a curve kind yet (ellipses, splines, parabolas, conics), or null. Trim and
 * Split take every kind; Extend every kind with a natural path past its ends (not splines).
 */
export function notForCurve(tool: string, c: SketchCurve | undefined): string | null {
    if (['Trim', 'Split', 'Offset', 'Fillet', 'Chamfer'].includes(tool) && c?.kind === 'styleSpline' && c.weights?.some((w) => w !== 1)) {
        return `${tool} does not work on rational style splines (with control vertex weights) yet: make it non-rational in its form first.`;
    }
    if (isEndless(c) && tool !== 'Trim') {
        return `${tool} does not work on infinite lines: trim them to a length first.`;
    }
    if (tool === 'Trim' || tool === 'Split') {
        return null;
    }
    if (tool === 'Extend') {
        return extendRefusal(c);
    }
    if (!c || !isExtra(c)) {
        return null;
    }
    return `${tool} does not work on ${CURVE_NOUN[c.kind]}s yet.`;
}

/** Whether a curve was copied in from the model or another sketch (its points carry those locks; sketchModel.ts). */
function takenFromModel(g: SketchGeometry, c: SketchCurve): boolean {
    const ids = curvePoints(c);
    const locked = new Set(g.constraints.flatMap((k) => (k.kind === 'fix' && (isModelLock(k) || sketchLockSource(k)) ? [k.point] : [])));
    return ids.length > 0 && ids.every((id) => locked.has(id));
}

/** Coordinates of a curve (as in snapping, which does not export it). */
/** A curve as other curves meet it: ellipses, splines, parabolas and conics as a fine polyline (then held on by the solver). */
export function crossingShapeOf(g: SketchGeometry, c: SketchCurve): AnyShape {
    if (isExtra(c)) {
        const e = geometryEntities({ ...g, curves: [c] })[0];
        return { id: c.id, kind: 'poly', points: e ? entityPoints(e) : [] };
    }
    return shapeOf(g, c);
}

/** Coordinates of a line, circle or arc (any other curve: the chord between its ends; edit tools refuse those first). */
export function shapeOf(g: SketchGeometry, c: SketchCurve): Shape {
    if (isExtra(c)) {
        const e = geometryEntities({ ...g, curves: [c] })[0];
        const pts = e ? entityPoints(e) : [[0, 0] as Pt];
        return { id: c.id, kind: 'line', a: pts[0], b: pts[pts.length - 1] };
    }
    if (c.kind === 'line') {
        // An infinite line meets others along its whole reach.
        const [a, b] = endlessEnds(P(g, c.a), P(g, c.b), c.endless);
        return { id: c.id, kind: 'line', a, b };
    }
    const centre = P(g, c.center);
    if (c.kind === 'circle') {
        return { id: c.id, kind: 'circle', c: centre, r: c.radius };
    }
    const s = P(g, c.start);
    const e = P(g, c.end);
    const from = angleOf(centre, s);
    return { id: c.id, kind: 'circle', c: centre, r: dist(s, centre), from, sweep: norm(angleOf(centre, e) - from) || TAU };
}

/** The drawable piece of a shape between two parameters (line: 0..1; circle and arc: angle from its start). */
function pieceOf(s: Shape, t0: number, t1: number): NewEntity {
    if (s.kind === 'line') {
        const at = (t: number): Pt => [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t];
        return { kind: 'line', a: at(t0), b: at(t1) };
    }
    const base = s.from ?? 0;
    return { kind: 'arc', a: polar(s.c, s.r, base + t0), b: polar(s.c, s.r, base + t1), m: polar(s.c, s.r, base + (t0 + t1) / 2) };
}

/** Where p lies along the shape: 0..1 along a line, or the angle from the arc's start (from +u on a circle). */
function paramOf(s: Shape, p: Pt): number {
    if (s.kind === 'line') {
        const d: Pt = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
        const l2 = d[0] * d[0] + d[1] * d[1] || 1;
        return ((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / l2;
    }
    return norm(angleOf(s.c, p) - (s.from ?? 0));
}

/** Distance from p to the shape: its segment, circle, or arc (off the arc: its nearer end). */
function distanceTo(s: Shape, p: Pt): number {
    if (s.kind === 'circle') {
        if (s.sweep !== undefined && paramOf(s, p) > s.sweep) {
            const base = s.from ?? 0;
            return Math.min(dist(p, polar(s.c, s.r, base)), dist(p, polar(s.c, s.r, base + s.sweep)));
        }
        return Math.abs(dist(s.c, p) - s.r);
    }
    const t = Math.max(0, Math.min(1, paramOf(s, p)));
    return dist(p, [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t]);
}

function withConstraints(g: SketchGeometry, list: NewConstraint[]): SketchGeometry {
    return list.reduce((out, c) => addConstraint(out, c).g, g);
}

function newPoint(g: SketchGeometry, at: Pt): { g: SketchGeometry; id: string } {
    const id = newId('p', g);
    return { g: { ...g, points: [...g.points, { id, u: at[0], v: at[1] }] }, id };
}

function putCurve(g: SketchGeometry, curve: SketchCurve): SketchGeometry {
    const exists = g.curves.some((c) => c.id === curve.id);
    return { ...g, curves: exists ? g.curves.map((c) => (c.id === curve.id ? curve : c)) : [...g.curves, curve] };
}

/** Removes these points if no curve uses them any more, with the constraints that refer to them. */
function dropUnused(g: SketchGeometry, ids: string[]): SketchGeometry {
    const used = new Set(g.curves.flatMap(curvePoints));
    const gone = new Set(ids.filter((id) => id !== ORIGIN && !used.has(id)));
    if (!gone.size) {
        return g;
    }
    return {
        points: g.points.filter((p) => !gone.has(p.id)),
        curves: g.curves,
        constraints: g.constraints.filter((c) => !constraintRefs(c).some((r) => gone.has(r))),
    };
}

function dropConstraints(g: SketchGeometry, drop: (c: SketchConstraint) => boolean): SketchGeometry {
    return { ...g, constraints: g.constraints.filter((c) => !drop(c)) };
}

/** A point on a curve that is also one of its end points needs no point-on-curve constraint. */
function dropOnOwnEnds(g: SketchGeometry, curveIds: string[]): SketchGeometry {
    const ends = new Map(curveIds.map((id) => {
        const c = curveOf(g, id);
        return [id, new Set(c ? endsOf(c) : [])];
    }));
    return dropConstraints(g, (c) => c.kind === 'pointOnCurve' && !!ends.get(c.curve)?.has(c.point));
}

// ---- Trim ---------------------------------------------------------------------------------------------

interface Cut {
    t: number;
    at: Pt;
    /** The curve that cuts here. */
    by: string;
    /** An existing point at the cut (an end of the cutting curve), shared instead of adding one. */
    point?: string;
}

/**
 * Where other curves cross or touch a line, arc or circle (exactly, whatever their kind), sorted along it; its own
 * ends are left out. t as paramOf: 0..1 along a line, the angle from an arc's start, from +u round a circle.
 */
function cutsOn(g: SketchGeometry, c: SketchCurve): Cut[] {
    const geom = geomOfCurve(g, c);
    const from = geom?.kind === 'circle' && geom.from !== undefined ? geom.from : 0;
    return cutsAlong(g, c).map((k) => ({ ...k, t: k.t - from }));
}

export interface TrimOptions {
    /** Only crossings with these curves cut (trim away inside / outside: the two boundaries). */
    by?: string[];
    /** Keep the removed piece as construction geometry. */
    construction?: boolean;
}

export interface TrimPlan {
    /** The new geometry, before solving. */
    g: SketchGeometry;
    /** The piece that goes, to highlight. */
    removed: NewEntity;
}

/**
 * Trims the curve at the piece around `at`: the part between the nearest crossings with other curves (or the curve's
 * ends) is removed. A curve nothing crosses goes completely; a circle needs two crossings.
 */
export function trimAt(g: SketchGeometry, curveId: string, at: Pt, opts: TrimOptions = {}): TrimPlan | null {
    const c = curveOf(g, curveId);
    if (!c) {
        return null;
    }
    if (isEndless(c)) {
        // An infinite line or ray: its pieces keep running on where it did (sketchInfinite.ts).
        return trimEndless(g, curveId, at, { geomOf: geomOfCurve }, !!opts.construction);
    }
    if (isExtra(c)) {
        return trimCurve(g, c, at, opts);
    }
    const s = shapeOf(g, c);
    const all = cutsOn(g, c);
    const cuts = opts.by ? all.filter((k) => opts.by!.includes(k.by)) : all;
    const t0 = paramOf(s, at);
    const keep = !!opts.construction && !c.construction;
    const whole = (): TrimPlan => ({
        g: keep ? { ...g, curves: g.curves.map((k) => (k.id === c.id ? { ...k, construction: true } : k)) }
            : dropUnused(dropConstraints({ ...g, curves: g.curves.filter((k) => k.id !== c.id) }, (k) => constraintRefs(k).includes(c.id)), curvePoints(c)),
        removed: s.kind === 'line' ? { kind: 'line', a: s.a, b: s.b }
            : s.sweep === undefined ? { kind: 'circle', c: s.c, r: s.r } : pieceOf(s, 0, s.sweep),
    });
    let out = g;
    /** Keep trimmed entities as construction geometry: the removed piece stays, as construction, on the same points. */
    const ghost = (curve: SketchCurve) => {
        if (keep) {
            out = putCurve(out, { ...curve, id: newId('c', out), construction: true });
        }
    };
    /** The point at a cut: the existing one there, or a new one held on the cutting curve. */
    const pointAt = (cut: Cut): string => {
        if (cut.point) {
            return cut.point;
        }
        const r = newPoint(out, cut.at);
        out = holdsPoints(r.g, cut.by) ? addConstraint(r.g, { kind: 'pointOnCurve', point: r.id, curve: cut.by }).g : r.g;
        return r.id;
    };

    if (c.kind === 'circle') {
        if (!cuts.length) {
            return whole();
        }
        if (cuts.length < 2) {
            return null;
        }
        // The cuts either side of the click, going round.
        const before = [...cuts].reverse().find((k) => k.t <= t0) ?? cuts[cuts.length - 1];
        const after = cuts.find((k) => k.t > t0) ?? cuts[0];
        const from = before.t;
        const to = after.t > from ? after.t : after.t + TAU;
        const start = pointAt(after);
        const end = pointAt(before);
        out = putCurve(out, { id: c.id, kind: 'arc', center: c.center, start, end, ...(c.construction ? { construction: true } : {}) });
        ghost({ id: '', kind: 'arc', center: c.center, start: end, end: start });
        return { g: dropOnOwnEnds(out, [c.id]), removed: pieceOf(s, from, to) };
    }

    const span = s.kind === 'line' ? 1 : s.sweep!;
    const lower = [...cuts].reverse().find((k) => k.t < t0) ?? null;
    const upper = cuts.find((k) => k.t > t0) ?? null;
    if (!lower && !upper) {
        return whole();
    }
    const removed = pieceOf(s, lower?.t ?? 0, upper?.t ?? span);
    const [first, last] = endsOf(c);
    const lowerId = lower ? pointAt(lower) : null;
    const upperId = upper ? pointAt(upper) : null;
    const piece = (curve: SketchCurve, a: string, b: string): SketchCurve => (curve.kind === 'line' ? { ...curve, a, b }
        : curve.kind === 'arc' ? { ...curve, start: a, end: b } : curve);
    let second: string | null = null;
    if (lowerId && upperId) {
        // Cut in the middle: the curve keeps the first piece and a new curve takes the second.
        second = newId('c', out);
        out = putCurve(out, piece(c, first, lowerId));
        out = putCurve(out, { ...piece(c, upperId, last), id: second });
        if (c.kind === 'line') {
            // Collinear: both ends of the second piece stay on the (infinite) first line.
            const on = new Set(out.constraints.flatMap((k) => (k.kind === 'pointOnCurve' && k.curve === c.id ? [k.point] : [])));
            out = withConstraints(out, [upperId, last].filter((p) => !on.has(p)).map((p) => ({ kind: 'pointOnCurve', point: p, curve: c.id }) as NewConstraint));
        } else {
            out = addConstraint(out, { kind: 'equal', a: c.id, b: second }).g;
        }
    } else if (upperId) {
        out = putCurve(out, piece(c, upperId, last));
    } else {
        out = putCurve(out, piece(c, first, lowerId!));
    }
    ghost(piece(c, lowerId ?? first, upperId ?? last));
    // A line's length, middle and equal-length no longer hold; an arc keeps its radius relations.
    if (c.kind === 'line') {
        out = dropConstraints(out, (k) => (k.kind === 'length' && k.line === c.id) || (k.kind === 'midpoint' && k.line === c.id)
            || (k.kind === 'equal' && (k.a === c.id || k.b === c.id)));
    }
    out = dropConstraints(out, (k) => extentHeld(k, c.id));
    out = dropOnOwnEnds(out, second ? [c.id, second] : [c.id]);
    return { g: dropUnused(out, [first, last]), removed };
}

// ---- Split --------------------------------------------------------------------------------------------

/**
 * Splits a curve in two at the point nearest `at`, with a split point both pieces share (they stay in line, or on
 * one circle, ellipse or parabola; other kinds are cut into exact pieces, sketchCut.ts). A circle, ellipse or closed
 * spline needs two split points (`at2`). A line's length, middle and equal length no longer hold and go (`dropped`).
 */
export function splitAt(g: SketchGeometry, curveId: string, at: Pt, at2?: Pt): { g: SketchGeometry; point: string; dropped: number } | { error: string } {
    const c = curveOf(g, curveId);
    if (!c) {
        return { error: 'Pick a curve.' };
    }
    if (isEndless(c)) {
        return { error: notForCurve('Split', c)! };
    }
    if (isExtra(c)) {
        return splitCurve(g, c, at, at2);
    }
    const s = shapeOf(g, c);
    const onCurve = (p: Pt): Pt => (s.kind === 'line'
        ? (() => {
            const t = paramOf(s, p);
            return [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t] as Pt;
        })()
        : polar(s.c, s.r, angleOf(s.c, p)));
    const inside = (p: Pt) => (s.kind === 'line' ? paramOf(s, p) > 1e-6 && paramOf(s, p) < 1 - 1e-6
        : s.sweep === undefined || (paramOf(s, p) > 1e-6 && paramOf(s, p) < s.sweep - 1e-6));
    const p = onCurve(at);
    if (!inside(p)) {
        return { error: 'Click inside the curve, away from its ends.' };
    }
    let out = g;
    const r = newPoint(out, p);
    out = r.g;
    const second = newId('c', out);
    const construction = c.construction ? { construction: true } : {};
    if (c.kind === 'line') {
        out = putCurve(out, { ...c, b: r.id });
        out = putCurve(out, { id: second, kind: 'line', a: r.id, b: c.b, ...construction });
        const before = out.constraints.length;
        out = dropConstraints(out, (k) => (k.kind === 'length' && k.line === c.id) || (k.kind === 'midpoint' && k.line === c.id)
            || (k.kind === 'equal' && (k.a === c.id || k.b === c.id)) || extentHeld(k, c.id));
        const dropped = before - out.constraints.length;
        // In line: the far end of the second piece stays on the first.
        out = addConstraint(out, { kind: 'pointOnCurve', point: c.b, curve: c.id }).g;
        return { g: out, point: r.id, dropped };
    }
    if (c.kind === 'arc') {
        out = putCurve(out, { ...c, end: r.id });
        out = putCurve(out, { id: second, kind: 'arc', center: c.center, start: r.id, end: c.end, ...construction });
        const before = out.constraints.length;
        out = dropConstraints(out, (k) => extentHeld(k, c.id));
        return { g: out, point: r.id, dropped: before - out.constraints.length };
    }
    if (c.kind !== 'circle') {
        return { error: notForCurve('Split', c) ?? 'Pick a line, arc or circle.' };
    }
    if (!at2) {
        return { error: 'A circle is split at two points: click the second.' };
    }
    const q = onCurve(at2);
    if (dist(p, q) < 1e-6) {
        return { error: 'Click a second point away from the first.' };
    }
    const r2 = newPoint(out, q);
    out = r2.g;
    // The circle becomes two arcs about its centre, the first keeping its id (and its radius dimension).
    out = putCurve(out, { id: c.id, kind: 'arc', center: c.center, start: r.id, end: r2.id, ...construction });
    out = putCurve(out, { id: second, kind: 'arc', center: c.center, start: r2.id, end: r.id, ...construction });
    return { g: out, point: r.id, dropped: 0 };
}

// ---- Extend -------------------------------------------------------------------------------------------

export interface ExtendPlan {
    g: SketchGeometry;
    /** The piece that gets added, to highlight. */
    added: NewEntity;
    /** How many relations and dimensions on the moved end (or the line's length) had to go. */
    dropped: number;
}

/**
 * Lengthens the curve at its end nearer `at`, along its natural path (a line on, an arc round its circle, a partial
 * ellipse round its ellipse, a parabola or conic along itself), to the next curve it meets; splines are not extended.
 */
export function extendAt(g: SketchGeometry, curveId: string, at: Pt): ExtendPlan | null {
    const c = curveOf(g, curveId);
    return c ? extendCurve(g, c, at) : null;
}

// ---- Fillet and chamfer -------------------------------------------------------------------------------

type Line = Extract<SketchCurve, { kind: 'line' }>;

/** The corner of two lines: where they meet (or would), the end of each that moves, and its far end. */
interface Corner {
    at: Pt;
    /** The existing corner point when the lines share one. */
    point: string | null;
    lines: { line: Line; near: string; far: Pt }[];
}

function cornerAtPoint(g: SketchGeometry, point: string): Corner | { error: string } {
    const users = g.curves.filter((c) => curvePoints(c).includes(point));
    const lines = users.filter((c): c is Line => c.kind === 'line');
    if (users.length !== 2 || lines.length !== 2) {
        return { error: 'Pick a corner where exactly two lines meet.' };
    }
    return {
        at: P(g, point),
        point,
        lines: lines.map((line) => ({ line, near: point, far: P(g, line.a === point ? line.b : line.a) })),
    };
}

function cornerOfLines(g: SketchGeometry, a: string, b: string): Corner | { error: string } {
    const la = curveOf(g, a);
    const lb = curveOf(g, b);
    if (la?.kind !== 'line' || lb?.kind !== 'line' || a === b) {
        return { error: 'Pick two lines.' };
    }
    const shared = [la.a, la.b].find((p) => p === lb.a || p === lb.b);
    if (shared) {
        return cornerAtPoint(g, shared);
    }
    const [p1, p2, p3, p4] = [P(g, la.a), P(g, la.b), P(g, lb.a), P(g, lb.b)];
    const den = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
    if (Math.abs(den) < 1e-9) {
        return { error: 'The lines are parallel.' };
    }
    const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / den;
    const x: Pt = [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
    // Each line keeps its end farther from the corner; the nearer one moves.
    const side = (line: Line, a: Pt, b: Pt) => (dist(a, x) <= dist(b, x) ? { line, near: line.a, far: b } : { line, near: line.b, far: a });
    return { at: x, point: null, lines: [side(la, p1, p2), side(lb, p3, p4)] };
}

/** Corner by a point or by two lines. */
export function cornerOf(g: SketchGeometry, pick: { point: string } | { lines: [string, string] }): Corner | { error: string } {
    return 'point' in pick ? cornerAtPoint(g, pick.point) : cornerOfLines(g, pick.lines[0], pick.lines[1]);
}

/** Moves each line's near end to a new point at `ends[i]`; the old ends go if nothing else uses them. */
function cutBack(g: SketchGeometry, corner: Corner, ends: Pt[]): { g: SketchGeometry; ids: string[] } {
    let out = g;
    const ids: string[] = [];
    corner.lines.forEach(({ line, near }, i) => {
        const r = newPoint(out, ends[i]);
        out = putCurve(r.g, line.a === near ? { ...line, a: r.id } : { ...line, b: r.id });
        ids.push(r.id);
    });
    const lineIds = corner.lines.map((l) => l.line.id);
    // Their lengths, middles and equal lengths change.
    out = dropConstraints(out, (k) => ((k.kind === 'length' || k.kind === 'midpoint') && lineIds.includes(k.line))
        || (k.kind === 'equal' && (lineIds.includes(k.a) || lineIds.includes(k.b))) || lineIds.some((id) => extentHeld(k, id)));
    return { g: out, ids };
}

/** Directions from the corner along each line, and the angle between them; null when the lines are in line. */
function spread(corner: Corner): { dirs: [Pt, Pt]; angle: number } | null {
    const dirs = corner.lines.map((l) => unit(corner.at, l.far)) as [Pt, Pt];
    const angle = Math.acos(Math.max(-1, Math.min(1, dirs[0][0] * dirs[1][0] + dirs[0][1] * dirs[1][1])));
    return angle < 1e-3 || angle > Math.PI - 1e-3 ? null : { dirs, angle };
}

/**
 * Rounds the corner with a tangent arc of `radius`, with a radius dimension. The tangency is held by a construction
 * radius to each end, perpendicular to its line: the solver's line-arc tangent is degenerate where the two share a
 * point (it reports it redundant and then refuses a new radius).
 */
export function filletCorner(g: SketchGeometry, corner: Corner, radius: number): EditResult & { arc?: string } {
    if (!(radius > 0)) {
        return { error: 'Type a radius above zero.' };
    }
    const s = spread(corner);
    if (!s) {
        return { error: 'The lines are in line; there is no corner to round.' };
    }
    const back = radius / Math.tan(s.angle / 2);
    if (corner.lines.some((l) => back >= dist(corner.at, l.far) - 1e-6)) {
        return { error: 'The radius is too big for these lines.' };
    }
    const ends = s.dirs.map((d): Pt => [corner.at[0] + d[0] * back, corner.at[1] + d[1] * back]);
    const bis = unit([0, 0], [s.dirs[0][0] + s.dirs[1][0], s.dirs[0][1] + s.dirs[1][1]]);
    const h = radius / Math.sin(s.angle / 2);
    const centre: Pt = [corner.at[0] + bis[0] * h, corner.at[1] + bis[1] * h];
    const cut = cutBack(g, corner, ends);
    const c = newPoint(cut.g, centre);
    let out = c.g;
    const ccw = (ends[0][0] - centre[0]) * (ends[1][1] - centre[1]) - (ends[0][1] - centre[1]) * (ends[1][0] - centre[0]) > 0;
    const arc = newId('c', out);
    out = putCurve(out, { id: arc, kind: 'arc', center: c.id, start: cut.ids[ccw ? 0 : 1], end: cut.ids[ccw ? 1 : 0] });
    const extra: NewConstraint[] = [{ kind: 'radius', curve: arc, value: radius }];
    corner.lines.forEach(({ line }, i) => {
        const spoke = newId('c', out);
        out = putCurve(out, { id: spoke, kind: 'line', a: c.id, b: cut.ids[i], construction: true });
        extra.push({ kind: 'perpendicular', a: spoke, b: line.id });
    });
    return { g: dropUnused(withConstraints(out, extra), corner.lines.map((l) => l.near)), arc };
}

/**
 * Cuts the corner with a straight line `distance` back along each line. The corner stays as a construction point
 * on both lines, joined to the cut by two equal construction lines, the first dimensioned.
 */
export function chamferCorner(g: SketchGeometry, corner: Corner, distance: number): EditResult {
    if (!(distance > 0)) {
        return { error: 'Type a distance above zero.' };
    }
    const s = spread(corner);
    if (!s) {
        return { error: 'The lines are in line; there is no corner to cut.' };
    }
    if (corner.lines.some((l) => distance >= dist(corner.at, l.far) - 1e-6)) {
        return { error: 'The distance is too big for these lines.' };
    }
    const ends = s.dirs.map((d): Pt => [corner.at[0] + d[0] * distance, corner.at[1] + d[1] * distance]);
    const cut = cutBack(g, corner, ends);
    let out = cut.g;
    let sharp = corner.point;
    if (!sharp) {
        const r = newPoint(out, corner.at);
        out = r.g;
        sharp = r.id;
    }
    const chamfer = newId('c', out);
    out = putCurve(out, { id: chamfer, kind: 'line', a: cut.ids[0], b: cut.ids[1] });
    const legs = cut.ids.map((id) => {
        const leg = newId('c', out);
        out = putCurve(out, { id: leg, kind: 'line', a: id, b: sharp!, construction: true });
        return leg;
    });
    out = withConstraints(out, [
        { kind: 'pointOnCurve', point: sharp, curve: corner.lines[0].line.id },
        { kind: 'pointOnCurve', point: sharp, curve: corner.lines[1].line.id },
        { kind: 'equal', a: legs[0], b: legs[1] },
        { kind: 'length', line: legs[0], value: distance },
    ]);
    return { g: out };
}

// ---- Offset -------------------------------------------------------------------------------------------

/** Cap ends of an open bi-directional offset: none, arcs or lines. */
export type OffsetCap = 'none' | 'arcs' | 'lines';

type NewCurve = SketchCurve extends infer C ? (C extends SketchCurve ? Omit<C, 'id'> : never) : never;

/** One curve of a chain, in the direction the chain runs (from → to); a circle runs counter-clockwise. */
export interface Segment {
    curve: SketchCurve;
    from: string;
    to: string;
}

/** The chain of lines and arcs joined end to end through `curveId` (a circle alone), and whether it closes. */
export function chainOf(g: SketchGeometry, curveId: string, allowed?: ReadonlySet<string>): { segments: Segment[]; closed: boolean } {
    const start = curveOf(g, curveId);
    if (!start) {
        return { segments: [], closed: false };
    }
    if (start.kind === 'circle') {
        return { segments: [{ curve: start, from: '', to: '' }], closed: true };
    }
    const pool = g.curves.filter((c) => c.kind !== 'circle' && !!c.construction === !!start.construction && (!allowed || allowed.has(c.id)));
    const users = (point: string) => pool.filter((c) => endsOf(c).includes(point));
    const [a, b] = endsOf(start);
    const segments: Segment[] = [{ curve: start, from: a, to: b }];
    const seen = new Set([start.id]);
    // Forward from the end, then backward from the start; only through points where exactly two curves meet.
    let at = b;
    for (;;) {
        const here = users(at);
        const next = here.length === 2 ? here.find((c) => c.id !== segments[segments.length - 1].curve.id) : undefined;
        if (!next) {
            break;
        }
        if (seen.has(next.id)) {
            return { segments, closed: next.id === start.id };
        }
        const [x, y] = endsOf(next);
        segments.push({ curve: next, from: at, to: x === at ? y : x });
        seen.add(next.id);
        at = segments[segments.length - 1].to;
    }
    at = a;
    for (;;) {
        const here = users(at);
        const prev = here.length === 2 ? here.find((c) => c.id !== segments[0].curve.id) : undefined;
        if (!prev || seen.has(prev.id)) {
            break;
        }
        const [x, y] = endsOf(prev);
        segments.unshift({ curve: prev, from: x === at ? y : x, to: at });
        seen.add(prev.id);
        at = segments[0].from;
    }
    return { segments, closed: false };
}

/** A segment moved sideways: a line, or a circle piece about the same centre. */
type Moved =
    | { kind: 'line'; a: Pt; b: Pt }
    | { kind: 'circle'; c: Pt; r: number; a: Pt; b: Pt };

/** Signed distance of p from the chain: positive on the left of the way it runs (inside a counter-clockwise loop). */
export function sideDistance(g: SketchGeometry, curveId: string, p: Pt, allowed?: ReadonlySet<string>): number {
    if (chainHasCurves(g, curveId, allowed)) {
        return curveSideDistance(g, curveId, p, allowed);
    }
    const { segments } = chainOf(g, curveId, allowed);
    let best: { d: number; signed: number } | null = null;
    for (const s of segments) {
        const shape = shapeOf(g, s.curve);
        const d = distanceTo(shape, p);
        let signed: number;
        if (shape.kind === 'line') {
            const [f, t] = [P(g, s.from), P(g, s.to)];
            const l = dist(f, t) || 1;
            const cross = ((t[0] - f[0]) * (p[1] - f[1]) - (t[1] - f[1]) * (p[0] - f[0])) / l;
            signed = Math.sign(cross) * d;
        } else {
            const ccw = s.curve.kind === 'circle' || (s.curve.kind === 'arc' && s.from === s.curve.start);
            signed = (dist(shape.c, p) < shape.r ? 1 : -1) * (ccw ? 1 : -1) * d;
        }
        if (!best || d < best.d) {
            best = { d, signed };
        }
    }
    return best?.signed ?? 0;
}

/** The chain offset by d (left of its direction): its moved segments and the joints between them. */
function offsetShapes(g: SketchGeometry, curveId: string, d: number, allowed?: ReadonlySet<string>): { segments: Segment[]; closed: boolean; moved: Moved[] } | { error: string } {
    const { segments, closed } = chainOf(g, curveId, allowed);
    if (!segments.length) {
        return { error: 'Pick a line, arc or circle.' };
    }
    const moved: Moved[] = [];
    for (const s of segments) {
        if (s.curve.kind === 'line') {
            const [f, t] = [P(g, s.from), P(g, s.to)];
            const u = unit(f, t);
            const n: Pt = [-u[1] * d, u[0] * d];
            moved.push({ kind: 'line', a: [f[0] + n[0], f[1] + n[1]], b: [t[0] + n[0], t[1] + n[1]] });
            continue;
        }
        const shape = shapeOf(g, s.curve) as Extract<Shape, { kind: 'circle' }>;
        const ccw = s.curve.kind === 'circle' || s.from === (s.curve as { start: string }).start;
        const r = ccw ? shape.r - d : shape.r + d;
        if (r <= 1e-6) {
            return { error: 'That distance is more than the radius of an arc in the chain.' };
        }
        const at = (id: string) => polar(shape.c, r, angleOf(shape.c, P(g, id)));
        moved.push({ kind: 'circle', c: shape.c, r, a: s.curve.kind === 'circle' ? [0, 0] : at(s.from), b: s.curve.kind === 'circle' ? [0, 0] : at(s.to) });
    }
    // Joints: where neighbouring moved segments meet (the line intersection gives a sharp corner).
    const count = closed ? moved.length : moved.length - 1;
    for (let i = 0; i < count && segments[0].curve.kind !== 'circle'; i++) {
        const x = moved[i];
        const y = moved[(i + 1) % moved.length];
        const joint = jointOf(x, y);
        x.b = joint;
        y.a = joint;
    }
    return { segments, closed, moved };
}

function jointOf(x: Moved, y: Moved): Pt {
    const guess: Pt = [(x.b[0] + y.a[0]) / 2, (x.b[1] + y.a[1]) / 2];
    if (dist(x.b, y.a) < 1e-9) {
        return x.b;
    }
    if (x.kind === 'line' && y.kind === 'line') {
        const [p1, p2, p3, p4] = [x.a, x.b, y.a, y.b];
        const den = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
        if (Math.abs(den) < 1e-12) {
            return guess;
        }
        const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / den;
        return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
    }
    // With an arc: the crossing of the full line / circles nearest the two moved ends.
    const full = (m: Moved): Shape => {
        if (m.kind === 'circle') {
            return { id: 'c', kind: 'circle', c: m.c, r: m.r };
        }
        const u = unit(m.a, m.b);
        return { id: 'l', kind: 'line', a: [m.a[0] - u[0] * 1e5, m.a[1] - u[1] * 1e5], b: [m.b[0] + u[0] * 1e5, m.b[1] + u[1] * 1e5] };
    };
    const hits = intersections(full(x), full(y));
    return hits.length ? hits.reduce((best, p) => (dist(p, guess) < dist(best, guess) ? p : best)) : guess;
}

export interface OffsetOptions {
    /** Positive to the left of the first picked curve's chain (see sideDistance), negative to the right. */
    distance: number;
    /** Select chain: every curve joined end to end with a picked one (default); off: only the picked curves. */
    chain?: boolean;
    /** Bi-directional: both sides. */
    both?: boolean;
    /** Cap ends of an open chain: with Bi-directional between the two sides, else between original and offset. */
    cap?: OffsetCap;
    /** Add dimensions: one offset dimension (default). */
    dimension?: boolean;
    /** Construction geometry: turn the originals (base) and / or the offsets into construction. */
    baseConstruction?: boolean;
    offsetConstruction?: boolean;
    /** A preview: offsets of ellipses, splines, parabolas and conics are fitted quickly, to a coarser tolerance. */
    preview?: boolean;
}

/** The chains to offset: one per picked curve, or only through picked curves when Select chain is off. */
function chainsOf(g: SketchGeometry, curveIds: string[], chain: boolean): { segments: Segment[]; closed: boolean; first: string }[] {
    const allowed = chain ? undefined : new Set(curveIds);
    const seen = new Set<string>();
    const out: { segments: Segment[]; closed: boolean; first: string }[] = [];
    for (const id of curveIds) {
        if (seen.has(id) || !curveOf(g, id)) {
            continue;
        }
        const c = chainOf(g, id, allowed);
        c.segments.forEach((s) => seen.add(s.curve.id));
        out.push({ ...c, first: id });
    }
    return out;
}

/**
 * Offsets the picked curves (or their chains) by `o.distance`, tied to the originals as SolidWorks' offset relation
 * does: each offset piece has an Offset relation to its original (lines parallel, arcs round the same centre) at the
 * length of one construction rib, which carries the one offset dimension. Open chains have a rib at each end, square
 * across from the original's ends (the start one equal to the first rib); closed chains share the first rib.
 */
export function offsetEntities(g: SketchGeometry, curveIds: string[], o: OffsetOptions): EditResult & { created?: string[] } {
    if (Math.abs(o.distance) < 1e-6) {
        return { error: 'Type a distance above zero.' };
    }
    const endless = curveIds.map((id) => curveOf(g, id)).find((c) => isEndless(c));
    if (endless) {
        return { error: notForCurve('Offset', endless)! };
    }
    const allowedIds = o.chain === false ? new Set(curveIds) : undefined;
    // Chains with ellipses, splines, parabolas or conics: offsets that are rebuilt from them (sketchCurveOffset.ts).
    const curvy = curveIds.filter((id) => curveOf(g, id) && chainHasCurves(g, id, allowedIds));
    if (curvy.length) {
        const inCurvy = new Set(curvy.flatMap((id) => curveChain(g, id, allowedIds).parts.map((p) => p.curve.id)));
        const plain = curveIds.filter((id) => !inCurvy.has(id));
        const first = plain.length ? offsetEntities(g, plain, o) : { g, created: [] as string[] };
        if ('error' in first) {
            return first;
        }
        const r = offsetCurveChains(first.g, curvy, o);
        return 'error' in r ? r : { g: r.g, created: [...(first.created ?? []), ...r.created] };
    }
    const chains = chainsOf(g, curveIds, o.chain !== false);
    if (!chains.length) {
        return { error: 'Pick a line, arc or circle.' };
    }
    let out = g;
    const created: string[] = [];
    const extra: NewConstraint[] = [];
    let firstRib: string | null = null;
    const point = (at: Pt) => {
        const r = newPoint(out, at);
        out = r.g;
        return r.id;
    };
    const curve = (c: NewCurve, construction: boolean) => {
        const id = newId('c', out);
        out = putCurve(out, { ...c, id, ...(construction ? { construction: true } : {}) } as SketchCurve);
        return id;
    };
    const rib = (a: string, b: string) => curve({ kind: 'line', a, b }, true);
    /** The rib carries the offset: the first gets the dimension, the rest are equal to it. */
    const tie = (id: string) => {
        if (!firstRib) {
            firstRib = id;
            if (o.dimension !== false) {
                extra.push({ kind: 'length', line: id, value: Math.abs(o.distance) });
            }
        } else {
            extra.push({ kind: 'equal', a: id, b: firstRib });
        }
    };
    /** Holds a rib square across the original segment: perpendicular to a line, through an arc's centre. */
    const across = (ribId: string, s: Segment) => {
        extra.push(s.curve.kind === 'line' ? { kind: 'perpendicular', a: ribId, b: s.curve.id }
            : { kind: 'pointOnCurve', point: (s.curve as { center: string }).center, curve: ribId });
    };
    /** A cap arc between p and q bulging toward `outward`, its centre on `on` (the line between them). */
    const capArc = (p: string, q: string, on: string, outward: Pt, construction: boolean) => {
        const [pp, qq] = [P(out, p), P(out, q)];
        const m: Pt = [(pp[0] + qq[0]) / 2, (pp[1] + qq[1]) / 2];
        const c = point(m);
        extra.push({ kind: 'pointOnCurve', point: c, curve: on });
        // Counter-clockwise from start to end: the middle of the half circle is the start turned a quarter left.
        const turned = (s: Pt): Pt => [-(s[1] - m[1]), s[0] - m[0]];
        const pFirst = turned(pp)[0] * outward[0] + turned(pp)[1] * outward[1] > 0;
        created.push(curve({ kind: 'arc', center: c, start: pFirst ? p : q, end: pFirst ? q : p }, construction));
    };
    const cap = o.cap ?? 'none';
    for (const chain of chains) {
        const { segments, closed } = chain;
        const sides = o.both ? [o.distance, -o.distance] : [o.distance];
        const ends: { start: string; end: string; startRib: string; endRib: string }[] = [];
        for (const d of sides) {
            const r = offsetShapes(g, chain.first, d, o.chain === false ? new Set(curveIds) : undefined);
            if ('error' in r) {
                return r;
            }
            const { moved } = r;
            // A base copied in from the model is construction itself, but its offset is ordinary geometry.
            const construction = (c: SketchCurve) => (!!c.construction && !takenFromModel(g, c)) || !!o.offsetConstruction;
            if (segments[0].curve.kind === 'circle') {
                const circle = segments[0].curve;
                const m = moved[0] as Extract<Moved, { kind: 'circle' }>;
                const id = curve({ kind: 'circle', center: circle.center, radius: m.r }, construction(circle));
                created.push(id);
                // A level rib through the centre from the original circle to the copy.
                const c = P(g, circle.center);
                const a = point([c[0] + circle.radius, c[1]]);
                const b = point([c[0] + m.r, c[1]]);
                const k = rib(a, b);
                extra.push({ kind: 'pointOnCurve', point: a, curve: circle.id }, { kind: 'pointOnCurve', point: b, curve: id },
                    { kind: 'pointOnCurve', point: circle.center, curve: k }, { kind: 'horizontal', line: k });
                tie(k);
                continue;
            }
            // One point per joint (shared by neighbours), plus the two free ends of an open chain.
            const n = moved.length;
            const starts: string[] = [];
            const stops: string[] = [];
            for (let i = 0; i < n; i++) {
                if (i === 0 && closed) {
                    continue;
                }
                starts[i] = point(moved[i].a);
                if (i > 0) {
                    stops[i - 1] = starts[i];
                }
            }
            stops[n - 1] = point(moved[n - 1].b);
            if (closed) {
                starts[0] = stops[n - 1];
            }
            // The side's rib: across the first piece of an open chain from the original's end, or of the first
            // closed chain from a point on it. Other closed chains and sides share the first rib.
            let sideRib = firstRib as string | null;
            segments.forEach((s, i) => {
                const flag = construction(s.curve);
                let made = '';
                if (s.curve.kind === 'line') {
                    made = curve({ kind: 'line', a: starts[i], b: stops[i] }, flag);
                } else if (s.curve.kind === 'arc') {
                    const ccw = s.from === s.curve.start;
                    made = curve({ kind: 'arc', center: s.curve.center, start: ccw ? starts[i] : stops[i], end: ccw ? stops[i] : starts[i] }, flag);
                }
                created.push(made);
                if (i === 0 && (!closed || !firstRib)) {
                    let from: string;
                    if (!closed) {
                        from = s.from;
                    } else {
                        const at = P(out, starts[i]);
                        const shape = shapeOf(g, s.curve);
                        const foot: Pt = shape.kind === 'line'
                            ? (() => {
                                const t = paramOf(shape, at);
                                return [shape.a[0] + (shape.b[0] - shape.a[0]) * t, shape.a[1] + (shape.b[1] - shape.a[1]) * t] as Pt;
                            })()
                            : polar(shape.c, shape.r, angleOf(shape.c, at));
                        from = point(foot);
                        extra.push({ kind: 'pointOnCurve', point: from, curve: s.curve.id });
                    }
                    const k = rib(from, starts[i]);
                    across(k, s);
                    tie(k);
                    sideRib = k;
                    if (!closed) {
                        ends.push({ start: starts[0], end: stops[n - 1], startRib: k, endRib: '' });
                    }
                }
                // One Offset relation per piece; the rib's own piece takes only its direction from it.
                extra.push({ kind: 'offset', a: s.curve.id, b: made, rib: sideRib! });
            });
            if (!closed) {
                // The far end square across from the original's end.
                const last = segments[n - 1];
                const k = rib(last.to, stops[n - 1]);
                across(k, last);
                ends[ends.length - 1].endRib = k;
            }
        }
        if (closed || cap === 'none' || !ends.length) {
            continue;
        }
        // Which way is out at each end of the chain: away from the curve it ends.
        const away = (s: Segment, end: string, other: string): Pt => {
            const shape = shapeOf(g, s.curve);
            const inner = shape.kind === 'line' ? P(g, other) : (() => {
                const mid = pieceOf(shape, 0, shape.sweep ?? TAU);
                return mid.kind === 'arc' ? mid.m : P(g, other);
            })();
            return unit(inner, P(g, end));
        };
        const outStart = away(segments[0], segments[0].from, segments[0].to);
        const outEnd = away(segments[segments.length - 1], segments[segments.length - 1].to, segments[segments.length - 1].from);
        const flag = !!o.offsetConstruction;
        if (o.both && ends.length === 2) {
            const [p, q] = ends;
            if (cap === 'lines') {
                created.push(curve({ kind: 'line', a: p.start, b: q.start }, flag));
                created.push(curve({ kind: 'line', a: p.end, b: q.end }, flag));
            } else {
                capArc(p.start, q.start, p.startRib, outStart, flag);
                capArc(p.end, q.end, p.endRib, outEnd, flag);
            }
        } else {
            // One side: the caps join the original's ends to the offset's.
            const [p] = ends;
            if (cap === 'lines') {
                for (const k of [p.startRib, p.endRib]) {
                    out = putCurve(out, { ...(curveOf(out, k) as SketchCurve), construction: flag || undefined } as SketchCurve);
                    created.push(k);
                }
            } else {
                capArc(segments[0].from, p.start, p.startRib, outStart, flag);
                capArc(segments[segments.length - 1].to, p.end, p.endRib, outEnd, flag);
            }
        }
    }
    if (o.baseConstruction) {
        const base = new Set(chains.flatMap((c) => c.segments.map((s) => s.curve.id)));
        out = { ...out, curves: out.curves.map((c) => (base.has(c.id) ? { ...c, construction: true } : c)) };
    }
    return { g: withConstraints(out, extra), created };
}

/** What the offset would draw, for the preview. */
export function offsetPreview(g: SketchGeometry, curveIds: string[], o: OffsetOptions): NewEntity[] {
    const r = offsetEntities(g, curveIds, { ...o, preview: true });
    if ('error' in r) {
        return [];
    }
    const made = new Set(r.created);
    return geometryEntities(r.g).filter((e) => made.has(e.id)) as NewEntity[];
}

/** Offsets the chain through `curveId` by d, with one offset dimension. */
export function offsetChain(g: SketchGeometry, curveId: string, d: number): EditResult {
    return offsetEntities(g, [curveId], { distance: d });
}

// ---- Mirror -------------------------------------------------------------------------------------------

/** The two points of a mirror line: a drawn line or one of the sketch axes. */
function mirrorLine(g: SketchGeometry, about: string): [Pt, Pt] | null {
    if (about === AXIS_U) {
        return [[0, 0], [1, 0]];
    }
    if (about === AXIS_V) {
        return [[0, 0], [0, 1]];
    }
    const line = curveOf(g, about);
    return line?.kind === 'line' ? [P(g, line.a), P(g, line.b)] : null;
}

function reflect(p: Pt, [a, b]: [Pt, Pt]): Pt {
    const u = unit(a, b);
    const t = (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
    const foot: Pt = [a[0] + u[0] * t, a[1] + u[1] * t];
    return [2 * foot[0] - p[0], 2 * foot[1] - p[1]];
}

/**
 * Mirror copies of the curves about a line or axis, each point held symmetric to its original. With `keepOriginals` off the
 * originals are removed and the mirrored curves keep the relations and dimensions among them (`dropped` counts the
 * ones to the rest of the sketch, which no longer hold).
 */
export function mirrorCurves(g: SketchGeometry, curveIds: string[], about: string, keepOriginals = true): EditResult & { created?: string[]; dropped?: number } {
    const axis = mirrorLine(g, about);
    if (!axis) {
        return { error: 'Mirror about a line or one of the sketch axes.' };
    }
    const curves = curveIds.filter((id) => id !== about).map((id) => curveOf(g, id)).filter((c): c is SketchCurve => !!c);
    if (!curves.length) {
        return { error: 'Pick the curves to mirror first.' };
    }
    let out = g;
    const map = new Map<string, string>();
    const extra: NewConstraint[] = [];
    const image = (id: string): string => {
        const known = map.get(id);
        if (known) {
            return known;
        }
        const p = P(g, id);
        const q = reflect(p, axis);
        // Points on the mirror line are their own image.
        if (dist(p, q) < SAME) {
            map.set(id, id);
            return id;
        }
        const r = newPoint(out, q);
        out = r.g;
        map.set(id, r.id);
        extra.push({ kind: 'symmetric', a: id, b: r.id, about });
        return r.id;
    };
    const created: string[] = [];
    for (const c of curves) {
        const construction = c.construction ? { construction: true } : {};
        // Images first: they add points to `out`.
        let copy: SketchCurve;
        if (isExtra(c)) {
            for (const p of curvePoints(c)) {
                image(p);
            }
            copy = { ...mapCurvePoints(c, image, true), id: newId('c', out) };
        } else if (c.kind === 'line') {
            const [a, b] = [image(c.a), image(c.b)];
            copy = { id: newId('c', out), kind: 'line', a, b, ...construction };
        } else if (c.kind === 'circle') {
            const center = image(c.center);
            copy = { id: newId('c', out), kind: 'circle', center, radius: c.radius, ...construction };
            extra.push({ kind: 'equal', a: c.id, b: copy.id });
        } else {
            // A reflection turns the arc round: its start's image is the new end.
            const [center, end, start] = [image(c.center), image(c.start), image(c.end)];
            copy = { id: newId('c', out), kind: 'arc', center, start, end, ...construction };
        }
        out = putCurve(out, copy);
        created.push(copy.id);
    }
    if (keepOriginals) {
        const held = withConstraints(out, extra);
        if (!curves.some(isExtra)) {
            return { g: held, created };
        }
        // Ellipses and parabolas hold some of their points on the curve already: no relation may repeat that.
        const had = new Set(out.constraints.map((k) => k.id));
        return { g: withoutRepeatedSymmetry(held, held.constraints.filter((k) => k.kind === 'symmetric' && !had.has(k.id)).map((k) => k.id)), created };
    }
    // Copy off: the originals go; the mirrored curves take over the relations and dimensions among them.
    const curveMap = new Map(curves.map((c, i) => [c.id, created[i]]));
    const own = new Set([...curves.map((c) => c.id), ...curves.flatMap(curvePoints)]);
    const rename = (id: string) => curveMap.get(id) ?? map.get(id) ?? id;
    const level = Math.abs(axis[0][0] - axis[1][0]) < 1e-9 || Math.abs(axis[0][1] - axis[1][1]) < 1e-9;
    let dropped = 0;
    const carriedOver: NewConstraint[] = [];
    for (const k of g.constraints) {
        const refs = constraintRefs(k);
        if (!refs.some((r) => own.has(r))) {
            continue;
        }
        // Directions survive a reflection only about a level or upright line.
        const directional = k.kind === 'horizontal' || k.kind === 'vertical' || (k.kind === 'distance' && !!k.axis);
        if (refs.every((r) => own.has(r)) && k.kind !== 'fix' && k.kind !== 'onEdge' && (level || !directional)) {
            carriedOver.push(renamed(k, rename));
        } else {
            dropped += 1;
        }
    }
    const goneCurves = new Set(curves.map((c) => c.id));
    const kept = out.curves.filter((c) => !goneCurves.has(c.id));
    const used = new Set(kept.flatMap(curvePoints));
    const gone = new Set([...goneCurves, ...curves.flatMap(curvePoints).filter((p) => !used.has(p) && p !== ORIGIN)]);
    const result: SketchGeometry = {
        points: out.points.filter((p) => !gone.has(p.id)),
        curves: kept,
        constraints: out.constraints.filter((k) => !constraintRefs(k).some((r) => gone.has(r))),
    };
    return { g: withConstraints(result, carriedOver), created, dropped };
}

// ---- Move, copy, rotate, scale ----------------------------------------------------------------------

/** How selected geometry is moved: by an offset, turned about a centre (degrees, counter-clockwise), or scaled. */
export type Transform =
    | { kind: 'move'; by: Pt }
    | { kind: 'rotate'; centre: Pt; angle: number }
    | { kind: 'scale'; centre: Pt; factor: number };

export function transformPoint(t: Transform, p: Pt): Pt {
    if (t.kind === 'move') {
        return [p[0] + t.by[0], p[1] + t.by[1]];
    }
    const [x, y] = [p[0] - t.centre[0], p[1] - t.centre[1]];
    if (t.kind === 'scale') {
        return [t.centre[0] + x * t.factor, t.centre[1] + y * t.factor];
    }
    const a = (t.angle * Math.PI) / 180;
    return [t.centre[0] + x * Math.cos(a) - y * Math.sin(a), t.centre[1] + x * Math.sin(a) + y * Math.cos(a)];
}

/** Whole quarter turns of the transform (0..3), or null for any other angle. */
function quarterTurns(t: Transform): number | null {
    if (t.kind !== 'rotate') {
        return 0;
    }
    const q = t.angle / 90;
    return Math.abs(q - Math.round(q)) < 1e-9 ? ((Math.round(q) % 4) + 4) % 4 : null;
}

/** A constraint carried along with the transformed geometry: scaled, turned, or null when it no longer holds. */
function carried(c: NewConstraint, t: Transform): NewConstraint | null {
    const q = quarterTurns(t);
    if (c.kind === 'horizontal' || c.kind === 'vertical') {
        if (q === null) {
            return null;
        }
        return q % 2 ? { ...c, kind: c.kind === 'horizontal' ? 'vertical' : 'horizontal' } : c;
    }
    // Relations and angles hold under any of these transforms.
    if (!('value' in c) || c.kind === 'angle' || c.kind === 'pointAngle') {
        return c;
    }
    const f = t.kind === 'scale' ? t.factor : 1;
    if (c.kind === 'distance' && c.axis) {
        if (q === null) {
            return null;
        }
        return { ...c, value: c.value * f, ...(q % 2 ? { axis: c.axis === 'u' ? 'v' : 'u' } : {}) };
    }
    return { ...c, value: c.value * f } as NewConstraint;
}

/** A constraint without its id (and label position), with its references renamed. */
function renamed(c: SketchConstraint, rename: (id: string) => string): NewConstraint {
    return Object.fromEntries(Object.entries(c).filter(([key]) => key !== 'id' && key !== 'at')
        .map(([key, v]) => [key, typeof v === 'string' && key !== 'kind' && key !== 'axis' ? rename(v)
            : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? rename(x) : x)) : v])) as NewConstraint;
}

export interface TransformResult {
    g: SketchGeometry;
    /** Copy: the new curves and points; move: the same ids as given. */
    created: string[];
    /** Move: relations and dimensions to geometry that stays put, removed so they do not pull it back. */
    dropped: number;
}

/**
 * Moves, turns or scales the curves and points `ids` (with the points the curves are built on), or copies them with
 * `copy`. Relations among them go along (scaled with a scale; turned with a quarter turn); a move drops the ones that
 * tie them to the rest of the sketch, and points shared with curves that stay are split off, so nothing pulls back.
 */
export function transformEntities(g: SketchGeometry, ids: string[], t: Transform, copy: boolean): TransformResult | { error: string } {
    const curves = ids.map((id) => curveOf(g, id)).filter((c): c is SketchCurve => !!c);
    const loose = ids.filter((id) => id !== ORIGIN && g.points.some((p) => p.id === id));
    if (!curves.length && !loose.length) {
        return { error: 'Select the curves or points first.' };
    }
    if (t.kind === 'scale' && !(t.factor > 0)) {
        return { error: 'The scale factor must be above zero.' };
    }
    const curveSet = new Set(curves.map((c) => c.id));
    const pointSet = new Set([...curves.flatMap(curvePoints), ...loose]);
    const f = t.kind === 'scale' ? t.factor : 1;
    // Points that must split off: copies get all new points; a move splits those that stay with other curves.
    const split = new Set([...pointSet].filter((id) => copy || id === ORIGIN || g.curves.some((c) => !curveSet.has(c.id) && curvePoints(c).includes(id))));
    let out = g;
    const map = new Map<string, string>();
    for (const id of pointSet) {
        if (split.has(id)) {
            const r = newPoint(out, transformPoint(t, P(g, id)));
            out = r.g;
            map.set(id, r.id);
        }
    }
    const moved = new Set([...pointSet].filter((id) => !split.has(id)));
    out = { ...out, points: out.points.map((p) => {
        if (!moved.has(p.id)) {
            return p;
        }
        const [u, v] = transformPoint(t, [p.u, p.v]);
        return { ...p, u, v };
    }) };
    const created: string[] = [];
    for (const c of curves) {
        const id = copy ? newId('c', out) : c.id;
        map.set(c.id, id);
        const p = (x: string) => map.get(x) ?? x;
        const next: SketchCurve = c.kind === 'circle' ? { ...c, id, center: p(c.center), radius: c.radius * f }
            : { ...mapCurvePoints(c, p), id };

        out = putCurve(out, next);
        created.push(id);
    }
    if (!curves.length || copy) {
        created.push(...loose.map((id) => map.get(id) ?? id));
    }
    const rename = (id: string) => map.get(id) ?? id;
    const inSet = (id: string) => curveSet.has(id) || pointSet.has(id);
    let dropped = 0;
    if (copy) {
        // The copy keeps the relations among its own geometry (a lock would pin it where it is made: left out).
        for (const c of g.constraints) {
            const refs = constraintRefs(c);
            if (c.kind !== 'fix' && c.kind !== 'onEdge' && refs.every(inSet)) {
                const next = carried(renamed(c, rename), t);
                out = next ? addConstraint(out, next).g : out;
            }
        }
        return { g: out, created: created.filter((id, i) => created.indexOf(id) === i), dropped: 0 };
    }
    const constraints: SketchConstraint[] = [];
    for (const c of out.constraints) {
        const refs = constraintRefs(c);
        const moving = refs.some((r) => curveSet.has(r) || moved.has(r));
        const staying = refs.some((r) => !inSet(r));
        if (!moving) {
            constraints.push(c);
        } else if (staying) {
            dropped += 1;
        } else {
            const next = carried(renamed(c, rename), t);
            if (next) {
                constraints.push({ ...next, id: c.id, ...('at' in c && c.at ? { at: c.at } : {}) } as SketchConstraint);
            } else {
                dropped += 1;
            }
        }
    }
    return { g: { ...out, constraints }, created, dropped };
}

// ---- Drawing: centre-point arc and centre rectangle -----------------------------------------------------

/** Arc about `center` from `start` round to the direction of `toward`, counter-clockwise when `ccw`. */
export function addCentreArc(g: SketchGeometry, center: PointRef, start: PointRef, toward: Pt, ccw: boolean): { g: SketchGeometry; id: string } {
    let r = placePoint(g, center);
    const cid = r.id;
    r = placePoint(r.g, start);
    const sid = r.id;
    const c = P(r.g, cid);
    const radius = dist(c, P(r.g, sid));
    const e = newPoint(r.g, polar(c, radius, angleOf(c, toward)));
    const id = newId('c', e.g);
    const curve: SketchCurve = { id, kind: 'arc', center: cid, start: ccw ? sid : e.id, end: ccw ? e.id : sid };
    return { g: putCurve(e.g, curve), id };
}

/** Rectangle about its centre: the opposite corner mirrors `corner`, held there by a construction diagonal. */
export function addCentreRect(g: SketchGeometry, center: PointRef, corner: PointRef): { g: SketchGeometry; lines: string[] } {
    const opposite: Pt = [2 * center.at[0] - corner.at[0], 2 * center.at[1] - corner.at[1]];
    const rect = addRect(g, { at: opposite }, corner);
    const [l0, l1] = rect.lines.map((id) => curveOf(rect.g, id) as Line);
    const diagonal = newId('c', rect.g);
    let out = putCurve(rect.g, { id: diagonal, kind: 'line', a: l0.a, b: l1.b, construction: true });
    const c = placePoint(out, center);
    out = addConstraint(c.g, { kind: 'midpoint', point: c.id, line: diagonal }).g;
    return { g: out, lines: rect.lines };
}
