// 3D ramp: the contour strategy's wall finishing with the tool coming down along the wall all the time. Each turn
// starts on one level's outline and ends on the next one's, so there are no stepdowns to leave a mark.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type Vec3 } from './job';
import { THIN, checkFeeds, clearAbove, endRound, enterAt, fieldFor, follow, leave, millingTool, new3dBase, round4, runStep, stockLeft } from './link3d';
import { pathWriter } from './moves';
import { loopLength, regionLoops, startNearest, toLoops, toSegment } from './offset';
import { densify, levelRegions, thinPoints, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';

export interface RampParams extends FilletParams {
    /** How far the straight pieces may stray from the true outline. */
    tolerance: number;
    /** The most the tool comes down in one turn. */
    maxStepdown: number;
    direction: 'climb' | 'conventional';
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface RampOperation extends OperationBase {
    type: 'ramp3d';
    ramp: RampParams;
}

export function newRampOperation(id: string, name: string, tool: CamTool): RampOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'ramp3d',
        ramp: {
            tolerance: 0.02,
            maxStepdown: round4(Math.max(0.05, diameter / 12)),
            direction: 'climb',
            ...newFillets(diameter),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

/**
 * The nearest point of a loop to q where one is within `reach`, found through a hash of the loop's pieces by squares of
 * that size, so that long loops do not cost their whole length at every point.
 */
function nearWithin(loop: P2[], reach: number): (q: P2) => P2 | null {
    const squares = new Map<string, number[]>();
    loop.forEach((a, i) => {
        const b = loop[(i + 1) % loop.length];
        for (let x = Math.floor(Math.min(a[0], b[0]) / reach); x <= Math.floor(Math.max(a[0], b[0]) / reach); x++) {
            for (let y = Math.floor(Math.min(a[1], b[1]) / reach); y <= Math.floor(Math.max(a[1], b[1]) / reach); y++) {
                const key = `${x},${y}`;
                (squares.get(key) ?? squares.set(key, []).get(key)!).push(i);
            }
        }
    });
    return (q) => {
        const x = Math.floor(q[0] / reach);
        const y = Math.floor(q[1] / reach);
        let best: P2 | null = null;
        let d = reach;
        for (let i = x - 1; i <= x + 1; i++) {
            for (let j = y - 1; j <= y + 1; j++) {
                for (const k of squares.get(`${i},${j}`) ?? []) {
                    const n = toSegment(q, loop[k], loop[(k + 1) % loop.length]);
                    if (n.d <= d) {
                        d = n.d;
                        best = n.q;
                    }
                }
            }
        }
        return best;
    };
}

interface Loop {
    pts: P2[];
    used: boolean;
}

export function rampToolpath(op: RampOperation, g: JobGeometry, surface: Surface3d): Toolpath {
    const { profile } = millingTool(op.tool, 'Ramp');
    const p = op.ramp;
    if (!(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const levels = depthLevels(h.top, h.bottom, true, p.maxStepdown, 0);
    const { field, grid, steps } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    // A wall's foot is in the same place at every level, so the same points are asked for over and over.
    const known = new Map<string, number>();
    const exact = (x: number, y: number): number => {
        const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
        let z = known.get(key);
        if (z === undefined) {
            z = steps.exact!(x, y);
            known.set(key, z);
        }
        return z;
    };
    // The outlines are good to about a cell sideways, and a straight piece between their points may graze a wall by that
    // much, where reading the height right there would lift the tool to the wall's top.
    // (Outlines placed against the triangles are good to half the tolerance, and little of it is then given in height.)
    const aside = steps.within ? 0.75 * Math.max(p.tolerance, 0.000001) : 0.75 * Math.min(grid.cellX, grid.cellY);
    const d = aside * Math.SQRT1_2;
    const ride = (x: number, y: number, wanted: number): number => {
        let need = exact(x, y);
        const slack = steps.within ? tolerance / 8 : tolerance;
        for (const [dx, dy] of [[aside, 0], [-aside, 0], [0, aside], [0, -aside], [d, d], [-d, d], [d, -d], [-d, -d]]) {
            if (need <= wanted + slack) {
                break;
            }
            need = Math.min(need, exact(x + dx, y + dy));
        }
        return Math.max(wanted, need <= wanted + slack ? wanted : need, h.bottom);
    };
    const tolerance = Math.max(p.tolerance, 0.000001);
    const reverse = (p.direction === 'climb') !== f.clockwise;
    // As contour: the grid's own edge bounds the areas too, and loops lying wholly on it do not touch the part.
    const [bx0, by0] = [grid.x0 + grid.cellX / 2, grid.y0 + grid.cellY / 2];
    const [bx1, by1] = [grid.x0 + (grid.nx - 0.5) * grid.cellX, grid.y0 + (grid.ny - 0.5) * grid.cellY];
    const onEdge = (q: P2) => Math.min(Math.abs(q[0] - bx0), Math.abs(q[0] - bx1), Math.abs(q[1] - by0), Math.abs(q[1] - by1)) < 1e-4;
    const byLevel: Loop[][] = levels.map((z) => levelRegions(field, grid, z, steps.within ? tolerance / 2 : tolerance, { ...steps, exact })
        .flatMap(regionLoops)
        .filter((l) => !l.every(onEdge) && loopLength(l) > 4 * tolerance)
        .map((l) => ({ pts: reverse ? [...l].reverse() : l, used: false })));
    if (!byLevel.some((l) => l.length)) {
        throw new Error('There are no walls to ramp along between the top and bottom heights');
    }

    // How far sideways a turn may move to reach the next outline: farther than this is a shallow area, not a wall.
    const reach = Math.max(profile.radius, 4 * p.maxStepdown);
    const spacing = 4 * runStep(grid);

    /**
     * Once round a loop from its first point, coming from z0 down to z1, moving across to the next outline on the way
     * where one is near. The tool is never put below the part: where the straight descent would, it rides up.
     */
    const turn = (from: P2[], to: P2[] | null, z0: number, z1: number): Vec3[] => {
        const closed = [...from, from[0]];
        const xy: P2[] = [from[0]];
        for (let i = 1; i < closed.length; i++) {
            xy.push(...densify(closed[i - 1], closed[i], spacing).slice(1));
        }
        const total = loopLength(from);
        const beside = to && nearWithin(to, reach);
        let run = 0;
        const share: number[] = [];
        const pts = xy.map((q, i): Vec3 => {
            run += i ? Math.hypot(q[0] - xy[i - 1][0], q[1] - xy[i - 1][1]) : 0;
            const u = total > 0 ? Math.min(1, run / total) : 1;
            share[i] = u;
            let [x, y] = q;
            const near = beside && beside(q);
            if (near) {
                x += (near[0] - x) * u;
                y += (near[1] - y) * u;
            }
            return [x, y, ride(x, y, z0 + (z1 - z0) * u)];
        });
        return along(pts, (i, t) => z0 + (z1 - z0) * (share[i - 1] + (share[i] - share[i - 1]) * t));
    };
    /** The points of a ramp piece, filled in where the part rises or falls away between samples, then thinned. */
    const along = (pts: Vec3[], wanted: (i: number, t: number) => number): Vec3[] => {
        if (!steps.within) {
            return thinPoints(pts, tolerance);
        }
        const out: Vec3[] = [pts[0]];
        for (let i = 1; i < pts.length; i++) {
            const [a, b] = [pts[i - 1], pts[i]];
            follow((t) => {
                const x = a[0] + (b[0] - a[0]) * t;
                const y = a[1] + (b[1] - a[1]) * t;
                return [x, y, ride(x, y, wanted(i, t))];
            }, a, b, tolerance / 4, endRound(profile), out);
            out.push(b);
        }
        return thinPoints(out, tolerance * THIN);
    };

    const w = pathWriter(op.linking);
    const link = op.linking;
    const cut = (pts: Vec3[]) => pts.forEach((q) => w.feed('cut', q, f.cutting));
    /** Straight across to `to`, riding up wherever the part is in the way. */
    const across = (to: Vec3) => {
        const at = w.at()!;
        const xy = densify([at[0], at[1]], [to[0], to[1]], runStep(grid));
        const wanted = (share: number) => at[2] + (to[2] - at[2]) * share;
        const pts = xy.map(([x, y], i): Vec3 => [x, y, ride(x, y, wanted(i / (xy.length - 1)))]);
        cut(along(pts, (i, t) => wanted((i - 1 + t) / (xy.length - 1))).slice(1));
    };
    const goTo = (start: Vec3) => {
        const at = w.at();
        const near = at && link.keepDown && Math.hypot(start[0] - at[0], start[1] - at[1]) <= link.stayDown + 1e-9;
        if (near && clearAbove(field, grid, at, start, h.bottom)) {
            w.feed('cut', start, f.cutting);
        } else {
            enterAt(w, h, f, start);
        }
    };
    /** The unused loop of a level nearest to a point, and where on it. */
    const nearest = (list: Loop[], q: P2): { loop: Loop; d: number } | null => {
        let best: { loop: Loop; d: number } | null = null;
        for (const loop of list) {
            if (!loop.used) {
                const d = toLoops(q, [loop.pts]).d;
                if (!best || d < best.d) {
                    best = { loop, d };
                }
            }
        }
        return best;
    };

    // Chains of outlines, each followed down as far as there is a next one beside it; highest starts first.
    byLevel.forEach((list, first) => {
        for (;;) {
            const here = w.at();
            const start = nearest(list, here ? [here[0], here[1]] : [bx0, by0]);
            if (!start) {
                break;
            }
            start.loop.used = true;
            let pts = here ? startNearest(start.loop.pts, [here[0], here[1]]) : start.loop.pts;
            // The way in: once round coming down to the first level.
            const above = Math.min(h.top, levels[first] + p.maxStepdown);
            const into = turn(pts, null, above, levels[first]);
            goTo(into[0]);
            cut(into.slice(1));
            let k = first;
            while (k + 1 < levels.length) {
                const end = pts[0];
                const next = nearest(byLevel[k + 1], end);
                if (!next || next.d > reach) {
                    break;
                }
                next.loop.used = true;
                const down = turn(pts, next.loop.pts, levels[k], levels[k + 1]);
                cut(down.slice(1));
                const at = w.at()!;
                pts = startNearest(next.loop.pts, [at[0], at[1]]);
                // The turn ends on the next outline; the last short step makes sure of its start.
                const joined: Vec3 = [pts[0][0], pts[0][1], ride(pts[0][0], pts[0][1], levels[k + 1])];
                if (Math.hypot(joined[0] - at[0], joined[1] - at[1]) <= reach) {
                    across(joined);
                } else {
                    goTo(joined);
                }
                k++;
            }
            // A level turn at the foot takes off what the last descent left.
            cut(turn(pts, null, levels[k], levels[k]).slice(1));
        }
    });
    leave(w, h, f);
    return w.done();
}
