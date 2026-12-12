// The geometry a CAM operation machines, read off the faces picked on a part: round holes along the tool axis
// (drilling) and flat faces square to it with their boundary loops (2D contour and pocket), in the job's machining
// coordinates (@jarvis/core/cam geometry.ts). Kernel only; CadKernel.camGeometry asks the worker for it.

import { getOC, localGC, type Edge, type Face, type Shape3D } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import { clipRegions, insideLoop, loopArea, offsetRegions, type FlowFace, type Frame, type HoleGeometry, type OperationGeometry, type OperationPicks, type P2, type PlanarRegion, type Region2 } from '@jarvis/core/cam';
import { resolveEdges, resolveFaces } from './refs.js';
import { arcSteps, joinPieces, offSegment, sampleCurve } from '../cam/chains.js';

export interface CamGeometryOptions {
    /** Also every other hole along the tool of the same diameter as a picked one. */
    sameDiameter: boolean;
    /**
     * Drilling's auto-merge of hole segments: a hole starts at the top of the coaxial holes, each at least as wide as
     * the one below it, that stand one on another on top of it (a counterbore over a hole, a clearance hole over a tapped one).
     */
    mergeSegments?: boolean;
    /** Most a straight piece of a loop may stray from the true curve (mm). */
    tolerance: number;
    /**
     * How a picked edge of a flat face counts: false (a contour) its loop alone, the face's outline without its
     * openings or an opening's rim as a hole; true (a pocket) the area inside it, the whole face for its outline.
     */
    pocket?: boolean;
    /**
     * True for drilling: round walls and rims along the tool are holes. Otherwise (contour, pocket) an upright wall
     * stands for the outline at its foot, and a round rim is an outline like any other edge.
     */
    drill?: boolean;
    /** True for tracing: picked edges come back as runs of points (chains), nothing else is read. */
    chains?: boolean;
    /** True for flow: picked faces come back as grids over their parameters with their edges (flowFaces), nothing else is read. */
    flow?: boolean;
    /** True for a chamfer: a loop at the foot of a wall (an inside corner) is refused, as the tool would cut into the wall. */
    chamfer?: boolean;
    /**
     * True for a 3D machining boundary: picked faces come back as their shadows seen along the tool (shadows), picked
     * edges as runs of points (chains); nothing else is read.
     */
    boundary?: boolean;
}

type Pnt = { X(): number; Y(): number; Z(): number };
const xyz = (p: Pnt): Vec3 => [p.X(), p.Y(), p.Z()];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1));

/** Axes within this angle count as parallel (rad). */
const PARALLEL = 1e-6;
/** Holes whose axes or diameters differ by less than this are the same (mm). */
const SAME = 1e-6;
/** Consecutive loop points closer than this are one. */
const DUPLICATE = 1e-7;

const parallel = (a: Vec3, b: Vec3): boolean => len(cross(unit(a), unit(b))) <= Math.sin(PARALLEL);

/** A model point in machining coordinates. */
const machine = (f: Frame, p: Vec3): Vec3 => {
    const rel = sub(p, f.origin);
    return [dot(rel, f.x), dot(rel, f.y), dot(rel, f.z)];
};

/** A point of a face and its outward normal there, at (u, v) given as fractions of its parameter range. */
function pointAndNormal(face: Face, u: number, v: number): { point: Vec3; normal: Vec3 } {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const { uMin, uMax, vMin, vMax } = face.UVBounds;
        const point = r(new oc.gp_Pnt());
        const normal = r(new oc.gp_Vec());
        r(new oc.BRepGProp_Face(face.wrapped, false)).Normal(uMin + u * (uMax - uMin), vMin + v * (vMax - vMin), point, normal);
        return { point: xyz(point), normal: unit(xyz(normal)) };
    } finally {
        gc();
    }
}

/** The outward normal of a face a little way in from the point p on its boundary (towards the middle of its parameter range). */
function normalInside(face: Face, p: Vec3): Vec3 {
    const { uMin, uMax, vMin, vMax } = face.UVBounds;
    const [u, v] = face.uvCoordinates(p);
    const fu = uMax > uMin ? (u - uMin) / (uMax - uMin) : 0.5;
    const fv = vMax > vMin ? (v - vMin) / (vMax - vMin) : 0.5;
    return pointAndNormal(face, fu + (0.5 - fu) * 0.01, fv + (0.5 - fv) * 0.01).normal;
}

// ---- Holes --------------------------------------------------------------------------------------------------

interface HoleFace {
    face: Face;
    /** The axis in machining XY. */
    x: number;
    y: number;
    radius: number;
    /** Machining Z of the wall's ends. */
    bottom: number;
    top: number;
}

interface Hole {
    x: number;
    y: number;
    radius: number;
    bottom: number;
    top: number;
    faces: HoleFace[];
}

/** A cylindrical face as a hole wall along the tool, or why it is not one. */
function holeFace(face: Face, f: Frame): HoleFace | 'across' | 'boss' {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const surface = r(new oc.BRepAdaptor_Surface(face.wrapped, true));
        const cylinder = r(surface.Cylinder());
        const axis = r(cylinder.Axis());
        const location = xyz(r(axis.Location()));
        const direction = unit(xyz(r(axis.Direction())));
        if (!parallel(direction, f.z)) {
            return 'across';
        }
        // A hole's wall faces its axis.
        const { point, normal } = pointAndNormal(face, 0.5, 0.5);
        const rel = sub(point, location);
        const radial = sub(rel, scale(direction, dot(rel, direction)));
        if (dot(normal, radial) >= 0) {
            return 'boss';
        }
        const z0 = machine(f, add(location, scale(direction, surface.FirstVParameter())))[2];
        const z1 = machine(f, add(location, scale(direction, surface.LastVParameter())))[2];
        const [x, y] = machine(f, location);
        return { face, x, y, radius: cylinder.Radius(), bottom: Math.min(z0, z1), top: Math.max(z0, z1) };
    } finally {
        gc();
    }
}

/** Every hole of the body along the tool: coaxial walls of one diameter (split faces, segments one above another) are one hole. */
function allHoles(faces: Face[], f: Frame): Hole[] {
    const holes: Hole[] = [];
    for (const face of faces) {
        if (face.geomType !== 'CYLINDRE') {
            continue;
        }
        const wall = holeFace(face, f);
        if (typeof wall === 'string') {
            continue;
        }
        const hole = holes.find((h) => Math.abs(h.x - wall.x) <= SAME && Math.abs(h.y - wall.y) <= SAME
            && Math.abs(2 * h.radius - 2 * wall.radius) <= SAME);
        if (hole) {
            hole.faces.push(wall);
            hole.bottom = Math.min(hole.bottom, wall.bottom);
            hole.top = Math.max(hole.top, wall.top);
        } else {
            holes.push({ x: wall.x, y: wall.y, radius: wall.radius, bottom: wall.bottom, top: wall.top, faces: [wall] });
        }
    }
    return holes;
}

