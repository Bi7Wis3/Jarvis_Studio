// Slot: a slot as wide as the tool cut along its centre line, ramping down back and forth to each level.

import { millRadius } from './bore';
import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type JobGeometry, type SlotOperation } from './job';
import { newFeedOptimization, pathWriter, reduceCornerFeeds, where } from './moves';
import { loopArea, loopLength, loopMiddle, offsetRegions, oriented, type Region2 } from './offset';
import { depthLevels, type Toolpath } from './toolpath';
import { num, type CamTool } from './tools';

const round = (v: number) => Number(v.toFixed(4));

export function newSlotOperation(id: string, name: string, tool: CamTool): SlotOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    return {
        id,
        name,
        type: 'slot',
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
        slot: {
            tolerance: 0.01,
            // On from the start: a full-width slot loads the tool all round.
            multipleDepths: true,
            maxStepdown: round(Math.max(0.1, diameter / 4)),
            rampAngle: 2,
            repeatFinishingPass: false,
            stockToLeave: false,
            axialStock: 0,
            feedOptimization: newFeedOptimization(face.feeds.cutting),
            backoffDistance: 0,
        },
    };
}

const dist = (a: P2, b: P2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The open polyline thinned so no dropped point lies further than `tol` from what is kept. */
function thin(pts: P2[], tol: number): P2[] {
    if (pts.length <= 2) {
        return pts;
    }
    const keep = new Array<boolean>(pts.length).fill(false);
    keep[0] = keep[pts.length - 1] = true;
    const stack: [number, number][] = [[0, pts.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop()!;
        const [a, b] = [pts[i], pts[j]];
        const l = dist(a, b);
        let worst = -1;
        let at = -1;
        for (let k = i + 1; k < j; k++) {
            const p = pts[k];
            const d = l > 1e-12 ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l : dist(a, p);
            if (d > worst) {
                worst = d;
                at = k;
            }
        }
        if (at > 0 && worst > tol) {
            keep[at] = true;
            stack.push([i, at], [at, j]);
        }
    }
    return pts.filter((_, k) => keep[k]);
}

/** Cumulative lengths along an open polyline. */
function lengths(pts: P2[]): number[] {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
        cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
    }
    return cum;
}

/** The point at length s along an open polyline. */
function pointOn(pts: P2[], cum: number[], s: number): P2 {
    for (let i = 1; i < pts.length; i++) {
        if (s <= cum[i] + 1e-12 || i === pts.length - 1) {
            const l = cum[i] - cum[i - 1];
            const t = l > 0 ? Math.min(1, Math.max(0, (s - cum[i - 1]) / l)) : 0;
            return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])];
        }
    }
    return pts[0];
}

/** The polyline from length a to length b (a < b), its corners in between kept. */
function cut(pts: P2[], cum: number[], a: number, b: number): P2[] {
    const out: P2[] = [pointOn(pts, cum, a)];
    cum.forEach((s, i) => {
        if (s > a + 1e-12 && s < b - 1e-12) {
            out.push(pts[i]);
        }
    });
    out.push(pointOn(pts, cum, b));
    return out;
}

/**
 * The width of a slot's outline (twice the largest circle that fits in it) and its centre line, from one end to the
 * other. The outline shrunk by a little under half the width leaves a thin sliver along the centre line: its two
 * ends are where it turns back on itself, and the middles between its two sides make the line. The sliver reaches
 * `eps` past the ends of the centre line (round ends and square ones alike), which is cut off again.
 */
