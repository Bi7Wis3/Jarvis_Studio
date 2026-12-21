// The pointer and keys in the open sketch: each move, press, release, click and Esc handed to the tool that takes it,
// and dragging points, curves and dimension labels.

import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { ORIGIN, curveOf, isDimension, pointOf, solveGeometry, solverReady } from '../solver';
import { tangentAt, curveAt, dimensionFromPicks, pickAt, type ConstraintTool, type Pick } from '../sketchGeometry';
import { curvePoints } from '../sketchEdit';
import { powerTrim } from '../sketchTrim';
import { solveDrag } from '../sketchDragSolve';
import { dist, type NewEntity, type Pt } from '../sketchMath';
import { modelRefEntity, useSketchModel } from '../sketchModel';
import { lineArcMove } from '../sketchDrawVariants';
import { isExtra, mapCurvePoints } from '../sketchCurves';
import { constraintRefs, newId } from '../sketchGeometry';
import { boxStart, dragCopyStart, moreClick, moreDown, moreEscape, moreMove, moreUp } from '../sketchMoreTools';
import { splineClick, splineDown, splineEscape, splineMove, splineUp } from '../sketchSplineTools';
import { alignedLabels } from '../sketchDimGroups';
import { noSolveDrag, noSolveDrop } from '../sketchNoSolve';
import { refreshOffsets } from '../sketchCurveOffset';
import { blockDrag, grabbedTarget } from '../sketchBlocks';
import { resizeCircle } from '../sketchCircleResize';
import { placeDimension, dimensionPlacing, dimensionClick, dimensionAnchor, nextDimensionPick } from './dimensions';
import { place, pendingInsert, insertAt } from './drawing';
import { editHover, editClick } from './editTools';
import { dimensionPick, modelRefUnder, modelEdgeUse, fitsUse, bringModelUnder } from './picks';
import { constraintClick, pendingReplace, cancelReplaceEntity, replaceAt } from './relations';
import { selectAt } from './selection';
import { snapAt, modifiers, woken, wake } from './snapping';
import { isEditTool, type Selected, type SketcherState, get, set, commit, settleStatus } from './state';
import { xformClick, xformPreview } from './transform';

/**
 * A form that picks places in the view (where sketch text starts, the scale points on a picture) takes the clicks
 * and pointer moves while it is set; click returns true when it took the click.
 */
let viewPicker: { click: (raw: Pt, tolerance: number) => boolean; move?: (raw: Pt) => void } | null = null;

export function setViewPicker(picker: typeof viewPicker): void {
    viewPicker = picker;
}

// ---- Pointer input ------------------------------------------------------------------------------------

