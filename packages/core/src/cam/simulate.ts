// Machining simulation, first version: 3-axis milling from +Z on a height-field stock.
// The stock is a grid over the stock box's XY holding the top height of each cell (at the cell's centre). Each move
// lowers every cell under the tool's swept surface. The minimum over the move is worked out exactly per cell (not by
// stepping along the move), so there are no scallops between sample positions, also on ramps and helix pieces.

import { tipLength } from './drill';
import { unitScale, type Frame, type JobGeometry, type Vec3 } from './job';
import type { MoveKind, Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

// ---- The grid ----

export interface Grid {
    /** Lower corner of the grid: the stock box's minimum X and Y. */
    x0: number;
    y0: number;
    /** Cell size along X and Y (nearly equal; the cells fit the stock exactly). */
    cellX: number;
    cellY: number;
    nx: number;
    ny: number;
}

/** About 400 x 400 cells. */
export const MAX_CELLS = 160000;
export const DEFAULT_RESOLUTION = 0.1;

/** The grid over a stock box: cells of the requested size, coarser when that would give more than `maxCells`. */
export function stockGrid(stock: JobGeometry['stock'], resolution = DEFAULT_RESOLUTION, maxCells = MAX_CELLS): Grid {
    const w = Math.max(stock.max[0] - stock.min[0], 1e-6);
    const h = Math.max(stock.max[1] - stock.min[1], 1e-6);
    const cell = Math.max(resolution > 0 ? resolution : DEFAULT_RESOLUTION, Math.sqrt(w * h / Math.max(1, maxCells)));
    // At least 2 x 2, so the stock always has a surface to draw.
    let nx = Math.max(2, Math.round(w / cell));
    let ny = Math.max(2, Math.round(h / cell));
    while (nx * ny > maxCells && (nx > 2 || ny > 2)) {
        nx = Math.max(2, nx - 1);
        ny = Math.max(2, Math.round(nx * h / w));
    }
    return { x0: stock.min[0], y0: stock.min[1], cellX: w / nx, cellY: h / ny, nx, ny };
}

/** The larger of the two cell sizes: what to quote as the grid's accuracy. */
export const cellSize = (g: Grid): number => Math.max(g.cellX, g.cellY);

/** The cell holding a point, or -1 outside the grid. */
export function cellAt(g: Grid, x: number, y: number): number {
    const i = Math.floor((x - g.x0) / g.cellX);
    const j = Math.floor((y - g.y0) / g.cellY);
    return i < 0 || j < 0 || i >= g.nx || j >= g.ny ? -1 : j * g.nx + i;
}

// ---- The tool ----

export type ProfileKind = 'flat' | 'bull' | 'cone' | 'hollow';

/** The tool's cutting end as a height above the tip at each radius, in mm. */
export interface ToolProfile {
    kind: ProfileKind;
    radius: number;
    /** Radius of the flat middle of the tip (all of it for a flat end, 0 for a ball or a pointed drill). */
    flat: number;
    /** Corner arc radius ('bull', a ball being a bull nose with the corner the whole radius; 'hollow'). */
    corner: number;
    /** Rise per mm of radius ('cone'). */
    slope: number;
    /** Height of the end at the full radius: where the cylinder starts. */
    tipLength: number;
    /** Whether height(r) is convex, so the exact minimum along a sloped move can be found by golden section. */
    convex: boolean;
    /** Flute length in mm, 0 when not given. */
    fluteLength: number;
}

/**
 * The tool's end from its own numbers (in mm, whatever the tool's unit). Flat, face and tap tools are taken as
 * cylinders, a probe as a ball. Throws for turning tools and tools with no diameter.
 */
export function toolProfile(tool: CamTool): ToolProfile {
    if (isTurning(tool.type)) {
        throw new Error('Turning tools are not simulated yet');
    }
    const k = unitScale(tool);
    const R = num(tool.body, 'diameter') * k / 2;
    if (!(R > 0)) {
        throw new Error(`The tool ${tool.description || tool.type} has no diameter`);
    }
    const fluteLength = Math.max(0, num(tool.body, 'flute-length') * k);
    const corner = Math.min(Math.max(0, num(tool.body, 'corner-radius') * k), R);
    const base = { radius: R, slope: 0, convex: true, fluteLength };
    const bull = (c: number): ToolProfile => c > 0
        ? { ...base, kind: 'bull', flat: R - c, corner: c, tipLength: c }
        : { ...base, kind: 'flat', flat: R, corner: 0, tipLength: 0 };
    switch (tool.type) {
        case 'ball end mill':
        case 'probe':
            return bull(R);
        case 'drill':
        case 'spot drill':
        case 'center drill':
        case 'counter sink':
        case 'chamfer mill': {
            const tip = tipLength(tool);
            const tipR = Math.min(Math.max(0, num(tool.body, 'tip-diameter') * k / 2), R);
            return tip > 0 && R - tipR > 0
                ? { ...base, kind: 'cone', flat: tipR, corner: 0, slope: tip / (R - tipR), tipLength: tip }
                : bull(0);
        }
        case 'radius mill':
            // A hollow quarter circle from the tip diameter out: concave.
            return corner > 0
                ? { ...base, kind: 'hollow', flat: R - corner, corner, tipLength: corner, convex: false }
                : bull(0);
        default:
            return bull(corner);
    }
}

/** Height of the tool's end above its tip at radius r (r <= radius). */
export function profileHeight(p: ToolProfile, r: number): number {
    if (r <= p.flat) {
        return 0;
    }
    const d = r - p.flat;
    switch (p.kind) {
        case 'flat':
            return 0;
        case 'bull':
            return p.corner - Math.sqrt(Math.max(0, p.corner * p.corner - d * d));
        case 'cone':
            return d * p.slope;
        case 'hollow': {
            const e = d - p.corner;
            return Math.sqrt(Math.max(0, p.corner * p.corner - e * e));
        }
    }
}

/**
 * The tool drawn as two half profiles [radius, height] from the tip (height 0) up, in mm, for a revolved solid: the
 * cutting part up to the flute length and the shaft above it to the overall length. Holders are left out.
 */
export function toolSolid(tool: CamTool): { cutter: [number, number][]; shaft: [number, number][]; height: number } {
    const p = toolProfile(tool);
    const k = unitScale(tool);
    const R = p.radius;
    const end: [number, number][] = [[0, 0]];
    const steps = p.kind === 'flat' ? 1 : p.kind === 'cone' ? 2 : 16;
    if (p.flat > 0 && p.kind !== 'flat') {
        end.push([p.flat, 0]);
    }
    for (let i = 1; i <= steps; i++) {
        const r = p.kind === 'flat' ? R : p.flat + (R - p.flat) * i / steps;
        end.push([r, profileHeight(p, r)]);
    }
    const flute = Math.max(p.fluteLength, p.tipLength, p.fluteLength > 0 ? 0 : 3 * R);
    const shaftR = Math.max(num(tool.body, 'shaft-diameter') * k / 2, 0) || R;
    const overall = Math.max(num(tool.body, 'overall-length') * k, flute + (num(tool.body, 'overall-length') > 0 ? 0 : 4 * R));
    return {
        cutter: [...end, [R, flute], [0, flute]],
        shaft: [[0, flute], [shaftR, flute], [shaftR, overall], [0, overall]],
        height: overall,
    };
}

// ---- The timeline ----

export interface SimOperationInput {
    id: string;
    name: string;
    tool: CamTool;
    /** Operations with no toolpath are listed with no moves. */
    path: Toolpath | null;
    /** Spindle speed for the readout, rpm. */
    rpm?: number;
}

export interface SimulationInput {
    geometry: JobGeometry;
    operations: SimOperationInput[];
    /** Wanted cell size in mm; coarser when the stock would need more than `maxCells` cells. */
    resolution?: number;
    maxCells?: number;
    /** mm/min for rapids that carry no feed. */
    rapidRate?: number;
    /** How far a rapid may reach into the stock before it counts (mm). */
    rapidTolerance?: number;
    /** Memory for stored copies of the stock used when going backward. */
    checkpointBytes?: number;
    /** The stock to start from, as an earlier simulation of the same stock left `heights` (the fresh stock otherwise). */
    start?: Float32Array;
    /** False: the shaft and holder are not checked (the caller checks them its own way). */
    upperCheck?: boolean;
}

export interface TimelineMove {
    /** Index into the operations. */
    operation: number;
    /** Index of the move in its operation's toolpath. */
    moveIndex: number;
    kind: MoveKind;
    from: Vec3;
    to: Vec3;
    /** mm/min; absent on true rapids. */
    feed?: number;
    /** A true rapid: kind 'rapid' with no feed. */
    rapid: boolean;
    /**
     * The first move of each operation: the tool arrives straight down from above after the tool change. It takes no
     * time and counts no distance.
     */
    entry: boolean;
    length: number;
    /** Seconds. */
    duration: number;
    /** Seconds from the start of the whole program. */
    start: number;
}

export interface Distances {
    cuttingDistance: number;
    /** Seconds, at the programmed feeds. */
    cuttingTime: number;
    rapidDistance: number;
    /** Seconds; rapids with no feed run at the rapid rate. */
    rapidTime: number;
    dwellTime: number;
    /** Seconds in all. */
    time: number;
}

export interface OperationSummary extends Distances {
    id: string;
    name: string;
    tool: CamTool;
    rpm: number | null;
    /** First timeline move of the operation and one past its last. */
    firstMove: number;
    endMove: number;
    /** Seconds from the start of the program. */
    startTime: number;
    error: string | null;
}

export type CollisionKind = 'rapid into stock' | 'deeper than the flutes' | 'shaft into stock' | 'holder into stock';

/** A silhouette above the flutes as points (radius, height above the tip), from the bottom up. */
export type Silhouette = [number, number][];

/** What of a tool stands above its cutting part and is wider than it: the shaft and the holder. */
export interface ToolUpper {
    /** The cutter's own radius: inside it the flute check already speaks. */
    radius: number;
    reach: number;
    shaft: Silhouette | null;
    holder: Silhouette | null;
}

/** The shaft (where it is thicker than the cutter) and the holder of a milling tool, or null when it has neither. */
export function toolUpper(tool: CamTool): ToolUpper | null {
    const k = unitScale(tool);
    const R = num(tool.body, 'diameter') * k / 2;
    const flute = Math.max(0, num(tool.body, 'flute-length') * k);
    const shoulder = Math.max(num(tool.body, 'shoulder-length') * k, flute);
    const top = Math.max(num(tool.body, 'body-length') * k || shoulder, flute);
    const shaftR = (num(tool.body, 'shaft-diameter') * k || 2 * R) / 2;
    const shaft: Silhouette | null = shaftR > R + 1e-6 && top > shoulder + 1e-9 ? [[R, Math.min(shoulder, top)], [shaftR, Math.min(shoulder, top)], [shaftR, top]] : null;
    let holder: Silhouette | null = null;
    if (tool.holder?.sections.length) {
        let z = top;
        holder = [[0, top]];
        for (const s of tool.holder.sections) {
            z += Math.max(0, s.length) * k;
            holder.push([Math.max(0, s.diameter) * k / 2, z]);
        }
    }
    const reach = Math.max(shaft ? shaftR : 0, ...(holder ?? []).map((p) => p[0]));
    return (shaft || holder) && reach > R + 1e-6 ? { radius: R, reach, shaft, holder } : null;
}

/** The lowest height of a silhouette at a distance d from the axis; Infinity where it does not reach that far. */
export function bottomAt(s: Silhouette, d: number): number {
    let best = Infinity;
    for (let i = 1; i < s.length; i++) {
        const [r0, z0] = s[i - 1];
        const [r1, z1] = s[i];
        if (Math.max(r0, r1) < d) {
            continue;
        }
        if (Math.min(r0, r1) >= d) {
            best = Math.min(best, z0, z1);
        } else {
            const t = (d - r0) / (r1 - r0);
            best = Math.min(best, z0 + (z1 - z0) * t, r0 > r1 ? z0 : z1);
        }
    }
    return best;
}

/** The X range of a row within the rectangle between a move's two end discs: [low, high]. */
const ROW_RANGE = new Float64Array(2);

/** Clips the range to the half-plane c * x <= d. */
function halfPlane(c: number, d: number, range: Float64Array): void {
    if (c > 1e-12) {
        range[1] = Math.min(range[1], d / c);
    } else if (c < -1e-12) {
        range[0] = Math.max(range[0], d / c);
    } else if (d < 0) {
        range[0] = Infinity;
    }
}

/** Cells per side of the blocks the shaft and holder check looks at first. */
const BLOCK = 8;

export interface Collision {
    kind: CollisionKind;
    /** Timeline move index. */
    move: number;
    operation: number;
    /** Where, in machining coordinates: the cell's centre and the tool's tip height there. */
    at: Vec3;
    /** How far the rapid reached into the stock, or the stock height the tool took in one cell (mm). */
    depth: number;
}

export interface Position {
    index: number;
    fraction: number;
}

const zeroDistances = (): Distances => ({ cuttingDistance: 0, cuttingTime: 0, rapidDistance: 0, rapidTime: 0, dwellTime: 0, time: 0 });

const MAX_COLLISIONS = 2000;
const GOLDEN = (Math.sqrt(5) - 1) / 2;

/**
 * A simulation for a player: stepping forward is incremental, going backward restores the nearest stored copy of the
 * stock (one at each operation's start and every N moves, within a memory budget) and replays from there.
 */
/**
 * The fresh stock's top height per cell: the box's top, or for round stock the cylinder seen from +Z (cells beside
 * it or past its ends at the stock's bottom).
 */
export function stockHeights(g: Pick<JobGeometry, 'stock' | 'round' | 'stockTop'>, grid: Grid): Float32Array {
    const top = g.stock.max[2];
    const bottom = Math.min(g.stock.min[2], top);
    const out = new Float32Array(grid.nx * grid.ny).fill(top);
    const t = g.stockTop;
    if (t) {
        // Stock from a solid or a sketch: its own top, nearest cell.
        for (let j = 0; j < grid.ny; j++) {
            const b = Math.min(t.ny - 1, Math.max(0, Math.floor((grid.y0 + (j + 0.5) * grid.cellY - t.y0) / t.cellY)));
            for (let i = 0; i < grid.nx; i++) {
                const a = Math.min(t.nx - 1, Math.max(0, Math.floor((grid.x0 + (i + 0.5) * grid.cellX - t.x0) / t.cellX)));
                out[j * grid.nx + i] = Math.max(bottom, Math.min(top, t.z[b * t.nx + a]));
            }
        }
        return out;
    }
    const round = g.round;
    if (!round) {
        return out;
    }
    const [cx, cy, cz] = round.centre;
    const r = round.radius;
    for (let j = 0; j < grid.ny; j++) {
        const y = grid.y0 + (j + 0.5) * grid.cellY;
        for (let i = 0; i < grid.nx; i++) {
            const x = grid.x0 + (i + 0.5) * grid.cellX;
            let h = bottom;
            if (round.axis === 'z') {
                h = Math.hypot(x - cx, y - cy) <= r ? top : bottom;
            } else {
                const along = round.axis === 'x' ? x : y;
                const lo = round.axis === 'x' ? g.stock.min[0] : g.stock.min[1];
                const hi = round.axis === 'x' ? g.stock.max[0] : g.stock.max[1];
                const d = Math.abs(round.axis === 'x' ? y - cy : x - cx);
                if (along >= lo && along <= hi && d <= r) {
                    h = Math.max(bottom, Math.min(top, cz + Math.sqrt(r * r - d * d)));
                }
            }
            out[j * grid.nx + i] = h;
        }
    }
    return out;
}

export class Simulation {
    readonly grid: Grid;
    /** Top height of each cell, row by row (index j * nx + i). Never above `top`, never below `bottom`. */
    readonly heights: Float32Array;
    /** Which operation last cut each cell: 0 uncut, otherwise the operation's index + 1. */
    readonly owner: Uint16Array;
    readonly top: number;
    readonly bottom: number;
    /** The fresh stock's heights (round stock is lower outside the cylinder). */
    private readonly initial: Float32Array;
    readonly moves: TimelineMove[];
    readonly operations: OperationSummary[];
    readonly totals: Distances;
    readonly rapidRate: number;
    readonly rapidTolerance: number;
    readonly profiles: (ToolProfile | null)[];
    /** Checkpoint spacing in moves (besides each operation's start). */
    readonly checkpointEvery: number;

    private pos: Position = { index: 0, fraction: 0 };
    private readonly checkpointAt = new Set<number>();
    private readonly checkpoints = new Map<number, { heights: Float32Array; owner: Uint16Array }>();
    private readonly found = new Map<string, Collision>();
    /** The deepest collision of each kind found so far, also past the cap on the list. */
    readonly deepest = new Map<CollisionKind, Collision>();
    private collisionList: Collision[] | null = [];
    private dirtyBox: [number, number, number, number] | null = null;
    private tipScratch = 0;
    /** Per operation, the shaft and holder to check, or null. */
    private readonly uppers: (ToolUpper | null)[] = [];
    /** The highest stock in each block of cells as last looked at: never lower than it is now (Infinity: not looked at). */
    private blockMax = new Float32Array(0);
    private upperAt: { op: number; at: Vec3 } | null = null;
    /** The highest the stock has been: no part of the shaft or holder above it can meet it. */
    private readonly peak: number;

    constructor(input: SimulationInput) {
        const g = input.geometry;
        this.rapidRate = input.rapidRate && input.rapidRate > 0 ? input.rapidRate : 1500;
        this.rapidTolerance = input.rapidTolerance ?? 0.01;
        this.grid = stockGrid(g.stock, input.resolution, input.maxCells);
        this.top = g.stock.max[2];
        this.bottom = Math.min(g.stock.min[2], g.stock.max[2]);
        const cells = this.grid.nx * this.grid.ny;
        this.initial = input.start?.length === cells ? input.start.slice() : stockHeights(g, this.grid);
        this.heights = this.initial.slice();
        this.peak = this.initial.reduce((a, b) => Math.max(a, b), -Infinity);
        this.owner = new Uint16Array(cells);
        this.moves = [];
        this.operations = [];
        this.profiles = [];
        this.totals = zeroDistances();
        let clock = 0;
        input.operations.forEach((op, o) => {
            let profile: ToolProfile | null = null;
            let error: string | null = null;
            try {
                profile = toolProfile(op.tool);
            } catch (e) {
                error = e instanceof Error ? e.message : String(e);
            }
            this.profiles.push(profile);
            this.uppers.push(profile && input.upperCheck !== false ? toolUpper(op.tool) : null);
            const summary: OperationSummary = {
                id: op.id, name: op.name, tool: op.tool, rpm: op.rpm ?? null, firstMove: this.moves.length, endMove: this.moves.length,
                startTime: clock, error: error ?? (op.path ? null : 'No toolpath'), ...zeroDistances(),
            };
            const path = profile ? op.path?.moves ?? [] : [];
            path.forEach((m, i) => {
                const entry = i === 0;
                const from: Vec3 = entry ? [m.to[0], m.to[1], Math.max(m.to[2], this.top)] : path[i - 1].to;
                const length = entry ? 0 : Math.hypot(m.to[0] - from[0], m.to[1] - from[1], m.to[2] - from[2]);
                const rapid = m.kind === 'rapid' && !(m.feed && m.feed > 0);
                const rate = m.feed && m.feed > 0 ? m.feed : this.rapidRate;
                let duration = entry ? 0 : m.kind === 'dwell' ? Math.max(0, m.seconds ?? 0) : length / rate * 60;
                if (!Number.isFinite(duration)) {
                    duration = 0;
                }
                if (!entry) {
                    if (m.kind === 'dwell') {
                        summary.dwellTime += duration;
                    } else if (m.kind === 'rapid') {
                        summary.rapidDistance += length;
                        summary.rapidTime += duration;
                    } else {
                        summary.cuttingDistance += length;
                        summary.cuttingTime += duration;
                    }
                }
                this.moves.push({
                    operation: o, moveIndex: i, kind: m.kind, from, to: [m.to[0], m.to[1], m.to[2]], ...(m.feed !== undefined ? { feed: m.feed } : {}),
                    rapid, entry, length, duration, start: clock,
                });
                clock += duration;
            });
            summary.endMove = this.moves.length;
            summary.time = summary.cuttingTime + summary.rapidTime + summary.dwellTime;
            for (const key of Object.keys(this.totals) as (keyof Distances)[]) {
                this.totals[key] += summary[key];
            }
            this.operations.push(summary);
        });

        // Checkpoints: each operation's start and every N moves, as many as the memory allows.
        const budget = input.checkpointBytes ?? 64 * 1024 * 1024;
        const each = cells * 6;
        const extra = Math.max(4, Math.min(400, Math.floor(budget / each) - this.operations.length));
        this.checkpointEvery = Math.max(50, Math.ceil(this.moves.length / extra));
        for (const op of this.operations) {
            this.checkpointAt.add(op.firstMove);
        }
        for (let k = this.checkpointEvery; k < this.moves.length; k += this.checkpointEvery) {
            this.checkpointAt.add(k);
        }
        this.checkpointAt.delete(0);
    }

    /** Where the player is: moves before `index` are done, move `index` is done up to `fraction`. */
    get position(): Position {
        return { ...this.pos };
    }

    /** Seconds of machining in all. */
    get totalTime(): number {
        return this.totals.time;
    }

    /** The cell size to quote as the accuracy. */
    get cellSize(): number {
        return cellSize(this.grid);
    }

    /** Collisions found so far (on the way to the furthest position reached), in timeline order. */
    get collisions(): Collision[] {
        if (!this.collisionList) {
            this.collisionList = [...this.found.values()].sort((a, b) => a.move - b.move || a.kind.localeCompare(b.kind));
        }
        return this.collisionList;
    }

    /** True when more collisions were found than are kept. */
    get collisionsCapped(): boolean {
        return this.found.size >= MAX_COLLISIONS;
    }

    /** The changed cells since the last call, as [i0, j0, i1, j1] inclusive, or null. */
    takeDirty(): [number, number, number, number] | null {
        const d = this.dirtyBox;
        this.dirtyBox = null;
        return d;
    }

    /** Seconds from the start at a timeline position. */
    timeAt(index: number, fraction = 0): number {
        if (index >= this.moves.length) {
            return this.totals.time;
        }
        if (index < 0) {
            return 0;
        }
        const m = this.moves[index];
        return m.start + m.duration * Math.min(1, Math.max(0, fraction));
    }

    /** The timeline position at a time: the inverse of timeAt. */
    positionAt(seconds: number): Position {
        const n = this.moves.length;
        if (!(seconds > 0) || !n) {
            return { index: 0, fraction: 0 };
        }
        if (seconds >= this.totals.time) {
            return { index: n, fraction: 0 };
        }
        // The last move starting at or before the time.
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (this.moves[mid].start <= seconds) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        const m = this.moves[lo];
        const fraction = m.duration > 0 ? Math.min(1, (seconds - m.start) / m.duration) : 1;
        return fraction >= 1 ? { index: lo + 1, fraction: 0 } : { index: lo, fraction };
    }

    /** The operation index at a timeline position (the last one at the end), or -1 when there are no moves. */
    operationAt(index: number): number {
        if (!this.moves.length) {
            return -1;
        }
        return this.moves[Math.min(index, this.moves.length - 1)].operation;
    }

    /** The tool tip in machining coordinates, or null when there are no moves. */
    toolPosition(): Vec3 | null {
        const n = this.moves.length;
        if (!n) {
            return null;
        }
        if (this.pos.index >= n) {
            return [...this.moves[n - 1].to];
        }
        const m = this.moves[this.pos.index];
        const f = this.pos.fraction;
        return [0, 1, 2].map((k) => m.from[k] + (m.to[k] - m.from[k]) * f) as Vec3;
    }

    /** The move in hand: the one the tool is on, or the last one at the end. */
    currentMove(): TimelineMove | null {
        const n = this.moves.length;
        return n ? this.moves[Math.min(this.pos.index, n - 1)] : null;
    }

    /** Back to the fresh stock at the start. */
    reset(): void {
        this.heights.set(this.initial);
        this.forgetBlocks();
        this.owner.fill(0);
        this.pos = { index: 0, fraction: 0 };
        this.markAll();
    }

    /** Moves to a timeline position: forward incrementally, backward from the nearest stored stock. */
    advanceTo(index: number, fraction = 0): void {
        const n = this.moves.length;
        let target: Position = { index: Math.max(0, Math.floor(index)), fraction: Math.min(1, Math.max(0, fraction || 0)) };
        if (target.fraction >= 1) {
            target = { index: target.index + 1, fraction: 0 };
        }
        if (target.index >= n) {
            target = { index: n, fraction: 0 };
        }
        const cur = this.pos;
        if (target.index < cur.index || (target.index === cur.index && target.fraction < cur.fraction)) {
            this.restoreBefore(target.index);
        }
        while (this.pos.index < target.index) {
            const i = this.pos.index;
            this.cutMove(i, this.pos.fraction, 1);
            this.pos = { index: i + 1, fraction: 0 };
            if (this.checkpointAt.has(i + 1) && !this.checkpoints.has(i + 1)) {
                this.checkpoints.set(i + 1, { heights: this.heights.slice(), owner: this.owner.slice() });
            }
        }
        if (target.index < n && target.fraction > this.pos.fraction) {
            this.cutMove(target.index, this.pos.fraction, target.fraction);
            this.pos = { index: target.index, fraction: target.fraction };
        }
    }

    /** Moves to a time in seconds. */
    seek(seconds: number): void {
        const p = this.positionAt(seconds);
        this.advanceTo(p.index, p.fraction);
    }

    private restoreBefore(index: number): void {
        let best = -1;
        for (const k of this.checkpoints.keys()) {
            if (k <= index && k > best) {
                best = k;
            }
        }
        if (best < 0) {
            this.reset();
            return;
        }
        const c = this.checkpoints.get(best)!;
        this.heights.set(c.heights);
        this.forgetBlocks();
        this.owner.set(c.owner);
        this.pos = { index: best, fraction: 0 };
        this.markAll();
    }

    private markAll(): void {
        this.dirtyBox = [0, 0, this.grid.nx - 1, this.grid.ny - 1];
    }

    private mark(i: number, j: number): void {
        const d = this.dirtyBox;
        if (!d) {
            this.dirtyBox = [i, j, i, j];
        } else {
            if (i < d[0]) d[0] = i;
            if (j < d[1]) d[1] = j;
            if (i > d[2]) d[2] = i;
            if (j > d[3]) d[3] = j;
        }
    }

    private report(kind: CollisionKind, move: number, operation: number, at: Vec3, depth: number): void {
        const most = this.deepest.get(kind);
        if (!most || depth > most.depth) {
            this.deepest.set(kind, { kind, move, operation, at, depth });
        }
        const key = `${kind}:${move}`;
        const had = this.found.get(key);
        if (had) {
            if (depth > had.depth) {
                had.depth = depth;
                had.at = at;
            }
            return;
        }
        if (this.found.size < MAX_COLLISIONS) {
            this.found.set(key, { kind, move, operation, at, depth });
            this.collisionList = null;
        }
    }

    /** Cuts the piece of a move between two fractions of its length. */
    private cutMove(index: number, f0: number, f1: number): void {
        const m = this.moves[index];
        const p = this.profiles[m.operation];
        if (!p || m.kind === 'dwell' || f1 <= f0) {
            return;
        }
        const a: Vec3 = [0, 1, 2].map((k) => m.from[k] + (m.to[k] - m.from[k]) * f0) as Vec3;
        const b: Vec3 = [0, 1, 2].map((k) => m.from[k] + (m.to[k] - m.from[k]) * f1) as Vec3;
        // The tip never gets below the stock top: nothing to cut.
        if (Math.min(a[2], b[2]) >= this.top) {
            return;
        }
        this.cutSegment(a, b, p, m.operation, index, m.rapid);
        this.checkUpper(b, m.operation, index);
    }

    /** The stock went back up (a reset or an earlier state): what was known of the blocks no longer holds. */
    private forgetBlocks(): void {
        this.blockMax.fill(Infinity);
        this.upperAt = null;
    }

    /**
     * Shaft and holder against the stock with the tip at `at`. Looked at every few cells of travel, not at every
     * move: blocks of cells first by their highest stock, then cell by cell only where a block could be hit.
     */
    private checkUpper(at: Vec3, op: number, move: number): void {
        const u = this.uppers[op];
        if (!u) {
            return;
        }
        const g = this.grid;
        const last = this.upperAt;
        const stride = BLOCK * Math.min(g.cellX, g.cellY) / 2;
        if (last && last.op === op && Math.hypot(at[0] - last.at[0], at[1] - last.at[1]) < stride && at[2] > last.at[2] - 0.05) {
            return;
        }
        this.upperAt = { op, at };
        // The lowest the shaft and holder reach above the tip: stock no higher than that is not looked at.
        const lowest = Math.min(...(u.shaft ?? []).map((p) => p[1]), ...(u.holder ?? []).map((p) => p[1]));
        const [x, y, z] = at;
        if (this.peak <= z + lowest + 1e-6) {
            return;
        }
        const bnx = Math.ceil(g.nx / BLOCK);
        const bny = Math.ceil(g.ny / BLOCK);
        if (this.blockMax.length !== bnx * bny) {
            this.blockMax = new Float32Array(bnx * bny).fill(Infinity);
        }
        const H = this.heights;
        const halfX = BLOCK * g.cellX / 2;
        const halfY = BLOCK * g.cellY / 2;
        const half = Math.hypot(halfX, halfY);
        const low = (d: number) => Math.min(u.shaft ? bottomAt(u.shaft, d) : Infinity, u.holder ? bottomAt(u.holder, d) : Infinity);
        const kinds = [['shaft into stock', u.shaft], ['holder into stock', u.holder]] as const;
        const worst: Record<'shaft into stock' | 'holder into stock', { depth: number; at: Vec3 | null }> = {
            'shaft into stock': { depth: 0, at: null }, 'holder into stock': { depth: 0, at: null },
        };
        const b0 = Math.max(0, Math.floor((x - u.reach - g.x0) / (BLOCK * g.cellX)));
        const b1 = Math.min(bnx - 1, Math.floor((x + u.reach - g.x0) / (BLOCK * g.cellX)));
        const c0 = Math.max(0, Math.floor((y - u.reach - g.y0) / (BLOCK * g.cellY)));
        const c1 = Math.min(bny - 1, Math.floor((y + u.reach - g.y0) / (BLOCK * g.cellY)));
        for (let bj = c0; bj <= c1; bj++) {
            for (let bi = b0; bi <= b1; bi++) {
                const near = Math.max(0, Math.hypot(g.x0 + bi * BLOCK * g.cellX + halfX - x, g.y0 + bj * BLOCK * g.cellY + halfY - y) - half);
                if (near > u.reach) {
                    continue;
                }
                const k = bj * bnx + bi;
                if (this.blockMax[k] <= z + lowest + 1e-6 || this.blockMax[k] <= z + low(near) + 1e-6) {
                    continue;
                }
                let top = -Infinity;
                for (let j = bj * BLOCK; j < Math.min(g.ny, (bj + 1) * BLOCK); j++) {
                    const py = g.y0 + (j + 0.5) * g.cellY;
                    for (let i = bi * BLOCK; i < Math.min(g.nx, (bi + 1) * BLOCK); i++) {
                        const h = H[j * g.nx + i];
                        top = Math.max(top, h);
                        const px = g.x0 + (i + 0.5) * g.cellX;
                        const d = Math.hypot(px - x, py - y);
                        // Under the cutter itself the flute check speaks.
                        if (d > u.reach || d <= u.radius || h <= z + lowest + 1e-3) {
                            continue;
                        }
                        for (const [kind, s] of kinds) {
                            const depth = s ? h - (z + bottomAt(s, d)) : 0;
                            if (depth > 1e-3 && depth > worst[kind].depth) {
                                worst[kind] = { depth, at: [px, py, z] };
                            }
                        }
                    }
                }
                this.blockMax[k] = top;
            }
        }
        for (const kind of ['shaft into stock', 'holder into stock'] as const) {
            if (worst[kind].at) {
                this.report(kind, move, op, worst[kind].at!, worst[kind].depth);
            }
        }
    }

    /** Lowers every cell under the tool swept from a to b to the tool's surface there. */
    private cutSegment(a: Vec3, b: Vec3, p: ToolProfile, op: number, move: number, rapid: boolean): void {
        const g = this.grid;
        const H = this.heights;
        const R = p.radius;
        const R2 = R * R;
        const [ax, ay, az] = a;
        const [bx, by, bz] = b;
        const dx = bx - ax;
        const dy = by - ay;
        const L = Math.hypot(dx, dy);
        const vertical = L < 1e-9;
        const ux = vertical ? 1 : dx / L;
        const uy = vertical ? 0 : dy / L;
        const level = Math.abs(bz - az) < 1e-9;
        const slope = vertical ? 0 : (bz - az) / L;
        const zmin = Math.min(az, bz);
        const flute = p.fluteLength;
        const owner = op + 1;
        let rapidDepth = 0;
        let rapidAt: Vec3 | null = null;
        let fluteDepth = 0;
        let fluteAt: Vec3 | null = null;

        const j0 = Math.max(0, Math.ceil((Math.min(ay, by) - R - g.y0) / g.cellY - 0.5));
        const j1 = Math.min(g.ny - 1, Math.floor((Math.max(ay, by) + R - g.y0) / g.cellY - 0.5));
        for (let j = j0; j <= j1; j++) {
            const py = g.y0 + (j + 0.5) * g.cellY;
            // The X span of the swept disc (a capsule) on this row.
            let lo = Infinity;
            let hi = -Infinity;
            const ta = R2 - (py - ay) * (py - ay);
            if (ta >= 0) {
                const s = Math.sqrt(ta);
                lo = ax - s;
                hi = ax + s;
            }
            const tb = R2 - (py - by) * (py - by);
            if (tb >= 0) {
                const s = Math.sqrt(tb);
                lo = Math.min(lo, bx - s);
                hi = Math.max(hi, bx + s);
            }
            if (!vertical) {
                // The rectangle between the two discs, clipped to the row by four half-planes c * x <= d.
                const range = ROW_RANGE;
                range[0] = -Infinity;
                range[1] = Infinity;
                const e = (py - ay) * ux;
                const f = (py - ay) * uy;
                halfPlane(-ux, -ux * ax + f, range);
                halfPlane(ux, L + ux * ax - f, range);
                halfPlane(-uy, R - e - uy * ax, range);
                halfPlane(uy, R + e + uy * ax, range);
                const [rlo, rhi] = range;
                if (rlo <= rhi) {
                    lo = Math.min(lo, rlo);
                    hi = Math.max(hi, rhi);
                }
            }
            if (!(lo <= hi)) {
                continue;
            }
            const i0 = Math.max(0, Math.ceil((lo - g.x0) / g.cellX - 0.5));
            const i1 = Math.min(g.nx - 1, Math.floor((hi - g.x0) / g.cellX - 0.5));
            const ry = py - ay;
            for (let i = i0; i <= i1; i++) {
                const k = j * g.nx + i;
                const old = H[k];
                if (old <= this.bottom || old <= zmin) {
                    continue;
                }
                const px = g.x0 + (i + 0.5) * g.cellX;
                const rx = px - ax;
                let value: number;
                let tip: number;
                if (vertical) {
                    const rho2 = rx * rx + ry * ry;
                    if (rho2 > R2) {
                        continue;
                    }
                    value = zmin + profileHeight(p, Math.sqrt(rho2));
                    tip = zmin;
                } else {
                    const u = rx * ux + ry * uy;
                    const w2 = Math.max(0, rx * rx + ry * ry - u * u);
                    if (w2 > R2) {
                        continue;
                    }
                    const q = Math.sqrt(R2 - w2);
                    const slo = Math.max(0, u - q);
                    const shi = Math.min(L, u + q);
                    if (slo > shi) {
                        continue;
                    }
                    // The lowest the tool can be over this cell: its lowest tip there plus its end's height at w.
                    const floor = (level ? az : az + slope * (slope > 0 ? slo : shi)) + (p.kind === 'flat' ? 0 : profileHeight(p, Math.sqrt(w2)));
                    if (old <= floor + 1e-7) {
                        continue;
                    }
                    if (p.kind === 'flat') {
                        // Flat end: the lowest point of the move over the cell.
                        const s = slope > 0 ? slo : shi;
                        value = level ? az : az + slope * s;
                        tip = value;
                    } else if (level) {
                        const s = Math.min(shi, Math.max(slo, u));
                        value = az + profileHeight(p, Math.sqrt((u - s) * (u - s) + w2));
                        tip = az;
                    } else {
                        value = this.lowest(p, u, w2, slo, shi, az, slope);
                        tip = this.tipScratch;
                    }
                }
                if (value < old - 1e-7) {
                    if (rapid && old - value > rapidDepth) {
                        rapidDepth = old - value;
                        rapidAt = [px, py, tip];
                    }
                    if (flute > 0 && old - tip > flute + 1e-6 && old - tip > fluteDepth) {
                        fluteDepth = old - tip;
                        fluteAt = [px, py, tip];
                    }
                    const v = Math.max(value, this.bottom);
                    if (v < old) {
                        H[k] = v;
                        this.owner[k] = owner;
                        this.mark(i, j);
                    }
                }
            }
        }
        if (rapidAt && rapidDepth > this.rapidTolerance) {
            this.report('rapid into stock', move, op, rapidAt, rapidDepth);
        }
        if (fluteAt) {
            this.report('deeper than the flutes', move, op, fluteAt, fluteDepth);
        }
    }

    /**
     * The lowest tool surface over a cell along a sloped move: min over s in [lo, hi] of z(s) + h(dist). A ball or a
     * cone has a closed form; a bull nose is convex in s (golden section); a hollow end is sampled.
     */
    private lowest(p: ToolProfile, u: number, w2: number, lo: number, hi: number, az: number, slope: number): number {
        const f = (s: number) => az + slope * s + profileHeight(p, Math.sqrt((u - s) * (u - s) + w2));
        const clamp = (s: number) => Math.min(hi, Math.max(lo, s));
        let best = f(lo);
        let at = lo;
        const take = (s: number) => {
            const v = f(s);
            if (v < best) {
                best = v;
                at = s;
            }
        };
        take(hi);
        if (p.kind === 'bull' && p.flat <= 0) {
            // Ball: g + x / sqrt(Q^2 - x^2) = 0 with x = s - u and Q^2 = R^2 - w^2.
            const Q = Math.sqrt(Math.max(0, p.radius * p.radius - w2));
            take(clamp(u - slope * Q / Math.sqrt(1 + slope * slope)));
        } else if (p.kind === 'cone') {
            // Convex: the minimum is at an end, where the flat middle meets the cone, or where g + k x / rho = 0.
            if (w2 < p.flat * p.flat) {
                const e = Math.sqrt(p.flat * p.flat - w2);
                take(clamp(u - e));
                take(clamp(u + e));
            }
            const k = p.slope;
            if (Math.abs(slope) < k) {
                take(clamp(u - slope * Math.sqrt(w2) / Math.sqrt(k * k - slope * slope)));
            }
        } else {
            let a = lo;
            let b = hi;
            if (!p.convex) {
                // Sampled, then refined between the best sample's neighbours.
                const n = 48;
                for (let i = 1; i < n; i++) {
                    take(lo + (hi - lo) * i / n);
                }
                a = Math.max(lo, at - (hi - lo) / n);
                b = Math.min(hi, at + (hi - lo) / n);
            }
            let c = b - GOLDEN * (b - a);
            let d = a + GOLDEN * (b - a);
            let fc = f(c);
            let fd = f(d);
            for (let it = 0; it < 18 && b - a > 1e-4; it++) {
                if (fc < fd) {
                    b = d;
                    d = c;
                    fd = fc;
                    c = b - GOLDEN * (b - a);
                    fc = f(c);
                } else {
                    a = c;
                    c = d;
                    fc = fd;
                    d = a + GOLDEN * (b - a);
                    fd = f(d);
                }
            }
            take((a + b) / 2);
        }
        this.tipScratch = az + slope * at;
        return best;
    }
}

// ---- Model comparison ----

/**
 * The part's top surface as a height field on the grid, in machining coordinates. `positions` are in the part's own
 * model coordinates: 9 numbers per triangle, or vertices (3 numbers each) with `indices` 3 per triangle. Cells the
 * model does not cover from above are -Infinity.
 */
export function modelHeights(positions: ArrayLike<number>, indices: ArrayLike<number> | undefined | null, frame: Frame, grid: Grid): Float32Array {
    const out = new Float32Array(grid.nx * grid.ny).fill(-Infinity);
    const [ox, oy, oz] = frame.origin;
    const local = (v: number): Vec3 => {
        const rx = positions[v * 3] - ox;
        const ry = positions[v * 3 + 1] - oy;
        const rz = positions[v * 3 + 2] - oz;
        return [
            rx * frame.x[0] + ry * frame.x[1] + rz * frame.x[2],
            rx * frame.y[0] + ry * frame.y[1] + rz * frame.y[2],
            rx * frame.z[0] + ry * frame.z[1] + rz * frame.z[2],
        ];
    };
    const count = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
    for (let t = 0; t < count; t++) {
        const [p, q, r] = indices
            ? [local(indices[t * 3]), local(indices[t * 3 + 1]), local(indices[t * 3 + 2])]
            : [local(t * 3), local(t * 3 + 1), local(t * 3 + 2)];
        const area = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
        if (Math.abs(area) < 1e-12) {
            continue;
        }
        const i0 = Math.max(0, Math.ceil((Math.min(p[0], q[0], r[0]) - grid.x0) / grid.cellX - 0.5));
        const i1 = Math.min(grid.nx - 1, Math.floor((Math.max(p[0], q[0], r[0]) - grid.x0) / grid.cellX - 0.5));
        const j0 = Math.max(0, Math.ceil((Math.min(p[1], q[1], r[1]) - grid.y0) / grid.cellY - 0.5));
        const j1 = Math.min(grid.ny - 1, Math.floor((Math.max(p[1], q[1], r[1]) - grid.y0) / grid.cellY - 0.5));
        const eps = -1e-9 * Math.abs(area);
        for (let j = j0; j <= j1; j++) {
            const y = grid.y0 + (j + 0.5) * grid.cellY;
            for (let i = i0; i <= i1; i++) {
                const x = grid.x0 + (i + 0.5) * grid.cellX;
                // Barycentric weights from signed areas.
                const wp = ((q[0] - x) * (r[1] - y) - (q[1] - y) * (r[0] - x)) / area;
                const wq = ((r[0] - x) * (p[1] - y) - (r[1] - y) * (p[0] - x)) / area;
                const wr = 1 - wp - wq;
                if (wp * Math.abs(area) < eps || wq * Math.abs(area) < eps || wr * Math.abs(area) < eps) {
                    continue;
                }
                const z = wp * p[2] + wq * q[2] + wr * r[2];
                const k = j * grid.nx + i;
                if (z > out[k]) {
                    out[k] = z;
                }
            }
        }
    }
    return out;
}

/** Per cell: 0 no model under it, 1 to size, 2 rest material, 3 gouge. */
export const CELL_NO_MODEL = 0;
export const CELL_TO_SIZE = 1;
export const CELL_REST = 2;
export const CELL_GOUGE = 3;

export interface Comparison {
    state: Uint8Array;
    gougeCells: number;
    /** The deepest gouge: how far below the model and where (machining X, Y). */
    deepest: { depth: number; x: number; y: number } | null;
    restCells: number;
    /** mm^3 of stock above the model where it is more than the tolerance above it. */
    restVolume: number;
}

/**
 * The stock against the model. Where there is no model (outside its silhouette, -Infinity) nothing is a gouge and no
 * rest is counted.
 */
export function compare(stock: ArrayLike<number>, model: ArrayLike<number>, tolerance: number, grid: Grid): Comparison {
    const n = Math.min(stock.length, model.length);
    const state = new Uint8Array(n);
    const tol = Math.max(0, tolerance);
    const area = grid.cellX * grid.cellY;
    let gougeCells = 0;
    let restCells = 0;
    let restVolume = 0;
    let deepest: Comparison['deepest'] = null;
    for (let k = 0; k < n; k++) {
        const m = model[k];
        if (!(m > -Infinity)) {
            continue;
        }
        const d = stock[k] - m;
        if (d < -tol) {
            state[k] = CELL_GOUGE;
            gougeCells++;
            if (!deepest || -d > deepest.depth) {
                const i = k % grid.nx;
                const j = (k - i) / grid.nx;
                deepest = { depth: -d, x: grid.x0 + (i + 0.5) * grid.cellX, y: grid.y0 + (j + 0.5) * grid.cellY };
            }
        } else if (d > tol) {
            state[k] = CELL_REST;
            restCells++;
            restVolume += d * area;
        } else {
            state[k] = CELL_TO_SIZE;
        }
    }
    return { state, gougeCells, deepest, restCells, restVolume };
}
