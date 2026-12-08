// 3D pocket clearing (roughing): level by level from the stock's top down, everything the tool can reach at the level
// is cleared with concentric passes, entering from outside the stock where it can, by a helix where it cannot. With
// rest machining only what still stands is cleared, entering where nothing stands where it can.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { areaLoops, cutAreaLoops, type RingCache } from './clear3d';
import { flatAreas } from './horizontal3d';
import { checkFeeds, enterAt, fieldFor, fitHelix, leave, millingTool, new3dBase, round4, stockLeft, writeHelix } from './link3d';
import { boundaryRegions, restRough, type StandingStock } from './limits3d';
import { pathWriter } from './moves';
import { segmentInside, startNearest, toLoops, type Region2 } from './offset';
import { cellSize } from './simulate';
import { combineRegions, densify, growField, levelRegions, type Surface3d } from './surface3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';

export interface Pocket3dParams {
    /** How far the straight pieces may stray from the true outlines. */
    tolerance: number;
    /** Distance between passes (the reference's maximum stepover). */
    stepover: number;
    /** Height between levels (maximum roughing stepdown). */
    maxStepdown: number;
    direction: 'climb' | 'conventional';
    /** Extra levels at the heights of the part's flat areas, so they are left with an even skin. */
    flatAreaDetection: boolean;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /** Degrees of descent along the entry helix. */
    rampAngle: number;
    helixDiameter: number;
    /** Height above the level cut before where the helix begins. */
    rampClearance: number;
}

export interface Pocket3dOperation extends OperationBase {
    type: 'pocket3d';
    pocket3d: Pocket3dParams;
}

export function newPocket3dOperation(id: string, name: string, tool: CamTool): Pocket3dOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'pocket3d',
        pocket3d: {
            tolerance: 0.02,
            stepover: round4(0.4 * diameter),
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            direction: 'climb',
            flatAreaDetection: false,
            // Roughing leaves a skin for the finishing passes.
            stockToLeave: true,
            radialStock: round4(Math.min(0.5, diameter / 10)),
            axialStock: round4(Math.min(0.5, diameter / 10)),
            rampAngle: 2,
            helixDiameter: round4(0.95 * diameter),
            rampClearance: 2.5,
        },
    };
}

/**
 * `boundary`: the closed outlines of a selection boundary. `before`: the stock the job's earlier operations leave, for
 * rest machining from them.
 */
