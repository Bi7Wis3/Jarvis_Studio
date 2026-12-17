// The edit tools of the open sketch: trim, extend, split, fillet, chamfer, offset and mirror, from their forms' options
// to the clicks that apply them.

import type { SketchGeometry } from '@jarvis/core';
import { AXIS_U, AXIS_V, curveOf, curveRadius } from '../solver';
import { curveAt, evaluate, geometryEntities, type Pick } from '../sketchGeometry';
import {
    curvePoints, extendAt, mirrorCurves, notForCurve, offsetEntities, offsetPreview, sideDistance, trimAt,
    type OffsetOptions,
} from '../sketchEdit';
import { trimBetween, trimCorner, trimmable } from '../sketchTrim';
import { secondSplitPrompt } from '../sketchCut';
import { splitSpot, splitThrough } from '../sketchSplit';
import { chamferSides, filletCornerAt, filletCornerOf, filletSides, notePick, pickPosition, type ChamferOptions, type FilletCorner } from '../sketchFillet';
import { dist, round, type NewEntity, type Pt } from '../sketchMath';
import { cutRefusal } from '../sketchItems';
import { type EditTool, type EditOptions, type SketcherState, get, set, commit, setTool } from './state';

/** An edit tool's form opened: the tool starts from the current selection where it can use it (pre-selection). */
export function startEditTool(tool: EditTool): void {
    sizeErrors = [];
    const selected = get().selection;
    setTool(tool);
    const curves = selected.filter((x): x is Pick => x.type === 'curve');
    if (tool === 'offset' && curves.length) {
        set({ offsetCurve: curves[0].id, picks: curves });
    }
    if (tool === 'fillet' || tool === 'chamfer') {
        // Selected corner points, or two selected curves, are filleted with OK.
        const used = new Set(get().geometry.curves.flatMap(curvePoints));
        const corners = selected.filter((x): x is Pick => x.type === 'point' && used.has(x.id));
        set({ picks: [...corners, ...curves.slice(0, 2)] });
    }
    if (tool === 'mirror') {
        set({ picks: curves });
    }
}

/**
 * The edit tool form's OK: applies what is waiting (an offset, the selected corners, a mirror) and returns an error
 * to show, or null to close the form.
 */
export function finishEditTool(tool: EditTool): string | null {
    const s = get();
    if ((tool === 'offset' || tool === 'fillet' || tool === 'chamfer') && sizeErrors.length && (tool !== 'offset' || s.offsetCurve)) {
        set({ message: sizeErrors[0] });
        return sizeErrors[0];
    }
    if (tool === 'offset' && s.offsetCurve) {
        // The form's distance, on the side the pointer was last (left of the chain without one), Reverse flips it.
        const side = s.cursor ? Math.sign(sideDistance(s.geometry, s.offsetCurve, s.cursor, offsetAllowed(s))) || 1 : 1;
        const o = s.editOptions;
        applyOffset(side * (o.offsetReverse ? -1 : 1) * Math.abs(o.offsetDistance));
        return get().offsetCurve ? get().message ?? 'The offset could not be applied.' : null;
    }
    if (tool === 'fillet' || tool === 'chamfer') {
        const size = tool === 'fillet' ? s.filletRadius : s.chamferDistance;
        const points = s.picks.filter((p) => p.type === 'point').map((p) => p.id);
        const curves = s.picks.filter((p) => p.type === 'curve').map((p) => p.id);
        const errors: string[] = [];
        for (const id of points) {
            const corner = filletCornerAt(get().geometry, id);
            if ('error' in corner) {
                errors.push(corner.error);
            } else if (!applyCorner(tool, corner, size)) {
                errors.push(get().message ?? 'Not applied.');
            }
        }
        if (curves.length === 2) {
            const corner = filletCornerOf(get().geometry, curves[0], curves[1]);
            if ('error' in corner) {
                errors.push(corner.error);
            } else if (!applyCorner(tool, corner, size)) {
                errors.push(get().message ?? 'Not applied.');
            }
        }
        set({ picks: [] });
        return errors.length ? errors[0] : null;
    }
    return null;
}

/** What is wrong with the open edit form's sizes (a radius or distance of 0 or below, or not a number); empty: fine. */
let sizeErrors: string[] = [];

