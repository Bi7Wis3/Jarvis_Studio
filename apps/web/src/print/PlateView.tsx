// The build plate in the view while Print is open: the printer's bed (grid, outline, origin, X and Y), its build
// volume, and every copy on the plate standing where the job puts it, in its part's colour (red when off the bed or
// too tall, amber when overlapping). The selected copy has a move grip and a turning ring; drags show a see-through
// ghost and are saved on release, one step of Undo. Everything is drawn in bed coordinates (Z up) inside one group
// that turns them into the view (plateModel bedMatrix), so the sliced layers (PrintOverlay) land on the same spot.
//
// Pointer input on the canvas is taken at the window in the capture phase, as Manipulators.tsx does, so a press on a
// copy or the ring drags it and does not turn the view.

import { useEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { CameraControlsImpl } from '@react-three/drei';
import {
    BufferAttribute, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Matrix4, Raycaster, Sphere, Vector2, Vector3, type Mesh,
} from 'three';
import { layOnFace, placementOf, turnOnBed, type BedVolume, type PlateInstance } from '@jarvis/core/print';
import { useKernelMesh } from '../meshes';
import { useStudio } from '../state';
import { rayFromCamera } from '../viewProjection';
import {
    angleBetween, bedCentre, bedMatrix, copyStates, instanceOf, rayOnBed, ringRadius, snapMove, snapTurn, withInstance, zUp, type PlacedCopy,
} from './plateModel';
import { commitPlate, extentOf, selectInstance, setPlateShape, usePlate, useShownPlate } from './plateState';
import { usePrintLayersShown as useLayersShown } from './PrintOverlay';
import { usePrint } from './printState';

const none = () => null;
const DRAG_SLOP_PX = 3;
const RED = new Color('#e5484d');
const AMBER = new Color('#f5a524');
const SELECT = '#3d8bff';


// ---- Framing (Fit and the standard views while Print is open) ------------------------------------------------------

let plateTop = 0;

/** What asks for a new framing in Print: entering it, or another bed. */
export function usePrintFrameKey(): string {
    const active = usePrint((s) => s.active);
    const bed = usePrint((s) => {
        const job = useStudio.getState().history?.printJob ?? s.server?.job;
        const printer = s.server?.profiles.printer.find((p) => p.name === job?.printer);
        return printer ? `${printer.bed.join('x')}@${printer.bedOrigin.join(',')}` : '';
    });
    return active ? `print:${bed}` : '';
}

/** The sphere Fit frames in Print: the bed, as high as what stands on it (or the sliced layers). */
export function printFrame(): Sphere | null {
    const print = usePrint.getState();
    if (!print.active) {
        return null;
    }
    const job = useStudio.getState().history?.printJob ?? print.server?.job;
    const printer = print.server?.profiles.printer.find((p) => p.name === job?.printer);
    const size = printer ? printer.bed : [200, 200, 200];
    const layersTop = print.show === 'layers' && print.layers?.z.length ? print.layers.z[print.layers.z.length - 1] : 0;
    const top = Math.max(10, Math.min(size[2], Math.max(plateTop, layersTop)));
    const half = new Vector3(size[0] / 2, top / 2, size[1] / 2);
    return new Sphere(new Vector3(0, top / 2, 0), half.length());
}

// ---- Loading the parts' meshes -----------------------------------------------------------------------------------

/** Loads one part's kernel mesh and keeps it Z up for the plate. */
function ShapeLoader({ partId }: { partId: string }) {
    const mesh = useKernelMesh(partId);
    useEffect(() => {
        if (!mesh) {
            return;
        }
        const position = mesh.surface.getAttribute('position');
        const normal = mesh.surface.getAttribute('normal');
        const index = mesh.surface.getIndex();
        const points = zUp(position.array as Float32Array);
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(points, 3));
        if (normal) {
            geometry.setAttribute('normal', new BufferAttribute(zUp(normal.array as Float32Array), 3));
        }
        const indexes = index ? new Uint32Array(index.array) : new Uint32Array(points.length / 3).map((_, i) => i);
        geometry.setIndex(new BufferAttribute(indexes, 1));
        geometry.computeBoundingSphere();
        geometry.computeBoundingBox();
        const before = shapeGeometry.get(partId);
        shapeGeometry.set(partId, geometry);
        setPlateShape(partId, { points, index: indexes, triFace: mesh.triFace });
        // After the store has the new one, so nothing draws the old one again.
        before?.dispose();
    }, [mesh, partId]);
    return null;
}

