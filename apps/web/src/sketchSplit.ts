// The Split tool's click: where curves cross, every curve through the crossing splits there and all the pieces share
// one split point; elsewhere only the curve under the cursor splits.

import type { SketchCurve, SketchGeometry } from '@jarvis/core';
import { closestParam, domainOf, pointAt } from '@jarvis/core/curveIntersect';
import { curveOf, pointOf } from './solver';
import { addConstraint } from './sketchGeometry';
import { curveEndIds, holdsPoints } from './sketchCurves';
import { closesOnItself, cutsAlong, geomOfCurve } from './sketchCut';
import { notForCurve, splitAt } from './sketchEdit';
import { cutRefusal } from './sketchItems';
import { mergePoints } from './sketchRepair';
import { dist, type Pt } from './sketchMath';

/** A curve passes through, or a point lies at, a crossing within this (mm). */
const AT = 1e-4;

/** The first of a closed curve's two split points. */
export interface FirstSplit {
    id: string;
    at: Pt;
}

export interface SplitPlan {
    g: SketchGeometry;
    /** The split point, or null when only closed curves wait for their second one. */
    point: string | null;
    /** The curves that split. */
    split: string[];
    /** Closed curves here that still take a second split point. */
    waiting: FirstSplit[];
    /** Relations and dimensions of the whole curves that no longer hold. */
    dropped: number;
}

const positionOf = (g: SketchGeometry, id: string): Pt | null => {
    const p = pointOf(g, id);
    return p ? [p.u, p.v] : null;
};

const refusal = (g: SketchGeometry, c: SketchCurve) => cutRefusal(g, c.id, 'Split') ?? notForCurve('Split', c);

/** Where a click on a curve splits: the crossing or end nearest the cursor within the tolerance, else the click itself. */
export function splitSpot(g: SketchGeometry, curveId: string, raw: Pt, tolerance: number): { at: Pt; crossing: boolean } {
    const c = curveOf(g, curveId);
    let best: { at: Pt; d: number } | null = null;
    // An end counts where another curve runs on through it (a T), and where three or more curves meet (a crossing
    // split already, so a second click there cuts no sliver); any other end leaves the click where it is.
    const meeting = (id: string) => g.curves.filter((k) => curveEndIds(k).includes(id)).length;
    const ends = (c ? curveEndIds(c) : []).flatMap((id) => {
        const p = positionOf(g, id);
        return p && (meeting(id) >= 3 || curvesThrough(g, p).length) ? [p] : [];
    });
    const ahead = c ? cutsAlong(g, c).map((k) => k.at) : [];
    for (const at of [...ahead, ...ends]) {
        const d = dist(raw, at);
        if (d <= tolerance && (!best || d < best.d)) {
            best = { at, d };
        }
    }
    return best ? { at: best.at, crossing: true } : { at: raw, crossing: false };
}

/** The curves Split can cut that run through a position, not those that only end there. */
function curvesThrough(g: SketchGeometry, at: Pt): string[] {
    return g.curves.filter((c) => {
        const geom = geomOfCurve(g, c);
        if (!geom || dist(pointAt(geom, closestParam(geom, at)), at) > AT) {
            return false;
        }
        const dom = domainOf(geom);
        return (!!dom.period || (dist(pointAt(geom, dom.t0), at) > AT && dist(pointAt(geom, dom.t1), at) > AT)) && !refusal(g, c);
    }).map((c) => c.id);
}

/** Puts split point `id` together with the curve ends, and the points held on one of `curves`, at the same place. */
function join(g: SketchGeometry, id: string, curves: string[]): { g: SketchGeometry; id: string } {
    const at = positionOf(g, id)!;
    const near = new Set([
        ...g.curves.flatMap(curveEndIds),
        ...g.constraints.flatMap((k) => (k.kind === 'pointOnCurve' && curves.includes(k.curve) ? [k.point] : [])),
    ]);
    let out = g;
    let keep = id;
    for (const p of near) {
        const q = p === keep ? null : positionOf(out, p);
        if (q && out.points.some((x) => x.id === p) && dist(q, at) <= AT) {
            out = mergePoints(out, p, keep);
            keep = out.points.some((x) => x.id === p) ? p : keep;
        }
    }
    return { g: out, id: keep };
}

/**
 * Splits the picked curve at `at` and, at a crossing, every other curve that runs through it. A closed curve takes
 * two split points: it splits when `firsts` has its first one, else it is returned as waiting.
 */
export function splitThrough(g: SketchGeometry, curveId: string, spot: { at: Pt; crossing: boolean }, firsts: FirstSplit[]): SplitPlan | { error: string } {
    const through = spot.crossing ? curvesThrough(g, spot.at) : [curveId];
    const plan: SplitPlan = { g, point: null, split: [], waiting: [], dropped: 0 };
    let error: string | null = null;
    for (const id of through) {
        const closed = closesOnItself(curveOf(plan.g, id));
        const first = closed ? firsts.find((f) => f.id === id) : undefined;
        if (closed && !first) {
            plan.waiting.push({ id, at: spot.at });
            continue;
        }
        const r = splitAt(plan.g, id, first ? first.at : spot.at, first ? spot.at : undefined);
        if ('error' in r) {
            error ??= r.error;
            continue;
        }
        plan.dropped += r.dropped;
        plan.split.push(id);
        plan.g = r.g;
        // A closed curve has its other split point at this click; its first one joins what is at that place.
        const here = first ? curveEndIds(curveOf(r.g, id)!).find((p) => p !== r.point)! : r.point;
        if (first) {
            plan.g = join(plan.g, r.point, through).g;
        }
        const joined = join(plan.g, here, through);
        plan.g = joined.g;
        plan.point = joined.id;
    }
    if (!plan.split.length && !plan.waiting.length) {
        return { error: error ?? 'Nothing to split there.' };
    }
    // Until a closed curve is split too, the split point stays on it.
    for (const w of plan.waiting) {
        const held = plan.g.constraints.some((k) => k.kind === 'pointOnCurve' && k.curve === w.id && k.point === plan.point);
        if (plan.point && !held && holdsPoints(plan.g, w.id)) {
            plan.g = addConstraint(plan.g, { kind: 'pointOnCurve', point: plan.point, curve: w.id }).g;
        }
    }
    return plan;
}
