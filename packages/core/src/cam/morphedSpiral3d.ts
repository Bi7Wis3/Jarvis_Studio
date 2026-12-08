// 3D morphed spiral: a spiral that takes its shape from the edge of what the tool can reach on the part, closing in a
// stepover (measured over the surface, as scallop does) for every turn. Each turn starts on one scallop outline and
// ends on the next, so there is no step across between passes.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { checkFeeds, fieldFor, millingTool, new3dBase, round4, runsAlong, runStep, stockLeft, writeRuns, type Run, type RunContext } from './link3d';
import { pathWriter } from './moves';
import { limitsOf, type StandingStock } from './limits3d';
import { loopLength, regionLoops, startNearest, toLoops, toSegment } from './offset';
import { surfaceDistance } from './scallop3d';
import { densify, levelRegions, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface MorphedSpiralParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** Distance between turns, along the surface. */
    stepover: number;
    direction: 'climb' | 'conventional';
    /** From the middle out (otherwise from the edge in). */
    linkFromInsideToOutside: boolean;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface MorphedSpiralOperation extends OperationBase {
    type: 'morphedSpiral3d';
    morphedSpiral: MorphedSpiralParams;
}

export function newMorphedSpiralOperation(id: string, name: string, tool: CamTool): MorphedSpiralOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'morphedSpiral3d',
        morphedSpiral: {
            tolerance: 0.02,
            stepover: round4(0.1 * diameter),
            direction: 'climb',
            linkFromInsideToOutside: false,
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

export function morphedSpiralToolpath(op: MorphedSpiralOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Morphed spiral');
    const p = op.morphedSpiral;
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial);
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: true,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };

    const N = grid.nx * grid.ny;
    const area = new Uint8Array(N);
    for (let k = 0; k < N; k++) {
        area[k] = field[k] > floor + 1e-6 ? 1 : 0;
    }
    const dist = surfaceDistance(field, area, grid);
    let deepest = 0;
    // levelRegions finds where a field is at or below a height, so it is given the distances turned negative.
    const turned = new Float32Array(N).fill(Infinity);
    for (let k = 0; k < N; k++) {
        if (area[k] && dist[k] < Infinity) {
            turned[k] = -dist[k];
            deepest = Math.max(deepest, dist[k]);
        }
    }
    const s = p.stepover;
    if (deepest / s > 5000) {
        throw new Error('The stepover gives more than 5000 turns');
    }
    // The loops come with the deeper side on their left. Turned round for the outward spiral, which reverses the points.
    const flip = (((p.direction === 'climb') !== p.linkFromInsideToOutside) === f.clockwise) !== p.linkFromInsideToOutside;
    const loopsAt = (at: number): Loop[] => levelRegions(turned, grid, -at, tolerance)
        .flatMap(regionLoops)
        .filter((l) => loopLength(l) > 4 * tolerance)
        .map((l) => ({ pts: flip ? [...l].reverse() : l, used: false }));
    const levels: Loop[][] = [];
    for (let k = 0; k * s <= deepest + 1e-9; k++) {
        levels.push(loopsAt(k * s));
    }
    if (!levels.some((l) => l.length)) {
        throw new Error('There is nothing the tool can reach on the part');
    }

    // Beyond this the next outline is not the one beside: the turn closes and another spiral starts.
    const reach = Math.max(2 * s, profile.radius);

    /** Once round a loop from its first point, moving across to the next outline on the way. */
    const turn = (from: P2[], to: P2[] | null): P2[] => {
        const xy: P2[] = [from[0]];
        from.forEach((a, i) => xy.push(...densify(a, from[(i + 1) % from.length], ctx.step).slice(1)));
        if (!to) {
            return xy;
        }
        const total = loopLength(from);
        const beside = nearWithin(to, reach);
        let run = 0;
        return xy.map((q, i): P2 => {
            run += i ? Math.hypot(q[0] - xy[i - 1][0], q[1] - xy[i - 1][1]) : 0;
            const u = total > 0 ? Math.min(1, run / total) : 1;
            const near = beside(q);
            return near ? [q[0] + (near[0] - q[0]) * u, q[1] + (near[1] - q[1]) * u] : q;
        });
    };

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

    // Spirals: chains of outlines, each followed inwards as far as there is a next one beside it.
    const spirals: P2[][] = [];
    /** Ends of chains, and how deep, for the ridge left in the middle. */
    const middles: { level: number; loop: P2[] }[] = [];
    let at: P2 = [grid.x0, grid.y0];
    levels.forEach((list, first) => {
        for (let start = nearest(list, at); start; start = nearest(list, at)) {
            start.loop.used = true;
            let pts = startNearest(start.loop.pts, at);
            const path: P2[] = [];
            let k = first;
            for (; k + 1 < levels.length; k++) {
                const next = nearest(levels[k + 1], pts[0]);
                if (!next || next.d > reach) {
                    break;
                }
                next.loop.used = true;
                const round = turn(pts, next.loop.pts);
                path.push(...round);
                pts = startNearest(next.loop.pts, round[round.length - 1]);
            }
            // The innermost outline goes all the way round.
            path.push(...turn(pts, null));
            middles.push({ level: k, loop: pts });
            spirals.push(path);
            at = path[path.length - 1];
        }
    });

    // Where the front closes up more than half a stepover beyond the last outline, one more pass along that ridge.
    const halves = new Map<number, Loop[]>();
    for (const end of middles) {
        const half = (end.level + 0.5) * s;
        if (half > deepest) {
            continue;
        }
        let list = halves.get(end.level);
        if (!list) {
            list = loopsAt(half);
            halves.set(end.level, list);
        }
        for (const loop of list) {
            if (!loop.used && toLoops(loop.pts[0], [end.loop]).d <= s) {
                loop.used = true;
                spirals.push(turn(loop.pts, null));
            }
        }
    }

    if (p.linkFromInsideToOutside) {
        spirals.reverse().forEach((path) => path.reverse());
    }
    const runs: Run[] = spirals.flatMap((path) => runsAlong(ctx, path, h.bottom));
    const w = pathWriter(op.linking);
    writeRuns(w, ctx, runs);
    return w.done();
}
