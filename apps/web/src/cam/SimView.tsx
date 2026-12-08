// What simulation mode draws in the view: the stock as material is taken off, the tool and the toolpath.
// Everything is drawn in machining coordinates inside one group placed through the job's frame and the part's place.

import { useEffect, useMemo, useRef } from 'react';
import {
    BufferAttribute, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, type Group, LatheGeometry, Matrix4, type Mesh,
    Vector2, Vector3,
} from 'three';
import {
    CELL_GOUGE, CELL_REST, CELL_TO_SIZE, toolSolid, turnStockOutlines, TurnSimulation, type MoveKind, type Simulation, type TurnCutter,
} from '@jarvis/core/cam';
import { comparison, useSim, type AnySimulation } from './simState';

// The same colours as CamOverlay's toolpaths (copied: CamOverlay does not export its table).
type Shown = MoveKind | 'ramp';
export const PATH_COLOURS: Record<Shown, string> = { rapid: '#ffc233', plunge: '#ff6b6b', ramp: '#c4b5fd', lead: '#4ade80', cut: '#3ea6ff', dwell: '#ffffff' };

const STOCK = '#a8b3c4';
/** Stock coloured by operation: the first operation's cut takes the first colour, and so on. */
export const OPERATION_COLOURS = ['#60a5fa', '#f59e0b', '#a78bfa', '#34d399', '#f472b6', '#facc15', '#22d3ee', '#fb7185'];
export const COMPARE_COLOURS = { toSize: '#4ade80', rest: '#3b82f6', gouge: '#ef4444' };
const CUTTER = '#f59e0b';
const SHAFT = '#94a3b8';

const none = () => { };
const rgb = (hex: string): [number, number, number] => {
    const c = new Color(hex);
    return [c.r, c.g, c.b];
};

export function SimView({ placed }: { placed: Matrix4 }) {
    const open = useSim((s) => s.open);
    const sim = useSim((s) => s.sim);
    const frame = useSim((s) => s.frame);
    if (!open || !sim || !frame) {
        return null;
    }
    const matrix = placed.clone().multiply(new Matrix4()
        .makeBasis(new Vector3(...frame.x), new Vector3(...frame.y), new Vector3(...frame.z))
        .setPosition(...frame.origin));
    return (
        <group matrixAutoUpdate={false} matrix={matrix}>
            {sim instanceof TurnSimulation ? <TurnStock sim={sim} /> : <Stock sim={sim} />}
            {sim instanceof TurnSimulation ? <TurnTool sim={sim} /> : <Tool sim={sim} />}
            <Path sim={sim} />
        </group>
    );
}

const STATES = () => ({ [CELL_TO_SIZE]: rgb(COMPARE_COLOURS.toSize), [CELL_REST]: rgb(COMPARE_COLOURS.rest), [CELL_GOUGE]: rgb(COMPARE_COLOURS.gouge) } as Record<number, [number, number, number]>);

/**
 * The turned bar: its half section now, revolved about the spindle line (machining Z), coloured per slice. Built
 * again whenever material goes; the section leaves out points along straight runs, so a turned bar stays light.
 */
function TurnStock({ sim }: { sim: TurnSimulation }) {
    const segments = 72;
    const mesh = useRef<Mesh>(null);
    useEffect(() => {
        const stock = rgb(STOCK);
        const ops = OPERATION_COLOURS.map(rgb);
        const states = STATES();
        let geometry: BufferGeometry | null = null;
        const build = () => {
            const { colour: mode } = useSim.getState();
            const state = mode === 'compare' ? comparison()?.state ?? null : null;
            const key = (k: number) => mode === 'operation' ? sim.owner[k] : mode === 'compare' && state ? state[k] : 0;
            const colourOf = (k: number): [number, number, number] => {
                if (mode === 'operation') {
                    const o = sim.owner[k];
                    return o ? ops[(o - 1) % ops.length] : stock;
                }
                return mode === 'compare' && state ? states[state[k]] ?? stock : stock;
            };
            const parts: BufferGeometry[] = [];
            for (const outline of turnStockOutlines(sim, key)) {
                const closed = [...outline, outline[0]];
                const g = new LatheGeometry(closed.map((p) => new Vector2(Math.max(p.r, 1e-6), p.z)), segments);
                // Lathe shapes turn about Y; the bar's axis is the machining Z.
                g.rotateX(Math.PI / 2);
                const count = g.getAttribute('position').count;
                const colours = new Float32Array(count * 3);
                // LatheGeometry lays its vertices out round by round, each round the outline's points in order.
                for (let v = 0; v < count; v++) {
                    colours.set(colourOf(closed[v % closed.length].column), v * 3);
                }
                g.setAttribute('color', new BufferAttribute(colours, 3));
                parts.push(g);
            }
            const next = merge(parts);
            parts.forEach((g) => g.dispose());
            geometry?.dispose();
            geometry = next;
            if (mesh.current) {
                mesh.current.geometry = next;
            }
        };
        build();
        sim.takeDirty();
        const unsubscribe = useSim.subscribe((s, prev) => {
            if (s.colour !== prev.colour || (s.version !== prev.version && (sim.takeDirty() || s.colour === 'compare'))) {
                build();
            }
        });
        return () => {
            unsubscribe();
            geometry?.dispose();
        };
    }, [sim]);
    return (
        <mesh ref={mesh} raycast={none} renderOrder={1}>
            <meshStandardMaterial vertexColors flatShading side={DoubleSide} metalness={0.15} roughness={0.6} />
        </mesh>
    );
}

