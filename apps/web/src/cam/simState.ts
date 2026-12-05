// The machining simulation player: which simulation is open, where it is, how fast it runs and what is shown.

import { create } from 'zustand';
import {
    compare, isTurnOperation, modelHeights, Simulation, type CamJob, type Comparison, type Frame, type MillOperation, type Position,
} from '@jarvis/core/cam';
import type { Preview } from './camJobs';

export type StockColour = 'plain' | 'operation' | 'compare';
export type ToolShown = 'see-through' | 'solid' | 'hidden';
export type ToolpathShown = 'whole' | 'done' | 'none';

export const SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 25, 50, 100] as const;

/** The part's mesh in its own model coordinates: 9 numbers per triangle, or vertices with indices. */
export interface ModelMesh {
    positions: ArrayLike<number>;
    indices?: ArrayLike<number> | null;
}

interface SimState {
    open: boolean;
    sim: Simulation | null;
    /** The part the simulation belongs to, and its job's frame (machining to model coordinates). */
    part: string | null;
    frame: Frame | null;
    jobName: string;
    /** Bumps whenever the stock or the position changed, so views draw again. */
    version: number;
    /** Elapsed machining seconds at the player's position. */
    position: number;
    playing: boolean;
    speed: number;
    colour: StockColour;
    tool: ToolShown;
    toolpath: ToolpathShown;
    /** The part's top surface on the stock grid, or null without a mesh. */
    model: Float32Array | null;
    /** mm: how far the stock may be from the model and still count as to size. */
    tolerance: number;
    error: string | null;
}

export const useSim = create<SimState>(() => ({
    open: false, sim: null, part: null, frame: null, jobName: '', version: 0, position: 0, playing: false, speed: 1,
    colour: 'operation', tool: 'see-through', toolpath: 'done', model: null, tolerance: 0.01, error: null,
}));

/** What the player needs of a simulation; the real one, or a small fake in tests. */
export interface SimLike {
    readonly position: Position;
    readonly moves: ArrayLike<unknown> & { length: number };
    readonly operations: { firstMove: number; endMove: number }[];
    readonly totalTime: number;
    advanceTo(index: number, fraction?: number): void;
    timeAt(index: number, fraction?: number): number;
    positionAt(seconds: number): Position;
}

/** The position one move forward or back: to the end of the move in hand, or to the start of this or the last one. */
export function stepTarget(sim: SimLike, direction: 1 | -1): Position {
    const { index, fraction } = sim.position;
    if (direction > 0) {
        return { index: Math.min(sim.moves.length, index + 1), fraction: 0 };
    }
    return fraction > 0 ? { index, fraction: 0 } : { index: Math.max(0, index - 1), fraction: 0 };
}

/** The start of the next operation, or of this one (the last one when already at its start). */
export function operationTarget(sim: SimLike, direction: 1 | -1): Position {
    const { index, fraction } = sim.position;
    const ops = sim.operations.filter((o) => o.endMove > o.firstMove);
    if (direction > 0) {
        const next = ops.find((o) => o.firstMove > index);
        return { index: next ? next.firstMove : sim.moves.length, fraction: 0 };
    }
    const starts = ops.map((o) => o.firstMove).filter((s) => s < index || (s === index && fraction > 0));
    return { index: starts.length ? starts[starts.length - 1] : 0, fraction: 0 };
}

const bump = (sim: SimLike, extra: Partial<SimState> = {}) => {
    const p = sim.position;
    useSim.setState((s) => ({ version: s.version + 1, position: sim.timeAt(p.index, p.fraction), ...extra }));
};

const current = (): Simulation | null => useSim.getState().sim;

/**
 * Opens the simulation of a job's toolpaths (the preview's, in the job's operation order, suppressed ones left out).
 * `mesh` is the part's mesh in its own model coordinates, for comparing the stock with the model.
 */
export function openSimulation(preview: Preview, job: CamJob, mesh?: ModelMesh | null, resolution?: number): void {
    stopLoop();
    try {
        const paths = new Map(preview.operations.map((o) => [o.id, o]));
        const sim = new Simulation({
            geometry: preview.geometry,
            resolution,
            operations: job.operations.filter((op): op is MillOperation => !op.suppressed && !isTurnOperation(op) && paths.has(op.id)).map((op) => ({
                id: op.id, name: op.name, tool: op.tool, path: paths.get(op.id)!.path, rpm: op.feeds.rpm,
            })),
        });
        useSim.setState((s) => ({
            open: true, sim, part: preview.part, frame: preview.geometry.frame, jobName: job.name, position: 0, playing: false, error: null, version: s.version + 1,
            model: mesh ? modelHeights(mesh.positions, mesh.indices, preview.geometry.frame, sim.grid) : null,
            colour: !mesh && s.colour === 'compare' ? 'operation' : s.colour,
        }));
    } catch (error) {
        useSim.setState({ open: true, sim: null, part: preview.part, frame: preview.geometry.frame, jobName: job.name, error: error instanceof Error ? error.message : String(error) });
    }
}

