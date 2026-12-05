// Where a turning tool may go: the lowest position of its programmed point at every Z, for a profile.
//
// The tool is modelled as a sharp shape (a cone between its main and trailing edges, or a flat as wide as a
// grooving insert less its corners) grown by the nose circle. The finished material (the region under the
// profile, grown by the stock to leave as a rectangle: radial up and down, axial front and back) may never be
// entered. The lowest allowed nose centre is then the upper boundary of material + (-sharp shape) + stock + nose,
// worked out exactly from lines and arcs and written as straight pieces that never dip into it.
// Undercuts the tool cannot reach are bridged at its flank limits; convex corners are rounded by the nose.

import type { TurnPoint, TurnToolModel } from './turning';

/** The tool's shape for this purpose. Angles in degrees from the Z axis; 90 or more leaves that side unlimited. */
export interface TurnShape {
    /** Nose radius. */
    radius: number;
    /** Flat between the two nose centres (grooving: width - 2 x radius). */
    flat: number;
    /** Steepest rising flank (towards the chuck) the main edge can follow. */
    lead: number;
    /** Steepest falling flank (towards the chuck) the trailing edge can follow. */
    trail: number;
}

export interface TurnAllowance {
    radial: number;
    axial: number;
}

export const NO_ALLOWANCE: TurnAllowance = { radial: 0, axial: 0 };

export function turnShape(model: TurnToolModel): TurnShape {
    if (model.kind === 'grooving') {
        return { radius: model.noseRadius, flat: Math.max(0, model.width - 2 * model.noseRadius), lead: 90, trail: 90 };
    }
    return { radius: model.noseRadius, flat: 0, lead: model.risingLimit >= 90 ? 90 : model.leadAngle, trail: model.fallingLimit };
}

// A piece of the boundary: a line (z0, x0)-(z1, x1) with z0 < z1, or the upper part of a circle (cz, cx, r).
interface Piece {
    lo: number;
    hi: number;
    arc: boolean;
    a: number;
    b: number;
    c: number;
    d: number;
}

const RAD = Math.PI / 180;

function valueOf(p: Piece, z: number): number {
    if (p.arc) {
        const dz = z - p.a;
        return p.b + Math.sqrt(Math.max(0, p.c * p.c - dz * dz));
    }
    return p.c === p.a ? Math.max(p.b, p.d) : p.b + (p.d - p.b) * (z - p.a) / (p.c - p.a);
}

function line(out: Piece[], z0: number, x0: number, z1: number, x1: number) {
    if (Math.abs(z1 - z0) < 1e-12) {
        return;
    }
    out.push(z0 < z1 ? { lo: z0, hi: z1, arc: false, a: z0, b: x0, c: z1, d: x1 } : { lo: z1, hi: z0, arc: false, a: z1, b: x1, c: z0, d: x0 });
}

function arc(out: Piece[], cz: number, cx: number, r: number, lo: number, hi: number) {
    if (r > 0 && hi - lo > 1e-12) {
        out.push({ lo, hi, arc: true, a: cz, b: cx, c: r, d: 0 });
    }
}

/** The grown tool at a material vertex: left line, left arc, flat, right arc, right line. */
function addVertex(out: Piece[], vz: number, vx: number, s: TurnShape, w: TurnAllowance, floor: number, zMin: number, zMax: number) {
    const r = s.radius;
    const left = vz - s.flat - w.axial;
    const right = vz + w.axial;
    const cx = vx + w.radial;
    line(out, left, cx + r, right, cx + r);
    const phiL = s.trail >= 90 ? 180 : 90 + s.trail;
    arc(out, left, cx, r, left + r * Math.cos(phiL * RAD), left);
    if (s.trail < 90) {
        const sz = left - r * Math.sin(s.trail * RAD);
        const sx = cx + r * Math.cos(s.trail * RAD);
        const t = Math.tan(s.trail * RAD);
        const end = t > 1e-12 ? Math.max(sz - (sx - floor) / t, zMin) : zMin;
        if (end < sz) {
            line(out, end, sx - (sz - end) * t, sz, sx);
        }
    }
    const phiR = s.lead >= 90 ? 0 : 90 - s.lead;
    arc(out, right, cx, r, right, right + r * Math.cos(phiR * RAD));
    if (s.lead < 90) {
        const sz = right + r * Math.sin(s.lead * RAD);
        const sx = cx + r * Math.cos(s.lead * RAD);
        const t = Math.tan(s.lead * RAD);
        const end = t > 1e-12 ? Math.min(sz + (sx - floor) / t, zMax) : zMax;
        if (end > sz) {
            line(out, sz, sx, end, sx - (end - sz) * t);
        }
    }
}

