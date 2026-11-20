// Where the cursor snaps while sketching: the sketch's own geometry, the part's other sketches and the model, quick
// snaps, and the sketch settings that steer it.

import type { Feature, SketchGeometry, SketchPlane } from '@jarvis/core';
import { useStudio } from '../state';
import { curveOf, solveGeometry, solverReady } from '../solver';
import { addConstraint, type PointRef } from '../sketchGeometry';
import { unmetConstraints } from '../sketchCheck';
import type { Pt } from '../sketchMath';
import { snapCursor, type QuickSnap, type Snap } from '../snapping';
import { otherSketches } from '../sketchOthers';
import { hiddenStepsNow } from '../stepVisibility';
import { assemblySketches } from '../sketchAssemblySnaps';
import { mergeSnapGeometry, modelSnapGeometry, modelTarget } from '../sketchModel';
import { saveSketchSettings, type SketchSettings } from '../sketchSettings';
import { quickSnapIs, quickSnapOn, snapKindsInForce } from '../sketchQuickSnaps';
import { type SketcherState, SNAPS_KEY, get, set, resolve } from './state';

/** The part's other sketches seen from the plane being sketched on, worked out once per sketch plane and history. */
let othersMemo: { context: Feature[]; plane: SketchPlane; offset: number; hidden: ReadonlySet<string>; scene: unknown; g: SketchGeometry } | null = null;

function othersToSnap(s: SketcherState): SketchGeometry | undefined {
    // The model's edges and vertices too, when the sketch setting "Snap to model geometry" is on (sketchModel.ts).
    const target = modelTarget(s);
    return mergeSnapGeometry(sketchesToSnap(s), modelSnapGeometry(target, target ? useStudio.getState().meshes.keys[target.partId] ?? null : null));
}

export function sketchesToSnap(s: SketcherState): SketchGeometry | undefined {
    // Only what is on screen can be aimed for: the sketches shown, without the ones hidden one by one.
    // In the assembly, the other parts' shown sketches too (sketchAssemblySnaps.ts).
    const studio = useStudio.getState();
    const scene = studio.workspace === 'assembly' ? studio.project : null;
    if (!s.showSketches || (!s.context.length && !scene)) {
        return undefined;
    }
    const partId = s.edit?.partId ?? s.partId;
    const hidden = hiddenStepsNow();
    if (!othersMemo || othersMemo.context !== s.context || othersMemo.plane !== s.plane || othersMemo.offset !== s.offset || othersMemo.hidden !== hidden
        || othersMemo.scene !== scene) {
        const others = scene && partId ? assemblySketches(scene, studio.history?.parts ?? scene.parts, partId, hidden) : [];
        const g = otherSketches(s.context, s.plane, s.offset, (id) => hidden.has(`${partId}/${id}`), others);
        othersMemo = { context: s.context, plane: s.plane, offset: s.offset, hidden, scene, g };
    }
    return othersMemo.g;
}

export function snapAt(raw: Pt, tolerance: number): Snap {
    const s = get();
    const snapped = snapCursor(s.geometry, raw, {
        // A quick snap works with snapping off too; the grid snap only while the grid shows (unless set otherwise).
        enabled: s.snap || quickSnapOn(), grid: s.grid, tolerance, last: s.draft[s.draft.length - 1]?.at,
        kinds: snapKindsInForce(s.snapKinds, s.settings.gridDisplay || !s.settings.gridSnapOnlyShown), others: othersToSnap(s),
        lastPoint: s.draft[s.draft.length - 1]?.point, woken, angleStep: s.settings.snapAngle, lengthSnap: modifiers.shift || quickSnapIs('length'),
        drawsLine: (s.tool === 'line' || s.tool === 'centerline' || s.tool === 'midpointLine') && s.draft.length > 0 && !s.lineArc.arc,
    });
    // Automatic relations off, or Ctrl held: the cursor still snaps, but nothing it snapped to becomes a relation.
    return s.settings.autoRelations && !modifiers.ctrl ? snapped : withoutRelations(snapped);
}

/**
 * The relation a line drawn with an inferred direction takes on (parallel, perpendicular, tangent), left out when
 * it would not solve with what is there.
 */
export function withInferred(g: SketchGeometry, line: string, infer: NonNullable<PointRef['infer']>): SketchGeometry {
    if (!curveOf(g, infer.to)) {
        return g;
    }
    const next = addConstraint(g, { kind: infer.kind, a: infer.to, b: line }).g;
    if (!solverReady()) {
        return next;
    }
    const r = solveGeometry(next);
    return r.ok && !unmetConstraints(r.geometry).length && r.redundant.length <= solveGeometry(g).redundant.length ? next : g;
}

/** Keys held with the pointer: Shift (length snap) and Ctrl (no automatic relations for this click). */
export const modifiers = { shift: false, ctrl: false };

/** Lines the pointer passed over lately while drawing ("woken" snaps: parallel and perpendicular to them). */
export let woken: string[] = [];

/** Sets the woken lines: sketchMove does, as the pointer passes over a line. */
export function wake(lines: string[]): void {
    woken = lines;
}

/** A snap without the relations it would add: a free point where it snapped, inferences shown as plain alignment. */
function withoutRelations(snap: Snap): Snap {
    const inferring = snap.kind === 'horizontal' || snap.kind === 'vertical' || snap.kind === 'parallel' || snap.kind === 'perpendicular' || snap.kind === 'tangent';
    return { ...snap, kind: inferring ? 'aligned' : snap.kind, ref: { at: snap.ref.at } };
}

/** Changes sketch settings (Tools > Sketch Settings); kept in this browser. */
export function setSketchSettings(patch: Partial<SketchSettings>): void {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    saveSketchSettings(settings);
    if (patch.autoSolve === true) {
        resolve();
    }
}

/** Switches one quick snap on or off, or all of them on (kind null); remembered in this browser. */
export function setSnapKind(kind: QuickSnap | null, on = true): void {
    const next = kind ? { ...get().snapKinds, [kind]: on } : {};
    if (kind && on) {
        delete next[kind];
    }
    set({ snapKinds: next });
    try {
        globalThis.localStorage?.setItem(SNAPS_KEY, JSON.stringify(next));
    } catch {
        // Storage can be full or blocked; the setting still holds for this session.
    }
}
