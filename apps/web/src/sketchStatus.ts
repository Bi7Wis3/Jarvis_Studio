// Which sketch entities are fully defined, for SolidWorks-style colours (black/white defined, blue under defined).
// PlaneGCS gives only the whole sketch's degrees of freedom, so each entity is probed: it is fully defined when
// pinning it down (its points held, a circle's radius fixed) takes no freedom away from the sketch.

import type { SketchGeometry } from '@jarvis/core';
import { ORIGIN, curveRadius, solveGeometry, solverReady } from './solver';
import { constraintRefs } from './sketchGeometry';
import { curvePointIds } from './sketchCurves';
import { rigidGroups } from './sketchBlockRigid';
import { patternFollowers } from './sketchPatternPlace';


/** Past this many points probing each entity in the whole sketch costs too much per change: it is probed in parts. */
const MAX_POINTS = 160;

/**
 * Ids of the points and curves that cannot move or change size any more. Everything when the sketch has no freedom
 * left; null when it cannot be told (solver not loaded, a conflict, or a very large sketch).
 */
export function definedEntities(g: SketchGeometry): Set<string> | null {
    if (!solverReady()) {
        return null;
    }
    if (g.points.length > MAX_POINTS) {
        return definedInParts(g);
    }
    const base = solveGeometry(g);
    if (!base.ok) {
        return null;
    }
    const all = [...g.points.map((p) => p.id), ...g.curves.map((c) => c.id)];
    if (base.dof === 0) {
        return new Set(all);
    }
    const geometry = base.geometry;
    const defined = new Set<string>([ORIGIN]);
    // A block instance is one rigid body: its points are defined together, when holding all of them takes no freedom.
    const groups = rigidGroups(geometry);
    const bodies = new Map<string[], boolean>();
    for (const p of geometry.points) {
        const group = groups.get(p.id);
        if (group) {
            if (!bodies.has(group)) {
                bodies.set(group, solveGeometry(geometry, { targets: [], hold: new Set(group) }).dof === base.dof);
            }
            if (bodies.get(group)) {
                defined.add(p.id);
            }
            continue;
        }
        if (p.fixed || p.id === ORIGIN || solveGeometry(geometry, { targets: [], hold: new Set([p.id]) }).dof === base.dof) {
            defined.add(p.id);
        }
    }
    for (const c of geometry.curves) {
        if (c.kind === 'line') {
            if (defined.has(c.a) && defined.has(c.b)) {
                defined.add(c.id);
            }
        } else if (c.kind === 'arc') {
            if (defined.has(c.center) && defined.has(c.start) && defined.has(c.end)) {
                defined.add(c.id);
            }
        } else if (c.kind !== 'circle') {
            // Ellipses, splines, parabolas and conics are set by their points (a conic's Rho is a fixed value).
            if (curvePointIds(c).every((id) => defined.has(id))) {
                defined.add(c.id);
            }
        } else if (defined.has(c.center)) {
            // The radius is free when fixing it takes a degree of freedom away.
            const radius = curveRadius(geometry, c.id) ?? c.radius;
            const probe: SketchGeometry = {
                ...geometry,
                constraints: [...geometry.constraints, { id: '__probe', kind: 'radius', curve: c.id, value: radius }],
            };
            if (solveGeometry(probe).dof === base.dof) {
                defined.add(c.id);
            }
        }
    }
    return defined;
}

/** The curve is defined by its points alone, all of them defined (a circle also needs its radius: see the callers). */
const pointsDefined = (c: SketchGeometry['curves'][number], defined: Set<string>): boolean => curvePointIds(c).every((id) => defined.has(id));

/**
 * definedEntities for a large sketch. The sketch falls into parts that share no free point, curve or relation (a
 * gear's teeth and the loose lines between them), and each part is probed on its own: small solves instead of one
 * solve of everything per point. Pattern instances are placed from their original, not solved, so each follows the
 * original's state. Null for sketches with items that hold geometry outside the relations (blocks, text, equation
 * curves, offsets, paths, fit splines).
 */
