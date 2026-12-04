// A drawing view's geometry (2D drawings, @jarvis/core/drawing): the solids projected onto the view's plane with
// OpenCascade's exact hidden-line removal (HLRBRep_Algo), each edge kept visible or hidden, sharp, tangent or
// silhouette; lines and circular arcs exact, other curves as polylines. Section views cut the solids first and also
// give the cut faces' outlines for hatching. Kernel only.

import { cast, getOC, localGC, makeCompound, type AnyShape, type Edge, type Shape3D } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import type { ViewFrame, ViewProjection } from '@jarvis/core/drawing';
import type { GeoEdge, GeoShape, ViewGeometry } from '@jarvis/core/drawingCompose';
import { placeShape } from './measureExact.js';
import { draftHiddenLines, exactHlrIsSlow } from './draftHlr.js';

type P2 = [number, number];


const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const TAU = Math.PI * 2;
const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

type Pnt = { X(): number; Y(): number; Z(): number; delete?: () => void };
const xyz = (p: Pnt): Vec3 => [p.X(), p.Y(), p.Z()];

function pointAt(edge: Edge, t: number): Vec3 {
    const v = edge.pointAt(t);
    const out: Vec3 = [v.x, v.y, v.z];
    v.delete();
    return out;
}

function circleOf(edge: Edge): { centre: Vec3; radius: number; normal: Vec3 } | null {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const circle = r(r(new oc.BRepAdaptor_Curve(edge.wrapped)).Circle());
        const axis = r(circle.Axis());
        return { centre: xyz(r(circle.Location())), radius: circle.Radius(), normal: xyz(r(axis.Direction())) };
    } catch {
        return null;
    } finally {
        gc();
    }
}

function edgesOf(shape: unknown): Edge[] {
    const oc = getOC();
    const s = shape as { IsNull(): boolean };
    if (!s || s.IsNull()) {
        return [];
    }
    const out: Edge[] = [];
    const ex = new oc.TopExp_Explorer(shape as never, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    for (; ex.More(); ex.Next()) {
        out.push(cast(oc.TopoDS.Edge(ex.Current())) as Edge);
    }
    ex.delete();
    return out;
}

/** An edge lying in a plane, as a 2D shape through `flat` (lines and circles exact, other curves sampled). */
function edgeShape(edge: Edge, flat: (p: Vec3) => P2, sampleCount: number): GeoShape | null {
    const type = edge.geomType;
    const a = pointAt(edge, 0);
    const b = pointAt(edge, 1);
    if (type === 'LINE') {
        const pa = flat(a);
        const pb = flat(b);
        return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) < 1e-9 ? null : { t: 'line', a: pa, b: pb };
    }
    if (type === 'CIRCLE') {
        const c = circleOf(edge);
        if (c) {
            const centre = flat(c.centre);
            const pa = flat(a);
            const pb = flat(b);
            // A circle seen face on stays a circle; seen at an angle it is an ellipse and is sampled below.
            const ra = Math.hypot(pa[0] - centre[0], pa[1] - centre[1]);
            const pm = flat(pointAt(edge, 0.5));
            const rm = Math.hypot(pm[0] - centre[0], pm[1] - centre[1]);
            if (Math.abs(ra - c.radius) < 1e-6 * Math.max(1, c.radius) && Math.abs(rm - c.radius) < 1e-6 * Math.max(1, c.radius)) {
                if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-7) {
                    return { t: 'circle', c: centre, r: c.radius };
                }
                const sa = Math.atan2(pa[1] - centre[1], pa[0] - centre[0]);
                const sm = Math.atan2(pm[1] - centre[1], pm[0] - centre[0]);
                const sb = Math.atan2(pb[1] - centre[1], pb[0] - centre[0]);
                const ccw = wrap(sm - sa) < wrap(sb - sa);
                const [s0, s1] = ccw ? [sa, sb] : [sb, sa];
                return { t: 'arc', c: centre, r: c.radius, a0: s0, a1: s0 + wrap(s1 - s0) };
            }
        }
    }
    const pts: P2[] = [];
    for (let i = 0; i <= sampleCount; i++) {
        pts.push(flat(pointAt(edge, i / sampleCount)));
    }
    return { t: 'poly', pts };
}

