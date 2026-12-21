// The open sketch: its state, solving each change (a conflict is not applied), status messages, undo and redo, and
// switching tools.

import { keepOnEdge } from '../sketchOnEdge';
import { create } from 'zustand';
import type {
    ExtrudeDirection, ExtrudeEnd, ExtrudeSide, ExtrudeStop, Feature, RevolveAxis, RevolveType, SketchGeometry, SketchPlane,
} from '@jarvis/core';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { curveOf, isDimension, loadSolver, solveGeometry, solverReady } from '../solver';
import { EMPTY_GEOMETRY, type ConstraintTool, type NewConstraint, type Pick, type PointRef } from '../sketchGeometry';
import { curvePoints, type OffsetCap } from '../sketchEdit';
import type { TrimMode } from '../sketchTrim';
import { collapsedCurves, unmetConstraints } from '../sketchCheck';
import { round, type NewEntity, type Pt } from '../sketchMath';
import type { QuickSnap, SnapKind } from '../snapping';
import { DEFAULT_DRAW_OPTIONS, LINE_ARC_IDLE, type DrawOptions, type LineArc } from '../sketchDrawVariants';
import { constraintRefs } from '../sketchGeometry';
import { loadSketchSettings, type SketchSettings } from '../sketchSettings';
import type { ConicTool } from '../sketchConics';
import type { MoreTool } from '../sketchMoreTools';
import { carryItems, syncItems } from '../sketchItems';
import { gridSnapStep, overEntityLimit } from '../sketchSettings';
import { refreshOffsets } from '../sketchCurveOffset';

void loadSolver(wasmUrl);

/** What the finish popup offers first: the operation the sketch was started for. */
export type SketchIntent = 'extrude' | 'cut' | 'revolve' | 'sketch';

export type DrawTool = 'line' | 'centerline' | 'point' | 'rect' | 'centerRect' | 'circle' | 'arc' | 'centerArc' | 'slot' | 'polygon'
    | 'tangentArc' | 'perimeterCircle' | 'rect3'
    | 'midpointLine' | 'centerRect3' | 'parallelogram' | 'centerSlot' | 'arcSlot3' | 'centerArcSlot'
    | ConicTool;
/** Tools that change existing geometry. */
export type EditTool = 'trim' | 'extend' | 'fillet' | 'chamfer' | 'offset' | 'mirror' | 'split';
/** xform: picking points for Move, Copy, Rotate or Scale while their form is open. */
export type SketchTool = 'select' | DrawTool | EditTool | 'dimension' | 'xform' | `c:${ConstraintTool}` | `m:${MoreTool}`;

export type TransformKind = 'move' | 'copy' | 'rotate' | 'scale' | 'stretch';

const EDIT_TOOLS: readonly string[] = ['trim', 'extend', 'fillet', 'chamfer', 'offset', 'mirror', 'split'];
export const isEditTool = (tool: SketchTool): tool is EditTool => EDIT_TOOLS.includes(tool);

/** The operation chosen in the finish popup; drives the live preview. */
export interface FinishOp extends ExtrudeStop {
    op: 'extrude' | 'revolve';
    /** sketch: keep it as a sketch step of the part, for later features to use. */
    mode: 'new' | 'add' | 'cut' | 'sketch';
    distance: number;
    direction: ExtrudeDirection;
    through: boolean;
    axis: RevolveAxis;
    angle: number;
    /** Revolve options beyond axis and angle (see the revolve feature); absent: the defaults. */
    type?: RevolveType;
    reverse?: boolean;
    angle2?: number | null;
    /** Extrude options beyond distance and direction (see the extrude feature); absent: the defaults. */
    end?: ExtrudeEnd;
    from?: number;
    draft?: number;
    draftOutward?: boolean;
    flipSide?: boolean;
    second?: ExtrudeSide | null;
}

export type Selected = { type: 'point' | 'curve' | 'constraint'; id: string };