/** Pointer moved to raw sketch point `raw`; `tolerance` is a few pixels in mm. `keys`: Shift and Ctrl held. */
export function sketchMove(raw: Pt, tolerance: number, screenX?: number, keys?: { shift?: boolean; ctrl?: boolean }): void {
    const s = get();
    modifiers.shift = !!keys?.shift;
    modifiers.ctrl = !!keys?.ctrl;
    if (splineMove(raw, tolerance)) {
        return;
    }
    if (s.tool !== 'select' && s.tool !== 'dimension' && !s.tool.startsWith('c:') && !isEditTool(s.tool) && !s.drag) {
        // Passing over a line wakes it: the next line can be made parallel or square to it.
        const over = curveAt(s.geometry, raw, tolerance, 0);
        if (over && curveOf(s.geometry, over.id)?.kind === 'line' && woken[0] !== over.id) {
            wake([over.id, ...woken.filter((id) => id !== over.id)].slice(0, 2));
        }
    }
    if (s.drag) {
        if (s.drag.slop && !s.drag.moved && dist(s.drag.grab, raw) <= s.drag.slop) {
            return;
        }
        if (s.settings.noSolveMove && !s.drag.resize) {
            noSolveDrag(raw);
            return;
        }
        if (solverReady()) {
            const result = s.drag.resize ? resizeCircle(s.geometry, s.drag.resize, raw, s.settings.overrideDims)
                : dragTo(s.geometry, s.drag, raw, s.settings.overrideDims);
            if (result) {
                set({ geometry: refreshOffsets(result.geometry, true), dof: result.dof, cursor: raw, ...(s.drag.moved ? {} : { drag: { ...s.drag, moved: true } }) });
            }
        }
        return;
    }
    if (s.trimStroke) {
        const path = s.trimStroke.path;
        const last = path[path.length - 1];
        if (path.length === 1 && dist(path[0], raw) <= s.trimStroke.slop) {
            // Not a drag yet: a click trims on release instead.
            set({ cursor: raw });
            return;
        }
        const { trimConstruction, trimIgnoreConstruction } = s.editOptions;
        const r = powerTrim(s.geometry, last, raw, { construction: trimConstruction, ignoreConstruction: trimIgnoreConstruction });
        const trail = [...path, raw];
        set({
            geometry: r.g, cursor: raw, trimStroke: { ...s.trimStroke, path: trail, trimmed: s.trimStroke.trimmed + r.trimmed },
            editPreview: trail.slice(1).map((p, i): NewEntity => ({ kind: 'line', a: trail[i], b: p })), editText: null, hover: null,
        });
        return;
    }
    viewPicker?.move?.(raw);
    // Mirror, offset and the line boxes of the forms take a model edge too: light up the one under the cursor.
    const takes = modelEdgeUse(s);
    if (takes || (useSketchModel.getState().hover && !s.tool.startsWith('c:') && s.tool !== 'dimension' && s.tool !== 'select')) {
        const ref = takes ? modelRefUnder(s, raw, tolerance) : null;
        useSketchModel.setState({ hover: ref && fitsUse(ref, takes) ? modelRefEntity(ref, tolerance * 0.35) : null });
    }
    // Box selection, dynamic mirror, jog and the other tools of sketchMoreTools.ts.
    if (moreMove(raw, tolerance, screenX)) {
        return;
    }
    if (isEditTool(s.tool)) {
        set({ cursor: raw, snapKind: null, snapRef: { at: raw }, snapGuides: [], snapHints: [], ...editHover(s, raw, tolerance) });
        return;
    }
    const picking = s.tool === 'dimension' || s.tool.startsWith('c:');
    const snapped = s.tool === 'select' || picking
        ? { p: raw, kind: null, ref: { at: raw }, guides: [], hints: [] }
        : snapAt(raw, tolerance);
    const hover = !picking || s.dimDrag || s.dimDraft ? null
        : s.tool === 'dimension' ? nextDimensionPick(s, raw, tolerance) : pickAt(s.geometry, raw, tolerance);
    set({ cursor: snapped.p, snapKind: snapped.kind, snapRef: snapped.ref, snapGuides: snapped.guides, snapHints: snapped.hints, hover });
    // Model edges and corners can be picked by these tools too: light up the one under the cursor.
    const places = s.tool === 'dimension' && dimensionPlacing(s);
    const model = (picking || s.tool === 'select') && !places && !hover && !s.dimDrag && !s.dimDraft && !s.drag ? modelRefUnder(get(), raw, tolerance) : null;
    if (model || useSketchModel.getState().hover) {
        useSketchModel.setState({ hover: modelRefEntity(model, tolerance * 0.35) });
    }
    if (s.tool === 'xform') {
        set({ editPreview: xformPreview(s, snapped.p) });
    }
    if (s.tool === 'line' && s.draft.length === 1 && s.draft[0].point) {
        // Back over the chain's end and away again: the next piece is a tangent arc (or a line again).
        const next = lineArcMove(s.lineArc, dist(raw, s.draft[0].at), tolerance, !!tangentAt(s.geometry, s.draft[0].point));
        if (next !== s.lineArc) {
            set({ lineArc: next });
        }
    }
    if (s.tool === 'partialEllipse' && s.draft.length === 3) {
        // As the centre-point arc: follow the cursor round from the start, either way.
        const [c, , start] = s.draft.map((d) => d.at);
        const before = Math.atan2(start[1] - c[1], start[0] - c[0]) + s.arcSweep;
        const now = Math.atan2(snapped.p[1] - c[1], snapped.p[0] - c[0]);
        set({ arcSweep: s.arcSweep + Math.atan2(Math.sin(now - before), Math.cos(now - before)) });
    }
    if ((s.tool === 'centerArc' || s.tool === 'centerArcSlot') && s.draft.length === 2) {
        // Follow the cursor round from the start, so the arc can go either way and past half a turn.
        const [c, start] = s.draft.map((d) => d.at);
        const before = Math.atan2(start[1] - c[1], start[0] - c[0]) + s.arcSweep;
        const now = Math.atan2(snapped.p[1] - c[1], snapped.p[0] - c[0]);
        set({ arcSweep: s.arcSweep + Math.atan2(Math.sin(now - before), Math.cos(now - before)) });
    }
}

