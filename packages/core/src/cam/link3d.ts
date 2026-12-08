// Shared pieces of the 3D strategies: checks, new operations' starting values, runs dropped onto the drop-cutter
// field, and the moves that link them.

import type { P2 } from './geometry';
import { checkPassShaping, leadArc, leadOutArc, newPassShaping, shapePasses, type PassShaping } from './passes3d';
import { newFaceOperation, unitScale, type Feeds, type HeightName, type Heights, type Linking, type OperationBase, type Vec3 } from './job';
import { arcPieces, type PathWriter } from './moves';
import { insideRegion, loopMiddle, offsetRegions, regionLoops, segmentInside, toLoops, type Region2 } from './offset';
import { cellSize, toolProfile, type Grid, type ToolProfile } from './simulate';
import { exactDrop } from './dropExact';
import { clipToRegions, restPieces, slopePieces, type RestMask } from './limits3d';
import { filletedDrop } from './fillet3d';
import { densify, dropField, hasModel, padSurface, pointDrop, safeDropAt, steepJump, thinPoints, toolEnd, type StepRefine, type Surface3d } from './surface3d';
import { isTurning, num, type CamTool } from './tools';
import type { StockClear } from './linkStock';

/** The tool's end, or an error in plain words for a turning tool or one without a diameter. */
export function millingTool(tool: CamTool, what: string): { profile: ToolProfile; diameter: number } {
    if (isTurning(tool.type)) {
        throw new Error(`${what} needs a milling tool`);
    }
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    if (!(diameter > 0)) {
        throw new Error('The tool has no diameter');
    }
    return { profile: toolProfile(tool), diameter };
}

export function checkFeeds(f: Feeds): void {
    if (!(f.cutting > 0) || !(f.plunge > 0)) {
        throw new Error('The cutting and plunge feedrates must be more than 0');
    }
}