/** Options of the edit tools (the SolidWorks PropertyManager options of each). */
export interface EditOptions {
    trimMode: TrimMode;
    /** Keep trimmed entities as construction geometry. */
    trimConstruction: boolean;
    /** Ignore trimming of construction geometry. */
    trimIgnoreConstruction: boolean;
    offsetDistance: number;
    /** Add dimensions: one offset dimension. */
    offsetDimension: boolean;
    offsetReverse: boolean;
    /** Select chain: all contiguous entities, else only the picked ones. */
    offsetChain: boolean;
    offsetBoth: boolean;
    /** Cap ends of a bi-directional open offset. */
    offsetCap: OffsetCap;
    /** Construction geometry: turn the original (base) and / or the offset into construction. */
    offsetBaseConstruction: boolean;
    offsetConstruction: boolean;
    /** Keep constrained corners: the sharp corner stays as a point with its relations and dimensions. */
    filletKeepCorners: boolean;
    /** Dimension each fillet; off: an equal relation to the first one. */
    filletDimensionEach: boolean;
    chamferType: 'distance' | 'angle';
    chamferEqual: boolean;
    chamferDistance2: number;
    chamferAngle: number;
    /** Copy: keep the originals. */
    mirrorCopy: boolean;
}

export const DEFAULT_EDIT_OPTIONS: EditOptions = {
    trimMode: 'power', trimConstruction: false, trimIgnoreConstruction: false,
    offsetDistance: 5, offsetDimension: true, offsetReverse: false, offsetChain: true, offsetBoth: false, offsetCap: 'none',
    offsetBaseConstruction: false, offsetConstruction: false,
    filletKeepCorners: true, filletDimensionEach: false,
    chamferType: 'distance', chamferEqual: true, chamferDistance2: 2, chamferAngle: 45,
    mirrorCopy: true,
};

/** A dimension being placed or edited: its value input sits at `at`. */
export interface DimDraft {
    constraint: NewConstraint;
    at: Pt;
    text: string;
    /** The id of the dimension being edited, or null for a new one. */
    editing: string | null;
    error: string | null;
    /** A new dimension that would over define the sketch: the choice to make it driven or leave it driving comes first. */
    overDefining?: boolean;
}

