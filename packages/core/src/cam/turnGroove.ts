// Turning Single Groove and Turning Profile Groove: plunges side by side with a grooving insert, then a finishing
// pass down one wall, along the floor and up the other. Outside, or inside the bore (Machine inside): inside work is
// done mirrored (X negated), so one algorithm serves both, the material always below the path.

import type { CamTool } from './tools';
import { reachableProfile, turnPathAt, turnShape, turnTipPath } from './turnEnvelope';
import { turnBarProblem, turnInwardLimit } from './turnCutter';
import { turnBoreProfile } from './turnProfile';
import {
    requireFinite, requireTurnTool, turnHoleBottom, turnHoleRadius, turnRates, turnSpeed, turnSpeedProblem, turnWriter,
    type TurnMachine, type TurnPath, type TurnPoint, type TurnProfile, type TurnRates, type TurnSpeed, type TurnStock, type TurnToolModel,
    type TurnWriter,
} from './turning';

export interface TurnGrooveSettings {
    speed: TurnSpeed;
    /** Default 0.001 mm. */
    tolerance: number;
    /** Most Z between plunges; at most the insert width less its two corner radii, so the floor stays flat. */
    maximumGroovingStepover: number;
    /** Default false. */
    usePecking: boolean;
    /** Default 0.5 mm. */
    peckingDepth: number;
    /** How far the tool backs out between pecks. Default 0.2 mm. */
    peckingRetract: number;
    /** Default true. */
    roughingPasses: boolean;
    /** Default true. */
    finishingPasses: boolean;
    /** Stock the finishing pass takes off walls and floor (the plunges leave it). Default 0.1 mm. */
    maximumStepover: number;
    /** mm/rev (mm/min without feed per revolution). Default 0.03. */
    finishingFeedratePerRevolution: number;
    finishingFeedrate: number;
    /** Left after the operation. Default 0. */
    radialStockToLeave: number;
    axialStockToLeave: number;
    /** Clearance over the start radius for rapids. Default 1 mm. */
    safeDistance: number;
    /**
     * No material above this radius (inside: below it): plunges feed from here, rapids stay the safe distance off it.
     * Default the stock radius outside, the bore in front of the groove inside.
     */
    startRadius: number;
    /** Groove inside the bore with an inside grooving bar. Absent (operations saved before it): false. */
    machineInside?: boolean;
}

export interface TurnSingleGrooveSettings extends TurnGrooveSettings {
    /** Z of the groove's front wall. */
    grooveFront: number;
    /** Z of its back wall (towards the chuck). */
    grooveBack: number;
    /** Radius of its floor (inside: the groove's largest radius). */
    grooveBottomRadius: number;
}

export interface TurnProfileGrooveSettings extends TurnGrooveSettings {
    /** The profiling tool's back clearance, as in Turning Profile; its undercuts are what this cuts. Default 2. */
    toolClearanceAngleBack: number;
}

export function newTurnGrooveSettings(tool: CamTool, stock: TurnStock, machine: TurnMachine): TurnGrooveSettings {
    const model = requireTurnTool(tool, ['grooving'], 'Grooving');
    const speed = turnSpeed(tool, machine, 0.04);
    const free = model.width - 2 * model.noseRadius;
    return {
        speed, tolerance: 0.001, maximumGroovingStepover: Math.min(0.75 * model.width, free),
        usePecking: false, peckingDepth: 0.5, peckingRetract: 0.2,
        roughingPasses: true, finishingPasses: true, maximumStepover: 0.1,
        finishingFeedratePerRevolution: 0.03, finishingFeedrate: 0.03 * speed.spindleSpeed,
        radialStockToLeave: 0, axialStockToLeave: 0, safeDistance: 1, startRadius: stock.diameter / 2, machineInside: false,
    };
}

export function newTurnSingleGrooveSettings(tool: CamTool, stock: TurnStock, machine: TurnMachine,
    groove: { grooveFront: number; grooveBack: number; grooveBottomRadius: number }): TurnSingleGrooveSettings {
    return { ...newTurnGrooveSettings(tool, stock, machine), ...groove };
}

export function newTurnProfileGrooveSettings(tool: CamTool, stock: TurnStock, machine: TurnMachine): TurnProfileGrooveSettings {
    return { ...newTurnGrooveSettings(tool, stock, machine), toolClearanceAngleBack: 2 };
}