/**
 * Moves the dragged points with the pointer, disturbing as little as possible: first with every other point held
 * still, then with only the ends of the attached curves let go (a rectangle's corner takes its two sides along),
 * and only if neither can follow the pointer is the whole sketch free to move.
 */
function dragTo(g: SketchGeometry, drag: NonNullable<SketcherState['drag']>, raw: Pt, overrideDims = false): { geometry: SketchGeometry; dof: number } | null {
    if (overrideDims) {
        // Override dimensions on drag: the driving dimensions on what is dragged give way and take the sizes it is dragged to.
        const released = releasedDimensions(g, drag.points.map((p) => p.id));
        if (released.size) {
            const loose = { ...g, constraints: g.constraints.map((c) => (released.has(c.id) ? { ...c, driven: true } as SketchConstraint : c)) };
            const r = dragTo(loose, drag, raw);
            return r && {
                ...r,
                geometry: { ...r.geometry, constraints: r.geometry.constraints.map((c) => {
                    if (!released.has(c.id)) {
                        return c;
                    }
                    const { driven: _d, ...rest } = c as SketchConstraint & { driven?: boolean };
                    return rest as SketchConstraint;
                }) },
            };
        }
    }
    const delta: Pt = [raw[0] - drag.grab[0], raw[1] - drag.grab[1]];
    const targets = drag.points.map(({ id, from }) => ({ point: id, u: from[0] + delta[0], v: from[1] + delta[1] }));
    const dragged = new Set(drag.points.map((p) => p.id));
    const attached = new Set(g.curves.flatMap((c) => {
        const ids = curvePoints(c);
        return ids.some((id) => dragged.has(id)) ? ids : [];
    }));
    const others = g.points.filter((p) => !dragged.has(p.id)).map((p) => p.id);
    const off = (geometry: SketchGeometry) => Math.max(...targets.map((t) => {
        const p = pointOf(geometry, t.point);
        return p ? Math.hypot(p.u - t.u, p.v - t.v) : 0;
    }));
    const close = 1e-3 + Math.hypot(delta[0], delta[1]) * 0.01;
    let best: { geometry: SketchGeometry; dof: number; off: number } | null = null;
    for (const hold of [new Set(others), new Set(others.filter((id) => !attached.has(id))), undefined]) {
        const result = solveDrag(g, { targets, hold }, drag.grab);
        if (!result.ok) {
            continue;
        }
        const miss = off(result.geometry);
        if (miss <= close) {
            return result;
        }
        if (!best || miss < best.off - 1e-6) {
            best = { geometry: result.geometry, dof: result.dof, off: miss };
        }
    }
    // A block instance that cannot slide turns about what holds it: only the grabbed point is pulled.
    const pull = drag.rigid ? grabbedTarget(drag, drag.rigid, raw) : null;
    const turned = pull ? solveGeometry(g, { targets: [pull], hold: new Set(others) }) : null;
    if (pull && turned?.ok && (!best || Math.hypot(pointOf(turned.geometry, pull.point)!.u - pull.u, pointOf(turned.geometry, pull.point)!.v - pull.v) < best.off)) {
        return turned;
    }
    return best;
}