/** Joins non-indexed or indexed geometries with position and colour into one indexed geometry. */
function merge(parts: BufferGeometry[]): BufferGeometry {
    let vertices = 0;
    let indices = 0;
    for (const g of parts) {
        vertices += g.getAttribute('position').count;
        indices += g.index ? g.index.count : g.getAttribute('position').count;
    }
    const positions = new Float32Array(vertices * 3);
    const colours = new Float32Array(vertices * 3);
    const index = new Uint32Array(indices);
    let v = 0;
    let i = 0;
    for (const g of parts) {
        const p = g.getAttribute('position');
        positions.set(p.array as Float32Array, v * 3);
        colours.set(g.getAttribute('color').array as Float32Array, v * 3);
        if (g.index) {
            for (let k = 0; k < g.index.count; k++) {
                index[i++] = g.index.getX(k) + v;
            }
        } else {
            for (let k = 0; k < p.count; k++) {
                index[i++] = k + v;
            }
        }
        v += p.count;
    }
    const out = new BufferGeometry();
    out.setAttribute('position', new BufferAttribute(positions, 3));
    out.setAttribute('color', new BufferAttribute(colours, 3));
    out.setIndex(new BufferAttribute(index, 1));
    out.computeVertexNormals();
    return out;
}

/** A convex outline in the lathe plane (z, x) as a flat fan of triangles at Y = 0, in machining coordinates [x, 0, z]. */
function flat(points: { z: number; x: number }[]): BufferGeometry {
    const positions: number[] = [];
    for (let k = 1; k + 1 < points.length; k++) {
        for (const p of [points[0], points[k], points[k + 1]]) {
            positions.push(p.x, 0, p.z);
        }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    return g;
}

/** The insert's outline: its flat body and nose circles together, as one convex outline. */
function insertOutline(c: TurnCutter): { z: number; x: number }[] {
    const pts = [...c.body];
    for (const circle of c.circles) {
        for (let k = 0; k < 24; k++) {
            const a = 2 * Math.PI * k / 24;
            pts.push({ z: circle.z + circle.r * Math.cos(a), x: circle.x + circle.r * Math.sin(a) });
        }
    }
    // Convex hull (the insert and its nose are convex together).
    const sorted = pts.sort((a, b) => a.z - b.z || a.x - b.x);
    const cross = (o: { z: number; x: number }, a: { z: number; x: number }, b: { z: number; x: number }) => (a.z - o.z) * (b.x - o.x) - (a.x - o.x) * (b.z - o.z);
    const half = (list: { z: number; x: number }[]) => {
        const out: { z: number; x: number }[] = [];
        for (const p of list) {
            while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) {
                out.pop();
            }
            out.push(p);
        }
        return out.slice(0, -1);
    };
    return [...half(sorted), ...half([...sorted].reverse())];
}

