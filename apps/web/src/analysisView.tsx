// The display analyses drawn over the part being edited (analysis.ts does the sums): draft classes or the draft scale,
// wall thickness ranges, curvature colours, or zebra stripes. The analysis stays on after its form closes, until its
// toolbar button is clicked again or another analysis starts. Reports go to the store for the forms' readouts.

import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, DoubleSide, ShaderMaterial, type Plane } from 'three';
import { create } from 'zustand';
import { curvatureAnalysis, draftAnalysis, thicknessAnalysis, type AnalysisMesh, type DraftResult, type ThicknessResult } from './analysis';
import type { KernelMesh } from './meshes';
import type { P3 } from './picking';
import { useSectionClip } from './section';
import { useStudio } from './state';

export type AnalysisKind = 'draft' | 'thickness' | 'curvature' | 'zebra';

export interface AnalysisState {
    kind: AnalysisKind | null;
    draft: { pull: P3; angle: number; classify: boolean; steep: boolean };
    thickness: { target: number; thin: boolean };
    zebra: { stripes: number; direction: 'horizontal' | 'vertical' };
    /** The last results, for the forms. */
    report: { draft?: DraftResult['report']; thickness?: Pick<ThicknessResult, 'ranges' | 'min' | 'max'>; curvature?: { max: number; minRadius: number } };
}

export const useAnalysis = create<AnalysisState>(() => ({
    kind: null,
    draft: { pull: [0, 1, 0], angle: 1, classify: true, steep: false },
    thickness: { target: 1, thin: true },
    zebra: { stripes: 12, direction: 'horizontal' },
    report: {},
}));

export function analysisOff(): void {
    useAnalysis.setState({ kind: null, report: {} });
}

/** The analysis to draw on this part, if any: only the part being edited in the part workspace takes one. */
export function useAnalysisFor(partId: string): AnalysisKind | null {
    const editing = useStudio((s) => s.workspace === 'part' && s.activePart === partId);
    const kind = useAnalysis((s) => s.kind);
    return editing ? kind : null;
}

function analysisMesh(kernel: KernelMesh): AnalysisMesh {
    return { positions: kernel.surface.getAttribute('position').array, indices: kernel.surface.getIndex()?.array ?? [], triFace: kernel.triFace };
}

/** The surface with one colour per triangle (each triangle gets its own three corners). */
function perTriangle(mesh: AnalysisMesh, colors: Float32Array): BufferGeometry {
    const count = Math.floor(mesh.indices.length / 3);
    const positions = new Float32Array(count * 9);
    const rgb = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) {
        for (let k = 0; k < 3; k++) {
            const v = mesh.indices[t * 3 + k] * 3;
            positions.set([mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]], t * 9 + k * 3);
            rgb.set(colors.subarray(t * 3, t * 3 + 3), t * 9 + k * 3);
        }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(positions, 3));
    g.setAttribute('color', new BufferAttribute(rgb, 3));
    g.computeVertexNormals();
    return g;
}

const ZEBRA_VERTEX = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
#include <clipping_planes_pars_vertex>
void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
}
`;

// Stripes of a far, striped surround reflected in the surface: they bend where the curvature changes and break at a
// kink, which is what zebra stripes show.
const ZEBRA_FRAGMENT = /* glsl */ `
uniform float stripes;
uniform float vertical;
varying vec3 vNormal;
varying vec3 vView;
#include <clipping_planes_pars_fragment>
void main() {
    #include <clipping_planes_fragment>
    vec3 r = reflect(-normalize(vView), normalize(vNormal));
    float a = vertical > 0.5 ? atan(r.x, r.z) : asin(clamp(r.y, -1.0, 1.0));
    float s = step(0.5, fract(a * stripes / 3.14159265));
    gl_FragColor = vec4(vec3(mix(0.06, 0.95, s)), 1.0);
}
`;

function zebraMaterial(stripes: number, vertical: boolean, planes: Plane[], intersection: boolean): ShaderMaterial {
    return new ShaderMaterial({
        vertexShader: ZEBRA_VERTEX, fragmentShader: ZEBRA_FRAGMENT, side: DoubleSide, clipping: true,
        clippingPlanes: planes, clipIntersection: intersection,
        uniforms: { stripes: { value: stripes }, vertical: { value: vertical ? 1 : 0 } },
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
}

const noRaycast = () => null;

export interface AnalysisDisplay {
    geometry: BufferGeometry;
    zebra: ShaderMaterial | null;
}

/** The analysis of a part's mesh, worked out once for all its copies; null when none is on. */
export function useAnalysisDisplay(kernel: KernelMesh | null, kind: AnalysisKind | null): AnalysisDisplay | null {
    const draft = useAnalysis((s) => s.draft);
    const thickness = useAnalysis((s) => s.thickness);
    const zebra = useAnalysis((s) => s.zebra);
    const clip = useSectionClip();
    const result = useMemo(() => {
        if (!kernel || !kind) {
            return null;
        }
        const mesh = analysisMesh(kernel);
        if (kind === 'draft') {
            const r = draftAnalysis(mesh, draft.pull, draft.angle, draft.classify, draft.steep);
            return { geometry: perTriangle(mesh, r.colors), report: { draft: r.report }, own: true };
        }
        if (kind === 'thickness') {
            const r = thicknessAnalysis(mesh, thickness.target, thickness.thin);
            return { geometry: perTriangle(mesh, r.colors), report: { thickness: { ranges: r.ranges, min: r.min, max: r.max } }, own: true };
        }
        if (kind === 'curvature') {
            const r = curvatureAnalysis(mesh, kernel.surface.getAttribute('normal').array);
            const g = kernel.surface.clone();
            g.setAttribute('color', new BufferAttribute(r.colors, 3));
            return { geometry: g, report: { curvature: { max: r.max, minRadius: r.minRadius } }, own: true };
        }
        return { geometry: kernel.surface, report: {}, own: false };
    }, [kernel, kind, kind === 'draft' ? JSON.stringify(draft) : '', kind === 'thickness' ? JSON.stringify(thickness) : '']);
    useEffect(() => {
        if (result) {
            useAnalysis.setState({ report: result.report });
        }
        return () => {
            if (result?.own) {
                result.geometry.dispose();
            }
        };
    }, [result]);
    const zebraMat = useMemo(() => (kind === 'zebra' ? zebraMaterial(zebra.stripes, zebra.direction === 'vertical', clip.clippingPlanes, clip.clipIntersection) : null),
        [kind, zebra.stripes, zebra.direction, clip.clipIntersection]);
    useEffect(() => () => zebraMat?.dispose(), [zebraMat]);
    return result ? { geometry: result.geometry, zebra: zebraMat } : null;
}

/** The analysis colours over one copy of the part; goes inside the part's own transform. */
export function AnalysisOverlay({ display }: { display: AnalysisDisplay }) {
    const clip = useSectionClip();
    if (display.zebra) {
        return <mesh geometry={display.geometry} material={display.zebra} renderOrder={1} raycast={noRaycast} />;
    }
    return (
        <mesh geometry={display.geometry} renderOrder={1} raycast={noRaycast}>
            <meshLambertMaterial {...clip} vertexColors side={DoubleSide} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
        </mesh>
    );
}
