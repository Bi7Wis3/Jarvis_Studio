// The dimension tool of the open sketch: picking, placing and editing dimensions, driven or driving, the special kinds,
// and where each label sits.

import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { equationBody, evaluateEquation, isEquation } from '@jarvis/core/equations';
import { currentVariableValues } from '../variables';
import { AXIS_U, curveOf, isDimension, measure, pointOf } from '../solver';
import { addConstraint, type NewConstraint, type Pick, midOfPick } from '../sketchGeometry';
import { dist, round, type Pt } from '../sketchMath';
import { overDefines, setDriven } from '../sketchDimensions';
import { moreDimensionAnchor } from '../sketchDimDraw';
import {
    clearDimensionLock, overDefiningAction, reportReverse, smartDimension, specialClick, specialPlacing, typedDimension,
} from '../sketchDimTools';
import { isOffsetDimension } from '../sketchCurveOffset';
import { dimensionPick, bringModelUnder } from './picks';
import { type SketcherState, get, set, commit, setTool } from './state';

/** Smart Dimension (null), or the Horizontal or Vertical Dimension tool: the dimension tool measuring along one axis. */
export function setDimensionTool(lock: 'u' | 'v' | null): void {
    setTool('dimension');
    set({ dimLock: lock, dimSpecial: null });
}

/** The Horizontal ('u') or Vertical ('v') Ordinate Dimension tool: a zero, then each point measured from it. */
export function setOrdinateTool(axis: 'u' | 'v'): void {
    setTool('dimension');
    set({ dimLock: null, dimSpecial: { kind: 'ordinate', axis }, message: 'Click the zero: a point, or a line across the direction measured.' });
}

/** The Path Length tool: click a curve of the chain, then where the dimension goes. */
export function setPathLengthTool(): void {
    setTool('dimension');
    set({ dimLock: null, dimSpecial: { kind: 'path' }, message: 'Click a line or arc of the chain to measure.' });
}

/** The lines and arcs joined end to end with `id`, as far as the chain runs without a branch. */
export function chainOf(g: SketchGeometry, id: string): string[] {
    const usable = g.curves.filter((c) => c.kind === 'line' || c.kind === 'arc');
    const ends = (cid: string) => {
        const c = curveOf(g, cid);
        return c?.kind === 'line' ? [c.a, c.b] : c?.kind === 'arc' ? [c.start, c.end] : [];
    };
    if (!usable.some((c) => c.id === id)) {
        return [];
    }
    const chain = [id];
    const grow = (from: string, atEnd: boolean) => {
        let point = from;
        for (;;) {
            const next = usable.filter((c) => !chain.includes(c.id) && ends(c.id).includes(point));
            const sharing = usable.filter((c) => ends(c.id).includes(point));
            if (next.length !== 1 || sharing.length !== 2) {
                return;
            }
            if (atEnd) {
                chain.push(next[0].id);
            } else {
                chain.unshift(next[0].id);
            }
            point = ends(next[0].id).find((p) => p !== point) ?? point;
        }
    };
    const [a, b] = ends(id);
    grow(b, true);
    grow(a, false);
    return chain;
}

/** A click with the Ordinate, Angular Running or Path Length tool (sketchDimTools.ts). */
function specialDimensionClick(raw: Pt, tolerance: number): void {
    specialClick(raw, tolerance);
}

/** Whether a third pick goes on from these two: an arc and one of its ends (arc length), or two points (angle at a point). */
function takesThird(g: SketchGeometry, picks: Pick[], pick: Pick): boolean {
    if (picks.length !== 2 || pick.type !== 'point' || picks.some((p) => p.id === pick.id) || midOfPick(pick)) {
        return false;
    }
    const arc = curveOf(g, midOfPick(picks[0]) ?? picks[0].id);
    if (arc?.kind === 'arc') {
        return [arc.start, arc.end].includes(picks[1].id) && [arc.start, arc.end].includes(pick.id);
    }
    return picks.every((p) => p.type === 'point' && !midOfPick(p));
}

/**
 * What a click of the dimension tool picks at `raw`; null when it places. With two picks the next click places the
 * dimension wherever it is, also over or near other geometry; only a pick that goes on from the two is taken.
 */
export function nextDimensionPick(s: SketcherState, raw: Pt, tolerance: number, shift = false): Pick | null {
    const pick = dimensionPick(s.geometry, raw, tolerance, shift);
    return pick && (s.dimSpecial || s.picks.length < 2 || takesThird(s.geometry, s.picks, pick)) ? pick : null;
}

