// Exact measurements on the B-rep, for the measure tool: faces, edges, vertices and points of parts, each found on its
// part's body (refs.ts), moved to where its component copy sits, then sized and measured against each other with
// OpenCascade (BRepExtrema for the minimum distance). Kernel only; the worker runs it.

import { getOC, localGC, makeVertex, measureArea, measureLength, type Edge, type Face, type Shape3D, type Vertex } from 'replicad';
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Vec3 } from '@jarvis/core';
import { faceGeometry } from './mateEntities.js';
import { resolveEdges, resolveFaces, resolveVertex } from './refs.js';

/** One item to measure, in its part's own frame. */
export type MeasureRef =
    | { kind: 'face'; at: Vec3; normal?: Vec3 }
    | { kind: 'edge'; at: Vec3 }
    | { kind: 'vertex'; at: Vec3 }
    | { kind: 'point'; at: Vec3 };

export type MeasuredItem =
    | { kind: 'face'; surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'other'; area: number; normal?: Vec3; radius?: number;
        axis?: { point: Vec3; direction: Vec3 }; centre?: Vec3 }
    | { kind: 'edge'; curve: 'line' | 'circle' | 'other'; length: number; start?: Vec3; end?: Vec3; radius?: number; centre?: Vec3; normal?: Vec3 }
    | { kind: 'vertex' | 'point'; point: Vec3 }
    | { kind: 'error'; error: string };

export interface MeasuredPair {
    minimum: { distance: number; from: Vec3; to: Vec3; delta: Vec3 } | null;
    /** Both circles, cylinders or spheres: between their centres (axes: the closest points of the two axes). */
    centres?: { distance: number; delta: Vec3 };
    angle?: { degrees: number; between: 'lines' | 'planes' | 'line and plane' };
    planeDistance?: number;
}

export interface MeasureExactResult {
    items: MeasuredItem[];
    pair?: MeasuredPair;
    totals?: { length?: number; area?: number };
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
    const l = len(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};
const clean = (v: Vec3): Vec3 => v.map((c) => (Math.abs(c) < 1e-12 ? 0 : c)) as Vec3;
type Pnt = { X(): number; Y(): number; Z(): number };
const xyz = (p: Pnt): Vec3 => [p.X(), p.Y(), p.Z()];

/** Moves a sub-shape by a rigid placement (16 numbers, column by column as three.js keeps them). The input is consumed. */
export function placeShape<T extends Face | Edge | Vertex>(shape: T, matrix: readonly number[] | null): T {
    if (!matrix) {
        return shape;
    }
    const m = new Matrix4().fromArray(matrix as number[]);
    const position = new Vector3();
    const rotation = new Quaternion();
    m.decompose(position, rotation, new Vector3());
    let out = shape as unknown as { rotate(a: number, c: Vec3, d: Vec3): unknown; translate(v: Vec3): unknown };
    // q and -q are the same turn: take w >= 0, so the angle is 0..180 degrees about (x, y, z).
    const q = rotation.w < 0 ? [-rotation.x, -rotation.y, -rotation.z, -rotation.w] : [rotation.x, rotation.y, rotation.z, rotation.w];
    const angle = 2 * Math.acos(Math.min(1, q[3]));
    if (angle > 1e-12) {
        const s = Math.sqrt(Math.max(0, 1 - q[3] * q[3])) || 1;
        out = out.rotate((angle * 180) / Math.PI, [0, 0, 0], [q[0] / s, q[1] / s, q[2] / s]) as typeof out;
    }
    if (position.lengthSq() > 0) {
        out = out.translate([position.x, position.y, position.z]) as typeof out;
    }
    return out as unknown as T;
}

/** The sub-shape a reference names on a body. */
function resolve(shape: Shape3D, ref: MeasureRef): Face | Edge | Vertex {
    if (ref.kind === 'face') {
        return resolveFaces(shape, [{ at: ref.at, ...(ref.normal ? { normal: ref.normal } : {}) }])[0].clone() as Face;
    }
    if (ref.kind === 'edge') {
        return resolveEdges(shape, [ref.at])[0].clone() as Edge;
    }
    if (ref.kind === 'vertex') {
        return resolveVertex(shape, ref.at);
    }
    return makeVertex(ref.at);
}

function circleOf(edge: Edge): { centre: Vec3; radius: number; normal: Vec3 } | null {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const circle = r(r(new oc.BRepAdaptor_Curve(edge.wrapped)).Circle());
        const axis = r(circle.Axis());
        return { centre: xyz(r(circle.Location())), radius: circle.Radius(), normal: clean(xyz(r(axis.Direction()))) };
    } catch {
        return null;
    } finally {
        gc();
    }
}

