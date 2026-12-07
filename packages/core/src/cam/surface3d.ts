// 3D milling on a height field: the part's top surface on a grid of cells, the lowest the tool's tip can go over every
// cell (the drop-cutter field), tip heights along runs, and the areas where the tip may go down to a level.
// Everything is sampled at cell centres, so positions are good to about one cell sideways.

import ClipperLib from 'clipper-lib';
import type { P2 } from './geometry';
import type { Box, Frame, Vec3 } from './job';
import { oriented, type Region2 } from './offset';
import { DEFAULT_RESOLUTION, MAX_CELLS, modelHeights, profileHeight, stockGrid, toolProfile, type Grid, type ToolProfile } from './simulate';
import type { CamTool } from './tools';
import { triangleIndex, type TriangleIndex } from './dropExact';

export interface Surface3d {
    grid: Grid;
    /** Top height of the part over each cell's centre, row by row (index j * nx + i); -Infinity where there is no part. */
    model: Float32Array;
    /** The height used where there is no part: the stock's bottom. */
    floor: number;
    /**
     * The part's triangles themselves. With them the tool is placed against the triangles (dropExact.ts) and the grid
     * only says where to look; without them (tests on made-up grids) the grid is all there is.
     */
    triangles?: TriangleIndex;
}

/** The part's top surface over the stock box, from its triangles (see modelHeights for the layout of the numbers). */
export function surfaceFromMesh(positions: ArrayLike<number>, indices: ArrayLike<number> | undefined | null, frame: Frame, stockBox: Box,
    resolution = DEFAULT_RESOLUTION, maxCells = MAX_CELLS): Surface3d {
    const grid = stockGrid(stockBox, resolution, maxCells);
    return {
        grid, model: coverWalls(modelHeights(positions, indices, frame, grid), grid), floor: Math.min(stockBox.min[2], stockBox.max[2]),
        triangles: triangleIndex(positions, indices, frame),
    };
}

/**
 * The heights with every wall moved out to the next cell centre. The part is read at cell centres only, so a wall
 * stands somewhere between the last centre on it and the next one beside it: a tool kept clear of the centres alone
 * would cut up to a cell into the wall. A cell beside a much higher one (more than two cells higher, or with no part
 * of its own) takes that height. Gentler slopes are left as read: between their centres the surface runs straight.
 */
export function coverWalls(model: Float32Array, g: Grid): Float32Array {
    const { nx, ny } = g;
    const jump = 2 * Math.max(g.cellX, g.cellY);
    const out = new Float32Array(model);
    for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
            const own = model[j * nx + i];
            let best = own;
            for (let dj = -1; dj <= 1; dj++) {
                const jj = j + dj;
                if (jj < 0 || jj >= ny) {
                    continue;
                }
                for (let di = -1; di <= 1; di++) {
                    const ii = i + di;
                    if (ii < 0 || ii >= nx) {
                        continue;
                    }
                    const v = model[jj * nx + ii];
                    if (v > best && (own === -Infinity || v - own > jump)) {
                        best = v;
                    }
                }
            }
            out[j * nx + i] = best;
        }
    }
    return out;
}

/** The surface on a grid grown by at least `margin` on every side, with no part in the new cells. */
export function padSurface(s: Surface3d, margin: number): Surface3d {
    const g = s.grid;
    const ex = Math.max(0, Math.ceil(margin / g.cellX - 1e-9));
    const ey = Math.max(0, Math.ceil(margin / g.cellY - 1e-9));
    if (!ex && !ey) {
        return s;
    }
    const nx = g.nx + 2 * ex;
    const ny = g.ny + 2 * ey;
    const model = new Float32Array(nx * ny).fill(-Infinity);
    for (let j = 0; j < g.ny; j++) {
        model.set(s.model.subarray(j * g.nx, (j + 1) * g.nx), (j + ey) * nx + ex);
    }
    return { grid: { x0: g.x0 - ex * g.cellX, y0: g.y0 - ey * g.cellY, cellX: g.cellX, cellY: g.cellY, nx, ny }, model, floor: s.floor, triangles: s.triangles };
}

/** Whether any cell holds part of the model. */
export function hasModel(s: Surface3d): boolean {
    for (let k = 0; k < s.model.length; k++) {
        if (s.model[k] > -Infinity) {
            return true;
        }
    }
    return false;
}

// ---- The tool's end ----

export interface ToolEnd {
    radius: number;
    /** Height of the end above the tip at a radius up to `radius`. */
    height: (r: number) => number;
    /** Flat all across (height 0 everywhere). */
    flat: boolean;
    /** The height rises ever faster outwards (all but hollow ends): lets the field be worked out row by row. */
    convex: boolean;
}

