// Drawing in the open sketch: placing lines, rectangles, slots, circles, arcs, polygons, conics and splines click by
// click, inserted points, and ending a chain.

import type { SketchGeometry } from '@jarvis/core';
import { AXIS_U, curveOf, pointOf, solveGeometry, solverReady } from '../solver';
import {
    addArc, addCircle, addConstraint, addLine, addPerimeterCircle, addPolygon, addRect, addRect3, addSlot, tangentAt,
    placePoint, toggleConstruction, type PointRef,
} from '../sketchGeometry';
import { addCentreArc, addCentreRect } from '../sketchEdit';
import { mergePoints } from '../sketchRepair';
import { dist, round, type Pt } from '../sketchMath';
import type { SnapKind } from '../snapping';
import { LINE_ARC_IDLE, finishDrawn, placeVariant, type DrawOptions } from '../sketchDrawVariants';
import { finishSpline, finishStyleSpline, insertControlVertex, insertSplinePoint, placeConic, type ConicTool, type PlaceResult } from '../sketchConics';
import { afterDrawn, zonedTangentArc } from '../sketchMoreTools';
import { withDrawnDimensions } from '../sketchDimTools';
import { quickSnapUsed } from '../sketchQuickSnaps';
import { openCurveForm } from './selection';
import { withInferred } from './snapping';
import { type DrawTool, type SketchTool, type SketcherState, get, set, commit, setTool } from './state';

/** Changes draw tool options (from the tool's form). */
export function setDrawOptions(patch: Partial<DrawOptions>): void {
    set((s) => ({ drawOptions: { ...s.drawOptions, ...patch, construction: { ...s.drawOptions.construction, ...patch.construction } } }));
}

/** A in the line tool: switches the next piece of the chain between a line and a tangent arc. */
export function toggleLineArc(): boolean {
    const s = get();
    const end = s.draft[0]?.point;
    if (s.tool !== 'line' || s.draft.length !== 1 || !end || !tangentAt(s.geometry, end)) {
        return false;
    }
    set({ lineArc: { arc: !s.lineArc.arc, phase: 'out' } });
    return true;
}

