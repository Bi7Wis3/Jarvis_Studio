// Whether a 2D milling or hole operation's tool is long enough for its cut: the holder (and the shaft where it is
// wider than the cutter) against the stock still standing, and the cut against the flutes. The operation's moves run
// through the simulation from the stock the earlier operations leave, so what the operation itself cut earlier in its
// path counts as gone (a pocket makes room for the holder as it goes down). The simulation's own test for cuts deeper
// than the flutes is used as it is; the shaft and holder are looked at along every move on a coarser grid than the
// simulation's, each cell taken as reaching nearer the axis than it does, so the check errs towards a warning.

import type { JobGeometry, MillOperation, Vec3 } from './job';
import { MEASURED_2D } from './partReach';
import { bottomAt, Simulation, toolUpper, type Collision, type Grid, type Silhouette, type SimOperationInput } from './simulate';
import type { Toolpath } from './toolpath';

/** The operations whose tool length is checked when they are planned: the 2D milling and hole operations. */
export const LENGTH_CHECKED: readonly MillOperation['type'][] = MEASURED_2D;

/** Stock heights on the check's grid (as limits3d's StandingStock). */
export interface StockState {
    grid: Grid;
    heights: Float32Array;
}

/** The cell size of the check's grid in mm (coarser on a large stock, as the simulation's). */
export const LENGTH_CELL = 1;

/** Cells a side of the pooled blocks, and blocks a side of the pooled groups of blocks. */
const POOL = 4;
const GROUP = 4;
/** Steps (mm) of the table of the lowest the shaft or holder reaches beyond a distance from the axis. */
const TABLE_STEP = 0.05;

function lengthSim(geometry: JobGeometry, operations: SimOperationInput[], start: StockState | undefined, cell: number): Simulation {
    return new Simulation({ geometry, operations, checkpointBytes: 0, resolution: cell, start: start?.heights, upperCheck: false });
}

/** The stock some operations leave on the check's grid, from `start` (operations with no toolpath take nothing away). */
export function lengthStock(geometry: JobGeometry, operations: SimOperationInput[], start?: StockState, cell = LENGTH_CELL): StockState {
    const sim = lengthSim(geometry, operations.filter((o) => o.path), start, cell);
    sim.advanceTo(sim.moves.length);
    return { grid: sim.grid, heights: sim.heights };
}

/** The highest of a grid's values in blocks of `n` x `n`, kept up to date over a box of the grid as it changes. */
class Pooled {
    readonly nx: number;
    readonly ny: number;
    readonly max: Float32Array;

    constructor(private readonly src: { nx: number; ny: number; max: Float32Array }, readonly n: number) {
        this.nx = Math.ceil(src.nx / n);
        this.ny = Math.ceil(src.ny / n);
        this.max = new Float32Array(this.nx * this.ny);
        this.update(0, 0, src.nx - 1, src.ny - 1);
    }

    /** Pools again the blocks over the source cells i0..i1, j0..j1; gives back the blocks' range. */
    update(i0: number, j0: number, i1: number, j1: number): [number, number, number, number] {
        const [b0, c0, b1, c1] = [Math.floor(i0 / this.n), Math.floor(j0 / this.n), Math.floor(i1 / this.n), Math.floor(j1 / this.n)];
        const s = this.src;
        for (let c = c0; c <= c1; c++) {
            for (let b = b0; b <= b1; b++) {
                let top = -Infinity;
                for (let j = c * this.n; j < Math.min(s.ny, (c + 1) * this.n); j++) {
                    for (let i = b * this.n; i < Math.min(s.nx, (b + 1) * this.n); i++) {
                        top = Math.max(top, s.max[j * s.nx + i]);
                    }
                }
                this.max[c * this.nx + b] = top;
            }
        }
        return [b0, c0, b1, c1];
    }
}

/** The deepest a silhouette (shaft or holder) runs into the stock, found by branch and bound as the tool moves. */
interface Worst {
    kind: 'shaft into stock' | 'holder into stock';
    s: Silhouette;
    /** The lowest the silhouette reaches anywhere from a distance on: table[k] for k * TABLE_STEP. */
    table: Float64Array;
    reach: number;
    depth: number;
    at: Vec3 | null;
}