/**
 * The tool's end grown by `radial` in every direction, measured from its new lowest point: a flat end becomes a bull
 * nose with corner `radial`, a bull nose or ball gets a corner larger by `radial`; cone and hollow ends are worked out
 * numerically. Never higher than the end itself, so a tip placed on the grown end never cuts with the real one.
 */
export function toolEnd(p: ToolProfile, radial = 0): ToolEnd {
    const R = p.radius;
    const s = Math.max(0, radial);
    if (s <= 0) {
        return { radius: R, height: (r) => profileHeight(p, Math.min(r, R)), flat: p.kind === 'flat', convex: p.convex };
    }
    if (p.kind === 'flat' || p.kind === 'bull') {
        const f = p.kind === 'flat' ? R : p.flat;
        const c = (p.kind === 'flat' ? 0 : p.corner) + s;
        return { radius: R + s, height: (r) => r <= f ? 0 : c - Math.sqrt(Math.max(0, c * c - (r - f) * (r - f))), flat: false, convex: true };
    }
    const n = 96;
    const around = (r: number, rho: number) => profileHeight(p, rho) + s - Math.sqrt(Math.max(0, s * s - (r - rho) * (r - rho)));
    return {
        radius: R + s,
        height: (r) => {
            let best = around(r, Math.min(r, R));
            const lo = Math.max(0, r - s);
            const hi = Math.min(R, r + s);
            for (let i = 0; i <= n; i++) {
                best = Math.min(best, around(r, lo + (hi - lo) * i / n));
            }
            return Math.max(0, best);
        },
        flat: false,
        convex: p.convex,
    };
}

// ---- The drop-cutter field ----

/** Running maximum over [i - w, i + w] along `lines` lines of `n` values each (monotonic queue, O(n) per line). */
function slide(src: Float32Array, dst: Float32Array, lines: number, lineStep: number, n: number, step: number, w: number, q: Int32Array): void {
    for (let l = 0; l < lines; l++) {
        const o = l * lineStep;
        let head = 0;
        let tail = 0;
        let next = 0;
        for (let i = 0; i < n; i++) {
            const last = Math.min(n - 1, i + w);
            while (next <= last) {
                const v = src[o + next * step];
                while (tail > head && src[o + q[tail - 1] * step] <= v) {
                    tail--;
                }
                q[tail++] = next++;
            }
            while (q[head] < i - w) {
                head++;
            }
            dst[o + i * step] = src[o + q[head] * step];
        }
    }
}

/** Running maximum along the grid's diagonals (direction +1 +1, or +1 -1 when `anti`). */
function slideDiagonals(src: Float32Array, dst: Float32Array, nx: number, ny: number, anti: boolean, w: number, q: Int32Array): void {
    const step = anti ? 1 - nx : 1 + nx;
    const line = (o: number, n: number) => {
        let head = 0;
        let tail = 0;
        let next = 0;
        for (let i = 0; i < n; i++) {
            const last = Math.min(n - 1, i + w);
            while (next <= last) {
                const v = src[o + next * step];
                while (tail > head && src[o + q[tail - 1] * step] <= v) {
                    tail--;
                }
                q[tail++] = next++;
            }
            while (q[head] < i - w) {
                head++;
            }
            dst[o + i * step] = src[o + q[head] * step];
        }
    };
    if (anti) {
        for (let i = 0; i < nx; i++) {
            line((ny - 1) * nx + i, Math.min(nx - i, ny));
        }
        for (let j = 0; j < ny - 1; j++) {
            line(j * nx, Math.min(nx, j + 1));
        }
    } else {
        for (let i = 0; i < nx; i++) {
            line(i, Math.min(nx - i, ny));
        }
        for (let j = 1; j < ny; j++) {
            line(j * nx, Math.min(nx, ny - j));
        }
    }
}

/**
 * The drop-cutter field: for every cell, the lowest the tool's tip can be with its centre over the cell's centre
 * without its end going below the model at any cell centre under it. `radial` stock grows the tool (walls keep that
 * much), `axial` stock lifts the result (floors keep that much). Where the tool covers no part, the result is the floor.
 */
