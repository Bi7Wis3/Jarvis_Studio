// Drilling cycles written out as single moves: drilling, counterboring, chip breaking, deep drilling, break through,
// tapping (with chip breaking), reaming, boring and stop boring.

import type { HoleGeometry, OperationGeometry } from './geometry';
import { MODEST_PLUNGE, newFaceOperation, resolveHeights, unitScale, type DrillOperation, type JobGeometry } from './job';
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

/** Values of the drilling settings added later, for operations saved before them. */
export const DRILL_LATER = { mergeSegments: false, insideOut: false, pitch: 1, breakThroughLength: 1, breakThroughFeed: MODEST_PLUNGE / 2 };

/** A tap starts no faster than this (rpm): it feeds a pitch per turn, and a light machine wants that slow. */
export const MODEST_TAP_RPM = 300;

export const isTapping = (cycle: string): boolean => cycle === 'tapping' || cycle === 'left tapping' || cycle === 'right tapping'
    || cycle === 'tapping chip breaking';

/** The pitch a tapping cycle feeds by: the tool's own when it has one, otherwise the operation's (mm). */
export function tapPitch(op: DrillOperation): number {
    const own = num(op.tool.body, 'thread-pitch') * unitScale(op.tool);
    return own > 0 ? own : op.drill.pitch ?? DRILL_LATER.pitch;
}

/** Whether a tapping cycle cuts a right-hand thread (clockwise going in): set by the cycle, or for plain tapping by the tap. */
export function tapsRightHand(op: DrillOperation): boolean {
    switch (op.drill.cycle) {
        case 'left tapping':
            return false;
        case 'right tapping':
            return true;
        default:
            return op.tool.type === 'tap left hand' ? false : op.tool.type === 'tap right hand' ? true : op.feeds.clockwise;
    }
}

/** Cutters made to cut sideways, not to drill. */
const SIDE_CUTTERS = ['flat end mill', 'ball end mill', 'bull nose end mill', 'face mill', 'radius mill', 'thread mill'];

/** What is wrong with the kind of tool for the cycle, in plain words (the tap checks of tapping are in the toolpath). */
export function drillToolWarnings(op: DrillOperation): string[] {
    const type = op.tool.type;
    const cycle = op.drill.cycle;
    if (type === 'probe') {
        return ['The tool is a probe: it does not cut'];
    }
    if (!isTapping(cycle) && type.startsWith('tap')) {
        return [`The tool is a tap, but ${cycle} is not a tapping cycle: a tap must feed one pitch a turn and come out with the spindle reversed`];
    }
    if ((cycle === 'drilling' || cycle === 'chip breaking' || cycle === 'deep drilling' || cycle === 'break through') && SIDE_CUTTERS.includes(type)) {
        return [`The tool is a ${type}, not a drill: plunged straight down it cuts poorly at its middle, and one that does not cut at the middle cannot drill at all`];
    }
    return [];
}

/** The fastest the cycle feeds (mm/min), to check against a machine. */
export function drillFeed(op: DrillOperation): number {
    const f = op.feeds;
    const p = op.drill;
    if (isTapping(p.cycle)) {
        return tapPitch(op) * f.rpm;
    }
    if (p.cycle === 'reaming' || p.cycle === 'boring') {
        return Math.max(f.plunge, f.retract ?? f.plunge);
    }
    return p.cycle === 'break through' ? Math.max(f.plunge, p.breakThroughFeed ?? DRILL_LATER.breakThroughFeed) : f.plunge;
}

