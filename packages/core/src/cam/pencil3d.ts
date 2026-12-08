// 3D pencil: one pass along every inside corner, where the tool touches the part in two places at once. The corners are
// the creases of the surface the tool's tip rides on: where it turns upwards sharply from one side to the other.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type Vec3 } from './job';
import { checkFeeds, fieldFor, millingTool, new3dBase, refineAlong, runStep, stockLeft, THIN, writeRuns, type Run, type RunContext, shapeRuns } from './link3d';
import { newPassShaping, type PassShaping } from './passes3d';
import { pathWriter } from './moves';
import { limitsOf, type StandingStock } from './limits3d';
import type { Grid } from './simulate';
import { densify, thinPoints, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface PencilParams extends PassShaping {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** The least turn of the surface, in degrees, that counts as a corner. */
    bitangencyAngle: number;
    /** Corners shorter than this are left out. */
    minimumLength: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /**
     * Added later (absent: 0). The corners are found for the tool grown by this much all round, so fillets up to its
     * radius plus this are taken for corners too; the passes are then ridden with the tool itself.
     */
    overthickness?: number;
}

export interface PencilOperation extends OperationBase {
    type: 'pencil3d';
    pencil: PencilParams;
}

export function newPencilOperation(id: string, name: string, tool: CamTool): PencilOperation {
    const { base } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'pencil3d',
        pencil: { tolerance: 0.02, bitangencyAngle: 20, minimumLength: 1, ...newPassShaping(), stockToLeave: false, radialStock: 0, axialStock: 0 },
    };
}

/** Cells to each side over which the turn is measured: enough to even out the grid's own steps. */
const REACH = 2;

/** Cells on a crease: the surface turns up by at least `angle` degrees along some direction, and most of all there. */
export function creaseCells(field: ArrayLike<number>, g: Grid, floor: number, angle: number): Uint8Array {
    const { nx, ny, cellX, cellY } = g;
    const dirs: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1]];
    const turns = dirs.map(([di, dj]) => {
        const out = new Float32Array(nx * ny);
        const d = REACH * Math.hypot(di * cellX, dj * cellY);
        for (let j = REACH; j < ny - REACH; j++) {
            for (let i = REACH; i < nx - REACH; i++) {
                const k = j * nx + i;
                const off = REACH * (dj * nx + di);
                const a = field[k - off];
                const z = field[k];
                const b = field[k + off];
                // Where the tool is clear of the part there is nothing to turn against.
                if (z <= floor + 1e-6 || a <= floor + 1e-6 || b <= floor + 1e-6) {
                    continue;
                }
                const before = (z - a) / d;
                const after = (b - z) / d;
                // Steeply up (or down) on both sides is the tool rolling off an edge, where the grid's steps look like
                // corners; a corner has a gentle side or walls that face each other.
                if (before * after > 0 && Math.min(Math.abs(before), Math.abs(after)) > 1) {
                    continue;
                }
                out[k] = (Math.atan(after) - Math.atan(before)) * 180 / Math.PI;
            }
        }
        return out;
    });
    const mask = new Uint8Array(nx * ny);
    dirs.forEach(([di, dj], n) => {
        const turn = turns[n];
        const step = dj * nx + di;
        for (let j = REACH + 1; j < ny - REACH - 1; j++) {
            for (let i = REACH + 1; i < nx - REACH - 1; i++) {
                const k = j * nx + i;
                // The sharpest cell across the crease; of two equally sharp ones, the lower.
                const beats = (o: number) => turn[k] > turn[o] + 1e-3 || (turn[k] > turn[o] - 1e-3 && field[k] <= field[o] + 1e-6);
                if (turn[k] >= angle && beats(k - step) && beats(k + step)) {
                    mask[k] = 1;
                }
            }
        }
    });
    return mask;
}

/** Thins a mask to lines one cell wide (Zhang and Suen's method). */
function thinMask(mask: Uint8Array, nx: number): void {
    const around = [-nx, -nx + 1, 1, nx + 1, nx, nx - 1, -1, -nx - 1];
    const cells = () => {
        const out: number[] = [];
        mask.forEach((v, k) => v && out.push(k));
        return out;
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const pass of [0, 1]) {
            const drop = cells().filter((k) => {
                const p = around.map((o) => mask[k + o] ?? 0);
                const count = p.reduce((a, b) => a + b, 0);
                const rises = p.filter((v, i) => !v && p[(i + 1) % 8]).length;
                const [n, , e, , s, , w] = p;
                return count >= 2 && count <= 6 && rises === 1 && (pass === 0 ? !(n && e && s) && !(e && s && w) : !(n && e && w) && !(n && s && w));
            });
            drop.forEach((k) => (mask[k] = 0));
            changed ||= drop.length > 0;
        }
    }
}

