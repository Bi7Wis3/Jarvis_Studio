// Starting and leaving a sketch: the plane or face it is drawn on, closing or discarding it, and the sketch a finished
// feature is built from.

import type { ExtrudeDirection, Feature, RevolveAxis, Sketch, SketchPlane, SketchProfile } from '@jarvis/core';
import { sketchCentrelines } from '@jarvis/core/reference';
import { useStudio } from '../state';
import { isDimension } from '../solver';
import { openSketchRegions } from '../sketchModelContours';
import { sketchOutputExtras } from '../sketchDerived';
import { geometryOpenChains } from '../sketchGeometry';
import { EMPTY_GEOMETRY, geometryEntities, geometryProfiles } from '../sketchGeometry';
import { editableGeometry } from '../sketchFromProfiles';
import { PICKED, planeForFace, planeFrame, round, type Pt } from '../sketchMath';
import { withoutLooseReferences } from '../sketchModel';
import { savedFinishOptions } from '../options';
import { loadSolver, solverReady } from '../solver';
import { isOldPattern, linesHeldByFeatures, rebuildOldPatterns, upgradeNotice } from '../sketchPatternUpgrade';
import { hasOldOffsets, offsetUpgradeNotice, rebuildOldOffsets } from '../sketchOffsetUpgrade';
import { hasOldSegments, rebuildOldSegments, segmentUpgradeNotice } from '../sketchSegmentUpgrade';
import { type SketchIntent, type FinishOp, IDLE, commit, get, set, resolve } from './state';
import { changedSinceOpen, markUnchanged, restoreSketchUndo, sketchItemId } from './undoKeep';

/** Starts a sketch on `partId` (null: a new part). The plane is picked next, unless `sketch` is given to edit. */
export function startSketch(partId: string | null, intent: SketchIntent = 'extrude',
    edit: { partId: string; featureId: string | null; sketch: Sketch } | null = null): void {
    const geometry = edit ? editableGeometry(edit.sketch) : EMPTY_GEOMETRY;
    // Plane references resolve against the steps before the sketch (all of them for a new sketch).
    const owner = partId ? useStudio.getState().history?.parts.find((p) => p.id === partId) : null;
    const features = owner?.features ?? [];
    const at = edit?.featureId ? features.findIndex((f) => f.id === edit.featureId) : -1;
    const context = at >= 0 ? features.slice(0, at) : features;
    set({
        ...IDLE,
        active: true,
        partId,
        intent,
        stage: edit ? 'draw' : 'plane',
        plane: edit?.sketch.plane ?? 'top',
        offset: edit?.sketch.offset ?? 0,
        geometry,
        labels: Object.fromEntries(geometry.constraints.flatMap((c) => (isDimension(c) && c.at ? [[c.id, c.at]] : []))),
        edit: edit ? { partId: edit.partId, featureId: edit.featureId } : null,
        tool: edit ? 'select' : 'line',
        // The camera turns to face the sketch only when the option asks for it; otherwise the view stays as it is.
        look: get().look + (edit && get().settings.faceSketchOnOpen ? 1 : 0),
        lookKeep: !!edit && get().settings.faceSketchOnOpen,
        fitToSketch: !!edit,
        context,
    });
    useStudio.setState({ mode: 'sketch' });
    resolve();
    if (edit) {
        // Undo and redo from the last time this sketch was open, if it is as it was saved then.
        restoreSketchUndo(edit.partId, sketchItemId(features, edit.featureId), edit.sketch);
        if (geometry.patterns?.some(isOldPattern) || hasOldOffsets(geometry) || hasOldSegments(geometry)) {
            const token = get().edit!;
            const held = linesHeldByFeatures(features);
            const run = () => rebuildPatternsOnOpen(token, held);
            // After the opening solve (the same promise, so in order).
            if (solverReady()) {
                run();
            } else {
                void loadSolver().then(run);
            }
        }
    }
}

/**
 * Patterns, offsets and segment groups of the old form in the sketch just opened are made again in the current form
 * (without their helper lines), as one undoable step.
 */
function rebuildPatternsOnOpen(token: object, held: Set<string>): void {
    const s = get();
    if (!s.active || s.edit !== token || changedSinceOpen()) {
        return;
    }
    const u = rebuildOldPatterns(s.geometry, held);
    const o = rebuildOldOffsets(u.g, held);
    const sg = rebuildOldSegments(o.g, held);
    if (!u.rebuilt && !u.left.length && !o.rebuilt && !o.left.length && !sg.rebuilt && !sg.left.length) {
        return;
    }
    if ((u.rebuilt || o.rebuilt || sg.rebuilt) && !commit(sg.g)) {
        set({ message: [upgradeNotice(u, true), offsetUpgradeNotice(o, true), segmentUpgradeNotice(sg, true)].filter(Boolean).join(' ') || null, conflicting: [] });
        return;
    }
    set({ message: [upgradeNotice(u), offsetUpgradeNotice(o), segmentUpgradeNotice(sg), get().message].filter(Boolean).join(' ') || null });
    // Leaving without saving loses nothing the user did: the rebuild is made again next time.
    markUnchanged();
}

export function choosePlane(plane: SketchPlane, offset = 0, notice: string | null = null, anchor: Pt = [0, 0]): void {
    set((s) => ({ plane, offset: round(offset), stage: 'draw', tool: 'line', look: s.look + (s.settings.faceSketchOnOpen ? 1 : 0), lookKeep: s.settings.faceSketchOnOpen, fitToSketch: false, notice, anchor }));
}

