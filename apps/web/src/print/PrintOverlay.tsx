// What Print mode draws in the view while the layers are shown: the sliced toolpaths up to the layer chosen, coloured
// by feature type, the top layer brighter than those under it. The bed (PlateView.tsx) is drawn under them; its middle
// sits at the view's origin, g-code X, Y lie on the ground and its Z is the view's up.
//
// Every path is in one indexed line buffer, ordered by layer (printModel.ts buildLayerLines); the slider only moves
// the draw ranges of two geometries sharing it (the layers below, dimmed, and the top one).

import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { Box3, BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three';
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
    const layer = usePrint((s) => s.layer);
    const server = usePrint((s) => s.server);
    const saved = useStudio((s) => s.history?.printJob);
    const printer = chosenProfile(server, saved ?? server?.job ?? null, 'printer');
    const size: [number, number] = printer ? [printer.bed[0], printer.bed[1]] : DEFAULT_BED;
    const origin: [number, number] = printer ? printer.bedOrigin : [0, 0];
    const centre: [number, number] = [origin[0] + size[0] / 2, origin[1] + size[1] / 2];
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

    if (!shown || !geometries) {
        return null;
    }
    return (
        <group>
            <lineSegments geometry={geometries.below} raycast={none} frustumCulled={false} renderOrder={2}>
                <lineBasicMaterial vertexColors color="#8c8c8c" toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={geometries.top} raycast={none} frustumCulled={false} renderOrder={3}>
                <lineBasicMaterial vertexColors color="#ffffff" toneMapped={false} />
            </lineSegments>
        </group>
    );
}