/** An arc or circle pick as Shift takes it: by its edge. Any other pick as it is. */
function edgePick(g: SketchGeometry, pick: Pick): Pick {
    const kind = pick.type === 'curve' ? curveOf(g, pick.id)?.kind : undefined;
    return pick.type === 'curve' && (kind === 'circle' || kind === 'arc') ? { ...pick, edge: true } : pick;
}

/** A draw tool with nothing begun: a press on a point or curve drags it, as with the select tool. */
function idleDrawTool(s: SketcherState): boolean {
    const t = s.tool;
    if (t === 'select' || t === 'dimension' || t === 'xform' || t.startsWith('c:') || t.startsWith('m:') || isEditTool(t)) {
        return false;
    }
    return !s.draft.length && !s.picks.length && !viewPicker && !pendingInsert && !pendingReplace && !useSketchModel.getState().picking;
}

/**
 * Pointer pressed: in the select tool, and in a draw tool with nothing begun, start dragging the point (or nearest
 * end of the curve) under it; in the dimension tool, start dragging a dimension out of the geometry under it.
 * True when the press is the sketch's: the view must not move with it.
 */
export function sketchDown(raw: Pt, tolerance: number, screenX?: number): boolean {
    const was = get();
    if (was.stage === 'draw' && was.tool === 'dimension' && !was.dimDraft && !dimensionPlacing(was)) {
        // A model edge or corner pressed on comes into the sketch first (see bringModelUnder).
        bringModelUnder(raw, tolerance);
    }
    const s = get();
    if (s.stage !== 'draw') {
        return false;
    }
    if (splineDown(raw, tolerance)) {
        return true;
    }
    if (s.tool === 'dimension') {
        // Ordinate and path length dimensions are placed by clicks only.
        // Shift takes an arc or circle by its edge, here as on a click: a press that moves drags the dimension out.
        const pick = s.dimDraft || s.dimSpecial ? null : nextDimensionPick(s, raw, tolerance, modifiers.shift);
        if (!pick) {
            return false;
        }
        // With picks waiting, this is the next one.
        const picks = s.picks.length && !s.picks.some((p) => p.id === pick.id) ? [...s.picks, pick] : [pick];
        if (!dimensionFromPicks(s.geometry, picks, raw, s.dimLock)) {
            return false;
        }
        set({ dimDrag: { picks, from: raw, slop: tolerance * 0.4 }, cursor: raw, hover: null });
        return true;
    }
    if (s.tool === 'trim' && s.editOptions.trimMode === 'power') {
        // Power trim: the press starts a stroke (not a camera orbit); a press without a drag stays a click.
        set({ trimStroke: { from: s.geometry, path: [raw], trimmed: 0, slop: tolerance * 0.4 } });
        return true;
    }
    const drawing = s.tool !== 'select';
    if (drawing && !idleDrawTool(s)) {
        return false;
    }
    const pick = pickAt(s.geometry, raw, tolerance);
    if (!pick) {
        // Select tool: on empty space the press starts a selection box (SolidWorks box and cross selection).
        return drawing ? false : moreDown(raw, tolerance) || boxStart(raw, tolerance, screenX);
    }
    if (pick.id === ORIGIN || pick.id.startsWith('axis-')) {
        // Nothing to drag, and the view stays put.
        return true;
    }
    // Ctrl-drag copies the entity (or the selection it is in), Shift-drag moves it (sketchMoreTools.ts).
    if (!drawing && (modifiers.ctrl || modifiers.shift) && dragCopyStart(raw, tolerance, pick.id, modifiers.ctrl)) {
        return true;
    }
    // A point moves alone; a line moves as a whole (both ends); an arc by its centre. A circle taken by its edge is
    // resized, and moved by its centre point (sketchCircleResize.ts).
    const curve = pick.type === 'curve' ? curveOf(s.geometry, pick.id) : null;
    if (curve?.kind === 'circle' && !blockDrag(s.geometry, pick.id, raw)) {
        set({ drag: { points: [], grab: raw, resize: curve.id, ...(drawing ? { slop: tolerance * 0.4 } : {}) }, dragFrom: s.geometry });
        return true;
    }
    // A block instance moves as one rigid body (sketchBlocks.ts).
    const rigid = blockDrag(s.geometry, pick.id, raw);
    // Detach segment on drag: an end shared with other curves comes away with the selected (else the newest) curve.
    const detached = pick.type === 'point' && s.settings.detachOnDrag && !rigid ? detachEnd(s.geometry, pick.id, s.selection) : null;
    const g = detached?.g ?? s.geometry;
    // Ellipses, splines, parabolas and conics move as a whole, by all their points.
    const ids = detached ? [detached.point] : pick.type === 'point' ? [pick.id]
        : curve?.kind === 'line' || isExtra(curve) ? curvePoints(curve!) : curve ? [curve.center] : [];
    const points = rigid?.points ?? ids.flatMap((id) => {
        const p = pointOf(g, id);
        return p && !p.fixed && id !== ORIGIN ? [{ id, from: [p.u, p.v] as Pt }] : [];
    });
    if (!points.length) {
        // Locked: it does not move, and the press is not a turn of the view either.
        return true;
    }
    // In a draw tool the press may be its click: nothing moves until the pointer has gone a few pixels.
    set({ geometry: g, drag: { points, grab: raw, ...(detached ? { detached: true } : {}), ...(drawing ? { slop: tolerance * 0.4 } : {}), ...(rigid ? { rigid: rigid.grabbed } : {}) }, dragFrom: s.geometry });
    return true;
}

