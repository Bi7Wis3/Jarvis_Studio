// The stock standing when an operation runs, as the lowest tip height at which its tool clears it: the links of the
// 3D strategies (link3d.ts linkTo) keep their safe distance from it as well as from the part.

import type { JobGeometry, Linking } from './job';
import type { StandingStock } from './limits3d';
import { profileHeight, stockGrid, stockHeights, type ToolProfile } from './simulate';

/** The lowest the tool's tip may be at a point without touching the stock (-Infinity where none is in reach). */
export type StockClear = (x: number, y: number) => number;

/** Whether an operation's links go below the retract height, so need the standing stock (minimum retraction, shortest path). */
export const linksNeedStock = (linking: Pick<Linking, 'retraction'> | undefined): boolean =>
    !!linking?.retraction && linking.retraction !== 'full';

/**
 * The tool's clearance over a height-field stock. Each cell is taken as a column over its whole square (the heights
 * are sampled at the cell centres), so the result is never lower than the true one; it may be higher by about a cell.
 * The tool's end is looked at in rings: the highest stock within each ring less the end's height at its inner edge.
 */
export function stockClearance(stock: StandingStock, profile: ToolProfile): StockClear {
    const R = profile.radius;
    const src = stock.grid;
    // Pooled (highest of each block) so the tool's radius spans no more than about 8 cells: same or higher, never lower.
    const f = Math.max(1, Math.ceil(R / 8 / Math.max(src.cellX, src.cellY)));
    const cx = src.cellX * f;
    const cy = src.cellY * f;
    const half = Math.hypot(cx, cy) / 2;
    const pad = Math.ceil((R + 2 * half) / Math.min(cx, cy)) + 1;
    const mx = Math.ceil(src.nx / f);
    const my = Math.ceil(src.ny / f);
    const nx = mx + 2 * pad;
    const ny = my + 2 * pad;
    const N = nx * ny;
    const h = new Float32Array(N).fill(-Infinity);
    for (let j = 0; j < src.ny; j++) {
        for (let i = 0; i < src.nx; i++) {
            const v = stock.heights[j * src.nx + i];
            const k = (Math.floor(j / f) + pad) * nx + Math.floor(i / f) + pad;
            if (v > h[k]) {
                h[k] = v;
            }
        }
    }
    // Rings by equal steps of the end's height (one for a flat end).
    const rise = profileHeight(profile, R);
    const M = rise > 1e-9 ? 6 : 1;
    const radii = [0];
    for (let m = 1; m < M; m++) {
        let lo = 0;
        let hi = R;
        for (let it = 0; it < 40; it++) {
            const mid = (lo + hi) / 2;
            if (profileHeight(profile, mid) < rise * m / M) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        radii.push(lo);
    }
    radii.push(R);
    // How far along a row each row offset reaches within a distance of a cell's centre (plus half a cell, as the
    // point asked about may lie anywhere in its cell).
    const reach = (rho: number, b: number): number => {
        const dy = Math.max(0, Math.abs(b) * cy - cy / 2);
        const r = rho + half;
        if (dy >= r) {
            return -1;
        }
        return Math.floor((Math.sqrt(r * r - dy * dy) + cx / 2) / cx);
    };
    const B = pad;
    const most = reach(R, 0);
    // Highest along each row within a cells either side, for a = 0 .. most.
    const rows: Float32Array[] = [h];
    for (let a = 1; a <= most; a++) {
        const prev = rows[a - 1];
        const next = new Float32Array(N);
        for (let j = 0; j < ny; j++) {
            const o = j * nx;
            for (let i = 0; i < nx; i++) {
                next[o + i] = Math.max(prev[o + Math.max(0, i - 1)], prev[o + Math.min(nx - 1, i + 1)], prev[o + i]);
            }
        }
        rows.push(next);
    }
    const out = new Float32Array(N).fill(-Infinity);
    const disk = new Float32Array(N);
    for (let m = 0; m < M; m++) {
        const rho = radii[m + 1];
        const drop = profileHeight(profile, radii[m]);
        disk.fill(-Infinity);
        for (let b = -B; b <= B; b++) {
            const a = reach(rho, b);
            if (a < 0) {
                continue;
            }
            const row = rows[Math.min(a, most)];
            for (let j = Math.max(0, -b); j < Math.min(ny, ny - b); j++) {
                const o = j * nx;
                const s = (j + b) * nx;
                for (let i = 0; i < nx; i++) {
                    const v = row[s + i];
                    if (v > disk[o + i]) {
                        disk[o + i] = v;
                    }
                }
            }
        }
        for (let k = 0; k < N; k++) {
            const v = disk[k] - drop;
            if (v > out[k]) {
                out[k] = v;
            }
        }
    }
    const x0 = src.x0 - pad * cx;
    const y0 = src.y0 - pad * cy;
    return (x, y) => {
        const i = Math.floor((x - x0) / cx);
        const j = Math.floor((y - y0) / cy);
        return i < 0 || j < 0 || i >= nx || j >= ny ? -Infinity : out[j * nx + i];
    };
}

/**
 * The stock an operation's links keep clear of, worked out when first asked: the stock as the job's earlier
 * operations leave it, or without that the fresh stock of the job (box, cylinder or stock solid).
 */
export function linkStock(g: Pick<JobGeometry, 'stock' | 'round' | 'stockTop'>, profile: ToolProfile, standing?: StandingStock): () => StockClear {
    let made: StockClear | null = null;
    return () => {
        if (!made) {
            const s = standing ?? (() => {
                const grid = stockGrid(g.stock);
                return { grid, heights: stockHeights(g, grid) };
            })();
            made = stockClearance(s, profile);
        }
        return made;
    };
}