/** The edit form says which of its sizes cannot be used: fillet, chamfer and offset do nothing until they can. */
export function setSizeErrors(errors: string[]): void {
    const was = sizeErrors;
    sizeErrors = errors;
    if (errors.length) {
        set({ message: errors[0] });
    } else if (was.includes(get().message ?? '')) {
        set({ message: null });
    }
}

/** Changes edit tool options (from the tool's form). */
export function setEditOptions(patch: Partial<EditOptions> & { filletRadius?: number; chamferDistance?: number }): void {
    const { filletRadius, chamferDistance, ...options } = patch;
    set((s) => ({
        editOptions: { ...s.editOptions, ...options },
        trimPicks: patch.trimMode ? [] : s.trimPicks,
        picks: patch.trimMode ? [] : s.picks,
        ...(filletRadius && filletRadius > 0 ? { filletRadius } : {}),
        ...(chamferDistance && chamferDistance > 0 ? { chamferDistance } : {}),
    }));
}

// ---- Editing: trim, extend, fillet, chamfer, offset, mirror ---------------------------------------------

const isAxis = (id: string) => id === AXIS_U || id === AXIS_V;

/** A drawn curve under the cursor (not an axis). */
function drawnCurveAt(g: SketchGeometry, raw: Pt, tolerance: number): Pick | null {
    const pick = curveAt(g, raw, tolerance);
    return pick && !isAxis(pick.id) ? pick : null;
}

/** Fillet and chamfer: a point that curves use (the origin only when it is one), else a drawn curve. */
function cornerPick(g: SketchGeometry, raw: Pt, tolerance: number): Pick | null {
    const used = new Set(g.curves.flatMap(curvePoints));
    let best: { id: string; d: number } | null = null;
    for (const p of g.points) {
        const d = dist(raw, [p.u, p.v]);
        if (used.has(p.id) && d < tolerance * 1.2 && (!best || d < best.d)) {
            best = { id: p.id, d };
        }
    }
    return best ? { type: 'point', id: best.id } : drawnCurveAt(g, raw, tolerance);
}

/** The curves being offset: the picked one(s). */
function offsetIds(s: SketcherState): string[] {
    const ids = s.picks.filter((p) => p.type === 'curve').map((p) => p.id);
    return s.offsetCurve && !ids.includes(s.offsetCurve) ? [s.offsetCurve, ...ids] : ids;
}

/** With Select chain off, the chain only runs through the picked curves. */
export function offsetAllowed(s: SketcherState): ReadonlySet<string> | undefined {
    return s.editOptions.offsetChain ? undefined : new Set(offsetIds(s));
}

/** The offset's options from the form, at signed distance d. */
function offsetOptions(s: SketcherState, d: number): OffsetOptions {
    const o = s.editOptions;
    return {
        distance: d, chain: o.offsetChain, both: o.offsetBoth, cap: o.offsetCap, dimension: o.offsetDimension,
        baseConstruction: o.offsetBaseConstruction, offsetConstruction: o.offsetConstruction,
    };
}

/** Offset distance for the cursor: the typed value on the cursor's side, else the cursor's own distance. */
function offsetDistance(s: SketcherState, raw: Pt): number {
    const d = s.offsetCurve ? sideDistance(s.geometry, s.offsetCurve, raw, offsetAllowed(s)) : 0;
    const typed = s.typed ? evaluate(s.typed) : null;
    return typed !== null ? (Math.sign(d) || 1) * Math.abs(typed) : round(d, 0.01);
}

