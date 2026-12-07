// Pattern instances placed from their original. The solver solves the original and the pattern's small skeleton
// (the step: a spacing and direction, or an angle about a centre); every point of every instance is then put where
// the original's point lands under that step. The instances are held still while the solver runs, so a pattern of
// hundreds of instances adds no unknowns and no relations.

import type { SketchGeometry, SketchPatternRecord, SketchPoint } from '@jarvis/core';

type Pt = [number, number];

/** A point moved less than this is where it was. */
const SAME = 1e-12;

type Step = (i: number, j: number) => { to(p: Pt): Pt; back(p: Pt): Pt };

/** The pattern's step read from its skeleton as it stands, or null when the skeleton is gone. */
function stepOf(points: Map<string, SketchPoint>, r: SketchPatternRecord): Step | null {
    const at = (id?: string): Pt | null => {
        const p = id === 'origin' && !points.has(id) ? { u: 0, v: 0 } : id ? points.get(id) : undefined;
        return p ? [p.u, p.v] : null;
    };
    const anchor = at(r.frame?.anchor);
    if (!anchor) {
        return null;
    }
    if (r.kind === 'circular') {
        const c = at(r.frame!.centre);
        const next = at(r.frame!.next);
        if (!c || !next) {
            return null;
        }
        const [ax, ay, bx, by] = [anchor[0] - c[0], anchor[1] - c[1], next[0] - c[0], next[1] - c[1]];
        const angle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
        const turned = (a: number) => (p: Pt): Pt => {
            const [x, y, cos, sin] = [p[0] - c[0], p[1] - c[1], Math.cos(a), Math.sin(a)];
            return [c[0] + x * cos - y * sin, c[1] + x * sin + y * cos];
        };
        return (i) => ({ to: turned(angle * i), back: turned(-angle * i) });
    }
    const next = at(r.frame!.next);
    const next2 = at(r.frame!.next2);
    const d1: Pt = next ? [next[0] - anchor[0], next[1] - anchor[1]] : [0, 0];
    const d2: Pt = next2 ? [next2[0] - anchor[0], next2[1] - anchor[1]] : [0, 0];
    if ((r.placed ?? []).some((x) => (x.at[0] && !next) || (x.at[1] && !next2))) {
        return null;
    }
    return (i, j) => {
        const by: Pt = [d1[0] * i + d2[0] * j, d1[1] * i + d2[1] * j];
        return { to: (p) => [p[0] + by[0], p[1] + by[1]], back: (p) => [p[0] - by[0], p[1] - by[1]] };
    };
}

const placedRecords = (g: SketchGeometry) => (g.patterns ?? []).filter((r) => r.frame && r.placed?.length);

/** The instance points the solver must not move: all but the skeleton's own (the next instance's anchor). */
export function patternFollowers(g: SketchGeometry): Set<string> {
    const out = new Set<string>();
    for (const r of placedRecords(g)) {
        const own = new Set([r.frame!.next, r.frame!.next2]);
        for (const x of r.placed!) {
            for (const [, copy] of x.points) {
                if (!own.has(copy)) {
                    out.add(copy);
                }
            }
        }
    }
    return out;
}

/** The sketch with every pattern instance where its original and the pattern's step put it (the same object if there). */
export function placePatterns(g: SketchGeometry): SketchGeometry {
    const records = placedRecords(g);
    if (!records.length) {
        return g;
    }
    const points = new Map(g.points.map((p) => [p.id, p]));
    const moved = new Map<string, SketchPoint>();
    const radius = new Map<string, number>();
    const curves = new Map(g.curves.map((c) => [c.id, c]));
    for (const r of records) {
        const step = stepOf(points, r);
        if (!step) {
            continue;
        }
        const own = new Set([r.frame!.next, r.frame!.next2]);
        for (const x of r.placed!) {
            const { to } = step(x.at[0], x.at[1]);
            for (const [from, copy] of x.points) {
                const source = moved.get(from) ?? points.get(from);
                const target = points.get(copy);
                if (!source || !target || own.has(copy)) {
                    continue;
                }
                const [u, v] = to([source.u, source.v]);
                if (Math.abs(u - target.u) > SAME || Math.abs(v - target.v) > SAME) {
                    const next = { ...target, u, v };
                    moved.set(copy, next);
                    // A pattern of a pattern's instance reads the new place.
                    points.set(copy, next);
                }
            }
            for (const [from, copy] of x.curves) {
                const source = curves.get(from);
                const target = curves.get(copy);
                if (source?.kind === 'circle' && target?.kind === 'circle' && Math.abs(source.radius - target.radius) > SAME) {
                    radius.set(copy, source.radius);
                }
            }
        }
    }
    if (!moved.size && !radius.size) {
        return g;
    }
    return {
        ...g,
        points: moved.size ? g.points.map((p) => moved.get(p.id) ?? p) : g.points,
        curves: radius.size ? g.curves.map((c) => (c.kind === 'circle' && radius.has(c.id) ? { ...c, radius: radius.get(c.id)! } : c)) : g.curves,
    };
}

