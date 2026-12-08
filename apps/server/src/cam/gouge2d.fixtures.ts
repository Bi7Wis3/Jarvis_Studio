// The 2D gouge check (gouge2d.test.ts): test parts built with the kernel, operations planned on picks of them through the
// server's own path (camGeometry, then planMill), and a direct measure of how far each move's tool reaches into the part.

import { draw, makeBox, makeCylinder, type Shape3D, type Sketch } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import {
    defaultStock, defaultWcs, jobGeometry, newAdaptiveOperation, newBoreOperation, newChamferOperation, newCircularOperation, newContourOperation,
    newDrillOperation, newFaceOperation, newPocketOperation, newSlotOperation, newThreadOperation, newTool, newTraceOperation, onFaces, onLines, type CamTool,
    toolProfile, type JobGeometry, type MillOperation, type OperationPicks, type Toolpath, type ToolProfile, type Wcs,
} from '@jarvis/core/cam';
import { camGeometry } from '../cad/camGeometry.js';
import { onFloors, onHoles, planMill, type GatheredOperation } from './plan.js';

// ---- The measure ---------------------------------------------------------------------------------------------

/** Points over the part's triangles (machining coordinates), no farther apart than the spacing, filed in an XY grid. */
export interface Cloud {
    pts: Float64Array;
    x0: number;
    y0: number;
    cell: number;
    nx: number;
    ny: number;
    /** Where each cell's points start in `idx` (one more entry than cells). */
    start: Int32Array;
    idx: Int32Array;
    /** The highest point in each cell. */
    cellTop: Float64Array;
}

export function cloud(tris: Float64Array, spacing: number, cell = 1): Cloud {
    const out: number[] = [];
    const L = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    for (let t = 0; t < tris.length / 9; t++) {
        const v = (k: number) => [tris[t * 9 + k * 3], tris[t * 9 + k * 3 + 1], tris[t * 9 + k * 3 + 2]];
        let [A, B, C] = [v(0), v(1), v(2)];
        // Rows parallel to the longest edge AB, from it to the apex C: as many points as the area needs, slivers too.
        const e = [L(A, B), L(B, C), L(C, A)];
        if (e[1] >= e[0] && e[1] >= e[2]) {
            [A, B, C] = [B, C, A];
        } else if (e[2] >= e[0] && e[2] >= e[1]) {
            [A, B, C] = [C, A, B];
        }
        const base = L(A, B);
        const cr = [(B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]), (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]),
            (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])];
        const rows = Math.max(1, Math.ceil((base > 0 ? Math.hypot(cr[0], cr[1], cr[2]) / base : 0) / spacing));
        for (let j = 0; j <= rows; j++) {
            const s = j / rows;
            const P = [0, 1, 2].map((k) => A[k] + s * (C[k] - A[k]));
            const Q = [0, 1, 2].map((k) => B[k] + s * (C[k] - B[k]));
            const m = Math.max(1, Math.ceil(L(P, Q) / spacing));
            for (let i = 0; i <= (j === rows ? 0 : m); i++) {
                out.push(...[0, 1, 2].map((k) => P[k] + i / m * (Q[k] - P[k])));
            }
        }
    }
    const pts = Float64Array.from(out);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pts.length; i += 3) {
        [x0, x1, y0, y1] = [Math.min(x0, pts[i]), Math.max(x1, pts[i]), Math.min(y0, pts[i + 1]), Math.max(y1, pts[i + 1])];
    }
    const nx = Math.max(1, Math.ceil((x1 - x0) / cell) + 1);
    const ny = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
    const cellOf = (i: number) => Math.floor((pts[i + 1] - y0) / cell) * nx + Math.floor((pts[i] - x0) / cell);
    const start = new Int32Array(nx * ny + 1);
    for (let i = 0; i < pts.length; i += 3) {
        start[cellOf(i) + 1]++;
    }
    for (let k = 1; k <= nx * ny; k++) {
        start[k] += start[k - 1];
    }
    const fill = Int32Array.from(start);
    const idx = new Int32Array(pts.length / 3);
    const cellTop = new Float64Array(nx * ny).fill(-Infinity);
    for (let i = 0; i < pts.length; i += 3) {
        const c = cellOf(i);
        idx[fill[c]++] = i;
        cellTop[c] = Math.max(cellTop[c], pts[i + 2]);
    }
    return { pts, x0, y0, cell, nx, ny, start, idx, cellTop };
}

/** The tool as a convex solid of revolution, grown by the stock to leave (radially and axially). */
export interface ToolSolid {
    radius: number;
    /** How deep a point (r from the axis, h above the tip) lies inside the tool; less than 0 outside. Concave in the point. */
    depth(r: number, h: number): number;
}

export function toolSolid(p: ToolProfile, radial: number, axial: number): ToolSolid {
    const R = p.radius + radial;
    if (p.kind === 'cone') {
        const tipR = p.flat + radial;
        const n = Math.hypot(1, p.slope);
        return { radius: R, depth: (r, h0) => Math.min(R - r, h0 + axial, (h0 + axial - p.slope * (r - tipR)) / n) };
    }
    // Flat, ball and bull nose: within the corner radius of the core (r <= flat, h >= corner).
    const C = p.kind === 'flat' ? 0 : p.corner;
    const F = R - C;
    return {
        radius: R,
        depth: (r, h0) => {
            const h = h0 + axial;
            return r <= F && h >= C ? C + Math.min(F - r, h - C) : C - Math.hypot(Math.max(0, r - F), Math.max(0, C - h));
        },
    };
}

export interface Hit {
    depth: number;
    at: Vec3;
    move: number;
    kind: string;
}

/**
 * The deepest point of the part inside the tool along the moves, for feed moves and rapids apart (a rapid straight up
 * or down where the tool is counts with the feed moves: it touches only what the cut before it touched). The tool's
 * depth along a straight move is concave, so its greatest is found by golden section for each point near the move.
 * Only depths over `floor` are looked for.
 */
