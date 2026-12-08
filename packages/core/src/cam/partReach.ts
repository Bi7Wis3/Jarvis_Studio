// Whether a 2D toolpath's tool reaches into the part itself, beyond its tolerance and the stock it should leave: the
// part's mesh in a bounding volume tree seen along the tool, and the tool's depth into each triangle near a move found
// by branch and bound. Most of the part is ruled out a whole branch at a time, so this costs little on a toolpath that
// stays clear.

import { taperFromAxis } from './chamfer2d';
import type { Frame, MillOperation, Vec3 } from './job';
import { ownSettings } from './operations';
import { toolProfile, type ToolProfile } from './simulate';
import type { MoveKind, Toolpath } from './toolpath';

/** The part's triangles in machining coordinates, in a tree of boxes seen along the tool. */
export interface PartIndex {
    /** Nine numbers a triangle. */
    tris: Float64Array;
    /** Min X, min Y, max X, max Y, max Z and min Z of each triangle. */
    box: Float64Array;
    /** The middle (X, Y) of each triangle seen along the tool, and how far its corners lie from it. */
    disc: Float64Array;
    /** The triangles in the order of the tree's leaves. */
    order: Int32Array;
    /** Each node's box (as `box`), its range in `order` (from, to) and its children (-1 for a leaf); node 0 is the root. */
    nodeBox: Float64Array;
    nodeRange: Int32Array;
    nodeKids: Int32Array;
}

/** Triangles in a leaf of the tree. */
const LEAF = 8;

