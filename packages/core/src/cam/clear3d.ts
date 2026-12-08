// Clearing a flat area at one height with concentric passes: shared by the 3D pocket and the horizontal strategy.

import type { P2 } from './geometry';
import type { Feeds, HeightName, Vec3 } from './job';
import { enterAt, reentry } from './link3d';
import type { PathWriter } from './moves';
import { loopArea, minusNearLoops, offsetRegions, regionLoops, segmentInside, startNearest, toLoops, type Region2 } from './offset';
import { combineRegions, thinPoints } from './surface3d';

export interface AreaLoop {
    pts: P2[];
    /** Loops are cut group by group, the nearest next within a group. */
    group: number;
}

/**
 * The passes that clear an area of tool centre positions: its outline, then offsets a stepover further in each, then
 * passes of their own for what the tool's `reach` around them misses. Inside out (each pass with the uncut stock
 * outside it), or for an area open to the outside: the outer loops from the outside in, then the loops round islands
 * from the far side towards them. Loops run as climb milling with a clockwise spindle.
 */
export function areaLoops(area: Region2, stepover: number, reach: number, tolerance: number, outsideIn: boolean,
    cache?: RingCache): AreaLoop[] {
    const rings = areaRings(area, stepover, tolerance, cache);
    const K = rings.length - 1;
    const loops: AreaLoop[] = [];
    rings.forEach((ring, k) => {
        for (const r of ring) {
            if (outsideIn) {
                loops.push({ pts: thinLoop([...r.outer].reverse(), tolerance / 2), group: k });
                r.holes.forEach((hole) => loops.push({ pts: thinLoop(hole, tolerance / 2), group: 2 * K + 1 - k }));
            } else {
                regionLoops(r).forEach((l) => loops.push({ pts: thinLoop(l, tolerance / 2), group: K - k }));
            }
        }
    });
    // Every point of the area lies within a stepover of some ring (each ring is the last one's offset by a stepover),
    // so passes of their own are only needed when the stepover is more than the reach.
    let group = 2 * K + 2;
    let rest = [area];
    let fresh = loops.map((l) => l.pts);
    for (let round = 0; round < 4 && reach > 0 && stepover + tolerance > reach; round++) {
        rest = minusNearLoops(rest, fresh, reach, tolerance);
        const left = rest.filter((r) => offsetRegions([r], -tolerance, tolerance).length > 0);
        if (!left.length) {
            break;
        }
        fresh = left.flatMap(regionLoops);
        fresh.forEach((l) => loops.push({ pts: l, group: group++ }));
    }
    return loops.sort((a, b) => a.group - b.group);
}

/** Areas already cleared at other heights with their rings, so an area found again at the next level is not offset again. */
export type RingCache = { area: Region2; stepover: number; rings: Region2[][] }[];

/**
 * The area and its offsets a stepover further in each, until nothing is left. Each ring is the last one moved in by a
 * stepover (taking in by a disc twice is taking in by the sum), which keeps every offset small and quick; each step
 * may stray by its share of half the tolerance, so the error stays within it.
 */
function areaRings(area: Region2, stepover: number, tolerance: number, cache?: RingCache): Region2[][] {
    const same = cache?.find((c) => c.stepover === stepover && sameArea(c.area, area, tolerance / 4));
    if (same) {
        // The inner rings of an area within a quarter tolerance of this one lie inside this one by nearly a stepover.
        return [[area], ...same.rings.slice(1)];
    }
    const across = Math.min(...[0, 1].map((i) => {
        const v = area.outer.map((q) => q[i]);
        return Math.max(...v) - Math.min(...v);
    }));
    const stepTol = Math.max(tolerance / 2 / (across / (2 * stepover) + 2), 1e-4);
    const rings: Region2[][] = [];
    let last = [area];
    for (let k = 0; ; k++) {
        const made = k === 0 ? [area] : thinRegions(offsetRegions(last, -stepover, stepTol / 2), stepTol / 2);
        if (!made.length) {
            break;
        }
        last = made;
        rings.push(made);
        if (rings.length > 5000) {
            throw new Error('The stepover gives more than 5000 passes');
        }
    }
    cache?.push({ area, stepover, rings });
    return rings;
}

/** Whether each area lies within `within` of the other. */
function sameArea(a: Region2, b: Region2, within: number): boolean {
    const box = (r: Region2) => {
        const xs = r.outer.map((q) => q[0]);
        const ys = r.outer.map((q) => q[1]);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    };
    const ba = box(a);
    const bb = box(b);
    if (ba.some((v, i) => Math.abs(v - bb[i]) > within) || a.holes.length !== b.holes.length) {
        return false;
    }
    const left = (p: Region2, q: Region2) => combineRegions([p], offsetRegions([q], within, within / 4), 'difference')
        .reduce((sum, r) => sum + Math.abs(loopArea(r.outer)) - r.holes.reduce((t, h) => t + Math.abs(loopArea(h)), 0), 0);
    return left(a, b) < within * within && left(b, a) < within * within;
}

