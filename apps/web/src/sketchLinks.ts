// On Edge relations between the sketches of a part: which curve of another sketch a converted curve is, the open
// sketch brought up to date when it opens, and the sketches that follow one that is saved, saved with it.

import type { Feature, Sketch, SketchGeometry, SketchRegion } from '@jarvis/core';
import { curvePointIds } from './sketchCurves';
import { geometryOpenChains, geometryProfiles } from './sketchGeometry';
import { planeFrame } from './sketchMath';
import { otherSketchCurves } from './sketchModel';
import { followSources, isOnEdge, linkToSources, type Source } from './sketchOnEdge';
import { regionAt, regionsOf } from './regionPick';
import { commit, get, set } from './sketcher/state';
import { useSketcher } from './sketcher';
import { solveGeometry, solverReady } from './solver';

/** The curves of the earlier sketches, as they are now on the open sketch's plane. */
export function openSources(): Source[] {
    const s = get();
    return otherSketchCurves(s.context, planeFrame(s.plane, s.offset, s.context));
}

const stepName = (id: string) => get().context.find((f) => f.id === id)?.name ?? id;

/** Brings the open sketch up to its sources (no undo step: the sketch was not edited). */
export function followNow(): void {
    const s = get();
    if (!s.geometry.constraints.some((k) => isOnEdge(k) && k.from)) {
        return;
    }
    const r = followSources(s.geometry, openSources());
    const gone = [...new Set(r.lost.map((k) => stepName(k.from!.step)))];
    const note = gone.length ? `${r.lost.length} curve${r.lost.length === 1 ? ' has' : 's have'} lost the curve of ${gone.join(', ')} they came from; they stay where they were.` : null;
    if (r.moved) {
        const solved = solveGeometry(r.g);
        if (!solved.ok) {
            set({ message: 'The sketch this one is linked to changed, and the relations here cannot follow it.' });
            return;
        }
        set({ geometry: solved.geometry, dof: solved.dof, redundant: solved.redundant, conflicting: [], message: note });
    } else if (note) {
        set({ message: note });
    }
}

let watching = false;

/** Follows the sources each time a sketch is opened (once). */
export function watchLinks(): void {
    if (watching) {
        return;
    }
    watching = true;
    useSketcher.subscribe((s, prev) => {
        if (s.active && s.edit?.featureId && (!prev.active || prev.edit?.featureId !== s.edit.featureId)) {
            const id = s.edit.featureId;
            // After the opening solve.
            setTimeout(() => {
                if (get().active && get().edit?.featureId === id && solverReady()) {
                    followNow();
                }
            }, 0);
        }
    });
}

watchLinks();

type Pt = [number, number];
type Holder = Feature & { sketch?: Sketch; sketchRef?: string; profile?: { sketchRef?: string }; regions?: Pt[] };
export interface FollowUpdate {
    id: string;
    sketch?: Sketch;
    regions?: Pt[];
}

/** The picked points moved with their regions; null when the regions are no longer the same ones. */
function movedPicks(picks: Pt[], was: SketchRegion[], now: SketchRegion[]): Pt[] | null {
    const same = was.length === now.length && was.every((r, i) => r.loops.length === now[i].loops.length);
    const out = picks.map((p) => {
        const i = regionAt(was, p);
        return i < 0 || regionAt(now, p) === i ? p : now[i]?.at;
    });
    return same ? out : picks.every((p) => regionAt(now, p) >= 0) ? picks : null;
}

/**
 * The later sketches that follow the sketch of step `changed`, now `sketch`, and those that follow them in turn: what
 * to save with it, and the regions that steps use of them. `failed`: names of steps that cannot follow (left as they are).
 */