/** An edge's point at a fraction of its length (replicad's pointAt). */
function edgePoint(edge: Edge, t: number): Vec3 {
    const v = edge.pointAt(t);
    const out: Vec3 = [v.x, v.y, v.z];
    v.delete();
    return out;
}

/**
 * Whether the hole is open at its bottom. Not by classifying a point below it against the solid: below a drill
 * point or a counterbore's step that point lies in the hole's own void and would read as open. Instead the faces
 * meeting the lowest wall along its lower edges are looked at, each a little way in from the edge: one whose
 * outward normal points up the tool closes the hole (a flat floor, a counterbore's step, a drill point, a ball end);
 * when none does (the part's underside, an exit chamfer, a cross hole, a slanted face) the hole runs out into air.
 */
function isThrough(hole: Hole, all: Face[], allEdges: Edge[][], f: Frame): boolean {
    const oc = getOC();
    const inHole = (face: Face): boolean => hole.faces.some((w) => w.face.isSame(face));
    const lowest = hole.faces.filter((w) => w.bottom <= hole.bottom + SAME);
    for (const wall of lowest) {
        const middle = (wall.bottom + wall.top) / 2;
        for (const edge of wall.face.edges) {
            if (oc.BRep_Tool.IsClosed(edge.wrapped, wall.face.wrapped) || oc.BRep_Tool.Degenerated(edge.wrapped)) {
                continue;
            }
            // The edge's lowest point; an edge along the axis (where a split wall's halves meet) is no end.
            const samples = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].map((t) => edgePoint(edge, t));
            const zs = samples.map((p) => machine(f, p)[2]);
            const low = Math.min(...zs);
            if (low >= middle || (Math.max(...zs) - low > SAME && edge.geomType === 'LINE')) {
                continue;
            }
            const at = samples[zs.indexOf(low)];
            for (let k = 0; k < all.length; k++) {
                const face = all[k];
                if (inHole(face) || !allEdges[k].some((e) => e.isSame(edge))) {
                    continue;
                }
                if (dot(normalInside(face, at), f.z) > 1e-6) {
                    return false;
                }
            }
        }
    }
    return true;
}

const holeOut = (hole: Hole, all: Face[], allEdges: Edge[][], f: Frame): HoleGeometry => ({
    x: hole.x, y: hole.y, diameter: 2 * hole.radius, top: hole.top, bottom: hole.bottom, through: isThrough(hole, all, allEdges, f),
});

// ---- Flat faces ---------------------------------------------------------------------------------------------

/** An edge as points from its start to its end (as its curve runs), straight pieces within `tolerance` of it. */
function sampleEdge(edge: Edge, tolerance: number): Vec3[] {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const a = r(new oc.BRepAdaptor_Curve(edge.wrapped));
        const type = a.GetType() as unknown as string;
        const [t0, t1] = [a.FirstParameter(), a.LastParameter()];
        const at = (t: number): Vec3 => xyz(r(a.Value(t)));
        if (type === 'GeomAbs_Line' || edge.geomType === 'LINE') {
            return [at(t0), at(t1)];
        }
        if (type === 'GeomAbs_Circle' || edge.geomType === 'CIRCLE') {
            const n = arcSteps(r(a.Circle()).Radius(), t1 - t0, tolerance);
            return Array.from({ length: n + 1 }, (_, i) => at(t0 + ((t1 - t0) * i) / n));
        }
        // Any other curve: halved where a point between two samples strays from their chord.
        return sampleCurve(at, t0, t1, tolerance);
    } finally {
        gc();
    }
}

