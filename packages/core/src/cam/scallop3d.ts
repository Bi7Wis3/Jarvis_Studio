// 3D scallop: passes a constant distance apart measured along the surface the tool's tip rides on, not in plan, so
// slopes are finished as closely as flats. The passes are lines of equal distance from the edge of what the tool can
// reach on the part.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { checkFeeds, fieldFor, millingTool, new3dBase, round4, runsAlong, runStep, stockLeft, writeRuns, type Run, type RunContext, shapeRuns } from './link3d';
import { newPassShaping, type PassShaping } from './passes3d';
import { pathWriter } from './moves';
import { limitsOf, type StandingStock } from './limits3d';
import { loopLength, regionLoops, startNearest } from './offset';
import type { Grid } from './simulate';
import { densify, levelRegions, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface ScallopParams extends PassShaping, FilletParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** Distance between passes, along the surface. */
    stepover: number;
    direction: 'climb' | 'conventional' | 'both';
    /** Inner passes first (otherwise from the outside in). */
    linkFromInsideToOutside: boolean;
    /** Only the outermost passes: the first one and this many stepovers further in. */
    limitStepovers: boolean;
    numberOfStepovers: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface ScallopOperation extends OperationBase {
    type: 'scallop3d';
    scallop: ScallopParams;
}

export function newScallopOperation(id: string, name: string, tool: CamTool): ScallopOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'scallop3d',
        scallop: {
            tolerance: 0.02,
            stepover: round4(0.1 * diameter),
            direction: 'climb',
            linkFromInsideToOutside: false,
            limitStepovers: false,
            numberOfStepovers: 1,
            ...newPassShaping(),
            ...newFillets(diameter),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

/** A height step between neighbouring cells counts for no more than this many cells: anything steeper is a wall. */
const WALL = 6;

/**
 * The distance of every cell of the area from the area's edge, measured over the field's surface (shortest ways through
 * 16 neighbours, which overstate a distance by 3% at most, so passes are never farther apart than asked). Infinity
 * outside the area.
 */
export function surfaceDistance(field: ArrayLike<number>, area: Uint8Array, g: Grid): Float64Array {
    const { nx, ny, cellX, cellY } = g;
    const dist = new Float64Array(nx * ny).fill(Infinity);
    const heapD: number[] = [];
    const heapK: number[] = [];
    const push = (d: number, k: number) => {
        let i = heapD.length;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (heapD[up] <= d) {
                break;
            }
            heapD[i] = heapD[up];
            heapK[i] = heapK[up];
            i = up;
        }
        heapD[i] = d;
        heapK[i] = k;
    };
    const pop = (): [number, number] => {
        const top: [number, number] = [heapD[0], heapK[0]];
        const d = heapD.pop()!;
        const k = heapK.pop()!;
        const n = heapD.length;
        if (n) {
            let i = 0;
            for (;;) {
                let c = 2 * i + 1;
                if (c >= n) {
                    break;
                }
                if (c + 1 < n && heapD[c + 1] < heapD[c]) {
                    c++;
                }
                if (heapD[c] >= d) {
                    break;
                }
                heapD[i] = heapD[c];
                heapK[i] = heapK[c];
                i = c;
            }
            heapD[i] = d;
            heapK[i] = k;
        }
        return top;
    };
    const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && area[j * nx + i] === 1;
    for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
            if (inside(i, j) && !(inside(i - 1, j) && inside(i + 1, j) && inside(i, j - 1) && inside(i, j + 1))) {
                dist[j * nx + i] = 0;
                push(0, j * nx + i);
            }
        }
    }
    const length = (dx: number, dy: number, dz: number, flat: number) => Math.hypot(dx, dy, Math.min(Math.abs(dz), WALL * flat));
    const cell = Math.min(cellX, cellY);
    // [di, dj]: straight, diagonal, and the knight's moves, which pass between two cells half way.
    const steps: [number, number][] = [
        [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
        [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
    ];
    while (heapD.length) {
        const [d, k] = pop();
        if (d > dist[k]) {
            continue;
        }
        const i = k % nx;
        const j = (k - i) / nx;
        for (const [di, dj] of steps) {
            if (!inside(i + di, j + dj)) {
                continue;
            }
            const to = (j + dj) * nx + i + di;
            const dx = di * cellX;
            const dy = dj * cellY;
            let far: number;
            if (Math.abs(di) < 2 && Math.abs(dj) < 2) {
                far = d + length(dx, dy, field[to] - field[k], cell);
            } else {
                const wide = Math.abs(di) === 2;
                const a: [number, number] = wide ? [i + di / 2, j] : [i, j + dj / 2];
                const b: [number, number] = wide ? [i + di / 2, j + dj] : [i + di, j + dj / 2];
                if (!inside(...a) || !inside(...b)) {
                    continue;
                }
                const mid = (field[a[1] * nx + a[0]] + field[b[1] * nx + b[0]]) / 2;
                far = d + length(dx / 2, dy / 2, mid - field[k], cell) + length(dx / 2, dy / 2, field[to] - mid, cell);
            }
            if (far < dist[to]) {
                dist[to] = far;
                push(far, to);
            }
        }
    }
    return dist;
}

/**
 * Of the cells at least `from` from the edge (the first `count` of `deep`), those in patches that nowhere get as far as
 * `next`: the ridges where the front closes up between two levels, which need a pass of their own half way. `seen`
 * holds the pass number that last visited each cell.
 */
function deadEnds(dist: Float64Array, g: Grid, deep: Int32Array, count: number, from: number, next: number, seen: Int32Array, pass: number,
    patch: Int32Array): number[] {
    const { nx, ny } = g;
    const out: number[] = [];
    for (let s = 0; s < count; s++) {
        const start = deep[s];
        if (seen[start] === pass) {
            continue;
        }
        seen[start] = pass;
        patch[0] = start;
        let size = 1;
        let ends = true;
        for (let n = 0; n < size; n++) {
            const k = patch[n];
            ends &&= dist[k] < next;
            const i = k % nx;
            const j = (k - i) / nx;
            for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++) {
                for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) {
                    const t = b * nx + a;
                    if (seen[t] !== pass && dist[t] >= from && dist[t] < Infinity) {
                        seen[t] = pass;
                        patch[size++] = t;
                    }
                }
            }
        }
        if (ends) {
            for (let n = 0; n < size; n++) {
                out.push(patch[n]);
            }
        }
    }
    return out;
}

