// Sketch patterns, and Move, Copy, Rotate, Scale and Stretch of the selected entities, with their picks and previews in
// the view.

import type { SketchGeometry } from '@jarvis/core';
import { ORIGIN, curveOf, pointOf, solveGeometry, solverReady } from '../solver';
import { geometryEntities } from '../sketchGeometry';
import { curvePoints, transformEntities, transformPoint, type Transform } from '../sketchEdit';
import { circularSketchPattern, linearSketchPattern, type CircularPatternOptions, type LinearPatternOptions } from '../sketchPattern';
import { dist, type NewEntity, type Pt } from '../sketchMath';
import { transformWithItems } from '../sketchItemTransform';
import { selectAt } from './selection';
import { snapAt } from './snapping';
import { type TransformKind, type Selected, type SketcherState, get, set, commit, setTool } from './state';

/** The selected curves, for the patterns. */
function selectedCurves(): string[] {
    return get().selection.filter((x) => x.type === 'curve').map((x) => x.id);
}

/** Where a circular pattern turns about by default: the selected point, else the origin. */
export function patternCentre(): Pt {
    const s = get();
    const point = s.selection.find((x) => x.type === 'point');
    const p = point && pointOf(s.geometry, point.id);
    return p ? [p.u, p.v] : [0, 0];
}

/** A circular pattern's centre: the selected point when it is there, else the position. */
function centreRef(centre: Pt): string | Pt {
    const s = get();
    const point = s.selection.find((x) => x.type === 'point' && pointOf(s.geometry, x.id) && dist(centre, [pointOf(s.geometry, x.id)!.u, pointOf(s.geometry, x.id)!.v]) < 1e-6);
    return point ? point.id : centre;
}

function patternOf(kind: 'linear' | 'circular', o: LinearPatternOptions | (Omit<CircularPatternOptions, 'centre'> & { centre: Pt })) {
    const g = get().geometry;
    return kind === 'linear' ? linearSketchPattern(g, selectedCurves(), o as LinearPatternOptions)
        : circularSketchPattern(g, selectedCurves(), { ...(o as CircularPatternOptions), centre: centreRef((o as { centre: Pt }).centre) });
}

/** Linear sketch pattern of the selected curves, tied to them. Returns an error to show, or null. */
export function linearPatternSelected(o: LinearPatternOptions): string | null {
    const r = patternOf('linear', o);
    if ('error' in r) {
        return r.error;
    }
    return commit(r.g, { selection: [], editPreview: [] }) ? null : get().message;
}

/** Circular sketch pattern of the selected curves about `centre`, tied to them. Returns an error to show, or null. */
export function circularPatternSelected(o: Omit<CircularPatternOptions, 'centre'> & { centre: Pt }): string | null {
    const r = patternOf('circular', o);
    if ('error' in r) {
        return r.error;
    }
    return commit(r.g, { selection: [], editPreview: [] }) ? null : get().message;
}

/** Shows the instances a pattern form would make (empty options clear it). */
export function previewPattern(kind: 'linear' | 'circular', o: LinearPatternOptions | (Omit<CircularPatternOptions, 'centre'> & { centre: Pt }) | null): void {
    const r = o ? patternOf(kind, o) : null;
    if (!r || 'error' in r) {
        set({ editPreview: [] });
        return;
    }
    const made = new Set(r.created);
    set({ editPreview: geometryEntities(r.g).filter((e) => made.has(e.id)) as NewEntity[] });
}

// ---- Move, copy, rotate, scale ----------------------------------------------------------------------------

/** The selected curves and points (not relations). */
function selectedGeometry(): string[] {
    return get().selection.filter((x) => x.type !== 'constraint').map((x) => x.id);
}

/** While the Move, Copy, Rotate or Scale form is open, clicks in the view pick points for it. */
export function startTransformPick(kind: TransformKind): void {
    setTool('xform');
    set({ xform: { kind, picks: [] } });
}

/** The form closed: back to selecting. */
export function stopTransformPick(): void {
    // Keep the status line: it says what the form just did.
    const { message } = get();
    if (get().tool === 'xform') {
        setTool('select');
    }
    set({ xform: null, editPreview: [], message });
}

