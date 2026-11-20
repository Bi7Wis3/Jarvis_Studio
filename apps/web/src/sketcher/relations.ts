// Relations in the open sketch: the relation tools and Add Relations, locks, deleting, suppressing and replacing
// relations, repair, and Fully Define Sketch.

import type { SketchConstraint } from '@jarvis/core';
import { ORIGIN, curveOf, isDimension, pointOf, solveGeometry, solverReady } from '../solver';
import {
    PICKS_NEEDED, addConstraint, relationsFromPicks, pickAt, type ConstraintTool, type NewConstraint, type Pick,
} from '../sketchGeometry';
import { curvePoints } from '../sketchEdit';
import { fixAll, fixProblem, fullyDefine, mergePoints, type Problem } from '../sketchRepair';
import type { Pt } from '../sketchMath';
import { newId } from '../sketchGeometry';
import { replaceEntity } from '../sketchRelationEdit';
import { fullyDefineWith, type FullyDefineOptions } from '../sketchFullyDefine';
import { withoutRepeatedLocks } from '../sketchLock';
import { withPieces } from '../sketchPieces';
import { bringModelUnder } from './picks';
import { type SketcherState, get, set, commit, resolve, setTool } from './state';

/** The constraint tool button: applies to the selection when it fits, else waits for picks in the view. */
export function constraintTool(tool: ConstraintTool): void {
    if (withPieces(() => constraintTool(tool))) {
        return;
    }
    const s = get();
    const picks = s.selection.filter((x): x is Pick => x.type !== 'constraint');
    if (tool === 'fix' && picks.length) {
        toggleLock(picks);
        set({ selection: [] });
        return;
    }
    if (picks.length) {
        const result = relationsFromPicks(s.geometry, tool, picks);
        if (!('need' in result)) {
            applyRelations(tool, result, { selection: [] });
            return;
        }
        // Not a set this relation takes: keep what fits as the first picks, and say what it needs.
        setTool(`c:${tool}`);
        set({ picks: picks.length < pickLimit(tool) ? picks : [], message: result.need });
        return;
    }
    setTool(`c:${tool}`);
}

/**
 * The Add Relations form's buttons: adds the relation `tool` makes for the selected entities, keeping them selected
 * (Lock toggles the lock). Returns what the selection still needs when it does not fit, or null.
 */
export function addRelationToSelection(tool: ConstraintTool): string | null {
    const viaPieces = withPieces(() => addRelationToSelection(tool));
    if (viaPieces) {
        return viaPieces.result;
    }
    const s = get();
    const picks = s.selection.filter((x): x is Pick => x.type !== 'constraint');
    if (tool === 'fix') {
        toggleLock(picks);
        return null;
    }
    const result = relationsFromPicks(s.geometry, tool, picks);
    if ('need' in result) {
        return result.need;
    }
    const kept = tool === 'merge' ? picks.slice(0, 1) : picks;
    return applyRelations(tool, result, { selection: kept }) ? null : get().message ?? 'Not applied.';
}

/** Picks a relation tool collects in the view before it gives up on a set that does not fit. */
function pickLimit(tool: ConstraintTool): number {
    return Math.max(2, PICKS_NEEDED[tool]);
}

/**
 * Adds the relations one tool made for the picks. Merge joins the points into the first. With several relations
 * (Equal on four lines), any that only repeat what the others already hold are left out, as SolidWorks keeps one
 * relation over all of them; a single relation that repeats others is added and the sketch reported over defined.
 */
function applyRelations(tool: ConstraintTool, relations: NewConstraint[], patch: Partial<SketcherState>): boolean {
    const s = get();
    if (tool === 'merge') {
        let g = s.geometry;
        for (const c of relations) {
            if (c.kind === 'coincident') {
                g = mergePoints(g, c.a, c.b);
            }
        }
        const collapsed = g.curves.some((c) => (c.kind === 'line' ? c.a === c.b : c.kind === 'arc' ? (c.start === c.end || c.center === c.start || c.center === c.end)
            : c.kind !== 'circle' && c.kind !== 'spline' && new Set(curvePoints(c)).size < curvePoints(c).length));

        if (collapsed) {
            set({ message: 'Those points belong to one line or arc; merging them would collapse it.' });
            return false;
        }
        return commit(g, patch);
    }
    if (tool === 'fixSlot') {
        // Every point locked, less what the slot's own relations (tangent, equal) already hold.
        let g = s.geometry;
        const fresh: string[] = [];
        for (const c of relations) {
            const r = addConstraint(g, c);
            g = r.g;
            fresh.push(r.id);
        }
        return commit(withoutRepeatedLocks(g, fresh, () => newId('k', g)), patch);
    }
    if (relations.length === 1 || !solverReady()) {
        let g = s.geometry;
        for (const c of relations) {
            g = addConstraint(g, c).g;
        }
        return commit(g, patch);
    }
    let g = s.geometry;
    let repeats = 0;
    const before = solveGeometry(g).redundant.length;
    for (const c of relations) {
        const next = addConstraint(g, c).g;
        const r = solveGeometry(next);
        if (r.ok && r.redundant.length > before) {
            repeats += 1;
        } else {
            // A conflict is left in, so the commit refuses the whole set and names it.
            g = next;
        }
    }
    if (repeats === relations.length) {
        let all = s.geometry;
        for (const c of relations) {
            all = addConstraint(all, c).g;
        }
        return commit(all, patch);
    }
    const ok = commit(g, patch);
    if (ok && repeats) {
        set({ message: `Added ${relations.length - repeats} of ${relations.length}; the others already held.` });
    }
    return ok;
}