function describe(sub: Face | Edge | Vertex, ref: MeasureRef, at: Vec3): MeasuredItem {
    if (ref.kind === 'vertex' || ref.kind === 'point') {
        return { kind: ref.kind, point: clean((sub as Vertex).asTuple() as Vec3) };
    }
    if (ref.kind === 'edge') {
        const edge = sub as Edge;
        const length = measureLength(edge);
        const type = edge.geomType;
        if (type === 'LINE') {
            const start = xyzOf(edge.startPoint);
            const end = xyzOf(edge.endPoint);
            return { kind: 'edge', curve: 'line', length, start, end };
        }
        const circle = type === 'CIRCLE' ? circleOf(edge) : null;
        if (circle) {
            return { kind: 'edge', curve: 'circle', length, ...circle };
        }
        return { kind: 'edge', curve: 'other', length };
    }
    const face = sub as Face;
    const area = measureArea(face);
    const geom = faceGeometry(face, at);
    if (geom.type === 'plane') {
        return { kind: 'face', surface: 'plane', area, normal: geom.normal };
    }
    if (geom.type === 'cylinder') {
        return { kind: 'face', surface: 'cylinder', area, radius: geom.radius, axis: { point: geom.point, direction: geom.direction } };
    }
    if (geom.type === 'cone') {
        return { kind: 'face', surface: 'cone', area, axis: { point: geom.apex, direction: geom.direction } };
    }
    if (geom.type === 'sphere') {
        return { kind: 'face', surface: 'sphere', area, radius: geom.radius, centre: geom.centre };
    }
    return { kind: 'face', surface: 'other', area };
}

function xyzOf(p: { x: number; y: number; z: number; delete?: () => void }): Vec3 {
    const out: Vec3 = [p.x, p.y, p.z];
    p.delete?.();
    return clean(out);
}

/** Exact minimum distance between two shapes and the closest points. */
function minimum(a: { wrapped: unknown }, b: { wrapped: unknown }): MeasuredPair['minimum'] {
    const oc = getOC();
    const tool = new oc.BRepExtrema_DistShapeShape();
    try {
        tool.LoadS1(a.wrapped as Parameters<typeof tool.LoadS1>[0]);
        tool.LoadS2(b.wrapped as Parameters<typeof tool.LoadS2>[0]);
        if (!tool.Perform() || !tool.IsDone() || tool.NbSolution() < 1) {
            return null;
        }
        const p1 = tool.PointOnShape1(1);
        const p2 = tool.PointOnShape2(1);
        const from = xyz(p1);
        const to = xyz(p2);
        p1.delete();
        p2.delete();
        return { distance: tool.Value(), from, to, delta: clean(sub(to, from)) };
    } finally {
        tool.delete();
    }
}

const lineAngle = (a: Vec3, b: Vec3): number => {
    const c = Math.min(1, Math.abs(dot(unit(a), unit(b))));
    return (Math.acos(c) * 180) / Math.PI;
};

/** A point standing for an item's centre: a circle's or sphere's centre (cylinder axes are lines, handled apart). */
function centreOf(item: MeasuredItem): Vec3 | null {
    if (item.kind === 'edge' && item.curve === 'circle') return item.centre!;
    if (item.kind === 'face' && item.surface === 'sphere') return item.centre!;
    if (item.kind === 'vertex' || item.kind === 'point') return item.point;
    return null;
}