/** What the edit tool would do at the cursor: the highlight, the preview and the note. */
export function editHover(s: SketcherState, raw: Pt, tolerance: number): Partial<SketcherState> {
    const g = s.geometry;
    switch (s.tool) {
        case 'trim':
        case 'extend': {
            const pick = drawnCurveAt(g, raw, tolerance);
            const o = s.editOptions;
            if (s.tool === 'trim' && o.trimMode !== 'power' && o.trimMode !== 'closest') {
                return { hover: pick, editPreview: [], editText: null };
            }
            if (s.tool === 'trim' && pick && !trimmable(g, pick.id, { ignoreConstruction: o.trimIgnoreConstruction })) {
                return { hover: null, editPreview: [], editText: null };
            }
            const plan = pick && (s.tool === 'trim' ? trimAt(g, pick.id, raw, { construction: o.trimConstruction }) : extendAt(g, pick.id, raw));
            const shown = plan ? ('removed' in plan ? plan.removed : plan.added) : null;
            return { hover: null, editPreview: shown ? [shown] : [], editText: null };
        }
        case 'fillet':
        case 'chamfer': {
            const size = s.tool === 'fillet' ? `R${round(s.filletRadius)}` : `${round(s.chamferDistance)}`;
            const pick = cornerPick(g, raw, tolerance);
            // A corner under the pointer: the fillet or chamfer it would get.
            let preview: NewEntity[] = [];
            const corner = pick?.type === 'point' ? filletCornerAt(g, pick.id) : null;
            if (corner && !('error' in corner)) {
                const typed = s.typed ? evaluate(s.typed) : null;
                const r = s.tool === 'fillet'
                    ? filletSides(g, corner, Math.abs(typed ?? s.filletRadius), { keepCorners: s.editOptions.filletKeepCorners })
                    : chamferSides(g, corner, chamferOptions(s, Math.abs(typed ?? s.chamferDistance)));
                if (!('error' in r)) {
                    const old = new Set(g.curves.map((c) => c.id));
                    preview = geometryEntities(r.g, false).filter((e) => !old.has(e.id)) as NewEntity[];
                }
            }
            return { hover: pick, editPreview: preview, editText: s.typed ? null : size };
        }
        case 'offset': {
            if (s.offsetCurve) {
                const d = offsetDistance(s, raw);
                return { hover: null, editPreview: offsetPreview(g, offsetIds(s), offsetOptions(s, d)), editText: s.typed ? null : `${round(Math.abs(d), 0.01)}` };
            }
            return { hover: drawnCurveAt(g, raw, tolerance), editPreview: [], editText: null };
        }
        case 'mirror':
            return { hover: curveAt(g, raw, tolerance), editPreview: [], editText: null };
        case 'split': {
            const hover = drawnCurveAt(g, raw, tolerance);
            const spot = hover && splitSpot(g, hover.id, raw, tolerance);
            // At a crossing the cursor snaps to it: everything that crosses there splits.
            return { hover, editPreview: [], editText: null, ...(spot?.crossing ? { cursor: spot.at, snapKind: 'intersection' as const } : {}) };
        }
        default:
            return {};
    }
}