/** The driving dimensions on these points or on curves built on them (what a drag of them would change). */
function releasedDimensions(g: SketchGeometry, points: string[]): Set<string> {
    const moving = new Set(points);
    for (const c of g.curves) {
        if (curvePoints(c).some((p) => moving.has(p))) {
            moving.add(c.id);
        }
    }
    return new Set(g.constraints.filter((c) => isDimension(c) && !c.driven && !c.suppressed && constraintRefs(c).some((r) => moving.has(r))).map((c) => c.id));
}

/** Splits an end point that several curves share: the selected curve (else the newest) gets a point of its own there. */
function detachEnd(g: SketchGeometry, point: string, selection: Selected[]): { g: SketchGeometry; point: string } | null {
    const users = g.curves.filter((c) => curvePoints(c).includes(point));
    const p = pointOf(g, point);
    if (users.length < 2 || !p || point === ORIGIN) {
        return null;
    }
    const chosen = users.find((c) => selection.some((x) => x.type === 'curve' && x.id === c.id)) ?? users[users.length - 1];
    if (curveCentreOf(chosen) === point) {
        return null;
    }
    const id = newId('p', g);
    const moved = mapCurvePoints(chosen, (x) => (x === point ? id : x));
    return {
        g: { ...g, points: [...g.points, { id, u: p.u, v: p.v }], curves: g.curves.map((c) => (c.id === chosen.id ? moved : c)) },
        point: id,
    };
}

const curveCentreOf = (c: SketchGeometry['curves'][number]): string | null => ('center' in c ? c.center : null);