export function measure(path: Toolpath, tool: ToolSolid, c: Cloud, floor = 0.0005): { cut: Hit; rapid: Hit } {
    const cut: Hit = { depth: -Infinity, at: [0, 0, 0], move: -1, kind: '' };
    const rapid: Hit = { depth: -Infinity, at: [0, 0, 0], move: -1, kind: '' };
    const R = tool.radius;
    const { pts } = c;
    const g = (Math.sqrt(5) - 1) / 2;
    for (let m = 1; m < path.moves.length; m++) {
        const mv = path.moves[m];
        if (mv.kind === 'dwell') {
            continue;
        }
        const a = path.moves[m - 1].to;
        const b = mv.to;
        const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const best = mv.kind === 'rapid' && Math.hypot(dx, dy) > 1e-9 ? rapid : cut;
        const low = Math.min(a[2], b[2]);
        // A point is at most as deep in the tool as it is above the tool's lowest tip.
        const need = Math.max(floor, best.depth);
        const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - R - c.x0) / c.cell));
        const i1 = Math.min(c.nx - 1, Math.floor((Math.max(a[0], b[0]) + R - c.x0) / c.cell));
        const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - R - c.y0) / c.cell));
        const j1 = Math.min(c.ny - 1, Math.floor((Math.max(a[1], b[1]) + R - c.y0) / c.cell));
        const l2 = dx * dx + dy * dy;
        const at = (p: number, t: number) => tool.depth(Math.hypot(pts[p] - a[0] - t * dx, pts[p + 1] - a[1] - t * dy), pts[p + 2] - a[2] - t * dz);
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const k = j * c.nx + i;
                if (tool.depth(0, c.cellTop[k] - low) <= need) {
                    continue;
                }
                for (let q = c.start[k]; q < c.start[k + 1]; q++) {
                    const p = c.idx[q];
                    if (tool.depth(0, pts[p + 2] - low) <= need) {
                        continue;
                    }
                    const t = l2 > 0 ? Math.max(0, Math.min(1, ((pts[p] - a[0]) * dx + (pts[p + 1] - a[1]) * dy) / l2)) : 0;
                    if (Math.hypot(pts[p] - a[0] - t * dx, pts[p + 1] - a[1] - t * dy) >= R) {
                        continue;
                    }
                    let [lo, hi] = [0, 1];
                    let [x1, x2] = [hi - g * (hi - lo), lo + g * (hi - lo)];
                    let [f1, f2] = [at(p, x1), at(p, x2)];
                    for (let it = 0; it < 60 && hi - lo > 1e-9; it++) {
                        if (f1 < f2) {
                            [lo, x1, f1] = [x1, x2, f2];
                            x2 = lo + g * (hi - lo);
                            f2 = at(p, x2);
                        } else {
                            [hi, x2, f2] = [x2, x1, f1];
                            x1 = hi - g * (hi - lo);
                            f1 = at(p, x1);
                        }
                    }
                    const d = Math.max(f1, f2, at(p, 0), at(p, 1));
                    if (d > best.depth) {
                        Object.assign(best, { depth: d, at: [pts[p], pts[p + 1], pts[p + 2]], move: m, kind: mv.kind });
                    }
                }
            }
        }
    }
    return { cut, rapid };
}

// ---- Parts ---------------------------------------------------------------------------------------------------

// Test parts for the 2D gouge check, built with the real kernel. Model Y up; the default WCS has machining Z along +Y.

export const cylY = (r: number, x: number, z: number, y0: number, y1: number): Shape3D => makeCylinder(r, y1 - y0, [x, y0, z], [0, 1, 0]);

export function roundedBox(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, r: number): Shape3D {
    let s: Shape3D = makeBox([x0 + r, y0, z0], [x1 - r, y1, z1]).fuse(makeBox([x0, y0, z0 + r], [x1, y1, z1 - r]));
    for (const [x, z] of [[x0 + r, z0 + r], [x1 - r, z0 + r], [x0 + r, z1 - r], [x1 - r, z1 - r]]) {
        s = s.fuse(cylY(r, x, z, y0, y1));
    }
    return s.simplify();
}

/** A rounded rectangle x0..x1 by z0..z1 lofted from y0 (grown by g0) to y1 (grown by g1): a tapered prism. */
function taperedBox(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, g0: number, g1: number): Shape3D {
    const rect = (g: number) => draw([x0 - g, z0 - g]).lineTo([x1 + g, z0 - g]).lineTo([x1 + g, z1 + g]).lineTo([x0 - g, z1 + g]).close();
    // On XZ planes the sketch's (x, y) are the model's (x, z).
    const a = rect(g0).sketchOnPlane('XZ', [0, y0, 0]) as Sketch;
    const b = rect(g1).sketchOnPlane('XZ', [0, y1, 0]) as Sketch;
    return a.loftWith(b) as Shape3D;
}

/**
 * Plate: x -40..40, y 0..15, z -25..25. Through hole d10 at (-25, z 0); blind hole d8 at (-25, z 15), floor y 7;
 * slot along x 0..20 at z 15, 6 wide, floor y 10; counterbore d6 through with d12 to y 11 at (20, z -12).
 */
export function plate(): Shape3D {
    const slot = makeBox([0, 10, 12], [20, 16, 18]).fuse(cylY(3, 0, 15, 10, 16)).fuse(cylY(3, 20, 15, 10, 16));
    return makeBox([-40, 0, -25], [40, 15, 25])
        .cut(cylY(5, -25, 0, -1, 16))
        .cut(cylY(4, -25, 15, 7, 16))
        .cut(slot)
        .cut(cylY(3, 20, -12, -1, 16))
        .cut(cylY(6, 20, -12, 11, 16))
        .simplify();
}

/**
 * Pocket block: x -45..45, y 0..20, z -35..35; pocket x -40..40, z -30..30 (corner r 6), floor y 8. Islands:
 * a plain round one r 4 at (-25, -15) up to y 16; a boss r 5 at (0, -15) to y 16 with its top rounded 1.5 and its foot 1;
 * a boss r 5 at (25, -15) to y 16 chamfered 1 at top and foot; a rib x 30..40, z 10..16 joined to the wall, to y 20;
 * a square island x -30..-15, z 10..20 to y 14.
 */
export function pocketBlock(): Shape3D {
    let s: Shape3D = makeBox([-45, 0, -35], [45, 20, 35]).cut(roundedBox(-40, 40, -30, 30, 8, 21, 6));
    s = s.fuse(cylY(4, -25, -15, 8, 16));
    s = s.fuse(cylY(5, 0, -15, 8, 16).fillet(1.5, (e) => e.containsPoint([5, 16, -15])));
    s = s.fuse(cylY(5, 25, -15, 8, 16).chamfer(1, (e) => e.containsPoint([30, 16, -15])));
    s = s.fuse(makeBox([30, 8, 10], [40, 20, 16]));
    s = s.fuse(makeBox([-30, 8, 10], [-15, 14, 20]));
    s = s.simplify();
    s = s.fillet(1, (e) => e.containsPoint([5, 8, -15]));
    s = s.chamfer(1, (e) => e.containsPoint([30, 8, -15]));
    return s;
}