/** A pull on an instance's point, as the pull on the original's point that brings the instance there. */
export function pullOnOriginal<T extends { point: string; u: number; v: number }>(g: SketchGeometry, targets: T[]): T[] {
    const records = placedRecords(g);
    if (!records.length || !targets.length) {
        return targets;
    }
    const followers = patternFollowers(g);
    if (!targets.some((t) => followers.has(t.point))) {
        return targets;
    }
    const points = new Map(g.points.map((p) => [p.id, p]));
    const resolve = (t: T, depth = 0): T => {
        if (!followers.has(t.point) || depth > 8) {
            return t;
        }
        for (const r of records) {
            for (const x of r.placed!) {
                const pair = x.points.find(([, copy]) => copy === t.point);
                const step = pair && stepOf(points, r);
                if (pair && step) {
                    const [u, v] = step(x.at[0], x.at[1]).back([t.u, t.v]);
                    return resolve({ ...t, point: pair[0], u, v }, depth + 1);
                }
            }
        }
        return t;
    };
    // Two pulls that land on one point of the original: the first stands.
    const seen = new Set<string>();
    return targets.map((t) => resolve(t)).filter((t) => !seen.has(t.point) && !!seen.add(t.point));
}

/** Every id a relation names (any string it holds, at any depth). */
function named(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') {
        out.push(value);
    } else if (value && typeof value === 'object') {
        Object.values(value).forEach((v) => named(v, out));
    }
    return out;
}

function copyIds(records: SketchPatternRecord[]): { points: Set<string>; curves: Set<string> } {
    const points = new Set<string>();
    const curves = new Set<string>();
    for (const r of records) {
        for (const x of r.placed!) {
            x.points.forEach(([, copy]) => points.add(copy));
            x.curves.forEach(([, copy]) => curves.add(copy));
        }
        points.delete(r.frame!.next ?? '');
        points.delete(r.frame!.next2 ?? '');
    }
    return { points, curves };
}

/** Whether a relation refers to an instance (the sketch is then solved again once the instance has moved). */
export function instancesReferred(g: SketchGeometry): boolean {
    const records = placedRecords(g);
    if (!records.length || !g.constraints.length) {
        return false;
    }
    const { points, curves } = copyIds(records);
    return g.constraints.some((k) => named(k).some((id) => points.has(id) || curves.has(id)));
}

/**
 * What the solver is given of the instances: nothing of those no relation or path names (they are placed after the
 * solve and bring it nothing), and the others with their points held. `circles` are the instance circles it does
 * see: their radius is held too.
 */
export function forSolver(g: SketchGeometry, pointIds: (c: SketchGeometry['curves'][number]) => string[]): { g: SketchGeometry; circles: string[] } {
    const records = placedRecords(g);
    if (!records.length) {
        return { g, circles: [] };
    }
    const { points, curves } = copyIds(records);
    const told = new Set(named([g.constraints, g.paths ?? []]));
    const seenCurves = new Set<string>();
    const seenPoints = new Set<string>();
    const circles: string[] = [];
    for (const c of g.curves) {
        const copy = curves.has(c.id);
        if (!copy || told.has(c.id)) {
            seenCurves.add(c.id);
            pointIds(c).forEach((p) => seenPoints.add(p));
            if (copy && c.kind === 'circle') {
                circles.push(c.id);
            }
        }
    }
    return {
        g: {
            ...g,
            points: g.points
                .filter((p) => !points.has(p.id) || told.has(p.id) || seenPoints.has(p.id))
                .map((p) => (points.has(p.id) && !p.fixed ? { ...p, fixed: true } : p)),
            curves: g.curves.filter((c) => seenCurves.has(c.id)),
        },
        circles,
    };
}
