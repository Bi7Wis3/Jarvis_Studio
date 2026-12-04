// Interference detection (SolidWorks Interference Detection): every pair of component copies, as placed, whose solids
// share volume, with that volume and the shared solid's mesh for the view; optionally pairs that only touch
// (coincidence), and pairs of bodies within one multibody part. Exact booleans on the B-rep. Kernel only.

import { measureDistanceBetween, measureVolume, type Shape3D } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import { meshSolid } from './build.js';
import { placeShape } from './measureExact.js';

export interface InterferenceItem {
    /** Index into the request's components, and which body of it (multibody parts; 0 otherwise). */
    component: number;
    body: number;
}

export interface Interference {
    a: InterferenceItem;
    b: InterferenceItem;
    /** mm³; 0 for a pair that only touches. */
    volume: number;
    kind: 'interference' | 'coincident';
    /** The shared solid in the assembly's frame: positions and triangle indices. */
    mesh?: { positions: number[]; indices: number[] };
}

export interface InterferenceOptions {
    /** Report pairs that touch without sharing volume. */
    coincidence?: boolean;
    /** Also check the bodies of each multibody part against each other. */
    multibody?: boolean;
}

type Box = [Vec3, Vec3];

function boxOf(shape: Shape3D): Box {
    const box = shape.boundingBox;
    const [min, max] = box.bounds;
    box.delete();
    return [min as Vec3, max as Vec3];
}

const boxesMeet = (a: Box, b: Box, gap: number): boolean => [0, 1, 2].every((k) => a[0][k] <= b[1][k] + gap && b[0][k] <= a[1][k] + gap);

/** The solids of a shape (a multibody part has several). */
function solidsOf(shape: Shape3D): Shape3D[] {
    const solids = (shape as unknown as { solids: Shape3D[] }).solids ?? [];
    return solids.length ? solids : [shape];
}

/** Volumes below this (mm³) are numerical noise of the boolean, not an interference. */
const NOISE = 1e-6;
const TOUCH = 1e-4;

/** Rounded positions keep the answer small. */
const short = (v: number) => Math.round(v * 1000) / 1000;

function shared(a: Shape3D, b: Shape3D): { volume: number; mesh?: Interference['mesh'] } {
    const common = a.clone().intersect(b.clone()) as Shape3D;
    try {
        const volume = measureVolume(common);
        if (!(volume > NOISE)) {
            return { volume: 0 };
        }
        const mesh = meshSolid(common, 'coarse');
        return { volume, mesh: { positions: Array.from(mesh.positions, short), indices: Array.from(mesh.indices) } };
    } finally {
        common.delete();
    }
}

/**
 * Checks components against each other: `components[i]` is a built solid (null: none) placed by `matrix` (null: as
 * built). Pairs of the same component's copies are checked too; `skip` leaves out pairs (e.g. two copies of one part when
 * the caller does not want them).
 */
export function findInterferences(components: { shape: Shape3D | null; matrix: number[] | null }[], options: InterferenceOptions = {}): Interference[] {
    const placed = components.map(({ shape, matrix }) => {
        if (!shape) {
            return null;
        }
        const moved = placeShape(shape.clone() as never, matrix) as unknown as Shape3D;
        return { shape: moved, bodies: solidsOf(moved), box: boxOf(moved) };
    });
    const out: Interference[] = [];
    const test = (a: InterferenceItem, sa: Shape3D, b: InterferenceItem, sb: Shape3D) => {
        if (!boxesMeet(boxOf(sa), boxOf(sb), TOUCH)) {
            return;
        }
        const found = shared(sa, sb);
        if (found.volume > 0) {
            out.push({ a, b, volume: found.volume, kind: 'interference', ...(found.mesh ? { mesh: found.mesh } : {}) });
        } else if (options.coincidence && measureDistanceBetween(sa, sb) <= TOUCH) {
            out.push({ a, b, volume: 0, kind: 'coincident' });
        }
    };
    try {
        for (let i = 0; i < placed.length; i++) {
            const pi = placed[i];
            if (!pi) continue;
            if (options.multibody && pi.bodies.length > 1) {
                for (let x = 0; x < pi.bodies.length; x++) {
                    for (let y = x + 1; y < pi.bodies.length; y++) {
                        test({ component: i, body: x }, pi.bodies[x], { component: i, body: y }, pi.bodies[y]);
                    }
                }
            }
            for (let j = i + 1; j < placed.length; j++) {
                const pj = placed[j];
                if (!pj || !boxesMeet(pi.box, pj.box, TOUCH)) continue;
                // Body by body, so a multibody part says which of its bodies is in the way.
                pi.bodies.forEach((ba, x) => pj.bodies.forEach((bb, y) => test({ component: i, body: x }, ba, { component: j, body: y }, bb)));
            }
        }
    } finally {
        for (const p of placed) {
            if (!p) continue;
            p.bodies.forEach((b) => b !== p.shape && b.delete());
            p.shape.delete();
        }
    }
    return out.sort((x, y) => y.volume - x.volume);
}
