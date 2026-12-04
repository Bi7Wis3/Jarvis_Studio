// A flat face's outline laid flat, for DXF export: every edge of the face in the face's plane, lines and circular
// arcs exact, other curves sampled. The plane's X axis follows the part's X (or Z when the face is square to X), and its
// origin is the part's origin dropped onto the plane, so a face lying in the Top plane keeps its X and Z. Kernel only.

import { getOC, localGC, type Edge, type Shape3D } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import { arcThrough, type DxfEntity, type P2 } from '../export/dxf.js';
import { faceGeometry } from './mateEntities.js';
import { resolveFaces } from './refs.js';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};

function pointAt(edge: Edge, t: number): Vec3 {
    const v = edge.pointAt(t);
    const out: Vec3 = [v.x, v.y, v.z];
    v.delete();
    return out;
}

function circleOf(edge: Edge): { centre: Vec3; radius: number } | null {
    const oc = getOC();
    const [r, gc] = localGC();
    try {
        const circle = r(r(new oc.BRepAdaptor_Curve(edge.wrapped)).Circle());
        const c = r(circle.Location());
        return { centre: [c.X(), c.Y(), c.Z()], radius: circle.Radius() };
    } catch {
        return null;
    } finally {
        gc();
    }
}

/** The outline of the flat face at `pick` (part frame), in the face's own 2D frame, and that frame. */
export function faceOutline(shape: Shape3D, pick: { at: Vec3; normal?: Vec3 }): { entities: DxfEntity[]; origin: Vec3; x: Vec3; y: Vec3 } {
    const face = resolveFaces(shape, [pick])[0];
    const geom = faceGeometry(face, pick.at);
    if (geom.type !== 'plane') {
        throw new Error('the face is not flat, so it has no outline to lay flat; pick a flat face');
    }
    const n = unit(geom.normal);
    const ref: Vec3 = Math.abs(n[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0];
    const x = unit(sub(ref, n.map((v) => v * dot(ref, n)) as Vec3));
    const y = cross(n, x);
    // The part's origin dropped onto the face's plane, so the outline keeps the part's coordinates.
    const origin = n.map((v) => v * dot(geom.origin, n)) as Vec3;
    const flat = (p: Vec3): P2 => {
        const d = sub(p, origin);
        return [dot(d, x), dot(d, y)];
    };
    const entities: DxfEntity[] = [];
    for (const edge of face.edges) {
        const type = edge.geomType;
        if (type === 'LINE') {
            entities.push({ kind: 'line', a: flat(pointAt(edge, 0)), b: flat(pointAt(edge, 1)) });
            continue;
        }
        const circle = type === 'CIRCLE' ? circleOf(edge) : null;
        if (circle) {
            const start = pointAt(edge, 0);
            const end = pointAt(edge, 1);
            if (Math.hypot(...sub(start, end)) < 1e-7) {
                entities.push({ kind: 'circle', centre: flat(circle.centre), radius: circle.radius });
            } else {
                entities.push(arcThrough(flat(start), flat(pointAt(edge, 0.5)), flat(end)));
            }
            continue;
        }
        const points: P2[] = [];
        for (let i = 0; i <= 64; i++) {
            points.push(flat(pointAt(edge, i / 64)));
        }
        entities.push({ kind: 'polyline', points, closed: false });
    }
    return { entities, origin, x, y };
}
