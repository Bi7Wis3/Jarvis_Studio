// Shapes, tools and checks shared by the turning tests.

import { newTool, type CamTool } from './tools';
import type { TurnAllowance } from './turnEnvelope';
import type { TurnMachine, TurnMove, TurnPath, TurnPoint } from './turning';

export const LATHE: TurnMachine = { maxRpm: 3000, minRpm: 50, rapidX: 1000, rapidZ: 2000 };

/** A 55 degree insert (D) in a 93 degree holder (J), nose 0.4. */
export function generalTool(nose = 0.4, number = 1): CamTool {
    const t = newTool('turning general', 'g', number);
    t.insert = { ...t.insert, shape: 'D', 'corner-radius': nose };
    t.turningHolder = { ...t.turningHolder, style: 'J', hand: 'R' };
    return t;
}

/**
 * A small 55 degree boring insert (2.5 mm inscribed circle) on a bar 4 mm across from its tip: fits a hole of more
 * than 4 mm plus the safe distance.
 */
export function boringTool(nose = 0.2, across = 4): CamTool {
    const t = newTool('turning boring', 'b', 2);
    t.insert = { ...t.insert, shape: 'D', 'corner-radius': nose, diameter: 2.5 };
    t.turningHolder = { ...t.turningHolder, style: 'J', hand: 'R', 'cutting-width': across, 'shank-width': across * 0.8 };
    return t;
}

export function groovingTool(width = 2, nose = 0.1, number = 3): CamTool {
    const t = newTool('turning grooving', 'r', number);
    t.insert = { ...t.insert, 'insert-width': width, 'groove-width': width, 'corner-radius': nose };
    return t;
}

export function threadingTool(nose = 0.05, internal = false): CamTool {
    const t = newTool('turning threading', 't', 4);
    t.insert = { ...t.insert, 'corner-radius': nose, 'internal-thread': internal };
    return t;
}

export const millTool = (): CamTool => newTool('flat end mill', 'm', 9);

export const STEPPED: TurnPoint[] = [{ z: 0, x: 5 }, { z: -10, x: 5 }, { z: -10, x: 8 }, { z: -20, x: 8 }, { z: -20, x: 9.5 }, { z: -30, x: 9.5 }];
export const TAPER: TurnPoint[] = [{ z: 0, x: 4 }, { z: -10, x: 9 }, { z: -25, x: 9 }];
export const UNDERCUT: TurnPoint[] = [{ z: 0, x: 6 }, { z: -8, x: 6 }, { z: -8, x: 4 }, { z: -12, x: 4 }, { z: -12, x: 7 }, { z: -25, x: 7 }];

/** A ball end of radius 6 (centre at Z -6) on a cylinder of radius 6 to Z -20, as 48 straight pieces. */
export function ballEnd(segments = 48): TurnPoint[] {
    const out: TurnPoint[] = [];
    for (let i = 0; i <= segments; i++) {
        const a = Math.PI / 2 * i / segments;
        out.push({ z: -6 + 6 * Math.cos(a), x: 6 * Math.sin(a) });
    }
    out.push({ z: -20, x: 6 });
    return out;
}

const FEEDS = new Set(['plunge', 'lead', 'cut', 'thread']);

/** The feed moves as segments from where the tool was. */
export function feedSegments(path: TurnPath, kinds = FEEDS): { from: TurnPoint; to: TurnPoint; move: TurnMove }[] {
    const out: { from: TurnPoint; to: TurnPoint; move: TurnMove }[] = [];
    let at: TurnPoint | null = null;
    for (const m of path.moves) {
        if (m.kind === 'speed') {
            continue;
        }
        if (at && kinds.has(m.kind)) {
            out.push({ from: at, to: m.to, move: m });
        }
        at = m.to;
    }
    return out;
}

type P2 = [number, number];

function hull(points: P2[]): P2[] {
    const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: P2[] = [];
    for (const p of pts) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
            lower.pop();
        }
        lower.push(p);
    }
    const upper: P2[] = [];
    for (const p of [...pts].reverse()) {
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
            upper.pop();
        }
        upper.push(p);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const segDist = (p: P2, a: P2, b: P2): number => {
    const dz = b[0] - a[0];
    const dx = b[1] - a[1];
    const l = dz * dz + dx * dx;
    const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dz + (p[1] - a[1]) * dx) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * dz, p[1] - a[1] - t * dx);
};

/** Signed distance from p to a convex polygon (negative inside). */
function polyDist(p: P2, poly: P2[]): number {
    let d = Infinity;
    let inside = poly.length >= 3;
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        d = Math.min(d, segDist(p, a, b));
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0) {
            inside = false;
        }
    }
    return inside ? -d : d;
}

/** The profile as the material's boundary: front face down to `floor`, run on 50 mm past the back. */
export function boundary(profile: TurnPoint[], floor = 0): TurnPoint[] {
    const out = profile.map((p) => ({ ...p }));
    if (out[0].x > floor) {
        out.unshift({ z: out[0].z, x: floor });
    }
    out.push({ z: out[out.length - 1].z - 50, x: out[out.length - 1].x });
    return out;
}