/** The Z-up geometry of each part, for drawing (kept out of the store). */
const shapeGeometry = new Map<string, BufferGeometry>();

/** A face's outward normal (part's own frame, Z up): the area-weighted mean of its triangles'. */
function faceNormal(partId: string, triangle: number): [number, number, number] | null {
    const shape = usePlate.getState().shapes[partId];
    if (!shape) {
        return null;
    }
    const face = shape.triFace[triangle];
    const n = [0, 0, 0];
    const p = shape.points;
    const tris = shape.index.length / 3;
    for (let t = 0; t < tris; t++) {
        if (face !== undefined && shape.triFace[t] !== face && t !== triangle) {
            continue;
        }
        if (face === undefined && t !== triangle) {
            continue;
        }
        const [a, b, c] = [shape.index[3 * t] * 3, shape.index[3 * t + 1] * 3, shape.index[3 * t + 2] * 3];
        const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
        const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
        n[0] += u[1] * v[2] - u[2] * v[1];
        n[1] += u[2] * v[0] - u[0] * v[2];
        n[2] += u[0] * v[1] - u[1] * v[0];
    }
    const length = Math.hypot(n[0], n[1], n[2]);
    return length > 1e-12 ? [n[0] / length, n[1] / length, n[2] / length] : null;
}

/** A copy's placement as a matrix in bed coordinates. */
function copyMatrix(instance: PlateInstance, turned: PlacedCopy['turned']): Matrix4 {
    const { rotation: r, translation: t } = placementOf(turned, instance);
    return new Matrix4().set(r[0][0], r[0][1], r[0][2], t[0], r[1][0], r[1][1], r[1][2], t[1], r[2][0], r[2][1], r[2][2], t[2], 0, 0, 0, 1);
}

// ---- The bed -----------------------------------------------------------------------------------------------------

function Bed({ bed }: { bed: BedVolume }) {
    const [ox, oy] = bed.origin;
    const [w, d, h] = bed.size;
    const lines = useMemo(() => {
        const minor: number[] = [];
        const major: number[] = [];
        // From the bed's origin, so the lines read as printer coordinates.
        const first = (o: number) => Math.ceil(o / 10) * 10;
        for (let x = first(ox); x <= ox + w + 1e-6; x += 10) {
            (Math.abs(x % 50) < 1e-6 ? major : minor).push(x, oy, 0, x, oy + d, 0);
        }
        for (let y = first(oy); y <= oy + d + 1e-6; y += 10) {
            (Math.abs(y % 50) < 1e-6 ? major : minor).push(ox, y, 0, ox + w, y, 0);
        }
        const make = (a: number[]) => {
            const g = new BufferGeometry();
            g.setAttribute('position', new Float32BufferAttribute(a, 3));
            return g;
        };
        const outline = make([ox, oy, 0, ox + w, oy, 0, ox + w, oy, 0, ox + w, oy + d, 0, ox + w, oy + d, 0, ox, oy + d, 0, ox, oy + d, 0, ox, oy, 0]);
        const box: number[] = [];
        for (const [x, y] of [[ox, oy], [ox + w, oy], [ox + w, oy + d], [ox, oy + d]]) {
            box.push(x, y, 0, x, y, h);
        }
        for (const [a, b] of [[[ox, oy], [ox + w, oy]], [[ox + w, oy], [ox + w, oy + d]], [[ox + w, oy + d], [ox, oy + d]], [[ox, oy + d], [ox, oy]]]) {
            box.push(a[0], a[1], h, b[0], b[1], h);
        }
        const axisLength = Math.min(40, Math.min(w, d) / 4);
        return {
            minor: make(minor), major: make(major), outline, volume: make(box), axisLength,
            xAxis: make([ox, oy, 0.05, ox + axisLength, oy, 0.05]), yAxis: make([ox, oy, 0.05, ox, oy + axisLength, 0.05]),
        };
    }, [ox, oy, w, d, h]);
    useEffect(() => () => {
        for (const g of [lines.minor, lines.major, lines.outline, lines.volume, lines.xAxis, lines.yAxis]) {
            g.dispose();
        }
    }, [lines]);
    return (
        <group>
            <mesh position={[ox + w / 2, oy + d / 2, -0.08]} raycast={none} renderOrder={0}>
                <planeGeometry args={[w, d]} />
                <meshBasicMaterial color="#121a28" toneMapped={false} side={DoubleSide} />
            </mesh>
            <lineSegments geometry={lines.minor} raycast={none} renderOrder={1}>
                <lineBasicMaterial color="#2a3850" toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={lines.major} raycast={none} renderOrder={1}>
                <lineBasicMaterial color="#4a5f85" toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={lines.outline} raycast={none} renderOrder={1}>
                <lineBasicMaterial color="#9fb4dc" toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={lines.volume} raycast={none}>
                <lineBasicMaterial color="#7f93ba" transparent opacity={0.28} depthWrite={false} toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={lines.xAxis} raycast={none} renderOrder={2}>
                <lineBasicMaterial color="#ff4d5e" toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={lines.yAxis} raycast={none} renderOrder={2}>
                <lineBasicMaterial color="#3ddc84" toneMapped={false} />
            </lineSegments>
            <Html position={[ox + lines.axisLength + 4, oy, 0]} center pointerEvents="none" zIndexRange={[20, 0]}>
                <span className="plate-label plate-x">X</span>
            </Html>
            <Html position={[ox, oy + lines.axisLength + 4, 0]} center pointerEvents="none" zIndexRange={[20, 0]}>
                <span className="plate-label plate-y">Y</span>
            </Html>
            <Html position={[ox - 3, oy - 3, 0]} center pointerEvents="none" zIndexRange={[20, 0]}>
                <span className="plate-label plate-origin">{`${ox}, ${oy}`}</span>
            </Html>
            <Html position={[ox + w, oy + d, 0]} center pointerEvents="none" zIndexRange={[20, 0]}>
                <span className="plate-label plate-far">{`${ox + w}, ${oy + d}`}</span>
            </Html>
        </group>
    );
}