/** How finely a curved edge is sampled: by its length on the view, between 12 and 96 points. */
function samplesFor(edge: Edge): number {
    try {
        const l = (edge as unknown as { length: number }).length;
        return Math.max(12, Math.min(96, Math.ceil(l / 0.5)));
    } catch {
        return 48;
    }
}

interface Placed {
    shape: Shape3D;
    matrix: number[] | null;
}

function boxOf(shape: AnyShape): { lo: Vec3; hi: Vec3 } {
    const bb = (shape as unknown as { boundingBox: { bounds: [Vec3, Vec3] } }).boundingBox;
    const [lo, hi] = bb.bounds;
    return { lo, hi };
}

/** A box solid with axes `u`, `s` and u×s, from corner offsets along each (model frame). */
function orientedBox(origin: Vec3, u: Vec3, s: Vec3, range: [[number, number], [number, number], [number, number]]): Shape3D {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const w = unit(cross(u, s));
        const corner = add(add(add(origin, scale(u, range[0][0])), scale(s, range[1][0])), scale(w, range[2][0]));
        const ax = r(new oc.gp_Ax2(r(new oc.gp_Pnt(...corner)), r(new oc.gp_Dir(...w)), r(new oc.gp_Dir(...u))));
        const maker = r(new oc.BRepPrimAPI_MakeBox(ax, range[0][1] - range[0][0], range[1][1] - range[1][0], range[2][1] - range[2][0]));
        return cast(maker.Solid()) as Shape3D;
    } finally {
        gc();
    }
}

/** The faces of `shape` lying in the plane through `origin` square to `normal`. */
function facesInPlane(shape: AnyShape, origin: Vec3, normal: Vec3, tol: number): unknown[] {
    const out: unknown[] = [];
    for (const face of (shape as unknown as { faces: { geomType: string; wrapped: unknown; normalAt(): { x: number; y: number; z: number; delete(): void }; center: { x: number; y: number; z: number; delete?: () => void } }[] }).faces) {
        if (face.geomType !== 'PLANE') {
            continue;
        }
        const nv = face.normalAt();
        const n: Vec3 = [nv.x, nv.y, nv.z];
        nv.delete();
        if (Math.abs(Math.abs(dot(n, normal)) - 1) > 1e-6) {
            continue;
        }
        const c = face.center;
        const p: Vec3 = [c.x, c.y, c.z];
        c.delete?.();
        if (Math.abs(dot([p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]], normal)) <= tol) {
            out.push(face.wrapped);
        }
    }
    return out;
}

/** Joins edge pieces end to end into closed loops (pieces that close nothing are left out). */
export function chainLoops(pieces: P2[][], tol = 1e-5): P2[][] {
    const left = pieces.filter((p) => p.length > 1).map((p) => [...p]);
    const loops: P2[][] = [];
    const same = (a: P2, b: P2) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
    while (left.length) {
        const loop = left.shift()!;
        let grown = true;
        while (grown && !same(loop[0], loop[loop.length - 1])) {
            grown = false;
            const end = loop[loop.length - 1];
            for (let i = 0; i < left.length; i++) {
                const p = left[i];
                if (same(p[0], end)) {
                    loop.push(...p.slice(1));
                } else if (same(p[p.length - 1], end)) {
                    loop.push(...p.slice(0, -1).reverse());
                } else {
                    continue;
                }
                left.splice(i, 1);
                grown = true;
                break;
            }
        }
        if (same(loop[0], loop[loop.length - 1]) && loop.length > 3) {
            loops.push(loop.slice(0, -1));
        }
    }
    return loops;
}

