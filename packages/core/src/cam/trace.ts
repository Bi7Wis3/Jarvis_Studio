// Trace: the tool's centre follows picked edges at their own height plus an offset, level by level.

import { millRadius } from './bore';
import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, TRACE_SIDES, type JobGeometry, type TraceOperation, type Vec3 } from './job';
import { newFeedOptimization, pathWriter, reduceCornerFeeds, where } from './moves';
import { lineOffset, loopArea, oriented, safeOffset, startNearest } from './offset';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';

export function newTraceOperation(id: string, name: string, tool: CamTool): TraceOperation {
    const face = newFaceOperation(id, name, tool);
    return {
        id,
        name,
        type: 'trace',
        suppressed: false,
        tool,
        feeds: face.feeds,
        heights: {
            clearance: { mode: 'retract', offset: 10 },
            retract: { mode: 'stock top', offset: 5 },
            feed: { mode: 'top', offset: 5 },
            top: { mode: 'stock top', offset: 0 },
            bottom: { mode: 'contour', offset: 0 },
        },
        linking: face.linking,
        geometry: { faces: [] },
        trace: {
            tolerance: 0.01,
            axialOffset: 0,
            axialPasses: false,
            maxStepdown: 1,
            stepdowns: 1,
            passExtension: 0,
            bothWays: false,
            repeatFinishingPass: false,
            feedOptimization: newFeedOptimization(face.feeds.cutting),
            compensation: 'center',
        },
    };
}

const same = (a: Vec3, b: Vec3): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9;

/** The offsets added to the edges' height, top level first. */
export function traceOffsets(p: TraceOperation['trace']): number[] {
    const count = p.axialPasses ? p.stepdowns : 1;
    const out = Array.from({ length: count }, (_, i) => p.axialOffset + (count - 1 - i) * (p.axialPasses ? p.maxStepdown : 0));
    if (p.repeatFinishingPass) {
        out.push(p.axialOffset);
    }
    return out;
}

/** Height of the 3D polyline at the point of it nearest q in XY, interpolated along that piece. */
function heightNear(chain: Vec3[], q: P2): number {
    let best = Infinity;
    let z = chain[0][2];
    for (let i = 0; i + 1 < chain.length; i++) {
        const [a, b] = [chain[i], chain[i + 1]];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const l = dx * dx + dy * dy;
        const t = l > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l)) : 0;
        const d = Math.hypot(a[0] + t * dx - q[0], a[1] + t * dy - q[1]);
        if (d < best - 1e-12) {
            best = d;
            z = a[2] + t * (b[2] - a[2]);
        }
    }
    return z;
}

/**
 * The run beside the chain by `radius` seen along the tool, on the left or right of its direction of travel, each
 * point at the height of the chain's nearest point. `pts` of a closed chain end with their first point again.
 */
function besideChain(pts: Vec3[], closed: boolean, right: boolean, radius: number, tolerance: number): Vec3[] {
    const xy = pts.map((q): P2 => [q[0], q[1]]);
    const [x, y] = xy[0];
    let run: P2[];
    if (!closed) {
        const made = lineOffset(xy, radius, tolerance, right);
        if (!made || made.length < 2) {
            throw new Error(`The tool does not fit beside the line at ${where(x, y)}: it folds back too tightly`);
        }
        run = made;
    } else {
        const loop = xy.slice(0, -1);
        const ccw = loopArea(loop) > 0;
        // Left of travel is inside a counter-clockwise loop.
        const inside = right !== ccw;
        const made = safeOffset([{ outer: oriented(loop, true), holes: [] }], inside ? -radius : radius, tolerance).map((r) => r.outer).filter((l) => l.length >= 3);
        if (made.length !== 1) {
            throw new Error(`The tool does not fit ${inside ? 'inside' : 'beside'} the closed line at ${where(x, y)}`);
        }
        const along = startNearest(oriented(made[0], ccw), xy[0]);
        run = [...along, along[0]];
    }
    return run.map((q): Vec3 => [q[0], q[1], heightNear(pts, q)]);
}