export function sketchUp(mods: { shift?: boolean; ctrl?: boolean } = {}): void {
    if (splineUp()) {
        return;
    }
    if (moreUp(mods)) {
        return;
    }
    const s = get();
    if (s.trimStroke) {
        const { from, trimmed } = s.trimStroke;
        const after = s.geometry;
        // The whole stroke is one undo step; the trimmed sketch is solved and checked like any edit.
        set({ trimStroke: null, editPreview: [], geometry: from });
        if (trimmed && commit(after, { selection: [] })) {
            set({ message: `Trimmed ${trimmed} piece${trimmed === 1 ? '' : 's'}.` });
        }
        return;
    }
    if (s.drag && !s.drag.resize && s.settings.noSolveMove && noSolveDrop()) {
        return;
    }
    if (s.drag) {
        // A detached end that was not dragged anywhere joins again.
        if (s.drag.detached && s.dragFrom && !s.drag.moved) {
            set({ drag: null, dragFrom: null, geometry: s.dragFrom });
            return;
        }
        // One undo step for the whole drag, and none for a press that moved nothing.
        const moved = s.dragFrom && s.dragFrom !== s.geometry;
        set({ drag: null, dragFrom: null, ...(moved ? { geometry: refreshOffsets(s.geometry), undo: [...s.undo.slice(-80), s.dragFrom!], redo: [] } : {}) });
        if (moved) {
            settleStatus();
        }
    }
    if (s.dimDrag) {
        const { from, slop } = s.dimDrag;
        // Released where it was pressed: a plain click, which picks as usual.
        if (!s.cursor || dist(s.cursor, from) <= slop) {
            set({ dimDrag: null });
            return;
        }
        // Shift held at the release counts for the pick the press made.
        const byEdge = mods.shift ? s.dimDrag.picks.map((pick, i, all) => (i === all.length - 1 ? edgePick(s.geometry, pick) : pick)) : null;
        const picks = byEdge && dimensionFromPicks(s.geometry, byEdge, s.cursor, s.dimLock) ? byEdge : s.dimDrag.picks;
        set({ dimDrag: null, picks });
        placeDimension(picks, s.cursor);
    }
}

/** Moves a dimension's label. */
export function moveLabel(id: string, at: Pt): void {
    // An ordinate row or an angular running set moves together (unless its alignment was broken).
    set((s) => ({ labels: alignedLabels(s.geometry, s.labels, (c) => dimensionAnchor(s.geometry, c), id, at) }));
}

export function sketchClick(raw: Pt, tolerance: number, additive = false, ctrl = false): void {
    const s = get();
    if (s.dimDraft) {
        return;
    }
    if (viewPicker?.click(raw, tolerance)) {
        return;
    }
    if (splineClick()) {
        return;
    }
    // Shift: length snap while drawing; Ctrl: this click adds no automatic relations.
    modifiers.shift = additive;
    modifiers.ctrl = ctrl;
    if (s.tool === 'select' && pendingInsert) {
        insertAt(raw);
        return;
    }
    if (s.tool === 'select' && pendingReplace) {
        replaceAt(raw, tolerance);
        return;
    }
    const takes = modelEdgeUse(s);
    if (takes) {
        // A model edge (or an entity of another sketch) is copied in first, then the tool picks it as usual.
        bringModelUnder(raw, tolerance, takes);
    }
    if (moreClick(raw, tolerance)) {
        return;
    }
    if (s.tool === 'select') {
        // A model edge or corner, or an entity of another sketch, comes into the sketch and is selected.
        bringModelUnder(raw, tolerance);
        selectAt(raw, tolerance, additive);
        return;
    }
    if (s.tool === 'dimension') {
        dimensionClick(raw, tolerance, additive);
        return;
    }
    if (s.tool.startsWith('c:')) {
        constraintClick(s.tool.slice(2) as ConstraintTool, raw, tolerance);
        return;
    }
    if (isEditTool(s.tool)) {
        editClick(s.tool, raw, tolerance);
        return;
    }
    if (s.tool === 'xform') {
        xformClick(raw, tolerance, additive);
        return;
    }
    const snapped = snapAt(raw, tolerance);
    place(snapped.ref, snapped.kind);
}

/** Esc: the value input, the typed value, the entity in progress, the picks, the tool, then the selection. */
export function sketchEscape(): void {
    if (moreEscape() || splineEscape()) {
        return;
    }
    const s = get();
    cancelReplaceEntity();
    if (s.dimDraft) {
        set({ dimDraft: null });
    } else if (s.typed) {
        set({ typed: '' });
    } else if (s.draft.length) {
        set({ draft: [], chainStart: null });
    } else if (s.picks.length || s.offsetCurve || s.mirrorAbout || s.xform?.picks.length) {
        set((x) => ({ picks: [], trimPicks: [], offsetCurve: null, mirrorAbout: false, editPreview: [], editText: null, xform: x.xform && { ...x.xform, picks: [] } }));
    } else if (s.tool !== 'select') {
        set({ tool: 'select', message: null });
    } else if (s.selection.length) {
        set({ selection: [] });
    }
}