/** The part's mesh (its own frame; `indices` absent: three corners a triangle in order) in machining coordinates. */
export function partIndex(positions: ArrayLike<number>, indices: ArrayLike<number> | null | undefined, frame: Frame): PartIndex {
    const count = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
    const f = frame;
    const corners = new Float64Array(count * 9);
    let [lx, ly, hx, hy] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let t = 0; t < count; t++) {
        for (let k = 0; k < 3; k++) {
            const v = indices ? indices[t * 3 + k] * 3 : t * 9 + k * 3;
            const r0 = positions[v] - f.origin[0];
            const r1 = positions[v + 1] - f.origin[1];
            const r2 = positions[v + 2] - f.origin[2];
            for (let c = 0; c < 3; c++) {
                const axis = c === 0 ? f.x : c === 1 ? f.y : f.z;
                corners[t * 9 + k * 3 + c] = r0 * axis[0] + r1 * axis[1] + r2 * axis[2];
            }
            [lx, ly, hx, hy] = [Math.min(lx, corners[t * 9 + k * 3]), Math.min(ly, corners[t * 9 + k * 3 + 1]), Math.max(hx, corners[t * 9 + k * 3]), Math.max(hy, corners[t * 9 + k * 3 + 1])];
        }
    }
    // A long triangle (a face fanned out from its openings) is cut in two across its longest side, seen along the tool,
    // until no piece is longer than a tenth of the part (and 4 mm): its box in the tree then stays near it.
    const longest = Math.max(4, Math.hypot(hx - lx, hy - ly) / 10);
    const out: number[] = [];
    const split: number[] = [];
    for (let t = 0; t < count; t++) {
        const o = t * 9;
        const c = corners;
        if (Math.max(Math.hypot(c[o + 3] - c[o], c[o + 4] - c[o + 1]), Math.hypot(c[o + 6] - c[o + 3], c[o + 7] - c[o + 4]), Math.hypot(c[o] - c[o + 6], c[o + 1] - c[o + 7])) <= longest) {
            for (let k = 0; k < 9; k++) {
                out.push(c[o + k]);
            }
            continue;
        }
        split.push(...corners.subarray(o, o + 9));
        while (split.length) {
            const v = split.splice(split.length - 9, 9);
            const len = (i: number, j: number) => Math.hypot(v[j] - v[i], v[j + 1] - v[i + 1]);
            const sides = [len(0, 3), len(3, 6), len(6, 0)];
            const e = sides.indexOf(Math.max(...sides));
            if (sides[e] <= longest) {
                out.push(...v);
                continue;
            }
            // The side from corner e to the next, halved: two triangles with the corner opposite it.
            const [p, q, r] = [e * 3, ((e + 1) % 3) * 3, ((e + 2) % 3) * 3];
            const m = [(v[p] + v[q]) / 2, (v[p + 1] + v[q + 1]) / 2, (v[p + 2] + v[q + 2]) / 2];
            split.push(v[p], v[p + 1], v[p + 2], ...m, v[r], v[r + 1], v[r + 2], ...m, v[q], v[q + 1], v[q + 2], v[r], v[r + 1], v[r + 2]);
        }
    }
    const n = out.length / 9;
    const tris = Float64Array.from(out);
    const box = new Float64Array(n * 6);
    const disc = new Float64Array(n * 3);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let t = 0; t < n; t++) {
        let [ax, ay, bx, by, top, foot] = [Infinity, Infinity, -Infinity, -Infinity, -Infinity, Infinity];
        for (let k = 0; k < 3; k++) {
            const [x, y, z] = [tris[t * 9 + k * 3], tris[t * 9 + k * 3 + 1], tris[t * 9 + k * 3 + 2]];
            [ax, ay, bx, by, top, foot] = [Math.min(ax, x), Math.min(ay, y), Math.max(bx, x), Math.max(by, y), Math.max(top, z), Math.min(foot, z)];
        }
        box.set([ax, ay, bx, by, top, foot], t * 6);
        const cx = (tris[t * 9] + tris[t * 9 + 3] + tris[t * 9 + 6]) / 3;
        const cy = (tris[t * 9 + 1] + tris[t * 9 + 4] + tris[t * 9 + 7]) / 3;
        let r = 0;
        for (let k = 0; k < 3; k++) {
            r = Math.max(r, Math.sqrt((tris[t * 9 + k * 3] - cx) ** 2 + (tris[t * 9 + k * 3 + 1] - cy) ** 2));
        }
        disc.set([cx, cy, r], t * 3);
        [x0, y0, x1, y1] = [Math.min(x0, cx), Math.min(y0, cy), Math.max(x1, cx), Math.max(y1, cy)];
    }
    // Triangles in the order of a Z curve through their middles, so neighbours in the order lie near each other.
    const spread = (v: number) => {
        let x = v & 0xffff;
        x = (x | (x << 8)) & 0x00ff00ff;
        x = (x | (x << 4)) & 0x0f0f0f0f;
        x = (x | (x << 2)) & 0x33333333;
        return (x | (x << 1)) & 0x55555555;
    };
    const sx = 65535 / Math.max(x1 - x0, 1e-9);
    const sy = 65535 / Math.max(y1 - y0, 1e-9);
    const code = new Uint32Array(n);
    for (let t = 0; t < n; t++) {
        code[t] = (spread(Math.floor((disc[t * 3] - x0) * sx)) | (spread(Math.floor((disc[t * 3 + 1] - y0) * sy)) << 1)) >>> 0;
    }
    const order = Int32Array.from({ length: n }, (_, i) => i).sort((p, q) => code[p] - code[q]);
    // Halves of each range down to leaves; each node's box holds its triangles'.
    const nodes = Math.max(1, 2 * Math.ceil(n / LEAF));
    let nodeBox = new Float64Array(nodes * 6);
    let nodeRange = new Int32Array(nodes * 2);
    let nodeKids = new Int32Array(nodes * 2);
    let used = 0;
    const make = (from: number, to: number): number => {
        const k = used++;
        if (k * 6 >= nodeBox.length) {
            const grow = <T extends Float64Array | Int32Array>(a: T, per: number): T => {
                const b = new (a.constructor as { new (n: number): T })(a.length * 2);
                b.set(a);
                return b.length >= (k + 1) * per ? b : grow(b, per);
            };
            [nodeBox, nodeRange, nodeKids] = [grow(nodeBox, 6), grow(nodeRange, 2), grow(nodeKids, 2)];
        }
        nodeRange[k * 2] = from;
        nodeRange[k * 2 + 1] = to;
        if (to - from <= LEAF) {
            nodeKids[k * 2] = nodeKids[k * 2 + 1] = -1;
            const b = [Infinity, Infinity, -Infinity, -Infinity, -Infinity, Infinity];
            for (let i = from; i < to; i++) {
                const o = order[i] * 6;
                b[0] = Math.min(b[0], box[o]);
                b[1] = Math.min(b[1], box[o + 1]);
                b[2] = Math.max(b[2], box[o + 2]);
                b[3] = Math.max(b[3], box[o + 3]);
                b[4] = Math.max(b[4], box[o + 4]);
                b[5] = Math.min(b[5], box[o + 5]);
            }
            nodeBox.set(b, k * 6);
            return k;
        }
        const mid = (from + to) >> 1;
        const l = make(from, mid);
        const r = make(mid, to);
        nodeKids[k * 2] = l;
        nodeKids[k * 2 + 1] = r;
        for (let c = 0; c < 6; c++) {
            const pick = c === 0 || c === 1 || c === 5 ? Math.min : Math.max;
            nodeBox[k * 6 + c] = pick(nodeBox[l * 6 + c], nodeBox[r * 6 + c]);
        }
        return k;
    };
    make(0, n);
    return { tris, box, disc, order, nodeBox: nodeBox.slice(0, used * 6), nodeRange: nodeRange.slice(0, used * 2), nodeKids: nodeKids.slice(0, used * 2) };
}