export function traceToolpath(op: TraceOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const radius = millRadius(op.tool, 'Tracing');
    const p = op.trace;
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0)) {
        throw new Error('The cutting and plunge feedrates must be more than 0');
    }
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
    if (!(p.passExtension >= 0)) {
        throw new Error('The pass extension cannot be less than 0');
    }
    const side = p.compensation ?? 'center';
    if (!TRACE_SIDES.includes(side)) {
        throw new Error('The compensation direction must be centre, left or right');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    const chains = (picked.chains ?? []).filter((c) => c.points.length >= 2);
    if (!chains.length) {
        throw new Error('Pick the edges to trace');
    }
    const offsets = traceOffsets(p);

    const w = pathWriter(op.linking);
    let clearance = -Infinity;
    for (const chain of chains) {
        const zs = chain.points.map((q) => q[2]);
        const h = resolveHeights(op.heights, g, { top: Math.max(...zs), bottom: Math.min(...zs) });
        clearance = Math.max(clearance, h.clearance);
        let pts: Vec3[] = chain.points.map((q) => [q[0], q[1], q[2]]);
        const closed = chain.closed && pts.length >= 3;
        if (closed) {
            if (same(pts[0], pts[pts.length - 1])) {
                pts.pop();
            }
            pts.push(pts[0]);
        } else if (p.passExtension > 0) {
            // Each end carried on straight along its own direction.
            const grow = (end: Vec3, next: Vec3): Vec3 => {
                const d = [end[0] - next[0], end[1] - next[1], end[2] - next[2]];
                const l = Math.hypot(d[0], d[1], d[2]);
                return l > 1e-12 ? [end[0] + d[0] / l * p.passExtension, end[1] + d[1] / l * p.passExtension, end[2] + d[2] / l * p.passExtension] : end;
            };
            pts = [grow(pts[0], pts[1]), ...pts, grow(pts[pts.length - 1], pts[pts.length - 2])];
        }
        if (side !== 'center') {
            pts = besideChain(pts, closed, side === 'right', radius, tolerance);
        }
        const top = Math.max(...pts.map((q) => q[2])) + offsets[0];
        if (top > h.retract + 1e-9) {
            const [x, y] = pts.reduce((a, q) => q[2] > a[2] ? q : a, pts[0]);
            throw new Error(`The trace at ${where(x, y)} runs above the retract height`);
        }
        offsets.forEach((dz, i) => {
            const backwards = !closed && p.bothWays && i % 2 === 1;
            const run = (backwards ? [...pts].reverse() : pts).map((q): Vec3 => [q[0], q[1], q[2] + dz]);
            const start = run[0];
            const at = w.at();
            if (at && Math.abs(at[0] - start[0]) < 1e-9 && Math.abs(at[1] - start[1]) < 1e-9 && start[2] <= at[2] + 1e-9 && i > 0) {
                // Already over the start of the next level: straight down.
                w.feed('plunge', start, f.plunge);
            } else {
                if (!at) {
                    w.rapid([start[0], start[1], h.clearance]);
                } else {
                    const travel = Math.max(at[2], h.retract);
                    w.retract([at[0], at[1], travel], f.cutting);
                    w.rapid([start[0], start[1], travel]);
                }
                w.rapid([start[0], start[1], h.retract]);
                w.rapid([start[0], start[1], Math.min(h.retract, Math.max(h.feed, start[2]))]);
                w.feed('plunge', start, f.plunge);
            }
            run.slice(1).forEach((q) => w.feed('cut', q, f.cutting));
        });
        const end = w.at()!;
        w.retract([end[0], end[1], Math.max(h.retract, end[2])], f.cutting);
    }
    const last = w.at()!;
    w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    // The tool's centre is on the line: which side the material is on is not known, so every corner counts.
    return reduceCornerFeeds(w.done(), p.feedOptimization, null);
}
