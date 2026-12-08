// 3D project: picked edges seen along the tool, the tool's tip riding on the part below them.

import type { OperationGeometry, P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type OperationPicks, type Vec3 } from './job';
import { checkFeeds, fieldFor, leave, limitRuns, linkTo, millingTool, new3dBase, NO_REST_PASS, round4, runsAlong, runStep, stockLeft, tipAt, type RunContext } from './link3d';
import { limitsOf, type StandingStock } from './limits3d';
import { checkPassShaping, leadArc, leadOutArc, newPassShaping, shapePasses, type PassShaping } from './passes3d';
import { pathWriter, where } from './moves';
import { densify, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface ProjectParams extends PassShaping, FilletParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** Added to the tip's height on the part: below 0 cuts into the part by that much. */
    axialOffset: number;
    /** Several passes above one another, the last at the axial offset. */
    axialPasses: boolean;
    maxStepdown: number;
    stepdowns: number;
    /** With axial passes: every line at one depth before the next depth (otherwise line by line). */
    orderByDepth: boolean;
    /** Open lines back and forth, instead of always from the same end. */
    bothWays: boolean;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface ProjectOperation extends OperationBase {
    type: 'project3d';
    geometry: OperationPicks;
    project: ProjectParams;
}

export function newProjectOperation(id: string, name: string, tool: CamTool): ProjectOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'project3d',
        geometry: { faces: [] },
        project: {
            tolerance: 0.01,
            axialOffset: 0,
            axialPasses: false,
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            stepdowns: 1,
            orderByDepth: false,
            bothWays: true,
            ...newPassShaping(),
            ...newFillets(diameter),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

/** The offsets added to the tip's height on the part, top pass first. */
export function projectOffsets(p: ProjectParams): number[] {
    const count = p.axialPasses ? p.stepdowns : 1;
    return Array.from({ length: count }, (_, i) => p.axialOffset + (count - 1 - i) * (p.axialPasses ? p.maxStepdown : 0));
}

export function projectToolpath(op: ProjectOperation, g: JobGeometry, picked: OperationGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Project');
    // An operation saved before the pass options existed has none: as new.
    const p = { ...newPassShaping(), ...op.project };
    const f = op.feeds;
    checkFeeds(f);
    if (!Number.isFinite(p.axialOffset)) {
        throw new Error('The axial offset must be a number');
    }
    if (p.axialPasses) {
        if (!Number.isInteger(p.stepdowns) || p.stepdowns < 1 || p.stepdowns > 1000) {
            throw new Error('The number of stepdowns must be a whole number from 1 to 1000');
        }
        if (!(p.maxStepdown > 0)) {
            throw new Error('The maximum stepdown must be more than 0');
        }
    }
    checkPassShaping(p);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const chains = (picked.chains ?? []).filter((c) => c.points.length >= 2);
    if (!chains.length) {
        throw new Error('Pick the edges to project');
    }
    const h = resolveHeights(op.heights, g, {
        top: Math.max(...chains.flatMap((c) => c.points.map((q) => q[2]))), bottom: Math.min(...chains.flatMap((c) => c.points.map((q) => q[2]))),
    });
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: false,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };

    // Each line on the part: the edges seen from above, with the tip's height below every point.
    let lines: Vec3[][] = [];
    for (const chain of chains) {
        const corners: P2[] = chain.points.map((q) => [q[0], q[1]]);
        if (chain.closed) {
            corners.push(corners[0]);
        }
        const xy: P2[] = [];
        corners.forEach((q, i) => {
            if (i === 0) {
                xy.push(q);
            } else if (Math.hypot(q[0] - corners[i - 1][0], q[1] - corners[i - 1][1]) > 1e-9) {
                xy.push(...densify(corners[i - 1], q, ctx.step).slice(1));
            }
        });
        if (xy.length < 2) {
            // An edge along the tool is a point from above: nothing to follow.
            continue;
        }
        for (const run of runsAlong(ctx, xy, h.bottom)) {
            if (run.pts.length >= 2) {
                lines.push(run.pts);
            }
        }
    }
    if (!lines.length) {
        throw new Error('None of the picked edges lies over the part as the tool sees it: an edge along the tool cannot be projected');
    }
    if (ctx.allowed || ctx.slope || ctx.rest) {
        lines = limitRuns(ctx, lines.map((pts) => ({ pts, level: h.bottom }))).map((r) => r.pts);
        if (!lines.length) {
            throw new Error(ctx.rest ? NO_REST_PASS : 'No pass is left inside the machining boundary and the slope range');
        }
    }
    const tip = (x: number, y: number) => tipAt(ctx, x, y);
    lines = shapePasses(lines, p, ctx.step, tip, tolerance);
    if (ctx.allowed) {
        // Ends carried on by the pass options are cut back at the boundary.
        lines = limitRuns(ctx, lines.map((pts) => ({ pts, level: h.bottom })), false).map((r) => r.pts);
    }
    if (!lines.length) {
        throw new Error('Every piece of the passes is shorter than the minimum fragment length');
    }
    const offsets = projectOffsets(p);
    for (const pts of lines) {
        const top = pts.reduce((a, q) => q[2] > a[2] ? q : a, pts[0]);
        if (top[2] + offsets[0] > h.retract + 1e-9) {
            throw new Error(`The pass at ${where(top[0], top[1])} runs above the retract height`);
        }
    }

    const w = pathWriter(op.linking);
    const closed = (pts: Vec3[]) => Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9;
    // Up or down milling sets the way each piece runs; otherwise open lines may go back and forth.
    const turned = (pts: Vec3[], i: number) => p.upDownMilling === 'any' && !closed(pts) && p.bothWays && i % 2 === 1;
    const cuts: Vec3[][] = [];
    const add = (pts: Vec3[], dz: number, backwards: boolean) => cuts.push((backwards ? [...pts].reverse() : pts).map((q): Vec3 => [q[0], q[1], Math.max(q[2] + dz, h.bottom)]));
    const shifts: number[] = [];
    if (p.orderByDepth) {
        offsets.forEach((dz, i) => lines.forEach((pts) => {
            add(pts, dz, turned(pts, i));
            shifts.push(dz);
        }));
    } else {
        lines.forEach((pts) => offsets.forEach((dz, i) => {
            add(pts, dz, turned(pts, i));
            shifts.push(dz);
        }));
    }
    // Straight down onto the next pass where the tool is already over its start.
    const over = (at: Vec3 | null, start: Vec3) => !!at && Math.abs(at[0] - start[0]) < 1e-9 && Math.abs(at[1] - start[1]) < 1e-9 && start[2] <= at[2] + 1e-9;
    cuts.forEach((run, k) => {
        const start = run[0];
        const below = (x: number, y: number) => Math.max(tip(x, y) + shifts[k], h.bottom);
        if (over(w.at() ?? null, start)) {
            w.feed('plunge', start, f.plunge);
        } else {
            const arc = leadArc(run, p.leadInRadius, tolerance, h.retract, below);
            linkTo(w, ctx, arc[0] ?? start);
            [...arc.slice(1), ...(arc.length ? [start] : [])].forEach((q) => w.feed('lead', q, f.leadIn));
        }
        run.slice(1).forEach((q) => w.feed('cut', q, f.cutting));
        const next = cuts[k + 1];
        if (!next || !over(run[run.length - 1], next[0])) {
            leadOutArc(run, p.leadOutRadius, tolerance, h.retract, below).forEach((q) => w.feed('lead', q, f.leadOut));
        }
    });
    leave(w, h, f);
    return w.done();
}
