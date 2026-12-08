// Offsetting flat regions (Clipper, in integers of 0.00001 mm) and small helpers on closed loops.

import ClipperLib from 'clipper-lib';
import type { Chain, P2, PlanarRegion } from './geometry';

/** Outer loop counter-clockwise, holes clockwise; closed, the last point not repeated. */
export interface Region2 {
    outer: P2[];
    holes: P2[][];
}

const SCALE = 1e7;

/** Signed area: positive for counter-clockwise loops. */
export function loopArea(loop: P2[]): number {
    let a = 0;
    loop.forEach(([x0, y0], i) => {
        const [x1, y1] = loop[(i + 1) % loop.length];
        a += x0 * y1 - x1 * y0;
    });
    return a / 2;
}

export const oriented = (loop: P2[], ccw: boolean): P2[] => (loopArea(loop) > 0) === ccw ? loop : [...loop].reverse();

export function loopLength(loop: P2[]): number {
    let s = 0;
    loop.forEach((a, i) => {
        const b = loop[(i + 1) % loop.length];
        s += Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
    return s;
}

/** The point this far along a closed loop from its first point. */
export function pointAt(loop: P2[], distance: number): P2 {
    const total = loopLength(loop);
    let d = total > 0 ? ((distance % total) + total) % total : 0;
    for (let i = 0; i < loop.length; i++) {
        const a = loop[i];
        const b = loop[(i + 1) % loop.length];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (d <= l || i === loop.length - 1) {
            const t = l > 0 ? Math.min(1, d / l) : 0;
            return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        }
        d -= l;
    }
    return loop[0];
}

/** Distance from p to the segment ab, and the nearest point on it. */
export function toSegment(p: P2, a: P2, b: P2): { d: number; q: P2 } {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l = dx * dx + dy * dy;
    const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    const q: P2 = [a[0] + t * dx, a[1] + t * dy];
    return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q };
}

/** Even-odd test. */
export function insideLoop(p: P2, loop: P2[]): boolean {
    let inside = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const [xi, yi] = loop[i];
        const [xj, yj] = loop[j];
        if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) {
            inside = !inside;
        }
    }
    return inside;
}

export const insideRegion = (p: P2, r: Region2): boolean => insideLoop(p, r.outer) && !r.holes.some((h) => insideLoop(p, h));

export const regionLoops = (r: Region2): P2[][] => [r.outer, ...r.holes];

/** Distance from p to the nearest loop of the regions, and the point there. */
export function toLoops(p: P2, loops: P2[][]): { d: number; q: P2 } {
    let best = { d: Infinity, q: p };
    for (const loop of loops) {
        loop.forEach((a, i) => {
            const n = toSegment(p, a, loop[(i + 1) % loop.length]);
            if (n.d < best.d) {
                best = n;
            }
        });
    }
    return best;
}

/** Where the segments ab and cd cross, as parameters along each, or null when parallel. */
function crossing(a: P2, b: P2, c: P2, d: P2): { t: number; u: number } | null {
    const r = [b[0] - a[0], b[1] - a[1]];
    const s = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-18) {
        return null;
    }
    const w = [c[0] - a[0], c[1] - a[1]];
    return { t: (w[0] * s[1] - w[1] * s[0]) / den, u: (w[0] * r[1] - w[1] * r[0]) / den };
}

/** Nearest approach of the segment ab to the segment cd, and the point on cd where it happens. */
function segmentToSegment(a: P2, b: P2, c: P2, d: P2): { d: number; q: P2 } {
    const x = crossing(a, b, c, d);
    if (x && x.t >= 0 && x.t <= 1 && x.u >= 0 && x.u <= 1) {
        return { d: 0, q: [c[0] + x.u * (d[0] - c[0]), c[1] + x.u * (d[1] - c[1])] };
    }
    let best = toSegment(a, c, d);
    const n = toSegment(b, c, d);
    if (n.d < best.d) {
        best = n;
    }
    for (const e of [c, d]) {
        const m = toSegment(e, a, b);
        if (m.d < best.d) {
            best = { d: m.d, q: e };
        }
    }
    return best;
}

/** Whether the straight move a to b stays within the regions (touching their loops counts as within). */
export function segmentInside(a: P2, b: P2, regions: Region2[]): boolean {
    const eps = 1e-9;
    for (const r of regions) {
        for (const loop of regionLoops(r)) {
            for (let i = 0; i < loop.length; i++) {
                const x = crossing(a, b, loop[i], loop[(i + 1) % loop.length]);
                if (x && x.t > eps && x.t < 1 - eps && x.u >= -eps && x.u <= 1 + eps) {
                    return false;
                }
            }
        }
    }
    const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return regions.some((r) => insideRegion(m, r)) || toLoops(m, regions.flatMap(regionLoops)).d < 1e-7;
}

