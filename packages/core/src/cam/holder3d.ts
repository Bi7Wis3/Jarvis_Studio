// The tool's shaft and holder kept clear of the part in 3D milling: where they would come nearer it than their
// clearance, passes are trimmed away, the tool is taken further out of the holder, or planning stops.
//
// The shaft (the tool's body above the shoulder, up to where the holder takes it) and each piece of the holder are
// taken as upright cylinders reaching up forever, each grown by its clearance: a cylinder of radius r with its foot at
// zb above the tip, grown by c in every direction, is a bull-nose end (flat radius r, corner c) whose lowest point is
// zb - c above the tip. Its drop-cutter height at (x, y) less that lift is the lowest the tip may be there.

import { HOLDER_MODES, resolveHeights, unitScale, type CamOperation, type JobGeometry, type OperationBase, type ShaftHolder, type Vec3 } from './job';
import { exactDrop, type TriangleIndex } from './dropExact';
import { cellSize, type ToolProfile } from './simulate';
import { enterAt } from './link3d';
import { BOUNDARY_TYPES } from './limits3d';
import { pathWriter } from './moves';
import type { Toolpath } from './toolpath';
import { pointDrop, toolEnd, type Surface3d } from './surface3d';
import { isTurning, num, type CamTool } from './tools';

/** The strategies whose Tool tab has the shaft and holder section: the 3D ones. */
export const HOLDER_TYPES: readonly CamOperation['type'][] = [...BOUNDARY_TYPES, 'flow3d'];
export const takesShaftHolder = (op: Pick<CamOperation, 'type'>): boolean => HOLDER_TYPES.includes(op.type);

/** The reference's pictured values: trimmed, the shaft 1 mm and the holder 5 mm clear of the part. */
export const newShaftHolder = (): ShaftHolder => ({ mode: 'trim', useShaft: true, shaftClearance: 1, useHolder: true, holderClearance: 5 });

/** What the passes are checked with: the tip at p. */
export interface HolderGuard {
    /** The shaft and the holder (those in use) keep their clearance. */
    clear(p: Vec3): boolean;
    /** The shaft (when in use) keeps its clearance. */
    shaftClear(p: Vec3): boolean;
    /** How much further out of the holder the tool must stand for the holder to keep its clearance: 0 when it does. */
    holderReach(p: Vec3): number;
}

/** An upright cylinder reaching up forever: its radius, its foot above the tip and its clearance. */
interface Piece {
    radius: number;
    foot: number;
    clearance: number;
}

/** Most a piece of a cone may be wider than the cone itself (mm): the sub-cylinders it is split into stay within this. */
const CONE_STEP = 0.05;
const MAX_SPLIT = 64;

/**
 * The holder's sections as stacked cylinders: each straight piece of its outline (from one section's diameter to the
 * next over the section's length, as simulate.ts toolUpper draws it) split into sub-cylinders, each with the larger
 * radius of its two ends from its lower end up, so never smaller than the holder: wider by at most CONE_STEP (or the
 * cone's change in radius over MAX_SPLIT pieces). Cylinders reach up forever, so a holder narrowing upwards is taken
 * as wide as its widest piece below.
 */
function holderPieces(tool: CamTool, top: number, clearance: number, k: number): Piece[] {
    const out: Piece[] = [];
    let r0 = 0;
    let z0 = top;
    for (const s of tool.holder?.sections ?? []) {
        const r1 = Math.max(0, s.diameter) * k / 2;
        const z1 = z0 + Math.max(0, s.length) * k;
        const n = Math.min(MAX_SPLIT, Math.max(1, Math.ceil(Math.abs(r1 - r0) / CONE_STEP)));
        for (let i = 0; i < n; i++) {
            const a = r0 + (r1 - r0) * i / n;
            const b = r0 + (r1 - r0) * (i + 1) / n;
            out.push({ radius: Math.max(a, b), foot: z0 + (z1 - z0) * i / n, clearance });
        }
        [r0, z0] = [r1, z1];
    }
    // A piece no wider than one below it adds nothing (that one reaches up forever).
    return out.filter((p, i) => !out.some((q, j) => j !== i && q.radius >= p.radius && q.foot <= p.foot && (q.radius > p.radius || q.foot < p.foot || j < i)));
}

/** The piece grown by its clearance as a tool end. */
function grownEnd(p: Piece): ToolProfile {
    const base = { radius: p.radius + p.clearance, slope: 0, convex: true, fluteLength: 0 };
    return p.clearance > 0
        ? { ...base, kind: 'bull', flat: p.radius, corner: p.clearance, tipLength: p.clearance }
        : { ...base, kind: 'flat', flat: p.radius, corner: 0, tipLength: 0 };
}