/** The turning tool as flat shapes in the lathe plane: the insert and its holder, at the programmed point. */
function TurnTool({ sim }: { sim: TurnSimulation }) {
    const shown = useSim((s) => s.tool);
    const group = useRef<Group>(null);
    const operation = useSim(() => sim.operationAt(sim.position.index));
    const shapes = useMemo(() => {
        const cutter = operation >= 0 ? sim.cutters[operation] : null;
        if (!cutter) {
            return null;
        }
        return { insert: flat(insertOutline(cutter)), holder: cutter.holder ? flat(cutter.holder) : null };
    }, [sim, operation]);
    useEffect(() => () => {
        shapes?.insert.dispose();
        shapes?.holder?.dispose();
    }, [shapes]);
    useEffect(() => {
        const place = () => {
            const at = sim.toolPosition();
            if (group.current && at) {
                group.current.position.set(at[0], at[1], at[2]);
            }
        };
        place();
        return useSim.subscribe((s, prev) => {
            if (s.version !== prev.version) {
                place();
            }
        });
    }, [sim, shapes, shown]);
    if (!shapes || shown === 'hidden') {
        return null;
    }
    const see = shown === 'see-through';
    return (
        <group ref={group}>
            <mesh geometry={shapes.insert} raycast={none} renderOrder={3}>
                <meshStandardMaterial color={CUTTER} side={DoubleSide} transparent={see} opacity={see ? 0.6 : 1} depthWrite={!see} metalness={0.4} roughness={0.4} />
            </mesh>
            {shapes.holder && (
                <mesh geometry={shapes.holder} raycast={none} renderOrder={3}>
                    <meshStandardMaterial color={SHAFT} side={DoubleSide} transparent={see} opacity={see ? 0.45 : 1} depthWrite={!see} metalness={0.5} roughness={0.35} />
                </mesh>
            )}
        </group>
    );
}

/** Vertex layout: the top (one vertex per cell, at the cell's centre; the outer ring on the stock's edge), four walls, the bottom. */
function stockLayout(sim: Simulation) {
    const { nx, ny, x0, y0, cellX, cellY } = sim.grid;
    const X = (i: number) => i === 0 ? x0 : i === nx - 1 ? x0 + nx * cellX : x0 + (i + 0.5) * cellX;
    const Y = (j: number) => j === 0 ? y0 : j === ny - 1 ? y0 + ny * cellY : y0 + (j + 0.5) * cellY;
    // Each wall: the border cells in order, a top and a bottom vertex for each.
    const walls: number[][] = [
        Array.from({ length: nx }, (_, i) => i),
        Array.from({ length: nx }, (_, i) => (ny - 1) * nx + i),
        Array.from({ length: ny }, (_, j) => j * nx),
        Array.from({ length: ny }, (_, j) => j * nx + nx - 1),
    ];
    const top = nx * ny;
    const wallStart: number[] = [];
    let count = top;
    for (const w of walls) {
        wallStart.push(count);
        count += w.length * 2;
    }
    const bottomStart = count;
    count += 4;
    return { X, Y, walls, wallStart, bottomStart, count };
}

