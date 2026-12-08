// 3D radial: spokes out from a centre, the tool riding on the surface along each.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { checkFeeds, fieldFor, millingTool, new3dBase, round4, runsAlong, runStep, stockLeft, writeRuns, type Run, type RunContext, shapeRuns } from './link3d';
import { newPassShaping, type PassShaping } from './passes3d';
import { pathWriter } from './moves';
import { limitsOf, type StandingStock } from './limits3d';
import { densify, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface RadialParams extends PassShaping, FilletParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** Degrees between spokes. */
    angularStep: number;
    /** Degrees from the machining X axis, counter-clockwise. */
    angleFrom: number;
    angleTo: number;
    innerRadius: number;
    /** 0: out to the farthest corner of the model's box grown by the tool. */
    outerRadius: number;
    /** The centre at the middle of the model's box; otherwise at centerX, centerY. */
    useModelCenter: boolean;
    centerX: number;
    centerY: number;
    /** 'both' runs out and in by turns; climb and conventional run every spoke the same way. */
    direction: 'climb' | 'conventional' | 'both';
    /** Spokes start at the inner radius (otherwise at the outer one). */
    linkFromInsideToOutside: boolean;
    multipleDepths: boolean;
    maxStepdown: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /** Also cut where the tool is clear of the part, at the bottom height. */
    machineOutside: boolean;
}

export interface RadialOperation extends OperationBase {
    type: 'radial3d';
    radial: RadialParams;
}

export function newRadialOperation(id: string, name: string, tool: CamTool): RadialOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'radial3d',
        radial: {
            tolerance: 0.02,
            angularStep: 1,
            angleFrom: 0,
            angleTo: 360,
            innerRadius: 0,
            outerRadius: 0,
            useModelCenter: true,
            centerX: 0,
            centerY: 0,
            direction: 'both',
            linkFromInsideToOutside: true,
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

/** The centre and outer radius in use: the model's box middle, and its farthest grown corner, where asked. */
export function radialLayout(g: JobGeometry, useModelCenter: boolean, centerX: number, centerY: number, outerRadius: number, grow: number): { centre: P2; outer: number } {
    const centre: P2 = useModelCenter ? [(g.model.min[0] + g.model.max[0]) / 2, (g.model.min[1] + g.model.max[1]) / 2] : [centerX, centerY];
    if (outerRadius > 0) {
        return { centre, outer: outerRadius };
    }
    let outer = 0;
    for (const x of [g.model.min[0] - grow, g.model.max[0] + grow]) {
        for (const y of [g.model.min[1] - grow, g.model.max[1] + grow]) {
            outer = Math.max(outer, Math.hypot(x - centre[0], y - centre[1]));
        }
    }
    return { centre, outer };
}

export function radialToolpath(op: RadialOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Radial');
    const p = op.radial;
    if (!(p.angularStep > 0)) {
        throw new Error('The angular step must be more than 0');
    }
    if (!Number.isFinite(p.angleFrom) || !Number.isFinite(p.angleTo) || p.angleTo < p.angleFrom) {
        throw new Error('The end angle cannot be less than the start angle');
    }
    if (!(p.innerRadius >= 0) || !(p.outerRadius >= 0)) {
        throw new Error('The inner and outer radius cannot be less than 0');
    }
    if (!p.useModelCenter && (!Number.isFinite(p.centerX) || !Number.isFinite(p.centerY))) {
        throw new Error('The centre must be a point');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const { centre, outer } = radialLayout(g, p.useModelCenter, p.centerX, p.centerY, p.outerRadius, profile.radius + radial);
    if (!(outer > p.innerRadius)) {
        throw new Error('The outer radius must be more than the inner radius');
    }
    const span = Math.min(360, p.angleTo - p.angleFrom);
    let count = Math.floor(span / p.angularStep + 1e-9) + 1;
    if (span >= 360 - 1e-9 && (count - 1) * p.angularStep >= 360 - 1e-9) {
        // A full turn: the last spoke would lie on the first.
        count--;
    }
    if (count > 20000) {
        throw new Error('The angular step gives more than 20000 spokes');
    }
    const h = resolveHeights(op.heights, g);
    const levels = p.multipleDepths ? depthLevels(h.top, h.bottom, true, p.maxStepdown, 0) : [h.bottom];
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: p.machineOutside,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };
    const at = (r: number, a: number): P2 => [centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)];
    // Climb with a clockwise spindle and spokes stepping counter-clockwise keeps the uncut side on the right going inwards.
    const firstOut = p.direction === 'both' ? p.linkFromInsideToOutside : (p.direction === 'climb') !== f.clockwise;
    const runs: Run[] = [];
    for (const level of levels) {
        for (let i = 0; i < count; i++) {
            const a = (p.angleFrom + i * p.angularStep) * Math.PI / 180;
            const out = p.direction === 'both' ? (i % 2 === 0) === firstOut : firstOut;
            const [r0, r1] = out ? [p.innerRadius, outer] : [outer, p.innerRadius];
            runs.push(...runsAlong(ctx, densify(at(r0, a), at(r1, a), ctx.step), level));
        }
    }
    const w = pathWriter(op.linking);
    const shaped = shapeRuns(ctx, runs, p);
    writeRuns(w, shaped.ctx, shaped.runs);
    return w.done();
}