/**
 * The tool as a convex solid of revolution, grown by the stock to leave (radially and axially): how deep a point r from
 * the axis and h above the tip lies inside it (less than 0 outside). The depth falls with r, rises with h, and is
 * 1-Lipschitz and concave in the point.
 */
export interface ReachSolid {
    radius: number;
    axial: number;
    depth(r: number, h: number): number;
    /** Heights above the tip (lowest, highest) where the tool is asked to cut into the part: not measured there. */
    gap?: [number, number];
}

/** The highest height in lo..hi outside the tool's gap; -Infinity when all of it lies in the gap. */
function above(tool: ReachSolid, lo: number, hi: number): number {
    const g = tool.gap;
    if (!g || hi > g[1] || hi < g[0]) {
        return hi;
    }
    return lo < g[0] ? g[0] : -Infinity;
}

/** Null for a tool that is not convex (a radius mill's hollow corner). */
export function reachSolid(p: ToolProfile, radial: number, axial: number): ReachSolid | null {
    const R = p.radius + radial;
    if (!(R > 0)) {
        return null;
    }
    if (p.kind === 'hollow') {
        return null;
    }
    if (p.kind === 'cone') {
        const tipR = p.flat + radial;
        const n = Math.hypot(1, p.slope);
        return { radius: R, axial, depth: (r, h0) => Math.min(R - r, h0 + axial, (h0 + axial - p.slope * (r - tipR)) / n) };
    }
    // Flat, ball and bull nose: within the corner radius of the core (r <= flat, h >= corner).
    const C = p.kind === 'flat' ? 0 : Math.max(0, Math.min(p.corner + radial, R));
    const F = R - C;
    return {
        radius: R,
        axial,
        depth: (r, h0) => {
            const h = h0 + axial;
            if (r <= F && h >= C) {
                return C + Math.min(F - r, h - C);
            }
            const u = Math.max(0, r - F);
            const w = Math.max(0, C - h);
            return C - Math.sqrt(u * u + w * w);
        },
    };
}

export interface Reach {
    depth: number;
    at: Vec3;
    /** The index of the move. */
    move: number;
    kind: MoveKind;
    /** Whether the tool's side reaches in (rather than its end, from above). */
    sideways: boolean;
}

const side = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox);

/** Distance in XY from the point p to the segment qr. */
function toSeg(px: number, py: number, qx: number, qy: number, rx: number, ry: number): number {
    const dx = rx - qx;
    const dy = ry - qy;
    const l = dx * dx + dy * dy;
    const t = l > 0 ? Math.max(0, Math.min(1, ((px - qx) * dx + (py - qy) * dy) / l)) : 0;
    const ex = px - qx - t * dx;
    const ey = py - qy - t * dy;
    return Math.sqrt(ex * ex + ey * ey);
}