/** Opens the value input for a dimension of `picks`, with its label at `at`. */
export function placeDimension(picks: Pick[], at: Pt): void {
    const s = get();
    // A type locked with a right-click stays (see sketchDimTools.ts).
    const constraint = smartDimension(s.geometry, picks, at, s.dimLock);
    clearDimensionLock();
    if (!constraint) {
        set({ picks: [], message: 'Those cannot be dimensioned together.' });
        return;
    }
    const value = measure(s.geometry, { ...constraint, id: 'measuring' } as SketchConstraint) ?? 0;
    // A dimension that would over define the sketch is offered as driven first (SolidWorks: Make Dimension Driven?),
    // or made driven or driving at once, as the Over defining dimensions options say.
    const action = overDefiningAction();
    const overDefining = action !== 'driving' && overDefines(s.geometry, constraint);
    set({ dimDraft: { constraint, at, text: String(round(value)), editing: null, error: null, overDefining }, hover: null, message: null });
    if (overDefining && action === 'driven') {
        chooseDimensionDriven(true);
    }
}

/**
 * The over-defining dimension's choice: driven adds it as a reference dimension (it follows the geometry); driving
 * goes on to its value as usual, which over defines the sketch.
 */
export function chooseDimensionDriven(driven: boolean): void {
    const s = get();
    const draft = s.dimDraft;
    if (!draft) {
        return;
    }
    if (!driven) {
        set({ dimDraft: { ...draft, overDefining: false } });
        return;
    }
    const value = measure(s.geometry, { ...draft.constraint, id: 'measuring' } as SketchConstraint) ?? 0;
    const r = addConstraint(s.geometry, { ...draft.constraint, value, driven: true } as NewConstraint);
    commit(r.g, { dimDraft: null, picks: [], labels: { ...s.labels, [r.id]: draft.at } });
}

/** Switches dimensions between driving and driven (from their PropertyManager or the relations list). */
export function setDimensionsDriven(ids: string[], driven: boolean): boolean {
    return commit(setDriven(get().geometry, ids, driven));
}

/** Replaces one relation or dimension (its PropertyManager's OK); false when the sketch would not solve. */
export function replaceConstraint(id: string, next: SketchConstraint): boolean {
    const g = get().geometry;
    return commit({ ...g, constraints: g.constraints.map((c) => (c.id === id ? next : c)) });
}

/**
 * Whether the next dimension tool click places rather than picks: with two picks (Smart Dimension), the ordinate
 * row after the zero, or a path length with its chain picked. Such a click takes nothing from the model.
 */
export function dimensionPlacing(s: SketcherState): boolean {
    return specialPlacing(s);
}

export function dimensionClick(raw: Pt, tolerance: number, shift = false): void {
    // A model edge or corner, or an entity of another sketch, under the pointer comes in first and is then picked.
    if (!dimensionPlacing(get())) {
        bringModelUnder(raw, tolerance);
    }
    const s = get();
    if (s.dimSpecial) {
        specialDimensionClick(raw, tolerance);
        return;
    }
    const pick = nextDimensionPick(s, raw, tolerance, shift);
    const [only] = s.picks;
    if (pick && s.picks.length === 1 && only.id === pick.id && pick.type === 'curve' && pick.edge && !(only.type === 'curve' && only.edge)) {
        // Shift-click on the arc or circle already picked: it is taken by its edge instead.
        set({ picks: [pick], message: null });
        return;
    }
    if (pick && !(s.picks.length === 1 && s.picks[0].id === pick.id)) {
        set({ picks: [...s.picks, pick], message: null });
        return;
    }
    if (!s.picks.length) {
        set({ message: 'Click a line or circle and drag the dimension out. Or click two points, a point and a line, or two lines.' });
        return;
    }
    // A click on empty space places the dimension there and asks for its value.
    placeDimension(s.picks, raw);
}

/** Opens the value input of an existing dimension. */
export function editDimension(id: string): void {
    const s = get();
    const c = s.geometry.constraints.find((k) => k.id === id);
    if (!c || !isDimension(c)) {
        return;
    }
    if (c.driven && !isOffsetDimension(s.geometry, id)) {
        // A driven dimension has no value to type: its PropertyManager switches it back to driving.
        set({ selection: [{ type: 'constraint', id }], message: 'A driven dimension follows the geometry; clear Driven to set its value.' });
        openDimensionForm(id);
        return;
    }
    const { id: _id, ...constraint } = c;
    // An equation-driven dimension shows its equation, not the number it came to.
    const text = c.expression ?? String(round(c.value));
    set({ dimDraft: { constraint, at: s.labels[id] ?? dimensionAnchor(s.geometry, c), text, editing: id, error: null } });
}

export function setDimText(text: string): void {
    set((s) => (s.dimDraft ? { dimDraft: { ...s.dimDraft, text, error: null } } : {}));
}

export function cancelDimension(): void {
    set({ dimDraft: null, picks: [] });
}