function Stock({ sim }: { sim: Simulation }) {
    const built = useMemo(() => {
        const L = stockLayout(sim);
        const { nx, ny } = sim.grid;
        const positions = new Float32Array(L.count * 3);
        const colours = new Float32Array(L.count * 3);
        const index: number[] = [];
        for (let j = 0; j < ny; j++) {
            for (let i = 0; i < nx; i++) {
                const k = j * nx + i;
                positions[k * 3] = L.X(i);
                positions[k * 3 + 1] = L.Y(j);
                if (i < nx - 1 && j < ny - 1) {
                    index.push(k, k + 1, k + nx + 1, k, k + nx + 1, k + nx);
                }
            }
        }
        L.walls.forEach((cells, w) => {
            const s = L.wallStart[w];
            cells.forEach((cell, n) => {
                const i = cell % nx;
                const j = (cell - i) / nx;
                for (const v of [s + n * 2, s + n * 2 + 1]) {
                    positions[v * 3] = L.X(i);
                    positions[v * 3 + 1] = L.Y(j);
                }
                positions[(s + n * 2 + 1) * 3 + 2] = sim.bottom;
                if (n > 0) {
                    const a = s + (n - 1) * 2;
                    const b = s + n * 2;
                    index.push(a, b, b + 1, a, b + 1, a + 1);
                }
            });
        });
        const b = L.bottomStart;
        const corners = [[0, 0], [nx - 1, 0], [nx - 1, ny - 1], [0, ny - 1]];
        corners.forEach(([i, j], n) => {
            positions.set([L.X(i), L.Y(j), sim.bottom], (b + n) * 3);
        });
        index.push(b, b + 2, b + 1, b, b + 3, b + 2);
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(positions, 3));
        geometry.setAttribute('color', new BufferAttribute(colours, 3));
        geometry.setIndex(index);
        return { geometry, layout: L };
    }, [sim]);
    useEffect(() => () => built.geometry.dispose(), [built]);

    useEffect(() => {
        const { geometry, layout } = built;
        const { nx, ny } = sim.grid;
        const position = geometry.getAttribute('position') as BufferAttribute;
        const colour = geometry.getAttribute('color') as BufferAttribute;
        const P = position.array as Float32Array;
        const C = colour.array as Float32Array;
        const stock = rgb(STOCK);
        const ops = OPERATION_COLOURS.map(rgb);
        const states = STATES();
        let shownColour = '';

        const cellColour = (k: number, mode: string, state: Uint8Array | null): [number, number, number] => {
            if (mode === 'operation') {
                const o = sim.owner[k];
                return o ? ops[(o - 1) % ops.length] : stock;
            }
            if (mode === 'compare' && state) {
                return states[state[k]] ?? stock;
            }
            return stock;
        };

        const update = (full: boolean) => {
            const { colour: mode } = useSim.getState();
            const state = mode === 'compare' ? comparison()?.state ?? null : null;
            const all = full || mode !== shownColour || mode === 'compare';
            const dirty = sim.takeDirty();
            const box = all ? [0, 0, nx - 1, ny - 1] : dirty;
            if (!box && !all) {
                return;
            }
            const [, j0, , j1] = box ?? [0, 0, nx - 1, ny - 1];
            const H = sim.heights;
            // Whole rows: one contiguous range to upload.
            for (let k = j0 * nx; k < (j1 + 1) * nx; k++) {
                P[k * 3 + 2] = H[k];
                C.set(cellColour(k, mode, state), k * 3);
            }
            layout.walls.forEach((cells, w) => {
                const s = layout.wallStart[w];
                cells.forEach((cell, n) => {
                    const v = s + n * 2;
                    P[v * 3 + 2] = H[cell];
                    const c = cellColour(cell, mode, state);
                    C.set(c, v * 3);
                    C.set(c, (v + 1) * 3);
                });
            });
            const b = layout.bottomStart;
            for (let n = 0; n < 4; n++) {
                C.set(stock, (b + n) * 3);
            }
            shownColour = mode;
            position.clearUpdateRanges();
            colour.clearUpdateRanges();
            if (!all) {
                position.addUpdateRange(j0 * nx * 3, (j1 - j0 + 1) * nx * 3);
                colour.addUpdateRange(j0 * nx * 3, (j1 - j0 + 1) * nx * 3);
                position.addUpdateRange(nx * ny * 3, (layout.count - nx * ny) * 3);
                colour.addUpdateRange(nx * ny * 3, (layout.count - nx * ny) * 3);
            }
            position.needsUpdate = true;
            colour.needsUpdate = true;
            geometry.computeBoundingSphere();
        };
        update(true);
        return useSim.subscribe((s, prev) => {
            if (s.version !== prev.version || s.colour !== prev.colour) {
                update(false);
            }
        });
    }, [built, sim]);

    return (
        <mesh geometry={built.geometry} raycast={none} renderOrder={1}>
            <meshStandardMaterial vertexColors flatShading side={DoubleSide} metalness={0.15} roughness={0.6} />
        </mesh>
    );
}

function Tool({ sim }: { sim: Simulation }) {
    const shown = useSim((s) => s.tool);
    const group = useRef<Group>(null);
    // The operation in hand picks the tool.
    const operation = useSim(() => sim.operationAt(sim.position.index));
    const shapes = useMemo(() => {
        const tool = operation >= 0 ? sim.operations[operation]?.tool : null;
        if (!tool) {
            return null;
        }
        try {
            const solid = toolSolid(tool);
            const lathe = (points: [number, number][]) => {
                const g = new LatheGeometry(points.map(([r, h]) => new Vector2(Math.max(r, 1e-6), h)), 48);
                // Lathe shapes turn about Y; the tool's axis is the machining Z.
                g.rotateX(Math.PI / 2);
                return g;
            };
            return { cutter: lathe(solid.cutter), shaft: lathe(solid.shaft) };
        } catch {
            return null;
        }
    }, [sim, operation]);
    useEffect(() => () => {
        shapes?.cutter.dispose();
        shapes?.shaft.dispose();
    }, [shapes]);
    useEffect(() => {
        const place = () => {
            const at = sim.toolPosition();
            if (group.current && at) {
                group.current.position.set(at[0], at[1], at[2]);
            }
        };
        place();
        return useSim.subscribe((s, prev) => {
            if (s.version !== prev.version) {
                place();
            }
        });
    }, [sim, shapes, shown]);
    if (!shapes || shown === 'hidden') {
        return null;
    }
    const see = shown === 'see-through';
    return (
        <group ref={group}>
            <mesh geometry={shapes.cutter} raycast={none} renderOrder={3}>
                <meshStandardMaterial color={CUTTER} transparent={see} opacity={see ? 0.45 : 1} depthWrite={!see} metalness={0.4} roughness={0.4} />
            </mesh>
            <mesh geometry={shapes.shaft} raycast={none} renderOrder={3}>
                <meshStandardMaterial color={SHAFT} transparent={see} opacity={see ? 0.35 : 1} depthWrite={!see} metalness={0.5} roughness={0.35} />
            </mesh>
        </group>
    );
}

