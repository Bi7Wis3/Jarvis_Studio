// Circular: mills the wall of an open round hole in full circles, level by level, with arcs onto and off each circle.

import { checkPasses, holeHeights, millRadius, nearestHoles, passRadii, wallRadius } from './bore';
import type { OperationGeometry } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type CircularOperation, type JobGeometry, type Vec3 } from './job';
import { arcPieces, pathWriter, where } from './moves';
import { depthLevels, type Toolpath } from './toolpath';
import { num, type CamTool } from './tools';

const round = (v: number) => Number(v.toFixed(4));

export function newCircularOperation(id: string, name: string, tool: CamTool): CircularOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    return {
        id,
        name,
        type: 'circular',
        suppressed: false,
        tool,
        feeds: face.feeds,
        heights: holeHeights(),
        linking: face.linking,
        geometry: { faces: [] },
        circular: {
            tolerance: 0.01,
            multiplePasses: false,
            stepovers: 1,
            stepover: diameter > 0 ? round(0.4 * diameter) : 1,
            // On from the start: full depth in one pass is too much for a light machine.
            multipleDepths: true,
            maxStepdown: round(Math.max(0.1, diameter / 2)),
            evenStepdowns: false,
            direction: 'climb',
            repeatFinishingPass: false,
            stockToLeave: false,
            radialStock: 0,
            leadRadius: round(diameter / 10),
            leadToCenter: true,
        },
    };
}

/** Z levels from the top down to the bottom; with even steps all the same height. */
function levelsOf(top: number, bottom: number, multiple: boolean, maxStep: number, even: boolean): number[] {
    if (!multiple || !even) {
        return depthLevels(top, bottom, multiple, maxStep, 0);
    }
    const count = Math.ceil((top - bottom) / maxStep - 1e-9);
    if (count > 10000) {
        throw new Error('The stepdown gives more than 10000 levels');
    }
    const step = (top - bottom) / count;
    return Array.from({ length: count }, (_, i) => i === count - 1 ? bottom : top - (i + 1) * step);
}

export function circularToolpath(op: CircularOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const toolRadius = millRadius(op.tool, 'Circular milling');
    const p = op.circular;
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0) || !(f.leadIn > 0) || !(f.leadOut > 0)) {
        throw new Error('The cutting, plunge, lead-in and lead-out feedrates must be more than 0');
    }
    if (p.multipleDepths && !(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    if (!(p.leadRadius >= 0)) {
        throw new Error('The lead radius cannot be less than 0');
    }
    checkPasses(p);
    const radialStock = p.stockToLeave ? p.radialStock : 0;
    if (!(radialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    if (!picked.holes.length) {
        throw new Error('Pick the holes to mill');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Climb inside a hole with a clockwise spindle runs counter-clockwise seen from +Z.
    const s = (p.direction === 'climb') === f.clockwise ? 1 : -1;

    const plan = nearestHoles(picked.holes.map((hole) => {
        const wall = wallRadius(hole, toolRadius, radialStock);
        const h = resolveHeights(op.heights, g, { top: hole.top, bottom: hole.bottom });
        if (!(h.bottom < h.top - 1e-9)) {
            throw new Error(`The hole at ${where(hole.x, hole.y)} has no depth: set the bottom height below its top`);
        }
        return { hole, h, radii: passRadii(wall, p), levels: levelsOf(h.top, h.bottom, p.multipleDepths, p.maxStepdown, p.evenStepdowns) };
    }));

    const w = pathWriter(op.linking);
    let clearance = -Infinity;
    for (const { hole, h, radii, levels } of plan) {
        const { x, y } = hole;
        clearance = Math.max(clearance, h.clearance);
        const at = w.at();
        if (!at) {
            w.rapid([x, y, h.clearance]);
        } else {
            const travel = Math.max(at[2], h.retract);
            w.rapid([at[0], at[1], travel]);
            w.rapid([x, y, travel]);
        }
        w.rapid([x, y, h.retract]);
        w.rapid([x, y, h.feed]);
        const circle = (r: number, z: number) => {
            const n = arcPieces(r, 2 * Math.PI, tolerance);
            for (let j = 1; j <= n; j++) {
                const t = s * 2 * Math.PI * j / n;
                w.feed('cut', [x + r * Math.cos(t), y + r * Math.sin(t), z], f.cutting);
            }
        };
        for (const z of levels) {
            // Down the middle of the hole, which is open.
            w.feed('lead', [x, y, w.at()![2]], f.leadOut);
            w.feed('plunge', [x, y, z], f.plunge);
            for (const r of radii) {
                // The lead arcs touch the circle from inside at angle 0; the circle runs in the sense s.
                const a = Math.min(p.leadRadius, r / 2);
                const point = (px: number, py: number): Vec3 => [x + px, y + py, z];
                if (a > 1e-9) {
                    const c = r - a;
                    const arc = (from: number, feed: number) => {
                        const n = arcPieces(a, Math.PI / 2, tolerance);
                        for (let j = 1; j <= n; j++) {
                            const t = from + s * (Math.PI / 2) * j / n;
                            w.feed('lead', point(c + a * Math.cos(t), a * Math.sin(t)), feed);
                        }
                    };
                    const start = point(c, -s * a);
                    if (!p.leadToCenter) {
                        // Across from the end of the last pass, or from the middle, to a point a lead radius inside.
                        w.feed('lead', start, f.leadIn);
                    } else {
                        w.feed('lead', point(0, 0), f.leadIn);
                        w.feed('lead', start, f.leadIn);
                    }
                    arc(-s * Math.PI / 2, f.leadIn);
                    circle(r, z);
                    arc(0, f.leadOut);
                } else {
                    if (p.leadToCenter) {
                        w.feed('lead', point(0, 0), f.leadIn);
                    } else {
                        w.feed('lead', point(Math.max(0, r - p.leadRadius), 0), f.leadIn);
                    }
                    w.feed('lead', point(r, 0), f.leadIn);
                    circle(r, z);
                    w.feed('lead', p.leadToCenter ? point(0, 0) : point(Math.max(0, r - p.leadRadius), 0), f.leadOut);
                }
                if (p.leadToCenter) {
                    w.feed('lead', point(0, 0), f.leadOut);
                }
            }
        }
        const end = w.at()!;
        w.retract([end[0], end[1], h.retract], f.leadOut);
    }
    const last = w.at()!;
    w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    return w.done();
}