/** The grown tool swept along a segment: the segment moved to the tool's point of the same slope. */
function addSegment(out: Piece[], p: TurnPoint, q: TurnPoint, s: TurnShape, w: TurnAllowance) {
    if (Math.abs(p.z - q.z) < 1e-12) {
        return;
    }
    const [q0, q1] = p.z < q.z ? [p, q] : [q, p];
    const m = (q1.x - q0.x) / (q1.z - q0.z);
    const r = s.radius;
    if (Math.abs(m) <= 1e-12) {
        line(out, q0.z - s.flat - w.axial, q0.x + w.radial + r, q1.z + w.axial, q1.x + w.radial + r);
        return;
    }
    let dz: number;
    let dx: number;
    if (m > 0) {
        if (s.trail < 90 && m >= Math.tan(s.trail * RAD) - 1e-12) {
            return;
        }
        const phi = Math.PI / 2 + Math.atan(m);
        dz = -s.flat - w.axial + r * Math.cos(phi);
        dx = w.radial + r * Math.sin(phi);
    } else {
        if (s.lead < 90 && -m >= Math.tan(s.lead * RAD) - 1e-12) {
            return;
        }
        const phi = Math.PI / 2 - Math.atan(-m);
        dz = w.axial + r * Math.cos(phi);
        dx = w.radial + r * Math.sin(phi);
    }
    line(out, q0.z + dz, q0.x + dx, q1.z + dz, q1.x + dx);
}

/** Checks a profile and returns it with its front face down to `floor` and a run-out past its back. */
export function prepareTurnProfile(points: TurnPoint[], floor: number, runOut: number): TurnPoint[] {
    if (points.length < 2) {
        throw new Error('The profile needs at least two points');
    }
    for (const p of points) {
        if (!Number.isFinite(p.z) || !Number.isFinite(p.x)) {
            throw new Error('The profile has a point that is not a number');
        }
        if (p.x < floor - 1e-9) {
            throw new Error('The profile crosses the spindle centre line');
        }
    }
    for (let i = 1; i < points.length; i++) {
        if (points[i].z > points[i - 1].z + 1e-9) {
            throw new Error('The profile must run from the front to the back: its Z may never grow along it (a face looking to the front cannot be turned)');
        }
    }
    if (points[0].z - points[points.length - 1].z <= 1e-9) {
        throw new Error('The profile has no length along Z');
    }
    const out = points.map((p) => ({ z: p.z, x: p.x }));
    if (out[0].x > floor + 1e-12) {
        out.unshift({ z: out[0].z, x: floor });
    }
    const last = out[out.length - 1];
    out.push({ z: last.z - runOut, x: last.x });
    return out;
}

interface Field {
    eval(z: number, mode: 0 | 1 | 2): number;
    breaks: number[];
}

/** Indexes pieces by Z. mode 0: pieces containing z; 1: those reaching in front of z; 2: those reaching behind it. */
function field(pieces: Piece[], zMin: number, zMax: number): Field {
    const kept = pieces.filter((p) => p.hi >= zMin && p.lo <= zMax);
    const n = Math.max(1, Math.min(8192, kept.length));
    const cell = (zMax - zMin) / n || 1;
    const cells: Piece[][] = Array.from({ length: n }, () => []);
    const index = (z: number) => Math.max(0, Math.min(n - 1, Math.floor((z - zMin) / cell)));
    for (const p of kept) {
        for (let i = index(p.lo); i <= index(p.hi); i++) {
            cells[i].push(p);
        }
    }
    const breaks = new Set<number>();
    for (const p of kept) {
        for (const z of [p.lo, p.hi]) {
            if (z > zMin && z < zMax) {
                breaks.add(z);
            }
        }
    }
    return {
        breaks: [...breaks],
        eval(z, mode) {
            let best = -Infinity;
            for (const p of cells[index(z)]) {
                const inside = mode === 0 ? p.lo <= z && z <= p.hi : mode === 1 ? p.lo <= z && z < p.hi : p.lo < z && z <= p.hi;
                if (inside) {
                    const v = valueOf(p, z);
                    if (v > best) {
                        best = v;
                    }
                }
            }
            return best;
        },
    };
}

/**
 * Removes points while the straight pieces stay on or above every removed point and within `tolerance` above it.
 * Points run front to back; two at the same Z (a step) are both kept.
 */