export function slotCentreLine(outer: P2[], tolerance: number): { width: number; line: P2[] } {
    const region: Region2[] = [{ outer: oriented(outer, true), holes: [] }];
    const arcTol = Math.max(tolerance / 4, 1e-5);
    const shrunk = (d: number) => offsetRegions(region, -d, arcTol).filter((r) => r.outer.length >= 3 && Math.abs(loopArea(r.outer)) > 0);
    const xs = outer.map((p) => p[0]);
    const ys = outer.map((p) => p[1]);
    let lo = 0;
    let hi = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + 1e-5;
    if (!(hi > 1e-5) || !shrunk(0).length) {
        return { width: 0, line: [] };
    }
    while (hi - lo > 1e-6) {
        const mid = (lo + hi) / 2;
        if (shrunk(mid).length) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    const half = lo;
    const eps = Math.min(Math.max(tolerance / 4, 1e-4), half / 4);
    const pieces = shrunk(half - eps);
    if (!pieces.length) {
        return { width: 2 * half, line: [] };
    }
    // Where the slot is widest in several places, the longest stretch is taken.
    const loop = pieces.map((r) => r.outer).sort((a, b) => loopLength(b) - loopLength(a))[0];
    const n = loop.length;
    const perimeter = loopLength(loop);
    if (perimeter < 8 * eps || n < 3) {
        return { width: 2 * half, line: [loopMiddle(loop)] };
    }
    const at = [0];
    for (let i = 1; i < n; i++) {
        at.push(at[i - 1] + dist(loop[i - 1], loop[i]));
    }
    const turn = loop.map((p, i) => {
        const a = loop[(i + n - 1) % n];
        const b = loop[(i + 1) % n];
        const [ux, uy] = [p[0] - a[0], p[1] - a[1]];
        const [vx, vy] = [b[0] - p[0], b[1] - p[1]];
        return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    });
    const apart = (i: number, j: number) => {
        const d = Math.abs(at[i] - at[j]);
        return Math.min(d, perimeter - d);
    };
    // The turning within a few sliver widths of each corner: about half a turn at the two ends, little elsewhere.
    const win = 4 * eps;
    const bend = loop.map((_, i) => turn.reduce((s, t, j) => apart(i, j) <= win ? s + t : s, 0));
    let i1 = 0;
    bend.forEach((b, i) => {
        if (b > bend[i1]) {
            i1 = i;
        }
    });
    let i2 = -1;
    bend.forEach((b, i) => {
        if (apart(i, i1) > perimeter / 4 && (i2 < 0 || b > bend[i2])) {
            i2 = i;
        }
    });
    if (i2 < 0) {
        return { width: 2 * half, line: [loopMiddle(loop)] };
    }
    const walk = (from: number, to: number): P2[] => {
        const out: P2[] = [];
        for (let i = from; ; i = (i + 1) % n) {
            out.push(loop[i]);
            if (i === to) {
                return out;
            }
        }
    };
    const one = walk(i1, i2);
    const two = walk(i2, i1).reverse();
    const c1 = lengths(one);
    const c2 = lengths(two);
    const [l1, l2] = [c1[c1.length - 1], c2[c2.length - 1]];
    const ts = [...new Set([...c1.map((s) => s / l1), ...c2.map((s) => s / l2)].map((t) => Math.round(t * 1e9) / 1e9))].sort((a, b) => a - b);
    const middle = ts.map((t): P2 => {
        const p = pointOn(one, c1, t * l1);
        const q = pointOn(two, c2, t * l2);
        return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    });
    const cum = lengths(middle);
    const total = cum[cum.length - 1];
    if (total <= 2 * eps + 1e-9) {
        return { width: 2 * half, line: [pointOn(middle, cum, total / 2)] };
    }
    return { width: 2 * half, line: thin(cut(middle, cum, eps, total - eps), tolerance / 2) };
}

export function slotToolpath(op: SlotOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const toolRadius = millRadius(op.tool, 'Slot milling');
    const p = op.slot;
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0)) {
        throw new Error('The cutting and plunge feedrates must be more than 0');
    }
    if (p.multipleDepths && !(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    if (!(p.rampAngle > 0) || p.rampAngle > 90) {
        throw new Error('The ramp angle must be more than 0 and at most 90 degrees');
    }
    const axialStock = p.stockToLeave ? p.axialStock : 0;
    if (!(axialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    const backoff = p.backoffDistance ?? 0;
    if (!(backoff >= 0)) {
        throw new Error('The backoff distance cannot be less than 0');
    }
    const slots = picked.regions.filter((r) => r.outer.length >= 3);
    if (!slots.length) {
        throw new Error('Pick the floors of the slots');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    const slope = p.rampAngle >= 90 ? Infinity : Math.tan(p.rampAngle * Math.PI / 180);

    const plan = slots.map((region) => {
        const [mx, my] = loopMiddle(region.outer);
        const { width, line } = slotCentreLine(region.outer, tolerance);
        if (!line.length) {
            throw new Error(`The outline at ${where(mx, my)} is not a slot`);
        }
        // A tool narrower than the slot still runs only along the centre line, leaving the walls to another pass.
        if (toolRadius > width / 2 + 2e-5) {
            throw new Error(`The tool is wider than the slot at ${where(mx, my)}`);
        }
        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        const levels = depthLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, 0);
        const bottom = levels[levels.length - 1];
        if (!(bottom < h.top - 1e-9)) {
            throw new Error(`The slot at ${where(mx, my)} has no depth: set the bottom height below its top`);
        }
        if (bottom > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        const cum = lengths(line);
        const total = cum[cum.length - 1];
        if (Number.isFinite(slope) && total > 1e-9 && (h.top - bottom) / slope / total > 10000) {
            throw new Error(`The ramp angle gives more than 10000 runs along the slot at ${where(mx, my)}`);
        }
        return { line, cum, total, h, levels };
    });

    const w = pathWriter(op.linking);
    let clearance = -Infinity;
    for (const { line, cum, total, h, levels } of plan) {
        clearance = Math.max(clearance, h.clearance);
        const at = w.at();
        // Start from the end nearer the tool.
        let s = at && dist([at[0], at[1]], line[line.length - 1]) < dist([at[0], at[1]], line[0]) ? total : 0;
        const start = pointOn(line, cum, s);
        if (!at) {
            w.rapid([start[0], start[1], h.clearance]);
        } else {
            const travel = Math.max(at[2], h.retract);
            w.rapid([at[0], at[1], travel]);
            w.rapid([start[0], start[1], travel]);
        }
        w.rapid([start[0], start[1], h.retract]);
        w.rapid([start[0], start[1], Math.min(h.retract, Math.max(h.feed, h.top))]);
        w.feed('plunge', [start[0], start[1], h.top], f.plunge);

        /** Along the line from length a to b, the height at each point from the distance run. */
        const run = (a: number, b: number, z: (d: number) => number, kind: 'plunge' | 'cut', feed: number) => {
            const stops = cum.filter((c) => (b > a ? c > a + 1e-12 && c < b - 1e-12 : c < a - 1e-12 && c > b + 1e-12));
            if (b < a) {
                stops.reverse();
            }
            for (const c of [...stops, b]) {
                const q = pointOn(line, cum, c);
                w.feed(kind, [q[0], q[1], z(Math.abs(c - a))], feed);
            }
        };

        let z = h.top;
        for (const level of levels) {
            let dir = s < total / 2 ? 1 : -1;
            if (!Number.isFinite(slope) || total <= 1e-9) {
                const q = pointOn(line, cum, s);
                w.feed('plunge', [q[0], q[1], level], f.plunge);
            } else {
                let left = (z - level) / slope;
                while (left > 1e-12) {
                    const target = dir > 0 ? total : 0;
                    const span = Math.abs(target - s);
                    const from = z;
                    if (span >= left - 1e-12) {
                        const end = s + dir * left;
                        run(s, end, (d) => Math.max(level, from - d * slope), 'plunge', f.plunge);
                        s = end;
                        left = 0;
                    } else {
                        run(s, target, (d) => from - d * slope, 'plunge', f.plunge);
                        z -= span * slope;
                        left -= span;
                        s = target;
                        dir = -dir;
                    }
                }
                // On at the level to the end it was heading for, then the whole length back.
                const target = dir > 0 ? total : 0;
                run(s, target, () => level, 'cut', f.cutting);
                s = target;
            }
            z = level;
            if (total > 1e-9) {
                const other = s > total / 2 ? 0 : total;
                run(s, other, () => level, 'cut', f.cutting);
                s = other;
            }
        }
        if (p.repeatFinishingPass && total > 1e-9) {
            const other = s > total / 2 ? 0 : total;
            run(s, other, () => z, 'cut', f.cutting);
            s = other;
        }
        if (backoff > 0 && total > 1e-9) {
            // Back along the slot, off the end wall, before going up.
            const back = Math.min(backoff, total);
            const to = s > total / 2 ? s - back : s + back;
            run(s, to, () => z, 'cut', f.cutting);
            s = to;
        }
        const end = w.at()!;
        w.retract([end[0], end[1], h.retract], f.cutting);
    }
    const last = w.at()!;
    w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    // Material on both sides of a slot: every corner counts.
    return reduceCornerFeeds(w.done(), p.feedOptimization, null);
}