/**
 * Locks the picked points, lines (both ends), circles (centre and radius) and arcs (their points) in place; unlocks
 * them if all are locked.
 */
export function toggleLock(picks: Pick[]): void {
    const s = get();
    const ids = [...new Set(picks.flatMap((pick) => {
        if (pick.type === 'point') {
            return [pick.id];
        }
        const c = curveOf(s.geometry, pick.id);
        return !c ? [] : curvePoints(c);
    }))].filter((id) => id !== ORIGIN && pointOf(s.geometry, id));
    const circles = picks.filter((pick) => pick.type === 'curve' && curveOf(s.geometry, pick.id)?.kind === 'circle').map((pick) => pick.id);
    if (!ids.length && !circles.length) {
        set({ message: 'Pick a point, a line, a circle or an arc to lock.' });
        return;
    }
    const locked = new Set(s.geometry.constraints.flatMap((c) => (c.kind === 'fix' ? [c.point] : c.kind === 'fixRadius' ? [c.curve] : [])));
    if ([...ids, ...circles].every((id) => locked.has(id))) {
        const gone = new Set([...ids, ...circles]);
        commit({
            ...s.geometry,
            constraints: s.geometry.constraints.filter((c) => !((c.kind === 'fix' && gone.has(c.point)) || (c.kind === 'fixRadius' && gone.has(c.curve)))),
        }, { picks: [] });
        return;
    }
    let g = s.geometry;
    const fresh: string[] = [];
    for (const id of ids.filter((x) => !locked.has(x))) {
        const r = addConstraint(g, { kind: 'fix', point: id });
        g = r.g;
        fresh.push(r.id);
    }
    for (const id of circles.filter((x) => !locked.has(x))) {
        g = addConstraint(g, { kind: 'fixRadius', curve: id }).g;
    }
    // Arcs, ellipses and parabolas: points that sit on the curve the others give are held in one coordinate only.
    commit(withoutRepeatedLocks(g, fresh, () => newId('k', g)), { picks: [] });
}

export function constraintClick(tool: ConstraintTool, raw: Pt, tolerance: number): void {
    bringModelUnder(raw, tolerance);
    const s = get();
    const pick = pickAt(s.geometry, raw, tolerance);
    if (!pick) {
        return;
    }
    if (tool === 'fix') {
        toggleLock([pick]);
        return;
    }
    const picks = [...s.picks.filter((p) => p.id !== pick.id), pick];
    const result = relationsFromPicks(s.geometry, tool, picks);
    if (!('need' in result)) {
        applyRelations(tool, result, { picks: [] });
        return;
    }
    if (picks.length >= pickLimit(tool)) {
        set({ picks: [], message: result.need });
    } else {
        set({ picks, message: null });
    }
}

/**
 * Removes relations and dimensions. Removing can only take conflicts away, so it applies even when the sketch is
 * still over-constrained afterwards; the status line then says so.
 */
export function deleteConstraints(ids: string[]): void {
    const s = get();
    const gone = new Set(ids);
    if (!s.geometry.constraints.some((c) => gone.has(c.id))) {
        return;
    }
    const next = { ...s.geometry, constraints: s.geometry.constraints.filter((c) => !gone.has(c.id)) };
    const patch = { selection: s.selection.filter((x) => !gone.has(x.id)), highlight: [] };
    if (!commit(next, patch)) {
        set({ ...patch, geometry: next, undo: [...s.undo.slice(-80), s.geometry], redo: [] });
        resolve();
    }
}