/**
 * What the value input holds: an equation ("=wall*10", worked out with the project's variables, kept as `expression`)
 * or the typed text, checked by typedDimension like any number.
 */
export function dimensionInput(text: string): { value: number | string; expression?: string } | { error: string } {
    if (!isEquation(text)) {
        return { value: text };
    }
    const r = evaluateEquation(text, currentVariableValues());
    return 'error' in r ? { error: r.error } : { value: r.value, expression: `=${equationBody(text)}` };
}

/** Applies the value input: solves with the new dimension, or reports the conflict and keeps the input open. */
export function applyDimension(): void {
    const s = get();
    const draft = s.dimDraft;
    if (!draft) {
        return;
    }
    const typed = dimensionInput(draft.text);
    if ('error' in typed) {
        set({ dimDraft: { ...draft, error: typed.error } });
        return;
    }
    // Zero and negative values for position dimensions (a negative one reverses), and the first dimension scaling the
    // sketch to it (maintain proportions): see sketchDimTools.ts.
    const plan = typedDimension(s.geometry, draft.constraint, draft.editing, typed.value);
    if ('error' in plan) {
        set({ dimDraft: { ...draft, error: plan.error } });
        return;
    }
    const { value } = plan;
    // A plain number replaces an equation the dimension had.
    const { expression: _e, ...plain } = draft.constraint as NewConstraint & { expression?: string };
    const constraint = { ...plain, value, ...(typed.expression ? { expression: typed.expression } : {}) } as NewConstraint;
    let next: SketchGeometry;
    let id: string;
    if (draft.editing) {
        id = draft.editing;
        next = { ...plan.g, constraints: plan.g.constraints.map((c) => (c.id === id ? { ...constraint, id } as SketchConstraint : c)) };
    } else {
        const r = addConstraint(plan.g, constraint);
        next = r.g;
        id = r.id;
    }
    const ok = commit(next, { dimDraft: null, picks: [], labels: { ...s.labels, [id]: draft.at } });
    if (!ok) {
        const message = get().message ?? 'Over-constrained';
        set({ dimDraft: { ...draft, error: message } });
    } else if (plan.reverse) {
        reportReverse(s.geometry, id);
    }
}

/** Opens the Dimension PropertyManager of a dimension in the left panel. */
export function openDimensionForm(id: string): void {
    const c = get().geometry.constraints.find((k) => k.id === id);
    if (c && isDimension(c) && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jarvis:open-tool', { detail: 'sk-pm-dimension' }));
    }
}

/**
 * Default place for a dimension label: beside what it measures. `gap`: how far off in mm (a size on screen, for a label
 * shown at the zoom of the moment); otherwise a few mm, more beside a long line.
 */
export function dimensionAnchor(g: SketchGeometry, c: SketchConstraint, gap?: number): Pt {
    const more = moreDimensionAnchor(g, c);
    if (more) {
        return more;
    }
    const p = (id: string): Pt => {
        const q = pointOf(g, id);
        return q ? [q.u, q.v] : [0, 0];
    };
    switch (c.kind) {
        case 'length': {
            const line = curveOf(g, c.line);
            if (line?.kind !== 'line') {
                return [0, 0];
            }
            const a = p(line.a);
            const b = p(line.b);
            const l = dist(a, b) || 1;
            const off = gap ?? Math.max(4, l * 0.12);
            return [(a[0] + b[0]) / 2 - ((b[1] - a[1]) / l) * off, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / l) * off];
        }
        case 'distance': {
            const a = p(c.a);
            const b = pointOf(g, c.b) ? p(c.b) : c.b === AXIS_U ? [a[0], 0] as Pt : c.b === 'axis-v' ? [0, a[1]] as Pt : a;
            const off = gap ?? 3;
            return [(a[0] + b[0]) / 2 + off, (a[1] + b[1]) / 2 + off];
        }
        case 'radius':
        case 'diameter': {
            const curve = curveOf(g, c.curve);
            if (!curve || (curve.kind !== 'circle' && curve.kind !== 'arc')) {
                return [0, 0];
            }
            const centre = p(curve.center);
            const r = curve.kind === 'circle' ? curve.radius : dist(centre, p(curve.start));
            return [centre[0] + r * 0.9, centre[1] + r * 0.9];
        }
        case 'angle': {
            const ends = [c.a, c.b].flatMap((id) => {
                const line = curveOf(g, id);
                return line?.kind === 'line' ? [p(line.a), p(line.b)] : [[0, 0] as Pt];
            });
            const u = ends.reduce((sum, q) => sum + q[0], 0) / ends.length;
            const v = ends.reduce((sum, q) => sum + q[1], 0) / ends.length;
            const off = gap ?? 4;
            return [u + off, v + off];
        }
        default:
            return [0, 0];
    }
}