export function toolSurface(surface: Surface3d, tool: CamTool, extra: { radial?: number; axial?: number } = {}): Float32Array {
    const radial = extra.radial ?? 0;
    const axial = extra.axial ?? 0;
    if (!(radial >= 0) || !(axial >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    return dropField(surface, toolEnd(toolProfile(tool), radial), axial);
}

/** toolSurface for a tool end given directly. */
export function dropField(surface: Surface3d, end: ToolEnd, axial = 0): Float32Array {
    const { grid: g, model, floor } = surface;
    const { nx, ny, cellX, cellY } = g;
    const N = nx * ny;
    const R = end.radius;
    const rx = Math.floor(R / cellX + 1e-9);
    const ry = Math.floor(R / cellY + 1e-9);
    const q = new Int32Array(Math.max(nx, ny) + 1);
    const row = new Float32Array(N);
    const EPS = 1e-7;
    /** The highest model cell within radius r of each cell (the disc taken row by row with a running maximum). */
    const discMax = (r: number): Float32Array => {
        const out = new Float32Array(N).fill(-Infinity);
        const rr = r + EPS;
        const rj = Math.floor(rr / cellY);
        for (let dj = 0; dj <= rj; dj++) {
            const dy = dj * cellY;
            const w = Math.floor(Math.sqrt(Math.max(0, rr * rr - dy * dy)) / cellX);
            slide(model, row, ny, nx, nx, 1, w, q);
            for (const sj of dj ? [dj, -dj] : [0]) {
                for (let j = Math.max(0, -sj); j < Math.min(ny, ny - sj); j++) {
                    const o = j * nx;
                    const s = (j + sj) * nx;
                    for (let i = 0; i < nx; i++) {
                        const v = row[s + i];
                        if (v > out[o + i]) {
                            out[o + i] = v;
                        }
                    }
                }
            }
        }
        return out;
    };

    // The stamp. Its flat middle (where the end is at the tip's height) is exact as a disc maximum; the rest is split
    // into rings by radius, each tried from the lowest point of the end outwards and only while it can still win.
    const stamp: { di: number; dj: number; r: number; h: number }[] = [];
    for (let dj = -ry; dj <= ry; dj++) {
        for (let di = -rx; di <= rx; di++) {
            const r = Math.hypot(di * cellX, dj * cellY);
            if (r <= R + 1e-9) {
                stamp.push({ di, dj, r, h: end.flat ? 0 : end.height(Math.min(r, R)) });
            }
        }
    }
    stamp.sort((a, b) => a.r - b.r);
    let flatR = 0;
    for (const s of stamp) {
        if (s.h > 1e-12) {
            break;
        }
        flatR = s.r;
    }
    const envelope = (): Float32Array => {
        // Row dj of the stamp is a concave kernel in di, so each row of the model needs only the upper envelope of
        // copies of the kernel standing on its cells; two copies cross once, found by bisection. Beyond the stamp the
        // kernel falls away steeply (still concave), and values taken from there are thrown away.
        const out = new Float32Array(N).fill(-Infinity);
        const BIG = 1e7;
        const NONE = -(2 ** 30);
        const idx = new Int32Array(nx);
        const from = new Int32Array(nx);
        for (let dj = 0; dj <= ry; dj++) {
            const dy = dj * cellY;
            const w = Math.floor(Math.sqrt(Math.max(0, (R + 1e-9) * (R + 1e-9) - dy * dy)) / cellX);
            const K = new Float64Array(w + 1);
            for (let d = 0; d <= w; d++) {
                K[d] = -end.height(Math.min(R, Math.hypot(d * cellX, dy)));
            }
            const kern = (d: number) => {
                const a = d < 0 ? -d : d;
                return a <= w ? K[a] : K[w] - BIG * (a - w);
            };
            for (let r = 0; r < ny; r++) {
                const o = r * nx;
                let top = -1;
                for (let j = 0; j < nx; j++) {
                    const fj = model[o + j];
                    if (fj === -Infinity) {
                        continue;
                    }
                    let start = NONE;
                    while (top >= 0) {
                        const t = idx[top];
                        const ft = model[o + t];
                        let lo = from[top] > NONE ? from[top] : t - w;
                        let hi = Math.max(lo, j + w);
                        if (fj + kern(lo - j) >= ft + kern(lo - t)) {
                            hi = lo;
                        } else {
                            while (hi - lo > 1) {
                                const mid = (lo + hi) >> 1;
                                if (fj + kern(mid - j) >= ft + kern(mid - t)) {
                                    hi = mid;
                                } else {
                                    lo = mid;
                                }
                            }
                        }
                        if (from[top] > NONE && hi <= from[top]) {
                            top--;
                            continue;
                        }
                        start = hi;
                        break;
                    }
                    top++;
                    idx[top] = j;
                    from[top] = start;
                }
                if (top < 0) {
                    continue;
                }
                // The rows of the field this model row reaches with stamp row dj (one or two).
                const lo = r - dj >= 0 ? (r - dj) * nx : -1;
                const hi = dj && r + dj < ny ? (r + dj) * nx : -1;
                let at = 0;
                for (let x = 0; x < nx; x++) {
                    while (at < top && from[at + 1] <= x) {
                        at++;
                    }
                    const c = idx[at];
                    const d = x - c;
                    if (d > w || d < -w) {
                        continue;
                    }
                    const v = model[o + c] + K[d < 0 ? -d : d];
                    if (lo >= 0 && v > out[lo + x]) {
                        out[lo + x] = v;
                    }
                    if (hi >= 0 && v > out[hi + x]) {
                        out[hi + x] = v;
                    }
                }
            }
        }
        return out;
    };
    const useEnvelope = !end.flat && end.convex;
    const best = useEnvelope ? envelope() : discMax(flatR);
    const rest = useEnvelope ? [] : stamp.filter((s) => s.r > flatR + EPS);
    if (rest.length) {
        const Q = Math.max(1, Math.min(8, Math.round((R - flatR) / Math.min(cellX, cellY))));
        const radii = Array.from({ length: Q }, (_v, i) => flatR + (R - flatR) * (i + 1) / Q);
        // Bounds per ring: the highest cell in an octagon round its outer circle, the lower of the maxima over a square
        // and over a diamond (running maxima along rows, columns and diagonals: cheap at any size).
        const tmp = new Float32Array(N);
        const pair = new Float32Array(N);
        for (let j = 0; j < ny; j++) {
            for (let i = 0; i < nx; i++) {
                const k = j * nx + i;
                pair[k] = i + 1 < nx ? Math.max(model[k], model[k + 1]) : model[k];
            }
        }
        const small = Math.min(cellX, cellY);
        const discs = radii.map((r) => {
            const out = new Float32Array(N);
            slide(model, tmp, ny, nx, nx, 1, Math.floor((r + EPS) / cellX), q);
            slide(tmp, out, nx, 1, ny, nx, Math.floor((r + EPS) / cellY), q);
            // |di| + |dj| <= A holds the disc; the diagonal maxima of the pairs hold that diamond.
            const a = Math.ceil((Math.ceil((r + EPS) * Math.SQRT2 / small) + 1) / 2);
            const dia = new Float32Array(N);
            slideDiagonals(pair, tmp, nx, ny, false, a, q);
            slideDiagonals(tmp, dia, nx, ny, true, a, q);
            for (let k = 0; k < N; k++) {
                if (dia[k] < out[k]) {
                    out[k] = dia[k];
                }
            }
            return out;
        });
        const rings = radii.map((r, i) => rest.filter((s) => s.r <= r + EPS && (i === 0 || s.r > radii[i - 1] + EPS)).sort((a, b) => a.h - b.h));
        const ringStart = new Int32Array(Q + 1);
        rings.forEach((ring, i) => {
            ringStart[i + 1] = ringStart[i] + ring.length;
        });
        const all = rings.flat();
        const di = Int32Array.from(all, (s) => s.di);
        const dj = Int32Array.from(all, (s) => s.dj);
        const hk = Float64Array.from(all, (s) => s.h);
        const lin = Int32Array.from(all, (s) => s.dj * nx + s.di);
        const ringLow = Float64Array.from(rings, (ring) => ring.length ? ring[0].h : Infinity);
        const order = new Int32Array(Q);
        const bound = new Float64Array(Q);
        const R2 = (R + 1e-9) * (R + 1e-9);
        for (let j = 0; j < ny; j++) {
            const inY = j >= ry && j < ny - ry;
            // Where the tool touched for the cell before: usually nearly the answer here, which lets more be skipped.
            let contact = -1;
            for (let i = 0; i < nx; i++) {
                const k = j * nx + i;
                let b = best[k];
                if (contact >= 0) {
                    const ci = contact % nx;
                    const dx = (ci - i) * cellX;
                    const dy = ((contact - ci) / nx - j) * cellY;
                    const r2 = dx * dx + dy * dy;
                    if (r2 <= R2) {
                        const r = Math.sqrt(r2);
                        const v = model[contact] - (r <= flatR + EPS ? 0 : end.height(Math.min(r, R)));
                        if (v > b) {
                            b = v;
                        } else {
                            contact = -1;
                        }
                    } else {
                        contact = -1;
                    }
                }
                // Rings by their best possible value, highest first.
                let n = 0;
                for (let r = 0; r < Q; r++) {
                    const v = discs[r][k] - ringLow[r];
                    if (v > b) {
                        let at = n++;
                        while (at > 0 && bound[at - 1] < v) {
                            bound[at] = bound[at - 1];
                            order[at] = order[at - 1];
                            at--;
                        }
                        bound[at] = v;
                        order[at] = r;
                    }
                }
                const inside = inY && i >= rx && i < nx - rx;
                for (let o = 0; o < n; o++) {
                    if (bound[o] <= b) {
                        break;
                    }
                    const r = order[o];
                    const lm = discs[r][k];
                    for (let t = ringStart[r]; t < ringStart[r + 1]; t++) {
                        const h = hk[t];
                        if (lm - h <= b) {
                            break;
                        }
                        let m: number;
                        if (inside) {
                            m = k + lin[t];
                        } else {
                            const ii = i + di[t];
                            const jj = j + dj[t];
                            if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) {
                                continue;
                            }
                            m = jj * nx + ii;
                        }
                        const v = model[m] - h;
                        if (v > b) {
                            b = v;
                            contact = m;
                        }
                    }
                }
                best[k] = b;
            }
        }
    }
    const out = new Float32Array(N);
    for (let k = 0; k < N; k++) {
        const b = best[k];
        out[k] = b > -Infinity ? Math.max(floor, b + axial) : floor;
    }
    return out;
}

/** The drop-cutter at any XY (not only cell centres) over the model's cells: the slow, exact one, for a few points. */
export function pointDrop(surface: Surface3d, end: ToolEnd, axial = 0): (x: number, y: number) => number {
    const { grid: g, model, floor } = surface;
    const R = end.radius;
    return (x, y) => {
        const i0 = Math.max(0, Math.ceil((x - R - g.x0) / g.cellX - 0.5));
        const i1 = Math.min(g.nx - 1, Math.floor((x + R - g.x0) / g.cellX - 0.5));
        const j0 = Math.max(0, Math.ceil((y - R - g.y0) / g.cellY - 0.5));
        const j1 = Math.min(g.ny - 1, Math.floor((y + R - g.y0) / g.cellY - 0.5));
        let best = -Infinity;
        for (let j = j0; j <= j1; j++) {
            const dy = g.y0 + (j + 0.5) * g.cellY - y;
            for (let i = i0; i <= i1; i++) {
                const m = model[j * g.nx + i];
                if (m === -Infinity || m <= best) {
                    continue;
                }
                const dx = g.x0 + (i + 0.5) * g.cellX - x;
                const r = Math.sqrt(dx * dx + dy * dy);
                if (r <= R + 1e-9) {
                    const v = m - end.height(Math.min(r, R));
                    if (v > best) {
                        best = v;
                    }
                }
            }
        }
        return best > -Infinity ? Math.max(floor, best + axial) : floor;
    };
}

/** The field raised to the highest value of each cell's 3 x 3 neighbourhood: safe to interpolate anywhere in a cell. */
export function growField(field: Float32Array, g: Grid): Float32Array {
    const q = new Int32Array(Math.max(g.nx, g.ny));
    const tmp = new Float32Array(field.length);
    const out = new Float32Array(field.length);
    slide(field, tmp, g.ny, g.nx, g.nx, 1, 1, q);
    slide(tmp, out, g.nx, 1, g.ny, g.nx, 1, q);
    return out;
}

// ---- Heights along runs ----

/** The tip height at any XY, bilinear between cell centres (held at the nearest edge outside the grid). */
export function dropAt(field: ArrayLike<number>, g: Grid, x: number, y: number): number {
    const fx = Math.min(g.nx - 1, Math.max(0, (x - g.x0) / g.cellX - 0.5));
    const fy = Math.min(g.ny - 1, Math.max(0, (y - g.y0) / g.cellY - 0.5));
    const i = Math.min(g.nx - 2, Math.floor(fx));
    const j = Math.min(g.ny - 2, Math.floor(fy));
    const tx = fx - i;
    const ty = fy - j;
    const k = j * g.nx + i;
    const a = field[k];
    const b = field[k + 1];
    const c = field[k + g.nx];
    const d = field[k + g.nx + 1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/**
 * The tip height at any XY for cutting: bilinear where the field is smooth, the highest of the four cell centres
 * around where they differ by more than `jump` (a steep or broken field, as beside a wall, where a straight
 * interpolation would let the tool down too soon).
 */
export function safeDropAt(field: ArrayLike<number>, g: Grid, x: number, y: number, jump: number): number {
    const fx = Math.min(g.nx - 1, Math.max(0, (x - g.x0) / g.cellX - 0.5));
    const fy = Math.min(g.ny - 1, Math.max(0, (y - g.y0) / g.cellY - 0.5));
    const i = Math.min(g.nx - 2, Math.floor(fx));
    const j = Math.min(g.ny - 2, Math.floor(fy));
    const tx = fx - i;
    const ty = fy - j;
    const k = j * g.nx + i;
    const a = field[k];
    const b = field[k + 1];
    const c = field[k + g.nx];
    const d = field[k + g.nx + 1];
    const hi = Math.max(a, b, c, d);
    if (hi - Math.min(a, b, c, d) > jump) {
        return hi;
    }
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/** The corner difference above which safeDropAt holds the highest corner: a slope of about 55 degrees over a cell. */
export const steepJump = (g: Grid): number => 2 * Math.max(g.cellX, g.cellY);

/** Distance from p to the segment ab in 3D. */
function toSegment3(p: Vec3, a: Vec3, b: Vec3): number {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1], p[2] - a[2] - t * d[2]);
}

/** The polyline with every point left out that lies within the tolerance of the line between the points kept around it. */
export function thinPoints(pts: Vec3[], tolerance: number): Vec3[] {
    const n = pts.length;
    if (n <= 2) {
        return pts.slice();
    }
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const stack: [number, number][] = [[0, n - 1]];
    while (stack.length) {
        const [a, b] = stack.pop()!;
        let worst = -1;
        let at = -1;
        for (let i = a + 1; i < b; i++) {
            const d = toSegment3(pts[i], pts[a], pts[b]);
            if (d > worst) {
                worst = d;
                at = i;
            }
        }
        if (at > 0 && worst > tolerance) {
            keep[at] = 1;
            stack.push([a, at], [at, b]);
        }
    }
    return pts.filter((_p, i) => keep[i]);
}

/** Points from a to b no further apart than `step`, both ends included. */
export function densify(a: P2, b: P2, step: number): P2[] {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(step, 1e-6) - 1e-9));
    return Array.from({ length: n + 1 }, (_v, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n] as P2);
}