function definedInParts(g: SketchGeometry): Set<string> | null {
    const plain = new Set(['points', 'curves', 'constraints', 'patterns', 'pictures']);
    const others = Object.entries(g).some(([key, value]) => !plain.has(key) && Array.isArray(value) && value.length > 0);
    if (others || g.curves.some((c) => c.kind === 'spline' && !!c.fit)) {
        return null;
    }
    const base = solveGeometry(g);
    if (!base.ok) {
        return null;
    }
    const geometry = base.geometry;
    const all = [...geometry.points.map((p) => p.id), ...geometry.curves.map((c) => c.id)];
    if (base.dof === 0) {
        return new Set(all);
    }
    // Points the solver does not move: fixed ones and the instances of placed patterns. They bound the parts.
    const followers = patternFollowers(geometry);
    const copies = new Set((geometry.patterns ?? []).flatMap((r) => (r.placed ?? []).flatMap((x) => x.curves.map(([, copy]) => copy))));
    const held = new Set([ORIGIN, ...followers, ...geometry.points.filter((p) => p.fixed).map((p) => p.id)]);
    const pointById = new Map(geometry.points.map((p) => [p.id, p]));
    const curveById = new Map(geometry.curves.map((c) => [c.id, c]));

    // Parts: free points and curves joined by a curve's own points or by a relation.
    const parent = new Map<string, string>();
    const find = (id: string): string => {
        let root = id;
        while (parent.get(root) !== root) {
            root = parent.get(root)!;
        }
        parent.set(id, root);
        return root;
    };
    const join = (ids: string[]) => ids.slice(1).forEach((id) => parent.set(find(id), find(ids[0])));
    const member = (id: string) => (pointById.has(id) && !held.has(id)) || (curveById.has(id) && !copies.has(id));
    for (const id of all) {
        if (member(id)) {
            parent.set(id, id);
        }
    }
    for (const c of geometry.curves) {
        if (member(c.id)) {
            join([c.id, ...curvePointIds(c).filter(member)]);
        }
    }
    for (const k of geometry.constraints) {
        join(constraintRefs(k).filter(member));
    }
    const parts = new Map<string, { points: string[]; curves: string[]; constraints: SketchGeometry['constraints'] }>();
    const partOf = (id: string) => {
        const root = find(id);
        let part = parts.get(root);
        if (!part) {
            part = { points: [], curves: [], constraints: [] };
            parts.set(root, part);
        }
        return part;
    };
    for (const id of parent.keys()) {
        (pointById.has(id) ? partOf(id).points : partOf(id).curves).push(id);
    }
    for (const k of geometry.constraints) {
        const first = constraintRefs(k).find(member);
        if (first) {
            partOf(first).constraints.push(k);
        }
    }

    const defined = new Set<string>(geometry.points.filter((p) => p.fixed).map((p) => p.id));
    defined.add(ORIGIN);
    for (const part of parts.values()) {
        const circles = part.curves.map((id) => curveById.get(id)!).filter((c) => c.kind === 'circle');
        if (!part.constraints.length) {
            // Nothing holds it: its points are free, and so is the radius of its circles.
            continue;
        }
        // The part on its own, with the held points it touches fixed where they are.
        const used = new Set([...part.points, ...part.curves.flatMap((id) => curvePointIds(curveById.get(id)!)),
            ...part.constraints.flatMap((k) => constraintRefs(k).filter((id) => pointById.has(id)))]);
        const own = new Set(part.points);
        const sub: SketchGeometry = {
            points: [...used].flatMap((id) => {
                const p = pointById.get(id);
                return p ? [own.has(id) ? p : { ...p, fixed: true }] : [];
            }),
            curves: part.curves.map((id) => curveById.get(id)!),
            constraints: part.constraints,
        };
        const solved = solveGeometry(sub);
        if (!solved.ok) {
            continue;
        }
        const still = (probe: SketchGeometry, drag?: Parameters<typeof solveGeometry>[1]) => solveGeometry(probe, drag).dof === solved.dof;
        for (const id of part.points) {
            if (solved.dof === 0 || still(solved.geometry, { targets: [], hold: new Set([id]) })) {
                defined.add(id);
            }
        }
        for (const c of circles) {
            if (c.kind !== 'circle' || !(defined.has(c.center) || held.has(c.center))) {
                continue;
            }
            const radius = curveRadius(solved.geometry, c.id) ?? c.radius;
            if (solved.dof === 0 || still({ ...solved.geometry, constraints: [...solved.geometry.constraints, { id: '__probe', kind: 'radius', curve: c.id, value: radius }] })) {
                defined.add(c.id);
            }
        }
    }
    // Pattern instances: defined when the original and the pattern's step (its frame) are.
    const records = (geometry.patterns ?? []).filter((r) => r.frame && r.placed?.length);
    for (let pass = 0; pass < 2; pass++) {
        for (const r of records) {
            const frame = [r.frame!.anchor, r.frame!.next, r.frame!.next2, r.frame!.centre].filter((id): id is string => !!id);
            if (!frame.every((id) => defined.has(id))) {
                continue;
            }
            for (const x of r.placed!) {
                for (const [original, copy] of x.points) {
                    if (defined.has(original)) {
                        defined.add(copy);
                    }
                }
            }
        }
    }
    for (const c of geometry.curves) {
        if (c.kind !== 'circle' && pointsDefined(c, defined)) {
            defined.add(c.id);
        }
    }
    for (const r of records) {
        for (const x of r.placed!) {
            for (const [original, copy] of x.curves) {
                if (defined.has(original) && pointsDefined(curveById.get(copy) ?? curveById.get(original)!, defined)) {
                    defined.add(copy);
                }
            }
        }
    }
    return defined;
}