/** Pocket x -20..20, z -15..15 (corner r 4), floor y 6, with a floor fillet r 2, in a block x -25..25, y 0..15, z -20..20. */
export function filletPocket(): Shape3D {
    const s = makeBox([-25, 0, -20], [25, 15, 20]).cut(roundedBox(-20, 20, -15, 15, 6, 16, 4));
    return s.fillet(2, (e) => e.inBox([-21, 5.99, -16], [21, 6.01, 16]));
}

/** Tapered pocket: x -15..15, z -10..10 at the floor y 5, walls leaning out 5 degrees to the top y 15; block 50 x 15 x 40. */
export function draftPocket(): Shape3D {
    const g = 10 * Math.tan(5 * Math.PI / 180);
    return makeBox([-25, 0, -20], [25, 15, 20]).cut(taperedBox(-15, 15, -10, 10, 5, 15, 0, g)).cut(taperedBox(-15 - g, 15 + g, -10 - g, 10 + g, 15, 16, 0, 0.0001));
}

/** Overhang: the pocket's walls lean in towards the top (wider at the floor): x -15..15, z -10..10 at the top, 1 mm wider each way at the floor y 5. */
export function overhangPocket(): Shape3D {
    return makeBox([-25, 0, -20], [25, 15, 20]).cut(taperedBox(-16, 16, -11, 11, 5, 15.0, 0, -1)).cut(makeBox([-15, 14.99, -10], [15, 16, 10]));
}

/** Stepped pocket: x -20..20, z -15..15 to y 10, and within it x -8..8, z -6..6 down to y 4; block 50 x 15 x 40. */
export function steppedPocket(): Shape3D {
    return makeBox([-25, 0, -20], [25, 15, 20]).cut(roundedBox(-20, 20, -15, 15, 10, 16, 3)).cut(roundedBox(-8, 8, -6, 6, 4, 11, 2));
}

/** Open pocket: x -10..30 (open past x 25), z -10..10, floor y 8, in a block x -25..25, y 0..15, z -20..20. */
export function openPocket(): Shape3D {
    return makeBox([-25, 0, -20], [25, 15, 20]).cut(makeBox([-10, 8, -10], [30, 16, 10]));
}

/** Plate with a sloped top: the top falls from y 15 at x -20 to y 10 at x 20; z -10..10. */
export function wedge(): Shape3D {
    const profile = draw([-20, 0]).lineTo([20, 0]).lineTo([20, 10]).lineTo([-20, 15]).close();
    return profile.sketchOnPlane('XY', [0, 0, -10]).extrude(20) as Shape3D;
}

/** Plate with every top outline edge, the through hole and the pocket rim chamfered later by the operation: a plain plate with a pocket with an island. */
export function chamferPlate(): Shape3D {
    return makeBox([-30, 0, -20], [30, 12, 20])
        .cut(cylY(5, -18, 0, -1, 13))
        .cut(roundedBox(-5, 25, -12, 12, 5, 13, 4))
        .fuse(cylY(3, 12, 0, 5, 12))
        .simplify();
}

/** Pocket x -20..20, z -15..15 (corner r 3), floor y 5, with a boss r 4 at the middle, y 5..11, both its edges rounded 0.3: its foot is r 3.7, its body r 4. */
export function undercutIsland(): Shape3D {
    const boss = cylY(4, 0, 0, 5, 11).fillet(0.3);
    return makeBox([-25, 0, -20], [25, 15, 20]).cut(roundedBox(-20, 20, -15, 15, 5, 16, 3)).fuse(boss);
}

/** A step: x -20..20, z -15..15 up to y 5, and the half x -20..0 on up to y 15. */
export function lStep(): Shape3D {
    return makeBox([-20, 0, -15], [20, 5, 15]).fuse(makeBox([-20, 5, -15], [0, 15, 15])).simplify();
}

/** A plate x -20..20, y 0..10, z -15..15 with its bottom outline chamfered 1 and a through hole d 10 at the middle, its exit chamfered 1. */
export function bottomChamferPlate(): Shape3D {
    const at: [number, number, number][] = [[0, 0, 15], [0, 0, -15], [20, 0, 0], [-20, 0, 0], [5, 0, 0], [-5, 0, 0], [0, 0, 5], [0, 0, -5]];
    return makeBox([-20, 0, -15], [20, 10, 15]).cut(cylY(5, 0, 0, -1, 11)).chamfer(1, (e) => e.either(at.map((p) => (f: typeof e) => f.containsPoint(p))));
}

/** A block x -20..20, y 0..15, z -15..15 with a through hole d 10 at the middle whose top is a lip: d 8 from y 12 up. */
export function lipHole(): Shape3D {
    return makeBox([-20, 0, -15], [20, 15, 15]).cut(cylY(5, 0, 0, -1, 12)).cut(cylY(4, 0, 0, 11, 16)).simplify();
}

// ---- Planning and measuring -----------------------------------------------------------------------------------

export interface PartModel {
    shape: Shape3D;
    /** Its fine mesh, three corners a triangle, in the part's own frame. */
    tris: Float64Array;
    positions: Float32Array;
    clouds: Map<string, Cloud>;
    /** Stands for the mesh's hash in the plan. */
    id: string;
}

let parts = 0;

export function partModel(shape: Shape3D): PartModel {
    const m = shape.mesh({ tolerance: 0.001, angularTolerance: 0.1 });
    const tris = new Float64Array(m.triangles.length * 3);
    m.triangles.forEach((v, i) => {
        for (let k = 0; k < 3; k++) {
            tris[i * 3 + k] = m.vertices[v * 3 + k];
        }
    });
    return { shape, tris, positions: Float32Array.from(tris), clouds: new Map(), id: `part ${++parts}` };
}

/** The part's points in a job's machining coordinates. */
function cloudIn(part: PartModel, geometry: JobGeometry): Cloud {
    const key = JSON.stringify(geometry.frame);
    let got = part.clouds.get(key);
    if (!got) {
        const f = geometry.frame;
        const t = new Float64Array(part.tris.length);
        for (let i = 0; i < t.length; i += 3) {
            const r = [0, 1, 2].map((k) => part.tris[i + k] - f.origin[k]);
            [f.x, f.y, f.z].forEach((axis, k) => {
                t[i + k] = r[0] * axis[0] + r[1] * axis[1] + r[2] * axis[2];
            });
        }
        got = cloud(t, 0.1);
        part.clouds.set(key, got);
    }
    return got;
}

