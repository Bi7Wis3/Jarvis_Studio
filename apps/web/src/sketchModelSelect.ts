// Model edges and vertices in an open sketch, as SolidWorks has them: a click selects one (lit up) so a relation or a
// dimension can use it, and the sketch changes only when one is made with it (the reference then stays, drawn
// quietly) or when it is converted. Right-click (or the Modify toolbar): Convert entities
// or Copy as sketch entities (the same: each entity is held on the one it comes from, sketchOnEdge.ts), for the selected edges and vertices, or the face or
// edge of the part under the pointer (a face gives its loops).

import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import type { ModelCurve, P2 } from '@jarvis/core/projection';
import { commitGeometry, useSketcher } from './sketcher';
import { constraintRefs, newId, type Pick } from './sketchGeometry';
import {
    addModelCurves, fetchModelSketch, isModelReference, MODEL_LOCK, modelCurveOf, modelTarget, useSketchModel,
    withoutLooseReferences, type ModelPick,
} from './sketchModel';
import { curvePointIds } from './sketchCurves';
import { openSources } from './sketchLinks';
import type { MenuEntry } from './menus';

type State = ReturnType<typeof useSketcher.getState>;

// ---- References that nothing uses go again ----------------------------------------------------------------

/** What the open sketch is holding on to besides its relations: the selection, the picks, a dimension being placed. */
function held(s: State): Set<string> {
    const ids = new Set<string>([...s.selection.map((x) => x.id), ...s.picks.map((x) => x.id), ...(s.dimDrag?.picks ?? []).map((x) => x.id), ...s.highlight]);
    if (s.dimDraft) {
        constraintRefs({ ...s.dimDraft.constraint, id: 'draft' } as SketchConstraint).forEach((id) => ids.add(id));
    }
    if (s.offsetCurve) {
        ids.add(s.offsetCurve);
    }
    return ids;
}

/** Takes the model references that are no longer selected or picked, and that nothing uses, out of the sketch. */
export function dropLooseReferences(): void {
    const s = useSketcher.getState();
    if (!s.active || s.drag || s.trimStroke) {
        return;
    }
    const g = withoutLooseReferences(s.geometry, held(s));
    if (g !== s.geometry) {
        // Not an undo step: picking a model edge was not one either.
        useSketcher.setState({ geometry: g });
    }
}

let queued = false;

// After whatever changed the selection, the picks or the sketch has finished (a click brings an edge in, then picks it).
useSketcher.subscribe((s, before) => {
    if (queued || (s.geometry === before.geometry && s.selection === before.selection && s.picks === before.picks
        && s.dimDraft === before.dimDraft && s.dimDrag === before.dimDrag && s.active === before.active)) {
        return;
    }
    queued = true;
    queueMicrotask(() => {
        queued = false;
        dropLooseReferences();
    });
});

// ---- Convert entities, Copy as sketch entities ------------------------------------------------------------

/** The selected model edges and vertices. */
export function selectedReferences(s: State = useSketcher.getState()): Pick[] {
    return s.selection.filter((x): x is Pick => x.type !== 'constraint' && isModelReference(x.id));
}

/** Adds the curves, each held on the one it comes from (On edge), and the points, locked; they become the selection. */
function addToSketch(curves: ModelCurve[], points: P2[], construction: boolean): string | null {
    const s = useSketcher.getState();
    const r = addModelCurves(s.geometry, curves, { construction, onEdge: openSources() });
    let g = r.g;
    const made = r.ids;
    const ends = new Set(made.flatMap((id) => {
        const c = g.curves.find((x) => x.id === id);
        return c ? curvePointIds(c) : [];
    }));
    const pointIds: string[] = [];
    for (const p of points) {
        // A vertex at the end of a curve brought in with it is that end.
        if (g.points.some((q) => ends.has(q.id) && Math.abs(q.u - p[0]) < 1e-9 && Math.abs(q.v - p[1]) < 1e-9)) {
            continue;
        }
        const id = newId('p', g);
        g = { ...g, points: [...g.points, { id, u: p[0], v: p[1] }] };
        let n = 1;
        while (g.constraints.some((c) => c.id === `${MODEL_LOCK}${n}`)) {
            n++;
        }
        g = { ...g, constraints: [...g.constraints, { id: `${MODEL_LOCK}${n}`, kind: 'fix', point: id }] };
        pointIds.push(id);
    }
    if (!commitGeometry(g)) {
        return useSketcher.getState().message ?? 'They could not be added to the sketch.';
    }
    useSketcher.setState({
        selection: [...made.map((id) => ({ type: 'curve' as const, id })), ...pointIds.map((id) => ({ type: 'point' as const, id }))],
        message: null,
    });
    return null;
}