/** Projects placed solids for a drawing view. `section` cuts them first (see ViewProjection). */
/** OpenCascade's exact hidden-line removal: lines and arcs exact, other curves sampled. */
function exactHiddenLines(model: AnyShape, frame: ViewFrame): GeoEdge[] {
    const oc = getOC();
    const [r, gc] = localGC();
    const edges: GeoEdge[] = [];
    try {
        const algo = r(new oc.HLRBRep_Algo());
        algo.Add(model.wrapped, 0);
        const ax = r(new oc.gp_Ax2(r(new oc.gp_Pnt(0, 0, 0)), r(new oc.gp_Dir(...frame.d)), r(new oc.gp_Dir(...frame.x))));
        const projector = r(new oc.HLRAlgo_Projector(ax));
        algo.Projector(projector);
        algo.Update();
        algo.Hide();
        const hlr = r(new oc.HLRBRep_HLRToShape(algo));
        const groups: [unknown, boolean, GeoEdge['cls']][] = [
            [hlr.VCompound(), true, 'sharp'],
            [hlr.Rg1LineVCompound(), true, 'smooth'],
            [hlr.OutLineVCompound(), true, 'outline'],
            [hlr.HCompound(), false, 'sharp'],
            [hlr.Rg1LineHCompound(), false, 'smooth'],
            [hlr.OutLineHCompound(), false, 'outline'],
        ];
        // The projected edges lie in the projector's plane: their x and y are the view coordinates.
        const planar = (p: Vec3): P2 => [r6(p[0]), r6(p[1])];
        for (const [compound, vis, cls] of groups) {
            for (const edge of edgesOf(compound)) {
                oc.BRepLib.BuildCurves3d(edge.wrapped as never);
                const shape = edgeShape(edge, planar, samplesFor(edge));
                if (shape) {
                    edges.push({ vis, cls, s: shape });
                }
            }
        }
    } finally {
        gc();
    }
    return edges;
}

/** Per placed item, whether exact hidden lines would be slow on it; remembered per shape (instances share it). */
const slowness = new WeakMap<object, boolean>();
function slowShapes(items: Placed[]): boolean[] {
    return items.map(({ shape }) => {
        const key = shape as unknown as object;
        let slow = slowness.get(key);
        if (slow === undefined) {
            slow = exactHlrIsSlow(shape as unknown as AnyShape);
            slowness.set(key, slow);
        }
        return slow;
    });
}