/** Forgets the points picked so far (after the form used them). */
export function clearTransformPicks(): void {
    set((s) => ({ xform: s.xform && { ...s.xform, picks: [] }, editPreview: [] }));
}

/** A click while picking: with nothing selected yet, or with Shift, it selects; else it picks a (snapped) point. */
export function xformClick(raw: Pt, tolerance: number, additive: boolean): void {
    const s = get();
    if (additive || !selectedGeometry().length || !s.xform) {
        selectAt(raw, tolerance, additive);
        return;
    }
    const p = snapAt(raw, tolerance).p;
    set({ xform: { ...s.xform, picks: [...s.xform.picks, p] } });
}

/** Moving or copying by two points: the selection drawn at the cursor once the first point is picked. */
export function xformPreview(s: SketcherState, cursor: Pt): NewEntity[] {
    const from = s.xform?.picks[0];
    if (!from || (s.xform?.kind !== 'move' && s.xform?.kind !== 'copy' && s.xform?.kind !== 'stretch')) {
        return [];
    }
    const t: Transform = { kind: 'move', by: [cursor[0] - from[0], cursor[1] - from[1]] };
    const ids = new Set(selectedGeometry());
    const q = (p: Pt) => transformPoint(t, p);
    return geometryEntities(s.geometry).filter((e) => ids.has(e.id)).flatMap((e): NewEntity[] => {
        switch (e.kind) {
            case 'line':
                return [{ kind: 'line', a: q(e.a), b: q(e.b) }];
            case 'arc':
                return [{ kind: 'arc', a: q(e.a), b: q(e.b), m: q(e.m) }];
            case 'circle':
                return [{ kind: 'circle', c: q(e.c), r: e.r }];
            default:
                return [];
        }
    });
}

/**
 * Moves, turns or scales the selected curves and points, or copies them. Returns an error to show, or null; the
 * status line says what was done and how many relations to the rest of the sketch a move removed.
 */
export function transformSelected(t: Transform, copy: boolean, o: { keepRelations?: boolean; copies?: number } = {}): string | null {
    const s = get();
    // Text and block instances hold no relations to the rest: they move as whole items either way.
    if (!copy && o.keepRelations && !transformWithItems(s.geometry, selectedGeometry(), t, false)) {
        return moveKeeping(t, false);
    }
    const copies = copy ? Math.max(1, Math.round(o.copies ?? 1)) : 1;
    if (copies > 1) {
        return copyMany(t, copies);
    }
    const r = transformAll(s.geometry, selectedGeometry(), t, copy, !!o.keepRelations);
    if ('error' in r) {
        return r.error;
    }
    // Dimension labels inside the moved set go with it.
    const kept = new Set(r.g.constraints.map((c) => c.id));
    const labels = copy ? s.labels : Object.fromEntries(Object.entries(s.labels).map(([id, at]) => [id, kept.has(id) && movedDimension(s.geometry, id, r.created) ? transformPoint(t, at) : at]));
    const selection: Selected[] = copy
        ? r.created.map((id) => ({ type: r.g.curves.some((c) => c.id === id) ? 'curve' : 'point', id }))
        : s.selection;
    if (!commit(r.g, { selection, labels, editPreview: [] })) {
        return get().message;
    }
    const verb = { move: copy ? 'Copied' : 'Moved', rotate: copy ? 'Copied and turned' : 'Turned', scale: copy ? 'Copied and scaled' : 'Scaled' }[t.kind];
    const count = selectedGeometry().length;
    const what = `${count} item${count === 1 ? '' : 's'}`;
    set({ message: r.dropped ? `${verb} ${what}; removed ${r.dropped} relation${r.dropped === 1 ? '' : 's'} to the rest of the sketch.` : `${verb} ${what}.` });
    return null;
}

/** transformEntities, taking text and block instances as whole items. */
function transformAll(g: SketchGeometry, ids: string[], t: Transform, copy: boolean, keep = false): ReturnType<typeof transformEntities> {
    return transformWithItems(g, ids, t, copy, keep) ?? transformEntities(g, ids, t, copy);
}