export function editClick(tool: EditTool, raw: Pt, tolerance: number): void {
    const s = get();
    const g = s.geometry;
    switch (tool) {
        case 'trim':
        case 'extend': {
            const pick = drawnCurveAt(g, raw, tolerance);
            if (!pick) {
                return;
            }
            const name = tool === 'trim' ? 'Trim' : 'Extend';
            const refused = notForCurve(name, curveOf(g, pick.id)) ?? cutRefusal(g, pick.id, name);
            if (refused) {
                set({ message: refused });
                return;
            }
            const o = s.editOptions;
            if (tool === 'trim' && o.trimMode !== 'power' && o.trimMode !== 'closest') {
                trimPickClick(pick.id, raw);
                return;
            }
            if (tool === 'trim' && !trimmable(g, pick.id, { ignoreConstruction: o.trimIgnoreConstruction })) {
                set({ message: 'Construction geometry is not trimmed (Ignore trimming of construction geometry is on).' });
                return;
            }
            const plan = tool === 'trim' ? trimAt(g, pick.id, raw, { construction: o.trimConstruction }) : extendAt(g, pick.id, raw);
            if (!plan) {
                set({ message: tool === 'trim' ? 'Nothing to trim there: a circle, ellipse or closed spline needs two crossings.'
                    : 'Nothing to extend to: the end must be free and point at another curve.' });
                return;
            }
            if (commit(plan.g, { editPreview: [], selection: [] }) && 'dropped' in plan && plan.dropped) {
                set({ message: `Extended; removed ${plan.dropped} relation${plan.dropped === 1 ? '' : 's'} that held the end or the line's length.` });
            }
            return;
        }
        case 'fillet':
        case 'chamfer': {
            const typed = s.typed ? evaluate(s.typed) : null;
            const size = Math.abs(typed ?? (tool === 'fillet' ? s.filletRadius : s.chamferDistance));
            const pick = cornerPick(g, raw, tolerance);
            if (!pick) {
                return;
            }
            if (typed === null && sizeErrors.length) {
                set({ picks: [], message: sizeErrors[0] });
                return;
            }
            if (!(size > 0)) {
                set({ picks: [], message: tool === 'fillet' ? 'The radius must be above zero.' : 'The distance must be above zero.' });
                return;
            }
            let corner: ReturnType<typeof filletCornerAt>;
            if (pick.type === 'point') {
                corner = filletCornerAt(g, pick.id);
            } else {
                const first = s.picks.find((p) => p.type === 'curve' && p.id !== pick.id);
                if (!first) {
                    notePick(pick.id, raw);
                    set({ picks: [pick], message: null });
                    return;
                }
                corner = filletCornerOf(g, first.id, pick.id, [pickPosition(first.id), raw]);
            }
            if ('error' in corner) {
                set({ picks: [], message: corner.error });
                return;
            }
            applyCorner(tool, corner, size);
            return;
        }
        case 'offset': {
            if (!s.offsetCurve) {
                const pick = drawnCurveAt(g, raw, tolerance);
                if (pick) {
                    set({ offsetCurve: pick.id, picks: [pick], hover: null, message: null });
                    set(editHover(get(), raw, tolerance));
                }
                return;
            }
            applyOffset(offsetDistance(s, raw));
            return;
        }
        case 'split': {
            const pick = drawnCurveAt(g, raw, tolerance);
            if (!pick) {
                return;
            }
            const refused = cutRefusal(g, pick.id, 'Split') ?? notForCurve('Split', curveOf(g, pick.id));
            if (refused) {
                set({ message: refused });
                return;
            }
            const r = splitThrough(g, pick.id, splitSpot(g, pick.id, raw, tolerance), s.trimPicks);
            if ('error' in r) {
                set({ message: r.error });
                return;
            }
            // Closed curves here (a circle, an ellipse, a closed spline) wait for their second split point.
            const waiting = {
                trimPicks: r.waiting, picks: r.waiting.map((w): Pick => ({ type: 'curve', id: w.id })),
            };
            const prompt = r.waiting.length ? secondSplitPrompt(curveOf(g, r.waiting[0].id)) : null;
            if (!r.point) {
                set({ ...waiting, message: prompt });
                return;
            }
            if (commit(r.g, { ...waiting, selection: [{ type: 'point', id: r.point }] })) {
                const done = r.split.length > 1 ? `Split ${r.split.length} curves where they cross, at one shared point` : 'Split';
                const removed = r.dropped ? `; removed ${r.dropped} relation${r.dropped === 1 ? '' : 's'} on the whole line (its length, middle or equal length)` : '';
                set({ message: `${done}${removed}.${prompt ? ` ${prompt}` : ''}` });
            }
            return;
        }
        case 'mirror': {
            const pick = curveAt(g, raw, tolerance);
            if (!pick) {
                return;
            }
            const objects = s.picks.map((p) => p.id);
            const curve = curveOf(g, pick.id);
            const line = isAxis(pick.id) || curve?.kind === 'line';
            // An axis or a centre line is the mirror line straight away; any line once Enter was pressed.
            const about = objects.length > 0 && line && !objects.includes(pick.id) && (s.mirrorAbout || isAxis(pick.id) || !!curve?.construction);
            if (about) {
                const r = mirrorCurves(g, objects, pick.id, s.editOptions.mirrorCopy);
                if ('error' in r) {
                    set({ message: r.error });
                    return;
                }
                if (commit(r.g, { picks: [], mirrorAbout: false, hover: null, selection: [] }) && r.dropped) {
                    set({ message: `Mirrored; removed ${r.dropped} relation${r.dropped === 1 ? '' : 's'} of the originals to the rest of the sketch.` });
                }
                return;
            }
            if (s.mirrorAbout) {
                set({ message: 'Pick a line or an axis to mirror about.' });
                return;
            }
            if (isAxis(pick.id)) {
                set({ message: 'Pick the curves to mirror first.' });
                return;
            }
            set({ picks: objects.includes(pick.id) ? s.picks.filter((p) => p.id !== pick.id) : [...s.picks, pick], message: null });
            return;
        }
    }
}