/** Distance in XY from the segment ab to the triangle (nine numbers from `o` in v), 0 when they overlap. */
function toTriangle(ax: number, ay: number, bx: number, by: number, v: ArrayLike<number>, o = 0): number {
    const s0 = side(v[o], v[o + 1], v[o + 3], v[o + 4], ax, ay);
    const s1 = side(v[o + 3], v[o + 4], v[o + 6], v[o + 7], ax, ay);
    const s2 = side(v[o + 6], v[o + 7], v[o], v[o + 1], ax, ay);
    // (A triangle standing upright is a segment seen along the tool: no inside, or a point in line with it would count.)
    const area = side(v[o], v[o + 1], v[o + 3], v[o + 4], v[o + 6], v[o + 7]);
    if (area !== 0 && ((s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0))) {
        return 0;
    }
    let d = Infinity;
    for (let e = 0; e < 3; e++) {
        const cx = v[o + e * 3];
        const cy = v[o + e * 3 + 1];
        const ex = v[o + (e * 3 + 3) % 9];
        const ey = v[o + (e * 3 + 4) % 9];
        const d1 = side(ax, ay, bx, by, cx, cy);
        const d2 = side(ax, ay, bx, by, ex, ey);
        const d3 = side(cx, cy, ex, ey, ax, ay);
        const d4 = side(cx, cy, ex, ey, bx, by);
        if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
            return 0;
        }
        d = Math.min(d, toSeg(ax, ay, cx, cy, ex, ey), toSeg(bx, by, cx, cy, ex, ey), toSeg(cx, cy, ax, ay, bx, by));
    }
    return d;
}

/** One move as partReach looks at it: from a by (dx, dy, dz), its lowest Z, and where a point is deepest along it. */
interface Along {
    ax: number;
    ay: number;
    az: number;
    bx: number;
    by: number;
    dx: number;
    dy: number;
    dz: number;
    l2: number;
    low: number;
    /** Set by sweptDepth: r from the axis and h above the tip where the point lies deepest in the tool. */
    r: number;
    h: number;
}

const GOLD = (Math.sqrt(5) - 1) / 2;

function depthAlong(x: number, y: number, z: number, t: number, s: Along, tool: ReachSolid): number {
    const ex = x - s.ax - t * s.dx;
    const ey = y - s.ay - t * s.dy;
    return tool.depth(Math.sqrt(ex * ex + ey * ey), z - s.az - t * s.dz);
}

/** The depth of a point in the tool as it runs along the move (concave in where along it, so golden section finds it). */
function sweptDepth(x: number, y: number, z: number, s: Along, tool: ReachSolid): number {
    let t: number;
    if (tool.gap && (Math.abs(s.dz) < 1e-12 || s.l2 < 1e-18)) {
        // Level: at the point's one height above the tip, nearest the axis; along the axis: at its highest height
        // outside the gap.
        t = s.l2 >= 1e-18 ? Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (y - s.ay) * s.dy) / s.l2)) : 0;
        const ex = x - s.ax - t * s.dx;
        const ey = y - s.ay - t * s.dy;
        const h0 = z - s.az;
        s.r = Math.sqrt(ex * ex + ey * ey);
        s.h = above(tool, Math.min(h0, h0 - s.dz), Math.max(h0, h0 - s.dz));
        return s.h === -Infinity ? -Infinity : tool.depth(s.r, s.h);
    }
    if (tool.gap) {
        // Not concave with a gap: the best of many places along the move (only a chamfer's ramps come here).
        let [bt, bd] = [0, -Infinity];
        for (let i = 0; i <= 64; i++) {
            const u = i / 64;
            const ex = x - s.ax - u * s.dx;
            const ey = y - s.ay - u * s.dy;
            const h = z - s.az - u * s.dz;
            const hh = above(tool, h, h);
            const d = hh === -Infinity ? -Infinity : tool.depth(Math.sqrt(ex * ex + ey * ey), hh);
            if (d > bd) {
                [bt, bd] = [u, d];
            }
        }
        const ex = x - s.ax - bt * s.dx;
        const ey = y - s.ay - bt * s.dy;
        s.r = Math.sqrt(ex * ex + ey * ey);
        s.h = z - s.az - bt * s.dz;
        return bd;
    }
    if (Math.abs(s.dz) < 1e-12 || s.l2 < 1e-18) {
        // Level: deepest where nearest the axis; along the axis: where lowest.
        t = s.l2 >= 1e-18 ? Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (y - s.ay) * s.dy) / s.l2)) : s.dz > 0 ? 0 : 1;
    } else {
        let lo = 0;
        let hi = 1;
        let x1 = hi - GOLD * (hi - lo);
        let x2 = lo + GOLD * (hi - lo);
        let f1 = depthAlong(x, y, z, x1, s, tool);
        let f2 = depthAlong(x, y, z, x2, s, tool);
        for (let it = 0; it < 48 && hi - lo > 1e-9; it++) {
            if (f1 < f2) {
                lo = x1;
                x1 = x2;
                f1 = f2;
                x2 = lo + GOLD * (hi - lo);
                f2 = depthAlong(x, y, z, x2, s, tool);
            } else {
                hi = x2;
                x2 = x1;
                f2 = f1;
                x1 = hi - GOLD * (hi - lo);
                f1 = depthAlong(x, y, z, x1, s, tool);
            }
        }
        t = (lo + hi) / 2;
        let d = depthAlong(x, y, z, t, s, tool);
        for (const e of [0, 1]) {
            const f = depthAlong(x, y, z, e, s, tool);
            if (f > d) {
                [t, d] = [e, f];
            }
        }
    }
    const ex = x - s.ax - t * s.dx;
    const ey = y - s.ay - t * s.dy;
    s.r = Math.sqrt(ex * ex + ey * ey);
    s.h = z - s.az - t * s.dz;
    return tool.depth(s.r, s.h);
}