const OWN: Record<string, string> = {
    face: 'face', contour2d: 'contour', pocket2d: 'pocket', adaptive2d: 'adaptive', chamfer2d: 'chamfer', slot: 'slot', thread: 'thread',
    trace: 'trace', bore: 'bore', circular: 'circular', drill: 'drill',
};
const own = (op: MillOperation): Record<string, unknown> => (op as unknown as Record<string, Record<string, unknown>>)[OWN[op.type]] ?? {};

export interface Outcome {
    error: string | null;
    warnings: string[];
    /** The planning warning that the tool cuts into the part (partWarning), on the measured operation's toolpath. */
    into: string | null;
    /** Deepest reach into the part beyond the stock to leave, of the feed moves and of the rapids (mm, 0 when clear). */
    cut: number;
    rapid: number;
    at: Vec3 | null;
    kind: string;
    tolerance: number;
    moves: number;
    ms: number;
    /** The move reaching deepest, and the toolpath. */
    move?: number;
    path?: Toolpath;
}

/**
 * Plans the operations in order as one job, the picks read by camGeometry as the server reads them (jobs.ts), and
 * measures the last one against the part, or against `against` (the part as the operation should leave it).
 */
export function check(part: PartModel, ops: MillOperation[], wcs: Wcs = defaultWcs(), against?: PartModel, atPlunge = false): Outcome {
    const t0 = Date.now();
    const geometry = jobGeometry({ stock: defaultStock(), wcs }, part.positions);
    const c = cloudIn(against ?? part, geometry);
    const final = ops[ops.length - 1];
    if (atPlunge && final.type === 'pocket2d') {
        // The hole drilled exactly where the Plunge ramp goes down, read off that toolpath.
        const plunged = check(part, [...ops.slice(0, -1), tweak(structuredClone(final), (o) => { o.pocket.rampType = 'plunge'; })], wcs, against);
        const down = plunged.path?.moves.find((m, i) => i > 0 && m.kind === 'plunge');
        if (!down) {
            return { ...plunged, error: `the Plunge ramp gave no plunge: ${plunged.error}` };
        }
        const f = geometry.frame;
        final.pocket.rampType = 'predrill';
        final.pocket.predrilled = true;
        final.pocket.predrilledPoints = [{ kind: 'face', at: [0, 1, 2].map((k) => f.origin[k] + down.to[0] * f.x[k] + down.to[1] * f.y[k] + down.to[2] * f.z[k]) as Vec3 }];
    }
    for (const op of ops) {
        if (op.type === 'pocket2d' && op.pocket.rampType === 'predrill' && !op.pocket.predrilledPoints?.length) {
            // Far off the part to begin with: the planner then says where a hole is wanted.
            op.pocket.predrilled = true;
            op.pocket.predrilledPoints = [{ kind: 'face', at: [1e4, 1e4, 1e4] }];
        }
    }
    const gathered: GatheredOperation[] = ops.map((op) => {
        const g = (op as { geometry?: OperationPicks }).geometry;
        const tolerance = op.type === 'drill' ? 0.01 : Math.max(own(op).tolerance as number, 0.0001);
        const picked = g && g.faces.length + (g.edges?.length ?? 0) > 0
            ? camGeometry(part.shape, geometry.frame, g, {
                sameDiameter: op.type === 'drill' && op.drill.sameDiameter, ...(op.type === 'drill' && op.drill.mergeSegments ? { mergeSegments: true } : {}),
                pocket: onFloors(op), drill: onHoles(op), chains: op.type === 'trace' || onLines(op), flow: onFaces(op),
                ...(op.type === 'chamfer2d' ? { chamfer: true } : {}), tolerance,
            })
            : null;
        return { id: op.id, kind: 'plan', op, picked };
    });
    const planned = planMill({
        owner: 'gouge', job: 'gouge', geometry, mesh: { positions: part.positions }, meshHash: part.id, operations: gathered, machine: null,
        machineMissing: false, cutting: ops, fixtures: [],
    }, new Map());
    const last = ops[ops.length - 1];
    const result = planned.operations.find((p) => p.id === last.id)!;
    const o = own(last);
    const into = result.path?.warnings?.find((w) => / mm into the part near /.test(w)) ?? null;
    const base = { warnings: planned.warnings, into, tolerance: typeof o.tolerance === 'number' ? o.tolerance : 0.01 };
    // A predrill ramp: drilled where the planner asks for a hole (it names the place), as a user would.
    const asks = result.error?.match(/No pre-drilled position .*?around X(-?[\d.]+) Y(-?[\d.]+)/);
    if (asks && !atPlunge && last.type === 'pocket2d' && last.pocket.rampType === 'predrill' && (last.pocket.predrilledPoints?.length ?? 0) < 20) {
        const f = geometry.frame;
        const [x, y] = [Number(asks[1]), Number(asks[2])];
        last.pocket.predrilled = true;
        last.pocket.predrilledPoints = [...last.pocket.predrilledPoints ?? [], { kind: 'face', at: [0, 1, 2].map((k) => f.origin[k] + x * f.x[k] + y * f.y[k]) as Vec3 }];
        return check(part, ops, wcs, against);
    }
    if (!result.path) {
        return { ...base, error: result.error, cut: NaN, rapid: NaN, at: null, kind: '', moves: 0, ms: Date.now() - t0 };
    }
    const stock = o.stockToLeave === true ? { radial: Number(o.radialStock ?? 0), axial: Number(o.axialStock ?? 0) } : { radial: 0, axial: 0 };
    const m = measure(result.path, toolSolid(toolProfile(last.tool), stock.radial, stock.axial), c);
    const worst = m.cut.depth >= m.rapid.depth ? m.cut : m.rapid;
    return {
        ...base, error: null, cut: Math.max(0, m.cut.depth), rapid: Math.max(0, m.rapid.depth), at: worst.depth > 0 ? worst.at : null, kind: worst.kind,
        moves: result.path.moves.length, ms: Date.now() - t0, move: worst.move, path: result.path,
    };
}

let n = 0;
const tool = (type = 'flat end mill', diameter = 6, extra: Record<string, number> = {}): CamTool => {
    const t = newTool(type, `t${++n}`, n);
    t.body.diameter = diameter;
    t.body['shaft-diameter'] = diameter;
    Object.assign(t.body, extra);
    return t;
};