export function projectDrawingView(items: Placed[], projection: Pick<ViewProjection, 'frame' | 'section' | 'quality'>): ViewGeometry {
    const frame: ViewFrame = projection.frame;
    const placed = items.map(({ shape, matrix }) => placeShape(shape.clone() as never, matrix) as unknown as Shape3D);
    if (!placed.length) {
        return { edges: [], points: [], circles: [], cut: [], box: null, error: 'There is no solid to show in this view.' };
    }
    let model: AnyShape = placed.length === 1 ? placed[0] : makeCompound(placed);
    const flat = (p: Vec3): P2 => [r6(dot(p, frame.x)), r6(dot(p, frame.y))];
    let cutLoops: P2[][] = [];
    const section = projection.section;
    if (section) {
        const { lo, hi } = boxOf(model);
        const L = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 2 + 10;
        const s = unit(section.sight);
        // The cutting line's direction: given for partial sections, else any direction square to the sight.
        const across: Vec3 = Math.abs(s[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const u = section.along ? unit(section.along.dir) : unit(cross(cross(s, across), s));
        const uRange: [number, number] = section.along ? [section.along.from, section.along.to] : [-L * 2, L * 2];
        // Everything between the viewer and the cutting plane goes (and beyond the depth, when there is one).
        const removal = orientedBox(section.origin, u, s, [uRange, [-L * 2, 0], [-L * 2, L * 2]]);
        let cut = (model as Shape3D).cut(removal);
        if (section.depth != null && section.depth > 0) {
            const beyond = orientedBox(section.origin, u, s, [[-L * 2, L * 2], [section.depth, L * 2], [-L * 2, L * 2]]);
            cut = cut.cut(beyond);
        }
        model = cut;
        const tol = Math.max(1e-5, L * 1e-7);
        const faces = facesInPlane(model, section.origin, s, tol);
        const pieces: P2[][] = [];
        for (const face of faces) {
            for (const edge of edgesOf(face)) {
                const shape = edgeShape(edge, flat, samplesFor(edge));
                if (!shape) continue;
                if (shape.t === 'line') pieces.push([shape.a, shape.b]);
                else if (shape.t === 'poly') pieces.push(shape.pts);
                else {
                    const [a0, a1] = shape.t === 'circle' ? [0, TAU] : [shape.a0, shape.a1];
                    const n = Math.max(8, Math.ceil(((a1 - a0) / TAU) * 96));
                    const pts: P2[] = [];
                    for (let i = 0; i <= n; i++) {
                        const a = a0 + ((a1 - a0) * i) / n;
                        pts.push([shape.c[0] + shape.r * Math.cos(a), shape.c[1] + shape.r * Math.sin(a)]);
                    }
                    pieces.push(pts);
                }
            }
        }
        cutLoops = chainLoops(pieces, Math.max(1e-5, L * 1e-6));
        if (section.slice) {
            // Slice section: only the cut faces are shown.
            model = faces.length ? makeCompound(faces.map((f) => cast(f as never))) : model;
        }
    }

    const oc = getOC();
    // Judged per part: a small threaded part makes the whole view slow, however large the rest is.
    const draft = projection.quality === 'draft' || (projection.quality !== 'high' && slowShapes(items).some(Boolean));
    const edges = draft ? draftHiddenLines(model, frame) : exactHiddenLines(model, frame);

    // Vertices and circles seen face on, with their model positions (dimensions snap to these).
    const points: ViewGeometry['points'] = [];
    const seen = new Set<string>();
    {
        const ex = new oc.TopExp_Explorer(model.wrapped as never, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
        for (; ex.More() && points.length < 20000; ex.Next()) {
            const pnt = oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(ex.Current())) as unknown as Pnt;
            const m = xyz(pnt);
            pnt.delete?.();
            const p = flat(m);
            const key = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
            const front = dot(m, frame.d);
            if (seen.has(key)) {
                // Keep the vertex nearest the viewer for points that project onto each other.
                const i = points.findIndex((q) => Math.abs(q.p[0] - p[0]) < 1e-5 && Math.abs(q.p[1] - p[1]) < 1e-5);
                if (i >= 0 && dot(points[i].m, frame.d) < front) {
                    points[i] = { p, m };
                }
                continue;
            }
            seen.add(key);
            points.push({ p, m });
        }
        ex.delete();
    }
    const circles: ViewGeometry['circles'] = [];
    for (const edge of edgesOf(model.wrapped)) {
        if (edge.geomType !== 'CIRCLE') {
            continue;
        }
        const c = circleOf(edge);
        if (!c || Math.abs(Math.abs(dot(unit(c.normal), frame.d)) - 1) > 1e-6) {
            continue;
        }
        const a = pointAt(edge, 0);
        const b = pointAt(edge, 1);
        const full = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-7;
        const p = flat(c.centre);
        if (circles.some((q) => Math.abs(q.c[0] - p[0]) < 1e-5 && Math.abs(q.c[1] - p[1]) < 1e-5 && Math.abs(q.r - c.radius) < 1e-6)) {
            continue;
        }
        circles.push({ c: p, r: r6(c.radius), m: c.centre, full });
    }

    let box: [P2, P2] | null = null;
    const grow = (p: P2) => {
        box = box ? [[Math.min(box[0][0], p[0]), Math.min(box[0][1], p[1])], [Math.max(box[1][0], p[0]), Math.max(box[1][1], p[1])]] : [p, p];
    };
    for (const e of edges) {
        const s = e.s;
        if (s.t === 'line') { grow(s.a); grow(s.b); }
        else if (s.t === 'poly') s.pts.forEach(grow);
        else if (s.t === 'circle') { grow([s.c[0] - s.r, s.c[1] - s.r]); grow([s.c[0] + s.r, s.c[1] + s.r]); }
        else {
            grow([s.c[0] + s.r * Math.cos(s.a0), s.c[1] + s.r * Math.sin(s.a0)]);
            grow([s.c[0] + s.r * Math.cos(s.a1), s.c[1] + s.r * Math.sin(s.a1)]);
            for (let k = Math.ceil(s.a0 / (Math.PI / 2)); k * (Math.PI / 2) <= s.a1; k++) {
                const a = k * (Math.PI / 2);
                grow([s.c[0] + s.r * Math.cos(a), s.c[1] + s.r * Math.sin(a)]);
            }
        }
    }
    return { edges, points, circles, cut: cutLoops, box };
}