/** Blocks of this many squares of the triangle index, each with the highest triangle in it. */
const BLOCK = 8;

/** The highest part anywhere within `reach` of (x, y) seen from above, never too low (from the squares' highest triangles). */
function partHigh(index: TriangleIndex): (x: number, y: number, reach: number) => number {
    const bx = Math.ceil(index.nx / BLOCK);
    const by = Math.ceil(index.ny / BLOCK);
    const block = new Float64Array(bx * by).fill(-Infinity);
    for (let j = 0; j < index.ny; j++) {
        for (let i = 0; i < index.nx; i++) {
            const b = Math.floor(j / BLOCK) * bx + Math.floor(i / BLOCK);
            block[b] = Math.max(block[b], index.high[j * index.nx + i]);
        }
    }
    const span = index.size * BLOCK;
    return (x, y, reach) => {
        const i0 = Math.max(0, Math.floor((x - reach - index.x0) / span));
        const i1 = Math.min(bx - 1, Math.floor((x + reach - index.x0) / span));
        const j0 = Math.max(0, Math.floor((y - reach - index.y0) / span));
        const j1 = Math.min(by - 1, Math.floor((y + reach - index.y0) / span));
        let top = -Infinity;
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                top = Math.max(top, block[j * bx + i]);
            }
        }
        return top;
    };
}

/**
 * The check of a milling tool's shaft and holder against the part, or null when the section is off, its mode is
 * disabled, or neither a shaft nor a holder is used and known. The shaft runs from the shoulder length (at least the
 * flute length) up to the body length (the length below the holder), as wide as the shaft diameter (the cutter's when
 * none is given); with no body length the shaft is not known. The holder stands on the body length. Measured from the
 * part itself, without the stock to leave.
 */
export function holderGuard(tool: CamTool, s: ShaftHolder | null | undefined, surface: Surface3d): HolderGuard | null {
    if (!s || s.mode === 'disabled' || isTurning(tool.type)) {
        return null;
    }
    if (!HOLDER_MODES.includes(s.mode)) {
        throw new Error('The shaft and holder mode must be disabled, trimmed, detect tool length or fail on collision');
    }
    if (s.useShaft && !(s.shaftClearance >= 0)) {
        throw new Error('The shaft clearance cannot be less than 0');
    }
    if (s.useHolder && !(s.holderClearance >= 0)) {
        throw new Error('The holder clearance cannot be less than 0');
    }
    const k = unitScale(tool);
    const R = num(tool.body, 'diameter') * k / 2;
    const flute = Math.max(0, num(tool.body, 'flute-length') * k);
    const shoulder = Math.max(num(tool.body, 'shoulder-length') * k, flute);
    const body = num(tool.body, 'body-length') * k;
    const shaftR = num(tool.body, 'shaft-diameter') * k / 2 || R;
    const shaft: Piece[] = s.useShaft && body > shoulder + 1e-9 && shaftR > 0 ? [{ radius: shaftR, foot: shoulder, clearance: s.shaftClearance }] : [];
    const holder: Piece[] = s.useHolder ? holderPieces(tool, Math.max(body, shoulder), s.holderClearance, k) : [];
    if (!shaft.length && !holder.length) {
        return null;
    }
    const index = surface.triangles;
    const high = index ? partHigh(index) : null;
    const highest = index ? index.highest : surface.model.reduce((a, v) => Math.max(a, v), -Infinity);
    // The lowest the tip may be at (x, y) for each piece, made when first asked.
    const drops = new Map<Piece, (x: number, y: number) => number>();
    const dropOf = (p: Piece) => {
        let d = drops.get(p);
        if (!d) {
            const end = grownEnd(p);
            d = index ? exactDrop(index, end, { floor: -Infinity }) : pointDrop(surface, toolEnd(end), 0);
            drops.set(p, d);
        }
        return d;
    };
    /** How far below where it keeps its clearance the piece is with the tip at q: 0 when clear. */
    const short = (p: Piece, q: Vec3): number => {
        const lift = p.foot - p.clearance;
        const bottom = q[2] + lift;
        if (bottom >= highest || (high && bottom >= high(q[0], q[1], p.radius + p.clearance))) {
            return 0;
        }
        return Math.max(0, dropOf(p)(q[0], q[1]) - bottom);
    };
    const shaftClear = (q: Vec3) => shaft.every((p) => short(p, q) <= 1e-9);
    const holderReach = (q: Vec3) => holder.reduce((most, p) => Math.max(most, short(p, q)), 0);
    return { shaftClear, holderReach, clear: (q) => shaftClear(q) && holderReach(q) <= 1e-9 };
}