/** The transform applied k times: k steps of a move or turn, the factor to the power k for a scale. */
function stepped(t: Transform, k: number): Transform {
    return t.kind === 'move' ? { kind: 'move', by: [t.by[0] * k, t.by[1] * k] }
        : t.kind === 'rotate' ? { ...t, angle: t.angle * k } : { ...t, factor: t.factor ** k };
}

/** Copy (or Scale) with a number of copies: each one step further on, all in one undo step. */
function copyMany(t: Transform, copies: number): string | null {
    const s = get();
    const ids = selectedGeometry();
    let g = s.geometry;
    const made: string[] = [];
    for (let k = 1; k <= copies; k++) {
        const r = transformAll(g, ids, stepped(t, k), true);
        if ('error' in r) {
            return r.error;
        }
        g = r.g;
        made.push(...r.created);
    }
    const selection: Selected[] = made.map((id) => ({ type: g.curves.some((c) => c.id === id) ? 'curve' : 'point', id }));
    if (!commit(g, { selection, editPreview: [] })) {
        return get().message;
    }
    set({ message: `Made ${copies} copies.` });
    return null;
}

/**
 * Move, turn or scale keeping relations (and Stretch): the selected points are pulled to their new places and the
 * sketch is solved with every relation kept, so attached curves stretch along. Stretch holds every other point still.
 */
function moveKeeping(t: Transform, stretch: boolean): string | null {
    const s = get();
    const ids = selectedGeometry();
    const points = new Set(ids.flatMap((id) => {
        const c = curveOf(s.geometry, id);
        return c ? curvePoints(c) : [id];
    }).filter((id) => id !== ORIGIN && pointOf(s.geometry, id)));
    if (!points.size) {
        return 'Select the curves or points first.';
    }
    if (!solverReady()) {
        return 'The solver is still loading; try again in a moment.';
    }
    const targets = [...points].map((id) => {
        const p = pointOf(s.geometry, id)!;
        const [u, v] = transformPoint(t, [p.u, p.v]);
        return { point: id, u, v };
    });
    // A scale also scales the selected circles.
    const scaled = t.kind === 'scale' ? new Set(ids) : new Set<string>();
    const start: SketchGeometry = { ...s.geometry, curves: s.geometry.curves.map((c) => (c.kind === 'circle' && scaled.has(c.id) ? { ...c, radius: c.radius * (t as { factor: number }).factor } : c)) };
    const hold = stretch ? new Set(s.geometry.points.filter((p) => !points.has(p.id)).map((p) => p.id)) : undefined;
    const r = solveGeometry(start, { targets, hold });
    const miss = r.ok ? Math.max(...targets.map((x) => {
        const p = pointOf(r.geometry, x.point);
        return p ? Math.hypot(p.u - x.u, p.v - x.v) : 0;
    })) : Infinity;
    if (miss > 1e-3) {
        return 'The relations to the rest of the sketch do not let it go there. Clear Keep relations to break them.';
    }
    if (!commit(r.geometry, { editPreview: [] })) {
        return get().message;
    }
    set({ message: stretch ? 'Stretched.' : 'Moved, keeping its relations.' });
    return null;
}

/** Stretch: moves the selected curves and points by `by`; the curves attached to them stretch, the rest stays. */
export function stretchSelected(by: Pt): string | null {
    return moveKeeping({ kind: 'move', by }, true);
}

/** Whether a dimension refers only to the moved curves (or their points). */
function movedDimension(g: SketchGeometry, id: string, curves: string[]): boolean {
    const c = g.constraints.find((k) => k.id === id);
    if (!c) {
        return false;
    }
    const inSet = new Set([...curves, ...curves.flatMap((x) => {
        const curve = curveOf(g, x);
        return curve ? curvePoints(curve) : [];
    })]);
    return Object.entries(c).every(([key, v]) => key === 'id' || key === 'kind' || key === 'axis' || typeof v !== 'string' || inSet.has(v));
}

/** Where Rotate and Scale turn about by default: the selected loose point, else the origin. */
export { patternCentre as transformCentre };
