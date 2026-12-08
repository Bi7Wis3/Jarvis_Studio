// 3D parallel: straight passes side by side over the part, the tool riding on the surface (drop-cutter on a grid).

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { checkFeeds, fieldFor, millingTool, new3dBase, round4, runsAlong, runStep, stockLeft, writeRuns, type Run, type RunContext, shapeRuns } from './link3d';
import { newPassShaping, type PassShaping } from './passes3d';
import { pathWriter } from './moves';
import { limitsOf, type StandingStock } from './limits3d';
import type { Surface3d } from './surface3d';
import { densify } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface ParallelParams extends PassShaping, FilletParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** Distance between passes. */
    stepover: number;
    /** Degrees from the machining X axis. */
    passAngle: number;
    /** 'both' zig-zags; climb and conventional cut every pass the same way. */
    direction: 'climb' | 'conventional' | 'both';
    /** Roughing in Z: levels from the top down, each pass never below its level. */
    multipleDepths: boolean;
    maxStepdown: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /** Also cut where the tool is clear of the part, at the bottom height (otherwise those stretches are left out). */
    machineOutside: boolean;
    /** A second set of passes across the first (at the pass direction plus 90 degrees), against the cusps. Absent: off. */
    perpendicularPasses?: boolean;
}

export interface ParallelOperation extends OperationBase {
    type: 'parallel3d';
    parallel: ParallelParams;
}

export function newParallelOperation(id: string, name: string, tool: CamTool): ParallelOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'parallel3d',
        parallel: {
            tolerance: 0.02,
            stepover: round4(0.1 * diameter),
            passAngle: 0,
            direction: 'both',
            multipleDepths: false,
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            ...newPassShaping(),
            ...newFillets(diameter),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
            machineOutside: false,
        },
    };
}

export function parallelToolpath(op: ParallelOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Parallel');
    const p = op.parallel;
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    if (!Number.isFinite(p.passAngle)) {
        throw new Error('The pass direction must be a number of degrees');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const levels = p.multipleDepths ? depthLevels(h.top, h.bottom, true, p.maxStepdown, 0) : [h.bottom];
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: p.machineOutside,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };

    const grow = profile.radius + radial;
    const [x0, y0, x1, y1] = [g.model.min[0] - grow, g.model.min[1] - grow, g.model.max[0] + grow, g.model.max[1] + grow];
    // Passes step towards +v, so the uncut side is +v: climb with a clockwise spindle keeps it on the right, running -u.
    const firstBack = (p.direction !== 'conventional') === f.clockwise;
    /** The passes at one level along `degrees`: u runs along them, v across; they cover the model's box grown by the tool. */
    const passes = (degrees: number, level: number): Run[] => {
        const a = degrees * Math.PI / 180;
        const [cos, sin] = [Math.cos(a), Math.sin(a)];
        const box: P2[] = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map(([x, y]) => [x * cos + y * sin, -x * sin + y * cos]);
        const vMin = Math.min(...box.map((q) => q[1]));
        const vMax = Math.max(...box.map((q) => q[1]));
        const gaps = vMax - vMin > 1e-9 ? Math.ceil((vMax - vMin) / p.stepover - 1e-9) : 0;
        if (gaps + 1 > 20000) {
            throw new Error('The stepover gives more than 20000 passes');
        }
        const xyOf = (u: number, v: number): P2 => [u * cos - v * sin, u * sin + v * cos];
        /** Where the line at v crosses the box, along u. */
        const span = (v: number): [number, number] => {
            const us: number[] = [];
            box.forEach((q, i) => {
                const r = box[(i + 1) % 4];
                if ((q[1] - v) * (r[1] - v) <= 0 && Math.abs(r[1] - q[1]) > 1e-12) {
                    us.push(q[0] + (r[0] - q[0]) * (v - q[1]) / (r[1] - q[1]));
                }
            });
            if (!us.length) {
                const all = box.map((q) => q[0]);
                return [Math.min(...all), Math.max(...all)];
            }
            return [Math.min(...us), Math.max(...us)];
        };
        const out: Run[] = [];
        for (let i = 0; i <= gaps; i++) {
            const v = gaps ? vMin + (vMax - vMin) * i / gaps : (vMin + vMax) / 2;
            const [u0, u1] = span(v);
            const back = p.direction === 'both' ? (i % 2 === 0) === firstBack : firstBack;
            const xy = densify(xyOf(back ? u1 : u0, v), xyOf(back ? u0 : u1, v), ctx.step);
            out.push(...runsAlong(ctx, xy, level));
        }
        return out;
    };
    const runs: Run[] = [];
    for (const level of levels) {
        runs.push(...passes(p.passAngle, level));
        // Add perpendicular passes: the same passes again across the first ones, at each level.
        if (p.perpendicularPasses) {
            runs.push(...passes(p.passAngle + 90, level));
        }
    }
    const w = pathWriter(op.linking);
    const shaped = shapeRuns(ctx, runs, p);
    writeRuns(w, shaped.ctx, shaped.runs);
    return w.done();
}