export function simplifyAbove(points: TurnPoint[], tolerance: number): TurnPoint[] {
    if (points.length < 3) {
        return points.slice();
    }
    const out = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
        let lo = -Infinity;
        let hi = Infinity;
        let best = i + 1;
        for (let k = i + 1; k < points.length; k++) {
            const dz = points[i].z - points[k].z;
            if (dz <= 1e-12) {
                if (k === i + 1) {
                    best = k;
                }
                break;
            }
            const slope = (points[k].x - points[i].x) / dz;
            if (slope < lo - 1e-12 || slope > hi + 1e-12) {
                break;
            }
            best = k;
            lo = Math.max(lo, slope);
            hi = Math.min(hi, (points[k].x + tolerance - points[i].x) / dz);
            if (lo > hi) {
                break;
            }
        }
        out.push(points[best]);
        i = best;
    }
    return out;
}

/**
 * The lowest allowed reference point (the nose centre, or the sharp tip when the radius is 0) for Z from `to` down
 * to `from`, front to back. Steps are two points at one Z. Arcs are followed within tolerance / 10 and the result
 * is raised by that much, so the straight pieces never cut into what must stay.
 */
function envelope(prepared: TurnPoint[], s: TurnShape, w: TurnAllowance, from: number, to: number, tolerance: number): TurnPoint[] {
    if (!(to > from)) {
        throw new Error('The profile has no length along Z');
    }
    const minX = Math.min(...prepared.map((p) => p.x));
    const floor = minX + w.radial + s.radius - 1e-9;
    const pieces: Piece[] = [];
    for (const p of prepared) {
        addVertex(pieces, p.z, p.x, s, w, floor, from, to);
    }
    for (let i = 1; i < prepared.length; i++) {
        addSegment(pieces, prepared[i - 1], prepared[i], s, w);
    }
    const f = field(pieces, from, to);
    const delta = Math.max(tolerance / 10, 1e-7);
    const breaks = [to, ...f.breaks, from].sort((a, b) => b - a).filter((z, i, all) => i === 0 || all[i - 1] - z > 1e-12);
    const out: TurnPoint[] = [];
    const emit = (z: number, x: number) => {
        if (!Number.isFinite(x)) {
            throw new Error('The profile leaves a gap the tool cannot follow');
        }
        out.push({ z, x });
    };
    const refine = (zA: number, xA: number, zB: number, xB: number, depth: number) => {
        const width = zA - zB;
        let split = false;
        if (depth < 48 && width > 1e-9) {
            for (const t of [0.25, 0.5, 0.75]) {
                const z = zA - width * t;
                if (Math.abs(f.eval(z, 0) - (xA + (xB - xA) * t)) > delta / 2) {
                    split = true;
                    break;
                }
            }
        }
        if (split) {
            const zm = (zA + zB) / 2;
            const xm = f.eval(zm, 0);
            refine(zA, xA, zm, xm, depth + 1);
            emit(zm, xm);
            refine(zm, xm, zB, xB, depth + 1);
        }
    };
    // Long stretches are cut up first, so the midpoint test sees every bend.
    const longest = Math.max(4 * s.radius, (to - from) / 64, 0.05);
    for (let i = 0; i < breaks.length; i++) {
        const z = breaks[i];
        const front = i === 0 ? null : f.eval(z, 1);
        const back = i === breaks.length - 1 ? null : f.eval(z, 2);
        if (front !== null) {
            emit(z, front);
        }
        if (back !== null && (front === null || Math.abs(back - front) > 1e-12)) {
            emit(z, back);
        }
        if (i < breaks.length - 1) {
            const zB = breaks[i + 1];
            const xA = back as number;
            const parts = Math.min(10000, Math.ceil((z - zB) / longest));
            let za = z;
            let xa = xA;
            for (let k = 1; k <= parts; k++) {
                const zb = k === parts ? zB : z - (z - zB) * k / parts;
                const xb = k === parts ? f.eval(zB, 1) : f.eval(zb, 0);
                refine(za, xa, zb, xb, 0);
                if (k < parts) {
                    emit(zb, xb);
                }
                za = zb;
                xa = xb;
            }
        }
    }
    const lift = s.radius > 0 ? delta : 0;
    return simplifyAbove(out.map((p) => ({ z: p.z, x: p.x + lift })), tolerance);
}

export interface TurnTipOptions {
    /** How far the straight pieces may stand off the true path (they never cut into it). */
    tolerance: number;
    /** The part's lowest X: 0 for an outside profile. */
    floor?: number;
    /** Tip Z to stop at, towards the chuck; the profile's last Z by default. */
    back?: number;
}

/**
 * The lowest allowed path of the programmed point (theoretical tip, see turning.ts) of a tool with `shape` over an
 * outside profile grown by `allowance`, front to back, from the front face (Z of the first point + axial stock) to
 * the back. In front of its first point nothing limits the tool.
 */