const near = (a: Vec3, b: Vec3, d = 1e-9): boolean => Math.abs(a[0] - b[0]) <= d && Math.abs(a[1] - b[1]) <= d && Math.abs(a[2] - b[2]) <= d;
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => t <= 0 ? a : t >= 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function finish(pts: Vec3[], into: Vec3[][]): void {
    const out: Vec3[] = [];
    for (const p of pts) {
        if (!out.length || !near(out[out.length - 1], p)) {
            out.push(p);
        }
    }
    if (out.length >= 2) {
        into.push(out);
    }
}

/**
 * The pieces of a polyline (the tool moving straight between its points) where `ok` holds. Each move is looked at
 * every `step` along it (so a stretch shorter than that can be missed) and cut where `ok` changes to within `fine` by
 * halving, the cut point on the side where it holds. A closed ring cut open has the piece over its start joined up.
 */
export function trimPass(pts: Vec3[], ok: (p: Vec3) => boolean, step: number, fine: number): Vec3[][] {
    if (pts.length < 2) {
        return [];
    }
    const pieces: Vec3[][] = [];
    let was = ok(pts[0]);
    let cur: Vec3[] | null = was ? [pts[0]] : null;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const n = Math.max(1, Math.ceil(len / Math.max(step, 1e-6) - 1e-9));
        let before = 0;
        for (let k = 1; k <= n; k++) {
            const t = k / n;
            const now = ok(lerp(a, b, t));
            if (now !== was) {
                let [lo, hi] = [before, t];
                for (let it = 0; it < 60 && (hi - lo) * len > fine; it++) {
                    const mid = (lo + hi) / 2;
                    if (ok(lerp(a, b, mid)) === was) {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                }
                const p = lerp(a, b, was ? lo : hi);
                if (was) {
                    cur!.push(p);
                    finish(cur!, pieces);
                    cur = null;
                } else {
                    cur = [p];
                }
                was = now;
            }
            before = t;
        }
        if (cur) {
            cur.push(b);
        }
    }
    if (cur) {
        finish(cur, pieces);
    }
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (pieces.length >= 2 && near(first, last) && near(pieces[0][0], first) && near(pieces[pieces.length - 1][pieces[pieces.length - 1].length - 1], last)) {
        const end = pieces.pop()!;
        pieces[0] = [...end, ...pieces[0].slice(1)];
    }
    return pieces;
}

/** The most the tool must stand further out of the holder anywhere along the paths (each move looked at every `step`). */
export function stickOutNeeded(paths: Vec3[][], guard: HolderGuard, step: number): number {
    let most = 0;
    for (const pts of paths) {
        pts.forEach((b, i) => {
            if (i === 0) {
                most = Math.max(most, guard.holderReach(b));
                return;
            }
            const a = pts[i - 1];
            const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / Math.max(step, 1e-6) - 1e-9));
            for (let k = 1; k <= n; k++) {
                most = Math.max(most, guard.holderReach(lerp(a, b, k / n)));
            }
        });
    }
    return most;
}

const where = (p: Vec3): string => `X${p[0].toFixed(3)} Y${p[1].toFixed(3)} Z${p[2].toFixed(3)}`;

/** The first point along the move a to b (looked at every `step`) where `ok` fails, or null. */
function firstFail(a: Vec3, b: Vec3, ok: (p: Vec3) => boolean, step: number): Vec3 | null {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / Math.max(step, 1e-6) - 1e-9));
    for (let k = 0; k <= n; k++) {
        const p = lerp(a, b, k / n);
        if (!ok(p)) {
            return p;
        }
    }
    return null;
}

/**
 * A planned 3D toolpath with the operation's shaft and holder check applied (op.shaftHolder; unchanged when it is off
 * or there is nothing to check). Every move is looked at every half cell of the planning grid.
 * - Trimmed: the stretches of the feed moves where the shaft or holder would come nearer the part than its clearance
 *   are left out, cut where that starts to within the tolerance (0.01 mm at most); around each gap the tool goes
 *   straight up to the retract height, across and down again (as between passes with full retraction). Going straight
 *   up never brings them nearer, so the gaps' ends keep their clearance.
 * - Detect tool length: the path is kept; a warning says how much further out of the holder the tool must stand for
 *   the holder to keep its clearance everywhere, and where the shaft comes too near, which a longer tool does not help.
 * - Fail on collision: planning stops where either comes too near.
 * In every mode a rapid move that comes too near is told of (raise the retract or clearance height).
 */