export const make = {
    tool,
    face: (t = tool('flat end mill', 20)) => newFaceOperation(`o${++n}`, 'Face', t),
    contour: (picks: OperationPicks, t = tool()) => ({ ...newContourOperation(`o${++n}`, 'Contour', t), geometry: picks }),
    pocket: (picks: OperationPicks, t = tool()) => ({ ...newPocketOperation(`o${++n}`, 'Pocket', t), geometry: picks }),
    adaptive: (picks: OperationPicks, t = tool()) => ({ ...newAdaptiveOperation(`o${++n}`, 'Adaptive', t), geometry: picks }),
    slot: (picks: OperationPicks, t = tool()) => ({ ...newSlotOperation(`o${++n}`, 'Slot', t), geometry: picks }),
    trace: (picks: OperationPicks, t = tool()) => ({ ...newTraceOperation(`o${++n}`, 'Trace', t), geometry: picks }),
    bore: (picks: OperationPicks, t = tool()) => ({ ...newBoreOperation(`o${++n}`, 'Bore', t), geometry: picks }),
    circular: (picks: OperationPicks, t = tool()) => ({ ...newCircularOperation(`o${++n}`, 'Circular', t), geometry: picks }),
    thread: (picks: OperationPicks, t = tool('thread mill', 6)) => ({ ...newThreadOperation(`o${++n}`, 'Thread', t), geometry: picks }),
    chamfer: (picks: OperationPicks, t = tool('chamfer mill', 6)) => ({ ...newChamferOperation(`o${++n}`, 'Chamfer', t), geometry: picks }),
    drill: (picks: OperationPicks, t = tool('drill', 5)) => ({ ...newDrillOperation(`o${++n}`, 'Drill', t), geometry: picks }),
};

// ---- Cases ---------------------------------------------------------------------------------------------------

export interface Case {
    part: string;
    name: string;
    ops: () => MillOperation[];
    wcs?: Wcs;
    /** Cuts into the part because that is what was asked. */
    told?: string;
    /** The part as the operation should leave it (a chamfered edge), measured against in place of the part. */
    target?: string;
    /** The picks are refused, with a problem saying this. */
    refused?: string;
    /** A pocket with the Predrill ramp and its hole exactly where the Plunge ramp goes down. */
    atPlunge?: boolean;
}

const F = (at: Vec3, normal: Vec3): OperationPicks => ({ faces: [{ at, normal }] });
const E = (...edges: Vec3[]): OperationPicks => ({ faces: [], edges });
const tweak = <T extends MillOperation>(op: T, f: (o: T) => void): T => { f(op); return op; };
const below = <T extends MillOperation>(op: T, by: number): T => tweak(op, (o) => { o.heights.bottom = { ...o.heights.bottom, offset: -by }; });

export const PARTS: Record<string, () => Shape3D> = {
    plate,
    pocket: pocketBlock,
    fillet: filletPocket,
    draft: draftPocket,
    overhang: overhangPocket,
    stepped: steppedPocket,
    open: openPocket,
    wedge,
    chamfer: chamferPlate,
    undercut: undercutIsland,
    lstep: lStep,
    bottomCh: bottomChamferPlate,
    lip: lipHole,
    pocketBelow: () => pocketBlock().mirror('XZ', [0, 10, 0]),
    pocketSide: () => pocketBlock().rotate(-90, [0, 0, 0], [0, 0, 1]),
};

const FROM_BELOW: Wcs = { z: '-y', x: '+x', from: 'stock', point: ['center', 'center', 'max'] };
const FROM_SIDE: Wcs = { z: '+x', x: '+z', from: 'stock', point: ['center', 'center', 'max'] };

// Picks on the plate.
const PLATE_TOP = E([0, 15, 25]);
const PLATE_BOTTOM = E([0, 0, 25]);
const PLATE_SIDE = F([40, 7, 0], [1, 0, 0]);
const THRU_WALL = F([-20, 7, 0], [-1, 0, 0]);
const THRU_TOP = E([-20, 15, 0]);
const THRU_BOTTOM = E([-20, 0, 0]);
const BLIND_WALL = F([-21, 11, 15], [-1, 0, 0]);
const BLIND_TOP = E([-21, 15, 15]);
const BLIND_BOTTOM = E([-21, 7, 15]);
const CB_WALL = F([26, 13, -12], [-1, 0, 0]);
const CB_SMALL = F([23, 5, -12], [-1, 0, 0]);
const SLOT_FLOOR = F([10, 10, 15], [0, 1, 0]);

const POCKET_FLOOR = F([0, 8, 25], [0, 1, 0]);

const contourVariants = (picks: OperationPicks, part: string, label: string, depth = 0): Case[] => {
    const c = () => below(make.contour(picks), depth);
    return [
        { part, name: `${label}: contour`, ops: () => [c()] },
        { part, name: `${label}: contour, no leads, one depth`, ops: () => [tweak(c(), (o) => { o.contour.leadIn.on = false; o.contour.multipleDepths = false; })] },
        { part, name: `${label}: contour, perpendicular leads`, ops: () => [tweak(c(), (o) => { o.contour.leadIn = { ...o.contour.leadIn, perpendicular: true, radius: 2 }; })] },
        { part, name: `${label}: contour, ramp`, ops: () => [tweak(c(), (o) => { o.contour.ramp = true; })] },
        { part, name: `${label}: contour, tabs`, ops: () => [tweak(c(), (o) => { o.contour.tabs = true; })] },
        { part, name: `${label}: contour, roughing + finishing passes`, ops: () => [tweak(c(), (o) => { o.contour.roughingPasses = true; o.contour.roughingCount = 2; o.contour.finishingPasses = true; o.contour.finishingCount = 2; o.contour.finishingStepover = 0.3; })] },
        { part, name: `${label}: contour, keep tool down`, ops: () => [tweak(c(), (o) => { o.contour.keepToolDown = true; o.contour.stayDownDistance = 100; })] },
        { part, name: `${label}: contour, stock 0.3/0.2`, ops: () => [tweak(c(), (o) => { o.contour.stockToLeave = true; o.contour.radialStock = 0.3; o.contour.axialStock = 0.2; })] },
        { part, name: `${label}: contour, conventional, sharp corners`, ops: () => [tweak(c(), (o) => { o.contour.direction = 'conventional'; o.contour.cornerMode = 'sharp'; })] },
        { part, name: `${label}: contour, ball 6`, ops: () => [below(make.contour(picks, make.tool('ball end mill', 6)), depth)] },
        { part, name: `${label}: contour, bull 6 r1`, ops: () => [below(make.contour(picks, make.tool('bull nose end mill', 6, { 'corner-radius': 1 })), depth)] },
    ];
};

/** The pockets whose plunge point once missed a pre-drilled hole there (it lay on the edge of the start area). */
const PLUNGE_HOLES = ['floor fillet', 'draft walls', 'overhang', 'stepped lower', 'open side'];