interface Groover {
    model: TurnToolModel;
    w: TurnWriter;
    rough: TurnRates;
    finish: TurnRates;
    /** In the working frame (X negated inside): the start radius and the radius rapids run at. */
    start: number;
    safeX: number;
    /** The highest X the tip may reach in the working frame (inside: the nearest the centre); Infinity outside. */
    inward: number;
    sign: number;
    rapid(p: TurnPoint): void;
    feed(kind: 'plunge' | 'cut', p: TurnPoint, f: number): void;
}

function start(tool: CamTool, stock: TurnStock, s: TurnGrooveSettings): Groover {
    const model = requireTurnTool(tool, ['grooving'], 'Grooving');
    const problem = turnSpeedProblem(s.speed);
    if (problem) {
        throw new Error(problem);
    }
    requireFinite({ 'start radius': s.startRadius });
    const free = model.width - 2 * model.noseRadius;
    if (!(s.maximumGroovingStepover > 0)) {
        throw new Error('The grooving stepover must be more than 0');
    }
    if (s.maximumGroovingStepover > free + 1e-9) {
        throw new Error(`The grooving stepover can be at most ${Number(free.toFixed(4))} mm (the insert width less its corners), or the floor is left uneven`);
    }
    if (s.usePecking && !(s.peckingDepth > 0 && s.peckingRetract > 0)) {
        throw new Error('The pecking depth and retract must be more than 0');
    }
    if (!s.roughingPasses && !s.finishingPasses) {
        throw new Error('Turn on roughing passes, finishing passes or both');
    }
    if (!(s.maximumStepover >= 0) || !(s.radialStockToLeave >= 0) || !(s.axialStockToLeave >= 0)) {
        throw new Error('The stock to leave and the finishing stepover must be 0 or more');
    }
    if (!(s.safeDistance > 0)) {
        throw new Error('The safe distance must be more than 0');
    }
    if (!(s.tolerance > 0)) {
        throw new Error('The tolerance must be more than 0');
    }
    const finishFeed = s.speed.useFeedPerRevolution ? s.finishingFeedratePerRevolution : s.finishingFeedrate;
    if (s.finishingPasses && !(finishFeed > 0)) {
        throw new Error('The finishing feedrate must be more than 0');
    }
    const inside = !!s.machineInside;
    if (inside) {
        if (!(turnHoleRadius(stock) > 0)) {
            throw new Error('Grooving inside needs a hole in the stock: give the job\'s stock an inner diameter (a tube, or a bar drilled first)');
        }
        if (!(s.startRadius > 0) || s.startRadius >= stock.diameter / 2) {
            throw new Error('Inside, the start radius must be more than 0 and inside the stock: the bore\'s radius where the bar goes in');
        }
        const bar = turnBarProblem(tool, s.startRadius, s.safeDistance);
        if (bar) {
            throw new Error(bar);
        }
    }
    const sign = inside ? -1 : 1;
    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    // Inside, the speed suits the bore; the floor is wider, so the surface speed is a little higher there.
    const rough = turnRates(s.speed, 2 * s.startRadius);
    const finish = turnRates(s.speed, 2 * s.startRadius, finishFeed);
    w.speed(rough.rpm);
    const startX = sign * s.startRadius;
    // Inside, rapids stay on the hole's side of the centre line.
    const safeX = inside ? Math.min(startX + s.safeDistance, 0) : startX + s.safeDistance;
    const real = (p: TurnPoint): TurnPoint => ({ z: p.z, x: sign * p.x });
    // Inside, the far wall is taken at the start radius (no material nearer the centre than that).
    const inward = inside ? -turnInwardLimit(tool, s.startRadius) : Infinity;
    return {
        model, w, rough, finish, start: startX, safeX, inward, sign,
        rapid: (p) => w.rapid(real(p)),
        feed: (kind, p, f) => w.feed(kind, real(p), f),
    };
}

/** Inside: in along Z at the safe radius from in front of the stock, and out the same way. */
function frontOf(stock: TurnStock, s: TurnGrooveSettings, front: number): number {
    return Math.max(stock.zFront, front) + s.safeDistance;
}

/** Tip Z of plunges from front to back covering [back, front] (front - back may be less than 0: one plunge). */
export function turnPlungePositions(front: number, back: number, stepover: number): number[] {
    const span = front - back;
    if (span <= 1e-9) {
        return [(front + back) / 2];
    }
    const n = Math.ceil(span / stepover - 1e-9);
    if (n > 20000) {
        throw new Error('The grooving stepover gives more than 20000 plunges');
    }
    return Array.from({ length: n + 1 }, (_, i) => front - span * i / n);
}

