// Dragging a circle by its edge resizes it (SolidWorks: drag the edge to resize, the centre to move). The radius
// follows the pointer and the rest of the sketch stays where it is: only what the relations demand moves with it
// (an equal circle grows too, a tangent line stays tangent).

import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { curveOf, pointOf, solveGeometry } from './solver';
import type { Pt } from './sketchMath';

const PULL = 'resize-radius';

/**
 * The sketch with the circle's edge taken to `raw`, or null when it cannot be (a driving dimension holds its size).
 * `overrideDims`: the driving radius or diameter dimension on the circle gives way and takes the new size.
 */
export function resizeCircle(g: SketchGeometry, circleId: string, raw: Pt, overrideDims = false): { geometry: SketchGeometry; dof: number } | null {
    const circle = curveOf(g, circleId);
    const centre = circle?.kind === 'circle' ? pointOf(g, circle.center) : undefined;
    if (!circle || circle.kind !== 'circle' || !centre) {
        return null;
    }
    const radius = Math.hypot(raw[0] - centre.u, raw[1] - centre.v);
    if (!(radius > 1e-9)) {
        return null;
    }
    const own = (k: SketchConstraint) => (k.kind === 'radius' || k.kind === 'diameter') && k.curve === circleId && !k.driven && !k.suppressed;
    const constraints = overrideDims
        ? g.constraints.map((k) => (own(k) ? { ...k, value: k.kind === 'diameter' ? radius * 2 : radius } as SketchConstraint : k))
        : g.constraints;
    const pulled: SketchGeometry = {
        ...g,
        curves: g.curves.map((c) => (c.id === circleId ? { ...c, radius } : c)),
        constraints: [...constraints, { id: PULL, kind: 'radius', curve: circleId, value: radius } as SketchConstraint],
    };
    const all = g.points.map((p) => p.id);
    // First with every point where it is, then with the circle's own centre free (a circle held by a tangent), and
    // only then with the sketch free to follow.
    for (const hold of [new Set(all), new Set(all.filter((id) => id !== circle.center)), undefined]) {
        const result = solveGeometry(pulled, { targets: [], hold });
        if (result.ok) {
            return { geometry: { ...result.geometry, constraints: result.geometry.constraints.filter((k) => k.id !== PULL) }, dof: result.dof };
        }
    }
    return null;
}
