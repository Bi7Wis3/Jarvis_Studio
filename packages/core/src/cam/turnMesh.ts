// The turned silhouette of a triangle mesh about the spindle axis: its revolved outer envelope and its bore.

import type { Vec3 } from './job';
import { simplifyAbove } from './turnEnvelope';
import type { TurnPoint, TurnProfile } from './turning';

export interface TurnAxis {
    /** A point on the spindle axis: Z is measured from it. */
    origin: Vec3;
    /** Towards the front of the part (away from the chuck). */
    dir: Vec3;
}

/** Like simplifyAbove, but the straight pieces stay on or below the points (a bore must never be read too big). */
export function simplifyBelow(points: TurnPoint[], tolerance: number): TurnPoint[] {
    return simplifyAbove(points.map((p) => ({ z: p.z, x: -p.x })), tolerance).map((p) => ({ z: p.z, x: -p.x }));
}

/**
 * The part's turned outline about the axis, front to back, as straight pieces: `outer` its largest radius at every
 * Z, `inner` its bore (when it has one open to the front).
 *
 * The mesh is cut by planes square to the axis no more than `step` apart. On each plane the largest radius of the
 * triangles' cross-sections is exact; inside each slab the largest radius is at a triangle corner (distance from
 * a line is convex, so over a triangle cut to the slab it peaks at a corner), which is added at its own Z. A face
 * square to the axis is therefore caught wherever it lies, and a step shows within one slab of its place, on the
 * side of more material. The result is then simplified, staying on or above the points, within `tolerance`.
 *
 * The bore is read the same way from the other side: where the spindle line lies outside the material (found by
 * where the line crosses the mesh), the smallest distance from it to the cross-section on each plane, and inside
 * each slab the nearest point of the triangles' edges to it, added at its own Z; where the line lies in material
 * the bore is 0. It is read from the front only as far as it stays open: behind the first place it closes (the
 * floor of a blind bore, or the front itself when there is no hole) nothing is reachable, so the bore ends there.
 * Undercuts behind a narrower part of the bore are kept, as on the outside: the toolpaths bridge what the tool
 * cannot reach. Simplified staying on or below the points. Between the mesh's points its faces are flat, so a round
 * bore reads smaller than the true one by the mesh's sag.
 */