function plunge(g: Groover, s: TurnGrooveSettings, z: number, bottom: number) {
    const { rough, safeX } = g;
    g.rapid({ z, x: safeX });
    if (bottom >= g.start - 1e-9) {
        return;
    }
    if (s.usePecking) {
        let x = g.start;
        while (x - s.peckingDepth > bottom + 1e-9) {
            x -= s.peckingDepth;
            g.feed('plunge', { z, x }, rough.cutting);
            // Inside, a peck pulls back no farther than the room towards the centre.
            g.rapid({ z, x: Math.min(x + s.peckingRetract, g.inward) });
        }
    }
    g.feed('plunge', { z, x: bottom }, rough.cutting);
    g.rapid({ z, x: safeX });
}

/** Down at z0, along `floor` (front to back), up at z1 (working frame). */
function finishPass(g: Groover, floor: TurnPoint[]) {
    const { finish, safeX } = g;
    const first = floor[0];
    const last = floor[floor.length - 1];
    g.rapid({ z: first.z, x: safeX });
    g.feed('plunge', first, finish.cutting);
    for (let i = 1; i < floor.length; i++) {
        g.feed('cut', floor[i], finish.cutting);
    }
    g.feed('cut', { z: last.z, x: Math.max(last.x, g.start) }, finish.cutting);
    g.rapid({ z: last.z, x: safeX });
}

export function turnSingleGrooveToolpath(tool: CamTool, stock: TurnStock, s: TurnSingleGrooveSettings): TurnPath {
    const g = start(tool, stock, s);
    requireFinite({ 'groove front': s.grooveFront, 'groove back': s.grooveBack, 'groove bottom radius': s.grooveBottomRadius });
    const width = g.model.width;
    const inside = !!s.machineInside;
    if (!(s.grooveFront > s.grooveBack)) {
        throw new Error('The groove\'s front wall must be in front of its back wall');
    }
    if (s.grooveFront - s.grooveBack < width - 1e-9) {
        throw new Error(`The groove is narrower than the grooving insert (${Number(width.toFixed(4))} mm)`);
    }
    if (s.grooveBottomRadius < 0) {
        throw new Error('The groove\'s floor cannot be below the centre line');
    }
    if (inside ? !(s.grooveBottomRadius > s.startRadius) : !(s.grooveBottomRadius < s.startRadius)) {
        throw new Error(inside ? 'Inside, the groove\'s floor must be further out than the start radius' : 'The groove\'s floor must be below the start radius');
    }
    if (inside && s.grooveBottomRadius >= stock.diameter / 2) {
        throw new Error('The groove\'s floor is outside the stock');
    }
    if (s.grooveFront > stock.zFront + 1e-9 || s.grooveBack < stock.zBack - 1e-9) {
        throw new Error('The groove lies outside the stock');
    }
    if (inside && s.grooveBack < turnHoleBottom(stock) - 1e-6) {
        throw new Error('The groove lies behind the bottom of the hole in the stock');
    }
    if (inside) {
        g.rapid({ z: frontOf(stock, s, s.grooveFront), x: g.safeX });
    }
    // The floor in the working frame.
    const bottom = g.sign * s.grooveBottomRadius;
    const f = s.finishingPasses ? s.maximumStepover : 0;
    if (s.roughingPasses) {
        const a = s.axialStockToLeave + f;
        const floor = bottom + s.radialStockToLeave + f;
        for (const z of turnPlungePositions(s.grooveFront - a - width, s.grooveBack + a, s.maximumGroovingStepover)) {
            plunge(g, s, z, floor);
        }
    }
    if (s.finishingPasses) {
        const a = s.axialStockToLeave;
        const floor = bottom + s.radialStockToLeave;
        const z0 = s.grooveFront - a - width;
        const z1 = s.grooveBack + a;
        if (z0 <= z1 + 1e-9) {
            plunge(g, s, (z0 + z1) / 2, floor);
        } else {
            finishPass(g, [{ z: z0, x: floor }, { z: z1, x: floor }]);
        }
    }
    if (inside) {
        g.rapid({ z: frontOf(stock, s, s.grooveFront), x: g.safeX });
    }
    return g.w.done();
}

