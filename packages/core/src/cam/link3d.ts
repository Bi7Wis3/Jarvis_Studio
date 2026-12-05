// Shared pieces of the 3D strategies: checks, new operations' starting values, runs dropped onto the drop-cutter
// field, and the moves that link them.

import type { P2 } from './geometry';
import { newFaceOperation, unitScale, type Feeds, type HeightName, type Heights, type Linking, type OperationBase, type Vec3 } from './job';
import { arcPieces, type PathWriter } from './moves';
import { insideRegion, loopMiddle, offsetRegions, regionLoops, segmentInside, toLoops, type Region2 } from './offset';
import { cellSize, toolProfile, type Grid, type ToolProfile } from './simulate';
import { densify, dropField, hasModel, padSurface, pointDrop, safeDropAt, steepJump, thinPoints, toolEnd, type StepRefine, type Surface3d } from './surface3d';
import { isTurning, num, type CamTool } from './tools';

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
export function fieldFor(surface: Surface3d, profile: ToolProfile, radial: number, axial: number): { field: Float32Array; grid: Grid; floor: number; surface: Surface3d; steps: StepRefine } {
    if (!hasModel(surface)) {
        throw new Error('There is no model to machine');
    }
    const padded = padSurface(surface, profile.radius + radial + 3 * cellSize(surface.grid));
    const end = toolEnd(profile, radial);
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
}

export interface Run {
    pts: Vec3[];
    level: number;
}

/** Sampling along runs: half a cell. */
export const runStep = (g: Grid): number => Math.min(g.cellX, g.cellY) / 2;

/** The tip height for cutting at a point (see safeDropAt). */
export const tipAt = (ctx: Pick<RunContext, 'field' | 'grid'>, x: number, y: number): number =>
    safeDropAt(ctx.field, ctx.grid, x, y, steepJump(ctx.grid));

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
            pts.push([xy[k][0], xy[k][1], z[k]]);
        }
        if (pts.length >= 2) {
            runs.push({ pts: thinPoints(pts, ctx.tolerance), level });
        }
        i = j + 1;
    }
    return runs;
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
    const pts: Vec3[] = [];
    let leaves = false;
    let top = Math.max(a[2], b[2]);
    for (const [x, y] of xy) {
        const d = tipAt(ctx, x, y);
        leaves ||= !ctx.machineOutside && d <= ctx.floor + 1e-6;
        const z = Math.max(d, level, bottom);
        top = Math.max(top, z);
        pts.push([x, y, z]);
    }
    if (leaves) {
        return { pts: [a, [a[0], a[1], top], [b[0], b[1], top], b], down: true };
    }
    pts[0] = a;
    pts[pts.length - 1] = b;
    return { pts: thinPoints(pts, ctx.tolerance), down: false };
}

/**
 * Cuts the runs in order. Between runs of the same level the tool stays down, following the surface, when the way is
 * no longer than the stay-down distance (and keep-down is on); otherwise it retracts and plunges at the next run.
 */
export function writeRuns(w: PathWriter, ctx: RunContext, runs: Run[]): void {
    const { heights: h, feeds: f, linking: link } = ctx;
    let prev: Run | null = null;
    for (const run of runs) {
        const start = run.pts[0];
        const at = w.at();
        let linked = false;
        if (prev && at && prev.level === run.level && link.keepDown && Math.hypot(start[0] - at[0], start[1] - at[1]) <= link.stayDown + 1e-9) {
            const way = linkWay(ctx, at, start, run.level);
            way.pts.slice(1).forEach((p, i, all) => w.feed(way.down && i === all.length - 1 ? 'plunge' : 'cut', p, way.down && i === all.length - 1 ? f.plunge : f.cutting));
            linked = true;
        }
        if (!linked) {
            enterAt(w, h, f, start);
        }
        run.pts.slice(1).forEach((p) => w.feed('cut', p, f.cutting));
        prev = run;
    }
    leave(w, h, f);
}

/** Whether the straight move a to b stays at or above the field (and the bottom height) all the way. */
export function clearAbove(field: Float32Array, g: Grid, a: Vec3, b: Vec3, bottom: number): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / runStep(g)));
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        const z = a[2] + (b[2] - a[2]) * t;
        if (z < bottom - 1e-9 || z < safeDropAt(field, g, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, steepJump(g)) - 1e-6) {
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