/** Adds a point to the entity in progress, completing it when it has enough. */
export function place(ref: PointRef, kind: SnapKind, typed?: number[]): void {
    const { tool, draft, sides, geometry: g, chainStart, drawOptions, lineArc, arcSweep } = get();
    const last = draft[draft.length - 1];
    if (last && dist(ref.at, last.at) < 1e-6) {
        return;
    }
    set({ lineArc: LINE_ARC_IDLE });
    // Every tool's result goes through the form options that apply to anything drawn (construction, rectangle lines).
    const commit = (next: SketchGeometry, patch: Partial<SketcherState> = {}) => commitDrawn(tool, g, next, patch);
    const variant = placeVariant({
        tool, g, draft, ref, kind, options: drawOptions, sides, sweep: arcSweep, typed, chainStart, lineArc: lineArc.arc,
    });
    if (variant) {
        if ('error' in variant) {
            set({ message: variant.error, typed: '' });
        } else if ('g' in variant) {
            commit(variant.g, { draft: variant.draft, chainStart: variant.chainStart, typed: '', arcSweep: 0 });
        } else {
            set({ draft: variant.draft, typed: '', arcSweep: 0, message: null });
        }
        return;
    }
    const lineDims = (next: SketchGeometry, line: string): SketchGeometry => {
        let out = next;
        if (typed?.[0] !== undefined) {
            out = addConstraint(out, { kind: 'length', line, value: Math.abs(typed[0]) }).g;
        }
        if (typed?.[1] !== undefined) {
            // The angle from +u to the line as drawn (from its start), 0-180 either side.
            const value = Math.abs(Math.atan2(Math.sin((typed[1] * Math.PI) / 180), Math.cos((typed[1] * Math.PI) / 180))) * 180 / Math.PI;
            out = addConstraint(out, { kind: 'angle', a: AXIS_U, b: line, value: round(value, 1e-6), reverseA: false, reverseB: false }).g;
        }
        return out;
    };
    switch (tool as DrawTool) {
        case 'point': {
            if (ref.point) {
                set({ message: 'There is a point there already.' });
                return;
            }
            commit(placePoint(g, ref).g, { typed: '' });
            return;
        }
        case 'line':
        case 'centerline': {
            if (!last) {
                set({ draft: [ref], typed: '', chainStart: null });
                return;
            }
            const infer = kind === 'horizontal' || kind === 'vertical' ? kind : null;
            const plain = addLine(g, last, ref, infer);
            const drawn = ref.infer ? { ...plain, g: withInferred(plain.g, plain.id, ref.infer) } : plain;
            // A centre line is construction geometry from the start.
            const r = tool === 'centerline' ? { ...drawn, g: toggleConstruction(drawn.g, [drawn.id]) } : drawn;
            const line = r.g.curves.find((c) => c.id === r.id);
            const start = chainStart ?? (line?.kind === 'line' ? line.a : null);
            const closes = draft.length > 0 && ref.point !== undefined && ref.point === chainStart;
            const end = r.g.points.find((p) => p.id === r.b)!;
            commit(lineDims(r.g, r.id), {
                draft: closes ? [] : [{ at: [end.u, end.v], point: r.b }],
                chainStart: closes ? null : start,
                typed: '',
            });
            return;
        }
        case 'rect': {
            if (!last) {
                set({ draft: [ref], typed: '' });
                return;
            }
            if (Math.abs(ref.at[0] - last.at[0]) < 1e-6 || Math.abs(ref.at[1] - last.at[1]) < 1e-6) {
                // Nothing drawn: no width or no height. The first corner stays for another try.
                set({ message: FLAT_RECT, typed: '' });
                return;
            }
            const r = addRect(g, last, ref);
            let out = r.g;
            if (typed?.length) {
                out = addConstraint(out, { kind: 'length', line: r.lines[0], value: Math.abs(typed[0]) }).g;
                out = addConstraint(out, { kind: 'length', line: r.lines[1], value: Math.abs(typed[1] ?? typed[0]) }).g;
            }
            commit(out, { draft: [], typed: '' });
            return;
        }
        case 'centerRect': {
            if (!last) {
                set({ draft: [ref], typed: '' });
                return;
            }
            if (Math.abs(ref.at[0] - last.at[0]) < 1e-6 || Math.abs(ref.at[1] - last.at[1]) < 1e-6) {
                // Nothing drawn: no width or no height. The first corner stays for another try.
                set({ message: FLAT_RECT, typed: '' });
                return;
            }
            const r = addCentreRect(g, last, ref);
            let out = r.g;
            if (typed?.length) {
                out = addConstraint(out, { kind: 'length', line: r.lines[0], value: Math.abs(typed[0]) }).g;
                out = addConstraint(out, { kind: 'length', line: r.lines[1], value: Math.abs(typed[1] ?? typed[0]) }).g;
            }
            commit(out, { draft: [], typed: '' });
            return;
        }
        case 'centerArc': {
            if (draft.length < 2) {
                set({ draft: [...draft, ref], typed: '', arcSweep: 0 });
                return;
            }
            if (dist(ref.at, draft[0].at) < 1e-6) {
                return;
            }
            const r = addCentreArc(g, draft[0], draft[1], ref.at, get().arcSweep >= 0);
            // The end joins what it snapped to.
            const arc = curveOf(r.g, r.id);
            const end = arc?.kind === 'arc' ? (arc.start === placedStart(r.g, arc, draft[1]) ? arc.end : arc.start) : null;
            const own = arc?.kind === 'arc' ? [arc.center, arc.start, arc.end] : [];
            const joins = end && !(ref.point && own.includes(ref.point));
            commit(joins ? attachPoint(r.g, end, ref) : r.g, { draft: [], typed: '', arcSweep: 0 });
            return;
        }
        case 'circle': {
            if (!last) {
                set({ draft: [ref], typed: '' });
                return;
            }
            const r = addCircle(g, last, round(dist(last.at, ref.at)));
            let out = typed?.length ? addConstraint(r.g, { kind: 'diameter', curve: r.id, value: Math.abs(typed[0]) }).g : r.g;
            // Sized on a point: the circle passes through it.
            if (!typed?.length && ref.point && ref.point !== r.center) {
                out = addConstraint(out, { kind: 'pointOnCurve', point: ref.point, curve: r.id }).g;
            }
            commit(out, { draft: [], typed: '' });
            return;
        }
        case 'polygon': {
            if (!last) {
                set({ draft: [ref], typed: '' });
                return;
            }
            const r = addPolygon(g, last, ref.at, sides);
            const out = typed?.length ? addConstraint(r.g, { kind: 'radius', curve: r.circle, value: Math.abs(typed[0]) }).g : r.g;
            commit(out, { draft: [], typed: '' });
            return;
        }
        case 'arc': {
            if (draft.length < 2) {
                set({ draft: [...draft, ref], typed: '' });
                return;
            }
            const r = addArc(g, draft[0], draft[1], ref.at);
            const out = typed?.length ? addConstraint(r.g, { kind: 'radius', curve: r.id, value: Math.abs(typed[0]) }).g : r.g;
            commit(out, { draft: [], typed: '' });
            return;
        }
        case 'tangentArc': {
            if (!last) {
                if (!ref.point || !tangentAt(g, ref.point)) {
                    set({ message: 'Start a tangent arc on the end of a line or arc.' });
                    return;
                }
                set({ draft: [ref], typed: '', message: null });
                return;
            }
            // Tangent or normal, forwards or back: the intent zone the pointer left the end point by.
            const r = zonedTangentArc(g, last.point!, ref);
            if ('error' in r) {
                set({ message: r.error });
                return;
            }
            // Goes on from the new end, tangent again, until Enter, Esc or a double-click.
            const end = r.g.points.find((p) => p.id === r.end)!;
            commit(r.g, { draft: [{ at: [end.u, end.v], point: r.end }], typed: '' });
            return;
        }
        case 'perimeterCircle': {
            if (draft.length < 2) {
                set({ draft: [...draft, ref], typed: '' });
                return;
            }
            const r = addPerimeterCircle(g, [...draft, ref]);
            if (!r) {
                set({ message: 'Those three points are in a line; no circle passes through them.' });
                return;
            }
            commit(r.g, { draft: [], typed: '' });
            return;
        }
        case 'rect3': {
            if (draft.length < 2) {
                set({ draft: [...draft, ref], typed: '' });
                return;
            }
            const r = addRect3(g, draft[0], draft[1], ref.at);
            if (r) {
                commit(r.g, { draft: [], typed: '' });
            } else {
                set({ message: 'The rectangle would have no width: click the last corner off the line of the first side.', typed: '' });
            }
            return;
        }
        case 'slot': {
            if (draft.length < 2) {
                set({ draft: [...draft, ref], typed: '' });
                return;
            }
            const [a, b] = draft;
            const radius = typed?.length ? Math.abs(typed[0]) / 2 : Math.max(0.1, lineDistance(ref.at, a.at, b.at));
            const r = addSlot(g, a, b, round(radius));
            const out = typed?.length ? addConstraint(r.g, { kind: 'radius', curve: r.arcs[0], value: radius }).g : r.g;
            commit(out, { draft: [], typed: '' });
            return;
        }
        case 'ellipse':
        case 'partialEllipse':
        case 'spline':
        case 'styleSpline':
        case 'parabola':
        case 'conic': {
            if (draft.length === 1 && (tool === 'ellipse' || tool === 'partialEllipse')) {
                typedRadius1 = typed?.[0] !== undefined ? Math.abs(typed[0]) : null;
            }
            const r = placeConic(tool as ConicTool, g, draft, ref, get().arcSweep);
            if (tool === 'partialEllipse' && 'draft' in r && r.draft.length === 3) {
                set({ arcSweep: 0 });
            }
            const radius2 = (tool === 'ellipse' || tool === 'partialEllipse') && 'g' in r && typed?.[0] !== undefined ? Math.abs(typed[0]) : null;
            placedConic(tool as ConicTool, r, radius2);
            return;
        }
    }
}