/** The chamfer's options from the form, with Distance 1 = `size`. */
function chamferOptions(s: SketcherState, size: number): ChamferOptions {
    const o = s.editOptions;
    return o.chamferType === 'angle' ? { type: 'angle', distance: size, angle: o.chamferAngle }
        : { type: 'distance', distance: size, ...(o.chamferEqual ? {} : { distance2: o.chamferDistance2 }) };
}

/** Fillets or chamfers one corner; says what happened to the corner's relations. False when it could not. */
function applyCorner(tool: 'fillet' | 'chamfer', corner: FilletCorner, size: number): boolean {
    const s = get();
    const o = s.editOptions;
    if (tool === 'chamfer') {
        const r = chamferSides(s.geometry, corner, chamferOptions(s, size));
        if ('error' in r) {
            set({ picks: [], message: r.error });
            return false;
        }
        return commit(r.g, { picks: [], typed: '', hover: null, selection: [], editPreview: [], chamferDistance: size });
    }
    // Dimension each fillet off: the first fillet of this session gets the radius, later ones are equal to it.
    const first = !o.filletDimensionEach && s.filletFirst && curveOf(s.geometry, s.filletFirst) && Math.abs((curveRadius(s.geometry, s.filletFirst) ?? 0) - size) < 1e-6
        ? s.filletFirst : null;
    const r = filletSides(s.geometry, corner, size, { keepCorners: o.filletKeepCorners, equalTo: first });
    if ('error' in r) {
        set({ picks: [], message: r.error });
        return false;
    }
    if (!commit(r.g, { picks: [], typed: '', hover: null, selection: [], editPreview: [], filletRadius: size, filletFirst: first ?? r.arc })) {
        return false;
    }
    if (r.dropped) {
        set({ message: `Filleted; removed ${r.dropped} relation${r.dropped === 1 ? '' : 's'} or dimension${r.dropped === 1 ? '' : 's'} on the corner (Keep constrained corners is off).` });
    } else if (r.kept) {
        set({ message: 'Filleted; the corner stays as a point with its relations and dimensions.' });
    }
    return true;
}

/** Trim corner, inside and outside: clicks pick the lines or boundaries, then (inside / outside) the curves to trim. */
function trimPickClick(id: string, at: Pt): void {
    const s = get();
    const o = s.editOptions;
    const picks = s.trimPicks;
    const settings = { construction: o.trimConstruction, ignoreConstruction: o.trimIgnoreConstruction };
    if (o.trimMode === 'corner') {
        if (!picks.length || picks[0].id === id) {
            set({ trimPicks: [{ id, at }], picks: [{ type: 'curve', id }], message: null });
            return;
        }
        const r = trimCorner(s.geometry, picks[0], { id, at });
        if ('error' in r) {
            set({ trimPicks: [], picks: [], message: r.error });
            return;
        }
        commit(r.g, { trimPicks: [], picks: [], selection: [], editPreview: [] });
        return;
    }
    if (picks.length < 2) {
        if (picks.some((p) => p.id === id)) {
            return;
        }
        const next = [...picks, { id, at }];
        set({ trimPicks: next, picks: next.map((p) => ({ type: 'curve' as const, id: p.id })), message: null });
        return;
    }
    if (!trimmable(s.geometry, id, settings)) {
        set({ message: 'Construction geometry is not trimmed (Ignore trimming of construction geometry is on).' });
        return;
    }
    const r = trimBetween(s.geometry, id, [picks[0].id, picks[1].id], o.trimMode === 'inside' ? 'inside' : 'outside', settings);
    if ('error' in r) {
        set({ message: r.error });
        return;
    }
    // The boundaries stay picked for the next curve.
    commit(r.g, { selection: [], editPreview: [] });
}

export function applyOffset(d: number): void {
    const s = get();
    if (!s.offsetCurve) {
        return;
    }
    const r = offsetEntities(s.geometry, offsetIds(s), offsetOptions(s, d));
    if ('error' in r) {
        set({ typed: '', message: r.error });
        return;
    }
    commit(r.g, { offsetCurve: null, picks: [], typed: '', editPreview: [], editText: null, selection: [] });
}

/** Enter in an edit tool: mirror moves on from picking curves to picking the line. False when it has no use for it. */
export function sketchEnter(): boolean {
    const s = get();
    if (s.tool === 'mirror' && s.picks.length && !s.mirrorAbout) {
        set({ mirrorAbout: true, message: null });
        return true;
    }
    return false;
}
