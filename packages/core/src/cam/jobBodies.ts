// Bodies a milling job uses besides its part: stock from a solid or an extruded sketch (its top seen along the tool,
// for the simulation) and fixtures (warned of where a toolpath reaches into them). Machining coordinates, mm.

import { unitScale, type Frame, type JobGeometry, type Stock, type StockBody, type StockTop, type Vec3 } from './job';
import { eulerToMat } from '../mates/math';
import { modelHeights, type Grid } from './simulate';
import type { Toolpath } from './toolpath';
import { num, type CamTool } from './tools';

/** Most cells of a stock top or fixture grid. */
const MAX_CELLS = 40000;

function gridOver(x0: number, y0: number, x1: number, y1: number, finest: number): Grid {
    const w = Math.max(x1 - x0, 1e-6);
    const h = Math.max(y1 - y0, 1e-6);
    const cell = Math.max(finest, Math.sqrt(w * h / MAX_CELLS));
    const nx = Math.max(2, Math.round(w / cell));
    const ny = Math.max(2, Math.round(h / cell));
    return { x0, y0, cellX: w / nx, cellY: h / ny, nx, ny };
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross2 = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

/** Even-odd: inside an odd number of the loops. */
function insideLoops(loops: [number, number][][], a: number, c: number): boolean {
    let inside = false;
    for (const loop of loops) {
        for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
            const [xi, yi] = loop[i];
            const [xj, yj] = loop[j];
            if ((yi > c) !== (yj > c) && a < (xj - xi) * (c - yi) / (yj - yi) + xi) {
                inside = !inside;
            }
        }
    }
    return inside;
}

/** The highest point of an extruded outline on the line straight down through (x, y), or null when it misses. */
function prismTop(b: Extract<StockBody, { kind: 'prism' }>, frame: Frame, x: number, y: number, bottom: number, top: number): number | null {
    const at: Vec3 = [0, 1, 2].map((k) => frame.origin[k] + x * frame.x[k] + y * frame.y[k] - b.origin[k]) as Vec3;
    const [a0, c0, w0] = [dot(at, b.u), dot(at, b.v), dot(at, b.normal)];
    const [da, dc, dw] = [dot(frame.z, b.u), dot(frame.z, b.v), dot(frame.z, b.normal)];
    const [wlo, whi] = [Math.min(b.from, b.to), Math.max(b.from, b.to)];
    let lo = bottom;
    let hi = top;
    if (Math.abs(dw) < 1e-12) {
        if (w0 < wlo - 1e-9 || w0 > whi + 1e-9) {
            return null;
        }
    } else {
        const s1 = (wlo - w0) / dw;
        const s2 = (whi - w0) / dw;
        lo = Math.max(lo, Math.min(s1, s2));
        hi = Math.min(hi, Math.max(s1, s2));
    }
    if (lo > hi + 1e-9) {
        return null;
    }
    if (Math.abs(da) < 1e-12 && Math.abs(dc) < 1e-12) {
        return insideLoops(b.loops, a0, c0) ? hi : null;
    }
    if (insideLoops(b.loops, a0 + hi * da, c0 + hi * dc)) {
        return hi;
    }
    // Outside at the top: the stock ends just below the highest crossing of the outline.
    let best: number | null = null;
    for (const loop of b.loops) {
        for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
            const [px, py] = loop[j];
            const ex = loop[i][0] - px;
            const ey = loop[i][1] - py;
            const denom = cross2(da, dc, ex, ey);
            if (Math.abs(denom) < 1e-15) {
                continue;
            }
            const rx = px - a0;
            const ry = py - c0;
            const s = cross2(rx, ry, ex, ey) / denom;
            const t = cross2(rx, ry, da, dc) / denom;
            if (t >= 0 && t <= 1 && s >= lo - 1e-9 && s < hi && (best === null || s > best)) {
                best = s;
            }
        }
    }
    return best;
}

