// Turning Profile: roughing passes along Z, then finishing passes along the profile, outside or inside (boring).
// Inside work is done mirrored (X negated), so one algorithm serves both: the material is always below the path.

import type { CamTool } from './tools';
import { turnBarProblem, turnInwardLimit } from './turnCutter';
import { turnMoveClear, turnPathAt, turnShape, turnTipPath, type TurnAllowance } from './turnEnvelope';
import {
    requireTurnTool, turnHoleBottom, turnHoleRadius, turnRates, turnSpeed, turnSpeedProblem, turnWriter, TURN_FINISH_FEED,
    type TurnMachine, type TurnPath, type TurnPoint, type TurnProfile, type TurnSpeed, type TurnStock,
} from './turning';

export interface TurnProfileSettings {
    speed: TurnSpeed;
    /** How far the straight pieces may stand off the true profile (never into it). Default 0.001 mm. */
    tolerance: number;
    /** Bore along the profile's inner (bore) line with a boring tool. Default false. */
    machineInside: boolean;
    /** Kept between the trailing edge and a falling flank, degrees. Default 2. */
    toolClearanceAngleBack: number;
    /** Default true. */
    roughingPasses: boolean;
    /** Radial depth of each roughing pass. Default 0.25 mm. */
    maximumRoughingStepdown: number;
    /** Default true. */
    finishingPasses: boolean;
    /** Finishing passes. Default 1. */
    numberOfStepovers: number;
    /** Stock each finishing pass takes (radially and axially); roughing leaves their sum. Default 0.2 mm. */
    maximumStepover: number;
    /** A spring pass: the last finishing pass once more. Default false. */
    repeatFinishingPass: boolean;
    /** mm/rev (mm/min without feed per revolution). Default 0.04. */
    finishingFeedratePerRevolution: number;
    finishingFeedrate: number;
    /** Left after the operation. Default 0. */
    radialStockToLeave: number;
    axialStockToLeave: number;
    /** Clearance over the stock for rapids. Default 1 mm. */
    safeDistance: number;
    /** Roughing passes pull out at 45 degrees by this much. Default 0.5 mm. */
    retractDistance: number;
    /** Finishing lead-in: a straight line from the front, at an angle up from the Z axis. Default on, 45, 1 mm. */
    leadIn: boolean;
    linearLeadInAngle: number;
    linearLeadInLength: number;
    /** Finishing lead-out at the back: a straight line at an angle up from the Z axis, towards the front. */
    leadOut: boolean;
    sameAsLeadIn: boolean;
    linearLeadOutAngle: number;
    linearLeadOutDistance: number;
}

export function newTurnProfileSettings(tool: CamTool, machine: TurnMachine): TurnProfileSettings {
    const speed = turnSpeed(tool, machine);
    return {
        speed, tolerance: 0.001, machineInside: tool.type === 'turning boring', toolClearanceAngleBack: 2,
        roughingPasses: true, maximumRoughingStepdown: 0.25,
        finishingPasses: true, numberOfStepovers: 1, maximumStepover: 0.2, repeatFinishingPass: false,
        finishingFeedratePerRevolution: TURN_FINISH_FEED, finishingFeedrate: TURN_FINISH_FEED * speed.spindleSpeed,
        radialStockToLeave: 0, axialStockToLeave: 0, safeDistance: 1, retractDistance: 0.5,
        leadIn: true, linearLeadInAngle: 45, linearLeadInLength: 1,
        leadOut: true, sameAsLeadIn: true, linearLeadOutAngle: 45, linearLeadOutDistance: 1,
    };
}

/** What the passes leave: roughing, then each finishing pass in order. */
export function turnProfileAllowances(s: TurnProfileSettings): { roughing: TurnAllowance; finishing: TurnAllowance[] } {
    const n = s.finishingPasses ? Math.max(1, Math.round(s.numberOfStepovers)) : 0;
    const step = n ? s.maximumStepover : 0;
    const at = (k: number): TurnAllowance => ({ radial: s.radialStockToLeave + k * step, axial: s.axialStockToLeave + k * step });
    const finishing = Array.from({ length: n }, (_, i) => at(n - 1 - i));
    if (n && s.repeatFinishingPass) {
        finishing.push(at(0));
    }
    return { roughing: at(n), finishing };
}