export function pocket3dToolpath(op: Pocket3dOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock): Toolpath {
    const { profile, diameter } = millingTool(op.tool, 'Pocket clearing');
    const p = op.pocket3d;
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    if (p.stepover > diameter + 1e-9) {
        throw new Error(`The stepover can be at most ${round4(diameter)} mm with this tool`);
    }
    if (!(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    if (!(p.rampAngle > 0) || p.rampAngle >= 90 || !(p.helixDiameter > 0) || !(p.rampClearance >= 0)) {
        throw new Error('The ramp angle must be between 0 and 90 degrees, the helix diameter more than 0 and the ramp clearance 0 or more');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, surface: padded, steps } = fieldFor(surface, profile, radial, axial);
    // Against triangles the areas' outlines are found on the surface itself. A made-up grid alone is raised to the
    // highest of each cell's neighbours, so no point between cell centres is let down too far.
    const [heights, refine] = padded.triangles ? [field, steps] : [growField(field, grid), { jump: steps.jump }];
    const tolerance = Math.max(p.tolerance, 0.000001);
    const R = profile.radius;
    const allowed = boundaryRegions(op.boundary, g, surface, R, tolerance, boundary);
    const rough = op.rest ? restRough(op.rest, g, surface, profile, tolerance, { field: heights, grid }, before) : null;

    let levels = depthLevels(h.top, h.bottom, true, p.maxStepdown, 0);
    if (p.flatAreaDetection) {
        const flats = flatAreas(padded).map((a) => a.z + axial).filter((z) => z < h.top - tolerance && z > h.bottom + tolerance);
        levels = [...levels, ...flats].sort((a, b) => b - a).filter((z, i, all) => i === 0 || all[i - 1] - z > tolerance);
    }
    if (levels[levels.length - 1] > h.retract + 1e-9) {
        throw new Error('The stock to leave puts the cut above the retract height');
    }

    // Tool centres that reach the stock: its box grown by the tool's radius. Further out the tool is in the air.
    const [sx0, sy0, sx1, sy1] = [g.stock.min[0], g.stock.min[1], g.stock.max[0], g.stock.max[1]];
    const outside = (q: P2) => Math.hypot(Math.max(sx0 - q[0], 0, q[0] - sx1), Math.max(sy0 - q[1], 0, q[1] - sy1));
    const reachStock: Region2 = { outer: [[sx0 - R, sy0 - R], [sx1 + R, sy0 - R], [sx1 + R, sy1 + R], [sx0 - R, sy1 + R]], holes: [] };
    const inAir = (q: P2) => outside(q) >= R - Math.max(tolerance, cellSize(grid) / 4);
    const reverse = (p.direction === 'climb') !== f.clockwise;
    // The tool clears within its radius of a pass (a round end leaves cusps there, as between passes).
    const cleanReach = R * (1 - 1e-6);

    const w = pathWriter(op.linking);
    const ringCache: RingCache = [];
    let skipped = 0;
    levels.forEach((z, li) => {
        const above = li === 0 ? h.top : levels[li - 1];
        const reach = combineRegions(levelRegions(heights, grid, z + 1e-5, padded.triangles ? tolerance / 2 : tolerance, refine), [reachStock], 'intersection');
        let areas = allowed ? combineRegions(reach, allowed, 'intersection') : reach;
        if (rough) {
            // Only where the tool would cut standing stock.
            const cut = rough.cutAt(z);
            areas = cut.length && areas.length ? combineRegions(areas, cut, 'intersection') : [];
        }
        const air = rough ? (q: P2) => rough.airAt(q, z) : null;
        /** Whether a loop cuts nothing: every point of it beside the stock, or with rest machining over no standing stock. */
        const idle = (pts: P2[]): boolean => air
            ? pts.every((q, i) => densify(q, pts[(i + 1) % pts.length], cellSize(grid)).every(air))
            : pts.every(inAir);
        for (const area of areas) {
            // Open to the outside: some of the area lies beyond the stock, where the tool can come down in the air.
            // With rest machining: some of its outline lies where nothing stands.
            let entry: P2 | null = null;
            let farthest = -1;
            for (const q of area.outer) {
                // Points over no standing stock first (the stock's box lies within a million mm).
                const d = air ? (air(q) ? 1e6 : 0) + outside(q) : outside(q);
                if (d > farthest) {
                    farthest = d;
                    entry = q;
                }
            }
            const open = !!entry && (air ? air(entry) : inAir(entry));
            const loops = areaLoops(area, p.stepover, cleanReach, tolerance, open, ringCache)
                .filter((l) => !idle(l.pts))
                .map((l) => reverse ? { ...l, pts: [...l.pts].reverse() } : l);
            if (!loops.length) {
                continue;
            }
            const feedZ = Math.min(h.retract, Math.max(h.feed, z));
            const start = Math.max(z, Math.min(feedZ, above + p.rampClearance));
            skipped += cutAreaLoops(w, h, f, area, loops, z, () => {
                if (open) {
                    // Straight down in the air beside the stock, then in at the level.
                    enterAt(w, h, f, [entry![0], entry![1], z]);
                    return entry;
                }
                const helix = fitHelix(area, p.helixDiameter / 2, 0.05 * diameter, tolerance);
                if (!helix) {
                    return null;
                }
                const firstGroup = loops[0].group;
                let best = Infinity;
                let target: P2 = helix.centre;
                for (const l of loops) {
                    if (l.group === firstGroup) {
                        const n = toLoops(helix.centre, [l.pts]);
                        if (n.d < best) {
                            best = n.d;
                            target = startNearest(l.pts, helix.centre)[0];
                        }
                    }
                }
                const angle = Math.atan2(target[1] - helix.centre[1], target[0] - helix.centre[0]);
                writeHelix(w, h, f, helix.centre, helix.radius, angle, !reverse, start, z, p.rampAngle, tolerance);
                const at = w.at()!;
                const end: P2 = [at[0], at[1]];
                return segmentInside(end, target, [area]) ? end : null;
            }, { from: start, angle: p.rampAngle, least: 0.1 * diameter }, air ?? undefined);
        }
        const at = w.at();
        if (at && at[2] < h.retract) {
            w.retract([at[0], at[1], h.retract], f.cutting);
        }
    });
    if (rough && !w.at()) {
        throw new Error(rough.nothing);
    }
    leave(w, h, f);
    const path = w.done();
    return skipped ? { ...path, warnings: [`${skipped} ${skipped === 1 ? 'pass is' : 'passes are'} left uncut: too narrow to ramp into with this tool`] } : path;
}
