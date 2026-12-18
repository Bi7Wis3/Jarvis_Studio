// Where an extrude direction stops when its end condition names something: a vertex or an edge, a face or plane, at an
// offset from it, or a body. The picks are found again on the body as it is at the step (followRefs.ts), so the
// extrude follows changes made before it. Kernel only.

import {
    basicFaceExtrusion, cast, measureLength, getOC, localGC, makeCylinder, makeSphere, measureDistanceBetween, measureVolume, Vector,
    type Edge, type Face, type Shape3D,
} from 'replicad';
import type { ExtrudeStop, Feature, Vec3 } from '@jarvis/core';
import { resolvePlane, resolvePoint } from '@jarvis/core/reference';
import { Body, findEdge, findFace, findVertex } from './followRefs.js';
import { resolveEdges } from './refs.js';

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Heights this near (mm) along the extrusion are the same. */
const LEVEL = 1e-4;

export const END_NAMES: Record<string, string> = {
    upToVertex: 'Up to vertex or edge', upToSurface: 'Up to surface', offsetFromSurface: 'Offset from surface', upToBody: 'Up to body',
};

/** The extrusion the stop is for: its start, way and profile, in the part frame. */
export interface Run {
    origin: Vec3;
    u: Vec3;
    v: Vec3;
    normal: Vec3;
    /** Start along the normal, and which way it goes. */
    t0: number;
    sign: 1 | -1;
    /** The profile's outline points, in (u, v). */
    outline: [number, number][];
    /** Outward draft's widening per mm (tangent of the angle); 0 without. */
    widen: number;
    /** How far the body reaches ahead of the start. */
    reach: number;
}

export type Stop =
    /** Flat and level with the sketch: a plain depth. `t` along the normal. */
    | { kind: 'depth'; t: number }
    /** Extrude to `far`, then keep what lies before the surface (`trim`). */
    | { kind: 'trim'; far: number; trim: (prism: Shape3D) => Shape3D };

const heightOf = (run: Pick<Run, 'origin' | 'normal'>, p: Vec3): number => dot(sub(p, run.origin), run.normal);

function depthTo(run: Run, t: number, what: string): Stop {
    const ahead = run.sign * (t - run.t0);
    if (ahead < LEVEL) {
        throw new Error(`${what}: ${ahead > -LEVEL ? 'it is level with the start of the extrude' : 'it lies behind the sketch; reverse the direction'}`);
    }
    return { kind: 'depth', t };
}

/** Whether the piece has a flat face square to the extrusion at height `t`. */
function reaches(piece: Shape3D, run: Run, t: number): boolean {
    return piece.faces.some((face) => {
        if (face.geomType !== 'PLANE') {
            return false;
        }
        const n = face.normalAt();
        const c = face.center;
        const level = Math.abs(Math.abs(n.x * run.normal[0] + n.y * run.normal[1] + n.z * run.normal[2]) - 1) < 1e-7
            && Math.abs(heightOf(run, [c.x, c.y, c.z]) - t) < LEVEL;
        n.delete();
        c.delete();
        return level;
    });
}

const solidsOf = (shape: Shape3D): Shape3D[] => (shape.solids as Shape3D[]).filter((s) => Math.abs(measureVolume(s)) > 1e-9);

/**
 * The part of the prism from its start to the surface of `stop`, a solid that is everything past the surface, or
 * (`closed`) inside it: then the sketch may also start inside and go out to it.
 */
function trimAt(prism: Shape3D, stop: Shape3D, run: Run, far: number, what: string, closed: boolean): Shape3D {
    const before = solidsOf(prism.cut(stop)).filter((p) => reaches(p, run, run.t0));
    const inside = solidsOf(prism.intersect(stop)).filter((p) => reaches(p, run, run.t0));
    if (before.length && inside.length) {
        throw new Error(`${what}: the surface crosses the profile at the start of the extrude`);
    }
    if (!before.length && !closed) {
        throw new Error(`${what}: it lies behind the sketch, or the sketch starts inside it; reverse the direction or pick another`);
    }
    const kept = before.length ? before : inside;
    if (!kept.length || kept.some((p) => reaches(p, run, far))) {
        throw new Error(`${what}: the profile does not meet it everywhere; part of it would go past`);
    }
    return kept.slice(1).reduce((all, p) => all.fuse(p), kept[0]);
}