export function newDrillOperation(id: string, name: string, tool: CamTool): DrillOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    const peck = diameter > 0 ? Number(diameter.toFixed(4)) : 1;
    const tap = tool.type.startsWith('tap');
    const pitch = num(tool.body, 'thread-pitch') * unitScale(tool);
    const feeds = { ...face.feeds, rpm: tap ? Math.min(face.feeds.rpm, MODEST_TAP_RPM) : face.feeds.rpm, retract: face.feeds.plunge };
    return {
        id,
        name,
        type: 'drill',
        suppressed: false,
        tool,
        feeds,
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
            cycle: tap ? 'tapping' : 'drilling',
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
            mergeSegments: false,
            insideOut: false,
            pitch: pitch > 0 ? Number(pitch.toFixed(6)) : 1,
            breakThroughLength: 1,
            breakThroughFeed: Number((face.feeds.plunge / 2).toFixed(4)),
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
    const tapping = isTapping(p.cycle);
    const pecking = p.cycle === 'chip breaking' || p.cycle === 'deep drilling' || p.cycle === 'tapping chip breaking';
    const pitch = tapPitch(op);
    const retractFeed = f.retract ?? f.plunge;
    const slowFeed = p.breakThroughFeed ?? DRILL_LATER.breakThroughFeed;
    const slowLength = p.breakThroughLength ?? DRILL_LATER.breakThroughLength;
    if (tapping && !(pitch > 0)) {
        throw new Error('The pitch must be more than 0');
    }
    if (tapping && !(f.rpm > 0)) {
        throw new Error('Tapping needs a spindle speed more than 0');
    }
    if ((p.cycle === 'reaming' || p.cycle === 'boring') && !(retractFeed > 0)) {
        throw new Error('The retract feedrate must be more than 0');
    }
    if (p.cycle === 'break through' && (!(slowFeed > 0) || !(slowLength >= 0))) {
        throw new Error('The break-through feedrate must be more than 0 and the break-through distance at least 0');
    }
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
        // A tap is meant to be wider than the hole drilled for it.
        if (!tapping && hole.diameter > 0 && diameter > hole.diameter + 1e-6) {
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
    // Holes of one depth together when ordered by depth; otherwise all as one.
    const groups: Planned[][] = p.orderByDepth ? [] : [plan];
    for (const item of p.orderByDepth ? plan : []) {
        const last = groups[groups.length - 1];
        if (last && Math.abs(last[0].depth - item.depth) < 1e-6) {
            last.push(item);
        } else {
            groups.push([item]);
        }
    }
    // Inside-out: from the middle of all the holes' box outwards, ring by ring (holes the same distance out).
    const xs = plan.map((q) => q.hole.x);
    const ys = plan.map((q) => q.hole.y);
    const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const out: Planned[] = [];
    for (const group of groups) {
        const at = () => out.length ? [out[out.length - 1].hole.x, out[out.length - 1].hole.y] as [number, number] : null;
        if (p.insideOut) {
            const away = (q: Planned) => Math.hypot(q.hole.x - mid[0], q.hole.y - mid[1]);
            const sorted = [...group].sort((a, b) => away(a) - away(b));
            const rings: Planned[][] = [];
            for (const item of sorted) {
                const last = rings[rings.length - 1];
                if (last && away(item) - away(last[0]) < 1e-4) {
                    last.push(item);
                } else {
                    rings.push([item]);
                }
            }
            for (const ring of rings) {
                out.push(...(p.optimizeOrder ? nearestOrder(ring, at()) : ring));
            }
        } else {
            out.push(...(p.optimizeOrder ? nearestOrder(group, at()) : group));
        }
    }
    plan = out;

    const w = pathWriter(op.linking);
    const dwellSeconds = p.cycle === 'counterboring' || p.cycle === 'boring' || p.dwell ? p.dwellSeconds : 0;
    // The spindle as the operation starts it, and as tapping needs it going in and coming out.
    const start = f.clockwise ? 'cw' : 'ccw';
    const right = tapsRightHand(op);
    const goIn = right ? 'cw' : 'ccw';
    const comeOut = right ? 'ccw' : 'cw';
    const tapFeed = pitch * f.rpm;
    let turning: 'cw' | 'ccw' = start;
    const turn = (state: 'cw' | 'ccw') => {
        if (state !== turning) {
            w.spindle(state);
            turning = state;
        }
    };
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
        const feedTo = (z: number, feed: number) => w.feed('plunge', [x, y, z], feed);
        const down = (z: number) => feedTo(z, f.plunge);
        const up = (z: number) => w.rapid([x, y, z]);
        if (tapping) {
            // The tap feeds a pitch per turn both ways, and never leaves the thread at more than that.
            turn(goIn);
            let peck = p.peckDepth;
            let z = Math.min(h.top, h.feed);
            let sinceRetract = z;
            for (let n = 0; ; n++) {
                if (n > 10000) {
                    throw new Error('The pecks give more than 10000 steps in one hole');
                }
                z = p.cycle === 'tapping chip breaking' ? Math.max(depth, z - peck) : depth;
                feedTo(z, tapFeed);
                if (z <= depth + 1e-9) {
                    break;
                }
                turn(comeOut);
                if (p.accumulatedPeck > 0 && sinceRetract - z >= p.accumulatedPeck - 1e-9) {
                    feedTo(h.feed, tapFeed);
                    sinceRetract = z;
                } else {
                    feedTo(z + p.chipBreak, tapFeed);
                }
                turn(goIn);
                peck = Math.max(p.minPeck, peck - p.peckReduction);
            }
            w.dwell(dwellSeconds);
            turn(comeOut);
            feedTo(h.feed, tapFeed);
            turn(goIn);
        } else if (p.cycle === 'break through') {
            // Slower from a little above the hole's bottom, where the drill comes out.
            const slow = h.bottom + slowLength;
            if (slow > depth + 1e-9 && slow < h.feed - 1e-9) {
                down(slow);
            }
            feedTo(depth, slowFeed);
        } else if (!pecking) {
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
        if (!tapping) {
            w.dwell(dwellSeconds);
        }
        if (p.cycle === 'reaming' || p.cycle === 'boring') {
            feedTo(h.feed, retractFeed);
        } else if (p.cycle === 'stop boring') {
            // Out with the spindle stopped, started again above the hole.
            w.spindle('off');
            up(h.retract);
            w.spindle(turning);
        }
        up(h.retract);
        if (i === plan.length - 1) {
            up(Math.max(clearance, h.retract));
        }
    });
    turn(start);
    const path = w.done();
    const warnings: string[] = [];
    if (tapping) {
        warnings.push(`Tapping is written as plain moves at ${Number(tapFeed.toFixed(4))} mm/min (pitch times spindle speed): GRBL does not tie the feed to the spindle, `
            + 'so the tap needs a tension-compression (floating) holder, a spindle that reverses on M4, and no feed or speed override while it runs');
        if (!op.tool.type.startsWith('tap')) {
            warnings.push('The tool is not a tap');
        } else if ((op.tool.type === 'tap left hand') === right) {
            warnings.push(`The tool is a ${op.tool.type.slice(4)} tap, but the cycle taps a ${right ? 'right' : 'left'} hand thread`);
        }
    }
    warnings.push(...drillToolWarnings(op));
    if (p.cycle === 'stop boring') {
        warnings.push('Stop boring stops the spindle at the bottom of each hole and starts it again above it: GRBL goes on without waiting for it to come up to speed');
    }
    return warnings.length ? { ...path, warnings } : path;
}
