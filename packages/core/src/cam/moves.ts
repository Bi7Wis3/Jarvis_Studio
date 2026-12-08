// Writing a toolpath move by move: rapids that honour the linking's rapid mode, feeds, dwells and the totals.

import type { FeedOptimization, Linking, Vec3 } from './job';
import type { Move, Toolpath } from './toolpath';

export interface PathWriter {
    moves: Move[];
    /** Where the tool is, or null before the first move. */
    at(): Vec3 | null;
    rapid(to: Vec3): void;
    feed(kind: 'plunge' | 'lead' | 'cut', to: Vec3, feed: number): void;
    dwell(seconds: number): void;
    /** Sets the spindle turning (or stopped) where the tool is, then waits the seconds. */
    spindle(state: 'cw' | 'ccw' | 'off', seconds?: number): void;
    /** Straight up (or wherever `to` is) as a rapid, or at the feed when rapid retract is off. */
    retract(to: Vec3, feed: number): void;
    done(): Toolpath;
}

const same = (a: Vec3, b: Vec3): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9;

export function pathWriter(link: Linking): PathWriter {
    const moves: Move[] = [];
    const at = (): Vec3 | null => moves.length ? moves[moves.length - 1].to : null;
    // A rapid, or a move at the high feedrate where the rapid mode does not keep it (as facing does it).
    const rapid = (to: Vec3) => {
        const from = at();
        if (from && same(from, to)) {
            return;
        }
        let keep = true;
        if (from && link.rapidMode !== 'preserve') {
            const changed = [0, 1, 2].map((i) => Math.abs(to[i] - from[i]) > 1e-9);
            const axial = changed[2] && !changed[0] && !changed[1];
            const radial = !changed[2];
            keep = link.rapidMode === 'axial' ? axial : link.rapidMode === 'radial' ? radial
                : link.rapidMode === 'axial-radial' ? axial || radial
                    : link.rapidMode === 'single' ? changed.filter(Boolean).length <= 1 : false;
        }
        moves.push(keep ? { kind: 'rapid', to } : { kind: 'rapid', to, feed: link.highFeed });
    };
    const feed = (kind: 'plunge' | 'lead' | 'cut', to: Vec3, f: number) => {
        const from = at();
        if (from && same(from, to)) {
            return;
        }
        moves.push({ kind, to, feed: f });
    };
    return {
        moves,
        at,
        rapid,
        feed,
        dwell: (seconds: number) => {
            const from = at();
            if (from && seconds > 0) {
                moves.push({ kind: 'dwell', to: from, seconds });
            }
        },
        spindle: (state: 'cw' | 'ccw' | 'off', seconds = 0) => {
            const from = at();
            if (from) {
                moves.push({ kind: 'dwell', to: from, seconds: Math.max(0, seconds), spindle: state });
            }
        },
        retract: (to: Vec3, f: number) => link.rapidRetract ? rapid(to) : feed('lead', to, f),
        done: (): Toolpath => {
            let cuttingMinutes = 0;
            let lowestZ = Infinity;
            moves.forEach((m, i) => {
                lowestZ = Math.min(lowestZ, m.to[2]);
                if (m.kind === 'dwell') {
                    cuttingMinutes += (m.seconds ?? 0) / 60;
                } else if (m.feed && i > 0) {
                    const q = moves[i - 1].to;
                    cuttingMinutes += Math.hypot(m.to[0] - q[0], m.to[1] - q[1], m.to[2] - q[2]) / m.feed;
                }
            });
            return { moves, cuttingMinutes, lowestZ: Number.isFinite(lowestZ) ? lowestZ : 0 };
        },
    };
}

/** "X1.5 Y-2" for messages. */
export const where = (x: number, y: number): string => `X${Number(x.toFixed(3))} Y${Number(y.toFixed(3))}`;

/** Straight pieces of an arc of radius r through `angle` radians that stay within the tolerance. */
export const arcPieces = (r: number, angle: number, tolerance: number): number =>
    r <= 0 ? 1 : Math.min(2000, Math.max(1, Math.ceil(Math.abs(angle) / (2 * Math.acos(Math.max(0, 1 - Math.max(tolerance, 1e-4) / r))))));

/** Feed optimization as a new operation starts with it (off), after the reference's values, the feed at half the cutting feed. */
export const newFeedOptimization = (cutting: number): FeedOptimization => ({
    on: false, maxChange: 25, radius: 0.25, distance: 1, feed: Number((cutting / 2).toFixed(4)), innerOnly: true,
});

/**
 * Feed optimization: cutting moves within `distance` (along the path) of a corner run at the reduced feedrate (never
 * faster than they were). A corner is a point where a run of cuts at one height turns by more than `maxChange`
 * degrees, or a stretch of points each closer than `radius` to the curve's centre that together turn by more than
 * that. `materialRight`: the material lies on the right of travel (left when false), so a turn to the left is an inner
 * corner; null when the side is not known, and then every corner counts.
 */
