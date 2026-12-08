// What CAM draws in the view: the stock as a ghost box (a turning job: the bar's half section and the part's outline),
// the machine zero and the toolpaths.

import { useEffect, useMemo } from 'react';
import { Line } from '@react-three/drei';
import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, EdgesGeometry, Matrix4, Vector3 } from 'three';
import type { Part, Project } from '@jarvis/core';
import { turnStockSection, type MoveKind, type StockTop, type Vec3 } from '@jarvis/core/cam';
import { partMatrix } from '../toolHandles';
import { useKernelMesh } from '../meshes';
import { useStudio } from '../state';
import { draftJob, jobsOfPart, useJobs, type Preview } from './camJobs';
import { useCam } from './camState';
import { useSim } from './simState';
import { SimView } from './SimView';

// A ramp is a plunge that also moves sideways (a helix into a pocket): its own colour, so it does not read as drilling.
type Shown = MoveKind | 'ramp';
const COLOURS: Record<Shown, string> = { rapid: '#ffc233', plunge: '#ff6b6b', ramp: '#c4b5fd', lead: '#4ade80', cut: '#3ea6ff', dwell: '#ffffff' };
const none = () => { };

export function CamOverlay({ project }: { project: Project }) {
    const active = useCam((s) => s.active);
    const part = useStudio((s) => s.activePart);
    const preview = useJobs((s) => s.preview);
    const found = project.parts.find((p) => p.id === part);
    const simulating = useSim((s) => s.open);
    const jobId = useJobs((s) => s.jobId);
    const editing = useJobs((s) => s.editing);
    const job = active && found ? draftJob(jobsOfPart(project.cam?.jobs, found.id), { jobId, editing: editing?.job.part === found.id ? editing : null }) : null;
    // The job's fixtures, see-through where they are placed against the part: from all the parts, as the view is given
    // only those shown (in the part workspace the part alone, and never a part hidden in the assembly).
    const allParts = useStudio((s) => s.history?.parts) ?? project.parts;
    const others = job && job.type !== 'turning' ? allParts.filter((p) => job.fixtures?.includes(p.id)) : [];
    const ghosts = others.map((p) => <Ghost key={p.id} part={p} />);
    if (active && simulating && found) {
        return <>{ghosts}<SimView placed={partMatrix(found)} /></>;
    }
    return active && preview && found && preview.part === part ? <>{ghosts}<Job preview={preview} placed={partMatrix(found)} /></> : null;
}

/** Another part drawn see-through where it is placed: a fixture. */
function Ghost({ part }: { part: Part }) {
    const mesh = useKernelMesh(part.id);
    const matrix = useMemo(() => partMatrix(part), [part.position.join(), part.rotation.join()]);
    if (!mesh) {
        return null;
    }
    return (
        <mesh geometry={mesh.surface} matrixAutoUpdate={false} matrix={matrix} raycast={none} renderOrder={2} dispose={null}>
            <meshBasicMaterial color="#f59e0b" transparent opacity={0.18} depthWrite={false} side={DoubleSide} toneMapped={false} />
        </mesh>
    );
}

/** The top of stock from a solid or a sketch, see-through, as the simulation starts from it (cells without stock left out). */
function StockTopSurface({ top, bottom }: { top: StockTop; bottom: number }) {
    const geometry = useMemo(() => {
        const { nx, ny, x0, y0, cellX, cellY, z } = top;
        const positions = new Float32Array(nx * ny * 3);
        for (let j = 0; j < ny; j++) {
            for (let i = 0; i < nx; i++) {
                const k = j * nx + i;
                positions.set([x0 + (i + 0.5) * cellX, y0 + (j + 0.5) * cellY, z[k]], k * 3);
            }
        }
        const index: number[] = [];
        const solid = (k: number) => z[k] > bottom + 1e-6;
        for (let j = 0; j + 1 < ny; j++) {
            for (let i = 0; i + 1 < nx; i++) {
                const a = j * nx + i;
                if (solid(a) && solid(a + 1) && solid(a + nx) && solid(a + nx + 1)) {
                    index.push(a, a + 1, a + nx + 1, a, a + nx + 1, a + nx);
                }
            }
        }
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(positions, 3));
        g.setIndex(index);
        return g;
    }, [top, bottom]);
    useEffect(() => () => geometry.dispose(), [geometry]);
    return (
        <mesh geometry={geometry} raycast={none} renderOrder={2}>
            <meshBasicMaterial color="#6ee7b7" transparent opacity={0.22} depthWrite={false} side={DoubleSide} toneMapped={false} />
        </mesh>
    );
}