export function shaftHolderPath(path: Toolpath, op: OperationBase, g: JobGeometry, surface: Surface3d, tolerance: number): Toolpath {
    const guard = holderGuard(op.tool, op.shaftHolder, surface);
    if (!guard || !path.moves.length) {
        return path;
    }
    const mode = op.shaftHolder!.mode;
    const step = cellSize(surface.grid) / 2;
    const fine = Math.min(Math.max(tolerance, 1e-6), 0.01);
    const moves = path.moves;
    const warnings = [...path.warnings ?? []];
    const what = (p: Vec3) => guard.shaftClear(p) ? 'holder' : 'shaft';
    let rapidBad: Vec3 | null = null;
    const checkRapid = (a: Vec3, b: Vec3) => {
        rapidBad ??= firstFail(a, b, guard.clear, step);
    };
    const tellRapid = () => {
        if (rapidBad) {
            warnings.push(`A rapid move brings the tool's ${what(rapidBad)} nearer the part than its clearance near ${where(rapidBad)}: raise the retract or clearance height`);
        }
    };
    if (mode === 'fail') {
        for (let i = 1; i < moves.length; i++) {
            const bad = firstFail(moves[i - 1].to, moves[i].to, guard.clear, step);
            if (bad) {
                throw new Error(`The tool's ${what(bad)} comes nearer the part than its clearance near ${where(bad)}`);
            }
        }
        return path;
    }
    if (mode === 'detect') {
        const feeds: Vec3[][] = [];
        let shaftBad: Vec3 | null = null;
        for (let i = 1; i < moves.length; i++) {
            const [a, b] = [moves[i - 1].to, moves[i].to];
            if (moves[i].kind === 'rapid' && !moves[i].feed) {
                checkRapid(a, b);
            } else if (moves[i].kind !== 'dwell') {
                feeds.push([a, b]);
                shaftBad ??= firstFail(a, b, guard.shaftClear, step);
            }
        }
        const more = stickOutNeeded(feeds, guard, step);
        if (more > 1e-6) {
            const body = num(op.tool.body, 'body-length') * unitScale(op.tool);
            warnings.push(`The tool must stand ${more.toFixed(3)} mm further out of the holder (${(body + more).toFixed(3)} mm below it) for the holder to keep its clearance`);
        }
        if (shaftBad) {
            warnings.push(`The tool's shaft comes nearer the part than its clearance near ${where(shaftBad)}: a longer tool does not help there`);
        }
        tellRapid();
        return warnings.length === (path.warnings?.length ?? 0) ? path : { ...path, warnings };
    }
    // Trimmed.
    const h = resolveHeights(op.heights, g);
    const f = op.feeds;
    const w = pathWriter(op.linking);
    const out = w.moves;
    // Whether the tool is somewhere else than where the next move of the path starts (a piece was left out).
    let gap = false;
    let left = 0;
    out.push(moves[0]);
    for (let i = 1; i < moves.length; i++) {
        const m = moves[i];
        const from = moves[i - 1].to;
        const at = w.at()!;
        if (m.kind === 'dwell') {
            out.push({ ...m, to: at });
            continue;
        }
        if (m.kind === 'rapid') {
            if (gap) {
                // Up where the tool is, across above the move's end, and down to it (rapids end above the part).
                const top = Math.max(h.retract, m.to[2], at[2]);
                if (at[2] < top) {
                    w.retract([at[0], at[1], top], f.cutting);
                }
                checkRapid(w.at()!, [m.to[0], m.to[1], top]);
                w.rapid([m.to[0], m.to[1], top]);
                w.rapid(m.to);
                gap = false;
            } else {
                checkRapid(from, m.to);
                out.push(m);
            }
            continue;
        }
        const pieces = trimPass([from, m.to], guard.clear, step, fine);
        const kept = pieces.reduce((sum, pts) => sum + Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1], pts[pts.length - 1][2] - pts[0][2]), 0);
        left += Math.max(0, Math.hypot(m.to[0] - from[0], m.to[1] - from[1], m.to[2] - from[2]) - kept);
        for (const pts of pieces) {
            const start = pts[0];
            if (gap || !near(start, from)) {
                const before = w.at()!;
                enterAt(w, h, f, start);
                // The way across at the retract height.
                checkRapid([before[0], before[1], h.retract], [start[0], start[1], h.retract]);
            }
            out.push({ ...m, to: pts[pts.length - 1] });
            gap = false;
        }
        const end = pieces.length ? pieces[pieces.length - 1][pieces[pieces.length - 1].length - 1] : null;
        gap = !end || !near(end, m.to);
    }
    if (left <= 1e-9) {
        tellRapid();
        return warnings.length === (path.warnings?.length ?? 0) ? path : { ...path, warnings };
    }
    warnings.push(`${left.toFixed(3)} mm of cuts are left out where the tool's shaft or holder would come nearer the part than its clearance`);
    tellRapid();
    if (!out.some((mv) => mv.kind === 'cut' || mv.kind === 'lead')) {
        throw new Error('Nothing is left to cut: the tool\'s shaft or holder would come nearer the part than its clearance everywhere');
    }
    return { ...w.done(), warnings };
}
