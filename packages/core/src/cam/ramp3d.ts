// 3D ramp: the contour strategy's wall finishing with the tool coming down along the wall all the time. Each turn
// starts on one level's outline and ends on the next one's, so there are no stepdowns to leave a mark.
// With a machining boundary, slope limits or rest machining (limits3d.ts), an outline they leave whole is ramped as
// before, a turn down to the next one only where all of it lies within them; an outline they cut open is cut in
// pieces at its own level, as Contour does, never ramped through what was cut away.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type Vec3 } from './job';
import { checkFeeds, clearAbove, endRound, fieldFor, follow, linkTo, leave, millingTool, new3dBase, round4, runStep, stockLeft, tipAt } from './link3d';
import { clipLoop, inRest, limitsOf, restPieces, slopeAt, slopePieces, type StandingStock } from './limits3d';
import { pathWriter } from './moves';
import { insideRegion, loopLength, regionLoops, segmentInside, startNearest, toLoops, toSegment } from './offset';
import { densify, levelRegions, thinPoints, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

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

/** `boundary`: the closed outlines of a selection boundary. */
export function rampToolpath(op: RampOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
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
    const { allowed, slope, rest } = limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before });
    const limited = !!(allowed || slope || rest);
    const tip = (x: number, y: number) => tipAt({ field, grid }, x, y);
    const stock = linkStock(g, profile, standing);
    /** Whether the tool's centre at a point is within the boundary, the slope range and the rest areas. */
    const keep = (x: number, y: number): boolean => (!allowed || allowed.some((r) => insideRegion([x, y], r)))
        && (!slope || (() => {
            const a = slopeAt(tip, x, y);
            return a >= slope.from - 1e-9 && a <= slope.to + 1e-9;
        })())
        && (!rest || inRest(rest, x, y));
    /** A loop at height z cut by the limits, as Contour cuts it: whole, or open pieces. */
    const limit = (loop: P2[], z: number): { pts: P2[]; closed: boolean }[] => {
        let pieces = allowed ? clipLoop(loop, z, allowed) : [{ pts: loop, closed: true }];
        const cutBy = (cut1: (line: Vec3[]) => Vec3[][]) => {
            pieces = pieces.flatMap((piece) => {
                const line: Vec3[] = (piece.closed ? [...piece.pts, piece.pts[0]] : piece.pts).map((q) => [q[0], q[1], z]);
                const cut = cut1(line);
                return cut.map((pts) => {
                    const closed = piece.closed && cut.length === 1 && pts.length === line.length && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9;
                    return { pts: (closed ? pts.slice(0, -1) : pts).map((q) => [q[0], q[1]] as P2), closed };
                });
            });
        };
        if (slope) {
            cutBy((line) => slopePieces(line, slope, tip, () => z, 2 * runStep(grid), Math.min(tolerance, 0.01)));
        }
        if (rest) {
            cutBy((line) => restPieces(line, rest, () => z, runStep(grid), Math.min(tolerance, 0.01)));
        }
        return pieces.filter((piece) => piece.closed || loopLength(piece.pts) - Math.hypot(piece.pts[0][0] - piece.pts[piece.pts.length - 1][0], piece.pts[0][1] - piece.pts[piece.pts.length - 1][1]) > 4 * tolerance);
    };
    const reverse = (p.direction === 'climb') !== f.clockwise;
    // As contour: the grid's own edge bounds the areas too, and loops lying wholly on it do not touch the part.
    const [bx0, by0] = [grid.x0 + grid.cellX / 2, grid.y0 + grid.cellY / 2];
    const [bx1, by1] = [grid.x0 + (grid.nx - 0.5) * grid.cellX, grid.y0 + (grid.ny - 0.5) * grid.cellY];
    const onEdge = (q: P2) => Math.min(Math.abs(q[0] - bx0), Math.abs(q[0] - bx1), Math.abs(q[1] - by0), Math.abs(q[1] - by1)) < 1e-4;
    // With limits: the open pieces of each level, cut flat at it.
    const opened: P2[][][] = levels.map(() => []);
    const byLevel: Loop[][] = levels.map((z, li) => levelRegions(field, grid, z, steps.within ? tolerance / 2 : tolerance, { ...steps, exact })
        .flatMap(regionLoops)
        .filter((l) => !l.every(onEdge) && loopLength(l) > 4 * tolerance)
        .map((l) => reverse ? [...l].reverse() : l)
        .flatMap((l) => {
            if (!limited) {
                return [l];
            }
            const pieces = limit(l, z);
            opened[li].push(...pieces.filter((piece) => !piece.closed).map((piece) => piece.pts));
            return pieces.filter((piece) => piece.closed).map((piece) => piece.pts);
        })
        .map((l) => ({ pts: l, used: false })));
    if (!byLevel.some((l) => l.length) && !opened.some((l) => l.length)) {
        throw new Error(rest ? 'No pass is left over rest material: no level\'s outline runs where the rest material tool could not reach'
            : 'There are no walls to ramp along between the top and bottom heights');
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
            }, a, b, tolerance / 8, endRound(profile), out);
            out.push(b);
        }
        // The outlines already use up to half the tolerance: the rest is shared so the whole stays inside it.
        return thinPoints(out, tolerance * 0.3);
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
        const near = at && link.keepDown && Math.hypot(start[0] - at[0], start[1] - at[1]) <= link.stayDown + 1e-9
            && (!allowed || segmentInside([at[0], at[1]], [start[0], start[1]], allowed));
        if (near && clearAbove(field, grid, at, start, h.bottom)) {
            w.feed('cut', start, f.cutting);
        } else {
            linkTo(w, { field, grid, heights: h, feeds: f, linking: link, stock }, start);
        }
    };
    /** Whether every point along the straight pieces lies within the limits. */
    const within = (pts: Vec3[]): boolean => pts.every((q, i) => i === 0
        || densify([pts[i - 1][0], pts[i - 1][1]], [q[0], q[1]], runStep(grid)).every(([x, y]) => keep(x, y)));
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
                const down = turn(pts, next.loop.pts, levels[k], levels[k + 1]);
                if (limited && !within(down)) {
                    // The turn would leave the limits: the chain ends here.
                    break;
                }
                next.loop.used = true;
                cut(down.slice(1));
                const at = w.at()!;
                pts = startNearest(next.loop.pts, [at[0], at[1]]);
                // The turn ends on the next outline; the last short step makes sure of its start.
                const joined: Vec3 = [pts[0][0], pts[0][1], ride(pts[0][0], pts[0][1], levels[k + 1])];
                if (Math.hypot(joined[0] - at[0], joined[1] - at[1]) <= reach && (!limited || within([at, joined]))) {
                    across(joined);
                } else {
                    goTo(joined);
                }
                k++;
            }
            // A level turn at the foot takes off what the last descent left.
            cut(turn(pts, null, levels[k], levels[k]).slice(1));
        }
        // The pieces the limits cut open at this level, nearest first, flat at the level.
        const z = levels[first];
        const left = [...opened[first]];
        while (left.length) {
            const at = w.at();
            let pick = 0;
            if (at) {
                let best = Infinity;
                left.forEach((l, i) => {
                    const d = Math.hypot(l[0][0] - at[0], l[0][1] - at[1]);
                    if (d < best) {
                        best = d;
                        pick = i;
                    }
                });
            }
            const piece = left.splice(pick, 1)[0];
            goTo([piece[0][0], piece[0][1], z]);
            for (const q of piece.slice(1)) {
                w.feed('cut', [q[0], q[1], z], f.cutting);
            }
        }
    });
    leave(w, h, f);
    return w.done();
}
