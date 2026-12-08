// Offsets made before the Offset relation: each offset piece was held by a construction rib of its own (from a point
// held on the original, square across, equal to the first rib), a fan of helper lines along the whole chain. Opening
// such a sketch turns each of those ribs into an Offset relation on its piece, unless something else holds on to the
// rib or its point, or the sketch would not solve to the same place.

import type { SketchConstraint, SketchCurve, SketchGeometry } from '@jarvis/core';
import { constraintRefs } from './sketchGeometry';
import { curvePointIds } from './sketchCurves';
import { solveGeometry } from './solver';

const SAME = 1e-6;

export type OffsetLeft = { root: string; reason: 'referred' | 'moved' };

export interface OffsetUpgrade {
    g: SketchGeometry;
    /** Offsets (one per first rib) whose ribs became Offset relations, and how many ribs went. */
    rebuilt: number;
    ribs: number;
    left: OffsetLeft[];
}

/** One rib of the old form: the rib, its point on the original, the original, its offset piece, and its relations. */
interface OldRib {
    rib: string;
    foot: string;
    original: string;
    piece: string;
    /** The rib's relations: equal to the first rib, square across, its point on the original; a line's parallel. */
    relations: string[];
}

const curveOf = (g: SketchGeometry, id: string): SketchCurve | undefined => g.curves.find((c) => c.id === id);
const live = (g: SketchGeometry) => g.constraints.filter((k) => !k.suppressed);

/** The old rib `rib` (equal to `root`) as it was made, or null when it is not one. */
function oldRib(g: SketchGeometry, rib: string, equal: SketchConstraint): OldRib | null {
    const r = curveOf(g, rib);
    if (r?.kind !== 'line' || !r.construction) {
        return null;
    }
    const foot = r.a;
    const on = live(g).filter((k) => k.kind === 'pointOnCurve' && k.point === foot);
    if (on.length !== 1 || on[0].kind !== 'pointOnCurve') {
        return null;
    }
    const original = curveOf(g, on[0].curve);
    if (original?.kind !== 'line' && original?.kind !== 'arc') {
        return null;
    }
    const across = live(g).find((k) => (original.kind === 'line'
        ? k.kind === 'perpendicular' && ((k.a === rib && k.b === original.id) || (k.b === rib && k.a === original.id))
        : k.kind === 'pointOnCurve' && k.point === original.center && k.curve === rib));
    if (!across) {
        return null;
    }
    // The piece the rib reaches: a line from the rib's end, parallel to the original, or an arc round its centre.
    for (const c of g.curves) {
        if (c.id === rib || c.id === original.id || c.kind !== original.kind || !curvePointIds(c).includes(r.b)) {
            continue;
        }
        if (c.kind === 'arc' && original.kind === 'arc' && c.center === original.center) {
            return { rib, foot, original: original.id, piece: c.id, relations: [equal.id, across.id, on[0].id] };
        }
        const parallel = live(g).find((k) => k.kind === 'parallel' && ((k.a === c.id && k.b === original.id) || (k.b === c.id && k.a === original.id)));
        if (c.kind === 'line' && c.a === r.b && parallel) {
            return { rib, foot, original: original.id, piece: c.id, relations: [equal.id, across.id, on[0].id, parallel.id] };
        }
    }
    return null;
}

/** The old ribs of the sketch, by the first rib they are equal to. */
export function oldOffsetRibs(g: SketchGeometry): Map<string, OldRib[]> {
    const out = new Map<string, OldRib[]>();
    for (const k of live(g)) {
        if (k.kind !== 'equal') {
            continue;
        }
        const root = curveOf(g, k.b);
        if (root?.kind !== 'line' || !root.construction) {
            continue;
        }
        const found = oldRib(g, k.a, k);
        if (found) {
            out.set(k.b, [...(out.get(k.b) ?? []), found]);
        }
    }
    return out;
}

export const hasOldOffsets = (g: SketchGeometry): boolean => oldOffsetRibs(g).size > 0;