function worstOf(kind: Worst['kind'], s: Silhouette | null): Worst | null {
    if (!s) {
        return null;
    }
    const reach = Math.max(...s.map((p) => p[0]));
    const n = Math.ceil(reach / TABLE_STEP) + 1;
    const table = new Float64Array(n + 1).fill(Infinity);
    for (let k = n - 1; k >= 0; k--) {
        // Every distance from k steps on: the lowest at the steps' ends and the silhouette's corners between them.
        const lo = k * TABLE_STEP;
        const hi = (k + 1) * TABLE_STEP;
        let low = Math.min(bottomAt(s, lo), bottomAt(s, Math.min(hi, reach)));
        for (const [r, z] of s) {
            if (r >= lo && r <= hi) {
                low = Math.min(low, z);
            }
        }
        table[k] = Math.min(low, table[k + 1]);
    }
    return { kind, s, table, reach, depth: 1e-3, at: null };
}

const fmt = (v: number) => Number(v.toFixed(3));
const near = (at: Vec3) => `near X${fmt(at[0])} Y${fmt(at[1])}, with the tool's tip at Z${fmt(at[2])}`;

/**
 * The warnings of one operation's moves run from `start` (the stock the earlier operations leave; the fresh stock
 * when absent), and the stock they leave. No warning of a kind the tool has no numbers for (no holder, no shaft wider
 * than the cutter, no flute length).
 */
export function toolLengthCheck(op: Pick<MillOperation, 'id' | 'name' | 'tool'>, path: Toolpath, geometry: JobGeometry, start?: StockState, cell = LENGTH_CELL)
    : { warnings: string[]; after: StockState } {
    const sim = lengthSim(geometry, [{ id: op.id, name: op.name, tool: op.tool, path }], start, cell);
    const after = { grid: sim.grid, heights: sim.heights };
    const profile = sim.profiles[0];
    const upper = profile ? toolUpper(op.tool) : null;
    const worst = [worstOf('shaft into stock', upper?.shaft ?? null), worstOf('holder into stock', upper?.holder ?? null)].filter((w): w is Worst => !!w);
    if (!worst.length) {
        sim.advanceTo(sim.moves.length);
    } else {
        upperAlong(sim, upper!.radius, worst);
    }
    if (!profile) {
        return { warnings: [], after };
    }
    const warnings: string[] = [];
    const holder = worst.find((w) => w.kind === 'holder into stock');
    if (holder?.at) {
        const top = holder.s[0][1];
        warnings.push(`The holder runs up to ${holder.depth.toFixed(3)} mm into the stock ${near(holder.at)}: the tool must stand at least `
            + `${(top + holder.depth).toFixed(3)} mm out of the holder (now ${top.toFixed(3)} mm)`);
    }
    const shaft = worst.find((w) => w.kind === 'shaft into stock');
    if (shaft?.at) {
        const shoulder = shaft.s[0][1];
        warnings.push(`The shaft, wider than the cutter, runs up to ${shaft.depth.toFixed(3)} mm into the stock ${near(shaft.at)}: the cut needs at least `
            + `${(shoulder + shaft.depth).toFixed(3)} mm of the tool below the shaft (now ${shoulder.toFixed(3)} mm)`);
    }
    const flute: Collision | undefined = sim.deepest.get('deeper than the flutes');
    if (flute && profile.fluteLength > 0) {
        warnings.push(`The cut is up to ${flute.depth.toFixed(3)} mm deep in places, deeper than the tool's ${fmt(profile.fluteLength)} mm flutes ${near(flute.at)}`);
    }
    return { warnings, after };
}

/**
 * Plays the simulation move by move and, after each move, looks at the shaft and holder every cell of the way along
 * it against the stock as cut so far. A cell counts as half its diagonal and half the step nearer the axis than its
 * centre. Branch and bound: groups of cells, then blocks, then cells, only where they could run in deeper than found.
 */
