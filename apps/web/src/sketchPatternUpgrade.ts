// Patterns made before instances were placed from the original (their records have no frame): each instance was tied
// by its own construction lines and relations, a fan of helper lines that buries the sketch and slows every solve.
// Opening such a sketch makes them again in the current form, unless something else holds on to what they made.

import type { SketchCurve, SketchGeometry, SketchPatternRecord } from '@jarvis/core';
import { constraintRefs } from './sketchGeometry';
import { curvePointIds } from './sketchCurves';
import { pointOf } from './solver';
import { editPattern } from './sketchPatternRecord';
import { circularSketchPattern, linearSketchPattern, type CircularPatternOptions, type LinearPatternOptions } from './sketchPattern';

const SAME = 1e-6;

export const isOldPattern = (r: SketchPatternRecord): boolean => !r.frame && !r.placed;

type Reason = 'referred' | 'moved' | 'error';

export interface PatternUpgrade {
    g: SketchGeometry;
    rebuilt: number;
    /** Old patterns left as they are, and why. */
    left: { id: string; reason: Reason; error?: string }[];
}

function make(kind: SketchPatternRecord['kind']) {
    return (g: SketchGeometry, seed: string[], o: object) => (kind === 'linear'
        ? linearSketchPattern(g, seed, o as LinearPatternOptions)
        : circularSketchPattern(g, seed, o as CircularPatternOptions));
}

/** Sketch lines the part's features name (a revolve axis, an axis on a sketch line), outside the sketches themselves. */
export function linesHeldByFeatures(features: readonly unknown[]): Set<string> {
    const out = new Set<string>();
    const walk = (v: unknown, key: string): void => {
        if (key === 'sketch' || key === 'geometry') {
            return;
        }
        if (typeof v === 'string') {
            if (key === 'line') {
                out.add(v);
            }
        } else if (Array.isArray(v)) {
            v.forEach((x) => walk(x, key));
        } else if (v && typeof v === 'object') {
            Object.entries(v).forEach(([k, x]) => walk(x, k));
        }
    };
    features.forEach((f) => walk(f, ''));
    return out;
}

/** Whether anything besides the pattern's own relations uses what the pattern made. */
function referred(g: SketchGeometry, r: SketchPatternRecord, held: Set<string>): boolean {
    const own = new Set([...r.curves, ...r.points]);
    const ownRelations = new Set(r.constraints);
    if (r.curves.some((id) => held.has(id))) {
        return true;
    }
    if (g.constraints.some((k) => !ownRelations.has(k.id) && constraintRefs(k).some((x) => own.has(x)))) {
        return true;
    }
    if ((g.paths ?? []).some((p) => p.curves.some((c) => own.has(c)) || (p.belt?.pulleys ?? []).some((c) => own.has(c)))) {
        return true;
    }
    return (g.patterns ?? []).some((o) => o.id !== r.id
        && (o.seed.some((c) => own.has(c)) || Object.values(o.options).some((v) => typeof v === 'string' && own.has(v))));
}

/** A curve as numbers: its points' places and its own numeric values (radius and the like). */
function shape(g: SketchGeometry, c: SketchCurve): number[] {
    const out: number[] = [];
    for (const id of curvePointIds(c)) {
        const p = pointOf(g, id);
        out.push(p?.u ?? NaN, p?.v ?? NaN);
    }
    for (const k of Object.keys(c).sort()) {
        const v = (c as unknown as Record<string, unknown>)[k];
        if (typeof v === 'number') {
            out.push(v);
        }
    }
    return out;
}

/** Every real (not construction) curve the old pattern made has its twin, in the same place, in the new one. */
function samePlaces(before: SketchGeometry, old: SketchPatternRecord, after: SketchGeometry, made: SketchPatternRecord): boolean {
    const real = (g: SketchGeometry, ids: string[]) => {
        const set = new Set(ids);
        return g.curves.filter((c) => set.has(c.id) && !c.construction).map((c) => ({ kind: c.kind, at: shape(g, c) }));
    };
    const was = real(before, old.curves);
    const now = real(after, made.curves);
    if (was.length !== now.length) {
        return false;
    }
    const taken = new Array<boolean>(now.length).fill(false);
    return was.every((w) => {
        const i = now.findIndex((n, k) => !taken[k] && n.kind === w.kind && n.at.length === w.at.length
            && n.at.every((x, j) => Math.abs(x - w.at[j]) <= SAME));
        if (i < 0) {
            return false;
        }
        taken[i] = true;
        return true;
    });
}

/**
 * Makes every pattern of the old form again with the current code, keeping its id and options. A pattern stays as it
 * is when relations, dimensions, paths, other patterns or the part's features (`held` lines) use what it made, when
 * the new one would not put the instances where they are, or when it cannot be made.
 */
export function rebuildOldPatterns(g0: SketchGeometry, held: Set<string> = new Set()): PatternUpgrade {
    let g = g0;
    let rebuilt = 0;
    const left: PatternUpgrade['left'] = [];
    for (const r of g0.patterns ?? []) {
        if (!isOldPattern(r)) {
            continue;
        }
        const current = g.patterns?.find((x) => x.id === r.id);
        if (!current) {
            continue;
        }
        if (referred(g, current, held)) {
            left.push({ id: r.id, reason: 'referred' });
            continue;
        }
        const next = editPattern(g, r.id, current.options, make(current.kind));
        if (typeof next === 'string') {
            left.push({ id: r.id, reason: 'error', error: next });
            continue;
        }
        const made = next.patterns?.find((x) => x.id === r.id);
        if (!made || !samePlaces(g, current, next, made)) {
            left.push({ id: r.id, reason: 'moved' });
            continue;
        }
        g = next;
        rebuilt += 1;
    }
    return { g, rebuilt, left };
}

/** The message line's note about what was done; null when there was no old pattern. */
export function upgradeNotice(u: Pick<PatternUpgrade, 'rebuilt' | 'left'>, unsolved = false): string | null {
    const parts: string[] = [];
    const n = u.rebuilt;
    if (n && !unsolved) {
        parts.push(`${n} pattern${n === 1 ? ' was' : 's were'} rebuilt in the current form: ${n === 1 ? 'its' : 'their'} helper lines are gone.`);
    }
    const why = (x: PatternUpgrade['left'][number]) => (x.reason === 'referred' ? 'relations or dimensions refer to its instances or helper lines'
        : x.reason === 'moved' ? 'rebuilding it would move its instances' : x.error ?? 'it cannot be made again');
    const reasons = [...new Set(u.left.map(why)), ...(unsolved && n ? ['the rebuilt sketch would not solve'] : [])];
    const m = u.left.length + (unsolved ? n : 0);
    if (m) {
        parts.push(`${m} pattern${m === 1 ? '' : 's'} in the old form ${m === 1 ? 'was' : 'were'} left as ${m === 1 ? 'it is' : 'they are'} (${reasons.join('; ')}).`);
    }
    return parts.length ? parts.join(' ') : null;
}
