// Drilling cycles: plain, counterbore (dwell), chip breaking and deep drilling, written out as single moves.

import type { HoleGeometry, OperationGeometry } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type DrillOperation, type JobGeometry } from './job';
import { pathWriter, where } from './moves';
import type { Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

/** How far the tool's point reaches below the depth where its full diameter starts (0 for a flat end). */
export function tipLength(tool: CamTool): number {
    const k = unitScale(tool);
    const r = num(tool.body, 'diameter') * k / 2;
    const tipR = Math.min(num(tool.body, 'tip-diameter') * k / 2, r);
    const angle = num(tool.body, 'taper-angle');
    switch (tool.type) {
        case 'drill':
        case 'spot drill':
        case 'center drill':
            // The taper angle is the full point angle.
            return angle > 0 && angle < 180 ? (r - tipR) / Math.tan(angle / 2 * Math.PI / 180) : 0;
        case 'counter sink':
        case 'chamfer mill':
            // The taper angle is measured from the axis.
            return angle > 0 && angle < 90 ? (r - tipR) / Math.tan(angle * Math.PI / 180) : 0;
        case 'ball end mill':
            return r;
        case 'bull nose end mill':
            return Math.min(num(tool.body, 'corner-radius') * k, r);
        default:
            return 0;
    }
}

export function newDrillOperation(id: string, name: string, tool: CamTool): DrillOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    const peck = diameter > 0 ? Number(diameter.toFixed(4)) : 1;
    return {
        id,
        name,
        type: 'drill',
        suppressed: false,
        tool,
        feeds: face.feeds,
        heights: {
            clearance: { mode: 'retract', offset: 10 },
            retract: { mode: 'stock top', offset: 5 },
            feed: { mode: 'top', offset: 5 },
            top: { mode: 'hole top', offset: 0 },
            bottom: { mode: 'hole bottom', offset: 0 },
        },
        linking: face.linking,
        geometry: { faces: [] },
        drill: {
            cycle: 'drilling',
            sameDiameter: false,
            optimizeOrder: true,
            orderByDepth: false,
            tipThroughBottom: false,
            breakThrough: 0,
            peckDepth: peck,
            peckReduction: 0,
            minPeck: peck,
            accumulatedPeck: Number((5 * (diameter > 0 ? diameter : 1)).toFixed(4)),
            chipBreak: 0.2,
            dwell: false,
            dwellSeconds: 0,
        },
    };
}

interface Planned {
    hole: HoleGeometry;
    h: Record<'clearance' | 'retract' | 'feed' | 'top' | 'bottom', number>;
    depth: number;
}

/** Nearest neighbour from the first item. */
function nearestOrder(items: Planned[], from: [number, number] | null): Planned[] {
    const left = [...items];
    const out: Planned[] = [];
    let at = from;
    while (left.length) {
        let i = 0;
        if (at) {
            let best = Infinity;
            left.forEach((p, j) => {
                const d = Math.hypot(p.hole.x - at![0], p.hole.y - at![1]);
                if (d < best - 1e-12) {
                    best = d;
                    i = j;
                }
            });
        }
        const [next] = left.splice(i, 1);
        out.push(next);
        at = [next.hole.x, next.hole.y];
    }
    return out;
}

