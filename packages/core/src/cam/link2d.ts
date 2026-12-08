// Linking of the 2D operations: staying down between passes where the way across has already been cut, and points
// picked on the part for entries and pre-drilled holes.

import ClipperLib from 'clipper-lib';
import type { P2 } from './geometry';
import type { JobGeometry, PickedPoint, StayDownOptions } from './job';
import type { PathWriter } from './moves';
import { toSegment } from './offset';

// Clipper works in integers of 0.00001 mm here, as in adaptive.ts.
const SCALE = 1e5;
type Paths = ClipperLib.Paths;
const toPath = (line: P2[]): ClipperLib.Path => line.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));

/** Picked points in machining X and Y (the part's frame seen along the tool). */
export function pickedXY(g: JobGeometry, points: PickedPoint[] | undefined): P2[] {
    const fr = g.frame;
    return (points ?? []).map((t) => [0, 1].map((i) => {
        const axis = i === 0 ? fr.x : fr.y;
        return axis.reduce((sum, c, k) => sum + c * (t.at[k] - fr.origin[k]), 0);
    }) as P2);
}

/** The area within r of the polylines (a single point gives a disc). */
function sweep(lines: P2[][], r: number, arc: number): Paths {
    const co = new ClipperLib.ClipperOffset(2, Math.max(arc, 1e-5) * SCALE);
    for (const line of lines) {
        const path = toPath(line);
        if (path.length === 1 || (path.length === 2 && path[0].X === path[1].X && path[0].Y === path[1].Y)) {
            // Clipper drops a path of one point: a tiny piece stands for it.
            path.splice(1, path.length - 1, { X: path[0].X + 1, Y: path[0].Y });
        }
        co.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
    }
    const out: Paths = [];
    co.Execute(out, r * SCALE);
    return out;
}

const cross = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** The distance between the segments ab and cd (a segment may be a single point). */
function betweenSegments(a: P2, b: P2, c: P2, d: P2): number {
    const d1 = cross(a, b, c);
    const d2 = cross(a, b, d);
    const d3 = cross(c, d, a);
    const d4 = cross(c, d, b);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
        return 0;
    }
    return Math.min(toSegment(a, c, d).d, toSegment(b, c, d).d, toSegment(c, a, b).d, toSegment(d, a, b).d);
}

/**
 * Whether a tool of radius r moving straight from a to b at height z stays within what the moves so far have cut:
 * the area swept by the tool along every feed move that lies wholly at or below z (it cut everything above it too).
 * The cut area is grown by a quarter of the tolerance and arcs are drawn within an eighth, so the tool may graze at
 * most about a quarter of the tolerance of what is left.
 *
 * The polygons decide; what cannot change their answer is settled first: pieces whose sweep cannot reach the way's
 * are left out of them, a way inside one piece's sweep with room to spare is cut, and a way with a point well
 * inside it that lies well outside every piece's sweep is not.
 */