/** Highest X of the boundary at z (in its Z range), else -Infinity. */
export function heightAt(b: TurnPoint[], z: number): number {
    let best = -Infinity;
    for (let i = 1; i < b.length; i++) {
        const [p, q] = [b[i - 1], b[i]];
        const lo = Math.min(p.z, q.z);
        const hi = Math.max(p.z, q.z);
        if (z < lo - 1e-12 || z > hi + 1e-12) {
            continue;
        }
        best = Math.max(best, Math.abs(q.z - p.z) < 1e-12 ? Math.max(p.x, q.x) : p.x + (q.x - p.x) * (z - p.z) / (q.z - p.z));
    }
    return best;
}

/**
 * How deep the nose circle (centre = tip + (r, r)) of any feed move gets into the profile grown by the allowance
 * (a rectangle: radial up and down, axial front and back). 0 or less: no gouge. Paths and profiles in the
 * outside frame (mirror inside work first).
 */
export function gouge(path: TurnPath, profile: TurnPoint[], r: number, allow: TurnAllowance = { radial: 0, axial: 0 }, floor = 0, step = 0.01): number {
    const b = boundary(profile, floor);
    const polys = b.slice(1).map((q, i) => {
        const p = b[i];
        const pts: P2[] = [];
        for (const c of [p, q]) {
            for (const [dz, dx] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
                pts.push([c.z + dz * allow.axial, c.x + dx * allow.radial]);
            }
        }
        return { lo: Math.min(p.z, q.z) - allow.axial, hi: Math.max(p.z, q.z) + allow.axial, poly: hull(pts) };
    });
    let worst = -Infinity;
    for (const { from, to } of feedSegments(path)) {
        const n = Math.max(1, Math.ceil(Math.hypot(to.z - from.z, to.x - from.x) / step));
        for (let i = 0; i <= n; i++) {
            const c: P2 = [from.z + (to.z - from.z) * i / n + r, from.x + (to.x - from.x) * i / n + r];
            let pen = -Infinity;
            for (const s of polys) {
                if (c[0] < s.lo - r - 1e-9 || c[0] > s.hi + r + 1e-9) {
                    continue;
                }
                pen = Math.max(pen, r - polyDist(c, s.poly));
            }
            // Deep inside the material, far from every edge.
            const h = heightAt(b, c[0]);
            if (h > -Infinity && c[1] < h + allow.radial) {
                pen = Math.max(pen, h + allow.radial - c[1] + r);
            }
            worst = Math.max(worst, pen);
        }
    }
    return worst;
}

/** Shortest distance from a point to the boundary polyline. */
export function distanceTo(b: TurnPoint[], p: TurnPoint): number {
    let d = Infinity;
    for (let i = 1; i < b.length; i++) {
        d = Math.min(d, segDist([p.z, p.x], [b[i - 1].z, b[i - 1].x], [b[i].z, b[i].x]));
    }
    return d;
}

/** Material left in columns of Z, cut by the nose circle along feed moves (the tool's body above it ignored). */
export class Material {
    readonly top: Float64Array;
    constructor(readonly zMin: number, readonly zMax: number, readonly cell: number, readonly r: number, start: number) {
        this.top = new Float64Array(Math.round((zMax - zMin) / cell) + 1).fill(start);
    }
    z(i: number): number {
        return this.zMin + i * this.cell;
    }
    at(z: number): number {
        return this.top[Math.round((z - this.zMin) / this.cell)];
    }
    /** Cuts along the move and returns the most it removed in any column. */
    cut(from: TurnPoint, to: TurnPoint, step = 0.005): number {
        let most = 0;
        const n = Math.max(1, Math.ceil(Math.hypot(to.z - from.z, to.x - from.x) / step));
        for (let k = 0; k <= n; k++) {
            const cz = from.z + (to.z - from.z) * k / n + this.r;
            const cx = from.x + (to.x - from.x) * k / n + this.r;
            const i0 = Math.max(0, Math.ceil((cz - this.r - this.zMin) / this.cell));
            const i1 = Math.min(this.top.length - 1, Math.floor((cz + this.r - this.zMin) / this.cell));
            for (let i = i0; i <= i1; i++) {
                const dz = this.z(i) - cz;
                const bottom = cx - Math.sqrt(Math.max(0, this.r * this.r - dz * dz));
                if (bottom < this.top[i]) {
                    most = Math.max(most, this.top[i] - bottom);
                    this.top[i] = bottom;
                }
            }
        }
        return most;
    }
    trace(points: TurnPoint[]): void {
        for (let i = 1; i < points.length; i++) {
            this.cut(points[i - 1], points[i]);
        }
    }
}

export const mirrorPath = (path: TurnPath): TurnPath => ({ ...path, moves: path.moves.map((m) => ({ ...m, to: { z: m.to.z, x: -m.to.x } })) });
