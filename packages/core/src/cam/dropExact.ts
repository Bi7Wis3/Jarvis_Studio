// The drop-cutter worked out on the part's triangles themselves: the lowest the tool's tip can be at any XY without
// its end going into any triangle. No height grid is read, so it adds no error of its own: what is left is how far
// the mesh strays from the true surface.
//
// For one triangle the tip height is the most of z(q) - h(|q - c|) over the points q of the triangle within the tool's
// radius of c, h being the end's height above its tip. Flat, bull-nose, ball and pointed ends have a convex h, so that
// is a concave function: its most is where the end's slope matches the facet's if that point is inside the triangle,
// and on an edge otherwise. A hollow (radius mill) end is searched numerically.

import type { Frame, Vec3 } from './job';
import type { ToolProfile } from './simulate';

export interface TriangleIndex {
    count: number;
    /** Nine numbers per triangle, in machining coordinates. */
    tris: Float64Array;
    /** Per triangle: lowest X, lowest Y, highest X, highest Y, highest Z. */
    box: Float64Array;
    /** Triangles by the squares of this size over XY that they touch. */
    size: number;
    x0: number;
    y0: number;
    nx: number;
    ny: number;
    start: Int32Array;
    list: Int32Array;
    /** Highest Z of the triangles in each square. */
    high: Float64Array;
    highest: number;
}

/** The part's triangles in the job's frame, sorted into squares over XY for quick finding. */
export function triangleIndex(positions: ArrayLike<number>, indices: ArrayLike<number> | null | undefined, frame: Frame): TriangleIndex {
    const [ox, oy, oz] = frame.origin;
    const axes = [frame.x, frame.y, frame.z];
    const count = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
    const tris = new Float64Array(9 * count);
    const box = new Float64Array(5 * count);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let highest = -Infinity;
    for (let t = 0; t < count; t++) {
        for (let c = 0; c < 3; c++) {
            const v = indices ? indices[t * 3 + c] : t * 3 + c;
            const r: Vec3 = [positions[v * 3] - ox, positions[v * 3 + 1] - oy, positions[v * 3 + 2] - oz];
            for (let a = 0; a < 3; a++) {
                tris[9 * t + 3 * c + a] = r[0] * axes[a][0] + r[1] * axes[a][1] + r[2] * axes[a][2];
            }
        }
        const o = 9 * t;
        box[5 * t] = Math.min(tris[o], tris[o + 3], tris[o + 6]);
        box[5 * t + 1] = Math.min(tris[o + 1], tris[o + 4], tris[o + 7]);
        box[5 * t + 2] = Math.max(tris[o], tris[o + 3], tris[o + 6]);
        box[5 * t + 3] = Math.max(tris[o + 1], tris[o + 4], tris[o + 7]);
        box[5 * t + 4] = Math.max(tris[o + 2], tris[o + 5], tris[o + 8]);
        x0 = Math.min(x0, box[5 * t]);
        y0 = Math.min(y0, box[5 * t + 1]);
        x1 = Math.max(x1, box[5 * t + 2]);
        y1 = Math.max(y1, box[5 * t + 3]);
        highest = Math.max(highest, box[5 * t + 4]);
    }
    if (!count) {
        [x0, y0, x1, y1] = [0, 0, 0, 0];
    }
    // Some twenty triangles to a square: finer ones cost more to look through than they save.
    const size = Math.min(4, Math.max(0.25, 3 * Math.sqrt((x1 - x0) * (y1 - y0) / Math.max(1, count))),
        Math.max(0.25, Math.max(x1 - x0, y1 - y0)));
    const nx = Math.floor((x1 - x0) / size) + 1;
    const ny = Math.floor((y1 - y0) / size) + 1;

    /** Calls `put` for each square the triangle touches seen from above. */
    const squares = (t: number, put: (k: number) => void): void => {
        const o = 9 * t;
        const i0 = Math.floor((box[5 * t] - x0) / size);
        const i1 = Math.floor((box[5 * t + 2] - x0) / size);
        const j0 = Math.floor((box[5 * t + 1] - y0) / size);
        const j1 = Math.floor((box[5 * t + 3] - y0) / size);
        const few = (i1 - i0 + 1) * (j1 - j0 + 1) <= 4;
        const turn = (tris[o + 3] - tris[o]) * (tris[o + 7] - tris[o + 1]) - (tris[o + 4] - tris[o + 1]) * (tris[o + 6] - tris[o]);
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                let touches = true;
                // A long thin triangle's box covers many squares it does not reach: leave out those wholly outside an edge.
                for (let e = 0; !few && Math.abs(turn) > 1e-12 && touches && e < 3; e++) {
                    const a = o + 3 * e;
                    const b = o + 3 * ((e + 1) % 3);
                    const dx = tris[b] - tris[a];
                    const dy = tris[b + 1] - tris[a + 1];
                    const sign = turn > 0 ? 1 : -1;
                    // The corner of the square furthest to the inner side.
                    const qx = x0 + (i + (-dy * sign > 0 ? 1 : 0)) * size;
                    const qy = y0 + (j + (dx * sign > 0 ? 1 : 0)) * size;
                    touches = sign * (dx * (qy - tris[a + 1]) - dy * (qx - tris[a])) >= -1e-9;
                }
                if (touches) {
                    put(j * nx + i);
                }
            }
        }
    };
    const start = new Int32Array(nx * ny + 1);
    for (let t = 0; t < count; t++) {
        squares(t, (k) => start[k + 1]++);
    }
    for (let k = 0; k < nx * ny; k++) {
        start[k + 1] += start[k];
    }
    const list = new Int32Array(start[nx * ny]);
    const high = new Float64Array(nx * ny).fill(-Infinity);
    const fill = start.slice(0, nx * ny);
    for (let t = 0; t < count; t++) {
        squares(t, (k) => {
            list[fill[k]++] = t;
            high[k] = Math.max(high[k], box[5 * t + 4]);
        });
    }
    return { count, tris, box, size, x0, y0, nx, ny, start, list, high, highest };
}