/** The stock to leave in use (none when the tick is off), checked. */
export function stockLeft(on: boolean, radial: number, axial: number): { radial: number; axial: number } {
    const r = on ? radial : 0;
    const a = on ? axial : 0;
    if (!(r >= 0) || !(a >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    return { radial: r, axial: a };
}

/** What every new 3D operation starts with: the tool's capped feeds, the linking, and heights down to the model's bottom. */
export function new3dBase(id: string, name: string, tool: CamTool): { base: OperationBase; diameter: number } {
    const face = newFaceOperation(id, name, tool);
    const heights: Heights = {
        clearance: { mode: 'retract', offset: 10 },
        retract: { mode: 'stock top', offset: 5 },
        feed: { mode: 'top', offset: 5 },
        top: { mode: 'stock top', offset: 0 },
        bottom: { mode: 'model bottom', offset: 0 },
    };
    return {
        base: { id, name, suppressed: false, tool, feeds: face.feeds, heights, linking: face.linking },
        diameter: num(tool.body, 'diameter') * unitScale(tool),
    };
}

export const round4 = (v: number): number => Number(v.toFixed(4));

/**
 * The field of a tool over the surface, on a grid grown so the tool can go round the whole part, and how to place
 * level outlines exactly where the field jumps.
 */
/** The exact tip height behind a field made from triangles, for the points between its cell centres. */
const EXACT = new WeakMap<object, (x: number, y: number) => number>();
/** The sharpest the tip height behind a field can turn: the radius of the tool's rounded end (0 for one with a sharp edge, which carries the part's own ridges over unrounded). */
const ROUND = new WeakMap<object, number>();

export const endRound = (profile: ToolProfile): number => profile.kind === 'bull' ? profile.corner : 0;

export function fieldFor(surface: Surface3d, profile: ToolProfile, radial: number, axial: number, fillet = 0): { field: Float32Array; grid: Grid; floor: number; surface: Surface3d; steps: StepRefine } {
    if (!hasModel(surface)) {
        throw new Error('There is no model to machine');
    }
    const padded = padSurface(surface, profile.radius + radial + 3 * cellSize(surface.grid));
    const end = toolEnd(profile, radial);
    const triangles = padded.triangles;
    if (triangles) {
        // Against the triangles themselves: the grid's own values are exact at the cell centres, and the level
        // outlines are placed between them by halving, down to a millionth of a millimetre.
        const plain = exactDrop(triangles, profile, { radial, axial, floor: padded.floor });
        const rounded = fillet > 0 ? filletedDrop(triangles, profile, { radial, axial, floor: padded.floor }, fillet) : null;
        const exact = rounded ? rounded.at : plain;
        const g = padded.grid;
        const field = new Float32Array(g.nx * g.ny);
        for (let j = 0; j < g.ny; j++) {
            const y = g.y0 + (j + 0.5) * g.cellY;
            for (let i = 0; i < g.nx; i++) {
                field[j * g.nx + i] = plain(g.x0 + (i + 0.5) * g.cellX, y);
            }
        }
        if (rounded) {
            // Inside corners rounded to the fillet radius: the slope at each cell is read off its neighbours first,
            // which settles most cells with one more look at the part.
            const flat = Float32Array.from(field);
            for (let j = 0; j < g.ny; j++) {
                const y = g.y0 + (j + 0.5) * g.cellY;
                for (let i = 0; i < g.nx; i++) {
                    const k = j * g.nx + i;
                    const sx = (flat[j * g.nx + Math.min(g.nx - 1, i + 1)] - flat[j * g.nx + Math.max(0, i - 1)]) / (2 * g.cellX);
                    const sy = (flat[Math.min(g.ny - 1, j + 1) * g.nx + i] - flat[Math.max(0, j - 1) * g.nx + i]) / (2 * g.cellY);
                    const x = g.x0 + (i + 0.5) * g.cellX;
                    field[k] = rounded.plainStands(x, y, flat[k], sx, sy) ? flat[k] : rounded.at(x, y);
                }
            }
        }
        EXACT.set(field, exact);
        // With fillets the tool's centre turns round an inside corner at the fillet's radius less its own.
        ROUND.set(field, rounded ? Math.min(endRound(profile), Math.max(0, fillet - profile.radius)) : endRound(profile));
        // A wall stands in the same place at every level, so the halving asks for the same points level after level.
        const asked = new Map<string, number>();
        const again = (x: number, y: number): number => {
            const key = `${Math.round(x * 1e7)},${Math.round(y * 1e7)}`;
            let z = asked.get(key);
            if (z === undefined) {
                if (asked.size > 4e6) {
                    asked.clear();
                }
                z = exact(x, y);
                asked.set(key, z);
            }
            return z;
        };
        return { field, grid: g, floor: padded.floor, surface: padded, steps: { jump: 0, exact: again, within: 1e-6 } };
    }
    return {
        field: dropField(padded, end, axial), grid: padded.grid, floor: padded.floor, surface: padded,
        steps: { jump: steepJump(padded.grid), exact: pointDrop(padded, end, axial) },
    };
}

// ---- Runs on the surface ----

export interface RunContext {
    field: Float32Array;
    grid: Grid;
    floor: number;
    heights: Record<HeightName, number>;
    feeds: Feeds;
    linking: Linking;
    /** Spacing of the samples along runs. */
    step: number;
    tolerance: number;
    /** Also cut where the tool is clear of the part (at the bottom height). */
    machineOutside: boolean;
    /** Radii of the upright arcs onto and off a pass that is not reached by a link (0 or none: straight down and up). */
    leads?: { in: number; out: number };
    /** The machining boundary: the regions the tool's centre may cut in (limits3d.ts). */
    allowed?: Region2[];
    /** Only where the tip's surface slopes within these angles (degrees from level) is cut. */
    slope?: { from: number; to: number };
    /** Rest machining: only where the tool's centre is over rest material is cut. */
    rest?: RestMask;
    /** The runs have had the limits applied already (before the pass options shaped them). */
    limited?: boolean;
    /** The stock standing when the operation runs, which links below the retract height keep clear of (linkStock.ts). */
    stock: () => StockClear;
}

export interface Run {
    pts: Vec3[];
    level: number;
}

/** Sampling along runs: half a cell. */
export const runStep = (g: Grid): number => Math.min(g.cellX, g.cellY) / 2;

/** The tip height for cutting at a point (see safeDropAt). */
export const tipAt = (ctx: Pick<RunContext, 'field' | 'grid'>, x: number, y: number): number => {
    const exact = EXACT.get(ctx.field);
    return exact ? exact(x, y) : safeDropAt(ctx.field, ctx.grid, x, y, steepJump(ctx.grid));
};

/**
 * A dense XY polyline dropped onto the field at a level: the tip at the field, never below the level or the bottom
 * height. Unless the context machines outside, stretches where the tool is clear of the part are left out.
 */
export function runsAlong(ctx: RunContext, xy: P2[], level: number): Run[] {
    const bottom = ctx.heights.bottom;
    const n = xy.length;
    const z = new Float64Array(n);
    const off = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        const d = tipAt(ctx, xy[i][0], xy[i][1]);
        off[i] = !ctx.machineOutside && d <= ctx.floor + 1e-6 ? 1 : 0;
        z[i] = Math.max(d, level, bottom);
    }
    // Against triangles, more points go in wherever the true height is off the straight line between two samples.
    const exact = EXACT.get(ctx.field);
    const onPart = (a: Vec3, b: Vec3) => (t: number): Vec3 => {
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        return [x, y, Math.max(exact!(x, y), level, bottom)];
    };
    const runs: Run[] = [];
    let i = 0;
    while (i < n) {
        if (off[i]) {
            i++;
            continue;
        }
        let j = i;
        while (j + 1 < n && !off[j + 1]) {
            j++;
        }
        const pts: Vec3[] = [];
        for (let k = i; k <= j; k++) {
            const q: Vec3 = [xy[k][0], xy[k][1], z[k]];
            if (exact && k > i) {
                const last = pts[pts.length - 1];
                follow(onPart(last, q), last, q, ctx.tolerance / 4, ROUND.get(ctx.field)!, pts);
            }
            pts.push(q);
        }
        if (pts.length >= 2) {
            runs.push({ pts: thinPoints(pts, ctx.tolerance * (exact ? THIN : 1)), level });
        }
        i = j + 1;
    }
    return runs;
}

/** With the samples refined to a quarter of the tolerance, thinning may take this share of it. */
export const THIN = 0.7;

/**
 * Puts into `into` the points a path needs between a and b so that straight pieces stay within `fine` of it in height.
 * `at(t)` is the path's point a share t of the way, X and Y running straight. A wall is closed in on to a few
 * millionths of a millimetre.
 *
 * A piece can also step over a corner on one side of its middle only. The tip heights are the tool's end laid over the
 * part, so nothing in them turns more sharply than `round`: a piece of length L cannot hide more than L² / (8 round).
 * Only longer pieces have their quarters looked at too.
 */
export function follow(at: (t: number) => Vec3, a: Vec3, b: Vec3, fine: number, round: number, into: Vec3[]): void {
    const piece = (t0: number, p0: Vec3, t1: number, p1: Vec3, middle: Vec3 | null, depth: number): void => {
        if (depth >= 18) {
            return;
        }
        const tm = (t0 + t1) / 2;
        const mid = middle ?? at(tm);
        const off = (p: Vec3, share: number) => Math.abs(p[2] - p0[2] - (p1[2] - p0[2]) * share) > fine;
        let first: Vec3 | null = null;
        let second: Vec3 | null = null;
        if (!off(mid, 0.5)) {
            if ((p1[0] - p0[0]) ** 2 + (p1[1] - p0[1]) ** 2 <= 8 * round * fine) {
                return;
            }
            first = at((t0 + tm) / 2);
            second = at((tm + t1) / 2);
            if (!off(first, 0.25) && !off(second, 0.75)) {
                return;
            }
        }
        piece(t0, p0, tm, mid, first, depth + 1);
        into.push(mid);
        piece(tm, mid, t1, p1, second, depth + 1);
    };
    piece(0, a, 1, b, null, 0);
}

/** Puts into `into` the points between a and b (on the surface) that keep straight pieces within a quarter tolerance of it in height. */
export function refineAlong(ctx: RunContext, a: Vec3, b: Vec3, into: Vec3[]): void {
    const exact = EXACT.get(ctx.field);
    if (exact) {
        follow((t) => {
            const x = a[0] + (b[0] - a[0]) * t;
            const y = a[1] + (b[1] - a[1]) * t;
            return [x, y, exact(x, y)];
        }, a, b, ctx.tolerance / 4, ROUND.get(ctx.field)!, into);
    }
}

/** Down to p from above: from clearance height for the first move, otherwise up to the retract height and across. */
export function enterAt(w: PathWriter, h: Record<HeightName, number>, f: Feeds, p: Vec3): void {
    const at = w.at();
    if (!at) {
        w.rapid([p[0], p[1], h.clearance]);
    } else {
        if (at[2] < h.retract) {
            w.retract([at[0], at[1], h.retract], f.cutting);
        }
        w.rapid([p[0], p[1], Math.max(w.at()![2], h.retract)]);
    }
    w.rapid([p[0], p[1], h.retract]);
    w.rapid([p[0], p[1], Math.min(h.retract, Math.max(h.feed, p[2]))]);
    w.feed('plunge', p, f.plunge);
}

/** The safe distance of minimum retraction and shortest path moves (2 mm when not given). */
export const safeDistanceOf = (link: Linking): number => {
    const d = link.safeDistance ?? 2;
    if (!(d >= 0)) {
        throw new Error('The safe distance cannot be less than 0');
    }
    return d;
};

type LinkContext = Pick<RunContext, 'field' | 'grid' | 'heights' | 'feeds' | 'linking' | 'stock'>;

/** How finely the straight way a to b is looked at against the field: a quarter of the run step against triangles. */
const lookSteps = (ctx: LinkContext, a: Vec3 | P2, b: Vec3 | P2): number =>
    Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / runStep(ctx.grid) * (EXACT.get(ctx.field) ? 4 : 1)));