export function profileFromMesh(positions: ArrayLike<number>, indices: ArrayLike<number> | null, axis: TurnAxis, step: number,
    tolerance = step / 10): TurnProfile {
    if (!(step > 0)) {
        throw new Error('The slice step must be more than 0');
    }
    if (!(tolerance > 0)) {
        throw new Error('The tolerance must be more than 0');
    }
    const len = Math.hypot(...axis.dir);
    if (!(len > 0)) {
        throw new Error('The spindle axis has no direction');
    }
    const d = axis.dir.map((v) => v / len) as Vec3;
    const count = indices ? indices.length : positions.length / 3;
    if (count < 3 || count % 3 !== 0) {
        throw new Error('The mesh has no triangles');
    }
    const n = positions.length / 3;
    const zs = new Float64Array(n);
    const us = new Float64Array(n * 3);
    const used = new Uint8Array(n);
    const corner = (i: number) => (indices ? indices[i] : i);
    for (let t = 0; t < count; t++) {
        const v = corner(t);
        if (!(v >= 0 && v < n)) {
            throw new Error('The mesh refers to a point it does not have');
        }
        used[v] = 1;
    }
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let v = 0; v < n; v++) {
        if (!used[v]) {
            continue;
        }
        const p = [positions[3 * v] - axis.origin[0], positions[3 * v + 1] - axis.origin[1], positions[3 * v + 2] - axis.origin[2]];
        const z = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
        zs[v] = z;
        for (let k = 0; k < 3; k++) {
            us[3 * v + k] = p[k] - d[k] * z;
        }
        zMin = Math.min(zMin, z);
        zMax = Math.max(zMax, z);
    }
    if (!(zMax - zMin > 1e-9)) {
        throw new Error('The mesh has no length along the spindle axis');
    }
    const slabs = Math.ceil((zMax - zMin) / step - 1e-9);
    if (slabs > 2_000_000) {
        throw new Error('The slice step is too fine for the length of the part');
    }
    const h = (zMax - zMin) / slabs;
    const planeZ = (k: number) => (k === slabs ? zMin : zMax - k * h);
    const plane = new Float64Array(slabs + 1);
    const inner = new Float64Array(slabs).fill(-Infinity);
    const innerZ = new Float64Array(slabs);
    const radius = (v: number) => Math.hypot(us[3 * v], us[3 * v + 1], us[3 * v + 2]);
    // The bore: smallest radius on each plane and inside each slab.
    const near = new Float64Array(slabs + 1).fill(Infinity);
    const nearSlab = new Float64Array(slabs).fill(Infinity);
    const nearSlabZ = new Float64Array(slabs);
    const slabOf = (z: number) => Math.min(slabs - 1, Math.max(0, Math.floor((zMax - z) / h)));
    const inSlab = (z: number, j: number) => z < planeZ(j) - 1e-9 && z > planeZ(j + 1) + 1e-9;
    // Distance from the axis to the segment between two points given by their offsets from it.
    const segment = (ax: number, ay: number, aw: number, bx: number, by: number, bw: number): number => {
        const ex = bx - ax;
        const ey = by - ay;
        const ew = bw - aw;
        const l = ex * ex + ey * ey + ew * ew;
        const t = l > 0 ? Math.min(1, Math.max(0, -(ax * ex + ay * ey + aw * ew) / l)) : 0;
        return Math.hypot(ax + t * ex, ay + t * ey, aw + t * ew);
    };

    // Two directions square to the axis, for where the axis crosses the triangles.
    const helper: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = [helper[1] * d[2] - helper[2] * d[1], helper[2] * d[0] - helper[0] * d[2], helper[0] * d[1] - helper[1] * d[0]];
    const l1 = Math.hypot(e1[0], e1[1], e1[2]);
    for (let k = 0; k < 3; k++) {
        e1[k] /= l1;
    }
    const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
    const crossings: number[] = [];

    const pts = new Float64Array(9);
    for (let t = 0; t < count; t += 3) {
        const tri = [corner(t), corner(t + 1), corner(t + 2)];
        const tz = tri.map((v) => zs[v]);
        const lo = Math.min(...tz);
        const hi = Math.max(...tz);
        const k0 = Math.max(0, Math.ceil((zMax - hi) / h - 1e-9));
        const k1 = Math.min(slabs, Math.floor((zMax - lo) / h + 1e-9));
        for (let k = k0; k <= k1; k++) {
            const z = planeZ(k);
            let found = 0;
            let flat = 0;
            for (let e = 0; e < 3; e++) {
                const a = tri[e];
                const b = tri[(e + 1) % 3];
                const za = zs[a];
                const zb = zs[b];
                if (Math.abs(za - zb) < 1e-12) {
                    if (Math.abs(za - z) < 1e-9) {
                        plane[k] = Math.max(plane[k], radius(a), radius(b));
                        near[k] = Math.min(near[k], segment(us[3 * a], us[3 * a + 1], us[3 * a + 2], us[3 * b], us[3 * b + 1], us[3 * b + 2]));
                        flat++;
                    }
                    continue;
                }
                const s = (z - za) / (zb - za);
                if (s < -1e-12 || s > 1 + 1e-12) {
                    continue;
                }
                const c = Math.min(1, Math.max(0, s));
                const x = us[3 * a] + c * (us[3 * b] - us[3 * a]);
                const y = us[3 * a + 1] + c * (us[3 * b + 1] - us[3 * a + 1]);
                const w = us[3 * a + 2] + c * (us[3 * b + 2] - us[3 * a + 2]);
                plane[k] = Math.max(plane[k], Math.hypot(x, y, w));
                if (found < 3) {
                    pts[3 * found] = x;
                    pts[3 * found + 1] = y;
                    pts[3 * found + 2] = w;
                    found++;
                }
            }
            // The cross-section's piece on this plane (a triangle lying in it is caught by its edges and the crossing).
            for (let i = 0; i < found; i++) {
                for (let j = i + 1; j < found; j++) {
                    near[k] = Math.min(near[k], segment(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2], pts[3 * j], pts[3 * j + 1], pts[3 * j + 2]));
                }
                if (found === 1) {
                    near[k] = Math.min(near[k], Math.hypot(pts[0], pts[1], pts[2]));
                }
            }
            if (flat === 3) {
                // A face square to the axis: the axis may pass through it.
                const [a, b, c] = tri;
                const p2 = (v: number) => [us[3 * v] * e1[0] + us[3 * v + 1] * e1[1] + us[3 * v + 2] * e1[2], us[3 * v] * e2[0] + us[3 * v + 1] * e2[1] + us[3 * v + 2] * e2[2]];
                const [pa, pb, pc] = [p2(a), p2(b), p2(c)];
                const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
                const w0 = (pb[0] * pc[1] - pb[1] * pc[0]) / area;
                const w1 = (pc[0] * pa[1] - pc[1] * pa[0]) / area;
                if (Math.abs(area) > 1e-18 && w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) {
                    near[k] = 0;
                }
            }
        }
        // Nearest points of the edges to the axis, inside the slabs.
        for (let e = 0; e < 3; e++) {
            const a = tri[e];
            const b = tri[(e + 1) % 3];
            const ex = us[3 * b] - us[3 * a];
            const ey = us[3 * b + 1] - us[3 * a + 1];
            const ew = us[3 * b + 2] - us[3 * a + 2];
            const l = ex * ex + ey * ey + ew * ew;
            const s = l > 0 ? Math.min(1, Math.max(0, -(us[3 * a] * ex + us[3 * a + 1] * ey + us[3 * a + 2] * ew) / l)) : 0;
            const z = zs[a] + s * (zs[b] - zs[a]);
            const j = slabOf(z);
            if (inSlab(z, j)) {
                const r = Math.hypot(us[3 * a] + s * ex, us[3 * a + 1] + s * ey, us[3 * a + 2] + s * ew);
                if (r < nearSlab[j]) {
                    nearSlab[j] = r;
                    nearSlabZ[j] = z;
                }
            }
        }
        // Where the axis passes through the triangle.
        const p2 = (v: number) => [us[3 * v] * e1[0] + us[3 * v + 1] * e1[1] + us[3 * v + 2] * e1[2], us[3 * v] * e2[0] + us[3 * v + 1] * e2[1] + us[3 * v + 2] * e2[2]];
        const [pa, pb, pc] = [p2(tri[0]), p2(tri[1]), p2(tri[2])];
        const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
        const scale = Math.max(Math.abs(pa[0]), Math.abs(pa[1]), Math.abs(pb[0]), Math.abs(pb[1]), Math.abs(pc[0]), Math.abs(pc[1]), 1e-9);
        if (Math.abs(area) > 1e-12 * scale * scale) {
            const w0 = (pb[0] * pc[1] - pb[1] * pc[0]) / area;
            const w1 = (pc[0] * pa[1] - pc[1] * pa[0]) / area;
            const w2 = 1 - w0 - w1;
            if (w0 >= -1e-9 && w1 >= -1e-9 && w2 >= -1e-9) {
                const z = w0 * tz[0] + w1 * tz[1] + w2 * tz[2];
                crossings.push(z);
                const j = slabOf(z);
                if (inSlab(z, j) && 0 < nearSlab[j]) {
                    nearSlab[j] = 0;
                    nearSlabZ[j] = z;
                }
            }
        }
    }
    for (let v = 0; v < n; v++) {
        if (!used[v]) {
            continue;
        }
        const j = Math.min(slabs - 1, Math.max(0, Math.floor((zMax - zs[v]) / h)));
        if (zs[v] < planeZ(j) - 1e-9 && zs[v] > planeZ(j + 1) + 1e-9 && radius(v) > inner[j]) {
            inner[j] = radius(v);
            innerZ[j] = zs[v];
        }
    }
    const points: TurnPoint[] = [];
    for (let k = 0; k <= slabs; k++) {
        points.push({ z: planeZ(k), x: plane[k] });
        if (k < slabs && inner[k] > -Infinity) {
            const z0 = planeZ(k);
            const z1 = planeZ(k + 1);
            const chord = plane[k] + (plane[k + 1] - plane[k]) * (z0 - innerZ[k]) / (z0 - z1);
            if (inner[k] > chord + 1e-12) {
                points.push({ z: innerZ[k], x: inner[k] });
            }
        }
    }
    const outer = simplifyAbove(points, tolerance);
    const bore = readBore(crossings, near, nearSlab, nearSlabZ, slabs, planeZ, tolerance);
    return bore ? { outer, inner: bore } : { outer };
}