/**
 * Cuts the loops at height z, linking straight inside the area where it can, otherwise down again where the tool has
 * already cut (or at the loop's start). `first` brings the tool down into the area for the first loop and says where
 * it is; null plunges at the first loop's start. With `ramp`, a loop that can only be reached from above is entered by
 * running down along the loop itself from the height `from` at `angle` degrees, never by a straight plunge; a loop
 * too short for that (less than `least` across, or more than 500 laps) is left out. With `air` (rest roughing), such a
 * loop is first entered straight down at a point of it where `air` says nothing stands. Returns how many were left out.
 */
export function cutAreaLoops(w: PathWriter, h: Record<HeightName, number>, f: Feeds, area: Region2, loops: AreaLoop[], z: number,
    first: () => P2 | null, ramp?: { from: number; angle: number; least: number }, air?: (q: P2) => boolean): number {
    let skipped = 0;
    const left = [...loops];
    const cut: P2[][] = [];
    let down: P2 | null = first();
    while (left.length) {
        const group = left[0].group;
        let pick = 0;
        if (down) {
            let best = Infinity;
            left.forEach((l, i) => {
                if (l.group === group) {
                    const d = toLoops(down!, [l.pts]).d;
                    if (d < best) {
                        best = d;
                        pick = i;
                    }
                }
            });
        }
        const loop = left.splice(pick, 1)[0];
        let pts = down ? startNearest(loop.pts, down) : loop.pts;
        const start: Vec3 = [pts[0][0], pts[0][1], z];
        if (down && segmentInside(down, pts[0], [area])) {
            w.feed('cut', start, f.cutting);
        } else {
            const from = cut.length ? reentry(pts[0], [area], cut) : null;
            if (from) {
                enterAt(w, h, f, [from[0], from[1], z]);
            }
            const open = !from && air ? pts.findIndex(air) : -1;
            if (open >= 0) {
                pts = [...pts.slice(open), ...pts.slice(0, open)];
                enterAt(w, h, f, [pts[0][0], pts[0][1], z]);
            } else if (!from && ramp && ramp.from > z + 1e-9) {
                if (!rampAlong(w, h, f, pts, ramp.from, z, ramp.angle, ramp.least)) {
                    skipped++;
                    continue;
                }
            } else {
                enterOrLink(w, h, f, start, !!from);
            }
        }
        for (const q of [...pts.slice(1), pts[0]]) {
            w.feed('cut', [q[0], q[1], z], f.cutting);
        }
        cut.push(pts);
        down = pts[0];
    }
    return skipped;
}

/** Down along the closed loop from `from` to z, ending at its first point; false when the loop is too short for it. */
function rampAlong(w: PathWriter, h: Record<HeightName, number>, f: Feeds, pts: P2[], from: number, z: number, angle: number,
    least: number): boolean {
    const lengths = pts.map((q, i) => {
        const n = pts[(i + 1) % pts.length];
        return Math.hypot(n[0] - q[0], n[1] - q[1]);
    });
    const around = lengths.reduce((a, b) => a + b, 0);
    const need = (from - z) / Math.tan(angle * Math.PI / 180);
    const laps = Math.ceil(need / around - 1e-9);
    const across = Math.max(...[0, 1].map((i) => Math.max(...pts.map((q) => q[i])) - Math.min(...pts.map((q) => q[i]))));
    if (!(around > 0) || !(laps <= 500) || across < least) {
        return false;
    }
    const total = laps * around;
    enterAt(w, h, f, [pts[0][0], pts[0][1], from]);
    let gone = 0;
    for (let lap = 0; lap < laps; lap++) {
        for (let i = 0; i < pts.length; i++) {
            if (!(lengths[i] > 0)) {
                continue;
            }
            gone += lengths[i];
            const q = pts[(i + 1) % pts.length];
            w.feed('plunge', [q[0], q[1], lap === laps - 1 && i === pts.length - 1 ? z : from - (from - z) * gone / total], f.plunge);
        }
    }
    w.feed('plunge', [pts[0][0], pts[0][1], z], f.plunge);
    return true;
}

function enterOrLink(w: PathWriter, h: Record<HeightName, number>, f: Feeds, p: Vec3, isDown: boolean): void {
    if (isDown) {
        w.feed('cut', p, f.cutting);
    } else {
        enterAt(w, h, f, p);
    }
}

function thinRegions(regions: Region2[], tolerance: number): Region2[] {
    return regions.map((r) => ({ outer: thinLoop(r.outer, tolerance), holes: r.holes.map((h) => thinLoop(h, tolerance)) }));
}

/** The closed loop with the points left out that lie within the tolerance of the line between their neighbours kept. */
function thinLoop(loop: P2[], tolerance: number): P2[] {
    if (loop.length <= 8) {
        return loop;
    }
    let far = 0;
    let farD = -1;
    loop.forEach((p, i) => {
        const d = Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]);
        if (d > farD) {
            farD = d;
            far = i;
        }
    });
    const as3 = (pts: P2[]) => pts.map((p) => [p[0], p[1], 0] as Vec3);
    const a = thinPoints(as3(loop.slice(0, far + 1)), tolerance);
    const b = thinPoints(as3([...loop.slice(far), loop[0]]), tolerance);
    return [...a, ...b.slice(1, -1)].map((p) => [p[0], p[1]] as P2);
}