/** The Z ranges [front, back] of a path where it lies at or below x; the first is open to the front. */
export function turnLevelIntervals(g: TurnPoint[], x: number): [number, number][] {
    const eps = 1e-9;
    const out: [number, number][] = [];
    let open: number | null = g[0].x <= x + eps ? Infinity : null;
    if (open === null) {
        out.push([Infinity, g[0].z]);
    }
    for (let i = 1; i < g.length; i++) {
        const a = g[i - 1];
        const b = g[i];
        const bIn = b.x <= x + eps;
        if (Math.abs(a.z - b.z) < 1e-12) {
            if (open !== null && !bIn) {
                out.push([open, b.z]);
                open = null;
            } else if (open === null && bIn) {
                open = b.z;
            }
            continue;
        }
        const aIn = a.x <= x + eps;
        if (aIn !== bIn) {
            const z = a.z + (x - a.x) * (b.z - a.z) / (b.x - a.x);
            if (aIn && open !== null) {
                out.push([open, z]);
                open = null;
            } else if (!aIn) {
                open = z;
            }
        }
    }
    if (open !== null) {
        out.push([open, g[g.length - 1].z]);
    }
    return out.filter(([f, b]) => f === Infinity || f - b > 1e-6);
}

/**
 * The part's bore as inside work sees it: real radii front to back, from the front to where the bore first gets
 * narrower than the stock's hole (the floor of a blind bore, crossed at the hole's radius), with the hole's radius.
 * Refused in plain words when there is no bore or no hole, when the part needs material inside the hole, or when the
 * bore goes deeper than a blind hole.
 */
export function turnBoreProfile(profile: TurnProfile, stock: TurnStock): { points: TurnPoint[]; hole: number } {
    const inner = profile.inner;
    if (!inner || inner.length < 2) {
        throw new Error('The part has no bore open to its front: there is nothing to machine inside');
    }
    const hole = turnHoleRadius(stock);
    if (!(hole > 0)) {
        throw new Error('Machining inside needs a hole in the stock: give the job\'s stock an inner diameter (a tube, or a bar drilled first)');
    }
    const f = (v: number) => Number(v.toFixed(4));
    const points: TurnPoint[] = [];
    let cut = false;
    for (let i = 0; i < inner.length; i++) {
        const p = inner[i];
        if (p.x < hole - 1e-6) {
            if (i === 0) {
                throw new Error(`The bore at the part's front (${f(2 * p.x)} mm) is narrower than the hole in the stock (${f(2 * hole)} mm)`);
            }
            const q = inner[i - 1];
            const z = Math.abs(q.x - p.x) < 1e-12 ? p.z : q.z + (hole - q.x) * (p.z - q.z) / (p.x - q.x);
            points.push({ z, x: hole });
            cut = true;
            break;
        }
        points.push({ z: p.z, x: Math.max(p.x, hole) });
    }
    if (points.length < 2 || points.every((p) => p.x <= hole + 1e-6)) {
        throw new Error('The bore is nowhere wider than the hole in the stock: there is nothing to bore');
    }
    if (points.some((p) => p.x >= stock.diameter / 2 - 1e-9)) {
        throw new Error('The bore is as big as the stock or bigger');
    }
    const end = points[points.length - 1].z;
    const bottom = turnHoleBottom(stock);
    // The floor of a blind bore is read within one slice of its place, in front of it: some leeway.
    const leeway = 0.1;
    if (cut && end > bottom + leeway) {
        throw new Error(`The part's bore gets narrower than the hole in the stock at Z${f(end)}: the part needs material the stock does not have there`);
    }
    if (end < bottom - 1e-6) {
        throw new Error(`The bore goes deeper (to Z${f(end)}) than the hole in the stock (to Z${f(bottom)}): give the stock a deeper hole`);
    }
    return { points, hole };
}