function Job({ preview, placed }: { preview: Preview; placed: Matrix4 }) {
    const operationId = useJobs((s) => s.operationId);
    const editing = useJobs((s) => s.editing);
    const only = editing?.kind === 'operation' ? editing.operationId : operationId;
    const { frame, stock } = preview.geometry;
    // Machining coordinates to the view: through the work coordinate system, then the part's place.
    const matrix = placed.clone().multiply(new Matrix4()
        .makeBasis(new Vector3(...frame.x), new Vector3(...frame.y), new Vector3(...frame.z))
        .setPosition(...frame.origin));
    const size = [0, 1, 2].map((k) => stock.max[k] - stock.min[k]) as Vec3;
    const centre = [0, 1, 2].map((k) => (stock.max[k] + stock.min[k]) / 2) as Vec3;
    const edges = useMemo(() => {
        const box = new BoxGeometry(...size);
        const points = [...new EdgesGeometry(box).attributes.position.array];
        box.dispose();
        return points.reduce<Vec3[]>((out, _v, i) => i % 3 ? out : [...out, [points[i] + centre[0], points[i + 1] + centre[1], points[i + 2] + centre[2]]], []);
    }, [size.join(), centre.join()]);
    const lines = useMemo(() => {
        const segments: Record<Shown, Vec3[]> = { rapid: [], plunge: [], ramp: [], lead: [], cut: [], dwell: [] };
        for (const { id, path } of preview.operations) {
            if (path && (!only || only === id)) {
                path.moves.forEach((m, i) => {
                    if (i > 0) {
                        const from = path.moves[i - 1].to;
                        const sideways = m.kind === 'plunge' && (Math.abs(m.to[0] - from[0]) > 1e-9 || Math.abs(m.to[1] - from[1]) > 1e-9);
                        segments[sideways ? 'ramp' : m.kind].push(from, m.to);
                    }
                });
            }
        }
        return segments;
    }, [preview, only]);
    const reach = Math.max(...size) * 0.2;
    const paths = (Object.keys(lines) as Shown[]).map((kind) => lines[kind].length > 0 && (
        <Line key={kind} points={lines[kind]} segments color={COLOURS[kind]} lineWidth={1.2} dashed={kind === 'rapid'} dashSize={1.5} gapSize={1} raycast={none} renderOrder={5} />
    ));
    if (preview.turning) {
        return (
            <group matrixAutoUpdate={false} matrix={matrix}>
                <TurnShapes turning={preview.turning} reach={reach} />
                {paths}
            </group>
        );
    }
    if (preview.geometry.round) {
        return (
            <group matrixAutoUpdate={false} matrix={matrix}>
                <RoundStock round={preview.geometry.round} length={size['xyz'.indexOf(preview.geometry.round.axis)]} />
                {(['x', 'y', 'z'] as const).map((axis, k) => (
                    <Line key={axis} points={[[0, 0, 0], [k === 0 ? reach : 0, k === 1 ? reach : 0, k === 2 ? reach : 0]]}
                        color={['#ef4444', '#22c55e', '#3b82f6'][k]} lineWidth={3} depthTest={false} renderOrder={6} raycast={none} />
                ))}
                {paths}
            </group>
        );
    }
    const stockTop = preview.geometry.stockTop;
    return (
        <group matrixAutoUpdate={false} matrix={matrix}>
            {stockTop ? <StockTopSurface top={stockTop} bottom={stock.min[2]} /> : (
                <mesh position={centre} raycast={none}>
                    <boxGeometry args={size} />
                    <meshBasicMaterial color="#6ee7b7" transparent opacity={0.08} depthWrite={false} side={DoubleSide} toneMapped={false} />
                </mesh>
            )}
            <Line points={edges} segments color="#6ee7b7" lineWidth={1} transparent opacity={0.6} raycast={none} />
            {(['x', 'y', 'z'] as const).map((axis, k) => (
                <Line key={axis} points={[[0, 0, 0], [k === 0 ? reach : 0, k === 1 ? reach : 0, k === 2 ? reach : 0]]}
                    color={['#ef4444', '#22c55e', '#3b82f6'][k]} lineWidth={3} depthTest={false} renderOrder={6} raycast={none} />
            ))}
            {paths}
        </group>
    );
}