function upperAlong(sim: Simulation, radius: number, worst: Worst[]): void {
    const g = sim.grid;
    const H = sim.heights;
    const step = Math.min(g.cellX, g.cellY);
    const margin = Math.hypot(g.cellX, g.cellY) / 2 + step / 2;
    const blocks = new Pooled({ nx: g.nx, ny: g.ny, max: H }, POOL);
    const groups = new Pooled(blocks, GROUP);
    const reach = Math.max(...worst.map((w) => w.reach));
    const lowest = Math.min(...worst.map((w) => w.table[0]));
    const highest = () => {
        let top = -Infinity;
        for (let k = 0; k < groups.max.length; k++) {
            top = Math.max(top, groups.max[k]);
        }
        return top;
    };
    let peak = highest();
    const bw = POOL * g.cellX;
    const bh = POOL * g.cellY;
    const gw = bw * GROUP;
    const gh = bh * GROUP;
    /** Distance from (x, y) to the box, less the margin. */
    const toBox = (x: number, y: number, x0: number, y0: number, w: number, h: number) => {
        const u = x < x0 ? x0 - x : x > x0 + w ? x - x0 - w : 0;
        const v = y < y0 ? y0 - y : y > y0 + h ? y - y0 - h : 0;
        return Math.max(0, Math.sqrt(u * u + v * v) - margin);
    };
    const bound = (w: Worst, top: number, d: number, z: number) => d > w.reach ? -Infinity : top - (z + w.table[Math.min(w.table.length - 1, Math.floor(d / TABLE_STEP))]);
    const look = (x: number, y: number, z: number) => {
        // Nothing within reach can be higher than the highest stock: the shaft and holder above it are clear.
        if (worst.every((w) => peak - (z + w.table[0]) <= w.depth)) {
            return;
        }
        const ga = Math.max(0, Math.floor((x - reach - margin - g.x0) / gw));
        const gb = Math.min(groups.nx - 1, Math.floor((x + reach + margin - g.x0) / gw));
        const ha = Math.max(0, Math.floor((y - reach - margin - g.y0) / gh));
        const hb = Math.min(groups.ny - 1, Math.floor((y + reach + margin - g.y0) / gh));
        for (let gj = ha; gj <= hb; gj++) {
            for (let gi = ga; gi <= gb; gi++) {
                const gd = toBox(x, y, g.x0 + gi * gw, g.y0 + gj * gh, gw, gh);
                const gtop = groups.max[gj * groups.nx + gi];
                if (worst.every((w) => bound(w, gtop, gd, z) <= w.depth)) {
                    continue;
                }
                for (let bj = gj * GROUP; bj < Math.min(blocks.ny, (gj + 1) * GROUP); bj++) {
                    for (let bi = gi * GROUP; bi < Math.min(blocks.nx, (gi + 1) * GROUP); bi++) {
                        const bd = toBox(x, y, g.x0 + bi * bw, g.y0 + bj * bh, bw, bh);
                        const btop = blocks.max[bj * blocks.nx + bi];
                        if (worst.every((w) => bound(w, btop, bd, z) <= w.depth)) {
                            continue;
                        }
                        for (let j = bj * POOL; j < Math.min(g.ny, (bj + 1) * POOL); j++) {
                            const py = g.y0 + (j + 0.5) * g.cellY;
                            for (let i = bi * POOL; i < Math.min(g.nx, (bi + 1) * POOL); i++) {
                                const h = H[j * g.nx + i];
                                if (h - (z + lowest) <= 1e-3) {
                                    continue;
                                }
                                const px = g.x0 + (i + 0.5) * g.cellX;
                                const centre = Math.hypot(px - x, py - y);
                                // Under the cutter itself the flute check speaks.
                                if (centre <= radius) {
                                    continue;
                                }
                                const d = Math.max(0, centre - margin);
                                for (const w of worst) {
                                    if (d <= w.reach) {
                                        const depth = h - (z + bottomAt(w.s, d));
                                        if (depth > w.depth) {
                                            w.depth = depth;
                                            w.at = [px, py, z];
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    };
    sim.takeDirty();
    for (let m = 0; m < sim.moves.length; m++) {
        sim.advanceTo(m + 1);
        const dirty = sim.takeDirty();
        if (dirty) {
            const [b0, c0, b1, c1] = blocks.update(...dirty);
            groups.update(b0, c0, b1, c1);
            peak = highest();
        }
        const mv = sim.moves[m];
        if (mv.kind === 'dwell') {
            continue;
        }
        const [a, b] = [mv.from, mv.to];
        if (Math.min(a[2], b[2]) + lowest >= peak) {
            continue;
        }
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (let k = mv.entry ? n : 1; k <= n; k++) {
            look(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] + (b[2] - a[2]) * k / n);
        }
    }
}