export function followers(features: Feature[], changed: string, sketch: Sketch): { updates: FollowUpdate[]; failed: string[] } {
    const now = [...features] as Holder[];
    const first = now.findIndex((f) => f.id === changed);
    const updates: FollowUpdate[] = [];
    const failed: string[] = [];
    if (first < 0 || !solverReady()) {
        return { updates, failed };
    }
    now[first] = { ...now[first], sketch } as Holder;
    const moved = new Set([changed]);
    const regionsBefore = new Map<string, SketchRegion[]>();
    for (let i = first + 1; i < now.length; i++) {
        const f = now[i];
        const own = f.sketch;
        const uses = f.sketchRef ?? f.profile?.sketchRef;
        if (uses && regionsBefore.has(uses) && f.regions?.length) {
            const source = now.find((x) => x.id === uses)?.sketch;
            const regions = movedPicks(f.regions, regionsBefore.get(uses)!, source?.regions ?? []);
            if (!regions) {
                failed.push(f.name ?? f.id);
            } else if (regions.some((p, k) => p !== f.regions![k])) {
                updates.push({ id: f.id, regions });
            }
            continue;
        }
        const g = own?.geometry;
        if (!own || !g?.constraints.some((k) => isOnEdge(k) && k.from && moved.has(k.from.step))) {
            continue;
        }
        const before = now.slice(0, i);
        const r = followSources(g, otherSketchCurves(before, planeFrame(own.plane, own.offset ?? 0, before)));
        if (!r.moved) {
            continue;
        }
        const solved = solveGeometry(r.g);
        if (!solved.ok) {
            failed.push(f.name ?? f.id);
            continue;
        }
        const geometry = solved.geometry;
        const regions = regionsOf(geometry);
        const open = geometryOpenChains(geometry);
        const { regions: _r, open: _o, ...rest } = own;
        const next: Sketch = {
            ...rest, geometry, profiles: geometryProfiles(geometry).profiles, ...(regions.length ? { regions } : {}), ...(open.length ? { open } : {}),
        };
        const picks = f.regions?.length ? movedPicks(f.regions, own.regions ?? [], regions) : undefined;
        if (picks === null) {
            failed.push(f.name ?? f.id);
            continue;
        }
        now[i] = { ...f, sketch: next } as Holder;
        moved.add(f.id);
        regionsBefore.set(f.id, own.regions ?? []);
        updates.push({ id: f.id, sketch: next, ...(picks ? { regions: picks } : {}) });
    }
    return { updates, failed };
}

// ---- Linking curves that lie on another sketch ---------------------------------------------------------------------

/** The selected curves that lie on a curve of an earlier sketch and are not held on it. */
export function linkable(g: SketchGeometry, curves: string[]): string[] {
    return curves.length ? linkToSources(g, curves, openSources()).linked : [];
}

/** Holds these curves on the sketch curves they lie on; relations the edge makes superfluous go. */
export function linkCurves(curves: string[]): void {
    const g = get().geometry;
    const before = solveGeometry(g).redundant.length;
    let out = g;
    let done = 0;
    let left = 0;
    const sources = openSources();
    for (const id of curves) {
        const r = linkToSources(out, [id], sources);
        if (!r.linked.length) {
            continue;
        }
        const c = out.curves.find((x) => x.id === id)!;
        const own = new Set([id, ...curvePointIds(c)]);
        // As it is, else without the relations on the curve that now repeat what the edge holds.
        let next: SketchGeometry | null = r.g;
        for (let i = 0; next && i < 12; i++) {
            const solved = solveGeometry(next);
            if (solved.ok && solved.redundant.length <= before) {
                break;
            }
            const extra = [...solved.redundant, ...solved.conflicting]
                .find((k) => next!.constraints.some((x) => x.id === k && (x.kind === 'pointOnCurve' || x.kind === 'coincident') && ('point' in x ? own.has(x.point) : own.has(x.a) || own.has(x.b))));
            next = extra ? { ...next, constraints: next.constraints.filter((k) => k.id !== extra) } : null;
        }
        const solved = next && solveGeometry(next);
        if (next && solved?.ok && solved.redundant.length <= before) {
            out = next;
            done++;
        } else {
            left++;
        }
    }
    if (done && commit(out)) {
        set({ message: `Linked ${done} curve${done === 1 ? '' : 's'} to the sketch they came from${left ? `; ${left} left free: other relations already hold them` : ''}.` });
    } else if (!done) {
        set({ message: left ? 'Other relations already hold these curves: linking them would over define the sketch.' : 'These curves do not lie on a curve of an earlier sketch.' });
    }
}