/**
 * Sets a curve's points (as far as its relations let them go) and its own values, from its PropertyManager. Returns
 * an error to show, or null.
 */
export function editCurve(id: string, targets: { point: string; u: number; v: number }[], patch: Record<string, unknown> = {}): string | null {
    const s = get();
    const g: SketchGeometry = { ...s.geometry, curves: s.geometry.curves.map((c) => (c.id === id ? { ...c, ...patch } as typeof c : c)) };
    const moving = targets.filter((t) => {
        const p = pointOf(g, t.point);
        return p && Math.hypot(p.u - t.u, p.v - t.v) > 1e-12;
    });
    if (!moving.length) {
        return commit(g) ? null : get().message;
    }
    if (!solverReady()) {
        return 'The solver is still loading; try again in a moment.';
    }
    const r = solveGeometry(g, { targets: moving });
    const miss = r.ok ? Math.max(...moving.map((t) => {
        const p = pointOf(r.geometry, t.point);
        return p ? Math.hypot(p.u - t.u, p.v - t.v) : 0;
    })) : Infinity;
    if (miss > 1e-6) {
        return 'Its relations and dimensions do not let it go there; change or delete them first.';
    }
    return commit(r.geometry) ? null : get().message;
}

/** Makes `next` the sketch (solved and checked as any edit); returns an error to show, or null. */
export function replaceGeometry(next: SketchGeometry): string | null {
    return commit(next) ? null : get().message ?? 'Not applied.';
}

/** Insert Spline Point / Insert Control Vertex: the curve the next click in the view adds a point to. */
export let pendingInsert: string | null = null;