const pocketVariants = (picks: OperationPicks, part: string, label: string, wcs?: Wcs, told?: string): Case[] => {
    const p = () => make.pocket(picks);
    const list: Case[] = [
        { part, name: `${label}: pocket`, ops: () => [p()] },
        ...(['plunge', 'profile', 'zigzag', 'predrill'] as const).map((r): Case => ({ part, name: `${label}: pocket, ramp ${r}`, ops: () => [tweak(p(), (o) => { o.pocket.rampType = r; })] })),
        { part, name: `${label}: pocket, no keep down`, ops: () => [tweak(p(), (o) => { o.pocket.keepToolDown = false; })] },
        { part, name: `${label}: pocket, 2 finishing passes`, ops: () => [tweak(p(), (o) => { o.pocket.finishingPass = true; o.pocket.finishingCount = 2; o.pocket.finishingStepover = 0.3; })] },
        { part, name: `${label}: pocket, stock 0.3/0.2`, ops: () => [tweak(p(), (o) => { o.pocket.stockToLeave = true; o.pocket.radialStock = 0.3; o.pocket.axialStock = 0.2; })] },
        { part, name: `${label}: pocket, rest after 12 mm, 4 mm tool`, ops: () => [tweak(make.pocket(picks, make.tool('flat end mill', 4)), (o) => { o.rest = { source: 'tool', diameter: 12, cornerRadius: 0, stockToLeave: 0 }; })] },
        { part, name: `${label}: pocket, bull 6 r1`, ops: () => [make.pocket(picks, make.tool('bull nose end mill', 6, { 'corner-radius': 1 }))] },
        { part, name: `${label}: adaptive`, ops: () => [make.adaptive(picks)] },
        { part, name: `${label}: adaptive, stock 0.3/0.2`, ops: () => [tweak(make.adaptive(picks), (o) => { o.adaptive.stockToLeave = true; o.adaptive.radialStock = 0.3; o.adaptive.axialStock = 0.2; })] },
        ...(PLUNGE_HOLES.includes(label) ? [{ part, name: `${label}: pocket, pre-drilled hole at the plunge point`, atPlunge: true, ops: () => [tweak(p(), (o) => { o.pocket.rampType = 'predrill'; })] }] : []),
    ];
    return list.map((c) => ({ ...c, ...(wcs ? { wcs } : {}), ...(told ? { told } : {}) }));
};

const holeVariants = (label: string, wall: OperationPicks, top: OperationPicks, bottom: OperationPicks, small = false): Case[] => {
    const t = () => make.tool('flat end mill', small ? 4 : 6);
    const out: Case[] = [];
    for (const [how, picks] of [['wall', wall], ['top edge', top], ['bottom edge', bottom]] as const) {
        out.push(
            { part: 'plate', name: `${label} by ${how}: contour`, ops: () => [make.contour(picks, t())] },
            { part: 'plate', name: `${label} by ${how}: bore`, ops: () => [make.bore(picks, t())] },
            { part: 'plate', name: `${label} by ${how}: bore, passes + finishing`, ops: () => [tweak(make.bore(picks, t()), (o) => { o.bore.multiplePasses = true; o.bore.stepovers = 2; o.bore.stepover = 0.5; o.bore.finishingPass = true; o.bore.finishingStepover = 0.1; })] },
            { part: 'plate', name: `${label} by ${how}: circular`, ops: () => [make.circular(picks, t())] },
            { part: 'plate', name: `${label} by ${how}: circular, lead to centre, passes`, ops: () => [tweak(make.circular(picks, t()), (o) => { o.circular.leadToCenter = true; o.circular.multiplePasses = true; o.circular.stepovers = 2; o.circular.stepover = 0.5; })] },
            { part: 'plate', name: `${label} by ${how}: thread`, ops: () => [make.thread(picks, make.tool('thread mill', small ? 4 : 6))] },
            { part: 'plate', name: `${label} by ${how}: drill`, ops: () => [make.drill(picks, make.tool('drill', small ? 3 : 5))] },
        );
    }
    return out;
};