/** The lowest the tool's tip may be at a point on a link: over the part (its stock to leave included), the standing stock and the bottom height. */
const clearAt = (ctx: LinkContext, stock: StockClear, x: number, y: number): number =>
    Math.max(tipAt(ctx, x, y), stock(x, y), ctx.heights.bottom);

/** The highest the tool's tip must be (over the part, its stock to leave included, the standing stock and the bottom height) along the straight way a to b seen from above. */
export function highestAlong(ctx: LinkContext, a: Vec3 | P2, b: Vec3 | P2): number {
    const n = lookSteps(ctx, a, b);
    const stock = ctx.stock();
    let top = -Infinity;
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        top = Math.max(top, clearAt(ctx, stock, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
    }
    return top;
}

/** Whether the straight move a to b keeps the tool at least `gap` above where its tip may be (part and standing stock), all the way. */
export function clearBy(ctx: LinkContext, a: Vec3, b: Vec3, gap: number): boolean {
    const n = lookSteps(ctx, a, b);
    const stock = ctx.stock();
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        const z = a[2] + (b[2] - a[2]) * t;
        if (z < clearAt(ctx, stock, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) + gap - 1e-9) {
            return false;
        }
    }
    return true;
}

/**
 * From where the tool is to p (where a pass or its lead starts) when it does not stay down, by the linking's
 * retraction policy. Full retraction (also when none is given, as before the policy existed): up to the retract
 * height, across and down (enterAt). Minimum retraction: straight up to the lowest height at which the tool clears
 * the part and the stock standing when the operation runs all along the straight way across plus the safe distance,
 * across, rapid down to the safe distance above p (or above the stock over it) and down to p at the plunge feedrate.
 * Shortest path: up by the safe distance (from the stock where it stands higher), straight across to the safe distance
 * above p where that line keeps the safe distance from the part and the stock all the way, and down; otherwise as
 * minimum retraction. Never above the retract height: where that would be needed, full retraction.
 */