/** The points of a straight XY run with their tip heights, sampled every `step` and thinned to the tolerance. */
export function dropAlong(field: ArrayLike<number>, g: Grid, a: P2, b: P2, step: number, tolerance = 0.01): Vec3[] {
    return thinPoints(densify(a, b, step).map(([x, y]) => [x, y, dropAt(field, g, x, y)] as Vec3), tolerance);
}

// ---- Areas at a level ----

const SCALE = 1e7;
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

/** Loops (outer ones counter-clockwise, holes clockwise) joined into regions. */
export function unionLoops(loops: P2[][]): Region2[] {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(loops.filter((l) => l.length >= 3).map(toPath), ClipperLib.PolyType.ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    c.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return fromTree(tree);
}

/** Regions combined: their intersection, a minus b, or their union. */
export function combineRegions(a: Region2[], b: Region2[], how: 'intersection' | 'difference' | 'union'): Region2[] {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(pathsOf(a), ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(pathsOf(b), ClipperLib.PolyType.ptClip, true);
    const tree = new ClipperLib.PolyTree();
    const type = how === 'intersection' ? ClipperLib.ClipType.ctIntersection : how === 'difference' ? ClipperLib.ClipType.ctDifference : ClipperLib.ClipType.ctUnion;
    c.Execute(type, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return fromTree(tree);
}

/** A closed loop with points left out that lie within the tolerance of the line between their kept neighbours. */
function thinLoop(loop: P2[], tolerance: number): P2[] {
    if (loop.length <= 4) {
        return loop;
    }
    // Split at the point farthest from the first, so both halves are open runs.
    let far = 0;
    let farD = -1;
    loop.forEach((p, i) => {
        const d = Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]);
        if (d > farD) {
            farD = d;
            far = i;
        }
    });
    const as3 = (pts: P2[]) => pts.map((p) => [p[0], p[1], 0] as Vec3);
    const a = thinPoints(as3(loop.slice(0, far + 1)), tolerance);
    const b = thinPoints(as3([...loop.slice(far), loop[0]]), tolerance);
    return [...a, ...b.slice(1, -1)].map((p) => [p[0], p[1]] as P2);
}

/**
 * An outline whose points are right, made right between them too: wherever the true edge of the area (tip height at
 * most z) is farther than `e` from the middle of a piece, a point is put on the edge there, and so on for the two
 * halves. This is what brings back the round of a corner and the point of a sharp one, which pieces from cell to cell
 * cut off.
 */
function trueOutline(loop: P2[], z: number, e: number, exact: (x: number, y: number) => number, within: number): P2[] {
    const n = loop.length;
    const allowed = (x: number, y: number): boolean => exact(x, y) <= z;
    // Which side of the way round the area lies on: read off the first piece that tells.
    let side = 1;
    for (let k = 0; k < Math.min(n, 24); k++) {
        const i = Math.floor(k * n / Math.min(n, 24));
        const a = loop[i];
        const b = loop[(i + 1) % n];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-9) {
            continue;
        }
        const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
        const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const left = allowed(mx + e * nx, my + e * ny);
        if (left !== allowed(mx - e * nx, my - e * ny)) {
            side = left ? 1 : -1;
            break;
        }
    }
    const out: P2[] = [];
    const between = (a: P2, b: P2, depth: number): void => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (depth >= 7 || len < 4 * e) {
            return;
        }
        // Unit normal, towards the area if `side` has it right.
        const [nx, ny] = [-side * (b[1] - a[1]) / len, side * (b[0] - a[0]) / len];
        const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const at = (d: number): boolean => allowed(mx + d * nx, my + d * ny);
        const inside = at(e);
        if (inside !== at(-e)) {
            return;
        }
        // The edge is farther off. Looked for on both sides, the likelier first: towards the area when the middle
        // is not in it, away from it otherwise.
        let dir = inside ? -1 : 1;
        let near = e;
        let far = 0;
        for (const d of [len / 8, len / 4, len / 2, len]) {
            if (d <= near) {
                continue;
            }
            if (at(dir * d) !== inside) {
                far = d;
                break;
            }
            if (at(-dir * d) !== inside) {
                far = d;
                dir = -dir;
                break;
            }
            near = d;
        }
        if (!far) {
            return;
        }
        while (far - near > within) {
            const mid = (near + far) / 2;
            if (at(dir * mid) === inside) {
                near = mid;
            } else {
                far = mid;
            }
        }
        // The point on the side that is in the area.
        const d = dir * (inside ? near : far);
        const p: P2 = [mx + d * nx, my + d * ny];
        between(a, p, depth + 1);
        out.push(p);
        between(p, b, depth + 1);
    };
    for (let i = 0; i < n; i++) {
        out.push(loop[i]);
        between(loop[i], loop[(i + 1) % n], 0);
    }
    return out;
}