// ---- The copies --------------------------------------------------------------------------------------------------

function CopyMesh({ copy, colour, state, selected, register }: {
    copy: PlacedCopy;
    colour: string;
    state: 'bad' | 'overlap' | 'ok';
    selected: boolean;
    register: (key: string, mesh: Mesh | null) => void;
}) {
    const geometry = shapeGeometry.get(copy.partId);
    const matrix = useMemo(() => copyMatrix(copy.instance, copy.turned), [copy.instance, copy.turned]);
    const tint = useMemo(() => {
        const c = new Color(colour);
        return state === 'bad' ? c.lerp(RED, 0.88) : state === 'overlap' ? c.lerp(AMBER, 0.75) : c;
    }, [colour, state]);
    if (!geometry) {
        return null;
    }
    return (
        <mesh ref={(m) => register(copy.key, m)} geometry={geometry} matrixAutoUpdate={false} matrix={matrix} userData={{ plateKey: copy.key, partId: copy.partId }}
            castShadow receiveShadow dispose={null}>
            {/* Selected: lit blue, or brighter in its warning colour so red and amber stay readable. */}
            <meshStandardMaterial color={tint} emissive={selected ? (state === 'ok' ? SELECT : tint) : '#000000'} emissiveIntensity={selected ? 0.3 : 0}
                roughness={0.55} metalness={0.1} />
        </mesh>
    );
}

function Ghost({ copy, instance }: { copy: PlacedCopy; instance: PlateInstance }) {
    const geometry = shapeGeometry.get(copy.partId);
    const turned = extentOf(copy.partId, instance.rotation);
    const matrix = useMemo(() => (turned ? copyMatrix(instance, turned) : null), [instance, turned]);
    if (!geometry || !matrix) {
        return null;
    }
    return (
        <mesh geometry={geometry} matrixAutoUpdate={false} matrix={matrix} raycast={none} renderOrder={5} dispose={null}>
            <meshBasicMaterial color="#7dd3fc" transparent opacity={0.35} depthWrite={false} toneMapped={false} />
        </mesh>
    );
}

