// Rest machining for 2D contour and pocket: the material an earlier, larger tool (given by its diameter, corner radius
// and stock to leave) could not reach, seen along the tool at one level, as regions in machining coordinates.

import type { P2 } from './geometry';
import type { RestMachining } from './job';
import { clipRegions, insideRegion, offsetRegions, oriented, type Region2 } from './offset';

/** The earlier tool at a height above the floor it left: its cutting radius there and what it left beside the walls. */
export interface RestReach {
    radius: number;
    stock: number;
}

export function checkRest(rest: RestMachining): void {
    if (rest.source && rest.source !== 'tool') {
        throw new Error('Rest material from previous operations is not built for 2D operations: choose a rest material tool');
    }
    if (!(rest.diameter > 0) || !(rest.cornerRadius >= 0) || rest.cornerRadius > rest.diameter / 2 + 1e-12 || !(rest.stockToLeave >= 0)) {
        throw new Error('The rest material tool needs a diameter of more than 0, a corner radius from 0 to half of it and a stock to leave of 0 or more');
    }
}

/**
 * The earlier tool's reach at `height` above the floor of the cut: below the floor it left (the floor plus its stock
 * to leave) it cut nothing (null); within its corner radius above that, its rounded end reaches less far out.
 */
export function restReach(rest: RestMachining, height: number): RestReach | null {
    const above = height - rest.stockToLeave;
    if (above < -1e-9) {
        return null;
    }
    const R = rest.diameter / 2;
    const rc = Math.min(rest.cornerRadius, R);
    // What the rounded end leaves out from its full radius at this height.
    const short = above >= rc ? 0 : rc - Math.sqrt(Math.max(0, rc * rc - (rc - above) ** 2));
    return { radius: R - short, stock: rest.stockToLeave + short };
}

/** Material left inside a pocket's floor (islands as holes) that the earlier tool cleared all over. */
export function restInPocket(floor: Region2, reach: RestReach, tolerance: number): Region2[] {
    const centres = offsetRegions([floor], -(reach.radius + reach.stock), tolerance);
    const cleared = centres.length ? offsetRegions(centres, reach.radius, tolerance) : [];
    return withoutSlivers(clipRegions([floor], cleared, 'minus'), tolerance);
}

/** Leftovers thinner than twice the tolerance (and slivers from the arcs' straight pieces) are left out. */
function withoutSlivers(regions: Region2[], tolerance: number): Region2[] {
    const thin = offsetRegions(regions, -tolerance, tolerance);
    return thin.length ? offsetRegions(thin, tolerance, tolerance) : [];
}

/**
 * Material left beside a closed outline after the earlier tool ran along it: inside an opening (`outside` false) or
 * round the outside of an outline. The earlier pass only cleared a band as wide as that tool, so what lies beyond the
 * band counts as left too (`far`: how far out to take it round an outline).
 */
export function restBesideLoop(loop: P2[], outside: boolean, reach: RestReach, tolerance: number, far: number): Region2[] {
    const shape: Region2 = { outer: oriented(loop, true), holes: [] };
    const R = reach.radius;
    const s = reach.stock;
    if (outside) {
        const centres = offsetRegions([shape], R + s, tolerance);
        const closed = offsetRegions(centres, -R, tolerance);
        const corners = clipRegions(closed, [shape], 'minus');
        const xs = loop.map((q) => q[0]);
        const ys = loop.map((q) => q[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs) - far, Math.max(...xs) + far, Math.min(...ys) - far, Math.max(...ys) + far];
        const box: Region2 = { outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] };
        // A pass that only touches the far side of the band is not taken to meet what lies beyond it.
        const band = offsetRegions([shape], s + 2 * R + 4 * tolerance, tolerance);
        return withoutSlivers(clipRegions(corners, clipRegions([box], band, 'minus'), 'or'), tolerance);
    }
    const inner = offsetRegions([shape], -(R + s), tolerance);
    const cleared = inner.length ? offsetRegions(inner, R, tolerance) : [];
    const corners = clipRegions([shape], cleared, 'minus');
    const core = offsetRegions([shape], -(s + 2 * R + 4 * tolerance), tolerance);
    return withoutSlivers(clipRegions(corners, core, 'or'), tolerance);
}

/**
 * The stretches of a closed pass that lie inside the regions, each from where it enters to where it leaves (exact to
 * the regions' straight pieces); 'all' when the whole pass lies inside.
 */
export function piecesInside(pass: P2[], regions: Region2[]): P2[][] | 'all' {
    const n = pass.length;
    const loops = regions.flatMap((r) => [r.outer, ...r.holes]);
    const inside = (q: P2) => regions.some((r) => insideRegion(q, r));
    type Stop = { s: number; p: P2 };
    const pieces: P2[][] = [];
    let current: P2[] | null = null;
    let anyOut = false;
    for (let i = 0; i < n; i++) {
        const a = pass[i];
        const b = pass[(i + 1) % n];
        const stops: Stop[] = [{ s: 0, p: a }];
        for (const loop of loops) {
            for (let j = 0; j < loop.length; j++) {
                const c = loop[j];
                const d = loop[(j + 1) % loop.length];
                const r = [b[0] - a[0], b[1] - a[1]];
                const q = [d[0] - c[0], d[1] - c[1]];
                const den = r[0] * q[1] - r[1] * q[0];
                if (Math.abs(den) < 1e-18) {
                    continue;
                }
                const w = [c[0] - a[0], c[1] - a[1]];
                const t = (w[0] * q[1] - w[1] * q[0]) / den;
                const u = (w[0] * r[1] - w[1] * r[0]) / den;
                if (t > 1e-12 && t < 1 - 1e-12 && u >= 0 && u <= 1) {
                    stops.push({ s: t, p: [a[0] + t * r[0], a[1] + t * r[1]] });
                }
            }
        }
        stops.sort((x, y) => x.s - y.s);
        stops.push({ s: 1, p: b });
        for (let k = 0; k + 1 < stops.length; k++) {
            const [x, y] = [stops[k], stops[k + 1]];
            if (y.s - x.s < 1e-12) {
                continue;
            }
            if (inside([(x.p[0] + y.p[0]) / 2, (x.p[1] + y.p[1]) / 2])) {
                if (!current) {
                    current = [x.p];
                    pieces.push(current);
                }
                current.push(y.p);
            } else {
                anyOut = true;
                current = null;
            }
        }
    }
    if (!anyOut) {
        return 'all';
    }
    // A stretch running through the pass's first point is one piece.
    if (pieces.length > 1 && current && pieces[0][0] === pass[0]) {
        const first = pieces.shift()!;
        current.push(...first.slice(1));
    }
    return pieces;
}