export function turnTipPath(profile: TurnPoint[], shape: TurnShape, allowance: TurnAllowance, o: TurnTipOptions): TurnPoint[] {
    if (!(shape.radius >= 0) || !(shape.flat >= 0)) {
        throw new Error('The tool shape is not valid');
    }
    if (!(allowance.radial >= 0) || !(allowance.axial >= 0)) {
        throw new Error('The stock to leave must be 0 or more');
    }
    if (!(o.tolerance > 0)) {
        throw new Error('The tolerance must be more than 0');
    }
    const r = shape.radius;
    const prepared = prepareTurnProfile(profile, o.floor ?? 0, shape.flat + 2 * allowance.axial + 2 * r + 1);
    const back = o.back ?? profile[profile.length - 1].z;
    const front = profile[0].z + allowance.axial;
    const centre = envelope(prepared, shape, allowance, back + r, front + r, o.tolerance);
    return centre.map((p) => ({ z: p.z - r, x: p.x - r }));
}

/**
 * The profile a tool can leave: undercuts it cannot reach are bridged at its flank limits (a sharp tool; add the
 * nose with noseOffset). For general and boring tools; a boring profile is given mirrored (X negated).
 */
export function reachableProfile(profile: TurnPoint[], tool: TurnToolModel, tolerance = 0.0001): TurnPoint[] {
    if (tool.kind === 'grooving') {
        throw new Error('The reachable profile is worked out for general and boring tools');
    }
    const s = { ...turnShape(tool), radius: 0 };
    const prepared = prepareTurnProfile(profile, Math.min(0, ...profile.map((p) => p.x)), 1);
    return envelope(prepared, s, NO_ALLOWANCE, profile[profile.length - 1].z, profile[0].z, tolerance);
}

/** The path of the nose centre of a round nose of `radius` along a profile, front to back (front face included). */
export function noseOffset(profile: TurnPoint[], radius: number, tolerance = 0.0001): TurnPoint[] {
    if (!(radius >= 0)) {
        throw new Error('The nose radius must be 0 or more');
    }
    const s: TurnShape = { radius, flat: 0, lead: 90, trail: 90 };
    const prepared = prepareTurnProfile(profile, Math.min(0, ...profile.map((p) => p.x)), 2 * radius + 1);
    return envelope(prepared, s, NO_ALLOWANCE, profile[profile.length - 1].z, profile[0].z + radius, tolerance);
}

/**
 * X of a front-to-back path at z. In front of its first point: -Infinity (nothing limits); behind its last:
 * +Infinity. At a step, 'front' gives the value coming from the front, 'back' the one going on, 'max' the higher.
 */
export function turnPathAt(path: TurnPoint[], z: number, side: 'front' | 'back' | 'max' = 'max'): number {
    const n = path.length;
    if (z > path[0].z + 1e-12) {
        return -Infinity;
    }
    if (z < path[n - 1].z - 1e-12) {
        return Infinity;
    }
    let lo = 0;
    let hi = n - 1;
    // The first index whose Z is at or behind z.
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (path[mid].z <= z + 1e-12) {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    if (Math.abs(path[lo].z - z) <= 1e-12) {
        let end = lo;
        while (end + 1 < n && Math.abs(path[end + 1].z - z) <= 1e-12) {
            end++;
        }
        let x = path[lo].x;
        if (side === 'back') {
            x = path[end].x;
        } else if (side === 'max') {
            for (let k = lo; k <= end; k++) {
                x = Math.max(x, path[k].x);
            }
        }
        return x;
    }
    const a = path[lo - 1];
    const b = path[lo];
    return a.x + (b.x - a.x) * (z - a.z) / (b.z - a.z);
}

/** Whether the straight move a-b stays on or above a front-to-back path (in front of it everything is allowed). */
export function turnMoveClear(path: TurnPoint[], a: TurnPoint, b: TurnPoint, eps = 1e-9): boolean {
    const zLo = Math.min(a.z, b.z);
    const zHi = Math.max(a.z, b.z);
    const check = (z: number) => {
        const g = turnPathAt(path, z, 'max');
        if (g === -Infinity) {
            return true;
        }
        const x = Math.abs(b.z - a.z) < 1e-12 ? Math.min(a.x, b.x) : a.x + (b.x - a.x) * (z - a.z) / (b.z - a.z);
        return x >= g - eps;
    };
    if (!check(zLo) || !check(zHi)) {
        return false;
    }
    return path.every((p) => p.z <= zLo || p.z >= zHi || check(p.z));
}

export const mirrorTurnX = (points: TurnPoint[]): TurnPoint[] => points.map((p) => ({ z: p.z, x: -p.x }));
