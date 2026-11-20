// What a click in the open sketch picks: sketch entities for the dimension tool, and model edges, vertices and other
// sketches' curves brought in as references.

import type { SketchGeometry } from '@jarvis/core';
import { useStudio } from '../state';
import { curveOf, pointOf } from '../solver';
import { curveAt, pickAt, type Pick, midPick, arcMiddle } from '../sketchGeometry';
import { dist, type Pt } from '../sketchMath';
import { bringModelRef, loadedModel, modelRefAt, modelTarget, useSketchModel, type ModelRef } from '../sketchModel';
import { useSketchMore } from '../sketchMoreTools';
import { sketchesToSnap } from './snapping';
import { type SketcherState, get, set, commit } from './state';

/**
 * Pick for the dimension tool: a point only when the cursor is right on it, then a line's midpoint (SolidWorks
 * highlights it while hovering), else a curve from well away. With Shift an arc or circle is picked by its edge.
 */
export function dimensionPick(g: SketchGeometry, raw: Pt, tolerance: number, shift = false): Pick | null {
    const near = pickAt(g, raw, tolerance * 0.7);
    if (near?.type === 'point') {
        return near;
    }
    for (const c of g.curves) {
        const [a, b] = c.kind === 'line' ? [pointOf(g, c.a), pointOf(g, c.b)] : [];
        if (a && b && dist(raw, [(a.u + b.u) / 2, (a.v + b.v) / 2]) < tolerance * 0.7) {
            return midPick(c.id);
        }
        // An arc's midpoint too (SolidWorks highlights the midpoint of a line, arc or edge while hovering).
        const [m, s0, e0] = c.kind === 'arc' ? [c.center, c.start, c.end].map((id) => pointOf(g, id)) : [];
        if (m && s0 && e0 && dist(raw, arcMiddle([m.u, m.v], [s0.u, s0.v], [e0.u, e0.v])) < tolerance * 0.7) {
            return midPick(c.id);
        }
    }
    const curve = curveAt(g, raw, tolerance * 2.4, tolerance * 0.8);
    const kind = curve ? curveOf(g, curve.id)?.kind : undefined;
    return curve && shift && (kind === 'circle' || kind === 'arc') ? { ...curve, type: 'curve', edge: true } : curve;
}

// ---- Model edges and vertices as references -------------------------------------------------------------

/** The model edge or vertex under the cursor where no sketch geometry is (dimension and relation tools), or null. */
export function modelRefUnder(s: SketcherState, raw: Pt, tolerance: number): ModelRef | null {
    const target = modelTarget(s);
    const model = loadedModel(target, target ? useStudio.getState().meshes.keys[target.partId] ?? null : null);
    const own = s.tool === 'dimension' ? dimensionPick(s.geometry, raw, tolerance) : pickAt(s.geometry, raw, tolerance);
    // The sketch's own geometry wins, but a model corner on one of its axes is still picked as that corner.
    if (own && !own.id.startsWith('axis-')) {
        return null;
    }
    // The part's other sketches can be picked the same way.
    const ref = modelRefAt(model, raw, tolerance, sketchesToSnap(s));
    return own && ref?.kind !== 'point' ? null : ref;
}

/** What the current tool takes from the model where it takes a sketch entity: a straight line, any curve, or nothing. */
export function modelEdgeUse(s: SketcherState): 'line' | 'curve' | null {
    if ((s.tool === 'mirror' && s.picks.length) || (s.tool === 'm:pick' && useSketchMore.getState().picker)) {
        return s.tool === 'm:pick' ? useSketchMore.getState().picker?.models ?? 'line' : 'line';
    }
    return s.tool === 'offset' && !s.offsetCurve ? 'curve' : null;
}

export const fitsUse = (ref: ModelRef, use: 'line' | 'curve' | null): boolean =>
    !use || (ref.kind === 'curve' && (use === 'curve' || ref.curve.kind === 'line'));

/**
 * A click on a model edge or vertex (or an entity of another sketch): it comes into the sketch as a locked
 * construction entity at its projected place (once; the same edge again reuses it), so the click then picks that.
 * For selecting it and for relations and dimensions it is a model reference: no undo step, and it goes again when
 * nothing uses it (sketchModelSelect.ts); mirror lines, offset bases and pattern directions (`use`) stay. Returns
 * what to pick, or null.
 */
export function bringModelUnder(raw: Pt, tolerance: number, use: 'line' | 'curve' | null = null): Pick | null {
    const s = get();
    const ref = modelRefUnder(s, raw, tolerance);
    if (!ref || !fitsUse(ref, use)) {
        return null;
    }
    const r = bringModelRef(s.geometry, ref, { reference: !use });
    if (r.g !== s.geometry) {
        if (use) {
            commit(r.g);
        } else {
            set({ geometry: r.g });
        }
    }
    useSketchModel.setState({ hover: null });
    return r.pick;
}
