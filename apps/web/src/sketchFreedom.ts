// What is still free in an under defined sketch: its separate parts with the degrees of freedom of each, and curve
// ends that lie on each other without being joined (they look closed, but each end moves by itself).

import type { SketchGeometry } from '@jarvis/core';
import { AXIS_U, AXIS_V, ORIGIN, pointOf, solveGeometry, solverReady } from './solver';
import { constraintRefs } from './sketchGeometry';
import { curveEndIds, curvePointIds } from './sketchCurves';
import { mergePoints } from './sketchRepair';
import { unmetConstraints } from './sketchCheck';

/** Ends closer than this (mm) lie on each other. */
const ON = 1e-6;

const ground = (id: string) => id === ORIGIN || id === AXIS_U || id === AXIS_V;

export interface SketchPart {
    curves: string[];
    points: string[];
    /** Relations and dimensions on it. */
    constraints: string[];
}

/** The parts of a sketch that share no point, curve or relation (the origin and axes join nothing). */
export function sketchParts(g: SketchGeometry): SketchPart[] {
    const parent = new Map<string, string>([...g.points, ...g.curves].filter((x) => !ground(x.id)).map((x) => [x.id, x.id]));
    const find = (id: string): string => {
        let root = id;
        while (parent.get(root) !== root) {
            root = parent.get(root)!;
        }
        parent.set(id, root);
        return root;
    };
    const join = (ids: string[]) => {
        const own = ids.filter((id) => parent.has(id));
        own.slice(1).forEach((id) => parent.set(find(id), find(own[0])));
    };
    g.curves.forEach((c) => join([c.id, ...curvePointIds(c)]));
    g.constraints.forEach((c) => join(constraintRefs(c)));
    const parts = new Map<string, SketchPart>();
    const partOf = (id: string): SketchPart => {
        const root = find(id);
        const part = parts.get(root) ?? { curves: [], points: [], constraints: [] };
        parts.set(root, part);
        return part;
    };
    g.points.filter((p) => parent.has(p.id)).forEach((p) => partOf(p.id).points.push(p.id));
    g.curves.forEach((c) => partOf(c.id).curves.push(c.id));
    for (const c of g.constraints) {
        const on = constraintRefs(c).find((id) => parent.has(id));
        if (on) {
            partOf(on).constraints.push(c.id);
        }
    }
    return [...parts.values()];
}

/** The parts that can still move, the freest first; null when it cannot be told (items held outside the relations). */
export function freeParts(g: SketchGeometry): (SketchPart & { dof: number })[] | null {
    const plain = new Set(['points', 'curves', 'constraints', 'pictures']);
    const others = Object.entries(g).some(([key, value]) => !plain.has(key) && Array.isArray(value) && value.length > 0);
    if (!solverReady() || others || g.curves.some((c) => c.kind === 'spline' && !!c.fit)) {
        return null;
    }
    return sketchParts(g).map((part) => {
        const own = new Set([...part.points, ...part.curves, ...part.constraints]);
        const alone: SketchGeometry = {
            points: g.points.filter((p) => own.has(p.id) || p.id === ORIGIN),
            curves: g.curves.filter((c) => own.has(c.id)),
            constraints: g.constraints.filter((c) => own.has(c.id)),
        };
        return { ...part, dof: solveGeometry(alone).dof };
    }).filter((part) => part.dof > 0).sort((a, b) => b.dof - a.dof);
}

/** Pairs of curve ends that lie on each other but are two points, with no Coincident relation between them. */
export function unjoinedEnds(g: SketchGeometry): [string, string][] {
    const ends = [...new Set(g.curves.filter((c) => !c.construction).flatMap(curveEndIds))].flatMap((id) => {
        const p = pointOf(g, id);
        return p && !p.fixed ? [{ id, u: p.u, v: p.v }] : [];
    });
    // Ends already held together, also through a third one.
    const parent = new Map(ends.map((e) => [e.id, e.id]));
    const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
    for (const c of g.constraints) {
        if (c.kind === 'coincident' && !c.suppressed && parent.has(c.a) && parent.has(c.b)) {
            parent.set(find(c.b), find(c.a));
        }
    }
    const sorted = ends.sort((a, b) => a.u - b.u);
    const out: [string, string][] = [];
    for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length && sorted[j].u - sorted[i].u <= ON; j++) {
            const [a, b] = [sorted[i], sorted[j]];
            if (Math.abs(a.v - b.v) <= ON && find(a.id) !== find(b.id)) {
                parent.set(find(b.id), find(a.id));
                out.push([a.id, b.id]);
            }
        }
    }
    return out;
}

/** Makes one point of each such pair. A pair whose joining would over define the sketch is left as it is. */
export function joinEnds(g: SketchGeometry): { g: SketchGeometry; joined: number } {
    let out = g;
    let joined = 0;
    const became = new Map<string, string>();
    const now = (id: string): string => (became.has(id) ? now(became.get(id)!) : id);
    const before = solverReady() ? solveGeometry(g).redundant.length : 0;
    for (const [a, b] of unjoinedEnds(g)) {
        const [keep, drop] = [now(a), now(b)];
        const next = mergePoints(out, keep, drop);
        const r = solveGeometry(next);
        if (r.ok && r.redundant.length <= before && !unmetConstraints(r.geometry).length) {
            out = next;
            became.set(drop, keep);
            joined++;
        }
    }
    return { g: out, joined };
}