export function linkTo(w: PathWriter, ctx: LinkContext, p: Vec3): void {
    const at = w.at();
    const policy = ctx.linking.retraction ?? 'full';
    const { heights: h, feeds: f } = ctx;
    if (!at || policy === 'full') {
        enterAt(w, h, f, p);
        return;
    }
    const safe = safeDistanceOf(ctx.linking);
    const stock = ctx.stock();
    // Where rapids may come down to over p: the safe distance above it, or above the stock standing over it.
    const over = Math.max(p[2], stock(p[0], p[1])) + safe;
    if (policy === 'shortest') {
        const a: Vec3 = [at[0], at[1], Math.max(at[2], stock(at[0], at[1])) + safe];
        const b: Vec3 = [p[0], p[1], over];
        if (Math.max(a[2], b[2]) < h.retract - 1e-9 && clearBy(ctx, a, b, safe)) {
            w.retract(a, f.cutting);
            w.rapid(b);
            w.feed('plunge', p, f.plunge);
            return;
        }
    }
    const z = Math.max(highestAlong(ctx, at, p), at[2], p[2]) + safe;
    if (z >= h.retract - 1e-9) {
        enterAt(w, h, f, p);
        return;
    }
    w.retract([at[0], at[1], z], f.cutting);
    w.rapid([p[0], p[1], z]);
    w.rapid([p[0], p[1], over]);
    w.feed('plunge', p, f.plunge);
}