export function wayIsCut(moves: PathWriter['moves'], a: P2, b: P2, z: number, r: number, tolerance: number): boolean {
    const arc = Math.max(tolerance / 8, 1e-5);
    const grow = Math.max(tolerance / 4, 1e-5);
    const rc = r + grow;
    const lo = [Math.min(a[0], b[0]) - 2 * r - 1e-6, Math.min(a[1], b[1]) - 2 * r - 1e-6];
    const hi = [Math.max(a[0], b[0]) + 2 * r + 1e-6, Math.max(a[1], b[1]) + 2 * r + 1e-6];
    const near = (p: number[], q: number[]) => !(Math.max(p[0], q[0]) < lo[0] || Math.min(p[0], q[0]) > hi[0] || Math.max(p[1], q[1]) < lo[1] || Math.min(p[1], q[1]) > hi[1]);
    // Farther than this from the way, a piece's sweep (grown by the rounding to the integer grid) misses the way's.
    const reach = r + rc + 2e-3;
    let any = false;
    const lines: P2[][] = [];
    for (let i = 1; i < moves.length; i++) {
        const m = moves[i];
        if (m.kind === 'rapid' || m.kind === 'dwell') {
            continue;
        }
        const p = moves[i - 1].to;
        const q = m.to;
        if (!near(p, q)) {
            continue;
        }
        let line: P2[];
        if (Math.max(p[2], q[2]) <= z + 1e-9) {
            line = [[p[0], p[1]], [q[0], q[1]]];
        } else if (q[2] <= z + 1e-9) {
            line = [[q[0], q[1]]];
        } else if (p[2] <= z + 1e-9) {
            line = [[p[0], p[1]]];
        } else {
            continue;
        }
        any = true;
        if (betweenSegments(a, b, line[0], line[line.length - 1]) <= reach) {
            lines.push(line);
        }
    }
    if (!any) {
        return false;
    }
    const off = (p: P2): number => {
        let d = Infinity;
        for (const l of lines) {
            d = Math.min(d, toSegment(p, l[0], l[l.length - 1]).d);
        }
        return d;
    };
    // Within one piece's sweep, past the arcs' straying and the rounding: the polygons find it cut.
    const inner = grow - arc - 4e-5;
    if (inner > 0 && lines.some((l) => toSegment(a, l[0], l[l.length - 1]).d <= inner && toSegment(b, l[0], l[l.length - 1]).d <= inner)) {
        return true;
    }
    // A point on the way's middle line or along its sides 0.001 in, 0.001 beyond every piece's sweep: they find it not.
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / Math.max(r / 4, 0.05)));
    const u: P2 = L > 0 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [1, 0];
    const side = r - 1e-3;
    for (let k = 0; k <= n; k++) {
        const c: P2 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n];
        if (off(c) > rc + 1e-3) {
            return false;
        }
        if (side > 0 && L > 0 && (off([c[0] - u[1] * side, c[1] + u[0] * side]) > rc + 1e-3 || off([c[0] + u[1] * side, c[1] - u[0] * side]) > rc + 1e-3)) {
            return false;
        }
    }
    if (!lines.length) {
        return false;
    }
    const cut = sweep(lines, rc, arc);
    const way = sweep([[a, b]], r, arc);
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(way, ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(cut, ClipperLib.PolyType.ptClip, true);
    const out: Paths = [];
    c.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    // Rounding to the integer grid can leave slivers of no width.
    return out.every((path) => Math.abs(ClipperLib.Clipper.Area(path)) < 4);
}

export interface StayDown {
    /** Whether the tool is down at the end of a pass, its retract put off until the next way is known. */
    down(): boolean;
    /** Ends a pass: the retract is put off while staying down is on, made at once otherwise. */
    leave(retractZ: number, feed: number): void;
    /** Makes the retract put off, if any. */
    settle(): void;
    /**
     * From where the tool is, at the level or the lift height above it, straight across to `to` and on to `z` there,
     * when staying down is on, the way is no longer than the stay-down distance and every bit of it has been cut.
     * False when the tool must go up and round instead (nothing is moved then).
     */
    across(to: P2, z: number, retractZ: number): boolean;
}

/** The stay-down linking of one operation. `feed`: across and up; `plunge`: down. */
export function stayDown(w: PathWriter, o: StayDownOptions, r: number, tolerance: number, feed: number, plunge: number): StayDown {
    const on = !!o.keepToolDown;
    const distance = o.stayDownDistance ?? Infinity;
    const lift = o.liftHeight ?? 0;
    if (on && (!(distance >= 0) || !(lift >= 0))) {
        throw new Error('The maximum stay-down distance and the lift height cannot be less than 0');
    }
    let pending: { z: number; feed: number } | null = null;
    const settle = () => {
        const at = w.at();
        if (pending && at) {
            w.retract([at[0], at[1], Math.max(pending.z, at[2])], pending.feed);
        }
        pending = null;
    };
    return {
        down: () => !!pending,
        leave: (retractZ, f) => {
            pending = { z: retractZ, feed: f };
            if (!on) {
                settle();
            }
        },
        settle,
        across: (to, z, retractZ) => {
            const at = w.at();
            if (!on || !pending || !at || at[2] >= retractZ - 1e-9) {
                return false;
            }
            const from: P2 = [at[0], at[1]];
            if (Math.hypot(to[0] - from[0], to[1] - from[1]) > distance + 1e-9) {
                return false;
            }
            const zl = Math.min(retractZ, at[2] + lift);
            if (!wayIsCut(w.moves, from, to, zl, r, tolerance)) {
                return false;
            }
            pending = null;
            w.feed('lead', [at[0], at[1], zl], feed);
            w.feed('lead', [to[0], to[1], zl], feed);
            w.feed(z < zl ? 'plunge' : 'lead', [to[0], to[1], z], z < zl ? plunge : feed);
            return true;
        },
    };
}
