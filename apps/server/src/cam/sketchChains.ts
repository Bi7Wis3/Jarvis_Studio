// Whole sketches chosen as the lines of trace, project and morph: each curve of the sketch sampled within the
// operation's tolerance, placed in the part by the sketch's plane and turned into machining coordinates. Pure maths
// on the saved sketch (no kernel). The curve shapes follow the sketcher exactly (apps/web/src/sketchCut.ts
// geomOfCurve and sketchCurves.ts); the curve maths itself is @jarvis/core's.

import type { Feature, SketchCurve, SketchGeometry, SketchProfile, SketchSegment, Vec3 } from '@jarvis/core';
import type { Frame } from '@jarvis/core/cam';
import { conicWeight, ellipseAxes, ellipseParam, ellipseSweep, segmentShape, type P2, type SplineShape } from '@jarvis/core/curves';
import { domainOf, pointAt, type CurveGeom } from '@jarvis/core/curveIntersect';
import { bsplineGeom, splineGeom } from '@jarvis/core/curveSplit';
import { resolvedSketch } from '@jarvis/core/derived';
import { nurbsAt } from '@jarvis/core/splines';
import { sketchFrameOf, type SketchFrame } from '@jarvis/core/reference';
import { profilePieces } from '../export/freecadSketch.js';
import { arcSteps, joinPieces, sampleCurve } from './chains.js';

const TAU = 2 * Math.PI;
const dist = (p: P2, q: P2): number => Math.hypot(q[0] - p[0], q[1] - p[1]);
const norm = (a: number): number => ((a % TAU) + TAU) % TAU;

/** A curve to sample: an exact shape with its own parameter, or (rational style splines) a point function on 0 to 1. */
type Shape = CurveGeom | { kind: 'fn'; at: (t: number) => P2 };

// ---- Sketch curves as shapes (as the sketcher sees them) ------------------------------------------------------

const pointOf = (g: SketchGeometry, id: string): P2 | null => {
    if (id === 'origin') {
        const o = g.points.find((p) => p.id === 'origin');
        return o ? [o.u, o.v] : [0, 0];
    }
    const p = g.points.find((q) => q.id === id);
    return p ? [p.u, p.v] : null;
};

/** The parabola from a to b with this focus and vertex, as a conic (Rho 0.5) whose end tangents meet at the apex. */
function parabolaApex(focus: P2, vertex: P2, a: P2, b: P2): P2 | null {
    const f = dist(focus, vertex);
    if (!(f > 1e-9)) {
        return null;
    }
    const axis: P2 = [(focus[0] - vertex[0]) / f, (focus[1] - vertex[1]) / f];
    const across: P2 = [-axis[1], axis[0]];
    const param = (p: P2) => (p[0] - vertex[0]) * across[0] + (p[1] - vertex[1]) * across[1];
    const [x1, x2] = [param(a), param(b)];
    const k = (x1 * x2) / (4 * f);
    const m = (x1 + x2) / 2;
    return Math.abs(x1 - x2) < 1e-12 ? a : [vertex[0] + across[0] * m + axis[0] * k, vertex[1] + across[1] * m + axis[1] * k];
}

/** A spline's handles, held curvatures, continuity and spacing (as sketchCurves.ts splineShapeOf). */
function splineShape(g: SketchGeometry, c: Extract<SketchCurve, { kind: 'spline' }>, count: number, closed: boolean): SplineShape {
    const [start, end] = [c.startHandle ? pointOf(g, c.startHandle) : null, c.endHandle ? pointOf(g, c.endHandle) : null];
    const distinct = closed ? count - 1 : count;
    const index = (point: string) => {
        const i = c.points.indexOf(point);
        return i >= 0 && i < distinct ? i : -1;
    };
    const inner = (c.handles ?? []).flatMap((h) => {
        const i = index(h.point);
        const [p, q] = [pointOf(g, h.point), pointOf(g, h.handle)];
        if (i < 0 || !p || !q) {
            return [];
        }
        const k = h.back ?? 1;
        const other: P2 = [p[0] - (q[0] - p[0]) * k, p[1] - (q[1] - p[1]) * k];
        return [h.before ? { at: i, prev: q, next: other } : { at: i, prev: other, next: q }];
    });
    const curvature = (c.curvature ?? []).flatMap((k) => {
        const i = index(k.point);
        return i >= 0 && Number.isFinite(k.value) ? [{ at: i, value: k.value }] : [];
    });
    const spacing = c.spacing && c.spacing.length === count - 1 && c.spacing.every((f) => f > 0) ? c.spacing : null;
    return {
        ...(start ? { start } : {}), ...(end ? { end } : {}),
        ...(inner.length ? { inner } : {}), ...(curvature.length ? { curvature } : {}),
        ...(inner.length && c.continuity !== false ? { continuity: true } : {}), ...(spacing ? { spacing } : {}),
    };
}