export const CASES: Case[] = [
    { part: 'plate', name: 'face over the top', ops: () => [make.face()] },
    ...contourVariants(PLATE_TOP, 'plate', 'plate by top edge', 15),
    ...contourVariants(PLATE_BOTTOM, 'plate', 'plate by bottom edge'),
    ...contourVariants(PLATE_SIDE, 'plate', 'plate by side wall'),
    { part: 'plate', name: 'plate by side wall: contour, taper 3 deg', told: 'a taper leans the cut into an upright wall', ops: () => [tweak(make.contour(PLATE_SIDE), (o) => { o.contour.taperAngle = 3; })] },
    ...holeVariants('through hole', THRU_WALL, THRU_TOP, THRU_BOTTOM),
    ...holeVariants('blind hole', BLIND_WALL, BLIND_TOP, BLIND_BOTTOM),
    ...holeVariants('counterbore small', CB_SMALL, E([23, 11, -12]), E([23, 0, -12]), true),
    { part: 'plate', name: 'counterbore wide by wall: contour', ops: () => [make.contour(CB_WALL)] },
    { part: 'plate', name: 'counterbore wide by wall: bore', ops: () => [make.bore(CB_WALL)] },
    { part: 'plate', name: 'slot by floor: slot', ops: () => [make.slot(SLOT_FLOOR)] },
    { part: 'plate', name: 'slot by floor: pocket 4 mm', ops: () => [make.pocket(SLOT_FLOOR, make.tool('flat end mill', 4))] },
    { part: 'plate', name: 'slot by floor: contour 4 mm', ops: () => [make.contour(SLOT_FLOOR, make.tool('flat end mill', 4))] },
    { part: 'plate', name: 'chamfer plate top edge', target: 'plateOutlineCh', ops: () => [make.chamfer(PLATE_TOP)] },
    { part: 'plate', name: 'chamfer through hole top edge', target: 'plateThruCh', ops: () => [make.chamfer(THRU_TOP)] },
    { part: 'plate', name: 'chamfer blind hole top edge', target: 'plateBlindCh', ops: () => [make.chamfer(BLIND_TOP)] },
    { part: 'plate', name: 'chamfer slot top edge', target: 'plateSlotCh', ops: () => [make.chamfer(E([10, 15, 12]))] },
    { part: 'plate', name: 'trace top edge centre, 0.5 down', told: 'the tool centre on the outline edge', ops: () => [tweak(make.trace(PLATE_TOP), (o) => { o.trace.axialOffset = -0.5; })] },
    ...(['left', 'right'] as const).map((side): Case => ({ part: 'plate', name: `trace top edge ${side}, 0.5 down`, ...(side === 'left' ? { told: 'beside the edge over the part' } : {}), ops: () => [tweak(make.trace(PLATE_TOP), (o) => { o.trace.compensation = side; o.trace.axialOffset = -0.5; })] })),
    ...pocketVariants(POCKET_FLOOR, 'pocket', 'islands'),
    { part: 'pocket', name: 'islands: pocket, stock 0.3/0.2, a level 0.1 over an island top', ops: () => [tweak(make.pocket(POCKET_FLOOR), (o) => { o.pocket.stockToLeave = true; o.pocket.radialStock = 0.3; o.pocket.axialStock = 0.2; o.pocket.maxStepdown = 2.3; })] },
    { part: 'pocket', name: 'islands: adaptive, stock 0.3/0.2, a level 0.1 over an island top', ops: () => [tweak(make.adaptive(POCKET_FLOOR), (o) => { o.adaptive.stockToLeave = true; o.adaptive.radialStock = 0.3; o.adaptive.axialStock = 0.2; o.adaptive.maxStepdown = 2.3; })] },
    { part: 'pocket', name: 'islands: contour by floor', ops: () => [make.contour(POCKET_FLOOR)] },
    { part: 'pocket', name: 'islands: pocket by top rim', ops: () => [make.pocket(E([0, 20, 30]))] },
    { part: 'pocket', name: 'islands: chamfer pocket rim', target: 'pocketRimCh', ops: () => [make.chamfer(E([0, 20, 30]))] },
    { part: 'pocket', name: 'islands: contour round island wall', ops: () => [make.contour(F([-21, 12, -15], [1, 0, 0]))] },
    { part: 'pocket', name: 'islands: contour rounded boss wall', ops: () => [make.contour(F([5, 12, -15], [1, 0, 0]))] },
    { part: 'pocket', name: 'islands: contour chamfered boss wall', ops: () => [make.contour(F([30, 12, -15], [1, 0, 0]))] },
    { part: 'pocket', name: 'islands: circular round island', refused: 'outside of a round boss', ops: () => [make.circular(F([-21, 12, -15], [1, 0, 0]))] },
    ...pocketVariants(F([-15, 5, 10], [0, 1, 0]), 'undercut', 'undercut boss'),
    { part: 'undercut', name: 'undercut boss: contour by floor', ops: () => [make.contour(F([-15, 5, 10], [0, 1, 0]))] },
    { part: 'undercut', name: 'undercut boss: contour by boss wall', ops: () => [make.contour(F([4, 8, 0], [1, 0, 0]))] },
    { part: 'undercut', name: 'undercut boss: contour by boss foot edge', ops: () => [make.contour(E([3.7, 5, 0]))] },
    { part: 'undercut', name: 'undercut boss: circular by boss wall', refused: 'outside of a round boss', ops: () => [make.circular(F([4, 8, 0], [1, 0, 0]))] },
    { part: 'undercut', name: 'undercut boss: pocket by boss foot edge', ops: () => [make.pocket(E([3.7, 5, 0]))] },
    { part: 'lstep', name: 'step: contour by step outline edge', ops: () => [make.contour(E([10, 5, 15]))] },
    { part: 'lstep', name: 'step: contour by step face', ops: () => [make.contour(F([10, 5, 0], [0, 1, 0]))] },
    { part: 'lstep', name: 'step: contour by step side wall', ops: () => [make.contour(F([20, 2, 0], [1, 0, 0]))] },
    { part: 'bottomCh', name: 'bottom chamfer: contour by bottom outline edge', ops: () => [make.contour(E([0, 0, 14]))] },
    { part: 'bottomCh', name: 'bottom chamfer: contour by side wall', ops: () => [make.contour(F([20, 5, 0], [1, 0, 0]))] },
    { part: 'bottomCh', name: 'bottom chamfer: contour hole by bottom edge', told: 'the opening is wider at its foot (an exit chamfer): an overhang', ops: () => [make.contour(E([6, 0, 0]))] },
    { part: 'bottomCh', name: 'bottom chamfer: contour hole by wall', ops: () => [make.contour(F([5, 5, 0], [-1, 0, 0]))] },
    { part: 'bottomCh', name: 'bottom chamfer: bore hole by bottom edge', refused: 'Pick the holes to bore', ops: () => [make.bore(E([6, 0, 0]))] },
    // Inside loops with the opening narrower higher up: cut straight down from the picked loop, as the reference does.
    ...(['contour', 'bore', 'circular'] as const).map((how): Case => ({ part: 'lip', name: `lip hole: ${how} by the wide wall`, told: 'a lip over the hole: the opening is narrower higher up', ops: () => [make[how](F([5, 6, 0], [-1, 0, 0]))] })),
    { part: 'lip', name: 'lip hole: contour by the lip wall', ops: () => [make.contour(F([4, 13.5, 0], [-1, 0, 0]))] },
    { part: 'overhang', name: 'overhang: contour by floor', told: 'the floor reaches under the walls', ops: () => [make.contour(F([0, 5, 0], [0, 1, 0]))] },
    ...pocketVariants(F([0, 6, 0], [0, 1, 0]), 'fillet', 'floor fillet'),
    { part: 'fillet', name: 'floor fillet: contour by floor', ops: () => [make.contour(F([0, 6, 0], [0, 1, 0]))] },
    { part: 'fillet', name: 'floor fillet: contour by wall', ops: () => [make.contour(F([20, 10, 0], [-1, 0, 0]))] },
    ...pocketVariants(F([0, 5, 0], [0, 1, 0]), 'draft', 'draft walls'),
    { part: 'draft', name: 'draft walls: contour by floor', ops: () => [make.contour(F([0, 5, 0], [0, 1, 0]))] },
    { part: 'draft', name: 'draft walls: contour by floor, taper 5 deg', ops: () => [tweak(make.contour(F([0, 5, 0], [0, 1, 0])), (o) => { o.contour.taperAngle = 5; })] },
    { part: 'draft', name: 'draft walls: adaptive, taper 5 deg', ops: () => [tweak(make.adaptive(F([0, 5, 0], [0, 1, 0])), (o) => { o.adaptive.taperAngle = 5; })] },
    { part: 'draft', name: 'draft walls: contour by sloped wall', ops: () => [make.contour(F([15.4375, 10, 0], [-0.9962, 0.0872, 0]))] },
    ...pocketVariants(F([0, 5, 0], [0, 1, 0]), 'overhang', 'overhang', undefined, 'the floor reaches under the walls'),
    ...pocketVariants(F([0, 4, 0], [0, 1, 0]), 'stepped', 'stepped lower'),
    ...pocketVariants(F([15, 10, 0], [0, 1, 0]), 'stepped', 'stepped upper'),
    { part: 'stepped', name: 'stepped: contour by lower floor', ops: () => [make.contour(F([0, 4, 0], [0, 1, 0]))] },
    { part: 'stepped', name: 'stepped: contour by upper floor', ops: () => [make.contour(F([15, 10, 0], [0, 1, 0]))] },
    ...pocketVariants(F([0, 8, 0], [0, 1, 0]), 'open', 'open side'),
    { part: 'wedge', name: 'wedge: trace sloped edge centre', told: 'the tool centre on the edge', ops: () => [tweak(make.trace(E([0, 12.5, 10])), (o) => { o.trace.axialOffset = -0.5; })] },
    ...(['left', 'right'] as const).map((side): Case => ({ part: 'wedge', name: `wedge: trace sloped edge ${side}, 0.5 down`, ...(side === 'right' ? { told: 'beside the edge over the rising slope' } : {}), ops: () => [tweak(make.trace(E([0, 12.5, 10])), (o) => { o.trace.compensation = side; o.trace.axialOffset = -0.5; })] })),
    { part: 'wedge', name: 'wedge: trace sloped edge right, ball', told: 'beside the edge over the rising slope', ops: () => [tweak(make.trace(E([0, 12.5, 10]), make.tool('ball end mill', 6)), (o) => { o.trace.compensation = 'right'; })] },
    { part: 'chamfer', name: 'chamfer plate: outline', target: 'chOutlineCh', ops: () => [make.chamfer(E([0, 12, 20]))] },
    { part: 'chamfer', name: 'chamfer plate: hole', target: 'chHoleCh', ops: () => [make.chamfer(E([-13, 12, 0]))] },
    { part: 'chamfer', name: 'chamfer plate: pocket rim', target: 'chRimCh', ops: () => [make.chamfer(E([10, 12, 12]))] },
    { part: 'chamfer', name: 'chamfer plate: island top', target: 'chIslandCh', ops: () => [make.chamfer(E([15, 12, 0]))] },
    { part: 'chamfer', name: 'chamfer plate: pocket floor face', refused: 'foot of a wall', ops: () => [make.chamfer(F([0, 5, 0], [0, 1, 0]))] },
    ...pocketVariants(F([0, 12, 25], [0, -1, 0]), 'pocketBelow', 'from below', FROM_BELOW),
    { part: 'pocketBelow', name: 'from below: contour by floor', wcs: FROM_BELOW, ops: () => [make.contour(F([0, 12, 25], [0, -1, 0]))] },
    { part: 'pocketBelow', name: 'from below: contour outline by wall', wcs: FROM_BELOW, ops: () => [make.contour(F([45, 10, 0], [1, 0, 0]))] },
    { part: 'plate', name: 'plate from below: contour by bottom edge', wcs: FROM_BELOW, ops: () => [make.contour(PLATE_BOTTOM)] },
    { part: 'plate', name: 'plate from below: contour by top edge (far side)', wcs: FROM_BELOW, ops: () => [make.contour(PLATE_TOP)] },
    { part: 'plate', name: 'plate from below: contour by side wall', wcs: FROM_BELOW, ops: () => [make.contour(PLATE_SIDE)] },
    { part: 'plate', name: 'plate from below: through hole contour by wall', wcs: FROM_BELOW, ops: () => [make.contour(THRU_WALL)] },
    { part: 'plate', name: 'plate from below: through hole bore by bottom edge', wcs: FROM_BELOW, ops: () => [make.bore(THRU_BOTTOM)] },
    { part: 'plate', name: 'plate from below: face', wcs: FROM_BELOW, ops: () => [make.face()] },
    ...pocketVariants(F([8, 0, 25], [1, 0, 0]), 'pocketSide', 'on a side', FROM_SIDE),
    { part: 'pocketSide', name: 'on a side: contour by floor', wcs: FROM_SIDE, ops: () => [make.contour(F([8, 0, 25], [1, 0, 0]))] },
    { part: 'pocketSide', name: 'on a side: chamfer rim', wcs: FROM_SIDE, target: 'pocketSideRimCh', ops: () => [make.chamfer(E([20, 0, 30]))] },
];