/** Up to the retract height, then to clearance height. */
export function leave(w: PathWriter, h: Record<HeightName, number>, f: Feeds): void {
    const at = w.at();
    if (!at) {
        return;
    }
    if (at[2] < h.retract) {
        w.retract([at[0], at[1], h.retract], f.cutting);
    }
    const now = w.at()!;
    w.rapid([now[0], now[1], Math.max(h.clearance, now[2])]);
}

/**
 * The way from a to b at a level: dropped onto the surface, or where that would leave the part (and that is not
 * wanted), straight up, across above everything on the way, and down.
 */
function linkWay(ctx: RunContext, a: Vec3, b: Vec3, level: number): { pts: Vec3[]; down: boolean } {
    const xy = densify([a[0], a[1]], [b[0], b[1]], ctx.step);
    const bottom = ctx.heights.bottom;
    const exact = EXACT.get(ctx.field);
    let leaves = false;
    const on = (x: number, y: number): Vec3 => {
        const d = tipAt(ctx, x, y);
        leaves ||= !ctx.machineOutside && d <= ctx.floor + 1e-6;
        return [x, y, Math.max(d, level, bottom)];
    };
    const samples = xy.map(([x, y]) => on(x, y));
    samples[0] = a;
    samples[samples.length - 1] = b;
    const pts: Vec3[] = [a];
    for (let i = 1; i < samples.length; i++) {
        const [p, q] = [samples[i - 1], samples[i]];
        if (exact) {
            follow((t) => on(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t), p, q, ctx.tolerance / 4, ROUND.get(ctx.field)!, pts);
        }
        pts.push(q);
    }
    if (leaves) {
        const top = pts.reduce((z, p) => Math.max(z, p[2]), Math.max(a[2], b[2]));
        return { pts: [a, [a[0], a[1], top], [b[0], b[1], top], b], down: true };
    }
    return { pts: thinPoints(pts, ctx.tolerance * (exact ? THIN : 1)), down: false };
}

/**
 * The runs cut to the machining boundary, the slope range and the rest areas, if the context has them: pieces outside
 * are left out, cut exactly where the boundary or a slope limit is passed, and where the rest areas end. `slope` false
 * applies the boundary only.
 */
export function limitRuns(ctx: RunContext, runs: Run[], slope = true): Run[] {
    if (!ctx.allowed && !(slope && (ctx.slope || ctx.rest))) {
        return runs;
    }
    const tip = (x: number, y: number) => tipAt(ctx, x, y);
    return runs.flatMap((run) => {
        const height = (x: number, y: number) => Math.max(tip(x, y), run.level, ctx.heights.bottom);
        let pieces = [run.pts];
        if (ctx.allowed) {
            pieces = pieces.flatMap((pts) => clipToRegions(pts, ctx.allowed!, height));
        }
        if (slope && ctx.slope) {
            pieces = pieces.flatMap((pts) => slopePieces(pts, ctx.slope!, tip, height, 2 * ctx.step, Math.min(ctx.tolerance, 0.01)));
        }
        if (slope && ctx.rest) {
            pieces = pieces.flatMap((pts) => restPieces(pts, ctx.rest!, height, ctx.step, Math.min(ctx.tolerance, 0.01)));
        }
        return pieces.map((pts) => ({ pts, level: run.level }));
    });
}