/** A flat surface, extended as far as the profile needs. `point` on it, unit `normal`. */
function upToPlane(run: Run, point: Vec3, normal: Vec3, what: string): Stop {
    const across = dot(run.normal, normal);
    if (Math.abs(across) < 1e-6) {
        throw new Error(`${what}: the surface runs along the direction of the extrude, so the extrude never reaches it`);
    }
    const at = (u: number, v: number): number => dot(sub(point, add(run.origin, add(scale(run.u, u), scale(run.v, v)))), normal) / across;
    if (Math.abs(Math.abs(across) - 1) < 1e-12 || Math.abs(Math.abs(across) - 1) < 1e-9) {
        return depthTo(run, at(0, 0), what);
    }
    const ahead = run.outline.map(([u, v]) => run.sign * (at(u, v) - run.t0));
    const [near, most] = [Math.min(...ahead), Math.max(...ahead)];
    if (most <= LEVEL) {
        throw new Error(`${what}: it lies behind the sketch; reverse the direction`);
    }
    if (near < -LEVEL) {
        throw new Error(`${what}: the surface crosses the profile at the start of the extrude`);
    }
    // An outward draft widens the profile on the way there.
    const steep = Math.hypot(dot(run.u, normal), dot(run.v, normal)) / Math.abs(across);
    if (steep * run.widen > 0.95) {
        throw new Error(`${what}: with this outward draft the walls never reach the surface; use a smaller angle`);
    }
    const length = most / (1 - steep * run.widen) + 1;
    const far = run.t0 + run.sign * length;
    const trim = (prism: Shape3D): Shape3D => {
        const box = prism.boundingBox;
        const [lo, hi] = box.bounds as [Vec3, Vec3];
        box.delete();
        const size = 2 * len(sub(hi, lo)) + 10;
        const centre = scale(add(lo, hi), 0.5);
        const on = add(centre, scale(normal, dot(sub(point, centre), normal)));
        const past = scale(normal, Math.sign(across) * run.sign);
        return trimAt(prism, slab(on, past, size), run, far, what, false);
    };
    return { kind: 'trim', far, trim };
}

/** A block with one face centred on `on`, reaching `size` to each side and `size` along unit `way`. */
export function slab(on: Vec3, way: Vec3, size: number): Shape3D {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const plane = r(new oc.gp_Pln(r(new oc.gp_Pnt(on[0], on[1], on[2])), r(new oc.gp_Dir(way[0], way[1], way[2]))));
        const face = cast(r(new oc.BRepBuilderAPI_MakeFace(plane, -size, size, -size, size)).Shape()) as Face;
        return basicFaceExtrusion(face, new Vector(scale(way, size))) as Shape3D;
    } finally {
        gc();
    }
}

function moved(face: Face, by: Vec3): Face {
    return face.clone().translate(by) as Face;
}

/** The face at `offset` along its own normal, as its own geometry (a free-form face). */
function offsetFace(face: Face, offset: number): Face | null {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const maker = r(new oc.BRepOffsetAPI_MakeOffsetShape());
        maker.PerformBySimple(face.wrapped, offset);
        if (!maker.IsDone()) {
            return null;
        }
        const faces = (cast(maker.Shape()) as Shape3D).faces;
        return faces.length === 1 ? faces[0] : null;
    } catch {
        return null;
    } finally {
        gc();
    }
}