/** What is still worth a look: deeper than found so far, by a little more as it grows. */
const needOf = (best: Reach) => best.depth + (best.move < 0 ? 0 : 1e-4 + 0.002 * best.depth);

/** The deepest point of a triangle in the tool along the move, by branch and bound on pieces of it; into `best`. */
function refine(v0: ArrayLike<number>, o: number, s: Along, m: number, kind: MoveKind, tool: ReachSolid, best: Reach, budget: { pieces: number }): void {
    const stack: number[] = [];
    for (let c = 0; c < 9; c++) {
        stack.push(v0[o + c]);
    }
    while (stack.length) {
        const v = stack.splice(stack.length - 9, 9);
        // Nearest to the move in XY, at its highest above the move's lowest point.
        const h = above(tool, Math.min(v[2], v[5], v[8]) - s.low - Math.abs(s.dz), Math.max(v[2], v[5], v[8]) - s.low);
        if (h === -Infinity || tool.depth(toTriangle(s.ax, s.ay, s.bx, s.by, v), h) <= needOf(best)) {
            continue;
        }
        const c: Vec3 = [(v[0] + v[3] + v[6]) / 3, (v[1] + v[4] + v[7]) / 3, (v[2] + v[5] + v[8]) / 3];
        const size = Math.max(Math.hypot(v[0] - c[0], v[1] - c[1], v[2] - c[2]), Math.hypot(v[3] - c[0], v[4] - c[1], v[5] - c[2]),
            Math.hypot(v[6] - c[0], v[7] - c[1], v[8] - c[2]));
        let mid = -Infinity;
        for (const p of [c, [v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]]] as Vec3[]) {
            const d = sweptDepth(p[0], p[1], p[2], s, tool);
            mid = p === c ? d : mid;
            if (d > best.depth) {
                Object.assign(best, { depth: d, at: p, move: m, kind, sideways: tool.radius - s.r <= s.h + tool.axial });
            }
        }
        // The depth changes no faster than the point moves (with a gap, at least down to a fraction of the tolerance).
        if ((!tool.gap && mid + size <= needOf(best)) || size < (tool.gap ? (tool.gap[1] - tool.gap[0]) / 50 : 1e-4) || ++budget.pieces > 2e6) {
            continue;
        }
        // Into four by the middles of the sides.
        const half = (p: number, q: number) => [(v[p] + v[q]) / 2, (v[p + 1] + v[q + 1]) / 2, (v[p + 2] + v[q + 2]) / 2];
        const [ab, bc, ca] = [half(0, 3), half(3, 6), half(6, 0)];
        stack.push(v[0], v[1], v[2], ...ab, ...ca, ...ab, v[3], v[4], v[5], ...bc, ...ca, ...bc, v[6], v[7], v[8], ...ab, ...bc, ...ca);
    }
}

/** Distance in XY from the point to the box (0 inside). */
function pointToBox(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
    const u = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
    const v = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
    return Math.sqrt(u * u + v * v);
}