/** The part with the edges through these points chamfered 0.5 (the chamfer operation's default width). */
const chamfered = (base: () => Shape3D, points: Vec3[]) => () => base().chamfer(0.5, (e) => e.either(points.map((p) => (f: typeof e) => f.containsPoint(p))));
const ring = (x: number, y: number, z: number, r: number): Vec3[] => [[x + r, y, z], [x - r, y, z], [x, y, z + r], [x, y, z - r]];
const corners = (x0: number, x1: number, z0: number, z1: number, r: number, y: number): Vec3[] => [[x0, z0, -1], [x1, z0, 1], [x0, z1, -1], [x1, z1, 1]]
    .map(([x, z, s]) => [x + s * r * Math.SQRT1_2, y, z + (z === z0 ? -1 : 1) * r * Math.SQRT1_2] as Vec3);
Object.assign(PARTS, {
    plateOutlineCh: chamfered(plate, [[0, 15, 25], [0, 15, -25], [40, 15, 0], [-40, 15, 0]]),
    plateThruCh: chamfered(plate, ring(-25, 15, 0, 5)),
    plateBlindCh: chamfered(plate, ring(-25, 15, 15, 4)),
    plateSlotCh: chamfered(plate, [[10, 15, 12], [10, 15, 18], [-3, 15, 15], [23, 15, 15]]),
    chOutlineCh: chamfered(chamferPlate, [[0, 12, 20], [0, 12, -20], [30, 12, 0], [-30, 12, 0]]),
    chHoleCh: chamfered(chamferPlate, ring(-18, 12, 0, 5)),
    chRimCh: chamfered(chamferPlate, [[10, 12, 12], [10, 12, -12], [-5, 12, 0], [25, 12, 0], ...corners(-1, 21, -8, 8, 4, 12)]),
    chIslandCh: chamfered(chamferPlate, ring(12, 12, 0, 3)),
    pocketRimCh: chamfered(pocketBlock, [[0, 20, 30], [0, 20, -30], [40, 20, 0], [-40, 20, 0], [30, 20, 13], [35, 20, 10], [35, 20, 16], [40, 20, 20], ...corners(-34, 34, -24, 24, 6, 20)]),
});
PARTS.pocketSideRimCh = () => PARTS.pocketRimCh().rotate(-90, [0, 0, 0], [0, 0, 1]);

const models = new Map<string, PartModel>();
export const model = (name: string): PartModel => {
    let m = models.get(name);
    if (!m) {
        m = partModel(PARTS[name]());
        models.set(name, m);
    }
    return m;
};
