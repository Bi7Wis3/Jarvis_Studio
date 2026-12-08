// 2D pocket: clears a flat floor inside its walls and around its islands with concentric passes, innermost first.

import type { OperationGeometry, P2 } from './geometry';
import { leads, tangentAt, walk } from './contour';
import { newFaceOperation, resolveHeights, unitScale, type ContourLead, type JobGeometry, type PocketOperation } from './job';
import { arcPieces, pathWriter, where } from './moves';
import {
    insideRegion, levelOutlines, loopLength, loopMiddle, minusNearLoops, offsetRegions, regionLoops, safeOffset, segmentInside, startNearest, toLoops,
    type Region2,
} from './offset';
import { depthLevels, type Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

export function newPocketOperation(id: string, name: string, tool: CamTool): PocketOperation {
    const face = newFaceOperation(id, name, tool);
    const k = unitScale(tool);
    const diameter = num(tool.body, 'diameter') * k;
    const flat = diameter - 2 * num(tool.body, 'corner-radius') * k;
    const round = (v: number) => Number(v.toFixed(4));
    let stepover = 0.475 * diameter;
    if (flat > 0 && flat < diameter) {
        stepover = Math.min(stepover, flat);
    }
    return {
        id,
        name,
        type: 'pocket2d',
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
        pocket: {
            // Tighter than the 0.1 mm other programs start with.
            tolerance: 0.01,
            stepover: round(stepover),
            direction: 'climb',
            finishingPass: false,
            finishingStepover: round(diameter / 20),
            // On from the start: full depth in one pass is too much for a light machine.
            multipleDepths: true,
            maxStepdown: round(diameter / 2),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
            rampType: 'helix',
            rampAngle: 2,
            helixDiameter: round(0.95 * diameter),
            rampClearance: 2.5,
            rampMaxStepdown: round(diameter / 2),
            finishingOverlap: 0,
            leadIn: { on: true, radius: round(diameter / 10), sweep: 90, length: round(diameter / 10) },
            leadOut: { on: true, radius: round(diameter / 10), sweep: 90, length: round(diameter / 10) },
            sameAsLeadIn: true,
        },
    };
}

/** One step of a pocket's plan in XY; the same plan is cut at every depth level. */
type Step =
    | { type: 'plunge'; at: P2 }
    | { type: 'helix'; centre: P2; radius: number; endAngle: number }
    /** Down along the loop, arriving at its first point. */
    | { type: 'profile'; pts: P2[] }
    /** Down back and forth from a to b, then once along it flat: ends at b. */
    | { type: 'zigzag'; a: P2; b: P2 }
    | { type: 'link'; to: P2 }
    | { type: 'lead'; pts: P2[] }
    /** Round the loop and back to its first point, then on along the overlap and the lead out. */
    | { type: 'loop'; pts: P2[]; after?: P2[]; out?: P2[] };

interface LoopToCut {
    pts: P2[];
    /** Where the tool centre may go while reaching this loop. */
    within: Region2[];
    /** Loops of one area share a group, and are cut one after another. */
    group: number;
    /** May be entered by a helix when nothing around it has been cut. */
    ramp: boolean;
    /** The pass along the walls: overlap and leads. */
    finishing?: boolean;
}

export function pocketToolpath(op: PocketOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const tool = op.tool;
    if (isTurning(tool.type)) {
        throw new Error('Pocketing needs a milling tool');
    }
    const k = unitScale(tool);
    const diameter = num(tool.body, 'diameter') * k;
    const radius = diameter / 2;
    const flat = diameter - 2 * num(tool.body, 'corner-radius') * k;
    const p = op.pocket;
    if (!(radius > 0)) {
        throw new Error('The tool has no diameter');
    }
    if (!(flat > 0)) {
        throw new Error('Pocketing needs a tool with a flat end');
    }
    if (!(p.stepover > 0)) {
        throw new Error('The stepover must be more than 0');
    }
    if (p.stepover > flat + 1e-9) {
        throw new Error(`The stepover can be at most ${Number(flat.toFixed(4))} mm with this tool, or ridges are left`);
    }
    if (p.finishingPass && !(p.finishingStepover > 0)) {
        throw new Error('The finishing stepover must be more than 0');
    }
    const f = op.feeds;
    // A pocket has no lead feedrates of its own: where it retracts at a feed, that is the cutting feedrate.
    if (!(f.cutting > 0) || !(f.plunge > 0)) {
        throw new Error('The cutting and plunge feedrates must be more than 0');
    }
    const radialStock = p.stockToLeave ? p.radialStock : 0;
    const axialStock = p.stockToLeave ? p.axialStock : 0;
    if (!(radialStock >= 0) || !(axialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    if (p.rampType !== 'plunge' && (!(p.rampAngle > 0) || p.rampAngle >= 90 || !(p.helixDiameter > 0) || !(p.rampClearance >= 0))) {
        throw new Error('The ramp angle must be between 0 and 90 degrees, the helix diameter more than 0 and the ramp clearance 0 or more');
    }
    const rampStep = p.rampMaxStepdown ?? Infinity;
    if (!(rampStep > 0)) {
        throw new Error('The maximum ramp stepdown must be more than 0');
    }
    const rampSlope = Math.tan(p.rampAngle * Math.PI / 180);
    const overlap = p.finishingOverlap ?? 0;
    if (!(overlap >= 0)) {
        throw new Error('The finishing overlap cannot be less than 0');
    }
    const leadIn: ContourLead | undefined = p.leadIn?.on ? p.leadIn : undefined;
    // Same as lead-in belongs to the lead-out: it takes the lead-in's sizes only while the lead-out is on. An
    // operation saved before the lead-out had its own switch leads out as it leads in.
    const outOn = p.leadOut ? p.leadOut.on : !!leadIn;
    const leadOut: ContourLead | undefined = !outOn ? undefined : (p.sameAsLeadIn ?? true) ? (p.leadIn ? { ...p.leadIn, on: true } : undefined) : p.leadOut;
    for (const lead of [leadIn, leadOut]) {
        if (lead && (!(lead.radius >= 0) || !(lead.length >= 0) || !(lead.sweep >= 0) || lead.sweep > 180)) {
            throw new Error('Lead radii and lengths cannot be less than 0, and the sweep must be 0 to 180 degrees');
        }
    }
    if (p.finishingPass && ((leadIn && !(f.leadIn > 0)) || (leadOut && !(f.leadOut > 0)))) {
        throw new Error('The lead-in and lead-out feedrates must be more than 0');
    }
    // Closed sketch outlines are pockets too, one inside another an island.
    const chains = picked.chains ?? [];
    if (chains.some((c) => !c.closed)) {
        throw new Error('A ticked sketch has an open line: only closed outlines can bound a pocket');
    }
    const regions = [...picked.regions, ...(chains.length ? levelOutlines(chains, Math.max(p.tolerance, 0.000001)).regions : [])];
    if (!regions.length) {
        throw new Error('Pick the floor of the pocket');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Climb with a clockwise spindle runs counter-clockwise along the walls: as the offsets come out.
    const ccw = (p.direction === 'climb') === f.clockwise;
    const sense = (loop: P2[]) => ccw ? loop : [...loop].reverse();

    const w = pathWriter(op.linking);
    let clearance = -Infinity;

    for (const region of regions) {
        if (region.outer.length < 3) {
            throw new Error('The pocket has no outline');
        }
        // The plan in XY for the islands that reach above a level: one that ends below it is passed over.
        const planned = new Map<string, Step[]>();
        const planAt = (z: number): Step[] => {
            const standing = region.holes.map((_hole, i) => i).filter((i) => {
                const top = region.holeTops?.[i];
                return typeof top !== 'number' || top > z + 1e-9;
            });
            const key = standing.join();
            if (!planned.has(key)) {
                planned.set(key, planOf(standing.map((i) => region.holes[i])));
            }
            return planned.get(key)!;
        };
        const planOf = (islands: P2[][]): Step[] => {
            const floor: Region2 = { outer: region.outer, holes: islands };
            const [mx, my] = loopMiddle(region.outer);
            const wallOffset = radius + radialStock;
            const finish = p.finishingPass ? safeOffset([floor], -wallOffset, tolerance) : [];
            const d0 = wallOffset + (p.finishingPass ? p.finishingStepover : 0);
            const first = safeOffset([floor], -d0, tolerance);
            const reach = p.finishingPass ? finish : first;
            if (!reach.length) {
                throw new Error(`The tool does not fit into the pocket at ${where(mx, my)}`);
            }

            // Concentric levels of tool centre regions, from the walls inwards. Later ones keep a stepover clear of
            // the first, so they need no extra care for the walls.
            const rings: Region2[][] = [];
            for (let i = 0; ; i++) {
                const made = i === 0 ? first : offsetRegions([floor], -(d0 + i * p.stepover), tolerance);
                if (!made.length) {
                    break;
                }
                if (i > 0 && i * p.stepover < tolerance) {
                    rings.push(safeOffset([floor], -(d0 + i * p.stepover), tolerance));
                } else {
                    rings.push(made);
                }
                if (rings.length > 5000) {
                    throw new Error('The stepover gives more than 5000 passes');
                }
            }
            const loops: LoopToCut[] = [];
            let group = 0;
            for (let i = rings.length - 1; i >= 0; i--) {
                for (const r of rings[i]) {
                    group++;
                    for (const l of regionLoops(r)) {
                        loops.push({ pts: sense(l), within: [r], group, ramp: true });
                    }
                }
            }
            const finishing: LoopToCut[] = finish.flatMap((r) => {
                group++;
                return regionLoops(r).map((l) => ({ pts: sense(l), within: [r], group, ramp: true, finishing: true }));
            });

            // What the flat end does not reach (inner corners, the middle of the last ring) gets passes of its own.
            const cleanup: LoopToCut[] = [];
            const flatRadius = flat / 2;
            let rest = reach;
            let fresh = [...loops, ...finishing].map((l) => l.pts);
            for (let round = 0; round < 4; round++) {
                rest = minusNearLoops(rest, fresh, flatRadius * (1 - 1e-6), tolerance);
                // Slivers thinner than twice the tolerance are left.
                const left = rest.filter((r) => offsetRegions([r], -tolerance, tolerance).length > 0);
                if (!left.length) {
                    break;
                }
                fresh = left.flatMap(regionLoops);
                for (const l of fresh) {
                    cleanup.push({ pts: sense(l), within: reach, group: ++group, ramp: false });
                }
            }

            return makePlan([...loops, ...cleanup, ...finishing]);
        };

        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        clearance = Math.max(clearance, h.clearance);
        const levels = depthLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, 0);
        if (levels[levels.length - 1] > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        levels.forEach((z, i) => {
            const above = i === 0 ? h.top : levels[i - 1];
            let down = false;
            const goTo = (xy: P2) => {
                const at = w.at();
                if (down && at) {
                    w.retract([at[0], at[1], Math.max(h.retract, at[2])], f.cutting);
                }
                const now = w.at();
                if (!now) {
                    w.rapid([xy[0], xy[1], h.clearance]);
                } else {
                    const travel = Math.max(now[2], h.retract);
                    w.rapid([now[0], now[1], travel]);
                    w.rapid([xy[0], xy[1], travel]);
                }
                w.rapid([xy[0], xy[1], h.retract]);
            };
            const feedZ = Math.min(h.retract, Math.max(h.feed, z));
            const plan = planAt(z);
            for (const step of plan) {
                if (step.type === 'plunge') {
                    // A tool that cannot cut at its centre should not plunge into material: that is the user's choice of tool.
                    goTo(step.at);
                    w.rapid([step.at[0], step.at[1], feedZ]);
                    w.feed('plunge', [step.at[0], step.at[1], z], f.plunge);
                    down = true;
                } else if (step.type === 'helix') {
                    const { centre: c, radius: rh, endAngle } = step;
                    const s = ccw ? 1 : -1;
                    const start = Math.max(z, Math.min(feedZ, above + p.rampClearance));
                    const drop = start - z;
                    const turn = drop / (rh * Math.min(rampSlope, rampStep / (2 * Math.PI * rh)));
                    if (turn / (2 * Math.PI) > 2000) {
                        throw new Error('The ramp angle gives more than 2000 turns of the helix');
                    }
                    const a0 = endAngle - s * turn;
                    const on = (a: number, zz: number): [number, number, number] => [c[0] + rh * Math.cos(a), c[1] + rh * Math.sin(a), zz];
                    const begin = on(a0, start);
                    goTo([begin[0], begin[1]]);
                    w.rapid([begin[0], begin[1], feedZ]);
                    w.feed('plunge', begin, f.plunge);
                    const n = Math.max(1, arcPieces(rh, turn, tolerance));
                    for (let j = 1; j <= n; j++) {
                        w.feed('plunge', on(a0 + s * turn * j / n, start - drop * j / n), f.plunge);
                    }
                    // One flat turn at the level, so the floor of the ramp is flat.
                    const m = arcPieces(rh, 2 * Math.PI, tolerance);
                    for (let j = 1; j <= m; j++) {
                        w.feed('cut', on(endAngle + s * 2 * Math.PI * j / m, z), f.cutting);
                    }
                    down = true;
                } else if (step.type === 'profile') {
                    const start = Math.max(z, Math.min(feedZ, above + p.rampClearance));
                    const drop = start - z;
                    const length = loopLength(step.pts);
                    const travel = drop / Math.min(rampSlope, rampStep / length);
                    if (travel / length > 2000) {
                        throw new Error('The ramp angle gives more than 2000 turns along the pass');
                    }
                    const end = length * Math.ceil(travel / length);
                    const along = drop > 1e-9 ? walk(step.pts, true, end - travel, end) : [step.pts[0]];
                    goTo(along[0]);
                    w.rapid([along[0][0], along[0][1], feedZ]);
                    w.feed('plunge', [along[0][0], along[0][1], start], f.plunge);
                    let run = 0;
                    along.slice(1).forEach((q, j) => {
                        run += Math.hypot(q[0] - along[j][0], q[1] - along[j][1]);
                        w.feed('plunge', [q[0], q[1], start - drop * Math.min(1, run / travel)], f.plunge);
                    });
                    w.feed('plunge', [step.pts[0][0], step.pts[0][1], z], f.plunge);
                    down = true;
                } else if (step.type === 'zigzag') {
                    const { a, b } = step;
                    const start = Math.max(z, Math.min(feedZ, above + p.rampClearance));
                    const drop = start - z;
                    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
                    const slope = Math.min(rampSlope, rampStep / (2 * length));
                    const cycles = drop > 1e-9 ? Math.ceil(drop / (2 * length * slope) - 1e-9) : 0;
                    if (cycles > 2000) {
                        throw new Error('The ramp angle gives more than 2000 zig-zags');
                    }
                    goTo(a);
                    w.rapid([a[0], a[1], feedZ]);
                    w.feed('plunge', [a[0], a[1], start], f.plunge);
                    for (let j = 0; j < cycles; j++) {
                        w.feed('plunge', [b[0], b[1], start - drop * (2 * j + 1) / (2 * cycles)], f.plunge);
                        w.feed('plunge', [a[0], a[1], start - drop * (2 * j + 2) / (2 * cycles)], f.plunge);
                    }
                    // Once along it at the level, so the floor of the ramp is flat.
                    w.feed('cut', [b[0], b[1], z], f.cutting);
                    down = true;
                } else if (step.type === 'link') {
                    w.feed('cut', [step.to[0], step.to[1], z], f.cutting);
                } else if (step.type === 'lead') {
                    step.pts.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadIn));
                } else {
                    step.pts.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
                    w.feed('cut', [step.pts[0][0], step.pts[0][1], z], f.cutting);
                    step.after?.forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
                    step.out?.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadOut));
                }
            }
            const at = w.at()!;
            w.retract([at[0], at[1], Math.max(h.retract, at[2])], f.cutting);
        });
    }

    /** The order of the loops and how each is reached; `loops` come innermost first. */
    function makePlan(loops: LoopToCut[]): Step[] {
        const plan: Step[] = [];
        const cut: P2[][] = [];
        let at: P2 | null = null;
        const left = [...loops];
        while (left.length) {
            // The next loop: the nearest one of the innermost group still to cut.
            const group = left[0].group;
            const nearest = (to: P2): number => {
                let pick = -1;
                let best = Infinity;
                left.forEach((l, i) => {
                    if (l.group === group) {
                        const d = toLoops(to, [l.pts]).d;
                        if (d < best) {
                            best = d;
                            pick = i;
                        }
                    }
                });
                return pick;
            };
            let index: number = at ? nearest(at) : 0;
            let item: LoopToCut = left[index];
            let pts: P2[] = at ? startNearest(item.pts, at) : item.pts;
            let start: P2 = pts[0];
            // The finishing pass: leads inside the area onto and off it, and the overlap past its start.
            const finishing: boolean = !!item.finishing;
            const after = finishing && overlap > 0 ? walk(pts, true, 0, overlap).slice(1) : [];
            const end = after.length ? after[after.length - 1] : start;
            const into: P2[] = finishing && leadIn ? fitLead(leadIn, 'into', start, tangentAt(pts, 0), item.within) : [];
            const out: P2[] = finishing && leadOut ? fitLead(leadOut, 'out', end, tangentAt(pts, after.length ? overlap : 0), item.within) : [];
            const target = into.length ? into[0] : start;
            const from = at && segmentInside(at, target, item.within) ? null : cut.length ? reentry(target, item.within, cut) : null;
            if (at && segmentInside(at, target, item.within)) {
                plan.push({ type: 'link', to: target });
            } else if (from) {
                // Down where the tool has already been, then across.
                plan.push({ type: 'plunge', at: from }, { type: 'link', to: target });
            } else if (into.length) {
                plan.push({ type: 'plunge', at: target });
            } else {
                // A fresh entry.
                const fresh = item.ramp && item.within.length === 1;
                const helix = p.rampType === 'helix' && fresh ? fitHelix(item.within[0], p.helixDiameter / 2, 0.05 * diameter) : null;
                const zigzag = p.rampType === 'zigzag' && fresh ? fitZigzag(item.within[0], p.helixDiameter, 0.1 * diameter) : null;
                if (helix) {
                    // Out of the helix straight to the nearest point of the area's loops: that way stays inside it.
                    index = nearest(helix.centre);
                    item = left[index];
                    pts = startNearest(item.pts, helix.centre);
                    start = pts[0];
                    const angle = Math.atan2(start[1] - helix.centre[1], start[0] - helix.centre[0]);
                    plan.push({ type: 'helix', centre: helix.centre, radius: helix.radius, endAngle: angle }, { type: 'link', to: start });
                } else if (zigzag && segmentInside(zigzag.b, startNearest(left[nearest(zigzag.b)].pts, zigzag.b)[0], left[nearest(zigzag.b)].within)) {
                    // Likewise out of the zig-zag's end.
                    index = nearest(zigzag.b);
                    item = left[index];
                    pts = startNearest(item.pts, zigzag.b);
                    start = pts[0];
                    plan.push({ type: 'zigzag', a: zigzag.a, b: zigzag.b }, { type: 'link', to: start });
                } else if (p.rampType === 'profile' && item.ramp && loopLength(pts) >= 0.1 * Math.PI * diameter) {
                    plan.push({ type: 'profile', pts });
                } else {
                    plan.push({ type: 'plunge', at: start });
                }
            }
            if (into.length) {
                plan.push({ type: 'lead', pts: [...into.slice(1), start] });
            }
            left.splice(index, 1);
            const extra = into.length || out.length || after.length ? { after, out } : {};
            plan.push({ type: 'loop', pts, ...extra });
            cut.push(pts);
            at = out.length ? out[out.length - 1] : end;
            if (!into.length && !out.length && !after.length) {
                at = start;
            }
        }
        return plan;
    }

    /** A lead into (or out of) a loop of the finishing pass, inside the area, shrunk until it fits; none when nothing does. */
    function fitLead(lead: ContourLead, which: 'into' | 'out', M: P2, t: P2, within: Region2[]): P2[] {
        // The area lies on the left of a loop run counter-clockwise round the outside, clockwise round an island.
        for (const scale of [1, 0.5, 0.25, 0.125, 0.0625]) {
            const line = leads(M, t, ccw, lead, scale, tolerance)[which];
            if (!line.length) {
                return [];
            }
            const full = which === 'into' ? [...line, M] : [M, ...line];
            if (full.every((q, i) => i === 0 || segmentInside(full[i - 1], q, within))) {
                return line;
            }
        }
        return [];
    }

    /** A straight line inside the area for a zig-zag ramp: as long as asked, or shorter down to the minimum. */
    function fitZigzag(area: Region2, wanted: number, least: number): { a: P2; b: P2 } | null {
        const lengths: number[] = [];
        for (let l = wanted; l > least; l *= 0.75) {
            lengths.push(l);
        }
        lengths.push(Math.min(wanted, least));
        for (const l of lengths) {
            const tries: P2[] = [loopMiddle(area.outer)];
            for (const r of [...offsetRegions([area], -l / 2, tolerance), ...offsetRegions([area], -Math.min(l / 2, least) / 2, tolerance)]) {
                const step = Math.max(1, Math.floor(r.outer.length / 16));
                tries.push(loopMiddle(r.outer), ...r.outer.filter((_, i) => i % step === 0));
            }
            for (const c of tries) {
                if (!insideRegion(c, area)) {
                    continue;
                }
                for (let k = 0; k < 12; k++) {
                    const angle = k * Math.PI / 12;
                    const d: P2 = [Math.cos(angle) * l / 2, Math.sin(angle) * l / 2];
                    const a: P2 = [c[0] - d[0], c[1] - d[1]];
                    const b: P2 = [c[0] + d[0], c[1] + d[1]];
                    if (insideRegion(a, area) && insideRegion(b, area) && segmentInside(a, b, [area])) {
                        return { a, b };
                    }
                }
            }
        }
        return null;
    }

    /** A point the tool has cut at, inside the area, from which a straight move reaches `to`. */
    function reentry(to: P2, within: Region2[], cut: P2[][]): P2 | null {
        const boundary = within.flatMap(regionLoops);
        const sorted = cut.flat()
            .map((q) => ({ q, d: Math.hypot(q[0] - to[0], q[1] - to[1]) }))
            .sort((a, b) => a.d - b.d);
        let tried = 0;
        for (const { q } of sorted) {
            if (!within.some((r) => insideRegion(q, r)) && toLoops(q, boundary).d >= 1e-7) {
                continue;
            }
            if (segmentInside(q, to, within)) {
                return q;
            }
            if (++tried >= 40) {
                break;
            }
        }
        return null;
    }

    /** A helix circle inside the area: as wide as asked, or narrower down to the minimum. */
    function fitHelix(area: Region2, wanted: number, least: number): { centre: P2; radius: number } | null {
        const edges = regionLoops(area);
        const radii: number[] = [];
        for (let rh = wanted; rh > least; rh *= 0.75) {
            radii.push(rh);
        }
        radii.push(Math.min(wanted, least));
        for (const rh of radii) {
            for (const r of offsetRegions([area], -rh, tolerance)) {
                const step = Math.max(1, Math.floor(r.outer.length / 16));
                const tries = [loopMiddle(r.outer), ...r.outer.filter((_, i) => i % step === 0)];
                for (const c of tries) {
                    if (!insideRegion(c, area)) {
                        continue;
                    }
                    // The centre must keep the full helix radius from every loop of the area.
                    const fits = Math.min(rh, toLoops(c, edges).d);
                    if (fits >= Math.min(wanted, least) - 1e-12) {
                        return { centre: c, radius: fits };
                    }
                }
            }
        }
        return null;
    }

    const last = w.at();
    if (last) {
        w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    }
    return w.done();
}
