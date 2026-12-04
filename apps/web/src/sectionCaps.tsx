// Caps for the section view: the solid's inside where a section plane cuts it, filled (the stencil method). For each
// part and plane, the part's back faces add to the stencil and its front faces take away, both cut by that plane only,
// so the stencil is set where the plane lies inside the solid; then a large quad on the plane is drawn where it is set,
// clearing it again. Each part has its own render orders, so its caps take its colour.

import { useMemo } from 'react';
import {
    BackSide, Color, DecrementWrapStencilOp, DoubleSide, FrontSide, IncrementWrapStencilOp, Matrix4, MeshBasicMaterial, NotEqualStencilFunc,
    Plane, PlaneGeometry, Quaternion, ReplaceStencilOp, Vector3, type BufferGeometry,
} from 'three';
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { PLANE_POOL, sectionPlane, useSection } from './section';

const noRaycast = () => null;

/** Render orders after the model (0..5): two stencil passes and the cap, per plane, per part. */
const BASE_ORDER = 20;
const PER_PLANE = 3;
const PER_PART = 3 * PER_PLANE;

export const sectionOrder = (part: number, plane: number, step: 0 | 1 | 2): number => BASE_ORDER + part * PER_PART + plane * PER_PLANE + step;

/** Stencil counting of one part copy's faces against each section plane; goes inside the part's own transform. */
export function SectionStencil({ geometry, order }: { geometry: BufferGeometry; order: number }) {
    const active = useSection((s) => s.active && s.cap);
    const count = useSection((s) => (s.active && s.cap ? s.planes.length : 0));
    const materials = useMemo(() => Array.from({ length: count }, (_, i) => [BackSide, FrontSide].map((side) => new MeshBasicMaterial({
        side, colorWrite: false, depthWrite: false, depthTest: false,
        stencilWrite: true, stencilFunc: 519 /* AlwaysStencilFunc */,
        stencilFail: side === BackSide ? IncrementWrapStencilOp : DecrementWrapStencilOp,
        stencilZFail: side === BackSide ? IncrementWrapStencilOp : DecrementWrapStencilOp,
        stencilZPass: side === BackSide ? IncrementWrapStencilOp : DecrementWrapStencilOp,
        clippingPlanes: [PLANE_POOL[i]],
    }))), [count]);
    useEffect(() => () => materials.flat().forEach((m) => m.dispose()), [materials]);
    if (!active) {
        return null;
    }
    return (
        <>
            {materials.map(([back, front], i) => (
                <group key={i}>
                    <mesh geometry={geometry} material={back} renderOrder={sectionOrder(order, i, 0)} raycast={noRaycast} />
                    <mesh geometry={geometry} material={front} renderOrder={sectionOrder(order, i, 1)} raycast={noRaycast} />
                </group>
            ))}
        </>
    );
}

/** Size of a cap quad, mm: larger than any model. */
const CAP_SIZE = 40_000;

/**
 * The cap quads of every section plane for one part, in world coordinates. With several planes a cap is trimmed by
 * the others to the part of its plane that lies beyond them (where the model is removed).
 */
export function SectionCapPlanes({ order, color }: { order: number; color: string }) {
    const state = useSection();
    const invalidate = useThree((s) => s.invalidate);
    const geometry = useMemo(() => new PlaneGeometry(CAP_SIZE, CAP_SIZE), []);
    const planes = state.active && state.cap ? state.planes : [];
    const caps = useMemo(() => planes.map((spec, i) => {
        const { normal, point } = sectionPlane(spec);
        const n = new Vector3(...normal);
        const matrix = new Matrix4().compose(new Vector3(...point), new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), n), new Vector3(1, 1, 1));
        // The other planes, turned round: the cap keeps only what lies on their removed side.
        const others = planes.length > 1 ? PLANE_POOL.slice(0, planes.length).filter((_, k) => k !== i).map((p) => new Plane().copy(p).negate()) : [];
        const material = new MeshBasicMaterial({
            color: new Color(state.capColor ?? color), side: DoubleSide,
            stencilWrite: true, stencilRef: 0, stencilFunc: NotEqualStencilFunc,
            stencilFail: ReplaceStencilOp, stencilZFail: ReplaceStencilOp, stencilZPass: ReplaceStencilOp,
            clippingPlanes: others, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        });
        return { matrix, material };
    }), [JSON.stringify(planes), state.capColor, color]);
    useEffect(() => {
        invalidate();
        return () => caps.forEach((c) => c.material.dispose());
    }, [caps]);
    useEffect(() => () => geometry.dispose(), [geometry]);
    return (
        <>
            {caps.map((cap, i) => (
                <mesh key={i} geometry={geometry} material={cap.material} matrix={cap.matrix} matrixAutoUpdate={false}
                    renderOrder={sectionOrder(order, i, 2)} raycast={noRaycast}
                    onAfterRender={(renderer) => renderer.clearStencil()} />
            ))}
        </>
    );
}

/** Turns on the renderer's per-material clipping, which the section's planes need. */
export function SectionClipping() {
    const gl = useThree((s) => s.gl);
    useEffect(() => {
        gl.localClippingEnabled = true;
    }, [gl]);
    return null;
}
