// What Print mode draws in the view while the layers are shown: the printer's bed and the sliced toolpaths up to the
// layer chosen, coloured by feature type, the top layer brighter than those under it. The bed's middle sits at the
// view's origin; g-code X, Y lie on the ground and its Z is the view's up.
//
// Every path is in one indexed line buffer, ordered by layer (printModel.ts buildLayerLines); the slider only moves
// the draw ranges of two geometries sharing it (the layers below, dimmed, and the top one).

import { useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import type { CameraControlsImpl } from '@react-three/drei';
import { Box3, BufferAttribute, BufferGeometry, Float32BufferAttribute, MathUtils, Sphere, Vector3, type PerspectiveCamera } from 'three';
import { useStudio } from '../state';
import { buildLayerLines, layerRanges } from './printModel';
import { chosenProfile, usePrint } from './printState';

const none = () => null;
const DEFAULT_BED: [number, number] = [200, 200];

/** True while the print's layers take the model's place in the view. */
export const usePrintLayersShown = (): boolean => usePrint((s) => s.active && s.show === 'layers' && !!s.layers && s.layers.z.length > 0);

export function PrintOverlay() {
    const shown = usePrintLayersShown();
    const layers = usePrint((s) => s.layers);
    const layersOf = usePrint((s) => s.layersOf);
    const layer = usePrint((s) => s.layer);
    const server = usePrint((s) => s.server);
    const saved = useStudio((s) => s.history?.printJob);
    const refit = useStudio((s) => s.refit);
    const printer = chosenProfile(server, saved ?? server?.job ?? null, 'printer');
    const size: [number, number] = printer ? [printer.bed[0], printer.bed[1]] : DEFAULT_BED;
    const origin: [number, number] = printer ? printer.bedOrigin : [0, 0];
    const centre: [number, number] = [origin[0] + size[0] / 2, origin[1] + size[1] / 2];
    const camera = useThree((s) => s.camera) as PerspectiveCamera;
    const controls = useThree((s) => s.controls) as CameraControlsImpl | null;
    const invalidate = useThree((s) => s.invalidate);

    const lines = useMemo(() => (layers ? buildLayerLines(layers, centre) : null), [layers, centre[0], centre[1]]);
    const geometries = useMemo(() => {
        if (!lines) {
            return null;
        }
        const position = new BufferAttribute(lines.positions, 3);
        const color = new BufferAttribute(lines.colours, 3, true);
        const index = new BufferAttribute(lines.index, 1);
        const box = lines.index.length ? new Box3(new Vector3(...lines.min), new Vector3(...lines.max)) : new Box3(new Vector3(), new Vector3());
        const make = () => {
            const g = new BufferGeometry();
            g.setAttribute('position', position);
            g.setAttribute('color', color);
            g.setIndex(index);
            // Bounds known already: three would otherwise walk every point to find them.
            g.boundingBox = box;
            g.boundingSphere = box.getBoundingSphere(new Sphere());
            return g;
        };
        return { below: make(), top: make() };
    }, [lines]);
    useEffect(() => () => {
        geometries?.below.dispose();
        geometries?.top.dispose();
    }, [geometries]);

    // The slider: draw ranges only.
    useEffect(() => {
        if (!geometries || !lines) {
            return;
        }
        const { below, top } = layerRanges(lines.layerEnd, layer);
        geometries.below.setDrawRange(0, below);
        geometries.top.setDrawRange(top[0], top[1]);
        invalidate();
    }, [geometries, lines, layer, invalidate]);

    const bed = useMemo(() => bedLines(size), [size[0], size[1]]);
    useEffect(() => () => bed.dispose(), [bed]);

    // Frame the print when its layers first show, and on Fit while they do (after the model's framing).
    const framed = useRef<{ of: string | null; refit: number }>({ of: null, refit });
    useEffect(() => {
        if (!shown || !controls || !lines) {
            return;
        }
        const state = framed.current;
        if (state.of === layersOf && state.refit === refit) {
            return;
        }
        state.of = layersOf;
        state.refit = refit;
        const timer = window.setTimeout(() => frame(controls, camera, lines.min, lines.max), 0);
        return () => window.clearTimeout(timer);
    }, [shown, controls, lines, layersOf, refit, camera]);

    if (!shown || !geometries) {
        return null;
    }
    return (
        <group>
            <lineSegments geometry={bed.grid} raycast={none} renderOrder={1}>
                <lineBasicMaterial color="#3a4a66" transparent opacity={0.45} depthWrite={false} toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={bed.outline} raycast={none} renderOrder={1}>
                <lineBasicMaterial color="#8aa0c8" toneMapped={false} />
            </lineSegments>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} raycast={none}>
                <planeGeometry args={size} />
                <meshBasicMaterial color="#0e1420" transparent opacity={0.55} depthWrite={false} toneMapped={false} />
            </mesh>
            <lineSegments geometry={geometries.below} raycast={none} frustumCulled={false} renderOrder={2}>
                <lineBasicMaterial vertexColors color="#8c8c8c" toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={geometries.top} raycast={none} frustumCulled={false} renderOrder={3}>
                <lineBasicMaterial vertexColors color="#ffffff" toneMapped={false} />
            </lineSegments>
        </group>
    );
}

/** The bed's outline and a 10 mm grid on it, the middle at the origin. */
function bedLines(size: [number, number]): { outline: BufferGeometry; grid: BufferGeometry; dispose: () => void } {
    const [w, d] = [size[0] / 2, size[1] / 2];
    const outline = new BufferGeometry();
    outline.setAttribute('position', new Float32BufferAttribute([
        -w, 0, -d, w, 0, -d, w, 0, -d, w, 0, d, w, 0, d, -w, 0, d, -w, 0, d, -w, 0, -d,
    ], 3));
    const grid: number[] = [];
    const step = 10;
    for (let x = -w + step; x < w - 1e-6; x += step) {
        grid.push(x, 0, -d, x, 0, d);
    }
    for (let z = -d + step; z < d - 1e-6; z += step) {
        grid.push(-w, 0, z, w, 0, z);
    }
    const lines = new BufferGeometry();
    lines.setAttribute('position', new Float32BufferAttribute(grid, 3));
    return {
        outline, grid: lines, dispose: () => {
            outline.dispose();
            lines.dispose();
        },
    };
}

function frame(controls: CameraControlsImpl, camera: PerspectiveCamera, min: [number, number, number], max: [number, number, number]): void {
    if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) {
        return;
    }
    const lo = new Vector3(...min);
    const hi = new Vector3(...max);
    // Down to the bed, so a thin first layer is framed with room around it.
    lo.y = 0;
    const centre = lo.clone().add(hi).multiplyScalar(0.5);
    const radius = Math.max(lo.distanceTo(hi) / 2, 10);
    const vertical = MathUtils.degToRad(camera.fov);
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
    const distance = (radius / Math.sin(Math.min(vertical, horizontal) / 2)) * 1.25;
    const direction = controls.getPosition(new Vector3()).sub(controls.getTarget(new Vector3()));
    if (direction.lengthSq() < 1e-9) {
        direction.set(1, 0.8, 1);
    }
    direction.normalize();
    const at = centre.clone().addScaledVector(direction, distance);
    void controls.setLookAt(at.x, at.y, at.z, centre.x, centre.y, centre.z, true);
    void controls.setFocalOffset(0, 0, 0, true);
}