/** Suppresses relations and dimensions (kept, not solved) or lets them hold again. */
export function setSuppressed(ids: string[], on: boolean): boolean {
    const set_ = new Set(ids);
    const g = get().geometry;
    const next = {
        ...g,
        constraints: g.constraints.map((c) => {
            if (!set_.has(c.id) || !!c.suppressed === on) {
                return c;
            }
            const { suppressed: _s, ...rest } = c;
            return (on ? { ...c, suppressed: true } : rest) as SketchConstraint;
        }),
    };
    // Suppressing only takes rules away; it applies even if the sketch still does not solve.
    if (!commit(next) && on) {
        const s = get();
        set({ geometry: next, undo: [...s.undo.slice(-80), s.geometry], redo: [] });
        resolve();
    }
    return true;
}

/** Display/Delete Relations' Replace: the next click in the view picks what replaces `ref` in the relation. */
export let pendingReplace: { constraint: string; ref: string } | null = null;

export function startReplaceEntity(constraint: string, ref: string): void {
    setTool('select');
    pendingReplace = { constraint, ref };
    set({ message: 'Click the entity that takes its place in the relation (Esc cancels).' });
}

export function cancelReplaceEntity(): void {
    pendingReplace = null;
}

export const replacingEntity = (): { constraint: string; ref: string } | null => pendingReplace;

export function replaceAt(raw: Pt, tolerance: number): void {
    const { constraint, ref } = pendingReplace!;
    pendingReplace = null;
    const g = get().geometry;
    const pick = pickAt(g, raw, tolerance);
    if (!pick) {
        set({ message: 'Nothing there to put in the relation.' });
        return;
    }
    const r = replaceEntity(g, constraint, ref, pick.id);
    if ('error' in r) {
        set({ message: r.error });
        return;
    }
    if (commit(r.g)) {
        set({ message: null });
    }
}

/** Fixes one problem Repair sketch found. */
export function repairProblem(problem: Problem): boolean {
    return commit(fixProblem(get().geometry, problem), { selection: [], highlight: [] });
}

/** Fixes everything Repair sketch finds; says how many. */
export function repairAll(gap?: number): boolean {
    const r = fixAll(get().geometry, gap);
    if (!r.fixed) {
        set({ message: 'Nothing to repair.' });
        return true;
    }
    if (!commit(r.g, { selection: [], highlight: [] })) {
        return false;
    }
    set({ message: `Repaired ${r.fixed} problem${r.fixed === 1 ? '' : 's'}.` });
    return true;
}

/** Adds the dimensions the sketch still needs to be fully defined; says how many. */
export function fullyDefineSketch(): void {
    if (!solverReady()) {
        set({ message: 'The solver is still loading; try again in a moment.' });
        return;
    }
    const s = get();
    const r = fullyDefine(s.geometry);
    if ('error' in r) {
        set({ message: r.error });
        return;
    }
    if (!r.added) {
        set({ message: r.dof === 0 ? 'The sketch is fully defined already.' : `No dimension could be added; ${r.dof} DOF left.` });
        return;
    }
    commit(r.g);
    const n = `Added ${r.added} dimension${r.added === 1 ? '' : 's'}`;
    set({ message: r.dof === 0 ? `${n}; the sketch is fully defined.` : `${n}; ${r.dof} DOF left.` });
}

/** Fully Define Sketch with its options (the form's Calculate); returns what happened, as the status line says it. */
export function fullyDefineSketchWith(options: FullyDefineOptions): { text: string; isError: boolean } {
    if (!solverReady()) {
        return { text: 'The solver is still loading; try again in a moment.', isError: true };
    }
    const s = get();
    const r = fullyDefineWith(s.geometry, options);
    if ('error' in r) {
        set({ message: r.error });
        return { text: r.error, isError: true };
    }
    const left = r.dof === 0 ? 'the sketch is fully defined' : `${r.dof} degree${r.dof === 1 ? '' : 's'} of freedom left`;
    if (!r.relations && !r.dimensions) {
        const text = r.dof === 0 ? 'The sketch is fully defined already.' : `Nothing could be added; ${left}.`;
        set({ message: text });
        return { text, isError: false };
    }
    // New dimensions sit where the scheme placed them.
    const before = new Set(s.geometry.constraints.map((c) => c.id));
    const labels = { ...s.labels, ...Object.fromEntries(r.g.constraints.flatMap((c) => (!before.has(c.id) && isDimension(c) && c.at ? [[c.id, c.at]] : []))) };
    if (!commit(r.g, { labels })) {
        return { text: get().message ?? 'Not applied.', isError: true };
    }
    const text = `Added ${r.relations} relation${r.relations === 1 ? '' : 's'} and ${r.dimensions} dimension${r.dimensions === 1 ? '' : 's'}; ${left}.`;
    set({ message: text });
    return { text, isError: false };
}
