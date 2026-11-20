// Selecting in the open sketch: clicks and Shift-clicks, relations picked for Add Relations, delete, construction on or
// off, the highlight, and the form a selected curve opens.

import type { SketchGeometry } from '@jarvis/core';
import { AXIS_U, ORIGIN, curveOf } from '../solver';
import { pickAt, removeItemsKeepingPoints, toggleConstruction } from '../sketchGeometry';
import { joinSplitPoints } from '../sketchJoin';
import type { Pt } from '../sketchMath';
import { isModelReference } from '../sketchModel';
import { isExtra } from '../sketchCurves';
import { expandOwned, ownerOf } from '../sketchItems';
import { pathSelection } from '../sketchPathModel';
import { formForCurve } from '../sketchDrawCommands';
import { openEntityForm } from '../sketchEntityOpen';
import { deletePieces, withPieces } from '../sketchPieces';
import { type Selected, get, set, commit } from './state';

export function deleteSelected(): void {
    // Pieces of curves selected with Alt go as Trim to closest takes them (sketchPieces.ts).
    if (deletePieces()) {
        return;
    }
    const { selection, geometry } = get();
    if (selection.length) {
        // A split point joins its two pieces again (sketchJoin.ts) instead of taking them with it.
        const join = joinSplitPoints(geometry, selection.filter((s) => s.type === 'point').map((s) => s.id));
        const ids = selection.map((s) => s.id).filter((id) => !join.joined.includes(id));
        // A curve of a text, equation curve or block instance takes the whole item with it.
        commit(removeItemsKeepingPoints(join.g, expandOwned(join.g, ids)), { selection: [] });
    }
}

export function toggleConstructionSelected(): void {
    if (withPieces(toggleConstructionSelected)) {
        return;
    }
    const { selection, geometry } = get();
    const curves = selection.filter((s) => s.type === 'curve').map((s) => s.id);
    if (curves.length) {
        commit(toggleConstruction(geometry, curves));
    } else {
        set({ message: 'Select lines, arcs or circles to turn into construction geometry.' });
    }
}

/** The select tool's click: the point or curve under the cursor becomes the selection (Shift adds or removes it). */
export function selectAt(raw: Pt, tolerance: number, shift: boolean): void {
    const s = get();
    const pick = pickAt(s.geometry, raw, tolerance);
    // With the Add Relations form open, clicks add to the selection, and the origin and axes can be picked too.
    const additive = shift || relationPicking;
    const item: Selected | null = pick && (relationPicking || (pick.id !== AXIS_U && !pick.id.startsWith('axis-') && pick.id !== ORIGIN)) ? pick : null;
    // A curve of a path selects the whole path (sketchPathModel.ts).
    const members = item?.type === 'curve' ? pathSelection(s.geometry, item.id) : null;
    if (members) {
        const all = members.map((id): Selected => ({ type: 'curve', id }));
        const on = s.selection.some((x) => x.id === item!.id);
        set({ selection: additive ? (on ? s.selection.filter((x) => !members.includes(x.id)) : [...s.selection.filter((x) => !members.includes(x.id)), ...all]) : all });
        if (!additive) {
            openCurveForm(s.geometry, item!.id);
        }
        return;
    }
    set({ selection: item ? (additive ? toggle(s.selection, item) : [item]) : additive ? s.selection : [] });
    // A model edge or vertex is only selected (for a relation, a dimension or Convert): it has no form of its own.
    if (item?.type === 'curve' && !additive && !isModelReference(item.id)) {
        openCurveForm(s.geometry, item.id);
    }
    if (item?.type === 'point' && !additive && !isModelReference(item.id)) {
        openEntityForm(s.geometry, item);
    }

}

function toggle(list: Selected[], item: Selected): Selected[] {
    return list.some((x) => x.id === item.id) ? list.filter((x) => x.id !== item.id) : [...list, item];
}

/** Selects one constraint or dimension (from its glyph or label). */
export function selectConstraint(id: string, additive = false): void {
    const item: Selected = { type: 'constraint', id };
    set((s) => ({ selection: additive ? toggle(s.selection, item) : [item] }));
}

/** Opens the PropertyManager of an ellipse, spline, parabola or conic in the left panel. */
export function openCurveForm(g: SketchGeometry, id: string): void {
    const c = curveOf(g, id);
    // A curve of a text, equation curve or block instance opens the item's form instead.
    const owner = ownerOf(g, id);
    if (owner && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jarvis:open-tool', { detail: OWNER_FORMS[owner.kind] }));
        return;
    }
    if (isExtra(c) && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jarvis:open-tool', { detail: `sk-pm-${c.kind}` }));
    }
    // A path, a belt or a slot opens its PropertyManager (sketchDrawCommands.ts).
    const form = formForCurve(g, id);
    if (form && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jarvis:open-tool', { detail: form }));
    }
    // A line, circle or arc opens its own PropertyManager (sketchEntityForms.tsx).
    if (!form && !isExtra(c)) {
        openEntityForm(g, { type: 'curve', id });
    }
}

const OWNER_FORMS = { text: 'sk-text', equation: 'sk-equation-curve', insert: 'sk-block-insert', offset: '' } as const;

/** The Add Relations form is open: Select tool clicks add to the selection (see selectAt). */
let relationPicking = false;

export function setRelationPicking(on: boolean): void {
    relationPicking = on;
}

/** Lights up geometry from a list outside the view (empty clears it). */
export function setHighlight(ids: string[]): void {
    const now = get().highlight;
    if (now.length !== ids.length || now.some((id, i) => id !== ids[i])) {
        set({ highlight: ids });
    }
}