export interface SketcherState {
    active: boolean;
    /** plane: choosing where to sketch; draw: drawing on it. */
    stage: 'plane' | 'draw';
    /** Part the sketch belongs to; null makes a new part on finish. */
    partId: string | null;
    plane: SketchPlane;
    offset: number;
    tool: SketchTool;
    geometry: SketchGeometry;
    /** Solver state of `geometry`: degrees of freedom (-1 unknown) and the last problem, if any. */
    dof: number;
    message: string | null;
    conflicting: string[];
    /** Relations and dimensions that repeat what others already hold: the sketch is over defined. */
    redundant: string[];
    /** Points placed so far for the entity in progress. */
    draft: PointRef[];
    /** Centre-point arc: the angle swept from the start toward the cursor so far (radians, + counter-clockwise). */
    arcSweep: number;
    /** Edit tools: what a click would change (trim: the piece that goes; extend and offset: what is added). */
    editPreview: NewEntity[];
    /** Edit tools: a short note at the cursor (the fillet radius, the offset distance). */
    editText: string | null;
    /** Offset: the curve whose chain is being offset, waiting for the distance. */
    offsetCurve: string | null;
    /** Mirror: the curves are picked and the next click picks the line to mirror about. */
    mirrorAbout: boolean;
    /** The last fillet radius and chamfer distance, used until another is typed. */
    filletRadius: number;
    chamferDistance: number;
    /** The options of the edit tools, set in their forms. */
    editOptions: EditOptions;
    /** The options of the draw tools, set in their forms. */
    drawOptions: DrawOptions;
    /** Line tool: whether moving back over the chain's end switched it to a tangent arc. */
    lineArc: LineArc;
    /** Power trim: the sketch before the stroke (for undo), where the pointer was, and the path so far. */
    trimStroke: { from: SketchGeometry; path: Pt[]; trimmed: number; slop: number } | null;
    /** Trim corner: the first line and where it was clicked; trim away inside / outside: the two boundaries. */
    trimPicks: { id: string; at: Pt }[];
    /** Fillet: the first fillet made since the tool started (later ones of the same radius are equal to it). */
    filletFirst: string | null;
    /** First point of the current line chain, to close it on. */
    chainStart: string | null;
    cursor: Pt | null;
    snapKind: SnapKind;
    snapRef: PointRef | null;
    /** Points the cursor is aligned with, drawn as guides. */
    snapGuides: Pt[];
    /** Midpoints of the lines under the cursor, drawn as targets. */
    snapHints: Pt[];
    selection: Selected[];
    /** Geometry picked for the dimension or constraint tool. */
    picks: Pick[];
    /** What a click would pick, for the dimension and constraint tools. */
    hover: Pick | null;
    /** Dimension tool: pressed on geometry and dragging the new dimension out to where it goes. */
    dimDrag: { picks: Pick[]; from: Pt; slop: number } | null;
    dimDraft: DimDraft | null;
    /** Horizontal ('u') or Vertical ('v') Dimension tool; null: Smart Dimension. */
    dimLock: 'u' | 'v' | null;
    /**
     * Horizontal or Vertical Ordinate (the zero picked, and the row the dimensions line up in) or Path Length, when
     * the dimension tool is one of those.
     */
    dimSpecial: { kind: 'ordinate'; axis: 'u' | 'v'; zero?: string; row?: number; auto?: boolean } | { kind: 'path' }
        | { kind: 'running'; centre?: string; zero?: string; radius?: number } | null;
    /** Where each dimension's label sits (sketch coordinates), when the user placed it. */
    labels: Record<string, Pt>;
    /** The sketch as it was when the drag started, for undo. */
    dragFrom: SketchGeometry | null;
    /**
     * The points being dragged, where each started, and where the pointer grabbed them; detached: the end was split
     * off what it joined for this drag (Detach segment on drag); slop: how far the pointer must go before anything
     * moves (a draw tool, where a press without a drag is the tool's click); resize: the circle taken by its edge,
     * whose radius follows the pointer (no points are dragged then).
     */
    drag: { points: { id: string; from: Pt }[]; grab: Pt; detached?: boolean; moved?: boolean; slop?: number; rigid?: string; resize?: string } | null;
    grid: number;
    snap: boolean;
    sides: number;
    /** Dimension typed while drawing, applied with Enter. */
    typed: string;
    intent: SketchIntent;
    /** The history item being edited, when the sketch came from one. */
    edit: { partId: string; featureId: string | null } | null;
    /** Operation popup open, with its current values for the preview. */
    finishing: FinishOp | null;
    /** Bumped to turn the camera to face the plane. */
    look: number;
    /** The part's steps before this sketch, which construction-plane references resolve against. */
    context: Feature[];
    /** A standing note about the plane, e.g. that it is the tangent plane of a curved face. */
    notice: string | null;
    /** Where on the plane the user clicked to pick it (sketch coordinates); the camera centres there. */
    anchor: Pt;
    /** The last look request frames the sketch's geometry rather than the part. */
    fitToSketch: boolean;
    /** The last look request only turns the view to face the sketch plane: the zoom and the place looked at stay. */
    lookKeep: boolean;
    undo: SketchGeometry[];
    redo: SketchGeometry[];
    /** Geometry to light up from outside the view (the relations and repair lists, on hover). */
    highlight: string[];
    /** Sketch settings: automatic relations and solve, drag behaviour, relation markers, snap angle. Kept in localStorage. */
    settings: SketchSettings;
    /** Quick snaps: the kinds switched off are false. Kept in localStorage. */
    snapKinds: Partial<Record<QuickSnap, boolean>>;
    /** Move, copy, rotate, scale: which form is open and the points picked in the view for it so far. */
    xform: { kind: TransformKind; picks: Pt[] } | null;
    /** Part workspace: draw the other parts as faint ghosts (else hide them). */
    showOthers: boolean;
    /** Draw the active part's sketch steps as thin curves (an override over the per-sketch eye). */
    showSketches: boolean;
    /** A sketch step clicked in the viewport, for the tools that use one (n makes repeats distinct). */
    picked: { id: string; n: number } | null;
}