/**
 * Convert entities or Copy as sketch entities for the selected model edges and vertices, each as the entity it is
 * (a line, circle, arc, ellipse... as the kernel found it). Null when done, else what is wrong.
 */
export function convertSelected(construction = false): string | null {
    const s = useSketcher.getState();
    const refs = selectedReferences(s);
    if (!refs.length) {
        return 'Select model edges or vertices first, or pick them in the form.';
    }
    const g = s.geometry;
    const curves: ModelCurve[] = [];
    const points: P2[] = [];
    for (const ref of refs) {
        if (ref.type === 'curve') {
            const c = g.curves.find((x) => x.id === ref.id);
            const m = c ? modelCurveOf(g, c) : null;
            if (c && m) {
                curves.push(m);
            }
        } else {
            const p = g.points.find((x) => x.id === ref.id);
            if (p) {
                points.push([p.u, p.v]);
            }
        }
    }
    return addToSketch(curves, points, construction);
}

/** The same for faces and edges of the part picked on the model: the kernel projects them (a face gives its loops). */
export async function convertModelPicks(picks: ModelPick[], construction = false): Promise<string | null> {
    const target = modelTarget(useSketcher.getState());
    if (!target) {
        return 'This sketch starts a new part: there is no model to take geometry from yet.';
    }
    try {
        const model = await fetchModelSketch(target, {
            kind: 'convert',
            edges: picks.filter((p) => p.kind === 'edge').map((p) => p.at),
            faces: picks.filter((p) => p.kind === 'face').map((p) => ({ at: p.at, ...(p.normal ? { normal: p.normal } : {}) })),
        });
        if (!model.curves.length) {
            return model.skipped.length ? `It cannot be converted yet: ${model.skipped[0].why}.` : 'That is seen end-on from this plane: nothing to convert.';
        }
        return addToSketch(model.curves, [], construction);
    } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        return /no longer exists/.test(text) ? 'That edge or face is made after this sketch in the history, so the sketch cannot use it.' : text;
    }
}

/** The Modify toolbar buttons with model edges selected: they act at once, as SolidWorks does with a preselection. */
export function convertNow(): void {
    if (selectedReferences().length) {
        useSketcher.setState({ message: convertSelected() });
    }
}

// ---- The right-click menu ----------------------------------------------------------------------------------

export interface ModelMenu {
    header: string;
    entries: MenuEntry[];
    /** Only model edges and vertices are selected: the entries that edit sketch entities do not apply. */
    only: boolean;
}

const LINKED = 'Bring it into the sketch, held on the line it comes from and following it';
const say = (text: string | null) => useSketcher.setState({ message: text });

/**
 * The open sketch's right-click menu entries for the model: for the selected model edges and vertices, else for the
 * face or edge of the part under the pointer (`pending`). Null when there is neither.
 */
export function modelMenu(selection: Pick[], pending: ModelPick | null): ModelMenu | null {
    const refs = selection.filter((p) => isModelReference(p.id));
    const entries = (run: () => void): MenuEntry[] => [
        { label: 'Convert entities', icon: 'convert', title: LINKED, onSelect: () => run() },
        { label: 'Copy as sketch entities', icon: 'copy-model', title: LINKED, onSelect: () => run() },
    ];
    if (refs.length) {
        const header = refs.length === 1 ? (refs[0].type === 'point' ? 'Model vertex' : 'Model edge') : `${refs.length} model items`;
        return { header, entries: entries(() => say(convertSelected())), only: refs.length === selection.length };
    }
    if (!pending) {
        return null;
    }
    return {
        header: pending.kind === 'face' ? 'Model face' : 'Model edge',
        entries: entries(() => void convertModelPicks([pending]).then(say)),
        only: true,
    };
}

/** A right-click press in the view: what the part's own handler leaves for this press only. */
export function forgetPendingPick(): void {
    useSketchModel.setState({ pendingPick: null });
}