const toPath = (loop: P2[]): ClipperLib.Path => loop.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path: ClipperLib.Path): P2[] => path.map((p) => [p.X / SCALE, p.Y / SCALE] as P2);

function fromTree(tree: ClipperLib.PolyTree): Region2[] {
    const out: Region2[] = [];
    const visit = (node: ClipperLib.PolyNode) => {
        const outer = fromPath(node.Contour());
        const holes: P2[][] = [];
        for (const h of node.Childs()) {
            const hole = fromPath(h.Contour());
            if (hole.length >= 3) {
                holes.push(oriented(hole, false));
            }
            h.Childs().forEach(visit);
        }
        if (outer.length >= 3) {
            out.push({ outer: oriented(outer, true), holes });
        }
    };
    tree.Childs().forEach(visit);
    return out;
}

const pathsOf = (regions: Region2[]): ClipperLib.Paths => regions.flatMap((r) => r.outer.length < 3 ? [] : [
    toPath(oriented(r.outer, true)),
    ...r.holes.filter((h) => h.length >= 3).map((h) => toPath(oriented(h, false))),
]);

/**
 * Grows (delta > 0) or shrinks the regions, with round corners whose straight pieces stray at most `tolerance` inside
 * the true arcs; with `sharp` the sides are carried on to meet in a point instead (squared off beyond twice delta).
 */