/** The bore front to back as far as it stays open, from the smallest radii found, or undefined without one. */
function readBore(crossings: number[], near: Float64Array, nearSlab: Float64Array, nearSlabZ: Float64Array, slabs: number,
    planeZ: (k: number) => number, tolerance: number): TurnPoint[] | undefined {
    // Crossings of the axis, front to back, those at one place (a shared corner or edge) counted once.
    const sorted = [...crossings].sort((a, b) => b - a).filter((z, i, all) => i === 0 || all[i - 1] - z > 1e-7);
    let passed = 0;
    const valueAt = (k: number): number => {
        const z = planeZ(k);
        while (passed < sorted.length && sorted[passed] > z + 1e-9) {
            passed++;
        }
        // Inside the material when the axis has crossed the surface an odd number of times since the front.
        if (passed % 2 === 1) {
            return 0;
        }
        return Number.isFinite(near[k]) ? near[k] : 0;
    };
    const points: TurnPoint[] = [];
    let last = valueAt(0);
    if (!(last > tolerance)) {
        return undefined;
    }
    points.push({ z: planeZ(0), x: last });
    for (let k = 0; k < slabs; k++) {
        const next = valueAt(k + 1);
        if (Number.isFinite(nearSlab[k])) {
            const z0 = planeZ(k);
            const z1 = planeZ(k + 1);
            const chord = last + (next - last) * (z0 - nearSlabZ[k]) / (z0 - z1);
            if (nearSlab[k] < chord - 1e-12) {
                points.push({ z: nearSlabZ[k], x: nearSlab[k] });
                if (nearSlab[k] <= 1e-9) {
                    break;
                }
            }
        }
        points.push({ z: planeZ(k + 1), x: next });
        if (next <= 1e-9) {
            break;
        }
        last = next;
    }
    const end = points[points.length - 1];
    if (end.x <= 1e-9) {
        end.x = 0;
    }
    return simplifyBelow(points, tolerance);
}