/** The top of a stock body seen along the tool, over the stock box (cells without stock at the box's bottom). */
export function stockTopOf(g: Pick<JobGeometry, 'frame' | 'stock'>, body: StockBody): StockTop {
    const { min, max } = g.stock;
    const grid = gridOver(min[0], min[1], max[0], max[1], 0.1);
    const bottom = min[2];
    const top = max[2];
    let z: ArrayLike<number>;
    if (body.kind === 'mesh') {
        z = modelHeights(body.positions, body.indices ?? null, g.frame, grid);
    } else {
        const out = new Float64Array(grid.nx * grid.ny);
        for (let j = 0; j < grid.ny; j++) {
            for (let i = 0; i < grid.nx; i++) {
                const h = prismTop(body, g.frame, grid.x0 + (i + 0.5) * grid.cellX, grid.y0 + (j + 0.5) * grid.cellY, bottom, top);
                out[j * grid.nx + i] = h ?? -Infinity;
            }
        }
        z = out;
    }
    const heights = Array.from(z, (h) => Number((Number.isFinite(h) ? Math.min(top, Math.max(bottom, h)) : bottom).toFixed(4)));
    return { ...grid, z: heights };
}

/** The fresh stock's height at a point, from a stock top (nearest cell). */
export function stockTopAt(t: StockTop, x: number, y: number): number {
    const i = Math.min(t.nx - 1, Math.max(0, Math.floor((x - t.x0) / t.cellX)));
    const j = Math.min(t.ny - 1, Math.max(0, Math.floor((y - t.y0) / t.cellY)));
    return t.z[j * t.nx + i];
}

/**
 * A sketch's closed outlines as a stock body: extruded against the sketch's normal (along it when `reverse`), starting
 * `sketchOffset` out from the plane on the other side, `thickness` thick; thickness 0 reaches to the far side of the
 * part (`points`, model coordinates).
 */
export function sketchStockBody(loops: [number, number][][], plane: { origin: Vec3; u: Vec3; v: Vec3; normal: Vec3 }, stock: Pick<Stock, 'sketchOffset' | 'thickness' | 'reverse'>, points: ArrayLike<number>): StockBody {
    const offset = stock.sketchOffset ?? 0;
    const thickness = stock.thickness ?? 0;
    if (!Number.isFinite(offset) || !(thickness >= 0)) {
        throw new Error('The stock thickness must be 0 or more');
    }
    if (!loops.length) {
        throw new Error('The stock sketch has no closed outline');
    }
    const sign = stock.reverse ? 1 : -1;
    let reach = 0;
    for (let i = 0; i + 2 < points.length; i += 3) {
        const along = sign * ((points[i] - plane.origin[0]) * plane.normal[0] + (points[i + 1] - plane.origin[1]) * plane.normal[1] + (points[i + 2] - plane.origin[2]) * plane.normal[2]);
        reach = Math.max(reach, along);
    }
    const length = thickness > 0 ? thickness : offset + reach;
    if (!(length > 1e-9)) {
        throw new Error('The stock has no thickness: the part lies on the other side of the sketch, so give a thickness or reverse the direction');
    }
    return { kind: 'prism', loops, origin: plane.origin, u: plane.u, v: plane.v, normal: plane.normal, from: -offset * sign, to: (length - offset) * sign };
}

/** Where a part is placed in the project: position and rotation (XYZ degrees), as `Part` keeps them. */
export interface Placed {
    position: Vec3;
    rotation: Vec3;
}

/** Another part's mesh points (own frame) in the job's part's own frame, through both parts' places in the project. */
export function placedPositions(positions: ArrayLike<number>, from: Placed, into: Placed): Float64Array {
    const a = eulerToMat(from.rotation);
    const b = eulerToMat(into.rotation);
    const out = new Float64Array(positions.length);
    for (let i = 0; i + 2 < positions.length; i += 3) {
        const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
        // Into the world, then back out through the job's part (its rotation's transpose).
        const w0 = a[0] * x + a[1] * y + a[2] * z + from.position[0] - into.position[0];
        const w1 = a[3] * x + a[4] * y + a[5] * z + from.position[1] - into.position[1];
        const w2 = a[6] * x + a[7] * y + a[8] * z + from.position[2] - into.position[2];
        out[i] = b[0] * w0 + b[3] * w1 + b[6] * w2;
        out[i + 1] = b[1] * w0 + b[4] * w1 + b[7] * w2;
        out[i + 2] = b[2] * w0 + b[5] * w1 + b[8] * w2;
    }
    return out;
}

/** A fixture as the job sees it: its name and its mesh in the job's part's own frame. */
export interface FixtureBody {
    name: string;
    positions: ArrayLike<number>;
    indices?: ArrayLike<number> | null;
}

/**
 * Where a toolpath's tool reaches into a fixture, one line per operation and fixture: the fixture is taken as its top
 * seen along the tool (anything under an overhang counts as fixture), and the tool as its tip widened to its radius.
 */