/** Sketch on the planar face under the cursor: its axis-aligned plane and offset, in the part frame. */
export function chooseFace(normal: [number, number, number], point: [number, number, number], curved = false): void {
    const { plane, offset } = planeForFace(normal, point, curved);
    const f = planeFrame(plane, offset, get().context);
    const rel = [0, 1, 2].map((i) => point[i] - f.origin[i]);
    const anchor: Pt = [round(rel[0] * f.u[0] + rel[1] * f.u[1] + rel[2] * f.u[2], PICKED), round(rel[0] * f.v[0] + rel[1] * f.v[1] + rel[2] * f.v[2], PICKED)];
    choosePlane(plane, offset, curved ? 'Sketching on the tangent plane of a curved face.' : null, anchor);
}

/** Whether the last sketch was left without keeping it (the view then goes back to where it was; see Scene.tsx). */
let lastLeftDiscarded = false;
export const sketchWasDiscarded = (): boolean => lastLeftDiscarded;

/** Leaves the sketch; `discarded` when its changes are not kept (Discard, or cancelling while choosing the plane). */
export function closeSketch(discarded = false): void {
    lastLeftDiscarded = discarded;
    set({ ...IDLE });
    useStudio.setState({ mode: 'select' });
}

export function sketchProfiles(): { profiles: SketchProfile[]; open: number } {
    return geometryProfiles(get().geometry);
}

export function sketchEntities() {
    return geometryEntities(get().geometry);
}

/** Runs before the sketch is read out for saving (a block open for editing is closed into the sketch first). */
let beforeOutput: (() => void) | null = null;

export function setBeforeOutput(hook: (() => void) | null): void {
    beforeOutput = hook;
}

/** The finished sketch: the solved profiles the kernel builds from, and the editable geometry. */
export function currentSketch(): Sketch {
    beforeOutput?.();
    const s = get();
    // Model edges that were only selected leave no trace.
    const g = withoutLooseReferences(s.geometry);
    // Every closed area on its own, so each extrude or cut can use just the ones picked for it.
    const regions = openSketchRegions(s.geometry);
    // Open chains (a sweep path, a guide) are kept too; `profiles` stays the closed areas only.
    const open = geometryOpenChains(s.geometry);
    return {
        plane: s.plane,
        ...(s.offset ? { offset: s.offset } : {}),
        profiles: sketchProfiles().profiles,
        ...(regions.length ? { regions } : {}),
        ...(open.length ? { open } : {}),
        // Label positions travel with their dimensions.
        geometry: {
            ...g,
            constraints: g.constraints.map((c) => (isDimension(c) && s.labels[c.id] ? { ...c, at: s.labels[c.id] } : c)),
        },
        // A derived sketch's link, and the 2D to 3D view a sketch is.
        ...sketchOutputExtras(),
    };
}

/** Defaults for the finish popup: the edited item's values, else the intent's. */
export function finishDefaults(feature: Feature | null, base: { extrude?: { distance: number; direction?: ExtrudeDirection }; revolve?: { axis: RevolveAxis; angle?: number } } | null): FinishOp {
    const s = get();
    // A sketch with exactly one centreline revolves about it by default.
    const centrelines = sketchCentrelines(s);
    const op: FinishOp = {
        op: s.intent === 'revolve' ? 'revolve' : 'extrude',
        mode: s.intent === 'sketch' ? 'sketch' : s.intent === 'cut' ? 'cut' : 'add',
        distance: 10,
        direction: 'normal',
        through: false,
        axis: centrelines.length === 1 ? { line: centrelines[0] } : 'v',
        angle: 360,
    };
    if (feature?.op === 'sketch') {
        return { ...op, mode: 'sketch' };
    }
    if (feature?.op === 'extrude') {
        const end = feature.end ?? (feature.through ? 'throughAll' : 'blind');
        return { ...op, op: 'extrude', mode: feature.mode, distance: feature.distance ?? 10, direction: feature.direction ?? 'normal',
            through: end === 'throughAll', end, from: feature.from ?? 0,
            draft: feature.draft ?? 0, draftOutward: !!feature.draftOutward, flipSide: !!feature.flipSide, second: feature.second ?? null,
            ...(feature.to ? { to: feature.to } : {}), offset: feature.offset, offsetReverse: feature.offsetReverse, translateSurface: feature.translateSurface };
    }
    if (feature?.op === 'revolve') {
        return {
            ...op, op: 'revolve', mode: feature.mode, axis: feature.axis, angle: feature.angle ?? 360,
            type: feature.type ?? 'blind', reverse: !!feature.reverse, angle2: feature.angle2 ?? null,
        };
    }
    if (base?.extrude) {
        return { ...op, op: 'extrude', mode: 'new', distance: base.extrude.distance, direction: base.extrude.direction ?? 'normal' };
    }
    if (base?.revolve) {
        return { ...op, op: 'revolve', mode: 'new', axis: base.revolve.axis, angle: base.revolve.angle ?? 360 };
    }
    // A new feature's depth, angle and end condition: the saved defaults of Extrude, Cut and Revolve (Options).
    return { ...op, ...savedFinishOptions(s.intent) };
}