/** How levelRegions places crossings where the field jumps by more than `jump` between two cell centres. */
export interface StepRefine {
    jump: number;
    /** The exact tip height at a point: the crossing is found along the edge by halving. Without it, at the inside centre. */
    exact?: (x: number, y: number) => number;
    /** With `exact`: halve until the crossing is known this closely (mm); six halvings without it. */
    within?: number;
}

/**
 * The areas where the tip may be at height z (field <= z) as regions in XY: marching squares over the cell centres
 * with the crossings placed linearly between them (or, with `steps`, refined where the field jumps, as beside a wall
 * where a straight interpolation would put the edge too far in), loops chained (outer ones counter-clockwise, holes
 * clockwise), thinned to the tolerance. Nothing reaches past the outermost cell centres.
 */
export function levelRegions(field: ArrayLike<number>, g: Grid, z: number, tolerance = 0.01, steps?: StepRefine): Region2[] {
    const { nx, ny } = g;
    const W = nx + 2;
    const H = ny + 2;
    const val = (i: number, j: number): number => i < 0 || j < 0 || i >= nx || j >= ny ? Infinity : field[j * nx + i];
    const px = (i: number) => g.x0 + (i + 0.5) * g.cellX;
    const py = (j: number) => g.y0 + (j + 0.5) * g.cellY;
    // Edges between node (i, j) and (i + 1, j) or (i, j + 1), numbered over the grid with a ring of nodes around it.
    const hEdge = (i: number, j: number) => 2 * ((j + 1) * W + (i + 1));
    const vEdge = (i: number, j: number) => 2 * ((j + 1) * W + (i + 1)) + 1;
    const next = new Int32Array(2 * W * H).fill(-1);
    const pts = new Float64Array(4 * W * H);
    const cross = (id: number, i0: number, j0: number, i1: number, j1: number) => {
        const a = val(i0, j0);
        const b = val(i1, j1);
        // From the node inside towards the one outside; at the inside node when the outside is beyond the grid.
        const [fi, fo, si, sj, oi, oj] = a <= z ? [a, b, i0, j0, i1, j1] : [b, a, i1, j1, i0, j0];
        let t = Number.isFinite(fo) && fo !== fi ? (z - fi) / (fo - fi) : 0;
        if (steps && Number.isFinite(fo) && fo - fi > steps.jump) {
            t = 0;
            if (steps.exact) {
                let hi = 1;
                const span = Math.hypot(px(oi) - px(si), py(oj) - py(sj));
                const halvings = steps.within && steps.within > 0 ? Math.min(40, Math.max(6, Math.ceil(Math.log2(span / steps.within)))) : 6;
                for (let k = 0; k < halvings; k++) {
                    const mid = (t + hi) / 2;
                    if (steps.exact(px(si) + (px(oi) - px(si)) * mid, py(sj) + (py(oj) - py(sj)) * mid) <= z) {
                        t = mid;
                    } else {
                        hi = mid;
                    }
                }
            }
        }
        pts[2 * id] = px(si) + (px(oi) - px(si)) * t;
        pts[2 * id + 1] = py(sj) + (py(oj) - py(sj)) * t;
    };
    const ids = [0, 0, 0, 0];
    const exits: boolean[] = [false, false, false, false];
    for (let j = -1; j < ny; j++) {
        for (let i = -1; i < nx; i++) {
            const v0 = val(i, j);
            const v1 = val(i + 1, j);
            const v2 = val(i + 1, j + 1);
            const v3 = val(i, j + 1);
            const in0 = v0 <= z;
            const in1 = v1 <= z;
            const in2 = v2 <= z;
            const in3 = v3 <= z;
            if (in0 === in1 && in1 === in2 && in2 === in3) {
                continue;
            }
            // The crossings walking round the square counter-clockwise; an exit goes from inside to outside.
            let n = 0;
            const edge = (inA: boolean, inB: boolean, id: number, i0: number, j0: number, i1: number, j1: number) => {
                if (inA !== inB) {
                    cross(id, i0, j0, i1, j1);
                    ids[n] = id;
                    exits[n] = inA;
                    n++;
                }
            };
            edge(in0, in1, hEdge(i, j), i, j, i + 1, j);
            edge(in1, in2, vEdge(i + 1, j), i + 1, j, i + 1, j + 1);
            edge(in2, in3, hEdge(i, j + 1), i + 1, j + 1, i, j + 1);
            edge(in3, in0, vEdge(i, j), i, j + 1, i, j);
            // Each exit runs to the next entry, cutting off an outside corner; in a saddle whose middle is outside, to
            // the entry before it, cutting off an inside corner.
            const joined = n !== 4 || (v0 + v1 + v2 + v3) / 4 <= z;
            for (let k = 0; k < n; k++) {
                if (exits[k]) {
                    next[ids[k]] = ids[(k + (joined ? 1 : n - 1)) % n];
                }
            }
        }
    }
    const loops: P2[][] = [];
    for (let s = 0; s < next.length; s++) {
        if (next[s] < 0) {
            continue;
        }
        const loop: P2[] = [];
        let e = s;
        while (e >= 0 && next[e] >= 0) {
            const p: P2 = [pts[2 * e], pts[2 * e + 1]];
            const last = loop[loop.length - 1];
            if (!last || Math.abs(last[0] - p[0]) > 1e-9 || Math.abs(last[1] - p[1]) > 1e-9) {
                loop.push(p);
            }
            const to = next[e];
            next[e] = -1;
            e = to;
        }
        if (loop.length > 1 && Math.abs(loop[0][0] - loop[loop.length - 1][0]) < 1e-9 && Math.abs(loop[0][1] - loop[loop.length - 1][1]) < 1e-9) {
            loop.pop();
        }
        if (loop.length >= 3) {
            // Placed against the triangles: half the tolerance for the outline's own points, half for thinning them.
            const fine = steps?.exact && steps.within;
            const thin = fine ? thinLoop(trueOutline(loop, z, tolerance / 2, steps.exact!, steps.within!), tolerance / 2) : thinLoop(loop, tolerance);
            if (thin.length >= 3) {
                loops.push(thin);
            }
        }
    }
    return unionLoops(loops);
}

/** The cells where a mask is set, as regions whose edges run halfway between set and unset cell centres. */
export function maskRegions(mask: ArrayLike<number>, g: Grid, tolerance = 0.01): Region2[] {
    const f = new Float32Array(g.nx * g.ny);
    for (let k = 0; k < f.length; k++) {
        f[k] = mask[k] ? 0 : 1;
    }
    return levelRegions(f, g, 0.5, tolerance);
}