export function scallopToolpath(op: ScallopOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Scallop');
    const p = op.scallop;
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    if (p.limitStepovers && !(p.numberOfStepovers >= 0)) {
        throw new Error('The number of stepovers cannot be less than 0');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: true,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };

    const N = grid.nx * grid.ny;
    const area = new Uint8Array(N);
    for (let k = 0; k < N; k++) {
        area[k] = field[k] > floor + 1e-6 ? 1 : 0;
    }
    const dist = surfaceDistance(field, area, grid);
    let deepest = 0;
    for (let k = 0; k < N; k++) {
        if (area[k] && dist[k] < Infinity) {
            deepest = Math.max(deepest, dist[k]);
        }
    }
    const s = p.stepover;
    if (deepest / s > 5000) {
        throw new Error('The stepover gives more than 5000 passes');
    }
    const last = Math.min(Math.floor(deepest / s), p.limitStepovers ? Math.floor(p.numberOfStepovers) : Infinity);

    // levelRegions finds where a field is at or below a height, so it is given the distances turned negative.
    const turned = new Float32Array(N);
    for (let k = 0; k < N; k++) {
        turned[k] = area[k] && dist[k] < Infinity ? -dist[k] : Infinity;
    }
    const loopsAt = (values: Float32Array, at: number): P2[][] => levelRegions(values, grid, -at, tolerance)
        .flatMap(regionLoops)
        .filter((l) => loopLength(l) > 4 * tolerance);

    const groups: P2[][][] = [];
    // Cells in order of depth, so each half level only looks at the cells beyond it.
    const order = Int32Array.from(Array.from({ length: N }, (_v, k) => k).filter((k) => area[k] && dist[k] < Infinity)
        .sort((a, b) => dist[b] - dist[a]));
    const seen = new Int32Array(N);
    const patch = new Int32Array(N);
    let count = order.length;
    for (let k = 0; k <= last; k++) {
        const loops = loopsAt(turned, k * s);
        const half = (k + 0.5) * s;
        if (!p.limitStepovers || k < last) {
            while (count > 0 && dist[order[count - 1]] < half) {
                count--;
            }
            const ridge = deadEnds(dist, grid, order, count, half, (k + 1) * s, seen, k + 1, patch);
            if (ridge.length) {
                const only = new Float32Array(N).fill(Infinity);
                for (const c of ridge) {
                    only[c] = -dist[c];
                }
                // The cells round the ridge keep their distances, so its outline is placed between the cells.
                for (const c of ridge) {
                    for (const t of [c - 1, c + 1, c - grid.nx, c + grid.nx]) {
                        if (t >= 0 && t < N && dist[t] < half) {
                            only[t] = turned[t];
                        }
                    }
                }
                loops.push(...loopsAt(only, half));
            }
        }
        if (loops.length) {
            groups.push(loops);
        }
    }
    if (!groups.length) {
        throw new Error('There is nothing the tool can reach on the part');
    }
    if (p.linkFromInsideToOutside) {
        groups.reverse();
    }

    // The loops come with the deeper side on their left; climb milling with a clockwise spindle wants the uncut side on
    // the right.
    const flip = p.direction !== 'both' && ((p.direction === 'climb') !== p.linkFromInsideToOutside) === f.clockwise;
    const runs: Run[] = [];
    let at: P2 | null = null;
    groups.forEach((group, index) => {
        const left = group.map((l) => flip || (p.direction === 'both' && index % 2) ? [...l].reverse() : l);
        while (left.length) {
            let pick = 0;
            if (at) {
                let best = Infinity;
                left.forEach((l, i) => {
                    for (const q of l) {
                        const d = Math.hypot(q[0] - at![0], q[1] - at![1]);
                        if (d < best) {
                            best = d;
                            pick = i;
                        }
                    }
                });
            }
            const loop = left.splice(pick, 1)[0];
            const pts: P2[] = at ? startNearest(loop, at) : loop;
            const xy: P2[] = [];
            pts.forEach((a, i) => xy.push(...densify(a, pts[(i + 1) % pts.length], ctx.step).slice(i ? 1 : 0)));
            runs.push(...runsAlong(ctx, xy, h.bottom));
            at = pts[0];
        }
    });
    const w = pathWriter(op.linking);
    const shaped = shapeRuns(ctx, runs, p);
    writeRuns(w, shaped.ctx, shaped.runs);
    return w.done();
}