/** The turning ring on the bed around the selected copy, and the grips: move above it, turn on the ring. */
function Handles({ copy, instance, onGrip }: { copy: PlacedCopy; instance: PlateInstance; onGrip: (kind: 'move' | 'turn', e: React.PointerEvent) => void }) {
    const turned = extentOf(copy.partId, instance.rotation) ?? copy.turned;
    const radius = ringRadius(turned);
    const width = Math.max(1.2, radius * 0.045);
    const top = (instance.lift ?? 0) + turned.max[2] - turned.min[2];
    const knob = [instance.x + radius * Math.cos(-Math.PI / 4), instance.y + radius * Math.sin(-Math.PI / 4), 0.3];
    return (
        <group>
            <mesh position={[instance.x, instance.y, 0.25]} raycast={none} renderOrder={6}>
                <ringGeometry args={[radius - width / 2, radius + width / 2, 128]} />
                <meshBasicMaterial color="#35e0ff" transparent opacity={0.85} depthTest={false} depthWrite={false} side={DoubleSide} toneMapped={false} />
            </mesh>
            <Html position={[instance.x, instance.y, top + 0.5]} center zIndexRange={[25, 0]}>
                <button type="button" className="plate-grip plate-move" title="Drag to move on the bed (Alt: free, Shift: 10 mm steps)" aria-label="Move"
                    onPointerDown={(e) => onGrip('move', e)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l3.5 3.5h-2.5v5h5v-2.5l3.5 3.5-3.5 3.5v-2.5h-5v5h2.5l-3.5 3.5-3.5-3.5h2.5v-5h-5v2.5l-3.5-3.5 3.5-3.5v2.5h5v-5h-2.5z" /></svg>
                </button>
            </Html>
            <Html position={knob as [number, number, number]} center zIndexRange={[25, 0]}>
                <button type="button" className="plate-grip plate-turn" title="Drag round the ring to turn about the vertical (Alt: free, Shift: 90° steps)" aria-label="Turn"
                    onPointerDown={(e) => onGrip('turn', e)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4a8 8 0 1 0 7.75 10h-2.1A6 6 0 1 1 12 6c1.6 0 3.1.65 4.2 1.75L13 11h7V4l-2.35 2.35A8 8 0 0 0 12 4z" /></svg>
                </button>
            </Html>
        </group>
    );
}

// ---- The plate ---------------------------------------------------------------------------------------------------

interface DragNow {
    kind: 'move' | 'turn';
    key: string;
    start: PlateInstance;
    from: [number, number];
    last: [number, number];
    turned: number;
    pointerId: number;
    at: [number, number];
    moved: boolean;
    controlsWere: boolean | null;
}

export function PlateView() {
    const active = usePrint((s) => s.active);
    const layersShown = useLayersShown();
    const shown = useShownPlate();
    const selected = usePlate((s) => s.selected);
    const drag = usePlate((s) => s.drag);
    const layingFace = usePlate((s) => s.layingFace);
    const gl = useThree((s) => s.gl);
    const camera = useThree((s) => s.camera);
    const controls = useThree((s) => s.controls) as CameraControlsImpl | null;
    const invalidate = useThree((s) => s.invalidate);
    const meshes = useRef(new Map<string, Mesh>());
    const centre = bedCentre(shown.bed);
    const matrix = useMemo(() => new Matrix4().fromArray(bedMatrix(centre)), [centre[0], centre[1]]);
    const states = useMemo(() => copyStates(shown.copies, shown.check), [shown.copies, shown.check]);
    const latest = useRef({ shown, camera, controls, centre, layersShown, selected, layingFace });
    latest.current = { shown, camera, controls, centre, layersShown, selected, layingFace };
    const dragging = useRef<DragNow | null>(null);
    plateTop = Math.max(0, ...shown.copies.map((c) => c.box.max[2]));

    // The selection goes when its copy does (Undo, fewer copies).
    useEffect(() => {
        if (selected && !instanceOf(shown.plate, selected) && !drag) {
            selectInstance(null);
        }
    }, [shown.plate, selected, drag]);
    useEffect(() => {
        if (!active) {
            usePlate.setState({ selected: null, layingFace: false, drag: null });
        }
    }, [active]);
    useEffect(() => invalidate(), [shown, selected, drag, layingFace, layersShown, invalidate]);

    useEffect(() => {
        if (!active) {
            return;
        }
        const canvas = gl.domElement;
        const raycaster = new Raycaster();
        let press: { at: [number, number]; key: string | null; pointerId: number; button: number } | null = null;
        let pressedAt = -Infinity;
        const rayOf = (e: { clientX: number; clientY: number }) => {
            const rect = canvas.getBoundingClientRect();
            rayFromCamera(raycaster, new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), latest.current.camera);
            return raycaster.ray;
        };
        const bedPoint = (e: { clientX: number; clientY: number }) => {
            const ray = rayOf(e);
            return rayOnBed(ray.origin.toArray(), ray.direction.toArray(), latest.current.centre);
        };
        const copyAt = (e: PointerEvent) => {
            rayOf(e);
            const hits = raycaster.intersectObjects([...meshes.current.values()], false);
            const hit = hits[0];
            return hit ? { key: hit.object.userData.plateKey as string, partId: hit.object.userData.partId as string, face: hit.faceIndex ?? null } : null;
        };
        const onRing = (e: PointerEvent): boolean => {
            const key = latest.current.selected;
            const copy = latest.current.shown.copies.find((c) => c.key === key);
            const p = bedPoint(e);
            if (!copy || !p) {
                return false;
            }
            const r = ringRadius(copy.turned);
            const band = Math.max(2.5, r * 0.08);
            return Math.abs(Math.hypot(p[0] - copy.instance.x, p[1] - copy.instance.y) - r) < band;
        };
        const begin = (kind: 'move' | 'turn', key: string, e: { clientX: number; clientY: number; pointerId: number }) => {
            const instance = instanceOf(latest.current.shown.plate, key);
            const from = bedPoint(e);
            if (!instance || !from) {
                return false;
            }
            const c = latest.current.controls;
            dragging.current = {
                kind, key, start: instance, from, last: from, turned: 0, pointerId: e.pointerId, at: [e.clientX, e.clientY], moved: false,
                controlsWere: c ? c.enabled : null,
            };
            if (c) {
                c.enabled = false;
            }
            pressedAt = performance.now();
            return true;
        };
        const end = async (commit: boolean) => {
            const now = dragging.current;
            dragging.current = null;
            const c = latest.current.controls;
            if (now && c && now.controlsWere !== null) {
                c.enabled = now.controlsWere;
            }
            canvas.style.cursor = '';
            const ghost = usePlate.getState().drag;
            if (commit && now?.moved && ghost) {
                const { x, y, rotation } = ghost.instance;
                await commitPlate(withInstance(latest.current.shown.plate, ghost.key, { x, y, rotation }));
            }
            usePlate.setState({ drag: null });
        };
        gripStart = (kind, e) => {
            const key = latest.current.selected;
            if (key && begin(kind, key, e.nativeEvent)) {
                e.stopPropagation();
                e.preventDefault();
            }
        };

        const down = (e: PointerEvent) => {
            if (e.button !== 0 || e.target !== canvas || dragging.current || latest.current.layersShown) {
                return;
            }
            const { selected: key, layingFace: laying } = latest.current;
            if (!laying && key && onRing(e)) {
                if (begin('turn', key, e)) {
                    e.stopPropagation();
                    e.preventDefault();
                }
                return;
            }
            const hit = copyAt(e);
            press = { at: [e.clientX, e.clientY], key: hit?.key ?? null, pointerId: e.pointerId, button: e.button };
            if (hit && !laying) {
                // A press on a copy selects it, and a drag from it moves it: the view does not turn.
                e.stopPropagation();
                e.preventDefault();
                if (hit.key !== key) {
                    selectInstance(hit.key);
                }
                begin('move', hit.key, e);
            } else if (hit && laying) {
                e.stopPropagation();
                e.preventDefault();
            }
        };
        const move = (e: PointerEvent) => {
            const now = dragging.current;
            if (now) {
                if (e.pointerId !== now.pointerId) {
                    return;
                }
                e.stopPropagation();
                if (!now.moved && Math.hypot(e.clientX - now.at[0], e.clientY - now.at[1]) < DRAG_SLOP_PX) {
                    return;
                }
                now.moved = true;
                press = null;
                const p = bedPoint(e);
                if (!p) {
                    return;
                }
                const mods = { free: e.altKey || e.ctrlKey, coarse: e.shiftKey };
                if (now.kind === 'move') {
                    const [x, y] = snapMove([now.start.x, now.start.y], [p[0] - now.from[0], p[1] - now.from[1]], mods);
                    usePlate.setState({ drag: { key: now.key, instance: { ...now.start, x, y } } });
                } else {
                    now.turned += angleBetween([now.start.x, now.start.y], now.last, p);
                    now.last = p;
                    const turned = snapTurn(now.turned, mods);
                    usePlate.setState({ drag: { key: now.key, instance: { ...now.start, rotation: turnOnBed(now.start.rotation, 2, turned) }, turned } });
                }
                canvas.style.cursor = 'grabbing';
                return;
            }
            if (e.buttons === 0 && e.target === canvas && !latest.current.layersShown) {
                const laying = latest.current.layingFace;
                const hit = copyAt(e);
                canvas.style.cursor = laying ? (hit && hit.key === latest.current.selected ? 'crosshair' : 'not-allowed')
                    : latest.current.selected && onRing(e) ? 'grab' : hit ? 'pointer' : '';
            }
        };
        const up = (e: PointerEvent) => {
            const now = dragging.current;
            if (now && e.pointerId === now.pointerId) {
                e.stopPropagation();
                void end(true);
                if (now.moved) {
                    press = null;
                    return;
                }
            }
            const pressed = press;
            press = null;
            if (!pressed || pressed.pointerId !== e.pointerId || Math.hypot(e.clientX - pressed.at[0], e.clientY - pressed.at[1]) >= DRAG_SLOP_PX) {
                return;
            }
            const { layingFace: laying, selected: key, shown: plate } = latest.current;
            if (laying) {
                const hit = copyAt(e);
                if (hit && hit.key === key && hit.face !== null) {
                    const normal = faceNormal(hit.partId, hit.face);
                    const instance = instanceOf(plate.plate, key);
                    if (normal && instance) {
                        usePlate.setState({ layingFace: false });
                        void commitPlate(withInstance(plate.plate, key, { rotation: layOnFace(instance.rotation, normal) }));
                    }
                }
                return;
            }
            if (!pressed.key) {
                // A click on empty space (or the bed) lets go of the selection.
                selectInstance(null);
            }
        };
        // The click that ends a press on a copy must not reach the model's picking.
        const click = (e: MouseEvent) => {
            if (performance.now() - pressedAt < 400 && e.target === canvas) {
                e.stopPropagation();
            }
        };
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') {
                return;
            }
            if (dragging.current) {
                e.stopImmediatePropagation();
                e.preventDefault();
                void end(false);
            } else if (usePlate.getState().layingFace) {
                e.stopImmediatePropagation();
                usePlate.setState({ layingFace: false });
            }
        };
        window.addEventListener('pointerdown', down, true);
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        window.addEventListener('click', click, true);
        window.addEventListener('keydown', key, true);
        return () => {
            void end(false);
            gripStart = () => undefined;
            window.removeEventListener('pointerdown', down, true);
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
            window.removeEventListener('click', click, true);
            window.removeEventListener('keydown', key, true);
            canvas.style.cursor = '';
        };
    }, [active, gl]);

    if (!active) {
        return null;
    }
    const register = (key: string, mesh: Mesh | null) => {
        if (mesh) {
            meshes.current.set(key, mesh);
        } else {
            meshes.current.delete(key);
        }
    };
    const partIds = shown.raw.map((p) => p.partId);
    const selectedCopy = shown.copies.find((c) => c.key === selected) ?? null;
    const dragCopy = drag ? shown.copies.find((c) => c.key === drag.key) ?? null : null;
    const colourOf = (partId: string) => shown.parts.find((p) => p.id === partId)?.material.color ?? '#9aa3b2';
    return (
        <>
            {partIds.map((id) => <ShapeLoader key={id} partId={id} />)}
            <group matrixAutoUpdate={false} matrix={matrix}>
                <Bed bed={shown.bed} />
                {!layersShown && shown.copies.map((copy) => (
                    <CopyMesh key={copy.key} copy={copy} colour={colourOf(copy.partId)} state={states[copy.key] ?? 'ok'} selected={copy.key === selected} register={register} />
                ))}
                {!layersShown && dragCopy && drag && <Ghost copy={dragCopy} instance={drag.instance} />}
                {!layersShown && selectedCopy && !layingFace && (
                    <Handles copy={selectedCopy} instance={drag?.key === selectedCopy.key ? drag.instance : selectedCopy.instance} onGrip={(kind, e) => gripStart(kind, e)} />
                )}
                {!layersShown && drag && dragCopy && (
                    <Html position={[drag.instance.x, drag.instance.y, 0]} pointerEvents="none" zIndexRange={[30, 0]}>
                        <div className="mp-label">{drag.turned !== undefined ? `Turned ${fmt(drag.turned)}°` : `X ${fmt(drag.instance.x)}  Y ${fmt(drag.instance.y)} mm`}</div>
                    </Html>
                )}
            </group>
        </>
    );
}

/** Set while the plate is live: starts a drag from a grip (the grips are page elements, not in the canvas). */
let gripStart: (kind: 'move' | 'turn', e: React.PointerEvent) => void = () => undefined;

const fmt = (v: number) => String(Number(v.toFixed(4)));