/** The toolpath as two line sets in timeline order (rapids dashed), drawn whole or up to the tool. */
function Path({ sim }: { sim: AnySimulation }) {
    const shown = useSim((s) => s.toolpath);
    const built = useMemo(() => {
        const lines: number[] = [];
        const colours: number[] = [];
        const rapids: number[] = [];
        // Per timeline move: how many segments of each set come before it.
        const solidBefore = new Uint32Array(sim.moves.length + 1);
        const rapidBefore = new Uint32Array(sim.moves.length + 1);
        const palette = Object.fromEntries(Object.entries(PATH_COLOURS).map(([k, v]) => [k, rgb(v)])) as Record<Shown, [number, number, number]>;
        sim.moves.forEach((m, i) => {
            solidBefore[i] = lines.length / 6;
            rapidBefore[i] = rapids.length / 6;
            if (m.entry || m.length <= 0) {
                return;
            }
            if (m.kind === 'rapid') {
                rapids.push(...m.from, ...m.to);
                return;
            }
            const sideways = m.kind === 'plunge' && (Math.abs(m.to[0] - m.from[0]) > 1e-9 || Math.abs(m.to[1] - m.from[1]) > 1e-9);
            const c = palette[sideways ? 'ramp' : m.kind];
            lines.push(...m.from, ...m.to);
            colours.push(...c, ...c);
        });
        solidBefore[sim.moves.length] = lines.length / 6;
        rapidBefore[sim.moves.length] = rapids.length / 6;
        const a = new BufferGeometry();
        a.setAttribute('position', new Float32BufferAttribute(lines, 3));
        a.setAttribute('color', new Float32BufferAttribute(colours, 3));
        const b = new BufferGeometry();
        b.setAttribute('position', new Float32BufferAttribute(rapids, 3));
        // Dash distances along each rapid on its own.
        const distance = new Float32Array(rapids.length / 3);
        for (let v = 0; v < distance.length; v += 2) {
            distance[v + 1] = Math.hypot(rapids[v * 3 + 3] - rapids[v * 3], rapids[v * 3 + 4] - rapids[v * 3 + 1], rapids[v * 3 + 5] - rapids[v * 3 + 2]);
        }
        b.setAttribute('lineDistance', new BufferAttribute(distance, 1));
        const c = new BufferGeometry();
        c.setAttribute('position', new Float32BufferAttribute(new Float32Array(6), 3));
        return { a, b, c, solidBefore, rapidBefore };
    }, [sim]);
    useEffect(() => () => {
        built.a.dispose();
        built.b.dispose();
        built.c.dispose();
    }, [built]);
    useEffect(() => {
        const update = () => {
            const mode = useSim.getState().toolpath;
            const { index } = sim.position;
            const n = sim.moves.length;
            const upTo = mode === 'done' ? Math.min(index, n) : n;
            built.a.setDrawRange(0, built.solidBefore[upTo] * 2);
            built.b.setDrawRange(0, built.rapidBefore[upTo] * 2);
            // The move in hand, from its start to the tool.
            const m = index < n ? sim.moves[index] : null;
            const at = sim.toolPosition();
            const p = built.c.getAttribute('position') as BufferAttribute;
            if (m && at && !m.entry) {
                p.setXYZ(0, ...m.from);
                p.setXYZ(1, ...at);
            } else {
                p.setXYZ(0, 0, 0, 0);
                p.setXYZ(1, 0, 0, 0);
            }
            p.needsUpdate = true;
            built.c.computeBoundingSphere();
        };
        update();
        return useSim.subscribe((s, prev) => {
            if (s.version !== prev.version || s.toolpath !== prev.toolpath) {
                update();
            }
        });
    }, [built, sim]);
    if (shown === 'none') {
        return null;
    }
    return (
        <group>
            <lineSegments geometry={built.a} raycast={none} renderOrder={5}>
                <lineBasicMaterial vertexColors toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={built.b} raycast={none} renderOrder={5}>
                <lineDashedMaterial color={PATH_COLOURS.rapid} dashSize={1.5} gapSize={1} toneMapped={false} />
            </lineSegments>
            <lineSegments geometry={built.c} raycast={none} renderOrder={6}>
                <lineBasicMaterial color="#ffffff" depthTest={false} toneMapped={false} />
            </lineSegments>
        </group>
    );
}