export function fixtureWarnings(frame: Frame, fixtures: FixtureBody[], paths: { name: string; tool: CamTool; path: Toolpath | null }[]): string[] {
    const out: string[] = [];
    const used = paths.filter((p) => p.path && p.path.moves.length);
    if (!used.length) {
        return out;
    }
    const radiusOf = (tool: CamTool) => Math.max(0, num(tool.body, 'diameter') * unitScale(tool) / 2);
    const widest = Math.max(...used.map((p) => radiusOf(p.tool)));
    for (const fixture of fixtures) {
        const lo: Vec3 = [Infinity, Infinity, Infinity];
        const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
        const p = fixture.positions;
        for (let i = 0; i + 2 < p.length; i += 3) {
            const rel: Vec3 = [p[i] - frame.origin[0], p[i + 1] - frame.origin[1], p[i + 2] - frame.origin[2]];
            const local: Vec3 = [dot(rel, frame.x), dot(rel, frame.y), dot(rel, frame.z)];
            for (let k = 0; k < 3; k++) {
                lo[k] = Math.min(lo[k], local[k]);
                hi[k] = Math.max(hi[k], local[k]);
            }
        }
        if (!(hi[0] >= lo[0])) {
            continue;
        }
        const grid = gridOver(lo[0] - widest - 0.5, lo[1] - widest - 0.5, hi[0] + widest + 0.5, hi[1] + widest + 0.5, 0.5);
        const heights = modelHeights(fixture.positions, fixture.indices ?? null, frame, grid);
        const widened = new Map<number, Float32Array>();
        const within = (r: number): Float32Array => {
            const key = Math.round(r * 1e4);
            let w = widened.get(key);
            if (!w) {
                w = new Float32Array(heights.length).fill(-Infinity);
                const ri = Math.ceil(r / grid.cellX);
                const rj = Math.ceil(r / grid.cellY);
                for (let j = 0; j < grid.ny; j++) {
                    for (let i = 0; i < grid.nx; i++) {
                        const h = heights[j * grid.nx + i];
                        if (h === -Infinity) {
                            continue;
                        }
                        for (let b = Math.max(0, j - rj); b <= Math.min(grid.ny - 1, j + rj); b++) {
                            for (let a = Math.max(0, i - ri); a <= Math.min(grid.nx - 1, i + ri); a++) {
                                const dx = Math.max(0, Math.abs(a - i) - 1) * grid.cellX;
                                const dy = Math.max(0, Math.abs(b - j) - 1) * grid.cellY;
                                const k = b * grid.nx + a;
                                if (dx * dx + dy * dy <= r * r && h > w[k]) {
                                    w[k] = h;
                                }
                            }
                        }
                    }
                }
                widened.set(key, w);
            }
            return w;
        };
        const step = Math.min(grid.cellX, grid.cellY) / 2;
        for (const { name, tool, path } of used) {
            const r = radiusOf(tool);
            const top = within(r);
            const moves = path!.moves;
            let hit: Vec3 | null = null;
            for (let m = 1; m < moves.length && !hit; m++) {
                const a = moves[m - 1].to;
                const b = moves[m].to;
                if (Math.min(a[2], b[2]) >= hi[2] - 1e-3
                    || Math.max(a[0], b[0]) < lo[0] - r || Math.min(a[0], b[0]) > hi[0] + r
                    || Math.max(a[1], b[1]) < lo[1] - r || Math.min(a[1], b[1]) > hi[1] + r) {
                    continue;
                }
                const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
                const n = Math.max(1, Math.ceil(length / step));
                for (let s = 0; s <= n; s++) {
                    const t = s / n;
                    const x = a[0] + (b[0] - a[0]) * t;
                    const y = a[1] + (b[1] - a[1]) * t;
                    const z = a[2] + (b[2] - a[2]) * t;
                    const i = Math.floor((x - grid.x0) / grid.cellX);
                    const j = Math.floor((y - grid.y0) / grid.cellY);
                    if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) {
                        continue;
                    }
                    if (z < top[j * grid.nx + i] - 1e-3) {
                        hit = [x, y, z];
                        break;
                    }
                }
            }
            if (hit) {
                const at = hit.map((v) => Number(v.toFixed(3))).join(', ');
                out.push(`${name}: the tool reaches into the fixture ${fixture.name} near X, Y, Z ${at} mm`);
            }
        }
    }
    return out;
}