/** The lines of a thinned mask as chains of cells, open ends first; a chain that comes back to its start is closed. */
function chains(mask: Uint8Array, nx: number): number[][] {
    const around = [-nx, 1, nx, -1, -nx + 1, nx + 1, nx - 1, -nx - 1];
    const left = new Set<number>();
    mask.forEach((v, k) => v && left.add(k));
    const degree = (k: number) => around.filter((o) => left.has(k + o)).length;
    const walk = (from: number): number[] => {
        const out: number[] = [];
        for (let k: number | undefined = from; k !== undefined;) {
            left.delete(k);
            out.push(k);
            const here: number = k;
            const o = around.find((d) => left.has(here + d));
            k = o === undefined ? undefined : here + o;
        }
        return out;
    };
    const out: number[][] = [];
    for (const k of [...left].filter((c) => degree(c) === 1)) {
        if (left.has(k)) {
            out.push(walk(k));
        }
    }
    while (left.size) {
        const chain = walk(left.values().next().value!);
        const [a, b] = [chain[0], chain[chain.length - 1]];
        if (chain.length > 3 && around.includes(b - a)) {
            chain.push(a);
        }
        out.push(chain);
    }
    return out;
}

export function pencilToolpath(op: PencilOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Pencil');
    const p = op.pencil;
    if (!(p.bitangencyAngle > 0) || !(p.bitangencyAngle < 180)) {
        throw new Error('The bitangency angle must be between 0 and 180 degrees');
    }
    if (!(p.minimumLength >= 0)) {
        throw new Error('The minimum length cannot be less than 0');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, floor, steps } = fieldFor(surface, profile, radial, axial);
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: true,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };
    // The tip height exactly at a point: beside a wall, reading between cells would lift the tool up it.
    const exact = steps.exact!;

    const over = p.overthickness ?? 0;
    if (!(over >= 0)) {
        throw new Error('The overthickness cannot be less than 0');
    }
    // With an overthickness the creases are those of the grown tool's field: its corners are wider fillets.
    const found = over > 0 ? fieldFor(surface, profile, radial + over, axial) : { field, grid, floor };
    const mask = creaseCells(found.field, found.grid, found.floor, p.bitangencyAngle);
    thinMask(mask, found.grid.nx);
    const fg = found.grid;
    const centre = (k: number): P2 => [fg.x0 + (k % fg.nx + 0.5) * fg.cellX, fg.y0 + (Math.floor(k / fg.nx) + 0.5) * fg.cellY];
    const lines: Vec3[][] = [];
    for (const chain of chains(mask, fg.nx)) {
        const xy = chain.map(centre);
        // Even out the cell-to-cell steps of a slanting line, wherever that does not lift the tool.
        const smooth = xy.map((q, i): P2 => {
            if (i === 0 || i === xy.length - 1) {
                return q;
            }
            const from = Math.max(0, i - 2);
            const to = Math.min(xy.length - 1, i + 2);
            const reach = Math.min(i - from, to - i);
            const near = xy.slice(i - reach, i + reach + 1);
            const mean: P2 = [near.reduce((s, v) => s + v[0], 0) / near.length, near.reduce((s, v) => s + v[1], 0) / near.length];
            return exact(mean[0], mean[1]) <= exact(q[0], q[1]) + tolerance ? mean : q;
        });
        let pts: Vec3[] = [];
        let length = 0;
        const keep = () => {
            if (pts.length >= 2 && length >= p.minimumLength) {
                // The tip heights between the samples, so a piece cannot cut across a dip.
                const fine: Vec3[] = [pts[0]];
                for (let i = 1; i < pts.length; i++) {
                    refineAlong(ctx, pts[i - 1], pts[i], fine);
                    fine.push(pts[i]);
                }
                lines.push(thinPoints(fine, tolerance * THIN));
            }
            pts = [];
            length = 0;
        };
        smooth.forEach((a, i) => {
            const b = smooth[i + 1];
            for (const [x, y] of b ? densify(a, b, ctx.step).slice(0, -1) : [a]) {
                const z = exact(x, y);
                // Below the bottom height, or with the tool clear of the part, there is nothing to cut.
                if (z <= floor + 1e-6 || z < h.bottom - 1e-9 || z > h.top + 1e-9) {
                    keep();
                    continue;
                }
                const prev = pts[pts.length - 1];
                length += prev ? Math.hypot(x - prev[0], y - prev[1], z - prev[2]) : 0;
                pts.push([x, y, z]);
            }
        });
        keep();
    }
    if (!lines.length) {
        throw new Error('No inside corners were found: try a smaller bitangency angle or minimum length');
    }

    // The nearest line next, from whichever of its ends is nearer.
    const runs: Run[] = [];
    let at: Vec3 | null = null;
    while (lines.length) {
        let pick = 0;
        let back = false;
        if (at) {
            let best = Infinity;
            lines.forEach((l, i) => {
                for (const end of [false, true]) {
                    const q = l[end ? l.length - 1 : 0];
                    const d = Math.hypot(q[0] - at![0], q[1] - at![1]);
                    if (d < best) {
                        best = d;
                        pick = i;
                        back = end;
                    }
                }
            });
        }
        const line = lines.splice(pick, 1)[0];
        const pts = back ? line.reverse() : line;
        runs.push({ pts, level: h.bottom });
        at = pts[pts.length - 1];
    }
    const w = pathWriter(op.linking);
    const shaped = shapeRuns(ctx, runs, p);
    writeRuns(w, shaped.ctx, shaped.runs);
    return w.done();
}