export function drillToolpath(op: DrillOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const tool = op.tool;
    if (isTurning(tool.type)) {
        throw new Error('Drilling needs a milling tool');
    }
    const k = unitScale(tool);
    const diameter = num(tool.body, 'diameter') * k;
    if (!(diameter > 0)) {
        throw new Error('The tool has no diameter');
    }
    const f = op.feeds;
    if (!(f.plunge > 0)) {
        throw new Error('The plunge feedrate must be more than 0');
    }
    const p = op.drill;
    const pecking = p.cycle === 'chip breaking' || p.cycle === 'deep drilling';
    if (pecking) {
        if (!(p.peckDepth > 0) || !(p.minPeck > 0)) {
            throw new Error('The peck depth and the minimum peck must be more than 0');
        }
        if (!(p.peckReduction >= 0) || !(p.accumulatedPeck >= 0)) {
            throw new Error('The peck reduction and the accumulated peck depth cannot be less than 0');
        }
        if (!(p.chipBreak > 0)) {
            throw new Error('The chip break distance must be more than 0');
        }
    }
    if (!(p.dwellSeconds >= 0)) {
        throw new Error('The dwell time cannot be less than 0');
    }
    if (p.tipThroughBottom && !(p.breakThrough >= 0)) {
        throw new Error('The break-through depth cannot be less than 0');
    }
    if (!picked.holes.length) {
        throw new Error('Pick the holes to drill');
    }
    const extra = p.tipThroughBottom ? tipLength(tool) + p.breakThrough : 0;
    let plan: Planned[] = picked.holes.map((hole) => {
        if (hole.diameter > 0 && diameter > hole.diameter + 1e-6) {
            throw new Error(`The tool is wider than the hole at ${where(hole.x, hole.y)}`);
        }
        const h = resolveHeights(op.heights, g, { top: hole.top, bottom: hole.bottom });
        if (!(h.bottom < h.top - 1e-9)) {
            throw new Error(`The hole at ${where(hole.x, hole.y)} has no depth: set the bottom height below its top`);
        }
        return { hole, h, depth: h.bottom - extra };
    });

    if (p.orderByDepth) {
        // Shallowest first; the sort is stable, so equal depths keep their order.
        plan = [...plan].sort((a, b) => b.depth - a.depth);
    }
    if (p.optimizeOrder) {
        if (p.orderByDepth) {
            const groups: Planned[][] = [];
            for (const item of plan) {
                const last = groups[groups.length - 1];
                if (last && Math.abs(last[0].depth - item.depth) < 1e-6) {
                    last.push(item);
                } else {
                    groups.push([item]);
                }
            }
            const out: Planned[] = [];
            for (const group of groups) {
                const at = out.length ? [out[out.length - 1].hole.x, out[out.length - 1].hole.y] as [number, number] : null;
                out.push(...nearestOrder(group, at));
            }
            plan = out;
        } else {
            plan = nearestOrder(plan, null);
        }
    }

    const w = pathWriter(op.linking);
    const dwellSeconds = p.cycle === 'counterboring' || p.dwell ? p.dwellSeconds : 0;
    let clearance = -Infinity;
    plan.forEach(({ hole, h, depth }, i) => {
        const { x, y } = hole;
        clearance = Math.max(clearance, h.clearance);
        const at = w.at();
        if (!at) {
            w.rapid([x, y, h.clearance]);
        } else {
            // Across at the higher retract height of the two holes.
            const travel = Math.max(at[2], h.retract);
            w.rapid([at[0], at[1], travel]);
            w.rapid([x, y, travel]);
        }
        w.rapid([x, y, h.feed]);
        const down = (z: number) => w.feed('plunge', [x, y, z], f.plunge);
        const up = (z: number) => w.rapid([x, y, z]);
        if (!pecking) {
            down(depth);
        } else {
            let peck = p.peckDepth;
            let z = Math.min(h.top, h.feed);
            let sinceRetract = z;
            for (let n = 0; ; n++) {
                if (n > 10000) {
                    throw new Error('The pecks give more than 10000 steps in one hole');
                }
                z = Math.max(depth, z - peck);
                down(z);
                if (z <= depth + 1e-9) {
                    break;
                }
                if (p.cycle === 'deep drilling') {
                    up(h.retract);
                    up(z + p.chipBreak);
                } else {
                    w.feed('plunge', [x, y, z + p.chipBreak], f.plunge);
                    if (p.accumulatedPeck > 0 && sinceRetract - z >= p.accumulatedPeck - 1e-9) {
                        up(h.retract);
                        up(z + p.chipBreak);
                        sinceRetract = z;
                    }
                }
                peck = Math.max(p.minPeck, peck - p.peckReduction);
            }
        }
        w.dwell(dwellSeconds);
        up(h.retract);
        if (i === plan.length - 1) {
            up(Math.max(clearance, h.retract));
        }
    });
    return w.done();
}
