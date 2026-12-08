// Segment groups made before the Equidistant relation: their spacing was held by a construction chord between every
// two neighbouring points, all Equal. Opening such a sketch puts one Equidistant relation in their place, unless
// something else uses a chord, or the sketch would not solve to the same place.

import type { SketchCurve, SketchGeometry, SketchSegmentGroup } from '@jarvis/core';
import { constraintRefs } from './sketchGeometry';
import { solveGeometry } from './solver';

const SAME = 1e-6;

export interface SegmentUpgrade {
    g: SketchGeometry;
    rebuilt: number;
    chords: number;
    left: { group: string; reason: 'referred' | 'moved' }[];
}

const curveOf = (g: SketchGeometry, id: string): SketchCurve | undefined => g.curves.find((c) => c.id === id);

export const hasOldSegments = (g: SketchGeometry): boolean => (g.segments ?? []).some((s) => s.chords.length > 0);

/** The group's points in order along its chords, whether they close round, and the centre for two opposite points. */
function order(g: SketchGeometry, group: SketchSegmentGroup): { points: string[]; closed: boolean; centre?: string } | null {
    const chords = group.chords.map((id) => curveOf(g, id));
    if (chords.some((c) => c?.kind !== 'line')) {
        return null;
    }
    const lines = chords as Extract<SketchCurve, { kind: 'line' }>[];
    const points = [lines[0].a, ...lines.map((l) => l.b)];
    if (lines.some((l, i) => i > 0 && l.a !== lines[i - 1].b)) {
        return null;
    }
    const entity = curveOf(g, group.curve);
    const pieces = (group.pieces ?? []).map((id) => curveOf(g, id));
    const first = pieces[0];
    const last = pieces[pieces.length - 1];
    const round = group.mode === 'points' ? entity?.kind === 'circle'
        : first?.kind === 'arc' && last?.kind === 'arc' && last.end === first.start;
    const centre = entity && (entity.kind === 'circle' || entity.kind === 'arc') ? entity.center : undefined;
    if (round && points.length > 2 && points[points.length - 1] === points[0]) {
        return { points: points.slice(0, -1), closed: true };
    }
    if (round && points.length === 2) {
        return centre ? { points, closed: true, centre } : null;
    }
    return round ? null : { points, closed: false };
}

/**
 * Puts one Equidistant relation in place of the chords of every old segment group. A group stays as it is when a
 * relation other than its own, a path, a pattern or a feature (`held` lines) uses one of its chords, or when the
 * sketch would then not solve with everything where it is.
 */
export function rebuildOldSegments(g0: SketchGeometry, held: Set<string> = new Set()): SegmentUpgrade {
    let g = g0;
    let rebuilt = 0;
    let chords = 0;
    const left: SegmentUpgrade['left'] = [];
    for (const group of g0.segments ?? []) {
        if (!group.chords.length) {
            continue;
        }
        const mine = new Set(group.chords);
        const ordered = order(g, group);
        // The group's own relations: Equal between its chords, and the centre held on the one chord of two points.
        const own = (k: SketchGeometry['constraints'][number]) => (k.kind === 'equal' && mine.has(k.a) && mine.has(k.b))
            || (k.kind === 'pointOnCurve' && mine.has(k.curve) && k.point === ordered?.centre);
        const used = group.chords.some((id) => held.has(id))
            || g.constraints.some((k) => !own(k) && constraintRefs(k).some((id) => mine.has(id)))
            || (g.paths ?? []).some((p) => p.curves.some((id) => mine.has(id)))
            || (g.patterns ?? []).some((p) => p.seed.some((id) => mine.has(id)));
        if (!ordered || used) {
            left.push({ group: group.id, reason: 'referred' });
            continue;
        }
        const ids = new Set(g.constraints.map((k) => k.id));
        let n = 1;
        while (ids.has(`k${n}`)) {
            n += 1;
        }
        const relation = `k${n}`;
        const next: SketchGeometry = {
            ...g,
            curves: g.curves.filter((c) => !mine.has(c.id)),
            constraints: [
                ...g.constraints.filter((k) => !own(k)),
                { id: relation, kind: 'equidistant', points: ordered.points, ...(ordered.closed ? { closed: true } : {}), ...(ordered.centre ? { centre: ordered.centre } : {}) },
            ],
            segments: (g.segments ?? []).map((s) => (s.id === group.id ? { ...s, chords: [], relation } : s)),
        };
        const solved = solveGeometry(next);
        const was = new Map(g.points.map((p) => [p.id, p]));
        const still = solved.ok && solved.redundant.length <= solveGeometry(g).redundant.length && solved.geometry.points.every((p) => {
            const q = was.get(p.id);
            return !q || (Math.abs(p.u - q.u) <= SAME && Math.abs(p.v - q.v) <= SAME);
        });
        if (!still) {
            left.push({ group: group.id, reason: 'moved' });
            continue;
        }
        g = next;
        rebuilt += 1;
        chords += group.chords.length;
    }
    return { g, rebuilt, chords, left };
}

/** The message line's note about the segment groups; null when there was none of the old form. */
export function segmentUpgradeNotice(u: Pick<SegmentUpgrade, 'rebuilt' | 'chords' | 'left'>, unsolved = false): string | null {
    const parts: string[] = [];
    const n = u.rebuilt;
    if (n && !unsolved) {
        parts.push(`${n} segment group${n === 1 ? ' now uses' : 's now use'} the Equidistant relation: ${u.chords} construction chord${u.chords === 1 ? ' is' : 's are'} gone.`);
    }
    const m = u.left.length + (unsolved ? n : 0);
    if (m) {
        const why = [...new Set([
            ...u.left.map((x) => (x.reason === 'referred' ? 'relations or dimensions refer to their chords' : 'the change would move geometry')),
            ...(unsolved && n ? ['the changed sketch would not solve'] : []),
        ])];
        parts.push(`${m} segment group${m === 1 ? '' : 's'} in the old form ${m === 1 ? 'was' : 'were'} left with ${m === 1 ? 'its' : 'their'} chords (${why.join('; ')}).`);
    }
    return parts.length ? parts.join(' ') : null;
}
