// The turned silhouette of a triangle mesh: its revolved outer envelope about the spindle axis.

import type { Vec3 } from './job';
import { simplifyAbove } from './turnEnvelope';
import type { TurnPoint, TurnProfile } from './turning';

export interface TurnAxis {
    /** A point on the spindle axis: Z is measured from it. */
    origin: Vec3;
    /** Towards the front of the part (away from the chuck). */
    dir: Vec3;
}

/**
 * The largest radius of the mesh about the axis at every Z, front to back, as straight pieces.
 *
 * The mesh is cut by planes square to the axis no more than `step` apart. On each plane the largest radius of the
 * triangles' cross-sections is exact; inside each slab the largest radius is at a triangle corner (distance from
 * a line is convex, so over a triangle cut to the slab it peaks at a corner), which is added at its own Z. A face
 * square to the axis is therefore caught wherever it lies, and a step shows within one slab of its place, on the
 * side of more material. The result is then simplified, staying on or above the points, within `tolerance`.
 * Only the outer envelope is made; bores are not read from the mesh.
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

    for (let t = 0; t < count; t += 3) {
        const tri = [corner(t), corner(t + 1), corner(t + 2)];
        const tz = tri.map((v) => zs[v]);
        const lo = Math.min(...tz);
        const hi = Math.max(...tz);
        const k0 = Math.max(0, Math.ceil((zMax - hi) / h - 1e-9));
        const k1 = Math.min(slabs, Math.floor((zMax - lo) / h + 1e-9));
        for (let k = k0; k <= k1; k++) {
            const z = planeZ(k);
            for (let e = 0; e < 3; e++) {
                const a = tri[e];
                const b = tri[(e + 1) % 3];
                const za = zs[a];
                const zb = zs[b];
                if (Math.abs(za - zb) < 1e-12) {
                    if (Math.abs(za - z) < 1e-9) {
                        plane[k] = Math.max(plane[k], radius(a), radius(b));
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
    return { outer: simplifyAbove(points, tolerance) };
}