/** A tool end: its height above the tip at each radius, and for a convex one where its slope matches a given one. */
interface End {
    radius: number;
    height: (r: number) => number;
    convex: boolean;
    /** Convex: where m·r - height(r) is greatest. */
    matching: (m: number) => number;
    /** Convex: dh/dr. */
    slope: (r: number) => number;
    kind: 'flat' | 'ball' | 'cone' | 'other';
    /** Non-convex: radii where the end's shape changes. */
    breaks: number[];
}

const arc = (c: number, d: number): number => c - Math.sqrt(Math.max(0, c * c - d * d));
const arcSlope = (c: number, d: number): number => d / Math.sqrt(Math.max(1e-300, c * c - d * d));
const rising = (c: number, m: number): number => c * m / Math.sqrt(1 + m * m);

/** The tool's end grown by `radial` in every direction, as toolEnd() in surface3d.ts grows it, in closed form. */
function endOf(p: ToolProfile, radial: number): End {
    const s = Math.max(0, radial);
    const R = p.radius;
    const base = { convex: true, breaks: [] as number[] };
    if (p.kind === 'flat' || p.kind === 'bull') {
        const f = p.kind === 'flat' ? R : p.flat;
        const c = (p.kind === 'flat' ? 0 : p.corner) + s;
        if (!(c > 0)) {
            return { ...base, kind: 'flat', radius: R, height: () => 0, slope: () => 0, matching: (m) => m > 0 ? R : 0 };
        }
        return {
            ...base,
            kind: f <= 1e-9 ? 'ball' : 'other',
            radius: R + s,
            height: (r) => r <= f ? 0 : arc(c, Math.min(r - f, c)),
            slope: (r) => r <= f ? 0 : arcSlope(c, Math.min(r - f, c)),
            matching: (m) => Math.min(R + s, f + rising(c, m)),
        };
    }
    if (p.kind === 'cone') {
        const f = p.flat;
        const k = p.slope;
        const cyl = f + (R - f);
        const top = (R - f) * k;
        // Grown: an arc off the tip's flat, the cone's side moved out, an arc round the outer corner.
        const a = f + rising(s, k);
        const b = cyl + rising(s, k);
        const lift = s * (Math.sqrt(1 + k * k) - 1);
        return {
            ...base,
            kind: s > 0 ? 'other' : 'cone',
            radius: R + s,
            height: (r) => r <= f ? 0 : r < a ? arc(s, r - f) : r <= b ? (r - f) * k - lift : top + arc(s, Math.min(r - cyl, s)),
            slope: (r) => r <= f ? 0 : r < a ? arcSlope(s, r - f) : r <= b ? k : arcSlope(s, Math.min(r - cyl, s)),
            matching: (m) => m <= k ? f + (m > 0 ? rising(s, m) : 0) : s > 0 ? cyl + rising(s, m) : R,
        };
    }
    // Hollow: a quarter circle bulging into the tool, from the flat middle out to the full radius.
    const f = p.flat;
    const c = p.corner;
    const own = (r: number): number => r <= f ? 0 : Math.sqrt(Math.max(0, c * c - (Math.min(r, R) - f - c) ** 2));
    // The least of what the flat middle, the outer corner and the hollow itself each allow.
    const height = s <= 0 ? own : (r: number): number => {
        let best = r <= f ? 0 : r - f <= s ? arc(s, r - f) : Infinity;
        if (Math.abs(r - R) <= s) {
            best = Math.min(best, c + arc(s, r - R));
        }
        if (s < c && Math.abs(r - f - c) <= c - s && r <= f + c) {
            best = Math.min(best, s + Math.sqrt(Math.max(0, (c - s) ** 2 - (r - f - c) ** 2)));
        }
        if (r <= R && r >= f && best === Infinity) {
            best = own(r) + s;
        }
        return best;
    };
    return {
        kind: 'other', convex: false, radius: R + s, height, slope: () => 0, matching: () => 0,
        breaks: [0, f, f + s, R - s, R, R + s].filter((r) => r >= 0 && r <= R + s),
    };
}