export const IDLE = {
    active: false,
    stage: 'plane' as const,
    partId: null,
    plane: 'top' as SketchPlane,
    offset: 0,
    tool: 'line' as SketchTool,
    geometry: EMPTY_GEOMETRY,
    dof: -1,
    message: null,
    notice: null,
    context: [],
    conflicting: [],
    redundant: [],
    draft: [],
    arcSweep: 0,
    editPreview: [],
    editText: null,
    offsetCurve: null,
    mirrorAbout: false,
    trimStroke: null,
    trimPicks: [],
    filletFirst: null,
    chainStart: null,
    cursor: null,
    snapKind: null,
    snapRef: null,
    snapGuides: [],
    snapHints: [],
    selection: [],
    picks: [],
    hover: null,
    dimDrag: null,
    dimDraft: null,
    dimLock: null,
    dimSpecial: null,
    labels: {},
    drag: null,
    dragFrom: null,
    typed: '',
    intent: 'extrude' as const,
    edit: null,
    finishing: null,
    undo: [],
    redo: [],
    highlight: [],
    xform: null,
    lineArc: LINE_ARC_IDLE,
};

export const SNAPS_KEY = 'jarvis.sketch.snaps';

function loadSnapKinds(): Partial<Record<QuickSnap, boolean>> {
    try {
        const raw = globalThis.localStorage?.getItem(SNAPS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export const useSketcher = create<SketcherState>(() => ({
    ...IDLE,
    grid: gridSnapStep(loadSketchSettings()),
    snap: true,
    sides: 6,
    filletRadius: 5,
    chamferDistance: 2,
    editOptions: DEFAULT_EDIT_OPTIONS,
    drawOptions: DEFAULT_DRAW_OPTIONS,
    look: 0,
    showOthers: true,
    showSketches: true,
    picked: null,
    fitToSketch: false,
    lookKeep: false,
    anchor: [0, 0],
    snapKinds: loadSnapKinds(),
    settings: loadSketchSettings(),
}));

/** Frames the sketch, looking straight at its plane (F while sketching). */
export function fitSketch(): void {
    set((s) => ({ look: s.look + 1, fitToSketch: true }));
}

export function pickSketch(id: string): void {
    useSketcher.setState((s) => ({ picked: { id, n: (s.picked?.n ?? 0) + 1 } }));
}

export const get = () => useSketcher.getState();
export const set = (patch: Partial<SketcherState> | ((s: SketcherState) => Partial<SketcherState>)) => useSketcher.setState(patch);

// ---- Solving ------------------------------------------------------------------------------------------

/**
 * Solves `next` and makes it the sketch. A conflict (over-constrained) is not applied: the sketch stays as it
 * was, the message says why and the conflicting constraints are flagged.
 */
export function commit(next0: SketchGeometry, patch: Partial<SketcherState> = {}, message?: string): boolean {
    const s = get();
    // Text, pictures, equation curves and blocks ride along with tools that rebuild only points and curves.
    const next = refreshOffsets(syncItems(carryItems(s.geometry, keepOnEdge(s.geometry, next0))));
    if (!solverReady()) {
        set({ ...patch, geometry: next, undo: [...s.undo.slice(-80), s.geometry], redo: [], dof: -1, message: null, conflicting: [], redundant: [] });
        return true;
    }
    // Over the entity limit set in the sketch options, Automatic solve and Undo are off too.
    const limited = overEntityLimit(s.settings, next.curves.length);
    if (!s.settings.autoSolve || limited) {
        // Automatic solve off: the change is kept as it is until Solve.
        set({ ...patch, geometry: next, undo: limited ? [] : [...s.undo.slice(-80), s.geometry], redo: [], dof: -1, conflicting: [], redundant: [],
            message: message ?? (limited ? `More than ${s.settings.solveLimit} entities: automatic solve and undo are off; Solve updates the sketch.`
                : 'Automatic solve is off: Solve updates the sketch.') });
        return true;
    }
    const result = solveGeometry(next);
    if (!result.ok) {
        const names = result.conflicting.map((id) => describe(next, id)).filter(Boolean);
        set({
            message: message ?? `Over-constrained${names.length ? `: conflicts with ${names.join(', ')}` : ''}. Not applied.`,
            conflicting: result.conflicting,
        });
        return false;
    }
    // A solve can report success without meeting every relation: refuse that too.
    const unmet = unmetConstraints(result.geometry);
    if (unmet.length) {
        const names = unmet.map((id) => describe(next, id)).filter(Boolean);
        set({
            message: message ?? `Cannot solve${names.length ? `: ${names.join(', ')} would not hold` : ''}. Not applied.`,
            conflicting: unmet,
        });
        return false;
    }
    // Relations met only by shrinking a line to a point or a circle to nothing: refused as over defining.
    const was = new Set(collapsedCurves(next));
    const collapsed = collapsedCurves(result.geometry).filter((id) => !was.has(id));
    if (collapsed.length) {
        const added = next.constraints.filter((c) => !s.geometry.constraints.some((k) => k.id === c.id)).map((c) => c.id);
        const touched = new Set(collapsed.flatMap((id) => [id, ...curvePoints(curveOf(next, id)!)]));
        const holding = next.constraints.filter((c) => !added.includes(c.id) && constraintRefs(c).some((r) => touched.has(r))).map((c) => c.id);
        const name = (ids: string[]) => [...new Set(ids.map((id) => describe(next, id)).filter(Boolean))].join(', ');
        const what = curveOf(next, collapsed[0])!.kind === 'line' ? 'a line to a point' : 'a curve to nothing';
        set({
            message: message ?? `Over-constrained${added.length ? `: ${name(added)}${holding.length ? ` conflicts with ${name(holding)}` : ''}` : ''} (it would shrink ${what}). Not applied.`,
            conflicting: [...added, ...holding],
        });
        return false;
    }
    set({
        ...patch, geometry: refreshOffsets(result.geometry), undo: [...s.undo.slice(-80), s.geometry], redo: [], dof: result.dof, conflicting: [],
        redundant: result.redundant, message: overDefinedMessage(next, result.redundant, s.redundant),
    });
    return true;
}

/** What the status line says when a change left relations that repeat others (SolidWorks: over defined). */
function overDefinedMessage(g: SketchGeometry, redundant: string[], before: string[] = []): string | null {
    const added = redundant.filter((id) => !before.includes(id));
    if (!added.length) {
        return null;
    }
    const names = [...new Set(added.map((id) => describe(g, id)).filter(Boolean))];
    return `Over defined: ${names.join(', ')} ${added.length === 1 ? 'repeats' : 'repeat'} what other relations already hold. Delete one of the yellow relations, or let SketchXpert find which.`;
}

/** Re-solves the current sketch (after loading, or a solver that was not ready yet). */
export function resolve(): void {
    const s = get();
    if (!solverReady()) {
        void loadSolver(wasmUrl).then(resolve);
        return;
    }
    const result = solveGeometry(s.geometry);
    set(result.ok
        ? { geometry: refreshOffsets(result.geometry), dof: result.dof, message: overDefinedMessage(result.geometry, result.redundant), conflicting: [], redundant: result.redundant }
        : { dof: result.dof, conflicting: result.conflicting, redundant: result.redundant, message: 'The sketch is over-constrained; delete one of the red constraints.' });
}

/**
 * After undo or redo: the stored geometry comes back exactly as it was (it was solved when it was made); a solve only
 * tells its degrees of freedom and what is over defined, and moves nothing.
 */
function restored(): void {
    const s = get();
    if (!solverReady()) {
        void loadSolver(wasmUrl).then(restored);
        return;
    }
    const result = solveGeometry(s.geometry);
    set(result.ok
        ? { dof: result.dof, message: overDefinedMessage(s.geometry, result.redundant), conflicting: [], redundant: result.redundant }
        : { dof: result.dof, conflicting: result.conflicting, redundant: result.redundant, message: 'The sketch is over-constrained; delete one of the red constraints.' });
}

/** After a drag: the status from a full solve of the sketch as it now is, not from the drag's solve that held the rest. */
export function settleStatus(): void {
    restored();
}

/** Solve (with Automatic solve off): solves the sketch as it stands, or names what does not hold. */
export function solveSketch(): boolean {
    const s = get();
    if (!solverReady()) {
        set({ message: 'The solver is still loading; try again in a moment.' });
        return false;
    }
    const result = solveGeometry(s.geometry);
    const unmet = result.ok ? unmetConstraints(result.geometry) : [];
    if (!result.ok || unmet.length) {
        const bad = result.ok ? unmet : result.conflicting;
        const names = [...new Set(bad.map((id) => describe(s.geometry, id)).filter(Boolean))];
        set({ dof: result.dof, conflicting: bad, redundant: result.redundant,
            message: `Cannot solve${names.length ? `: ${names.join(', ')} ${names.length === 1 ? 'does' : 'do'} not hold` : ''}. Change or delete the red items.` });
        return false;
    }
    set({ geometry: refreshOffsets(result.geometry), undo: [...s.undo.slice(-80), s.geometry], redo: [], dof: result.dof, conflicting: [], redundant: result.redundant,
        message: overDefinedMessage(result.geometry, result.redundant) ?? 'Solved.' });
    return true;
}

/** A short human name of a constraint, for messages. */
export function describe(g: SketchGeometry, id: string): string {
    const c = g.constraints.find((k) => k.id === id);
    if (!c) {
        return '';
    }
    if (isDimension(c)) {
        const angular = c.kind === 'angle' || c.kind === 'pointAngle';
        const unit = angular ? '°' : ' mm';
        const label = c.kind === 'diameter' || (c.kind === 'distance' && c.doubled) ? 'Ø' : c.kind === 'radius' ? 'R' : angular ? 'angle '
            : c.kind === 'arcLength' ? 'arc ' : '';
        return `${label}${round(c.value, 1e-4)}${unit}${c.driven ? ' (driven)' : ''}`;
    }
    return c.kind.replace(/Points$/, '').replace(/([A-Z])/g, ' $1').toLowerCase();
}

export function setTool(tool: SketchTool): void {
    // Mirror starts from the curves already selected.
    const picks = tool === 'mirror' ? get().selection.filter((x): x is Pick => x.type === 'curve') : [];
    set({
        tool, draft: [], chainStart: null, typed: '', picks, hover: null, dimDrag: null, dimDraft: null, message: null,
        editPreview: [], editText: null, offsetCurve: null, mirrorAbout: false, arcSweep: 0, ...(tool === 'xform' ? {} : { xform: null }),
        trimStroke: null, trimPicks: [], filletFirst: null, lineArc: LINE_ARC_IDLE,
    });

}

/** Solves and applies geometry changed outside the tools (a form's parameters); false when it would not solve. */
export function commitGeometry(next: SketchGeometry, message?: string): boolean {
    return commit(next, {}, message);
}

/**
 * The sketch plane an undo or redo entry was made on, kept for the steps that move the plane (Modify sketch), so
 * undo and redo put the plane back with the geometry.
 */
const frames = new WeakMap<SketchGeometry, { plane: SketchPlane; offset: number }>();

/** The entry `g` (on the undo stack) was made with the sketch on `frame`. */
export function recordFrame(g: SketchGeometry, frame: { plane: SketchPlane; offset: number }): void {
    frames.set(g, frame);
}

/** The plane recorded for entry `g`, if a step moved the plane. */
export function frameOf(g: SketchGeometry): { plane: SketchPlane; offset: number } | undefined {
    return frames.get(g);
}

/** Steps back to `target`; the plane goes back too when the step moved it. */
function stepTo(s: SketcherState, target: SketchGeometry): Partial<SketcherState> {
    const frame = frames.get(target);
    if (!frame) {
        return {};
    }
    frames.set(s.geometry, { plane: s.plane, offset: s.offset });
    return { plane: frame.plane, offset: frame.offset, look: s.look + 1, fitToSketch: true };
}

export function undoSketch(): void {
    set((s) => (s.undo.length
        ? {
            ...stepTo(s, s.undo[s.undo.length - 1]),
            geometry: s.undo[s.undo.length - 1], undo: s.undo.slice(0, -1), redo: [...s.redo, s.geometry],
            draft: [], chainStart: null, selection: [], picks: [], dimDraft: null, editPreview: [], offsetCurve: null, mirrorAbout: false,
        }
        : {}));
    restored();
}

export function redoSketch(): void {
    set((s) => (s.redo.length
        ? {
            ...stepTo(s, s.redo[s.redo.length - 1]),
            geometry: s.redo[s.redo.length - 1], redo: s.redo.slice(0, -1), undo: [...s.undo, s.geometry],
            draft: [], chainStart: null, selection: [], picks: [], dimDraft: null, editPreview: [], offsetCurve: null, mirrorAbout: false,
        }
        : {}));
    restored();
}