/** The error for a strategy whose passes all miss the rest areas. */
export const NO_REST_PASS = 'No pass is left over rest material: none of the passes crosses where the rest material tool could not reach';

/**
 * The runs with a strategy's pass options applied (short pieces left out, ends carried on, up or down milling), and
 * the context with its lead arcs. Settings saved before these options existed count as new ones.
 */
export function shapeRuns(ctx: RunContext, runs: Run[], settings: Partial<PassShaping>): { ctx: RunContext; runs: Run[] } {
    const p = { ...newPassShaping(), ...settings };
    checkPassShaping(p);
    const limited = ctx.allowed || ctx.slope || ctx.rest;
    const kept = limitRuns(ctx, runs);
    if (ctx.rest && runs.length && !kept.length) {
        throw new Error(NO_REST_PASS);
    }
    return {
        ctx: { ...ctx, leads: { in: p.leadInRadius, out: p.leadOutRadius }, ...(limited ? { limited: true } : {}) },
        runs: kept.flatMap((run) => shapePasses([run.pts], p, ctx.step, (x, y) => Math.max(tipAt(ctx, x, y), run.level, ctx.heights.bottom), ctx.tolerance)
            .map((pts) => ({ pts, level: run.level }))),
    };
}

/**
 * Cuts the runs in order. Between runs of the same level the tool stays down, following the surface, when the way is
 * no longer than the stay-down distance (and keep-down is on); otherwise it retracts and plunges at the next run.
 */
export function writeRuns(w: PathWriter, ctx: RunContext, runs: Run[]): void {
    // Ends carried on by the pass options are cut back at the boundary too.
    const given = runs.length;
    runs = limitRuns(ctx, runs, !ctx.limited);
    if (ctx.rest && !ctx.limited && given && !runs.length) {
        throw new Error(NO_REST_PASS);
    }
    const { heights: h, feeds: f, linking: link } = ctx;
    const tip = (x: number, y: number) => tipAt(ctx, x, y);
    const off = (run: Run) => {
        if (ctx.leads && ctx.leads.out > 0) {
            leadOutArc(run.pts, ctx.leads.out, ctx.tolerance, h.retract, tip).forEach((p) => w.feed('lead', p, f.leadOut));
        }
    };
    let prev: Run | null = null;
    for (const run of runs) {
        const start = run.pts[0];
        const at = w.at();
        let linked = false;
        // Staying down only where the way lies within the boundary.
        if (prev && at && prev.level === run.level && link.keepDown && Math.hypot(start[0] - at[0], start[1] - at[1]) <= link.stayDown + 1e-9
            && (!ctx.allowed || segmentInside([at[0], at[1]], [start[0], start[1]], ctx.allowed))) {
            const way = linkWay(ctx, at, start, run.level);
            way.pts.slice(1).forEach((p, i, all) => w.feed(way.down && i === all.length - 1 ? 'plunge' : 'cut', p, way.down && i === all.length - 1 ? f.plunge : f.cutting));
            linked = true;
        }
        if (!linked) {
            if (prev) {
                off(prev);
            }
            const arc = ctx.leads && ctx.leads.in > 0 ? leadArc(run.pts, ctx.leads.in, ctx.tolerance, h.retract, tip) : [];
            linkTo(w, ctx, arc[0] ?? start);
            [...arc.slice(1), ...(arc.length ? [start] : [])].forEach((p) => w.feed('lead', p, f.leadIn));
        }
        run.pts.slice(1).forEach((p) => w.feed('cut', p, f.cutting));
        prev = run;
    }
    if (prev) {
        off(prev);
    }
    leave(w, h, f);
}

