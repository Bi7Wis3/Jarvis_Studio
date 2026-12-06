// 3D contour (waterline): at levels from the top down, the tool goes once round every outline where it touches the
// part at that height.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type Vec3 } from './job';
import { checkFeeds, clearAbove, enterAt, fieldFor, leave, millingTool, new3dBase, round4, stockLeft } from './link3d';
import { pathWriter } from './moves';
import { loopLength, regionLoops, startNearest, toLoops } from './offset';
import { levelRegions, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';

export interface Contour3dParams extends FilletParams {
    /** How far the straight pieces may stray from the true outline. */
    tolerance: number;
    /** Height between levels. */
    maxStepdown: number;
    direction: 'climb' | 'conventional';
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface Contour3dOperation extends OperationBase {
    type: 'contour3d';
    contour3d: Contour3dParams;
}

export function newContour3dOperation(id: string, name: string, tool: CamTool): Contour3dOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'contour3d',
        contour3d: {
            tolerance: 0.02,
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            direction: 'climb',
            ...newFillets(diameter),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

export function contour3dToolpath(op: Contour3dOperation, g: JobGeometry, surface: Surface3d): Toolpath {
    const { profile } = millingTool(op.tool, 'Contour');
    const p = op.contour3d;
    if (!(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const levels = depthLevels(h.top, h.bottom, true, p.maxStepdown, 0);
    const { field, grid, steps } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    const tolerance = Math.max(p.tolerance, 0.000001);
    // The loops come with the part on their right: climb milling with a clockwise spindle.
    const reverse = (p.direction === 'climb') !== f.clockwise;
    // The grid's own edge bounds the areas too; loops lying wholly on it do not touch the part.
    const [bx0, by0] = [grid.x0 + grid.cellX / 2, grid.y0 + grid.cellY / 2];
    const [bx1, by1] = [grid.x0 + (grid.nx - 0.5) * grid.cellX, grid.y0 + (grid.ny - 0.5) * grid.cellY];
    const onEdge = (q: P2) => Math.min(Math.abs(q[0] - bx0), Math.abs(q[0] - bx1), Math.abs(q[1] - by0), Math.abs(q[1] - by1)) < 1e-4;

    const w = pathWriter(op.linking);
    const link = op.linking;
    for (const z of levels) {
        const left = levelRegions(field, grid, z, tolerance, steps)
            .flatMap(regionLoops)
            .filter((l) => !l.every(onEdge) && loopLength(l) > 4 * tolerance)
            .map((l) => reverse ? [...l].reverse() : l);
        while (left.length) {
            const at = w.at();
            let pick = 0;
            if (at) {
                let best = Infinity;
                left.forEach((l, i) => {
                    const d = toLoops([at[0], at[1]], [l]).d;
                    if (d < best) {
                        best = d;
                        pick = i;
                    }
                });
            }
            const loop = left.splice(pick, 1)[0];
            const pts = at ? startNearest(loop, [at[0], at[1]]) : loop;
            const start: Vec3 = [pts[0][0], pts[0][1], z];
            const near = at && link.keepDown && Math.hypot(start[0] - at[0], start[1] - at[1]) <= link.stayDown + 1e-9;
            if (near && clearAbove(field, grid, at, start, h.bottom)) {
                w.feed('cut', start, f.cutting);
            } else {
                // Down at the loop's start from the feed height.
                enterAt(w, h, f, start);
            }
            for (const q of [...pts.slice(1), pts[0]]) {
                w.feed('cut', [q[0], q[1], z], f.cutting);
            }
        }
    }
    leave(w, h, f);
    return w.done();
}
