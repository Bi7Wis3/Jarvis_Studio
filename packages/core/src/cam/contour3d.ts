// 3D contour (waterline): at levels from the top down, the tool goes once round every outline where it touches the
// part at that height.

import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type Vec3 } from './job';
import { checkFeeds, clearAbove, fieldFor, leave, linkTo, millingTool, new3dBase, round4, runStep, stockLeft, tipAt } from './link3d';
import { clipLoop, limitsOf, restPieces, slopePieces, type StandingStock } from './limits3d';
import { pathWriter } from './moves';
import { loopLength, regionLoops, segmentInside, startNearest, toLoops } from './offset';
import { flatAreas } from './horizontal3d';
import { levelRegions, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface Contour3dParams extends FilletParams {
    /** How far the straight pieces may stray from the true outline. */
    tolerance: number;
    /** Height between levels. */
    maxStepdown: number;
    direction: 'climb' | 'conventional';
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    // Added later: absent on operations saved before them, which then cut as they did.
    /** The levels from the bottom up, in place of from the top down. */
    orderBottomUp?: boolean;
    /** An extra level at the height of each flat area of the part (plus the axial stock), so flats get their pass at their own height. */
    flatAreaDetection?: boolean;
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

export function contour3dToolpath(op: Contour3dOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Contour');
    const p = op.contour3d;
    if (!(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    const f = op.feeds;
    checkFeeds(f);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, steps, surface: padded } = fieldFor(surface, profile, radial, axial, filletRadius(p));
    const tolerance = Math.max(p.tolerance, 0.000001);
    let levels = depthLevels(h.top, h.bottom, true, p.maxStepdown, 0);
    // A flat's own level is read a hair above it: the field over the flat is its height to the float's last place.
    const flatLevels = new Set<number>();
    if (p.flatAreaDetection) {
        const flats = flatAreas(padded).map((a) => a.z + axial).filter((z) => z < h.top - tolerance && z > h.bottom + tolerance);
        flats.forEach((z) => flatLevels.add(z));
        levels = [...levels, ...flats].sort((a, b) => b - a).filter((z, i, all) => i === 0 || all[i - 1] - z > tolerance);
    }
    if (p.orderBottomUp) {
        levels = [...levels].reverse();
    }
    const { allowed, slope, rest } = limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before });
    const tip = (x: number, y: number) => tipAt({ field, grid }, x, y);
    const stock = linkStock(g, profile, standing);
    /** A loop at height z cut by the boundary, the slope range and the rest areas: whole, or open pieces. */
    const limit = (loop: P2[], z: number): { pts: P2[]; closed: boolean }[] => {
        let pieces = allowed ? clipLoop(loop, z, allowed) : [{ pts: loop, closed: true }];
        const cutBy = (keep: (line: Vec3[]) => Vec3[][]) => {
            pieces = pieces.flatMap((piece) => {
                const line: Vec3[] = (piece.closed ? [...piece.pts, piece.pts[0]] : piece.pts).map((q) => [q[0], q[1], z]);
                const cut = keep(line);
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
    // The loops come with the part on their right: climb milling with a clockwise spindle.
    const reverse = (p.direction === 'climb') !== f.clockwise;
    // The grid's own edge bounds the areas too; loops lying wholly on it do not touch the part.
    const [bx0, by0] = [grid.x0 + grid.cellX / 2, grid.y0 + grid.cellY / 2];
    const [bx1, by1] = [grid.x0 + (grid.nx - 0.5) * grid.cellX, grid.y0 + (grid.ny - 0.5) * grid.cellY];
    const onEdge = (q: P2) => Math.min(Math.abs(q[0] - bx0), Math.abs(q[0] - bx1), Math.abs(q[1] - by0), Math.abs(q[1] - by1)) < 1e-4;

    const w = pathWriter(op.linking);
    const link = op.linking;
    let any = false;
    for (const z of levels) {
        const left = levelRegions(field, grid, flatLevels.has(z) ? z + 4 * Math.abs(z) * 2 ** -23 + 1e-9 : z, tolerance, steps)
            .flatMap(regionLoops)
            .filter((l) => !l.every(onEdge) && loopLength(l) > 4 * tolerance)
            .map((l) => reverse ? [...l].reverse() : l)
            .flatMap((l) => allowed || slope || rest ? limit(l, z) : [{ pts: l, closed: true }]);
        any ||= left.length > 0;
        while (left.length) {
            const at = w.at();
            let pick = 0;
            if (at) {
                let best = Infinity;
                left.forEach((l, i) => {
                    const d = l.closed ? toLoops([at[0], at[1]], [l.pts]).d : Math.hypot(l.pts[0][0] - at[0], l.pts[0][1] - at[1]);
                    if (d < best) {
                        best = d;
                        pick = i;
                    }
                });
            }
            const item = left.splice(pick, 1)[0];
            const pts = at && item.closed ? startNearest(item.pts, [at[0], at[1]]) : item.pts;
            const start: Vec3 = [pts[0][0], pts[0][1], z];
            const near = at && link.keepDown && Math.hypot(start[0] - at[0], start[1] - at[1]) <= link.stayDown + 1e-9
                && (!allowed || segmentInside([at[0], at[1]], [start[0], start[1]], allowed));
            if (near && clearAbove(field, grid, at, start, h.bottom)) {
                w.feed('cut', start, f.cutting);
            } else {
                // Down at the loop's start, by the retraction policy.
                linkTo(w, { field, grid, heights: h, feeds: f, linking: link, stock }, start);
            }
            for (const q of item.closed ? [...pts.slice(1), pts[0]] : pts.slice(1)) {
                w.feed('cut', [q[0], q[1], z], f.cutting);
            }
        }
    }
    if (rest && !any) {
        throw new Error('No pass is left over rest material: no level\'s outline runs where the rest material tool could not reach');
    }
    leave(w, h, f);
    return w.done();
}
