// SketchXpert's Diagnose: the sets of relations and dimensions whose removal leaves the sketch solvable and no longer
// over defined, found by trying the ones on the part in conflict (one at a time, then in pairs).

import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { solveGeometry, solverReady } from './solver';
import { unmetConstraints } from './sketchCheck';
import { sketchParts } from './sketchFreedom';
import { isModelLock, sketchLockSource } from './sketchModel';

export interface XpertSolution {
    /** The relations and dimensions this solution deletes. */
    remove: string[];
    /** The sketch as it solves without them. */
    geometry: SketchGeometry;
}

/** Whether the sketch has a problem SketchXpert deals with, and which items are involved. */
export function sketchProblems(g: SketchGeometry): { ok: boolean; involved: string[] } {
    if (!solverReady()) {
        return { ok: true, involved: [] };
    }
    const r = solveGeometry(g);
    const unmet = r.ok ? unmetConstraints(r.geometry).filter((id) => g.constraints.some((c) => c.id === id)) : [];
    const involved = [...new Set([...r.conflicting, ...r.redundant, ...unmet])];
    return { ok: r.ok && !unmet.length && !r.redundant.length, involved };
}

function without(g: SketchGeometry, ids: string[]): SketchGeometry {
    const gone = new Set(ids);
    return { ...g, constraints: g.constraints.filter((c) => !gone.has(c.id)) };
}

/** Solves `g` and tells whether it is sound: solved, every relation met, nothing repeating another. */
function sound(g: SketchGeometry): SketchGeometry | null {
    const r = solveGeometry(g);
    return r.ok && !r.redundant.length && !unmetConstraints(r.geometry).length ? r.geometry : null;
}

/** Diagnose stops looking after this long (ms): what it found by then is shown. */
const BUDGET = 2000;

/**
 * What Diagnose tries to delete. The solver names only one relation of those that repeat each other, so everything on
 * the same part of the sketch is tried too, the latest first; locks on converted geometry come last, as deleting one
 * sets the reference itself loose.
 */
function candidates(g: SketchGeometry, involved: string[]): string[] {
    const near = new Set(sketchParts(g).filter((p) => !involved.length || p.constraints.some((id) => involved.includes(id))).flatMap((p) => p.constraints));
    involved.forEach((id) => near.add(id));
    const lock = (c: SketchConstraint) => (isModelLock(c) || sketchLockSource(c) ? 1 : 0);
    return g.constraints.filter((c) => near.has(c.id) && !c.suppressed && !('driven' in c && c.driven))
        .reverse().sort((a, b) => lock(a) - lock(b)).map((c) => c.id);
}

/** How far the furthest point moves (mm). */
function moved(from: SketchGeometry, to: SketchGeometry): number {
    const was = new Map(from.points.map((p) => [p.id, p]));
    return Math.max(0, ...to.points.map((p) => {
        const q = was.get(p.id);
        return q ? Math.hypot(p.u - q.u, p.v - q.v) : 0;
    }));
}

/**
 * Diagnose: every single item, else every pair, whose removal makes the sketch sound; with more wrong than that, one
 * solution that deletes as many as it takes. Solutions that leave the drawing where it is come first. At most `limit`.
 */
export function diagnose(g: SketchGeometry, limit = 24): XpertSolution[] {
    const { ok, involved } = sketchProblems(g);
    if (ok) {
        return [];
    }
    const until = performance.now() + BUDGET;
    const late = () => performance.now() > until;
    const pool = candidates(g, involved);
    const out: XpertSolution[] = [];
    const attempt = (remove: string[]) => {
        const geometry = sound(without(g, remove));
        if (geometry) {
            out.push({ remove, geometry });
        }
    };
    for (const id of pool) {
        if (late()) {
            break;
        }
        attempt([id]);
    }
    if (!out.length) {
        const few = [...new Set([...involved, ...pool])].slice(0, 14);
        for (let i = 0; i < few.length && out.length < limit && !late(); i++) {
            for (let j = i + 1; j < few.length; j++) {
                attempt([few[i], few[j]]);
            }
        }
    }
    if (!out.length) {
        // Wrong in several places: the latest item involved goes, again and again, until the sketch is sound.
        const remove: string[] = [];
        for (let left = involved; left.length && remove.length < g.constraints.length;) {
            const next = pool.find((id) => left.includes(id) && !remove.includes(id));
            if (!next) {
                break;
            }
            remove.push(next);
            left = sketchProblems(without(g, remove)).involved;
        }
        if (remove.length) {
            attempt(remove);
        }
    }
    const still = (s: XpertSolution) => (moved(g, s.geometry) < 1e-3 ? 0 : 1);
    const locks = (s: XpertSolution) => (s.remove.some((id) => isModelLock({ id }) || sketchLockSource({ id })) ? 1 : 0);
    return out.sort((a, b) => locks(a) - locks(b) || still(a) - still(b)).slice(0, limit);
}