export function offsetRegions(regions: Region2[], delta: number, tolerance: number, sharp = false): Region2[] {
    const co = new ClipperLib.ClipperOffset(2, Math.max(tolerance, 1e-6) * SCALE);
    co.AddPaths(pathsOf(regions), sharp ? ClipperLib.JoinType.jtMiter : ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    const tree = new ClipperLib.PolyTree();
    co.Execute(tree, delta * SCALE);
    return fromTree(tree);
}

/** a and b intersected, a minus b, or both together. */
export function clipRegions(a: Region2[], b: Region2[], how: 'and' | 'minus' | 'or'): Region2[] {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(pathsOf(a), ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(pathsOf(b), ClipperLib.PolyType.ptClip, true);
    const tree = new ClipperLib.PolyTree();
    const type = how === 'and' ? ClipperLib.ClipType.ctIntersection : how === 'minus' ? ClipperLib.ClipType.ctDifference : ClipperLib.ClipType.ctUnion;
    c.Execute(type, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return fromTree(tree);
}

/** The regions minus the areas within `radius` of the loops (each loop taken as a closed line). */
export function minusNearLoops(regions: Region2[], loops: P2[][], radius: number, tolerance: number): Region2[] {
    const co = new ClipperLib.ClipperOffset(2, Math.max(tolerance, 1e-6) * SCALE);
    co.AddPaths(loops.filter((l) => l.length >= 2).map(toPath), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedLine);
    const bands: ClipperLib.Paths = [];
    co.Execute(bands, radius * SCALE);
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(pathsOf(regions), ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(bands, ClipperLib.PolyType.ptClip, true);
    const tree = new ClipperLib.PolyTree();
    c.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return fromTree(tree);
}

/**
 * offsetRegions, then every point and every straight piece of the result moved out to at least |delta| from the
 * source loops: the straight pieces across round corners are replaced by pairs tangent to the true arc, so a tool
 * centre running along the result never comes nearer than |delta| (the corners stray up to `tolerance` outwards).
 */
export function safeOffset(regions: Region2[], delta: number, tolerance: number, sharp = false): Region2[] {
    // Tangent corners stand out by about the sag over the cosine of the half step: a little under the tolerance keeps them within it.
    let out = offsetRegions(regions, delta, tolerance * 0.9);
    // Sharp corners only where the outline itself has a corner: the joints of a curve's straight pieces roll as before.
    const wedges = sharp ? regions.filter((r) => r.outer.length >= 3).flatMap(regionLoops).flatMap((loop) => cornerWedges(loop, true, delta, tolerance)) : [];
    if (wedges.length) {
        out = clipRegions(out, wedges, delta > 0 ? 'or' : 'minus');
    }
    const edges: Edge[] = [];
    for (const r of regions) {
        for (const loop of r.outer.length < 3 ? [] : regionLoops(r)) {
            loop.forEach((a, i) => edges.push(edgeOf(a, loop[(i + 1) % loop.length])));
        }
    }
    const fix = clearOf(edges, Math.abs(delta), tolerance);
    return out.map((r) => ({ outer: fix(r.outer), holes: r.holes.map(fix) }));
}

/**
 * Whether a joint of a polyline is a corner of the outline itself rather than a joint between the straight pieces of
 * a curve: a curve's pieces stray at most the tolerance from it, so the joint's sag over the shorter piece beside it,
 * (length / 2) tan(turn / 4), stays within it; a real corner stands out by more than twice that.
 */
export function isCorner(prev: P2, at: P2, next: P2, tolerance: number): boolean {
    const l1 = Math.hypot(at[0] - prev[0], at[1] - prev[1]);
    const l2 = Math.hypot(next[0] - at[0], next[1] - at[1]);
    if (!(l1 > 1e-9 && l2 > 1e-9)) {
        return false;
    }
    const cos = ((at[0] - prev[0]) * (next[0] - at[0]) + (at[1] - prev[1]) * (next[1] - at[1])) / (l1 * l2);
    const turn = Math.acos(Math.max(-1, Math.min(1, cos)));
    return Math.min(l1, l2) / 2 * Math.tan(turn / 4) > 2 * Math.max(tolerance, 1e-6);
}

/**
 * At each corner of a loop (or open line) where the offset `delta` rolls round it, the area between the rolled arc
 * and the two sides carried on until they meet: added to a grown outline (removed from a shrunk one) it gives a sharp
 * corner. Beyond a turn of 120 degrees the corner is squared off at `delta` from it, as the miter limit of 2 does.
 */
function cornerWedges(pts: P2[], closed: boolean, delta: number, tolerance: number): Region2[] {
    const d = Math.abs(delta);
    const n = pts.length;
    const out: Region2[] = [];
    for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
        const prev = pts[(i - 1 + n) % n];
        const at = pts[i];
        const next = pts[(i + 1) % n];
        if (!isCorner(prev, at, next, tolerance)) {
            continue;
        }
        const l1 = Math.hypot(at[0] - prev[0], at[1] - prev[1]);
        const l2 = Math.hypot(next[0] - at[0], next[1] - at[1]);
        const e1: P2 = [(at[0] - prev[0]) / l1, (at[1] - prev[1]) / l1];
        const e2: P2 = [(next[0] - at[0]) / l2, (next[1] - at[1]) / l2];
        const turnLeft = e1[0] * e2[1] - e1[1] * e2[0] > 0;
        // The side the offset moves to: right of travel when growing (the region lies on the left of its loops); an
        // open line's band grows on both sides, and rolls on the outside of the turn.
        const right = closed ? delta > 0 : turnLeft;
        if (closed && turnLeft !== right) {
            continue;
        }
        const s = right ? 1 : -1;
        const m1: P2 = [s * e1[1], -s * e1[0]];
        const m2: P2 = [s * e2[1], -s * e2[0]];
        const turn = Math.acos(Math.max(-1, Math.min(1, e1[0] * e2[0] + e1[1] * e2[1])));
        const t1: P2 = [at[0] + d * m1[0], at[1] + d * m1[1]];
        const t2: P2 = [at[0] + d * m2[0], at[1] + d * m2[1]];
        const tip = turn <= Math.PI * 2 / 3 ? [Math.tan(turn / 2)] : [Math.tan(turn / 4), Math.tan(turn / 4)];
        const corner: P2[] = tip.length === 1
            ? [[t1[0] + d * tip[0] * e1[0], t1[1] + d * tip[0] * e1[1]]]
            : [[t1[0] + d * tip[0] * e1[0], t1[1] + d * tip[0] * e1[1]], [t2[0] - d * tip[1] * e2[0], t2[1] - d * tip[1] * e2[1]]];
        out.push({ outer: oriented([at, t1, ...corner, t2], true), holes: [] });
    }
    return out;
}

interface Edge { a: P2; b: P2; lo: P2; hi: P2 }

const edgeOf = (a: P2, b: P2): Edge => ({ a, b, lo: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], hi: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] });

/**
 * Moves every point and straight piece of a closed loop out to at least `want` from the edges: straight pieces
 * across round corners are replaced by pairs tangent to the true arc (standing out up to `tolerance`).
 */
function clearOf(edges: Edge[], want: number, tolerance: number): (loop: P2[]) => P2[] {
    const nearest = (a: P2, b: P2): { d: number; q: P2 } => {
        const lo = [Math.min(a[0], b[0]) - want, Math.min(a[1], b[1]) - want];
        const hi = [Math.max(a[0], b[0]) + want, Math.max(a[1], b[1]) + want];
        let best = { d: Infinity, q: a };
        for (const e of edges) {
            if (e.hi[0] < lo[0] || e.lo[0] > hi[0] || e.hi[1] < lo[1] || e.lo[1] > hi[1]) {
                continue;
            }
            const n = segmentToSegment(a, b, e.a, e.b);
            if (n.d < best.d) {
                best = n;
            }
        }
        return best;
    };
    const pushOut = (p: P2, q: P2, d: number): P2 => d > 1e-12 ? [q[0] + (p[0] - q[0]) * want / d, q[1] + (p[1] - q[1]) * want / d] : p;
    return (loop: P2[]): P2[] => {
        const pts = loop.map((p) => {
            const n = nearest(p, p);
            return n.d < want ? pushOut(p, n.q, n.d) : p;
        });
        const result: P2[] = [];
        const split = (a: P2, b: P2, depth: number) => {
            const n = nearest(a, b);
            if (n.d >= want - 1e-9 || depth > 12) {
                return;
            }
            const q = n.q;
            const [da, db] = [Math.hypot(a[0] - q[0], a[1] - q[1]), Math.hypot(b[0] - q[0], b[1] - q[1])];
            let m: P2;
            const ua: P2 = [(a[0] - q[0]) / da, (a[1] - q[1]) / da];
            const ub: P2 = [(b[0] - q[0]) / db, (b[1] - q[1]) / db];
            const bis = Math.hypot(ua[0] + ub[0], ua[1] + ub[1]);
            const cosHalf = bis / 2;
            if (Math.abs(da - want) < 1e-4 && Math.abs(db - want) < 1e-4 && cosHalf > 0.5) {
                // Where the tangents at both ends meet; on the arc between them when that would stand out too far.
                const k = (want / cosHalf - want > tolerance ? want : want / cosHalf) / bis;
                m = [q[0] + (ua[0] + ub[0]) * k, q[1] + (ua[1] + ub[1]) * k];
            } else {
                const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
                const nm = nearest(mid, mid);
                m = pushOut(mid, nm.q, nm.d);
            }
            split(a, m, depth + 1);
            result.push(m);
            split(m, b, depth + 1);
        };
        pts.forEach((p, i) => {
            result.push(p);
            split(p, pts[(i + 1) % pts.length], 0);
        });
        return result;
    };
}

/** Distance from p to an open polyline. */
export function toLine(p: P2, line: P2[]): number {
    let d = Infinity;
    for (let i = 0; i + 1 < line.length; i++) {
        d = Math.min(d, toSegment(p, line[i], line[i + 1]).d);
    }
    return line.length === 1 ? Math.hypot(p[0] - line[0][0], p[1] - line[0][1]) : d;
}

/**
 * The tool centre's path beside an open line, `distance` from it on its left (looking from its first point to its
 * last; on its right when `right`), from beside its first point to beside its last. Never nearer the line than
 * `distance`; its inner corners are trimmed and its outer ones rounded. Null when nothing of that side is left (the
 * line folds back on itself too tightly for the tool).
 */
export function lineOffset(line: P2[], distance: number, tolerance: number, right = false, sharp = false): P2[] | null {
    const pts = line.filter((p, i) => i === 0 || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 1e-9);
    if (pts.length < 2 || !(distance > 0)) {
        return null;
    }
    const co = new ClipperLib.ClipperOffset(2, Math.max(tolerance * 0.9, 1e-6) * SCALE);
    co.AddPath(toPath(pts), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
    const tree = new ClipperLib.PolyTree();
    co.Execute(tree, distance * SCALE);
    const edges: Edge[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        edges.push(edgeOf(pts[i], pts[i + 1]));
    }
    const fix = clearOf(edges, distance, tolerance);
    let band = fromTree(tree);
    const wedges = sharp ? cornerWedges(pts, false, distance, tolerance) : [];
    if (wedges.length) {
        band = clipRegions(band, wedges, 'or');
    }
    // Outer loops counter-clockwise and holes clockwise: walking either, the band round the line is on the left.
    const loops = band.flatMap(regionLoops).filter((l) => l.length >= 3).map(fix);
    // Beside `at`, square to the direction from p to q.
    const side = (at: P2, p: P2, q: P2): P2 => {
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const s = right ? -1 : 1;
        return [at[0] - s * distance * (q[1] - p[1]) / l, at[1] + s * distance * (q[0] - p[0]) / l];
    };
    const n = pts.length;
    const first = side(pts[0], pts[0], pts[1]);
    const last = side(pts[n - 1], pts[n - 2], pts[n - 1]);
    const onLoop = (p: P2): { loop: number; i: number; q: P2; d: number } => {
        let best = { loop: -1, i: 0, q: p, d: Infinity };
        loops.forEach((l, k) => l.forEach((a, i) => {
            const t = toSegment(p, a, l[(i + 1) % l.length]);
            if (t.d < best.d) {
                best = { loop: k, i, q: t.q, d: t.d };
            }
        }));
        return best;
    };
    const a = onLoop(first);
    const b = onLoop(last);
    const near = 10 * tolerance + 1e-6;
    if (a.loop < 0 || a.loop !== b.loop || a.d > near || b.d > near) {
        return null;
    }
    // On the left the band is walked against the line's direction, on the right along it.
    const [from, to] = right ? [a, b] : [b, a];
    const loop = startAt(loops[a.loop], from.i, from.q);
    const run: P2[] = [];
    const end = loop.length;
    if (end < 2) {
        return null;
    }
    // Where `to` falls along the loop started at `from`.
    let stop = -1;
    let stopAt = Infinity;
    loop.forEach((p, i) => {
        const t = toSegment(to.q, p, loop[(i + 1) % end]);
        if (t.d < stopAt - 1e-12) {
            stopAt = t.d;
            stop = i;
        }
    });
    for (let i = 0; i <= stop; i++) {
        run.push(loop[i]);
    }
    run.push(to.q);
    const path = run.filter((p, i) => i === 0 || Math.hypot(p[0] - run[i - 1][0], p[1] - run[i - 1][1]) > 1e-9);
    return right ? path : path.reverse();
}

/** Closed loops, one inside another making a hole, as regions (even-odd: an outline inside a hole is a region again). */
export function evenOddRegions(loops: P2[][]): Region2[] {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(loops.filter((l) => l.length >= 3).map(toPath), ClipperLib.PolyType.ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    c.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
    return fromTree(tree);
}

/** The middle of a loop's box, for messages. */
export function loopMiddle(loop: P2[]): P2 {
    const xs = loop.map((p) => p[0]);
    const ys = loop.map((p) => p[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** The loop started at the point on it nearest p (inserted when it falls between corners). */
export function startNearest(loop: P2[], p: P2): P2[] {
    let best = { d: Infinity, i: 0, q: loop[0] };
    loop.forEach((a, i) => {
        const n = toSegment(p, a, loop[(i + 1) % loop.length]);
        if (n.d < best.d - 1e-12) {
            best = { d: n.d, i, q: n.q };
        }
    });
    return startAt(loop, best.i, best.q);
}

/** The loop started at q, which lies on its piece from corner i to the next. */
export function startAt(loop: P2[], i: number, q: P2): P2[] {
    const n = loop.length;
    const close = (a: P2) => Math.hypot(a[0] - q[0], a[1] - q[1]) < 1e-9;
    if (close(loop[i])) {
        return [...loop.slice(i), ...loop.slice(0, i)];
    }
    const next = (i + 1) % n;
    if (close(loop[next])) {
        return [...loop.slice(next), ...loop.slice(0, next)];
    }
    return [q, ...loop.slice(next), ...loop.slice(0, next)];
}

/**
 * Lines (ticked sketches) seen along the tool: closed ones at each height as regions, one inside another a hole;
 * open ones as they are. A line that is not level (not square to the tool) is refused.
 */
export function levelOutlines(chains: Chain[], tolerance: number): { regions: PlanarRegion[]; open: { z: number; line: P2[] }[] } {
    const closed = new Map<number, { z: number; loops: P2[][] }>();
    const open: { z: number; line: P2[] }[] = [];
    for (const c of chains) {
        if (!c.points.length) {
            continue;
        }
        const zs = c.points.map((p) => p[2]);
        const [lo, hi] = [Math.min(...zs), Math.max(...zs)];
        const xy = c.points.map((p): P2 => [p[0], p[1]]);
        if (hi - lo > Math.max(tolerance, 1e-6)) {
            const [x, y] = loopMiddle(xy);
            throw new Error(`The sketch line at X${Number(x.toFixed(3))} Y${Number(y.toFixed(3))} is not square to the tool: it rises ${Number((hi - lo).toFixed(4))} mm along it`);
        }
        const z = (lo + hi) / 2;
        if (!c.closed) {
            open.push({ z, line: xy });
            continue;
        }
        if (Math.abs(loopArea(xy)) < 1e-12) {
            continue;
        }
        // Outlines on one plane go together, so one inside another is a hole in it.
        const key = Math.round(z * 1e5);
        const group = closed.get(key) ?? { z, loops: [] };
        group.loops.push(xy);
        closed.set(key, group);
    }
    const regions = [...closed.values()].flatMap(({ z, loops }) => evenOddRegions(loops).map((r): PlanarRegion => ({ z, outer: r.outer, holes: r.holes })));
    return { regions, open };
}