/** Gives the comparison the part's mesh (in its own model coordinates) once it has loaded, or takes it away. */
export function setSimulationModel(mesh: ModelMesh | null): void {
    const { sim, frame } = useSim.getState();
    const model = sim && frame && mesh ? modelHeights(mesh.positions, mesh.indices, frame, sim.grid) : null;
    useSim.setState((s) => ({ model, colour: !model && s.colour === 'compare' ? 'operation' : s.colour, version: s.version + 1 }));
}

export function closeSimulation(): void {
    stopLoop();
    useSim.setState({ open: false, sim: null, part: null, frame: null, model: null, playing: false, position: 0, error: null });
}

/** Goes to a timeline position (pauses nothing). */
export function goTo(target: Position): void {
    const sim = current();
    if (sim) {
        sim.advanceTo(target.index, target.fraction);
        bump(sim);
    }
}

export function seek(seconds: number): void {
    const sim = current();
    if (sim) {
        sim.seek(Math.min(sim.totalTime, Math.max(0, seconds)));
        bump(sim);
    }
}

export function step(direction: 1 | -1): void {
    const sim = current();
    if (sim) {
        pause();
        goTo(stepTarget(sim, direction));
    }
}

export function stepOperation(direction: 1 | -1): void {
    const sim = current();
    if (sim) {
        pause();
        goTo(operationTarget(sim, direction));
    }
}

export function toStart(): void {
    pause();
    goTo({ index: 0, fraction: 0 });
}

export function toEnd(): void {
    const sim = current();
    if (sim) {
        pause();
        goTo({ index: sim.moves.length, fraction: 0 });
    }
}

/** Jumps to a move and stops there (a collision in the list, an operation's start). */
export function jumpToMove(index: number): void {
    pause();
    goTo({ index, fraction: 0 });
}

let animation: number | null = null;
let last = 0;

function stopLoop(): void {
    if (animation !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(animation);
    }
    animation = null;
}

/** Advances by real elapsed time times the speed; stops at the end. */
export function tick(realSeconds: number): void {
    const s = useSim.getState();
    const sim = s.sim;
    if (!sim || !s.playing) {
        return;
    }
    // A hidden tab can hand over a long gap: never jump more than a quarter second of real time.
    const next = s.position + Math.min(Math.max(realSeconds, 0), 0.25) * s.speed;
    if (next >= sim.totalTime) {
        sim.advanceTo(sim.moves.length);
        bump(sim, { playing: false });
        stopLoop();
        return;
    }
    sim.seek(next);
    const p = sim.position;
    // Zero-length moves take no time: keep the clock exact rather than reading it back from the position.
    useSim.setState((st) => ({ version: st.version + 1, position: Math.max(next, sim.timeAt(p.index, p.fraction)) }));
}

export function play(): void {
    const sim = current();
    if (!sim || !sim.moves.length) {
        return;
    }
    if (useSim.getState().position >= sim.totalTime) {
        goTo({ index: 0, fraction: 0 });
    }
    useSim.setState({ playing: true });
    if (typeof requestAnimationFrame !== 'function' || animation !== null) {
        return;
    }
    last = performance.now();
    const loop = (now: number) => {
        tick((now - last) / 1000);
        last = now;
        animation = useSim.getState().playing ? requestAnimationFrame(loop) : null;
    };
    animation = requestAnimationFrame(loop);
}

export function pause(): void {
    stopLoop();
    if (useSim.getState().playing) {
        useSim.setState({ playing: false });
    }
}

export const setSpeed = (speed: number): void => useSim.setState({ speed });
export const setColour = (colour: StockColour): void => useSim.setState((s) => ({ colour, version: s.version + 1 }));
export const setToolShown = (tool: ToolShown): void => useSim.setState({ tool });
export const setToolpathShown = (toolpath: ToolpathShown): void => useSim.setState({ toolpath });
export const setTolerance = (tolerance: number): void => useSim.setState((s) => ({ tolerance: Math.max(0, tolerance), version: s.version + 1 }));

let cached: { version: number; result: Comparison | null } = { version: -1, result: null };

/** The stock against the model at the current position, or null without a model. Worked out once per version. */
export function comparison(): Comparison | null {
    const { sim, model, tolerance, version } = useSim.getState();
    if (cached.version !== version) {
        cached = { version, result: sim && model ? compare(sim.heights, model, tolerance, sim.grid) : null };
    }
    return cached.result;
}

/** The player's actions under the names the panel and the toolbar use. */
export const simActions = {
    open: openSimulation, close: closeSimulation, play, pause, seek, step, stepOperation, toStart, toEnd, jumpToMove,
    setModel: setSimulationModel,
};