const signedArea = (loop: P2[]): number =>
    loop.reduce((s, p, i) => {
        const q = loop[(i + 1) % loop.length];
        return s + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2;

const gap = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A wire as one closed polyline in machining XY: its edges sampled and chained end to start, whatever their order and direction. */
function loopOf(edges: Edge[], f: Frame, tolerance: number): P2[] {
    const oc = getOC();
    const pieces = edges
        .filter((e) => !oc.BRep_Tool.Degenerated(e.wrapped))
        .map((e) => sampleEdge(e, tolerance).map((p): P2 => {
            const m = machine(f, p);
            return [m[0], m[1]];
        }));
    if (pieces.length === 0) {
        return [];
    }
    const loop: P2[] = [...pieces.shift()!];
    while (pieces.length) {
        const end = loop[loop.length - 1];
        let best = 0;
        let reversed = false;
        let nearest = Infinity;
        pieces.forEach((piece, i) => {
            const toStart = gap(end, piece[0]);
            const toEnd = gap(end, piece[piece.length - 1]);
            if (toStart < nearest) {
                [nearest, best, reversed] = [toStart, i, false];
            }
            if (toEnd < nearest) {
                [nearest, best, reversed] = [toEnd, i, true];
            }
        });
        const next = pieces.splice(best, 1)[0];
        loop.push(...(reversed ? [...next].reverse() : next));
    }
    const out: P2[] = [];
    for (const p of loop) {
        if (!out.length || gap(out[out.length - 1], p) > DUPLICATE) {
            out.push(p);
        }
    }
    while (out.length > 1 && gap(out[0], out[out.length - 1]) <= DUPLICATE) {
        out.pop();
    }
    return out;
}

/** A closed loop with the points dropped whose straight piece past them strays at most `within` from them (Douglas-Peucker). */
function simplified(loop: P2[], within: number): P2[] {
    const n = loop.length;
    if (n < 4) {
        return loop;
    }
    const keep = new Array<boolean>(n).fill(false);
    // Split at the first point and the point farthest from it.
    let far = 0;
    loop.forEach((p, i) => {
        if (gap(p, loop[0]) > gap(loop[far], loop[0])) {
            far = i;
        }
    });
    keep[0] = keep[far] = true;
    const stack: [number, number][] = [[0, far], [far, n]];
    while (stack.length) {
        const [i, j] = stack.pop()!;
        const a = loop[i];
        const b = loop[j % n];
        const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        let worst = -1;
        let at = -1;
        for (let k = i + 1; k < j; k++) {
            const p = loop[k];
            const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2)) : 0;
            const d = gap(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
            if (d > worst) {
                [worst, at] = [d, k];
            }
        }
        if (at >= 0 && worst > within) {
            keep[at] = true;
            stack.push([i, at], [at, j]);
        }
    }
    return loop.filter((_, i) => keep[i]);
}

/** Many small regions joined, a half at a time: much quicker than all at once. */
function unionAll(regions: Region2[]): Region2[] {
    if (regions.length <= 16) {
        return clipRegions(regions, [], 'or');
    }
    const half = regions.length >> 1;
    return clipRegions(unionAll(regions.slice(0, half)), unionAll(regions.slice(half)), 'or');
}

/**
 * The area counter-clockwise pieces cover together, as unionAll gives it, but quick for the many triangles of a mesh:
 * a side two pieces share, run once each way, is dropped first (the pair changes the winding nowhere), and what is
 * left closes into loops whose winding is the number of pieces over each point, so their nonzero union is exactly
 * the pieces' union. Only sides with the very same end points cancel.
 */
function cover(pieces: P2[][]): Region2[] {
    // Points by their exact coordinates, numbered.
    const ids = new Map<number, Map<number, number>>();
    const points: P2[] = [];
    const id = (p: P2): number => {
        let row = ids.get(p[0]);
        if (!row) {
            row = new Map();
            ids.set(p[0], row);
        }
        let k = row.get(p[1]);
        if (k === undefined) {
            k = points.length;
            points.push(p);
            row.set(p[1], k);
        }
        return k;
    };
    // Sides left (start * SIDE + end), with how many times each.
    const SIDE = 2 ** 26;
    if (4 * pieces.reduce((n, piece) => n + piece.length, 0) >= SIDE) {
        return unionAll(pieces.map((outer) => ({ outer, holes: [] })));
    }
    const left = new Map<number, number>();
    for (const piece of pieces) {
        const n = piece.length;
        const first = id(piece[0]);
        let a = first;
        for (let i = 1; i <= n; i++) {
            const b = i < n ? id(piece[i]) : first;
            if (a !== b) {
                const back = left.get(b * SIDE + a) ?? 0;
                if (back > 1) {
                    left.set(b * SIDE + a, back - 1);
                } else if (back === 1) {
                    left.delete(b * SIDE + a);
                } else {
                    left.set(a * SIDE + b, (left.get(a * SIDE + b) ?? 0) + 1);
                }
            }
            a = b;
        }
    }
    const out = new Map<number, number[]>();
    for (const [side, times] of left) {
        const a = Math.floor(side / SIDE);
        const list = out.get(a) ?? [];
        for (let k = 0; k < times; k++) {
            list.push(side - a * SIDE);
        }
        out.set(a, list);
    }
    // Every point has as many sides in as out, so following them from any side comes back to its start.
    const loops: P2[][] = [];
    for (const [start, list] of out) {
        while (list.length) {
            const loop: P2[] = [];
            let at = start;
            do {
                loop.push(points[at]);
                at = out.get(at)!.pop()!;
            } while (at !== start);
            loops.push(loop);
        }
    }
    // As outlines (counter-clockwise) and holes (the rest), so that the union keeps each loop's own direction.
    const outers = loops.filter((l) => loopArea(l) > 0);
    const holes = loops.filter((l) => !(loopArea(l) > 0));
    if (!outers.length) {
        return [];
    }
    return clipRegions([{ outer: outers[0], holes }, ...outers.slice(1).map((outer) => ({ outer, holes: [] }))], [], 'or');
}

/** A face's mesh as it stands (as Face.triangulation gives it, without the normals): its nodes in model coordinates and its triangles. */
function meshOf(face: Face): { nodes: Float64Array; triangles: Int32Array } | null {
    const oc = getOC();
    const location = new oc.TopLoc_Location();
    const mesh = oc.BRep_Tool.Triangulation(face.wrapped, location, 0);
    try {
        if (!mesh || mesh.isNull()) {
            return null;
        }
        const moved = !location.IsIdentity();
        const move = location.Transformation();
        const count = mesh.NbNodes();
        const nodes = new Float64Array(count * 3);
        for (let i = 1; i <= count; i++) {
            let p = mesh.Node(i);
            if (moved) {
                const q = p.Transformed(move);
                p.delete();
                p = q;
            }
            nodes[(i - 1) * 3] = p.X();
            nodes[(i - 1) * 3 + 1] = p.Y();
            nodes[(i - 1) * 3 + 2] = p.Z();
            p.delete();
        }
        move.delete();
        // A reversed face's triangles turned round, as Face.triangulation does.
        const forward = face.wrapped.Orientation() === oc.TopAbs_Orientation.TopAbs_FORWARD;
        const many = mesh.NbTriangles();
        const triangles = new Int32Array(many * 3);
        for (let t = 1; t <= many; t++) {
            const tri = mesh.Triangle(t);
            const [a, b, c] = [tri.Value(1) - 1, tri.Value(2) - 1, tri.Value(3) - 1];
            tri.delete();
            triangles[(t - 1) * 3] = forward ? a : b;
            triangles[(t - 1) * 3 + 1] = forward ? b : a;
            triangles[(t - 1) * 3 + 2] = c;
        }
        return { nodes, triangles };
    } finally {
        mesh?.delete();
        location.delete();
    }
}

/** A loop counter-clockwise seen from +Z (ccw true) or clockwise. */
function oriented(loop: P2[], ccw: boolean): P2[] {
    if ((signedArea(loop) > 0) !== ccw) {
        loop.reverse();
    }
    return loop;
}

/** A flat face square to the tool as a region: its outer loop counter-clockwise seen from +Z, its openings clockwise. */
function regionOf(face: Face, z: number, f: Frame, tolerance: number): PlanarRegion {
    return {
        z,
        outer: oriented(loopOf(face.clone().outerWire().edges, f, tolerance), true),
        holes: face.clone().innerWires().map((wire) => oriented(loopOf(wire.edges, f, tolerance), false)),
    };
}

/** A flat face square to the tool (its machining Z, and whether it faces the tool), or null. */
function flatAcross(face: Face, f: Frame): { z: number; up: boolean } | null {
    if (face.geomType !== 'PLANE') {
        return null;
    }
    const { point, normal } = pointAndNormal(face, 0.5, 0.5);
    return parallel(normal, f.z) ? { z: machine(f, point)[2], up: dot(normal, f.z) > 0 } : null;
}

// ---- Faces for flow ------------------------------------------------------------------------------------------

/** Most pieces of a flow grid along one direction. */
const FLOW_PIECES = 400;

/**
 * A face for flow passes: its surface on an even grid over its whole parameter range, in machining coordinates, with
 * enough pieces along each direction that the straight piece between neighbours stays within the tolerance (checked
 * on 17 lines across, halved until within, at most FLOW_PIECES), and its edges in the same parameters.
 */
function flowFace(face: Face, f: Frame, tolerance: number): FlowFace {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const surface = r(new oc.BRepAdaptor_Surface(face.wrapped, true));
        const { uMin, uMax, vMin, vMax } = face.UVBounds;
        const point = (u: number, v: number): Vec3 => {
            const p = surface.Value(uMin + u * (uMax - uMin), vMin + v * (vMax - vMin));
            const out = xyz(p);
            p.delete();
            return out;
        };
        const across = Array.from({ length: 17 }, (_, k) => k / 16);
        const pieces = (along: 'u' | 'v'): number => {
            const at = (t: number, c: number) => along === 'u' ? point(t, c) : point(c, t);
            const strays = (n: number) => across.some((c) => {
                let a = at(0, c);
                for (let i = 0; i < n; i++) {
                    const b = at((i + 1) / n, c);
                    if ([0.25, 0.5, 0.75].some((k) => offSegment(at((i + k) / n, c), a, b) > tolerance)) {
                        return true;
                    }
                    a = b;
                }
                return false;
            });
            let n = 8;
            while (n < FLOW_PIECES && strays(n)) {
                n = Math.min(2 * n, FLOW_PIECES);
            }
            return n;
        };
        const nu = pieces('u');
        const nv = pieces('v');
        const model = Array.from({ length: nu + 1 }, (_, i) => Array.from({ length: nv + 1 }, (_v, j) => point(i / nu, j / nv)));
        // The edges are sampled in the parameters scaled to about millimetres (the face's longest line each way).
        let su = 0;
        let sv = 0;
        for (let j = 0; j <= nv; j++) {
            su = Math.max(su, model.reduce((sum, row, i) => i ? sum + len(sub(row[j], model[i - 1][j])) : 0, 0));
        }
        for (const row of model) {
            sv = Math.max(sv, row.reduce((sum, q, j) => j ? sum + len(sub(q, row[j - 1])) : 0, 0));
        }
        su = Math.max(su, 1e-9);
        sv = Math.max(sv, 1e-9);
        const boundary: P2[][] = [];
        // Every edge as the face holds it: a seam twice (once for each side of the range), a pole's degenerate edge too.
        const ex = new oc.TopExp_Explorer(face.wrapped, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
        try {
            for (; ex.More(); ex.Next()) {
                const curve = r(new oc.BRepAdaptor_Curve2d(r(oc.TopoDS.Edge(ex.Current())), face.wrapped));
                const at = (t: number): Vec3 => {
                    const q = curve.Value(t);
                    const out: Vec3 = [(q.X() - uMin) / (uMax - uMin || 1) * su, (q.Y() - vMin) / (vMax - vMin || 1) * sv, 0];
                    q.delete();
                    return out;
                };
                boundary.push(sampleCurve(at, curve.FirstParameter(), curve.LastParameter(), tolerance).map((q): P2 => [q[0] / su, q[1] / sv]));
            }
        } finally {
            ex.delete();
        }
        return { points: model.map((row) => row.map((q) => machine(f, q))), boundary };
    } finally {
        gc();
    }
}

// ---- Faces of a machining boundary ----------------------------------------------------------------------------

/**
 * A face seen along the tool: its triangles' shadows joined (meshed to 0.3 of the tolerance, the outlines then thinned
 * to the rest of it). A face standing along the tool casts none.
 */
function faceShadow(face: Face, f: Frame, tolerance: number): Region2[] {
    const oc = getOC();
    new oc.BRepMesh_IncrementalMesh(face.wrapped, tolerance * 0.3, false, 0.2, false).delete();
    const mesh = face.triangulation(0);
    if (!mesh) {
        return [];
    }
    const v = mesh.vertices;
    const at = (i: number): P2 => {
        const m = machine(f, [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]);
        return [m[0], m[1]];
    };
    const t = mesh.trianglesIndexes;
    const pieces: Region2[] = [];
    for (let i = 0; i + 2 < t.length; i += 3) {
        const tri = [at(t[i]), at(t[i + 1]), at(t[i + 2])];
        const longest = Math.max(...tri.map((q, j) => gap(q, tri[(j + 1) % 3])));
        // Triangles seen edge on cast no shadow.
        if (longest > 0 && 2 * Math.abs(signedArea(tri)) / longest > tolerance * 1e-3) {
            pieces.push({ outer: oriented(tri, true), holes: [] });
        }
    }
    if (!pieces.length) {
        return [];
    }
    return unionAll(pieces).map((r) => ({
        outer: oriented(simplified(r.outer, tolerance * 0.7), true),
        holes: r.holes.map((h) => oriented(simplified(h, tolerance * 0.7), false)).filter((h) => h.length >= 3),
    })).filter((r) => r.outer.length >= 3);
}

// ---- The picks ----------------------------------------------------------------------------------------------

/**
 * The holes and flat regions of the picked faces and edges, in the job's machining coordinates. A pick that is
 * neither, or is not found on the body, goes into `problems` (faces and edges each numbered from 1); only a missing
 * body throws.
 */
export function camGeometry(shape: Shape3D, frame: Frame, picks: OperationPicks, options: CamGeometryOptions): OperationGeometry {
    if (!shape) {
        throw new Error('the part has no solid body to machine');
    }
    const tolerance = Number.isFinite(options.tolerance) && options.tolerance > 1e-7 ? options.tolerance : 1e-7;
    const out: OperationGeometry = { regions: [], holes: [], problems: [] };
    if (options.chains) {
        if (picks.faces.length) {
            out.problems.push('Tracing follows edges: take the faces out of the selection');
        }
        const pieces: Vec3[][] = [];
        (picks.edges ?? []).forEach((at, i) => {
            let edge: Edge | undefined;
            try {
                edge = resolveEdges(shape, [at])[0];
            } catch {
                edge = undefined;
            }
            if (!edge) {
                out.problems.push(`Edge ${i + 1} was not found on the model (it may have changed)`);
                return;
            }
            pieces.push(sampleEdge(edge, options.tolerance).map((p) => machine(frame, p)));
        });
        // Edges that meet end to end become one run.
        out.chains = joinPieces(pieces);
        return out;
    }
    if (options.boundary) {
        const shadows: Region2[] = [];
        picks.faces.forEach((pick, i) => {
            let face: Face | undefined;
            try {
                face = resolveFaces(shape, [{ at: pick.at, ...(pick.normal ? { normal: pick.normal } : {}) }])[0];
            } catch {
                face = undefined;
            }
            if (!face) {
                out.problems.push(`Face ${i + 1} was not found on the model (it may have changed)`);
                return;
            }
            const shadow = faceShadow(face, frame, tolerance);
            if (!shadow.length) {
                out.problems.push(`Face ${i + 1} stands along the tool: seen along it, it has no area`);
                return;
            }
            shadows.push(...shadow);
        });
        out.shadows = shadows.length ? unionAll(shadows) : [];
        const pieces: Vec3[][] = [];
        (picks.edges ?? []).forEach((at, i) => {
            let edge: Edge | undefined;
            try {
                edge = resolveEdges(shape, [at])[0];
            } catch {
                edge = undefined;
            }
            if (!edge) {
                out.problems.push(`Edge ${i + 1} was not found on the model (it may have changed)`);
                return;
            }
            pieces.push(sampleEdge(edge, tolerance).map((p) => machine(frame, p)));
        });
        out.chains = joinPieces(pieces);
        return out;
    }
    if (options.flow) {
        if (picks.edges?.length) {
            out.problems.push('Flow follows faces: take the edges out of the selection');
        }
        out.flowFaces = [];
        picks.faces.forEach((pick, i) => {
            let face: Face | undefined;
            try {
                face = resolveFaces(shape, [{ at: pick.at, ...(pick.normal ? { normal: pick.normal } : {}) }])[0];
            } catch {
                face = undefined;
            }
            if (!face) {
                out.problems.push(`Face ${i + 1} was not found on the model (it may have changed)`);
                return;
            }
            try {
                out.flowFaces!.push(flowFace(face, frame, tolerance));
            } catch (e) {
                out.problems.push(`Face ${i + 1} could not be read (${e instanceof Error ? e.message : String(e)})`);
            }
        });
        return out;
    }
    const all = shape.faces;
    let edgesOfAll: Edge[][] | null = null;
    const allEdges = (): Edge[][] => (edgesOfAll ??= all.map((face) => face.edges));
    let holeList: Hole[] | null = null;
    const holes = (): Hole[] => (holeList ??= allHoles(all, frame));
    const pickedHoles: Hole[] = [];
    const pickedFlats: Face[] = [];
    const pickHole = (hole: Hole | undefined): void => {
        if (hole && !pickedHoles.includes(hole)) {
            pickedHoles.push(hole);
        }
    };

    // Loops already given, so that several edges of one loop, or its face, do not give it twice.
    const loopsDone: { face: Face; wire: number }[] = [];
    /** Whether an edge lies at one height across the tool, and that height. */
    const levelOf = (edge: Edge): number | null => {
        const zs = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].map((t) => machine(frame, edgePoint(edge, t))[2]);
        return Math.max(...zs) - Math.min(...zs) <= SAME ? zs[0] : null;
    };
    /**
     * Whether material stands up from a loop of a flat face: the face on the other side of its edges reaches above
     * it (the wall of a pocket around its floor, an island on it). Otherwise the loop is an edge the part drops
     * away from (the outline of a top face, the rim of an opening).
     */
    const rises = (owner: Face, edges: Edge[], z: number): boolean => {
        const oc = getOC();
        const edge = edges.find((e) => !oc.BRep_Tool.Degenerated(e.wrapped));
        if (!edge) {
            return false;
        }
        return all.some((face, k) => !face.isSame(owner) && allEdges()[k].some((e) => e.isSame(edge))
            && allEdges()[k].some((e) => [0, 0.5, 1].some((t) => machine(frame, edgePoint(e, t))[2] > z + 1e-6)));
    };
    /**
     * A loop for a contour, by where the tool has to run: outside it when the part drops away outside (an outline) or
     * material stands inside it (an island), inside it otherwise (an opening, the walls of a pocket).
     */
    const contourLoop = (face: Face, wire: number, edges: Edge[], z: number): void => {
        const loop = loopOf(edges, frame, tolerance);
        // A face seen from behind (an underside, at the foot of a side wall or a bore) has the part on its own side:
        // the tool runs on the other side of the loop, outside the outline and inside an opening.
        const up = flatAcross(face, frame)?.up !== false;
        const standing = up && rises(face, edges, z);
        if (options.chamfer && standing) {
            out.problems.push(`A loop at Z${Number(z.toFixed(4))} lies at the foot of a wall, an inside corner: a chamfer mill there would cut into the wall, so pick the edges along the top`);
            return;
        }
        const outside = !up ? wire === 0 : (wire === 0) !== standing;
        if (!outside) {
            out.regions.push({ z, outer: [], holes: [oriented(loop, false)] });
            return;
        }
        // Outside: clear of what the island, or the part round an outline, covers above the loop (a rounded or
        // undercut foot, a wider top, a step standing on the outline), as a pocket keeps clear of its islands.
        const clear = wire === 0
            ? footprint(oriented(loop, false), new Set(all.keys()), z, bodyBox())
            : footprint(oriented(loop, false), islandFaces(face, edges), z, loopOf(face.clone().outerWire().edges, frame, tolerance));
        out.regions.push({ z, outer: oriented([...clear], true), holes: [] });
    };
    /** The body's box seen along the tool, as a loop. */
    let boxLoop: P2[] | null = null;
    const bodyBox = (): P2[] => {
        if (!boxLoop) {
            const box = shape.boundingBox;
            const [lo, hi] = box.bounds as [Vec3, Vec3];
            box.delete();
            const xy = [lo[0], hi[0]].flatMap((x) => [lo[1], hi[1]].flatMap((y) => [lo[2], hi[2]].map((zz) => machine(frame, [x, y, zz]))));
            const [x0, x1] = [Math.min(...xy.map((p) => p[0])) - 1, Math.max(...xy.map((p) => p[0])) + 1];
            const [y0, y1] = [Math.min(...xy.map((p) => p[1])) - 1, Math.max(...xy.map((p) => p[1])) + 1];
            boxLoop = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        }
        return boxLoop;
    };
    /**
     * A pocket's floor: its outline, and as islands only the loops material stands up from. Openings in the floor
     * (holes going on down) are cut across, not kept clear of.
     */
    const floorOf = (face: Face, z: number): PlanarRegion => {
        const islands = face.clone().innerWires().map((wire) => wire.edges).filter((edges) => rises(face, edges, z));
        const standing = islands.map((edges) => islandFaces(face, edges));
        const outer = oriented(loopOf(face.clone().outerWire().edges, frame, tolerance), true);
        return {
            z,
            outer,
            holes: islands.map((edges, i) => footprint(oriented(loopOf(edges, frame, tolerance), false), standing[i], z, outer)),
            holeTops: standing.map(islandTop),
        };
    };
    // Which faces each edge belongs to, by the edge's hash.
    let facesOfEdge: Map<number, number[]> | null = null;
    const neighbours = (edge: Edge): number[] => {
        if (!facesOfEdge) {
            facesOfEdge = new Map();
            allEdges().forEach((edges, k) => edges.forEach((e) => {
                const list = facesOfEdge!.get(e.hashCode) ?? [];
                list.push(k);
                facesOfEdge!.set(e.hashCode, list);
            }));
        }
        return facesOfEdge.get(edge.hashCode) ?? [];
    };
    /** What stands on a floor inside one of its loops: every face reached from the loop without crossing the floor. */
    const islandFaces = (floor: Face, loop: Edge[]): Set<number> => {
        const floorAt = all.findIndex((f) => f.isSame(floor));
        const seen = new Set<number>();
        const queue = loop.flatMap(neighbours).filter((k) => k !== floorAt);
        while (queue.length) {
            const k = queue.pop()!;
            if (seen.has(k)) {
                continue;
            }
            seen.add(k);
            for (const e of allEdges()[k]) {
                for (const j of neighbours(e)) {
                    if (j !== floorAt && !seen.has(j)) {
                        queue.push(j);
                    }
                }
            }
        }
        return seen;
    };
    /**
     * An island's loop as the tool must keep clear of it: the loop itself, or, where the island stands out beyond
     * its foot higher up (a rounded or undercut foot, a wider top), what it covers seen along the tool, read off its
     * faces' meshes above the floor, within the box of the floor's outline. Only the piece around the loop counts (an
     * island joined to the rest of the part reaches its walls too).
     */
    const footprint = (loop: P2[], faces: Set<number>, z: number, outline: P2[]): P2[] => {
        if (loop.length < 3 || outline.length < 3) {
            return loop;
        }
        const xs = outline.map((p) => p[0]);
        const ys = outline.map((p) => p[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const oc = getOC();
        const above = z + Math.max(tolerance * 0.01, SAME);
        const pieces: P2[][] = [];
        for (const k of faces) {
            const face = all[k];
            new oc.BRepMesh_IncrementalMesh(face.wrapped, tolerance * 0.3, false, 0.2, false).delete();
            const mesh = meshOf(face);
            if (!mesh) {
                continue;
            }
            const { nodes, triangles: t } = mesh;
            const at: Vec3[] = [];
            const flat: P2[] = [];
            for (let i = 0; i < nodes.length; i += 3) {
                const p = machine(frame, [nodes[i], nodes[i + 1], nodes[i + 2]]);
                at.push(p);
                flat.push([p[0], p[1]]);
            }
            const outside = (q: P2): boolean => !insideLoop(q, loop);
            for (let i = 0; i + 2 < t.length; i += 3) {
                const [a, b, c] = [at[t[i]], at[t[i + 1]], at[t[i + 2]]];
                if ((a[2] <= above && b[2] <= above && c[2] <= above) || (a[0] < x0 && b[0] < x0 && c[0] < x0) || (a[0] > x1 && b[0] > x1 && c[0] > x1)
                    || (a[1] < y0 && b[1] < y0 && c[1] < y0) || (a[1] > y1 && b[1] > y1 && c[1] > y1)) {
                    continue;
                }
                // The triangle above the floor only, seen along the tool.
                let cut: P2[];
                if (a[2] > above && b[2] > above && c[2] > above) {
                    cut = [flat[t[i]], flat[t[i + 1]], flat[t[i + 2]]];
                } else {
                    cut = [];
                    const tri = [a, b, c];
                    for (let j = 0; j < 3; j++) {
                        const p = tri[j];
                        const q = tri[(j + 1) % 3];
                        if (p[2] > above) {
                            cut.push([p[0], p[1]]);
                        }
                        if ((p[2] > above) !== (q[2] > above)) {
                            const s = (above - p[2]) / (q[2] - p[2]);
                            cut.push([p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1])]);
                        }
                    }
                }
                if (cut.length < 3) {
                    continue;
                }
                // Upright pieces (walls) seen edge on, and pieces within the foot, add nothing.
                let longest = 0;
                for (let j = 0; j < cut.length; j++) {
                    longest = Math.max(longest, gap(cut[j], cut[(j + 1) % cut.length]));
                }
                if (2 * Math.abs(signedArea(cut)) / longest > tolerance * 1e-3 && cut.some(outside)) {
                    pieces.push(oriented(cut, true));
                }
            }
        }
        if (!pieces.length) {
            return loop;
        }
        const foot: Region2 = { outer: [...loop].reverse(), holes: [] };
        const covered = clipRegions([foot], cover(pieces), 'or');
        // Within the tolerance of the loop: the loop as it is.
        if (!clipRegions(covered, offsetRegions([foot], tolerance + 1e-6, tolerance), 'minus').some((r) => Math.abs(signedArea(r.outer)) > 1e-9)) {
            return loop;
        }
        const around = covered.find((r) => clipRegions([r], [foot], 'and').length > 0);
        // Thinned to the rest of the tolerance: the mesh strays up to 0.3 of it, the straight pieces up to 0.7.
        return around ? oriented(simplified(around.outer, tolerance * 0.7), false) : loop;
    };
    /**
     * The highest point of an island's faces, by the boxes around them (never too low). An island joined to the rest
     * of the part, as through a hole down its middle, comes out as high as the part, so it is kept clear of at every depth.
     */
    const islandTop = (seen: Set<number>): number | null => {
        let top = -Infinity;
        for (const k of seen) {
            const box = all[k].boundingBox;
            const [lo, hi] = box.bounds as [Vec3, Vec3];
            box.delete();
            for (const x of [lo[0], hi[0]]) {
                for (const y of [lo[1], hi[1]]) {
                    for (const zz of [lo[2], hi[2]]) {
                        top = Math.max(top, machine(frame, [x, y, zz])[2]);
                    }
                }
            }
        }
        return Number.isFinite(top) ? top : null;
    };
    /** The flat faces square to the tool that a level edge bounds, and which of their wires holds it (0: the outer one). */
    const flatOwners = (edge: Edge) => levelOf(edge) === null ? [] : all.flatMap((face, k) => {
        const flat = allEdges()[k].some((e) => e.isSame(edge)) ? flatAcross(face, frame) : null;
        if (!flat) {
            return [];
        }
        const wires = [face.clone().outerWire(), ...face.clone().innerWires()];
        const wire = wires.findIndex((w) => w.edges.some((e) => e.isSame(edge)));
        return wire < 0 ? [] : [{ face, z: flat.z, up: flat.up, wire, edges: wires[wire].edges }];
    });
    /** A picked edge (or the foot of a picked wall) as a hole or an outline. */
    // For a pocket: the floor each region was reached from, when it came from the rim of an opening in that floor.
    const reachedFrom: (Face | null)[] = [];
    /** The face each whole-floor region is. */
    const flatOfRegion: (Face | undefined)[] = [];
    const useEdge = (edge: Edge, name: string, from: Face | null = null): void => {
        // The rim of a hole along the tool: that hole, when drilling.
        if (options.drill && edge.geomType === 'CIRCLE') {
            const rimOf = holes().find((h) => h.faces.some((w) => w.face.edges.some((e) => e.isSame(edge))));
            if (rimOf) {
                pickHole(rimOf);
                return;
            }
        }
        const owners = flatOwners(edge);
        // A pocket wants the floor the edge runs around (a face seen from above, the edge its outline); then any outline.
        owners.sort((a, b) => (options.pocket ? Number(b.up) - Number(a.up) : 0) || (a.wire === 0 ? 0 : 1) - (b.wire === 0 ? 0 : 1));
        const owner = owners[0];
        if (!owner && !options.drill && freeLoop(edge, from)) {
            return;
        }
        if (!owner) {
            out.problems.push(options.drill ? `${name} does not lie flat across the tool and is not the rim of a hole along the tool axis`
                : levelOf(edge) === null ? `${name} does not lie level across the tool, so it gives no outline at one height`
                    : options.pocket ? `${name} does not close an opening the tool can clear from above`
                        : `${name} is level but does not belong to a closed outline at its height`);
            return;
        }
        if (options.pocket && !owner.up) {
            out.problems.push(`${name} belongs to a face that faces away from the tool, so it cannot outline a pocket`);
            return;
        }
        // A pocket: the floor for its outline or for the foot of an island on it; an opening's rim is the opening itself.
        const whole = options.pocket && (owner.wire === 0 || rises(owner.face, owner.edges, owner.z));
        if (options.pocket && !whole) {
            // The rim of an opening: the pocket is what lies below it. Down its wall to the floor, when it has one.
            for (let k = 0; k < all.length; k++) {
                if (all[k].isSame(owner.face) || !allEdges()[k].some((e) => e.isSame(edge))) {
                    continue;
                }
                const foot = footOf(all[k]);
                if (foot && !foot.isSame(edge) && (levelOf(foot) ?? Infinity) < owner.z - SAME && flatOwners(foot).some((o) => o.up)) {
                    useEdge(foot, name, from ?? owner.face);
                    return;
                }
            }
        }
        if (pickedFlats.some((p) => p.isSame(owner.face)) || loopsDone.some((d) => d.face.isSame(owner.face) && d.wire === owner.wire)) {
            return;
        }
        if (whole) {
            // A pocket's outline: the whole face, its openings as islands.
            pickedFlats.push(owner.face);
            reachedFrom[out.regions.length] = from;
            flatOfRegion[out.regions.length] = owner.face;
            out.regions.push(floorOf(owner.face, owner.z));
            return;
        }
        loopsDone.push({ face: owner.face, wire: owner.wire });
        if (options.pocket) {
            reachedFrom[out.regions.length] = from ?? owner.face;
            out.regions.push({ z: owner.z, outer: oriented(loopOf(owner.edges, frame, tolerance), true), holes: [] });
        } else {
            contourLoop(owner.face, owner.wire, owner.edges, owner.z);
        }
    };
    /**
     * A level edge with no flat face beside it (a rim between a wall and a fillet or chamfer, the edge of a dome):
     * the loop of level edges it belongs to, with the tool on the side the faces beside it look towards.
     */
    const freeLoop = (edge: Edge, from: Face | null): boolean => {
        const z = levelOf(edge);
        if (z === null) {
            return false;
        }
        // Every level edge at this height, once.
        const level: Edge[] = [];
        const seen = new Set<number>();
        for (const edges of allEdges()) {
            for (const e of edges) {
                if (seen.has(e.hashCode) && level.some((l) => l.isSame(e))) {
                    continue;
                }
                const at = levelOf(e);
                if (at !== null && Math.abs(at - z) <= SAME) {
                    seen.add(e.hashCode);
                    level.push(e);
                }
            }
        }
        // Those joined end to end with the picked one.
        const ends = (e: Edge): Vec3[] => [edgePoint(e, 0), edgePoint(e, 1)];
        const chain = [edge];
        const left = level.filter((e) => !e.isSame(edge));
        for (let grew = true; grew;) {
            grew = false;
            const open = chain.flatMap(ends);
            for (let i = left.length - 1; i >= 0; i--) {
                if (ends(left[i]).some((q) => open.some((o) => len(sub(q, o)) <= 1e-6))) {
                    chain.push(...left.splice(i, 1));
                    grew = true;
                }
            }
        }
        // A closed loop: every end meets exactly one other.
        const all2 = chain.flatMap(ends);
        if (all2.some((q) => all2.filter((o) => len(sub(q, o)) <= 1e-6).length !== 2)) {
            return false;
        }
        let loop: P2[];
        try {
            loop = loopOf(chain, frame, tolerance);
        } catch {
            return false;
        }
        if (loop.length < 3) {
            return false;
        }
        // Which way the faces beside the edge look, across the tool: away from the loop's inside means the part is inside it.
        const mid = edgePoint(edge, 0.5);
        let across: P2 = [0, 0];
        all.forEach((face, k) => {
            if (allEdges()[k].some((e) => e.isSame(edge))) {
                const n = normalInside(face, mid);
                const xy: P2 = [dot(n, frame.x), dot(n, frame.y)];
                if (Math.hypot(...xy) > Math.hypot(...across)) {
                    across = xy;
                }
            }
        });
        const size = Math.hypot(...across);
        if (size < 1e-3) {
            return false;
        }
        const at = machine(frame, mid);
        const step = Math.max(20 * tolerance, 0.05);
        const probe: P2 = [at[0] + across[0] / size * step, at[1] + across[1] / size * step];
        let inside = false;
        loop.forEach((a, i) => {
            const b = loop[(i + 1) % loop.length];
            if ((a[1] > probe[1]) !== (b[1] > probe[1]) && probe[0] < a[0] + (probe[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])) {
                inside = !inside;
            }
        });
        // Looking into the loop: the loop is an opening, and the tool runs inside it.
        if (options.pocket) {
            if (!inside) {
                return false;
            }
            reachedFrom[out.regions.length] = from;
            out.regions.push({ z, outer: oriented(loop, true), holes: [] });
        } else {
            out.regions.push(inside ? { z, outer: [], holes: [oriented(loop, false)] } : { z, outer: oriented(loop, true), holes: [] });
        }
        return true;
    };
    /** An upright wall, standing along the tool: the level edge at its foot. */
    const footOf = (face: Face, sloped = false): Edge | null => {
        // Whatever its kind (flat, round, swept along the tool): it looks square to the tool axis all over.
        const upright = [0.1, 0.5, 0.9].every((u) => [0.1, 0.5, 0.9].every((v) => Math.abs(dot(pointAndNormal(face, u, v).normal, frame.z)) <= 1e-5));
        if (!upright && !sloped) {
            return null;
        }
        let foot: Edge | null = null;
        let lowest = Infinity;
        for (const edge of face.edges) {
            const z = levelOf(edge);
            if (z !== null && z < lowest - SAME) {
                [foot, lowest] = [edge, z];
            }
        }
        return foot;
    };

    picks.faces.forEach((pick, i) => {
        const name = `Face ${i + 1}`;
        let face: Face | undefined;
        try {
            face = resolveFaces(shape, [{ at: pick.at, ...(pick.normal ? { normal: pick.normal } : {}) }])[0];
        } catch {
            face = undefined;
        }
        if (!face) {
            out.problems.push(`${name} was not found on the model (it may have changed)`);
            return;
        }
        try {
            const type = face.geomType;
            // For a contour or pocket a wall stands for the outline at its foot.
            // For a contour so does a rounded or sloped face (a fillet, a chamfer): the outline at its lower rim.
            const foot = options.drill ? null : footOf(face, !options.pocket && face.geomType !== 'PLANE');
            if (foot) {
                useEdge(foot, name);
                return;
            }
            if (!options.drill && type === 'CYLINDRE') {
                out.problems.push(`${name} is round, and is not a wall standing along the tool`);
                return;
            }
            if (type === 'PLANE') {
                const flat = flatAcross(face, frame);
                if (!flat) {
                    out.problems.push(`${name} is flat but not square to the tool axis`);
                    return;
                }
                // A floor must face the tool: clearing down to a face seen from behind would cut the part away.
                if (options.pocket && !flat.up) {
                    out.problems.push(`${name} faces away from the tool, so it cannot be the floor of a pocket`);
                    return;
                }
                if (!pickedFlats.some((p) => p.isSame(face))) {
                    pickedFlats.push(face);
                    if (options.pocket) {
                        flatOfRegion[out.regions.length] = face;
                        out.regions.push(floorOf(face, flat.z));
                    } else if (options.drill) {
                        out.regions.push(regionOf(face, flat.z, frame, tolerance));
                    } else {
                        // A contour: every loop of the face, each on the side the tool can run.
                        [face.clone().outerWire(), ...face.clone().innerWires()].forEach((wire, k) => contourLoop(face, k, wire.edges, flat.z));
                    }
                }
                return;
            }
            if (type === 'CYLINDRE') {
                const wall = holeFace(face, frame);
                if (wall === 'across') {
                    out.problems.push(`${name} is round but its axis does not run along the tool`);
                    return;
                }
                if (wall === 'boss') {
                    out.problems.push(`${name} is the outside of a round boss, not a hole`);
                    return;
                }
                pickHole(holes().find((h) => h.faces.some((w) => w.face.isSame(face))));
                return;
            }
            out.problems.push(options.drill ? `${name} is not a hole along the tool axis` : `${name} is not flat and square to the tool, and is not a wall standing along it`);
        } catch (e) {
            out.problems.push(`${name} could not be read (${e instanceof Error ? e.message : String(e)})`);
        }
    });

    // Edges: after the faces, so a loop of a face picked whole is not given again.
    (picks.edges ?? []).forEach((at, i) => {
        const name = `Edge ${i + 1}`;
        let edge: Edge | undefined;
        try {
            edge = resolveEdges(shape, [at])[0];
        } catch {
            edge = undefined;
        }
        if (!edge) {
            out.problems.push(`${name} was not found on the model (it may have changed)`);
            return;
        }
        try {
            useEdge(edge, name);
        } catch (e) {
            out.problems.push(`${name} could not be read (${e instanceof Error ? e.message : String(e)})`);
        }
    });

    if (options.pocket) {
        // The rim of a hole in a floor that is itself being pocketed is no pocket of its own: the floor is cut
        // across it. (Picked with the pocket's top edge, such a rim only says where the bottom is.)
        out.regions = out.regions.filter((_region, i) => {
            const from = reachedFrom[i];
            return !from || !out.regions.some((_other, k) => k !== i && flatOfRegion[k]?.isSame(from));
        });
    }
    const chosen = [...pickedHoles];
    if (options.sameDiameter && pickedHoles.length) {
        for (const hole of holes()) {
            if (!chosen.includes(hole) && pickedHoles.some((p) => Math.abs(2 * p.radius - 2 * hole.radius) <= SAME)) {
                chosen.push(hole);
            }
        }
    }
    out.holes = chosen.map((hole) => {
        const made = holeOut(hole, all, allEdges(), frame);
        if (options.mergeSegments) {
            let below = hole;
            for (let n = 0; n < 1000; n++) {
                const above = holes().find((h) => h !== below && Math.abs(h.x - below.x) <= SAME && Math.abs(h.y - below.y) <= SAME
                    && h.radius >= below.radius - SAME && Math.abs(h.bottom - below.top) <= SAME);
                if (!above) {
                    break;
                }
                below = above;
            }
            made.top = below.top;
        }
        return made;
    });
    return out;
}