/** Whether the straight move a to b stays at or above the field (and the bottom height) all the way. */
export function clearAbove(field: Float32Array, g: Grid, a: Vec3, b: Vec3, bottom: number): boolean {
    // Steeper down than 45 degrees is a plunge into what stands there: not at the cutting feed.
    if (a[2] - b[2] > Math.hypot(b[0] - a[0], b[1] - a[1]) + 1e-9) {
        return false;
    }
    const exact = EXACT.get(field);
    // Against triangles there is no cell margin, so the line is looked at four times as closely.
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / runStep(g) * (exact ? 4 : 1)));
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        const z = a[2] + (b[2] - a[2]) * t;
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        if (z < bottom - 1e-9 || z < (exact ? exact(x, y) : safeDropAt(field, g, x, y, steepJump(g))) - 1e-6) {
            return false;
        }
    }
    return true;
}

// ---- Clearing areas at a level (3D pocket, horizontal) ----

/** A helix circle inside the area: as wide as asked, or narrower down to the minimum (as the 2D pocket finds it). */
export function fitHelix(area: Region2, wanted: number, least: number, tolerance: number): { centre: P2; radius: number } | null {
    const edges = regionLoops(area);
    const radii: number[] = [];
    for (let rh = wanted; rh > least; rh *= 0.75) {
        radii.push(rh);
    }
    radii.push(Math.min(wanted, least));
    for (const rh of radii) {
        for (const r of offsetRegions([area], -rh, tolerance)) {
            const step = Math.max(1, Math.floor(r.outer.length / 16));
            const tries = [loopMiddle(r.outer), ...r.outer.filter((_p, i) => i % step === 0)];
            for (const c of tries) {
                if (!insideRegion(c, area)) {
                    continue;
                }
                const fits = Math.min(rh, toLoops(c, edges).d);
                if (fits >= Math.min(wanted, least) - 1e-12) {
                    return { centre: c, radius: fits };
                }
            }
        }
    }
    return null;
}

/** A point the tool has cut at, inside the area, from which a straight move reaches `to` (as the 2D pocket finds it). */
export function reentry(to: P2, within: Region2[], cut: P2[][]): P2 | null {
    const boundary = within.flatMap(regionLoops);
    const sorted = cut.flat()
        .map((q) => ({ q, d: Math.hypot(q[0] - to[0], q[1] - to[1]) }))
        .sort((a, b) => a.d - b.d);
    let tried = 0;
    for (const { q } of sorted) {
        if (!within.some((r) => insideRegion(q, r)) && toLoops(q, boundary).d >= 1e-7) {
            continue;
        }
        if (segmentInside(q, to, within)) {
            return q;
        }
        if (++tried >= 40) {
            break;
        }
    }
    return null;
}

/** Goes to a helix and down it from `start` to z around a centre, ending at `endAngle`, then one flat turn at z. */
export function writeHelix(w: PathWriter, h: Record<HeightName, number>, f: Feeds, centre: P2, radius: number, endAngle: number, ccw: boolean,
    start: number, z: number, rampAngle: number, tolerance: number): void {
    const s = ccw ? 1 : -1;
    const drop = start - z;
    const turn = drop / (radius * Math.tan(rampAngle * Math.PI / 180));
    if (turn / (2 * Math.PI) > 2000) {
        throw new Error('The ramp angle gives more than 2000 turns of the helix');
    }
    const a0 = endAngle - s * turn;
    const on = (a: number, zz: number): Vec3 => [centre[0] + radius * Math.cos(a), centre[1] + radius * Math.sin(a), zz];
    enterAt(w, h, f, on(a0, start));
    const n = Math.max(1, arcPieces(radius, turn, tolerance));
    for (let j = 1; j <= n; j++) {
        w.feed('plunge', on(a0 + s * turn * j / n, start - drop * j / n), f.plunge);
    }
    const m = arcPieces(radius, 2 * Math.PI, tolerance);
    for (let j = 1; j <= m; j++) {
        w.feed('cut', on(endAngle + s * 2 * Math.PI * j / m, z), f.cutting);
    }
}