/** Z ranges [back, front] where the profiling tool cannot reach the profile (by more than `threshold`). */
export function turnUndercuts(profile: TurnPoint[], profilingTool: TurnToolModel, threshold: number, tolerance = 0.0001): [number, number][] {
    const reach = reachableProfile(profile, profilingTool, tolerance);
    const z0 = profile[0].z;
    const z1 = profile[profile.length - 1].z;
    const zs = new Set<number>([...reach.map((p) => p.z), ...profile.map((p) => p.z)]);
    const step = Math.min(0.01, (z0 - z1) / 100);
    for (let z = z0; z > z1; z -= step) {
        zs.add(z);
    }
    const sorted = [...zs].filter((z) => z <= z0 && z >= z1).sort((a, b) => b - a);
    const out: [number, number][] = [];
    let open: number | null = null;
    let prev = z0;
    for (const z of sorted) {
        // At a step each side is compared with the same side.
        const front = turnPathAt(reach, z, 'front') - turnPathAt(profile, z, 'front');
        const back = turnPathAt(reach, z, 'back') - turnPathAt(profile, z, 'back');
        if (open === null && back > threshold) {
            open = front > threshold ? prev : z;
        } else if (open !== null && back <= threshold) {
            out.push([z, open]);
            open = null;
        }
        prev = z;
    }
    if (open !== null) {
        out.push([z1, open]);
    }
    return out;
}

export function turnProfileGrooveToolpath(tool: CamTool, stock: TurnStock, profile: TurnProfile, profilingTool: CamTool,
    s: TurnProfileGrooveSettings): TurnPath {
    const g = start(tool, stock, s);
    const inside = !!s.machineInside;
    const prof = requireTurnTool(profilingTool, inside ? ['boring'] : ['general'], 'Profile grooving: the profiling tool', s.toolClearanceAngleBack);
    // The working frame: the bore mirrored inside.
    const outer = inside ? turnBoreProfile(profile, stock).points.map((p) => ({ z: p.z, x: -p.x })) : profile.outer;
    const floor = inside ? -stock.diameter / 2 : 0;
    if (outer.some((p) => p.z > stock.zFront + 1e-9 || p.z < stock.zBack - 1e-9)) {
        throw new Error('The profile reaches outside the stock');
    }
    if (outer.some((p) => p.x > g.start + 1e-9)) {
        throw new Error(inside ? 'The bore reaches inside the start radius' : 'The part reaches above the start radius');
    }
    const regions = turnUndercuts(outer, prof, Math.max(5 * s.tolerance, 0.005));
    if (!regions.length) {
        throw new Error(inside ? 'The bore has no undercut the boring tool leaves: there is nothing to groove'
            : 'The profile has no undercut the profiling tool leaves: there is nothing to groove');
    }
    const shape = turnShape(g.model);
    const width = g.model.width;
    const f = s.finishingPasses ? s.maximumStepover : 0;
    const rough = turnTipPath(outer, shape, { radial: s.radialStockToLeave + f, axial: s.axialStockToLeave + f }, { tolerance: s.tolerance, floor });
    const fine = turnTipPath(outer, shape, { radial: s.radialStockToLeave, axial: s.axialStockToLeave }, { tolerance: s.tolerance, floor });
    if (inside) {
        g.rapid({ z: frontOf(stock, s, outer[0].z), x: g.safeX });
    }
    for (const [back, front] of regions) {
        // The tool's front side at the region's front, its back side at the region's back.
        const z0 = front - width;
        const z1 = back;
        if (s.roughingPasses) {
            for (const z of turnPlungePositions(front - width, back, s.maximumGroovingStepover)) {
                plunge(g, s, z, turnPathAt(rough, z, 'max'));
            }
        }
        if (s.finishingPasses) {
            if (z0 - z1 <= 1e-9) {
                plunge(g, s, (z0 + z1) / 2, turnPathAt(fine, (z0 + z1) / 2, 'max'));
                continue;
            }
            const floorPath: TurnPoint[] = [{ z: z0, x: turnPathAt(fine, z0, 'back') }];
            for (const p of fine) {
                if (p.z < z0 - 1e-12 && p.z > z1 + 1e-12) {
                    floorPath.push(p);
                }
            }
            floorPath.push({ z: z1, x: turnPathAt(fine, z1, 'front') });
            finishPass(g, floorPath);
        }
    }
    if (inside) {
        g.rapid({ z: frontOf(stock, s, outer[0].z), x: g.safeX });
    }
    return g.w.done();
}