/** A sketch curve's exact shape, or null when it cannot be followed (points missing, or a line without end). */
function curveShape(g: SketchGeometry, c: SketchCurve): Shape | null {
    const P = (id: string) => pointOf(g, id);
    switch (c.kind) {
        case 'line': {
            const [a, b] = [P(c.a), P(c.b)];
            return a && b && !c.endless ? { kind: 'line', a, b } : null;
        }
        case 'circle': {
            const centre = P(c.center);
            return centre && c.radius > 0 ? { kind: 'circle', c: centre, r: c.radius } : null;
        }
        case 'arc': {
            const [centre, s, e] = [P(c.center), P(c.start), P(c.end)];
            if (!centre || !s || !e) {
                return null;
            }
            const from = Math.atan2(s[1] - centre[1], s[0] - centre[0]);
            return { kind: 'circle', c: centre, r: dist(centre, s), from, sweep: norm(Math.atan2(e[1] - centre[1], e[0] - centre[0]) - from) || TAU };
        }
        case 'ellipse':
        case 'ellipseArc': {
            const [centre, major, minor] = [P(c.center), P(c.major), P(c.minor)];
            if (!centre || !major || !minor) {
                return null;
            }
            const e = ellipseAxes(centre, major, dist(centre, minor));
            if (c.kind === 'ellipse') {
                return { kind: 'ellipse', e };
            }
            const [s, f] = [P(c.start), P(c.end)];
            if (!s || !f) {
                return null;
            }
            const from = ellipseParam(e, s);
            return { kind: 'ellipse', e, from, sweep: norm(ellipseParam(e, f) - from) || TAU };
        }
        case 'parabola': {
            const [f, v, s, e] = [P(c.focus), P(c.vertex), P(c.start), P(c.end)];
            const apex = f && v && s && e ? parabolaApex(f, v, s, e) : null;
            return apex ? { kind: 'conic', p0: s!, p1: apex, p2: e!, w: 1 } : null;
        }
        case 'conic': {
            const [s, e, apex] = [P(c.start), P(c.end), P(c.apex)];
            return s && e && apex ? { kind: 'conic', p0: s, p1: apex, p2: e, w: conicWeight(c.rho) } : null;
        }
        case 'spline': {
            const pts = c.points.map(P);
            if (pts.some((p) => !p) || pts.length < 2) {
                return null;
            }
            const closed = c.points.length > 2 && c.points[0] === c.points[c.points.length - 1];
            return splineGeom(pts as P2[], closed, splineShape(g, c, pts.length, closed));
        }
        case 'styleSpline': {
            const pts = c.points.map(P);
            if (pts.some((p) => !p) || pts.length < 2) {
                return null;
            }
            const poles = pts as P2[];
            const degree = c.degree && poles.length > c.degree ? c.degree : poles.length - 1;
            const knots = degree < poles.length - 1 && c.knots?.length === poles.length - degree - 1 ? c.knots : undefined;
            if (c.weights?.length === poles.length && c.weights.some((w) => w !== 1)) {
                const weights = c.weights;
                return { kind: 'fn', at: (t) => nurbsAt(poles, degree, t, knots, weights) };
            }
            return bsplineGeom(poles, degree, knots);
        }
    }
}

// ---- Profiles (sketches written without the sketcher's geometry) ---------------------------------------------