/**
 * The lowest tip height at (x, y) at which the tool's end, grown by `radial`, touches no triangle; `axial` lifts it.
 * Never below `floor`, which is also the answer where nothing is under the tool.
 */
export function exactDrop(index: TriangleIndex, profile: ToolProfile, opts: { radial?: number; axial?: number; floor: number }):
    (x: number, y: number) => number {
    const end = endOf(profile, opts.radial ?? 0);
    const { radius: R, height, convex, kind } = end;
    const flat = kind === 'flat';
    const axial = opts.axial ?? 0;
    const floor = opts.floor;
    const { tris, box, size, x0, y0, nx, ny, start, list, high } = index;
    const seen = new Int32Array(index.count);
    let stamp = 0;
    let cx = 0;
    let cy = 0;
    let best = -Infinity;
    const k = profile.slope;
    const reach = Math.ceil(2 * R / size) + 2;
    const cells = new Int32Array(reach * reach);
    const bounds = new Float64Array(reach * reach);
    // Per triangle, worked out when first met: its plane's rise per mm, and the radius at which the end would touch it.
    const steep = new Float64Array(convex ? index.count : 0).fill(NaN);
    const touch = new Float64Array(convex ? index.count : 0);
    const rise = new Float64Array(convex ? 2 * index.count : 0);
    // The triangle that gave the last answer: tried first at the next point, it usually leaves little else to look at.
    let winner = -1;

    /**
     * Along the edge from vertex a to vertex b, at a horizontal distance s from the point nearest the axis, which is e
     * away: the height there is z0 + m·s, the radius sqrt(e² + s²).
     */
    const edge = (a: number, b: number): void => {
        const ax = tris[a] - cx;
        const ay = tris[a + 1] - cy;
        const az = tris[a + 2];
        const dx = tris[b] - tris[a];
        const dy = tris[b + 1] - tris[a + 1];
        const dz = tris[b + 2] - az;
        const l = Math.sqrt(dx * dx + dy * dy);
        if (l < 1e-9) {
            // Upright: its higher end.
            const r = Math.sqrt(ax * ax + ay * ay);
            if (r <= R + 1e-9) {
                best = Math.max(best, Math.max(az, az + dz) - height(Math.min(r, R)));
            }
            return;
        }
        const ux = dx / l;
        const uy = dy / l;
        const foot = -(ax * ux + ay * uy);
        const e = Math.abs(ax * uy - ay * ux);
        if (e > R + 1e-9) {
            return;
        }
        const half = Math.sqrt(Math.max(0, R * R - e * e));
        let lo = Math.max(-foot, -half);
        let hi = Math.min(l - foot, half);
        if (lo > hi) {
            return;
        }
        const m = dz / l;
        const z0 = az + m * foot;
        if (z0 + Math.max(m * lo, m * hi) - (flat ? 0 : height(Math.min(R, e))) <= best) {
            return;
        }
        const at = (s: number): number => z0 + m * s - height(Math.min(R, Math.sqrt(e * e + s * s)));
        if (!convex) {
            best = Math.max(best, search(lo, hi, e, m, z0, at));
            return;
        }
        if (flat) {
            best = Math.max(best, at(m > 0 ? hi : lo));
            return;
        }
        let s: number;
        if (kind === 'ball') {
            const across = Math.sqrt(Math.max(0, R * R - e * e));
            s = rising(across, m);
        } else if (kind === 'cone') {
            const q = Math.sqrt(Math.max(0, profile.flat * profile.flat - e * e));
            if (Math.abs(m) >= k) {
                s = m > 0 ? hi : lo;
            } else {
                s = e * m / Math.sqrt(k * k - m * m);
                if (Math.sqrt(e * e + s * s) < profile.flat) {
                    s = m > 0 ? q : m < 0 ? -q : 0;
                }
            }
        } else {
            // Where the slope along the edge turns from rising to falling (regula falsi, Illinois).
            const turn = (u: number): number => {
                const r = Math.sqrt(e * e + u * u);
                return m - (r > 0 ? Math.min(1e12, end.slope(Math.min(r, R))) * u / r : 0);
            };
            let a0 = lo;
            let b0 = hi;
            let fa = turn(a0);
            let fb = turn(b0);
            if (fa <= 0 || fb >= 0) {
                best = Math.max(best, at(fa <= 0 ? a0 : b0));
                return;
            }
            let side = 0;
            for (let i = 0; i < 60 && b0 - a0 > 1e-7; i++) {
                let u = (a0 * fb - b0 * fa) / (fb - fa);
                if (!(u > a0 && u < b0)) {
                    u = (a0 + b0) / 2;
                }
                const fu = turn(u);
                if (fu > 0) {
                    a0 = u;
                    fa = fu;
                    if (side > 0) {
                        fb /= 2;
                    }
                    side = 1;
                } else if (fu < 0) {
                    b0 = u;
                    fb = fu;
                    if (side < 0) {
                        fa /= 2;
                    }
                    side = -1;
                } else {
                    a0 = b0 = u;
                }
                // Concave: nothing between can beat the tangent at the lower end.
                if (i === 2 && at(a0) + Math.abs(turn(a0)) * (b0 - a0) <= best) {
                    return;
                }
            }
            best = Math.max(best, at(a0), at(b0));
            return;
        }
        best = Math.max(best, at(Math.min(hi, Math.max(lo, s))));
    };

    /** A hollow end along an edge: split until no part can be more than 1e-7 above what is found; never below. */
    const search = (lo: number, hi: number, e: number, m: number, z0: number, at: (s: number) => number): number => {
        let found = Math.max(best, at(lo), at(hi));
        const stack = [lo, hi];
        while (stack.length) {
            const b = stack.pop()!;
            const a = stack.pop()!;
            const near = a <= 0 && b >= 0 ? 0 : Math.min(Math.abs(a), Math.abs(b));
            const most = z0 + Math.max(m * a, m * b) - height(Math.min(R, Math.sqrt(e * e + near * near)));
            if (most <= found + 1e-7 || b - a < 1e-10) {
                continue;
            }
            const u = (a + b) / 2;
            found = Math.max(found, at(u));
            stack.push(a, u, u, b);
        }
        return found + 1e-7;
    };

    const triangle = (t: number): void => {
        const o = 9 * t;
        const ax = tris[o];
        const ay = tris[o + 1];
        const az = tris[o + 2];
        const ux = tris[o + 3] - ax;
        const uy = tris[o + 4] - ay;
        const uz = tris[o + 5] - az;
        const vx = tris[o + 6] - ax;
        const vy = tris[o + 7] - ay;
        const vz = tris[o + 8] - az;
        // Twice the area seen from above; upright triangles have only their edges.
        const area = ux * vy - uy * vx;
        if (Math.abs(area) > 1e-12) {
            const gx = (uz * vy - uy * vz) / area;
            const gy = (ux * vz - uz * vx) / area;
            const m = Math.sqrt(gx * gx + gy * gy);
            // The value at radius r up the facet, if that point is on the triangle.
            const upFacet = (r: number): number | null => {
                const qx = cx + (m > 0 ? r * gx / m : 0);
                const qy = cy + (m > 0 ? r * gy / m : 0);
                const s = ((qx - ax) * vy - (qy - ay) * vx) / area;
                const w = (ux * (qy - ay) - uy * (qx - ax)) / area;
                return s >= -1e-10 && w >= -1e-10 && s + w <= 1 + 1e-10 ? az + s * uz + w * vz - height(r) : null;
            };
            if (convex) {
                const r = end.matching(m);
                const qx = cx - ax + (m > 0 ? r * gx / m : 0);
                const qy = cy - ay + (m > 0 ? r * gy / m : 0);
                const s = (qx * vy - qy * vx) / area;
                const w = (ux * qy - uy * qx) / area;
                if (s >= -1e-10 && w >= -1e-10 && s + w <= 1 + 1e-10) {
                    // The most of the whole facet, so the edges cannot beat it.
                    best = Math.max(best, az + s * uz + w * vz - height(r));
                    return;
                }
                // The point is off the triangle: its most is on an edge with that point beyond it.
                if (w < 0) {
                    edge(o, o + 3);
                }
                if (s + w > 1) {
                    edge(o + 3, o + 6);
                }
                if (s < 0) {
                    edge(o + 6, o);
                }
                return;
            } else {
                for (const r of ridges(end, m)) {
                    const z = upFacet(r);
                    if (z !== null) {
                        best = Math.max(best, z);
                    }
                }
            }
        }
        edge(o, o + 3);
        edge(o + 3, o + 6);
        edge(o + 6, o);
    };

    /** Whether the triangle's plane, from `near` out, leaves room to beat what is found. */
    const mayBeat = (t: number, near: number): boolean => {
        let m = steep[t];
        const o = 9 * t;
        if (m !== m) {
            const ux = tris[o + 3] - tris[o];
            const uy = tris[o + 4] - tris[o + 1];
            const uz = tris[o + 5] - tris[o + 2];
            const vx = tris[o + 6] - tris[o];
            const vy = tris[o + 7] - tris[o + 1];
            const vz = tris[o + 8] - tris[o + 2];
            const area = ux * vy - uy * vx;
            // Upright and nearly upright triangles have no plane to go by.
            const gx = Math.abs(area) > 1e-9 ? (uz * vy - uy * vz) / area : Infinity;
            const gy = Math.abs(area) > 1e-9 ? (ux * vz - uz * vx) / area : Infinity;
            m = steep[t] = Math.sqrt(gx * gx + gy * gy);
            if (m < 1e6) {
                rise[2 * t] = gx;
                rise[2 * t + 1] = gy;
                touch[t] = end.matching(m);
            }
        }
        if (!(m < 1e6)) {
            return true;
        }
        const r = Math.max(near, touch[t]);
        const here = tris[o + 2] + rise[2 * t] * (cx - tris[o]) + rise[2 * t + 1] * (cy - tris[o + 1]);
        return here + m * r - (flat ? 0 : height(Math.min(R, r))) > best + 1e-9;
    };

    /** How far the axis is from a box seen from above. */
    const away = (bx0: number, by0: number, bx1: number, by1: number): number => {
        const dx = cx < bx0 ? bx0 - cx : cx > bx1 ? cx - bx1 : 0;
        const dy = cy < by0 ? by0 - cy : cy > by1 ? cy - by1 : 0;
        return dx * dx + dy * dy;
    };

    const square = (c: number): void => {
        for (let n = start[c]; n < start[c + 1]; n++) {
            const t = list[n];
            if (seen[t] === stamp) {
                continue;
            }
            const b = 5 * t;
            const top = box[b + 4];
            if (top <= best) {
                seen[t] = stamp;
                continue;
            }
            const d2 = away(box[b], box[b + 1], box[b + 2], box[b + 3]);
            seen[t] = stamp;
            if (d2 > R * R) {
                continue;
            }
            const near = Math.min(R, Math.sqrt(d2));
            if (!flat && top - height(near) <= best) {
                continue;
            }
            if (convex && !mayBeat(t, near)) {
                continue;
            }
            const before = best;
            triangle(t);
            if (best > before) {
                winner = t;
            }
        }
    };

    return (x, y) => {
        cx = x;
        cy = y;
        if (++stamp === 0x7fffffff) {
            seen.fill(0);
            stamp = 1;
        }
        best = -Infinity;
        if (winner >= 0) {
            const b = 5 * winner;
            if (away(box[b], box[b + 1], box[b + 2], box[b + 3]) <= R * R) {
                seen[winner] = stamp;
                triangle(winner);
            }
        }
        const i0 = Math.max(0, Math.floor((x - R - x0) / size));
        const i1 = Math.min(nx - 1, Math.floor((x + R - x0) / size));
        const j0 = Math.max(0, Math.floor((y - R - y0) / size));
        const j1 = Math.min(ny - 1, Math.floor((y + R - y0) / size));
        // The most each square under the tool could give; the most promising first, so the others are mostly passed over.
        let n = 0;
        let first = -1;
        let most = -Infinity;
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const c = j * nx + i;
                const h = high[c];
                if (h === -Infinity) {
                    continue;
                }
                // A triangle's points outside this square are seen from the squares they are in.
                const d2 = away(x0 + i * size, y0 + j * size, x0 + (i + 1) * size, y0 + (j + 1) * size);
                if (d2 > R * R) {
                    continue;
                }
                const bound = flat ? h : h - height(Math.min(R, Math.sqrt(d2)));
                if (bound > most) {
                    most = bound;
                    first = n;
                }
                cells[n] = c;
                bounds[n++] = bound;
            }
        }
        if (first >= 0 && most > best) {
            square(cells[first]);
        }
        for (let m = 0; m < n; m++) {
            if (m !== first && bounds[m] > best) {
                square(cells[m]);
            }
        }
        return best > -Infinity ? Math.max(floor, best + axial) : floor;
    };
}

/** A hollow end: the radii at which m·r - height(r) has a high point. */
function ridges(end: End, m: number): number[] {
    const f = (r: number) => m * r - end.height(r);
    const out = [...end.breaks];
    const n = 128;
    const step = end.radius / n;
    for (let i = 1; i < n; i++) {
        if (f(i * step) >= f((i - 1) * step) && f(i * step) >= f((i + 1) * step)) {
            let lo = (i - 1) * step;
            let hi = (i + 1) * step;
            for (let k = 0; k < 40; k++) {
                const u = lo + (hi - lo) / 3;
                const v = hi - (hi - lo) / 3;
                if (f(u) < f(v)) {
                    lo = u;
                } else {
                    hi = v;
                }
            }
            out.push((lo + hi) / 2);
        }
    }
    return out;
}
