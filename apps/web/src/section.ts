// Section view (SolidWorks Section View, planar): up to three planes cut the model away in the view only. Each plane
// starts from the Front, Top or Right plane or a picked flat face, moves along its normal by an offset, turns about its
// own X and Y axes, and can be reversed. With several planes only what lies beyond all of them is removed (a corner
// notch), as SolidWorks does. The shared `SECTION_PLANES` array is handed to every model material as its clipping
// planes; the caps are drawn by SectionCaps (sectionCaps.tsx).

import { create } from 'zustand';
import { Matrix4, Plane, Vector3 } from 'three';
import type { P3 } from './picking';

export type SectionBase = 'front' | 'top' | 'right' | 'face';

export interface SectionPlaneSpec {
    base: SectionBase;
    /** For base 'face': a point on the face and its outward normal, in world coordinates. */
    face?: { point: P3; normal: P3 };
    /** mm along the base plane's normal. */
    offset: number;
    /** Degrees about the plane's own X and Y axes. */
    rotateX: number;
    rotateY: number;
    /** Keep the other side. */
    reverse: boolean;
}

export interface SectionState {
    active: boolean;
    planes: SectionPlaneSpec[];
    /** Fill the cut with a cap. */
    cap: boolean;
    /** Cap colour: the part's own colour (Keep cap color) or this one. */
    capColor: string | null;
}

export const BASE_NORMALS: Record<Exclude<SectionBase, 'face'>, { normal: P3; x: P3 }> = {
    front: { normal: [0, 0, 1], x: [1, 0, 0] },
    top: { normal: [0, 1, 0], x: [1, 0, 0] },
    right: { normal: [1, 0, 0], x: [0, 0, -1] },
};

export const useSection = create<SectionState>(() => ({ active: false, planes: [], cap: true, capColor: null }));

/** Most planes a section has. */
export const MAX_SECTION_PLANES = 3;

/** One three.js plane per section plane, updated in place, so materials and caps keep the same objects. */
export const PLANE_POOL: Plane[] = Array.from({ length: MAX_SECTION_PLANES }, () => new Plane());

/** The clipping planes every model material uses: the pool's first planes, as many as the section has. */
export const SECTION_PLANES: Plane[] = [];

/** A plane's world normal and a point on it, after offset and rotations (the removed side is the one the normal faces). */
export function sectionPlane(spec: SectionPlaneSpec): { normal: P3; point: P3 } {
    const base = spec.base === 'face' && spec.face
        ? { normal: spec.face.normal, x: anyPerpendicular(spec.face.normal), origin: spec.face.point }
        : { ...BASE_NORMALS[spec.base === 'face' ? 'front' : spec.base], origin: [0, 0, 0] as P3 };
    const n = new Vector3(...base.normal).normalize();
    const x = new Vector3(...base.x).normalize();
    const y = n.clone().cross(x).normalize();
    // Turn about the plane's own axes: X first, then Y (both through the plane's origin point).
    const turn = new Matrix4().makeRotationAxis(x, (spec.rotateX * Math.PI) / 180)
        .premultiply(new Matrix4().makeRotationAxis(y, (spec.rotateY * Math.PI) / 180));
    const normal = n.clone().applyMatrix4(turn).normalize();
    const point = new Vector3(...base.origin).addScaledVector(n, spec.offset);
    const out = spec.reverse ? normal.negate() : normal;
    return { normal: out.toArray() as P3, point: point.toArray() as P3 };
}

/** A three.js clipping plane for a section plane: it keeps the side away from the normal. */
export function clippingPlane(spec: SectionPlaneSpec): Plane {
    const { normal, point } = sectionPlane(spec);
    // three.js clips where dot(n, p) + c < 0, so the kept side needs the plane facing away from the removed side.
    const n = new Vector3(...normal).negate();
    return new Plane(n, -n.dot(new Vector3(...point)));
}

function anyPerpendicular(n: P3): P3 {
    const v = new Vector3(...n).normalize();
    const helper = Math.abs(v.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    return helper.cross(v).normalize().toArray() as P3;
}

/** Whether a point is kept by the section: removed only when it lies beyond every plane, as the clipping does. */
export function keptBySection(planes: Plane[], p: P3): boolean {
    if (planes.length === 0) {
        return true;
    }
    const point = new Vector3(...p);
    return planes.some((plane) => plane.distanceToPoint(point) >= 0);
}

function sync(state: SectionState): void {
    const planes = state.active ? state.planes.slice(0, MAX_SECTION_PLANES).map(clippingPlane) : [];
    SECTION_PLANES.length = 0;
    planes.forEach((plane, i) => SECTION_PLANES.push(PLANE_POOL[i].copy(plane)));
}

useSection.subscribe(sync);

/** Turns the section on with these settings (the form calls it on every change). */
export function setSection(patch: Partial<SectionState>): void {
    useSection.setState(patch);
}

export function sectionOff(): void {
    useSection.setState({ active: false });
}

/** Material props for clipping by the section: the shared planes and whether only the corner they all cut is removed. */
export function useSectionClip(): { clippingPlanes: Plane[]; clipIntersection: boolean } {
    const count = useSection((s) => (s.active ? s.planes.length : 0));
    return { clippingPlanes: SECTION_PLANES, clipIntersection: count > 1 };
}