/** A curved face: a whole cylinder or sphere when it is part of one, else the face itself, not extended. */
function upToCurved(run: Run, face: Face, stop: ExtrudeStop, what: string): Stop {
    const way = scale(run.normal, run.sign);
    const d = stop.offset ?? 0;
    // Short of the surface unless reversed.
    const short = stop.offsetReverse ? -d : d;
    const shift = stop.translateSurface && d ? scale(way, -short) : null;
    const [u, v] = run.outline[0];
    const start = add(run.origin, add(add(scale(run.u, u), scale(run.v, v)), scale(run.normal, run.t0)));
    const spread = Math.max(...run.outline.map((p) => Math.hypot(p[0] - u, p[1] - v)));
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const xyz = (p: { X(): number; Y(): number; Z(): number }): Vec3 => [p.X(), p.Y(), p.Z()];
        const round = (radius: number, outside: boolean): number => {
            const now = shift ? radius : radius + (outside ? short : -short);
            if (!(now > 1e-6)) {
                throw new Error(`${what}: the offset is larger than the radius of the surface`);
            }
            return now;
        };
        if (face.geomType === 'CYLINDRE') {
            const cylinder = r(r(new oc.BRepAdaptor_Surface(face.wrapped, false)).Cylinder());
            const axis = r(cylinder.Axis());
            const [point, direction] = [xyz(r(axis.Location())), xyz(r(axis.Direction()))];
            const rel = sub(start, point);
            const along = dot(rel, direction);
            const radius = round(cylinder.Radius(), len(sub(rel, scale(direction, along))) > cylinder.Radius());
            const length = Math.max(run.reach, 0) + 2 * radius + spread + 1;
            const far = run.t0 + run.sign * length;
            const half = 2 * (length + spread) * (1 + run.widen) + 10;
            const middle = add(add(point, scale(direction, along)), shift ?? [0, 0, 0]);
            const trim = (prism: Shape3D) => trimAt(prism, makeCylinder(radius, 2 * half, sub(middle, scale(direction, half)), direction) as Shape3D,
                run, far, what, true);
            return { kind: 'trim', far, trim };
        }
        if (face.geomType === 'SPHERE') {
            const sphere = r(r(new oc.BRepAdaptor_Surface(face.wrapped, false)).Sphere());
            const centre = xyz(r(sphere.Location()));
            const radius = round(sphere.Radius(), len(sub(start, centre)) > sphere.Radius());
            const far = run.t0 + run.sign * (Math.max(run.reach, 0) + 2 * radius + 1);
            const trim = (prism: Shape3D) => trimAt(prism, (makeSphere(radius) as Shape3D).translate(add(centre, shift ?? [0, 0, 0])) as Shape3D,
                run, far, what, true);
            return { kind: 'trim', far, trim };
        }
    } finally {
        gc();
    }
    // Everything past the face: the face swept along the extrusion.
    let target: Face = face;
    if (shift) {
        target = moved(face, shift);
    } else if (d) {
        const both = [offsetFace(face, d), offsetFace(face, -d)];
        if (!both[0] || !both[1]) {
            throw new Error(`${what}: this curved surface cannot be offset; tick Translate surface, or pick another`);
        }
        const height = (f: Face): number => {
            const c = f.center;
            const t = run.sign * heightOf(run, [c.x, c.y, c.z]);
            c.delete();
            return t;
        };
        const [lower, upper] = height(both[0]) <= height(both[1]) ? [both[0], both[1]] : [both[1], both[0]];
        target = stop.offsetReverse ? upper : lower;
    }
    const length = Math.max(run.reach, 0) + d + 1;
    const far = run.t0 + run.sign * length;
    const trim = (prism: Shape3D): Shape3D => {
        let past: Shape3D;
        try {
            past = basicFaceExtrusion(target, new Vector(scale(way, length + 1))) as Shape3D;
        } catch {
            throw new Error(`${what}: this surface cannot end an extrude in this direction`);
        }
        return trimAt(prism, past, run, far, `${what} (a free-form surface is not extended)`, false);
    };
    return { kind: 'trim', far, trim };
}

/**
 * Up to next with no face across the profile: the height of the nearest edge of the body, level with the sketch, that
 * runs along the walls of the straight `prism` (a profile drawn against the side of a block stops at the block's top
 * edge). Null when there is none, or when the body is already in the way before it.
 */
export function edgeAhead(prism: Shape3D, body: Shape3D, run: Pick<Run, 'origin' | 'normal' | 't0' | 'sign'>): number | null {
    const at = (edge: Edge, k: number): number => {
        const p = edge.pointAt(k);
        const t = dot(sub([p.x, p.y, p.z], run.origin), run.normal);
        p.delete();
        return t;
    };
    const oc = getOC();
    let best: number | null = null;
    for (const edge of body.edges) {
        const t = at(edge, 0);
        const ahead = run.sign * (t - run.t0);
        if (ahead < LEVEL || (best !== null && ahead >= run.sign * (best - run.t0) - LEVEL)
            || [0.13, 0.37, 0.5, 0.71, 1].some((k) => Math.abs(at(edge, k) - t) > LEVEL)) {
            continue;
        }
        // A line between two faces that carry on flat is not where anything ends.
        const sides = body.faces.filter((f) => f.edges.some((e) => e.isSame(edge)));
        if (sides.length === 2 && sides.every((f) => f.geomType === 'PLANE')) {
            const [a, b] = sides.map((f) => f.normalAt());
            const same = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z) > 1 - 1e-9;
            a.delete();
            b.delete();
            if (same) {
                continue;
            }
        }
        const [r, gc] = localGC();
        try {
            const common = r(new oc.BRepAlgoAPI_Common(edge.wrapped, prism.wrapped, r(new oc.Message_ProgressRange())));
            if (cast(common.Shape()).edges.reduce((sum, e) => sum + measureLength(e), 0) > 1e-3) {
                best = t;
            }
        } finally {
            gc();
        }
    }
    if (best === null) {
        return null;
    }
    const inTheWay = solidsOf(cutOff(prism, run, best).intersect(body)).reduce((sum, s) => sum + measureVolume(s), 0);
    return inTheWay > 1e-6 ? null : best;
}

