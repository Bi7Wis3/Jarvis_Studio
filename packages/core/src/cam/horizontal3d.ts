// 3D horizontal: finds the flat areas of the part and clears each at its own height, like the floor of a pocket.

import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { areaLoops, cutAreaLoops, type AreaLoop } from './clear3d';
import { checkFeeds, fieldFor, leave, millingTool, new3dBase, round4, stockLeft } from './link3d';
import type { P2 } from './geometry';
import { boundaryRegions } from './limits3d';
import { pathWriter } from './moves';
import { offsetRegions, type Region2 } from './offset';
import { combineRegions, levelRegions, maskRegions, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';

export interface HorizontalParams {
    /** How far the straight pieces may stray from the true outlines. */
    tolerance: number;
    /** Distance between passes, at most the tool's flat width. */
    stepover: number;
    direction: 'climb' | 'conventional';
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    // Added later: absent on operations saved before them, which then cut as they did.
    /** Axial offset passes: `stepdowns` passes over each flat area, `maxStepdown` apart, the last at the flat. */
    axialPasses?: boolean;
    maxStepdown?: number;
    stepdowns?: number;
    /** With axial offset passes: every flat at one step before the next step down (otherwise flat by flat). */
    orderByDepth?: boolean;
}

export interface HorizontalOperation extends OperationBase {
    type: 'horizontal3d';
    horizontal: HorizontalParams;
}

export function newHorizontalOperation(id: string, name: string, tool: CamTool): HorizontalOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'horizontal3d',
        horizontal: {
            tolerance: 0.02,
            stepover: round4(0.4 * diameter),
            direction: 'climb',
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

export interface FlatArea {
    z: number;
    /** 1 for the cells of the area. */
    mask: Uint8Array;
    count: number;
}

/**
 * The flat areas of the part, highest first: cells level with all eight neighbours within `flatness`, grouped by
 * height (an area's height is the highest of its cells). Groups of fewer than `minCells` cells are left out.
 */
export function flatAreas(s: Surface3d, flatness = 1e-3, minCells = 4): FlatArea[] {
    const { nx, ny } = s.grid;
    const m = s.model;
    const flat: number[] = [];
    for (let j = 1; j < ny - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
            const k = j * nx + i;
            const z = m[k];
            if (!(z > -Infinity) || z <= s.floor + flatness) {
                continue;
            }
            let level = true;
            for (let dj = -1; dj <= 1 && level; dj++) {
                for (let di = -1; di <= 1; di++) {
                    const v = m[k + dj * nx + di];
                    if (!(Math.abs(v - z) <= flatness)) {
                        level = false;
                        break;
                    }
                }
            }
            if (level) {
                flat.push(k);
            }
        }
    }
    flat.sort((a, b) => m[b] - m[a]);
    const out: FlatArea[] = [];
    let i = 0;
    while (i < flat.length) {
        const top = m[flat[i]];
        let j = i;
        while (j + 1 < flat.length && top - m[flat[j + 1]] <= flatness) {
            j++;
        }
        if (j - i + 1 >= minCells) {
            const mask = new Uint8Array(nx * ny);
            for (let k = i; k <= j; k++) {
                mask[flat[k]] = 1;
            }
            out.push({ z: top, mask, count: j - i + 1 });
        }
        i = j + 1;
    }
    return out;
}

export function horizontalToolpath(op: HorizontalOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][]): Toolpath {
    const { profile } = millingTool(op.tool, 'Horizontal');
    const p = op.horizontal;
    // The flat middle of the tool's end: what leaves a flat floor.
    const flatR = profile.kind === 'flat' ? profile.radius : profile.flat;
    if (!(flatR > 0)) {
        throw new Error('Horizontal needs a tool with a flat end');
    }
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    if (p.stepover > 2 * flatR + 1e-9) {
        throw new Error(`The stepover can be at most ${round4(2 * flatR)} mm with this tool, or ridges are left`);
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, surface: padded, steps } = fieldFor(surface, profile, radial, axial);
    const tolerance = Math.max(p.tolerance, 0.000001);
    const reverse = (p.direction === 'climb') !== f.clockwise;
    const allowed = boundaryRegions(op.boundary, g, surface, profile.radius, tolerance, boundary);

    // Axial offset passes: heights above each flat, highest first, the last the flat itself.
    const passes = p.axialPasses ? p.stepdowns ?? 1 : 1;
    if (p.axialPasses) {
        if (!Number.isInteger(passes) || passes < 1 || passes > 1000) {
            throw new Error('The number of stepdowns must be a whole number from 1 to 1000');
        }
        if (!((p.maxStepdown ?? 0) > 0)) {
            throw new Error('The maximum roughing stepdown must be more than 0');
        }
    }
    const offsets = Array.from({ length: passes }, (_, i) => (passes - 1 - i) * (p.axialPasses ? p.maxStepdown! : 0));

    const w = pathWriter(op.linking);
    const jobs: { z: number; r: Region2; loops: AreaLoop[] }[] = [];
    for (const area of flatAreas(padded)) {
        const z = area.z + axial;
        if (area.z < h.bottom - 1e-9 || area.z > h.top + 1e-9) {
            continue;
        }
        if (z > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        // Tool centres whose flat end reaches the area, where the tool can go down to its height.
        const near = offsetRegions(maskRegions(area.mask, grid, tolerance), flatR, tolerance);
        const reach = levelRegions(field, grid, z + tolerance, tolerance, steps);
        const areas = combineRegions(near, reach, 'intersection');
        for (const r of allowed ? combineRegions(areas, allowed, 'intersection') : areas) {
            const loops = areaLoops(r, p.stepover, flatR * (1 - 1e-6), tolerance, false)
                .map((l) => reverse ? { ...l, pts: [...l.pts].reverse() } : l);
            if (loops.length) {
                jobs.push({ z, r, loops });
            }
        }
    }
    // Every area is one the tool reaches at its flat's height (the field there is no higher), so it is clear higher up
    // too. Heights above the top height cut nothing and are left out.
    const cutAt = (job: typeof jobs[number], dz: number) => {
        if (dz === 0 || job.z + dz <= h.top + 1e-9) {
            if (job.z + dz > h.retract + 1e-9) {
                throw new Error('An axial offset pass lies above the retract height');
            }
            cutAreaLoops(w, h, f, job.r, job.loops, job.z + dz, () => null);
        }
    };
    if (p.axialPasses && p.orderByDepth) {
        offsets.forEach((dz) => jobs.forEach((job) => cutAt(job, dz)));
    } else {
        jobs.forEach((job) => offsets.forEach((dz) => cutAt(job, dz)));
    }
    leave(w, h, f);
    return w.done();
}