/** Starts Insert Spline Point (a spline) or Insert Control Vertex (a style spline): the next click adds the point. */
export function startInsertPoint(curveId: string): void {
    const c = curveOf(get().geometry, curveId);
    if (c?.kind !== 'spline' && c?.kind !== 'styleSpline') {
        set({ message: 'Select a spline or a style spline first.' });
        return;
    }
    setTool('select');
    pendingInsert = curveId;
    set({ message: c.kind === 'spline' ? 'Click on the spline where the new spline point goes.' : 'Click on the control polygon where the new control vertex goes.' });
}

export function insertAt(raw: Pt): void {
    const id = pendingInsert!;
    pendingInsert = null;
    const g = get().geometry;
    const c = curveOf(g, id);
    const r = c?.kind === 'styleSpline' ? insertControlVertex(g, id, raw) : insertSplinePoint(g, id, raw);
    if ('error' in r) {
        set({ message: r.error });
        return;
    }
    if (commit(r.g, { selection: [{ type: 'point', id: r.point }] })) {
        set({ message: null });
    }
}

/** Radius 1 typed for the ellipse in progress, dimensioned when the ellipse is made. */

let typedRadius1: number | null = null;

/** Takes the result of a click of the ellipse, spline, parabola or conic tools. */
function placedConic(tool: ConicTool, r: PlaceResult, radius2: number | null = null): void {
    if ('message' in r) {
        set({ message: r.message });
        return;
    }
    if ('draft' in r) {
        set({ draft: r.draft, typed: '', message: null });
        return;
    }
    let out = r.g;
    const curve = curveOf(out, r.id);
    if ((curve?.kind === 'ellipse' || curve?.kind === 'ellipseArc')) {
        // Typed radii become driving dimensions, from the centre to each axis end.
        if (typedRadius1 !== null) {
            out = addConstraint(out, { kind: 'distance', a: curve.center, b: curve.major, value: typedRadius1 }).g;
        }
        if (radius2 !== null) {
            out = addConstraint(out, { kind: 'distance', a: curve.center, b: curve.minor, value: radius2 }).g;
        }
    }
    typedRadius1 = null;
    // With dynamic mirror on, the curve gets its mirror image (as lines and arcs do).
    out = afterDrawn(get().geometry, out);
    if (commit(out, { draft: [], typed: '', arcSweep: 0, selection: [{ type: 'curve', id: r.id }] })) {
        set({ message: null });
        openCurveForm(get().geometry, r.id);
    }
}

const FLAT_RECT = 'A rectangle needs a width and a height: click the second corner away from the first, not level with it or straight above it.';

function commitDrawn(tool: SketchTool, before: SketchGeometry, next: SketchGeometry, patch: Partial<SketcherState>): boolean {
    // With dynamic mirror on, what was drawn gets its mirror image; its dimensions are driven where they must be.
    const ok = commit(withDrawnDimensions(before, afterDrawn(before, finishDrawn(tool, before, next, get().drawOptions))), patch);
    if (ok) {
        quickSnapUsed();
    }
    return ok;
}

/** The id the arc's start point got from its draft ref (the start click). */
function placedStart(g: SketchGeometry, arc: Extract<SketchGeometry['curves'][number], { kind: 'arc' }>, start: PointRef): string {
    const near = (id: string) => {
        const p = pointOf(g, id);
        return p ? dist([p.u, p.v], start.at) : Infinity;
    };
    return near(arc.start) <= near(arc.end) ? arc.start : arc.end;
}

/**
 * Joins a newly drawn point to what the click snapped to: an existing point (they become one), a curve it lies on,
 * or the middle of a line.
 */
function attachPoint(g: SketchGeometry, id: string, ref: PointRef): SketchGeometry {
    if (ref.point) {
        return ref.point === id ? g : mergePoints(g, ref.point, id);
    }
    let out = g;
    if (ref.midOf) {
        out = addConstraint(out, { kind: 'midpoint', point: id, line: ref.midOf }).g;
    }
    for (const curve of ref.onCurves ?? []) {
        out = addConstraint(out, { kind: 'pointOnCurve', point: id, curve }).g;
    }
    return out;
}

function lineDistance(p: Pt, a: Pt, b: Pt): number {
    const length = dist(a, b);
    if (length === 0) {
        return dist(p, a);
    }
    return Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / length;
}

/** Ends a line chain (double-click). */
export function endChain(): void {
    const s = get();
    if (s.tool === 'spline' && s.draft.length) {
        // Double-click or Enter ends the spline.
        placedConic('spline', finishSpline(s.geometry, s.draft));
        return;
    }
    if (s.tool === 'styleSpline' && s.draft.length) {
        placedConic('styleSpline', finishStyleSpline(s.geometry, s.draft));
        return;
    }
    set({ draft: [], chainStart: null, typed: '' });
}