/** The prism from its start to height `t`. */
export function cutOff(prism: Shape3D, run: Pick<Run, 'origin' | 'normal' | 'sign'>, t: number): Shape3D {
    const box = prism.boundingBox;
    const [lo, hi] = box.bounds as [Vec3, Vec3];
    box.delete();
    const centre = scale(add(lo, hi), 0.5);
    const on = add(centre, scale(run.normal, t - heightOf(run, centre)));
    return prism.cut(slab(on, scale(run.normal, run.sign), 2 * len(sub(hi, lo)) + 10));
}

/** Where the direction stops. `end` is one of END_NAMES; `features` are the steps before the extrude. */
export function resolveStop(end: string, stop: ExtrudeStop, run: Run, shape: Shape3D | null, features: Feature[]): Stop {
    const what = END_NAMES[end];
    const to = stop.to;
    if (!to) {
        throw new Error(`${what}: pick what it goes up to`);
    }
    const offset = end === 'offsetFromSurface' ? stop.offset ?? 0 : 0;
    if (!Number.isFinite(offset) || offset < 0) {
        throw new Error(`${what}: the offset must be 0 or more (Reverse offset puts it on the other side)`);
    }
    const body = (): Body => {
        if (!shape) {
            throw new Error(`${what}: there is no body yet to go up to; give a distance for the first extrude`);
        }
        return new Body(shape);
    };
    const gone = (thing: string): never => {
        throw new Error(`${what}: the picked ${thing} is no longer on the part; edit the step and pick it again`);
    };
    const flat = (point: Vec3, normal: Vec3): Stop => {
        const n = scale(normal, 1 / len(normal));
        const facing = Math.sign(dot(n, run.normal) * run.sign) || 1;
        const short = stop.offsetReverse ? -offset : offset;
        const by = stop.translateSurface ? scale(run.normal, -run.sign * short) : scale(n, -facing * short);
        return upToPlane(run, offset ? add(point, by) : point, n, what);
    };
    if (end === 'upToVertex') {
        if ('point' in to) {
            return depthTo(run, heightOf(run, resolvePoint(to.point, features, what)), what);
        }
        if ('vertex' in to) {
            return depthTo(run, heightOf(run, findVertex(body(), to) ?? gone('vertex')), what);
        }
        if ('edge' in to) {
            const b = body();
            const found = findEdge(b, to, null);
            let points: Vec3[];
            if (found?.type === 'line') {
                points = [found.a, found.b];
            } else if (found) {
                // Level when the circle lies flat: its centre and any two points of it are at one height.
                const tilt = Math.sqrt(Math.max(0, 1 - dot(found.normal, run.normal) ** 2));
                points = [found.centre, add(found.centre, scale(run.normal, tilt * found.radius))];
            } else {
                let edge;
                try {
                    [edge] = resolveEdges(b.shape, [to.edge]);
                } catch {
                    return gone('edge');
                }
                points = [0, 0.2, 0.4, 0.6, 0.8, 1].map((k) => {
                    const p = edge.pointAt(k);
                    const at: Vec3 = [p.x, p.y, p.z];
                    p.delete();
                    return at;
                });
            }
            const heights = points.map((p) => heightOf(run, p));
            if (Math.max(...heights) - Math.min(...heights) > LEVEL) {
                throw new Error(`${what}: the edge is not parallel to the sketch, so it gives no single depth; pick one of its ends instead`);
            }
            return depthTo(run, heights[0], what);
        }
        throw new Error(`${what}: pick a vertex, an edge or a reference point`);
    }
    if ('plane' in to && end !== 'upToBody') {
        const plane = resolvePlane(to.plane, features, what);
        return flat(plane.origin, plane.normal);
    }
    if (!('face' in to)) {
        throw new Error(`${what}: pick ${end === 'upToBody' ? 'a face of the body' : 'a face or a plane'}`);
    }
    const b = body();
    const found = findFace(b, to.face, null) ?? gone('face');
    if (end === 'upToBody') {
        const solid = (b.shape.solids as Shape3D[]).find((s) => s.faces.some((f) => f.isSame(found.face))) ?? b.shape;
        const far = run.t0 + run.sign * (Math.max(run.reach, 0) + 1);
        return { kind: 'trim', far, trim: (prism) => trimAt(prism, solid, run, far, what, false) };
    }
    return found.type === 'plane' ? flat(found.point, found.normal) : upToCurved(run, found.face, { ...stop, offset }, what);
}