export function turnProfileToolpath(tool: CamTool, stock: TurnStock, profile: TurnProfile, s: TurnProfileSettings): TurnPath {
    const inside = s.machineInside;
    const model = requireTurnTool(tool, inside ? ['boring'] : ['general'], inside ? 'Boring' : 'Profile turning', s.toolClearanceAngleBack);
    if (model.hand === 'L') {
        throw new Error('A left hand tool cuts towards the tailstock, which profile turning does not do: use a right hand or neutral tool');
    }
    const problem = turnSpeedProblem(s.speed);
    if (problem) {
        throw new Error(problem);
    }
    if (!s.roughingPasses && !s.finishingPasses) {
        throw new Error('Turn on roughing passes, finishing passes or both');
    }
    if (s.roughingPasses && !(s.maximumRoughingStepdown > 0)) {
        throw new Error('The roughing stepdown must be more than 0');
    }
    if (s.finishingPasses && !(s.maximumStepover >= 0)) {
        throw new Error('The finishing stepover must be 0 or more');
    }
    if (!(s.radialStockToLeave >= 0) || !(s.axialStockToLeave >= 0)) {
        throw new Error('The stock to leave must be 0 or more');
    }
    if (!(s.safeDistance > 0) || !(s.retractDistance > 0)) {
        throw new Error('The safe distance and the retract distance must be more than 0');
    }
    if (!(s.tolerance > 0)) {
        throw new Error('The tolerance must be more than 0');
    }
    const finishFeed = s.speed.useFeedPerRevolution ? s.finishingFeedratePerRevolution : s.finishingFeedrate;
    if (s.finishingPasses && !(finishFeed > 0)) {
        throw new Error('The finishing feedrate must be more than 0');
    }
    const leadInLength = s.leadIn ? s.linearLeadInLength : 0;
    const leadOutLength = s.leadOut ? (s.sameAsLeadIn ? s.linearLeadInLength : s.linearLeadOutDistance) : 0;
    const leadOutAngle = s.sameAsLeadIn ? s.linearLeadInAngle : s.linearLeadOutAngle;
    if (!(leadInLength >= 0) || !(leadOutLength >= 0) || !(s.linearLeadInAngle >= 0 && s.linearLeadInAngle <= 90)
        || !(leadOutAngle >= 0 && leadOutAngle <= 90)) {
        throw new Error('Lead lengths must be 0 or more and lead angles 0 to 90 degrees');
    }

    // The working frame: material below the path. Inside work is mirrored.
    const sign = inside ? -1 : 1;
    let points: TurnPoint[];
    let top: number;
    let floor: number;
    // Working frame: the highest X the tip may reach (inside, the nearest the centre); none outside.
    let inward = Infinity;
    if (inside) {
        const bore = turnBoreProfile(profile, stock);
        const problem = turnBarProblem(tool, bore.hole, s.safeDistance);
        if (problem) {
            throw new Error(problem);
        }
        // The far wall is taken at the hole (the least it can be): the tip never comes nearer the centre than this.
        inward = -turnInwardLimit(tool, bore.hole);
        points = bore.points.map((p) => ({ z: p.z, x: -p.x }));
        top = -bore.hole;
        floor = -stock.diameter / 2;
    } else {
        points = profile.outer;
        top = stock.diameter / 2;
        floor = 0;
    }
    if (points.some((p) => p.x > top + 1e-9)) {
        throw new Error(inside ? 'The bore is smaller than the hole in the stock' : 'The part is bigger than the stock');
    }
    const shape = turnShape(model);
    const allowances = turnProfileAllowances(s);
    const tip = (allow: TurnAllowance) => turnTipPath(points, shape, allow, { tolerance: s.tolerance, floor });

    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    const real = (p: TurnPoint): TurnPoint => ({ z: p.z, x: sign * p.x });
    const rapid = (p: TurnPoint) => w.rapid(real(p));
    const feed = (kind: 'plunge' | 'lead' | 'cut', p: TurnPoint, f: number) => w.feed(kind, real(p), f);
    const at = (): TurnPoint | null => {
        const p = w.at();
        return p ? { z: p.z, x: sign * p.x } : null;
    };
    // Inside, the rapid line stays on the hole's side of the centre line.
    const safeX = inside ? Math.min(top + s.safeDistance, 0) : top + s.safeDistance;
    const front = Math.max(stock.zFront, points[0].z + allowances.roughing.axial) + s.safeDistance;
    const goSafe = (z: number) => {
        const p = at();
        if (p && p.x < safeX - 1e-9) {
            rapid({ z: p.z, x: safeX });
        }
        rapid({ z, x: safeX });
    };
    const diameter = (...xs: number[]) => 2 * Math.max(...xs.map((x) => Math.abs(x)));
    w.speed(turnRates(s.speed, diameter(top)).rpm);

    if (s.roughingPasses) {
        const g = tip(allowances.roughing);
        // In front of the part the nose wraps round its front corner; what lies there is the facing's to remove.
        const wrap = points[0].z + allowances.roughing.axial - shape.radius;
        const bottom = Math.min(turnPathAt(g, wrap, 'max'), ...g.filter((p) => p.z <= wrap).map((p) => p.x));
        const depth = top - bottom;
        const count = depth > 1e-9 ? Math.ceil(depth / s.maximumRoughingStepdown - 1e-9) : 0;
        if (count > 20000) {
            throw new Error('The roughing stepdown gives more than 20000 passes');
        }
        const r = s.retractDistance;
        const c = Math.SQRT1_2;
        for (let k = 1; k <= count; k++) {
            const x = k === count ? bottom : top - depth * k / count;
            const xPrev = k === 1 ? top : top - depth * (k - 1) / count;
            const rates = turnRates(s.speed, diameter(xPrev, x));
            const intervals = turnLevelIntervals(g, x);
            intervals.forEach(([zf, zb], i) => {
                if (zf === Infinity) {
                    const p = at();
                    if (!p || Math.abs(p.z - front) > 1e-9) {
                        goSafe(front);
                    }
                    w.speed(rates.rpm);
                    rapid({ z: front, x });
                } else {
                    // Enter on the flank in front: from where the path reaches the last level (or tops out) down along it.
                    const j = g.findIndex((q) => q.z <= zf + 1e-12);
                    let zp = zf;
                    let xp = x;
                    const way: TurnPoint[] = [];
                    for (let m = j - 1; m >= 0; m--) {
                        const q = g[m];
                        if (q.x >= xPrev - 1e-12) {
                            const prev = way.length ? way[way.length - 1] : { z: zf, x };
                            zp = Math.abs(q.z - prev.z) < 1e-12 ? q.z : prev.z + (xPrev - prev.x) * (q.z - prev.z) / (q.x - prev.x);
                            xp = xPrev;
                            break;
                        }
                        if (way.length && q.x < way[way.length - 1].x - 1e-12) {
                            break;
                        }
                        way.push(q);
                        zp = q.z;
                        xp = q.x;
                    }
                    if (xp < xPrev - 1e-12 && way.length && way[way.length - 1].z === zp) {
                        way.pop();
                    }
                    goSafe(zp);
                    w.speed(rates.rpm);
                    rapid({ z: zp, x: Math.min(safeX, xPrev + r) });
                    feed('plunge', { z: zp, x: xp }, rates.cutting);
                    for (let m = way.length - 1; m >= 0; m--) {
                        if (way[m].z < zp - 1e-12) {
                            feed('cut', way[m], rates.cutting);
                        }
                    }
                    feed('cut', { z: zf, x }, rates.cutting);
                }
                feed('cut', { z: zb, x }, rates.cutting);
                const end = { z: zb, x };
                // Inside, the retract stops short of where the tool's far side would meet the far wall.
                const room = inward - x;
                if (room < 0.001) {
                    throw new Error(`After the pass at radius ${Number((-x).toFixed(4))} mm the tool has no room to pull back from the cut without its far side `
                        + 'touching the other side of the hole');
                }
                const d = Math.min(r, room);
                let out = { z: zb + Math.min(r, room / c) * c, x: x + Math.min(r, room / c) * c };
                if ((zf !== Infinity && out.z > zf - 1e-9) || !turnMoveClear(g, end, out)) {
                    out = { z: zb, x: x + d };
                }
                rapid(out);
                if (zf === Infinity && i === intervals.length - 1) {
                    rapid({ z: front, x: out.x });
                } else {
                    rapid({ z: out.z, x: Math.max(out.x, safeX) });
                }
            });
        }
    }

    if (s.finishingPasses) {
        const angleIn = s.linearLeadInAngle * Math.PI / 180;
        const angleOut = leadOutAngle * Math.PI / 180;
        for (const allow of allowances.finishing) {
            const g = tip(allow);
            const first = g[0];
            const last = g[g.length - 1];
            const rates = turnRates(s.speed, diameter(...g.map((p) => p.x)), finishFeed);
            // Leads that run towards the centre inside are shortened to the room there is.
            const fit = (length: number, angle: number, from: TurnPoint) => Math.sin(angle) > 1e-12
                ? Math.max(0, Math.min(length, (inward - from.x) / Math.sin(angle))) : length;
            const inLength = fit(leadInLength, angleIn, first);
            const start = { z: first.z + inLength * Math.cos(angleIn), x: first.x + inLength * Math.sin(angleIn) };
            goSafe(start.z);
            w.speed(rates.rpm);
            if (inLength > 0) {
                rapid(start);
            }
            feed('lead', first, rates.leadIn);
            for (let i = 1; i < g.length; i++) {
                feed('cut', g[i], rates.cutting);
            }
            const outLength = fit(leadOutLength, angleOut, last);
            let out = { z: last.z + outLength * Math.cos(angleOut), x: last.x + outLength * Math.sin(angleOut) };
            if (!turnMoveClear(g, last, out)) {
                out = { z: last.z, x: last.x + fit(leadOutLength, Math.PI / 2, last) };
            }
            if (out.x > last.x + 1e-12 || out.z !== last.z) {
                feed('lead', out, rates.leadOut);
            }
            rapid({ z: out.z, x: Math.max(out.x, safeX) });
        }
    }
    goSafe(front);
    return w.done();
}