/** Distance in XY from the segment ab to the box (0 when they meet). */
function toBox(ax: number, ay: number, bx: number, by: number, x0: number, y0: number, x1: number, y1: number): number {
    const da = pointToBox(ax, ay, x0, y0, x1, y1);
    const db = pointToBox(bx, by, x0, y0, x1, y1);
    if (da === 0 || db === 0) {
        return 0;
    }
    // Clipped to the box's slabs (Liang and Barsky): anything left of the segment lies in the box.
    const dx = bx - ax;
    const dy = by - ay;
    let lo = 0;
    let hi = 1;
    if (dx !== 0) {
        const r0 = (x0 - ax) / dx;
        const r1 = (x1 - ax) / dx;
        lo = Math.max(lo, Math.min(r0, r1));
        hi = Math.min(hi, Math.max(r0, r1));
    }
    if (dy !== 0) {
        const r0 = (y0 - ay) / dy;
        const r1 = (y1 - ay) / dy;
        lo = Math.max(lo, Math.min(r0, r1));
        hi = Math.min(hi, Math.max(r0, r1));
    }
    // (A level or upright segment outside the box's slab never meets it: its end points said so.)
    if (lo <= hi && (dx !== 0 || (ax >= x0 && ax <= x1)) && (dy !== 0 || (ay >= y0 && ay <= y1))) {
        return 0;
    }
    return Math.min(da, db, toSeg(x0, y0, ax, ay, bx, by), toSeg(x1, y0, ax, ay, bx, by), toSeg(x0, y1, ax, ay, bx, by), toSeg(x1, y1, ax, ay, bx, by));
}

/**
 * The deepest the tool reaches into the part along the toolpath, when deeper than `least`; null otherwise.
 */
export function partReach(path: Toolpath, tool: ReachSolid, part: PartIndex, least: number): Reach | null {
    const { tris, box, disc, order, nodeBox, nodeRange, nodeKids } = part;
    const best: Reach = { depth: least, at: [0, 0, 0], move: -1, kind: 'cut', sideways: false };
    const s: Along = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, dx: 0, dy: 0, dz: 0, l2: 0, low: 0, r: 0, h: 0 };
    // Pieces looked at, past which no more are split (a bound on the time taken).
    const budget = { pieces: 0 };
    const stack = new Int32Array(128);
    if (!order.length) {
        return null;
    }
    for (let m = 1; m < path.moves.length; m++) {
        const mv = path.moves[m];
        if (mv.kind === 'dwell') {
            continue;
        }
        const a = path.moves[m - 1].to;
        const b = mv.to;
        const [ax, ay, bx, by] = [a[0], a[1], b[0], b[1]];
        const low = Math.min(a[2], b[2]);
        const rise = Math.abs(b[2] - a[2]);
        Object.assign(s, { ax, ay, az: a[2], bx, by, dx: bx - ax, dy: by - ay, dz: b[2] - a[2], l2: (bx - ax) ** 2 + (by - ay) ** 2, low });
        let need = needOf(best);
        let top = 0;
        stack[top++] = 0;
        while (top) {
            const k = stack[--top];
            const o = k * 6;
            // A whole branch too low, or too far off in XY, for the tool to reach into.
            const h = above(tool, nodeBox[o + 5] - low - rise, nodeBox[o + 4] - low);
            if (h === -Infinity || tool.depth(0, h) <= need
                || tool.depth(toBox(ax, ay, bx, by, nodeBox[o], nodeBox[o + 1], nodeBox[o + 2], nodeBox[o + 3]), h) <= need) {
                continue;
            }
            if (nodeKids[k * 2] >= 0) {
                stack[top++] = nodeKids[k * 2];
                stack[top++] = nodeKids[k * 2 + 1];
                continue;
            }
            for (let q = nodeRange[k * 2]; q < nodeRange[k * 2 + 1]; q++) {
                const t = order[q];
                const e = t * 6;
                const th = above(tool, box[e + 5] - low - rise, box[e + 4] - low);
                if (th === -Infinity || tool.depth(0, th) <= need) {
                    continue;
                }
                const d = t * 3;
                if (tool.depth(Math.max(0, toSeg(disc[d], disc[d + 1], ax, ay, bx, by) - disc[d + 2]), th) <= need
                    || tool.depth(toTriangle(ax, ay, bx, by, tris, t * 9), th) <= need) {
                    continue;
                }
                refine(tris, t * 9, s, m, mv.kind, tool, best, budget);
                need = needOf(best);
            }
        }
    }
    return best.move < 0 ? null : best;
}

