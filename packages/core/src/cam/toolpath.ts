// Toolpaths: the tool tip's moves in machining coordinates (mm). Ours, not those of any other program.

import { resolveHeights, unitScale, type FaceOperation, type JobGeometry, type StepdownOptions, type Vec3 } from './job';
import { isTurning, num } from './tools';

export type MoveKind = 'rapid' | 'plunge' | 'lead' | 'cut' | 'dwell';

export interface Move {
    kind: MoveKind;
    to: Vec3;
    /** mm/min; absent on true rapids. */
    feed?: number;
    /** A 'dwell' move stays at `to` (where the tool already is) for this many seconds. */
    seconds?: number;
    /** On a 'dwell' move: the spindle is first set turning clockwise, counter-clockwise or stopped. */
    spindle?: 'cw' | 'ccw' | 'off';
    /** A lathe threading pass (G33), kept as 'cut'. */
    threading?: boolean;
}

export interface Toolpath {
    moves: Move[];
    /** Minutes at the programmed feeds; rapids are not counted (their speed belongs to the machine). */
    cuttingMinutes: number;
    lowestZ: number;
    /** What the strategy could not do as asked, in plain words. */
    warnings?: string[];
}

/** The Z levels from the top down to the bottom, the last one the bottom itself. */
export function depthLevels(top: number, bottom: number, multiple: boolean, maxStep: number, finishStep: number): number[] {
    if (!multiple || top - bottom <= 0) {
        return [bottom];
    }
    if (!(maxStep > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    const roughEnd = bottom + Math.max(0, Math.min(finishStep, top - bottom));
    const levels: number[] = [];
    const count = Math.ceil((top - roughEnd) / maxStep - 1e-9);
    if (count > 10000) {
        throw new Error('The stepdown gives more than 10000 levels');
    }
    for (let i = 1; i <= count; i++) {
        levels.push(Math.max(roughEnd, top - i * maxStep));
    }
    if (!levels.length || levels[levels.length - 1] > bottom + 1e-9) {
        levels.push(bottom);
    }
    return levels;
}

/**
 * depthLevels with the finishing stepdowns of 2D contour and pocket: the lowest `finishingStepdowns` levels are the
 * finishing stepdown apart, the roughing levels above them at most the maximum stepdown apart (all alike when even).
 */
export function stepLevels(top: number, bottom: number, multiple: boolean, maxStep: number, o: StepdownOptions): number[] {
    const count = Math.round(o.finishingStepdowns ?? 0);
    const fine = o.finishingStepdown ?? 0;
    if (!multiple || top - bottom <= 0 || (!(count > 0) && !o.evenStepdowns)) {
        return depthLevels(top, bottom, multiple, maxStep, 0);
    }
    if (!(maxStep > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    if (count > 0 && !(fine > 0)) {
        throw new Error('The finishing stepdown must be more than 0');
    }
    if (count > 1000) {
        throw new Error('There can be at most 1000 finishing stepdowns');
    }
    const finishing: number[] = [];
    for (let j = Math.max(0, count) - 1; j >= 0; j--) {
        if (bottom + j * fine < top - 1e-9) {
            finishing.push(bottom + j * fine);
        }
    }
    const roughEnd = Math.min(top, bottom + Math.max(0, count) * fine);
    const levels: number[] = [];
    if (top - roughEnd > 1e-9) {
        const n = Math.ceil((top - roughEnd) / maxStep - 1e-9);
        if (n > 10000) {
            throw new Error('The stepdown gives more than 10000 levels');
        }
        const step = o.evenStepdowns ? (top - roughEnd) / n : maxStep;
        for (let i = 1; i < n; i++) {
            levels.push(Math.max(roughEnd, top - i * step));
        }
        levels.push(roughEnd);
    }
    return [...levels, ...finishing].filter((z, i, all) => i === 0 || all[i - 1] - z > 1e-9);
}

type P = [number, number];

/** A convex polygon cut down to the side where side(p) <= 0. */
function clip(poly: P[], side: (p: P) => number): P[] {
    const out: P[] = [];
    poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length];
        const sa = side(a);
        const sb = side(b);
        if (sa <= 0) {
            out.push(a);
        }
        if (sa * sb < 0) {
            const t = sa / (sa - sb);
            out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
        }
    });
    return out;
}

export function faceToolpath(op: FaceOperation, g: JobGeometry): Toolpath {
    const tool = op.tool;
    if (isTurning(tool.type)) {
        throw new Error('Facing needs a milling tool');
    }
    const k = unitScale(tool);
    const radius = num(tool.body, 'diameter') * k / 2;
    // The flat part of the tool's end: what actually leaves a flat floor.
    const flat = radius - num(tool.body, 'corner-radius') * k;
    const p = op.face;
    if (!(radius > 0)) {
        throw new Error('The tool has no diameter');
    }
    if (!(flat > 0)) {
        throw new Error('Facing needs a tool with a flat end');
    }
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    if (p.stepover > 2 * flat + 1e-9) {
        throw new Error(`The stepover can be at most ${Number((2 * flat).toFixed(4))} mm with this tool, or ridges are left`);
    }
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0) || !(f.leadIn > 0) || !(f.leadOut > 0)) {
        throw new Error('The cutting, lead-in, lead-out and plunge feedrates must be more than 0');
    }
    const h = resolveHeights(op.heights, g);

    // u runs along the passes, v across them.
    const a = p.passAngle * Math.PI / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const o = p.stockOffset;
    const [x0, y0] = [g.stock.min[0] - o, g.stock.min[1] - o];
    const [x1, y1] = [g.stock.max[0] + o, g.stock.max[1] + o];
    const outline: P[] = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P[]).map(([x, y]) => [x * cos + y * sin, -x * sin + y * cos]);
    const vMin = Math.min(...outline.map((q) => q[1]));
    const vMax = Math.max(...outline.map((q) => q[1]));

    // Rows from one side: the first takes one stepover off the edge, the last reaches past the far edge.
    const rows: number[] = [];
    if (vMax - vMin <= 2 * flat) {
        rows.push((vMin + vMax) / 2);
    } else {
        let v = vMin - flat + p.stepover;
        for (;;) {
            rows.push(v);
            if (v + flat >= vMax - 1e-9) {
                break;
            }
            v += p.stepover;
            if (rows.length > 20000) {
                throw new Error('The stepover gives more than 20000 passes');
            }
        }
    }
    // From the other side: the same layout mirrored.
    const across = p.fromOtherSide ? rows.map((v) => vMin + vMax - v) : rows;

    // Climb milling keeps the uncut stock on the right of travel (clockwise spindle; reversed otherwise).
    let forward = p.fromOtherSide;
    if (p.direction === 'conventional') {
        forward = !forward;
    }
    if (!op.feeds.clockwise) {
        forward = !forward;
    }

    const passes = across.map((v) => {
        const strip = clip(clip(outline, (q) => q[1] - (v + radius)), (q) => (v - radius) - q[1]);
        const us = (strip.length ? strip : outline).map((q) => q[0]);
        const reach = radius + p.passExtension;
        return { v, from: Math.min(...us) - reach, to: Math.max(...us) + reach };
    });
    const point = (u: number, v: number, z: number): Vec3 => {
        const x = u * cos - v * sin;
        const y = u * sin + v * cos;
        return [Math.abs(x) < 1e-9 ? 0 : x, Math.abs(y) < 1e-9 ? 0 : y, z];
    };

    const levels = depthLevels(h.top, h.bottom + (p.stockToLeave ? p.axialStock : 0), p.multipleDepths, p.maxStepdown,
        p.finishingStep ? p.finishStepdown : 0);
    if (levels[levels.length - 1] > h.retract + 1e-9) {
        throw new Error('The stock to leave puts the cut above the retract height');
    }
    const link = op.linking;
    const tolerance = Math.max(p.tolerance, 0.000001);
    /** Straight pieces of a quarter or half circle that stay within the tolerance. */
    const pieces = (r: number, angle: number) => Math.min(720, Math.max(1, Math.ceil(angle / (2 * Math.acos(Math.max(0, 1 - tolerance / r))))));
    const leadIn = link.leadIn ? link.leadRadius : 0;
    const leadOut = link.leadOut ? (link.sameAsLeadIn ? link.leadRadius : link.leadOutRadius) : 0;

    const moves: Move[] = [];
    /** A rapid, or a move at the high feedrate where the rapid mode does not keep it. */
    const rapid = (to: Vec3) => {
        const from = moves.length ? moves[moves.length - 1].to : null;
        let keep = true;
        if (from && link.rapidMode !== 'preserve') {
            const changed = [0, 1, 2].map((i) => Math.abs(to[i] - from[i]) > 1e-9);
            const axial = changed[2] && !changed[0] && !changed[1];
            const radial = !changed[2];
            keep = link.rapidMode === 'axial' ? axial : link.rapidMode === 'radial' ? radial
                : link.rapidMode === 'axial-radial' ? axial || radial
                    : link.rapidMode === 'single' ? changed.filter(Boolean).length <= 1 : false;
        }
        moves.push(keep ? { kind: 'rapid', to } : { kind: 'rapid', to, feed: link.highFeed });
    };
    const retract = (to: Vec3) => link.rapidRetract ? rapid(to) : moves.push({ kind: 'lead', to, feed: f.leadOut });

    levels.forEach((z, level) => {
        const finishing = p.multipleDepths && p.finishingStep && level === levels.length - 1;
        const feed = finishing && p.finishFeed > 0 ? p.finishFeed : f.cutting;
        let down = false;
        passes.forEach((pass, i) => {
            const ahead = p.direction === 'both' ? (i % 2 === 0) === forward : forward;
            const sign = ahead ? 1 : -1;
            const [start, end] = ahead ? [pass.from, pass.to] : [pass.to, pass.from];
            if (!down) {
                const entry = point(start - sign * leadIn, pass.v, z + leadIn);
                if (!moves.length) {
                    rapid([entry[0], entry[1], h.clearance]);
                }
                rapid([entry[0], entry[1], h.retract]);
                rapid([entry[0], entry[1], Math.min(h.retract, Math.max(h.feed, entry[2]))]);
                moves.push({ kind: 'plunge', to: entry, feed: f.plunge });
                if (leadIn > 0) {
                    const n = pieces(leadIn, Math.PI / 2);
                    for (let k = 1; k <= n; k++) {
                        const a = k / n * Math.PI / 2;
                        moves.push({ kind: 'lead', to: point(start - sign * leadIn * Math.cos(a), pass.v, z + leadIn * (1 - Math.sin(a))), feed: f.leadIn });
                    }
                }
            }
            moves.push({ kind: 'cut', to: point(end, pass.v, z), feed });

            const next = passes[i + 1];
            down = !!next && p.direction === 'both' && link.keepDown && link.transition !== 'none';
            if (down) {
                const nextStart = ahead ? next.to : next.from;
                down = Math.hypot(nextStart - end, next.v - pass.v) <= link.stayDown + 1e-9;
                if (down) {
                    // Both ends move out to the farther one, so the way across stays clear of the stock.
                    const out = sign > 0 ? Math.max(end, nextStart) : Math.min(end, nextStart);
                    if (out !== end) {
                        moves.push({ kind: 'cut', to: point(out, pass.v, z), feed });
                    }
                    if (link.transition === 'smooth') {
                        const r = Math.abs(next.v - pass.v) / 2;
                        const middle = (pass.v + next.v) / 2;
                        const n = pieces(r, Math.PI);
                        for (let k = 1; k <= n; k++) {
                            const a = -Math.PI / 2 + k / n * Math.PI;
                            moves.push({ kind: 'cut', to: point(out + sign * r * Math.cos(a), middle + Math.sign(next.v - pass.v) * r * Math.sin(a), z), feed });
                        }
                    } else {
                        moves.push({ kind: 'cut', to: point(out, next.v, z), feed });
                    }
                    if (out !== nextStart) {
                        moves.push({ kind: 'cut', to: point(nextStart, next.v, z), feed });
                    }
                }
            }
            if (!down) {
                if (leadOut > 0) {
                    const n = pieces(leadOut, Math.PI / 2);
                    for (let k = 1; k <= n; k++) {
                        const a = k / n * Math.PI / 2;
                        moves.push({ kind: 'lead', to: point(end + sign * leadOut * Math.sin(a), pass.v, z + leadOut * (1 - Math.cos(a))), feed: f.leadOut });
                    }
                }
                const at = moves[moves.length - 1].to;
                retract([at[0], at[1], Math.max(h.retract, at[2])]);
            }
        });
    });
    const last = moves[moves.length - 1].to;
    rapid([last[0], last[1], h.clearance]);

    let cuttingMinutes = 0;
    moves.forEach((m, i) => {
        if (m.feed && i > 0) {
            const q = moves[i - 1].to;
            cuttingMinutes += Math.hypot(m.to[0] - q[0], m.to[1] - q[1], m.to[2] - q[2]) / m.feed;
        }
    });
    return { moves, cuttingMinutes, lowestZ: levels[levels.length - 1] };
}