/** Whether anything but the rib's own relations uses the rib or its point (relations, paths, patterns, features). */
function referred(g: SketchGeometry, x: OldRib, held: Set<string>): boolean {
    if (held.has(x.rib)) {
        return true;
    }
    const own = new Set(x.relations);
    const mine = new Set([x.rib, x.foot]);
    if (g.constraints.some((k) => !own.has(k.id) && constraintRefs(k).some((id) => mine.has(id)))) {
        return true;
    }
    if (g.curves.some((c) => c.id !== x.rib && curvePointIds(c).includes(x.foot))) {
        return true;
    }
    if ((g.paths ?? []).some((p) => p.curves.includes(x.rib))) {
        return true;
    }
    return (g.patterns ?? []).some((p) => p.seed.includes(x.rib) || p.curves.includes(x.rib) || p.points.includes(x.foot));
}

/** The sketch with these old ribs made Offset relations to `root`. */
function converted(g: SketchGeometry, root: string, ribs: OldRib[]): SketchGeometry {
    const gone = new Set(ribs.flatMap((x) => x.relations));
    const curves = new Set(ribs.map((x) => x.rib));
    const points = new Set(ribs.map((x) => x.foot));
    const used = new Set(g.constraints.map((k) => k.id));
    let n = 1;
    const fresh = () => {
        while (used.has(`k${n}`)) {
            n += 1;
        }
        used.add(`k${n}`);
        return `k${n}`;
    };
    return {
        ...g,
        points: g.points.filter((p) => !points.has(p.id)),
        curves: g.curves.filter((c) => !curves.has(c.id)),
        constraints: [
            ...g.constraints.filter((k) => !gone.has(k.id)),
            ...ribs.map((x): SketchConstraint => ({ id: fresh(), kind: 'offset', a: x.original, b: x.piece, rib: root })),
        ],
    };
}

/** Every point that stays is where it was (within 1e-6), and every circle keeps its radius. */
function samePlaces(before: SketchGeometry, after: SketchGeometry): boolean {
    const was = new Map(before.points.map((p) => [p.id, p]));
    const radius = new Map(before.curves.flatMap((c) => (c.kind === 'circle' ? [[c.id, c.radius] as const] : [])));
    return after.points.every((p) => {
        const q = was.get(p.id);
        return !q || (Math.abs(p.u - q.u) <= SAME && Math.abs(p.v - q.v) <= SAME);
    }) && after.curves.every((c) => c.kind !== 'circle' || !radius.has(c.id) || Math.abs(c.radius - radius.get(c.id)!) <= SAME);
}

/**
 * Turns the ribs of every old offset into Offset relations (one per piece). An offset stays as it is when a rib or
 * its point is used by anything else (`held`: lines the part's features name), or when the sketch would then not
 * solve with everything where it is.
 */
export function rebuildOldOffsets(g0: SketchGeometry, held: Set<string> = new Set()): OffsetUpgrade {
    let g = g0;
    let rebuilt = 0;
    let ribs = 0;
    const left: OffsetLeft[] = [];
    for (const [root, list] of oldOffsetRibs(g0)) {
        if (list.some((x) => referred(g, x, held))) {
            left.push({ root, reason: 'referred' });
            continue;
        }
        const next = converted(g, root, list);
        const solved = solveGeometry(next);
        if (!solved.ok || solved.redundant.length > solveGeometry(g).redundant.length || !samePlaces(g, solved.geometry)) {
            left.push({ root, reason: 'moved' });
            continue;
        }
        g = next;
        rebuilt += 1;
        ribs += list.length;
    }
    return { g, rebuilt, ribs, left };
}

/** The message line's note about the offsets; null when there was none of the old form. */
export function offsetUpgradeNotice(u: Pick<OffsetUpgrade, 'rebuilt' | 'ribs' | 'left'>, unsolved = false): string | null {
    const parts: string[] = [];
    const n = u.rebuilt;
    if (n && !unsolved) {
        parts.push(`${n} offset${n === 1 ? '' : 's'} now ${n === 1 ? 'uses' : 'use'} Offset relations: ${u.ribs} helper rib${u.ribs === 1 ? ' is' : 's are'} gone.`);
    }
    const m = u.left.length + (unsolved ? n : 0);
    if (m) {
        const why = [...new Set([
            ...u.left.map((x) => (x.reason === 'referred' ? 'relations or dimensions refer to their ribs' : 'the change would move geometry')),
            ...(unsolved && n ? ['the changed sketch would not solve'] : []),
        ])];
        parts.push(`${m} offset${m === 1 ? '' : 's'} in the old form ${m === 1 ? 'was' : 'were'} left with ${m === 1 ? 'its' : 'their'} ribs (${why.join('; ')}).`);
    }
    return parts.length ? parts.join(' ') : null;
}