/** Round stock: a see-through cylinder with its end circles and four lines along its side, like the box ghost. */
function RoundStock({ round, length }: { round: NonNullable<Preview['geometry']['round']>; length: number }) {
    const k = 'xyz'.indexOf(round.axis);
    const [a, b] = [0, 1, 2].filter((i) => i !== k);
    const at = (along: number, u: number, v: number): Vec3 => {
        const p: Vec3 = [...round.centre];
        p[k] += along;
        p[a] += u;
        p[b] += v;
        return p;
    };
    const circle = (along: number): Vec3[] => Array.from({ length: 65 }, (_, i) => {
        const t = 2 * Math.PI * i / 64;
        return at(along, round.radius * Math.cos(t), round.radius * Math.sin(t));
    });
    const sides: Vec3[] = [0, 1, 2, 3].flatMap((i) => {
        const t = Math.PI / 2 * i;
        const [u, v] = [round.radius * Math.cos(t), round.radius * Math.sin(t)];
        return [at(-length / 2, u, v), at(length / 2, u, v)];
    });
    // three's cylinder runs along Y: turn it onto the stock's axis.
    const rotation: Vec3 = round.axis === 'x' ? [0, 0, Math.PI / 2] : round.axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, 0];
    return (
        <>
            <mesh position={round.centre} rotation={rotation} raycast={none}>
                <cylinderGeometry args={[round.radius, round.radius, length, 64, 1]} />
                <meshBasicMaterial color="#6ee7b7" transparent opacity={0.08} depthWrite={false} side={DoubleSide} toneMapped={false} />
            </mesh>
            <Line points={circle(-length / 2)} color="#6ee7b7" lineWidth={1} transparent opacity={0.6} raycast={none} />
            <Line points={circle(length / 2)} color="#6ee7b7" lineWidth={1} transparent opacity={0.6} raycast={none} />
            <Line points={sides} segments color="#6ee7b7" lineWidth={1} transparent opacity={0.6} raycast={none} />
        </>
    );
}

/**
 * A turning job in its frame (Z the spindle, X the radius): the bar's half section above the spindle line and a faint
 * copy below it, the part's outline, the spindle line dash-dotted and the zero on the front face.
 */
function TurnShapes({ turning, reach }: { turning: NonNullable<Preview['turning']>; reach: number }) {
    const { stock, profile } = turning;
    // The bar's half section, its hole included, closed; drawn on both sides of the spindle line.
    const half = turnStockSection(stock);
    const section = (sign: number): Vec3[] => [...half, half[0]].map((p): Vec3 => [sign * p.x, 0, p.z]);
    const outline = profile.outer.map((p): Vec3 => [p.x, 0, p.z]);
    const bore = (profile.inner ?? []).map((p): Vec3 => [p.x, 0, p.z]);
    const spindle = useMemo(() => {
        // Long dash, gap, dot, gap: drawn as segments, since the line material has one dash length only.
        const from = stock.zFront + Math.max(2, 0.1 * stock.length);
        const to = stock.zBack - Math.max(2, 0.1 * stock.length);
        const dash = Math.max(1, stock.length / 30);
        const out: Vec3[] = [];
        for (let z = from; z > to; z -= dash * 1.9) {
            out.push([0, 0, z], [0, 0, Math.max(to, z - dash)]);
            const dot = z - dash * 1.35;
            if (dot > to) {
                out.push([0, 0, dot], [0, 0, dot - dash * 0.1]);
            }
        }
        return out;
    }, [stock.zFront, stock.zBack, stock.length]);
    return (
        <>
            <Line points={section(1)} color="#6ee7b7" lineWidth={1} transparent opacity={0.7} raycast={none} />
            <Line points={section(-1)} color="#6ee7b7" lineWidth={1} transparent opacity={0.25} raycast={none} />
            {outline.length > 1 && <Line points={outline} color="#f8fafc" lineWidth={1.6} raycast={none} renderOrder={4} />}
            {bore.length > 1 && <Line points={bore} color="#f8fafc" lineWidth={1.6} raycast={none} renderOrder={4} />}
            <Line points={spindle} segments color="#94a3b8" lineWidth={1} raycast={none} />
            <Line points={[[0, 0, 0], [reach, 0, 0]]} color="#ef4444" lineWidth={3} depthTest={false} renderOrder={6} raycast={none} />
            <Line points={[[0, 0, 0], [0, 0, reach]]} color="#3b82f6" lineWidth={3} depthTest={false} renderOrder={6} raycast={none} />
        </>
    );
}