/** The 2D milling operations whose toolpaths are measured against the part. */
export const MEASURED_2D: readonly MillOperation['type'][] = ['face', 'contour2d', 'pocket2d', 'adaptive2d', 'slot', 'trace', 'bore', 'circular', 'thread', 'chamfer2d', 'drill'];

/** Within this much over its tolerance a toolpath is taken to be clear of the part (the mesh's own error and rounding). */
export const PART_SLACK = 0.005;

const fmt = (v: number) => Number(v.toFixed(3));

/**
 * The planning warning for a 2D milling toolpath whose tool (grown by the stock to leave) reaches into the part
 * farther than the operation's tolerance; null when it stays clear, or for other operations.
 */
export function partWarning(op: MillOperation, path: Toolpath, part: () => PartIndex): string | null {
    if (!MEASURED_2D.includes(op.type) || path.moves.length < 2) {
        return null;
    }
    const own = ownSettings(op) as Record<string, unknown>;
    const stock = own.stockToLeave === true ? { radial: Number(own.radialStock ?? 0) || 0, axial: Number(own.axialStock ?? 0) || 0 } : { radial: 0, axial: 0 };
    let tool: ReachSolid | null;
    try {
        tool = reachSolid(toolProfile(op.tool), stock.radial, stock.axial);
    } catch {
        return null;
    }
    if (!tool) {
        return null;
    }
    const tolerance = typeof own.tolerance === 'number' && own.tolerance > 0 ? own.tolerance : 0.01;
    const least = tolerance + PART_SLACK;
    if (op.type === 'chamfer2d') {
        // What the chamfer is asked to take off: the tool's cone from the chamfer's foot (the tip offset above the tip) to
        // the top face it breaks (the chamfer's depth higher) is not measured.
        const a = taperFromAxis(op.tool);
        const depth = a > 0 ? op.chamfer.chamferWidth / Math.tan(a) : 0;
        tool.gap = [op.chamfer.tipOffset - least, op.chamfer.tipOffset + depth + least];
    }
    const hit = partReach(path, tool, part(), least);
    if (!hit) {
        return null;
    }
    const [x, y, z] = hit.at;
    const head = `The tool${stock.radial || stock.axial ? ', with the stock to leave,' : ''} reaches up to ${hit.depth.toFixed(3)} mm into the part near X${fmt(x)} Y${fmt(y)} Z${fmt(z)}`;
    const taper = (op.type === 'contour2d' && op.contour.multipleDepths ? op.contour.taperAngle : op.type === 'adaptive2d' && op.adaptive.multipleDepths ? op.adaptive.taperAngle : 0) ?? 0;
    let why: string;
    if (hit.kind === 'rapid') {
        why = 'a rapid move runs through it there';
    } else if (op.type === 'trace') {
        why = op.trace.axialOffset < 0
            ? `the trace runs ${fmt(-op.trace.axialOffset)} mm below the picked line, and a trace does not keep the tool off the part beside it`
            : 'a trace follows the picked line as it is and does not keep the tool off the part beside it';
    } else if (taper && hit.sideways) {
        why = `the wall taper of ${fmt(taper)}° leans the tool into the wall there`;
    } else if (op.type === 'drill') {
        // Material on or near the drill's axis is below the hole's bottom, however deep the drill went past it (the
        // measure is capped at the radius, so such a hit reads as from the side); off the axis the hole is too narrow.
        const axis = path.moves[hit.move]?.to;
        const off = axis ? Math.hypot(x - axis[0], y - axis[1]) : tool.radius;
        why = hit.sideways && off > tool.radius / 2 ? 'the drill is wider than the hole in the model there' : 'the model has no hole that deep there';
    } else if (op.type === 'chamfer2d') {
        why = 'the chamfer mill reaches past the chamfer there';
    } else if (hit.sideways) {
        why = 'the model stands over the picked outline there, where a tool coming from above cannot follow it';
    } else {
        why = 'the cut goes below the model\'s surface there';
    }
    return `${head}: ${why}`;
}