/** Centre of the circle through three points, or null when they are in line. */
function centreThrough(a: P2, m: P2, b: P2): P2 | null {
    const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
    if (Math.abs(d) < 1e-12) {
        return null;
    }
    const sq = (p: P2) => p[0] * p[0] + p[1] * p[1];
    return [
        (sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d,
        (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d,
    ];
}

/** A path segment from `from` as a shape. */
function segmentShapeOf(from: P2, s: SketchSegment): Shape | null {
    switch (s.kind) {
        case 'line':
            return { kind: 'line', a: from, b: s.to };
        case 'arc': {
            const c = centreThrough(from, s.through, s.to);
            if (!c) {
                return { kind: 'line', a: from, b: s.to };
            }
            const ang = (p: P2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
            const start = ang(from);
            const sweep = norm(ang(s.to) - start) || TAU;
            // Clockwise when the middle point is not on the counter-clockwise way round.
            return norm(ang(s.through) - start) > sweep
                ? { kind: 'circle', c, r: dist(c, from), from: start, sweep: sweep - TAU }
                : { kind: 'circle', c, r: dist(c, from), from: start, sweep };
        }
        case 'ellipse': {
            const e = ellipseAxes(s.center, s.major, s.minor);
            const { start, sweep } = ellipseSweep(e, from, s.to, s.ccw !== false);
            return { kind: 'ellipse', e, from: start, sweep };
        }
        case 'spline': {
            const closed = dist(from, s.to) < 1e-9;
            return splineGeom([from, ...s.through, ...(closed ? [] : [s.to])], closed, segmentShape(s));
        }
        case 'bspline': {
            const poles = [from, ...s.poles, s.to];
            const weights = s.weights;
            return weights?.length === poles.length && weights.some((w) => w !== 1)
                ? { kind: 'fn', at: (t) => nurbsAt(poles, s.degree, t, s.knots, weights) }
                : bsplineGeom(poles, s.degree, s.knots);
        }
        case 'conic':
            return { kind: 'conic', p0: from, p1: s.apex, p2: s.to, w: conicWeight(s.rho) };
    }
}

/** A profile's curves as shapes: path segments as they are, the other kinds by their pieces (as the kernel builds them). */
function profileShapes(profile: SketchProfile, open: boolean): Shape[] {
    if (profile.kind === 'path') {
        const out: Shape[] = [];
        let at = profile.start;
        for (const s of profile.segments ?? []) {
            if (dist(at, s.to) > 1e-9 || s.kind === 'spline') {
                const shape = segmentShapeOf(at, s);
                if (shape) {
                    out.push(shape);
                }
            }
            at = s.to;
        }
        if (!open && dist(at, profile.start) > 1e-9) {
            out.push({ kind: 'line', a: at, b: profile.start });
        }
        return out;
    }
    return profilePieces(profile).flatMap((p): Shape[] => {
        switch (p.kind) {
            case 'line':
                return [{ kind: 'line', a: p.from, b: p.to }];
            case 'arc':
                return [segmentShapeOf(p.from, { kind: 'arc', to: p.to, through: p.through })!];
            case 'circle':
                return [{ kind: 'circle', c: p.centre, r: p.radius }];
            case 'ellipse':
                return [{ kind: 'ellipse', e: p.e }];
            default:
                return [];
        }
    });
}

// ---- Sampling ---------------------------------------------------------------------------------------------------

/** A shape as points within the tolerance, mapped by `place` (sketch u, v to machining coordinates). */
function sampleShape(shape: Shape, place: (p: P2) => Vec3, tolerance: number): Vec3[] {
    if (shape.kind === 'fn') {
        return sampleCurve((t) => place(shape.at(t)), 0, 1, tolerance);
    }
    if (shape.kind === 'line') {
        return [place(shape.a), place(shape.b)];
    }
    const { t0, t1 } = domainOf(shape);
    if (shape.kind === 'circle') {
        const n = arcSteps(shape.r, t1 - t0, tolerance);
        return Array.from({ length: n + 1 }, (_, i) => place(pointAt(shape, t0 + ((t1 - t0) * i) / n)));
    }
    return sampleCurve((t) => place(pointAt(shape, t)), t0, t1, tolerance);
}

const onFrame = (f: SketchFrame, [u, v]: P2): Vec3 => [
    f.origin[0] + f.u[0] * u + f.v[0] * v, f.origin[1] + f.u[1] * u + f.v[1] * v, f.origin[2] + f.u[2] * u + f.v[2] * v,
];

/** A part point in machining coordinates. */
const machine = (f: Frame, p: Vec3): Vec3 => {
    const rel: Vec3 = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
    const dot = (a: Vec3) => a[0] * rel[0] + a[1] * rel[1] + a[2] * rel[2];
    return [dot(f.x), dot(f.y), dot(f.z)];
};

/**
 * The curves of the chosen sketch steps (by id) as pieces in machining coordinates, ready to be joined end to end
 * (chains.ts joinPieces). Construction geometry is left out. A sketch without the sketcher's geometry gives its
 * profiles and open chains. A sketch that is gone or cannot be placed goes into `problems`.
 */
export function sketchPieces(features: readonly Feature[], ids: readonly string[], frame: Frame, tolerance: number): { pieces: Vec3[][]; problems: string[] } {
    const tol = Number.isFinite(tolerance) && tolerance > 1e-7 ? tolerance : 1e-7;
    const pieces: Vec3[][] = [];
    const problems: string[] = [];
    ids.forEach((id, i) => {
        const index = features.findIndex((f) => f.id === id && f.op === 'sketch');
        const sketch = index >= 0 ? resolvedSketch(features, index) : null;
        if (!sketch) {
            problems.push(`Sketch ${i + 1} of the chosen sketches is no longer in the part`);
            return;
        }
        const name = features[index].name ?? `Sketch ${i + 1}`;
        let sketchFrame: SketchFrame;
        try {
            sketchFrame = sketchFrameOf(sketch, features.slice(0, index));
        } catch {
            problems.push(`${name}: the plane it is drawn on could not be found`);
            return;
        }
        const place = (p: P2) => machine(frame, onFrame(sketchFrame, p));
        const shapes = sketch.geometry
            ? sketch.geometry.curves.filter((c) => !c.construction).map((c) => curveShape(sketch.geometry!, c)).filter((s): s is Shape => !!s)
            : [...(sketch.profiles ?? []).flatMap((p) => profileShapes(p, false)), ...(sketch.open ?? []).flatMap((p) => profileShapes(p, true))];
        if (!shapes.length) {
            problems.push(`${name} has no lines to follow`);
            return;
        }
        for (const shape of shapes) {
            pieces.push(sampleShape(shape, place, tol));
        }
    });
    return { pieces, problems };
}

/**
 * The closed outlines of one sketch step on its own plane (u, v), with the plane, for stock extruded from a sketch.
 * An open line, or a sketch that is gone, is refused in plain words.
 */
export function sketchOutlines(features: readonly Feature[], id: string, tolerance: number): { loops: [number, number][][]; plane: SketchFrame } {
    const index = features.findIndex((f) => f.id === id && f.op === 'sketch');
    const sketch = index >= 0 ? resolvedSketch(features, index) : null;
    if (!sketch) {
        throw new Error('The stock sketch is no longer in the part');
    }
    let plane: SketchFrame;
    try {
        plane = sketchFrameOf(sketch, features.slice(0, index));
    } catch {
        throw new Error('The plane the stock sketch is drawn on could not be found');
    }
    const own: Frame = { origin: plane.origin, x: plane.u, y: plane.v, z: plane.normal };
    const drawn = sketchPieces(features, [id], own, tolerance);
    if (drawn.problems.length) {
        throw new Error(`Stock sketch: ${drawn.problems.join('. ')}`);
    }
    const chains = joinPieces(drawn.pieces);
    if (!chains.length || chains.some((c) => !c.closed)) {
        throw new Error('The stock sketch has an open line: only closed outlines can be extruded into stock');
    }
    return { loops: chains.map((c) => c.points.map((q): [number, number] => [q[0], q[1]])), plane };
}