function pairOf(a: MeasuredItem, b: MeasuredItem, sa: { wrapped: unknown }, sb: { wrapped: unknown }): MeasuredPair {
    const out: MeasuredPair = { minimum: minimum(sa, sb) };
    const [ca, cb] = [centreOf(a), centreOf(b)];
    const round = (x: MeasuredItem) => (x.kind === 'edge' && x.curve === 'circle') || (x.kind === 'face' && (x.surface === 'cylinder' || x.surface === 'sphere'));
    if (ca && cb && (round(a) || round(b))) {
        const delta = clean(sub(cb, ca));
        out.centres = { distance: len(delta), delta };
    }
    const line = (x: MeasuredItem): Vec3 | null => (x.kind === 'edge' && x.curve === 'line' ? sub(x.end!, x.start!)
        : x.kind === 'face' && x.surface === 'cylinder' ? x.axis!.direction : null);
    const plane = (x: MeasuredItem): Vec3 | null => (x.kind === 'face' && x.surface === 'plane' ? x.normal! : null);
    const [la, lb, pa, pb] = [line(a), line(b), plane(a), plane(b)];
    if (la && lb) {
        out.angle = { degrees: lineAngle(la, lb), between: 'lines' };
    } else if (pa && pb) {
        out.angle = { degrees: lineAngle(pa, pb), between: 'planes' };
        if (out.angle.degrees < 0.05 && out.minimum) {
            // Parallel planes: the gap between them, also where the faces do not face each other.
            const pointA = out.minimum.from;
            out.planeDistance = Math.abs(dot(sub(out.minimum.to, pointA), unit(pa)));
        }
    } else if ((la && pb) || (lb && pa)) {
        out.angle = { degrees: 90 - lineAngle((la ?? lb)!, (pb ?? pa)!), between: 'line and plane' };
    }
    return out;
}

/**
 * Measures items of built parts: `items[i]` names a shape in `shapes` (by index), the placement of the copy it is on
 * (null: as built) and what was picked. One or two items give sizes and the distance and angle between them; more give
 * totals of length and area as well.
 */
export function measureExact(shapes: (Shape3D | null)[], items: { shape: number; matrix: number[] | null; ref: MeasureRef }[]): MeasureExactResult {
    const placed: ({ sub: Face | Edge | Vertex; item: MeasuredItem } | { sub: null; item: MeasuredItem })[] = items.map(({ shape, matrix, ref }) => {
        const body = shapes[shape];
        if (!body) {
            return { sub: null, item: { kind: 'error', error: 'the part has no solid body to measure' } };
        }
        try {
            const found = placeShape(resolve(body, ref), matrix);
            const at = matrix ? new Vector3(...ref.at).applyMatrix4(new Matrix4().fromArray(matrix)).toArray() as Vec3 : ref.at;
            return { sub: found, item: describe(found, ref, at) };
        } catch (error) {
            return { sub: null, item: { kind: 'error', error: error instanceof Error ? error.message : String(error) } };
        }
    });
    const result: MeasureExactResult = { items: placed.map((p) => p.item) };
    try {
        if (placed.length === 2 && placed[0].sub && placed[1].sub) {
            result.pair = pairOf(placed[0].item, placed[1].item, placed[0].sub, placed[1].sub);
        }
        if (placed.length > 2) {
            const edges = result.items.filter((i): i is Extract<MeasuredItem, { kind: 'edge' }> => i.kind === 'edge');
            const faces = result.items.filter((i): i is Extract<MeasuredItem, { kind: 'face' }> => i.kind === 'face');
            result.totals = {
                ...(edges.length ? { length: edges.reduce((t, e) => t + e.length, 0) } : {}),
                ...(faces.length ? { area: faces.reduce((t, f) => t + f.area, 0) } : {}),
            };
        }
    } finally {
        placed.forEach((p) => p.sub?.delete());
    }
    return result;
}