export function reduceCornerFeeds(path: Toolpath, o: FeedOptimization | undefined, materialRight: boolean | null): Toolpath {
    if (!o?.on) {
        return path;
    }
    if (!(o.feed > 0) || !(o.maxChange >= 0) || o.maxChange >= 180 || !(o.radius >= 0) || !(o.distance >= 0)) {
        throw new Error('Feed optimization needs a reduced feedrate of more than 0, a directional change of 0 to 180 degrees, and a radius and distance of 0 or more');
    }
    const limit = o.maxChange * Math.PI / 180;
    const out: Move[] = [];
    const moves = path.moves;
    let i = 0;
    while (i < moves.length) {
        const start = i > 0 ? moves[i - 1].to : null;
        const level = (m: Move) => m.kind === 'cut' && start !== null && Math.abs(m.to[2] - start[2]) < 1e-9;
        if (!level(moves[i])) {
            out.push(moves[i++]);
            continue;
        }
        let j = i;
        while (j < moves.length && level(moves[j]) && !moves[j].threading) {
            j++;
        }
        out.push(...slowCorners([start!, ...moves.slice(i, j).map((m) => m.to)], moves.slice(i, j), o, limit, o.innerOnly ? materialRight : null));
        i = j;
    }
    let cuttingMinutes = 0;
    out.forEach((m, k) => {
        if (m.kind === 'dwell') {
            cuttingMinutes += (m.seconds ?? 0) / 60;
        } else if (m.feed && k > 0) {
            const q = out[k - 1].to;
            cuttingMinutes += Math.hypot(m.to[0] - q[0], m.to[1] - q[1], m.to[2] - q[2]) / m.feed;
        }
    });
    return { ...path, moves: out, cuttingMinutes };
}

/** One run of level cuts (pts[0] where it starts, pts[k + 1] the end of cuts[k]) with the feed reduced round its corners. */
function slowCorners(pts: Vec3[], cuts: Move[], o: FeedOptimization, limit: number, materialRight: boolean | null): Move[] {
    const n = pts.length;
    const len = (k: number) => Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
    const cum = [0];
    for (let k = 0; k + 1 < n; k++) {
        cum.push(cum[k] + len(k));
    }
    // Signed turn at each inner point (left > 0).
    const turn: number[] = new Array(n).fill(0);
    for (let k = 1; k + 1 < n; k++) {
        const [a, b] = [len(k - 1), len(k)];
        if (a < 1e-12 || b < 1e-12) {
            continue;
        }
        const u = [(pts[k][0] - pts[k - 1][0]) / a, (pts[k][1] - pts[k - 1][1]) / a];
        const v = [(pts[k + 1][0] - pts[k][0]) / b, (pts[k + 1][1] - pts[k][1]) / b];
        turn[k] = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
    }
    const counts = (t: number) => materialRight === null || (materialRight ? t > 0 : t < 0);
    const zones: [number, number][] = [];
    // A corner: the path turns by more than the limit within a stretch no longer than a circle of the radius takes
    // to turn that much (a sharp point is such a stretch of no length).
    const window = o.radius * limit;
    for (let k = 1; k + 1 < n; k++) {
        let sum = 0;
        for (let m = k; m + 1 < n && cum[m] - cum[k] <= window + 1e-12; m++) {
            sum += turn[m];
            if (Math.abs(sum) > limit) {
                if (counts(sum)) {
                    zones.push([cum[k] - o.distance, cum[m] + o.distance]);
                }
                break;
            }
        }
    }
    // A loop closed within the run: the turn from its last piece into its first, at both visits of its start.
    const seen = new Map<string, number>();
    for (let k = 0; k < n; k++) {
        const key = `${pts[k][0].toFixed(7)} ${pts[k][1].toFixed(7)}`;
        const m = seen.get(key);
        if (m === undefined) {
            seen.set(key, k);
            continue;
        }
        if (m + 1 >= n || k < 1 || k - m < 3 || len(m) < 1e-12 || len(k - 1) < 1e-12) {
            continue;
        }
        const u = [(pts[k][0] - pts[k - 1][0]) / len(k - 1), (pts[k][1] - pts[k - 1][1]) / len(k - 1)];
        const v = [(pts[m + 1][0] - pts[m][0]) / len(m), (pts[m + 1][1] - pts[m][1]) / len(m)];
        const t = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
        if (Math.abs(t) > limit && counts(t)) {
            zones.push([cum[m] - o.distance, cum[m] + o.distance], [cum[k] - o.distance, cum[k] + o.distance]);
        }
    }
    if (!zones.length) {
        return cuts;
    }
    zones.sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [];
    for (const z of zones) {
        const last = merged[merged.length - 1];
        if (last && z[0] <= last[1] + 1e-12) {
            last[1] = Math.max(last[1], z[1]);
        } else {
            merged.push([...z]);
        }
    }
    const slow = (s: number) => merged.some(([lo, hi]) => s > lo + 1e-12 && s < hi - 1e-12);
    const out: Move[] = [];
    cuts.forEach((m, k) => {
        const [s0, s1] = [cum[k], cum[k + 1]];
        const cutsAt = merged.flatMap(([lo, hi]) => [lo, hi]).filter((s) => s > s0 + 1e-9 && s < s1 - 1e-9).sort((p, q) => p - q);
        const ends = [...cutsAt, s1];
        let from = s0;
        for (const to of ends) {
            const t = s1 - s0 > 0 ? (to - s0) / (s1 - s0) : 1;
            const at: Vec3 = to === s1 ? m.to : [pts[k][0] + t * (pts[k + 1][0] - pts[k][0]), pts[k][1] + t * (pts[k + 1][1] - pts[k][1]), m.to[2]];
            const feed = slow((from + to) / 2) ? Math.min(m.feed ?? o.feed, o.feed) : m.feed;
            out.push({ ...m, to: at, ...(feed !== undefined ? { feed } : {}) });
            from = to;
        }
    });
    return out;
}
