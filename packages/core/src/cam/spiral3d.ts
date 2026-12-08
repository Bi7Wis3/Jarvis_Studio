// 3D spiral: one Archimedean spiral round a centre, the tool riding on the surface along it.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { checkFeeds, fieldFor, millingTool, new3dBase, round4, runsAlong, runStep, stockLeft, writeRuns, type Run, type RunContext } from './link3d';
import { pathWriter } from './moves';
import { limitsOf, type StandingStock } from './limits3d';
import { radialLayout } from './radial3d';
import type { Surface3d } from './surface3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface SpiralParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** Distance between turns. */
    stepover: number;
    /** Turning clockwise seen from above. */
    clockwise: boolean;
    innerRadius: number;
    /** 0: out to the farthest corner of the model's box grown by the tool. */
    outerRadius: number;
    /** The centre at the middle of the model's box; otherwise at centerX, centerY. */
    useModelCenter: boolean;
    centerX: number;
    centerY: number;
    /** From the inner radius out (otherwise from the outer radius in). */
    linkFromInsideToOutside: boolean;
    multipleDepths: boolean;
    maxStepdown: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /** Also cut where the tool is clear of the part, at the bottom height. */
    machineOutside: boolean;
    /** One spiral, or closed circles a stepover apart from the inner radius to the outer one. Absent: a spiral. */
    spiralMode?: typeof SPIRAL_MODES[number];
}

export const SPIRAL_MODES = ['spiral', 'circles'] as const;

export interface SpiralOperation extends OperationBase {
    type: 'spiral3d';
    spiral: SpiralParams;
}

export function newSpiralOperation(id: string, name: string, tool: CamTool): SpiralOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'spiral3d',
        spiral: {
            tolerance: 0.02,
            stepover: round4(0.1 * diameter),
            clockwise: false,
            innerRadius: 0,
            outerRadius: 0,
            useModelCenter: true,
            centerX: 0,
            centerY: 0,
            linkFromInsideToOutside: true,
            multipleDepths: false,
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
            machineOutside: false,
        },
    };
}

export function spiralToolpath(op: SpiralOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Spiral');
    const p = op.spiral;
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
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
    const turns = (outer - p.innerRadius) / p.stepover;
    if (turns > 20000) {
        throw new Error('The stepover gives more than 20000 turns');
    }
    const h = resolveHeights(op.heights, g);
    const levels = p.multipleDepths ? depthLevels(h.top, h.bottom, true, p.maxStepdown, 0) : [h.bottom];
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial);
    const tolerance = Math.max(p.tolerance, 0.000001);
    const step = runStep(grid);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step, tolerance, machineOutside: p.machineOutside,
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before }) };

    // r = inner + stepover * t / (2 pi); points no further apart than the step along the curve.
    // Made from the inside out and turned round for outside in: the way round is that of travel either way.
    if (p.spiralMode !== undefined && !SPIRAL_MODES.includes(p.spiralMode)) {
        throw new Error('The spiral mode must be a spiral or concentric circles');
    }
    const paths: P2[][] = [];
    if (p.spiralMode === 'circles') {
        // Concentric circles a stepover apart, each run the way the spiral would turn, the last at the outer radius.
        const sense = p.clockwise ? -1 : 1;
        const count = Math.ceil(turns - 1e-9);
        for (let k = 0; k <= count; k++) {
            const r = Math.min(outer, p.innerRadius + k * p.stepover);
            if (r < step / 2) {
                continue;
            }
            const n = Math.max(8, Math.ceil(2 * Math.PI * r / step));
            paths.push(Array.from({ length: n + 1 }, (_, i): P2 => [centre[0] + r * Math.cos(sense * 2 * Math.PI * i / n), centre[1] + r * Math.sin(sense * 2 * Math.PI * i / n)]));
        }
        if (!p.linkFromInsideToOutside) {
            paths.reverse();
        }
    } else {
        const sense = (p.clockwise ? -1 : 1) * (p.linkFromInsideToOutside ? 1 : -1);
        const end = 2 * Math.PI * turns;
        const xy: P2[] = [];
        for (let t = 0; ; ) {
            const r = p.innerRadius + p.stepover * t / (2 * Math.PI);
            xy.push([centre[0] + r * Math.cos(sense * t), centre[1] + r * Math.sin(sense * t)]);
            if (t >= end) {
                break;
            }
            t = Math.min(end, t + step / Math.max(Math.hypot(r, p.stepover / (2 * Math.PI)), step));
        }
        if (!p.linkFromInsideToOutside) {
            xy.reverse();
        }
        paths.push(xy);
    }
    const runs: Run[] = [];
    for (const level of levels) {
        for (const xy of paths) {
            runs.push(...runsAlong(ctx, xy, level));
        }
    }
    const w = pathWriter(op.linking);
    writeRuns(w, ctx, runs);
    return w.done();
}
