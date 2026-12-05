// Turning Single Groove and Turning Profile Groove: plunges side by side with a grooving insert, then a finishing
// pass down one wall, along the floor and up the other. Outside grooves only.

import type { CamTool } from './tools';
import { reachableProfile, turnPathAt, turnShape, turnTipPath } from './turnEnvelope';
import {
    requireFinite, requireTurnTool, turnRates, turnSpeed, turnSpeedProblem, turnWriter,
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
    /** No material above this radius: plunges feed from here (plus the safe distance). Default the stock radius. */
    startRadius: number;
}

export interface TurnSingleGrooveSettings extends TurnGrooveSettings {
    /** Z of the groove's front wall. */
    grooveFront: number;
    /** Z of its back wall (towards the chuck). */
    grooveBack: number;
    /** Radius of its floor. */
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
        radialStockToLeave: 0, axialStockToLeave: 0, safeDistance: 1, startRadius: stock.diameter / 2,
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
    safeX: number;
}

function start(tool: CamTool, s: TurnGrooveSettings): Groover {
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
    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    const rough = turnRates(s.speed, 2 * s.startRadius);
    const finish = turnRates(s.speed, 2 * s.startRadius, finishFeed);
    w.speed(rough.rpm);
    return { model, w, rough, finish, safeX: s.startRadius + s.safeDistance };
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
    const { w, rough, safeX } = g;
    w.rapid({ z, x: safeX });
    if (bottom >= s.startRadius - 1e-9) {
        return;
    }
    if (s.usePecking) {
        let x = s.startRadius;
        while (x - s.peckingDepth > bottom + 1e-9) {
            x -= s.peckingDepth;
            w.feed('plunge', { z, x }, rough.cutting);
            w.rapid({ z, x: x + s.peckingRetract });
        }
    }
    w.feed('plunge', { z, x: bottom }, rough.cutting);
    w.rapid({ z, x: safeX });
}

/** Down at z0, along `floor` (front to back), up at z1. */
function finishPass(g: Groover, s: TurnGrooveSettings, floor: TurnPoint[]) {
    const { w, finish, safeX } = g;
    const first = floor[0];
    const last = floor[floor.length - 1];
    w.rapid({ z: first.z, x: safeX });
    w.feed('plunge', first, finish.cutting);
    for (let i = 1; i < floor.length; i++) {
        w.feed('cut', floor[i], finish.cutting);
    }
    w.feed('cut', { z: last.z, x: Math.max(last.x, s.startRadius) }, finish.cutting);
    w.rapid({ z: last.z, x: safeX });
}

export function turnSingleGrooveToolpath(tool: CamTool, stock: TurnStock, s: TurnSingleGrooveSettings): TurnPath {
    const g = start(tool, s);
    requireFinite({ 'groove front': s.grooveFront, 'groove back': s.grooveBack, 'groove bottom radius': s.grooveBottomRadius });
    const width = g.model.width;
    if (!(s.grooveFront > s.grooveBack)) {
        throw new Error('The groove\'s front wall must be in front of its back wall');
    }
    if (s.grooveFront - s.grooveBack < width - 1e-9) {
        throw new Error(`The groove is narrower than the grooving insert (${Number(width.toFixed(4))} mm)`);
    }
    if (s.grooveBottomRadius < 0) {
        throw new Error('The groove\'s floor cannot be below the centre line');
    }
    if (!(s.grooveBottomRadius < s.startRadius)) {
        throw new Error('The groove\'s floor must be below the start radius');
    }
    if (s.grooveFront > stock.zFront + 1e-9 || s.grooveBack < stock.zBack - 1e-9) {
        throw new Error('The groove lies outside the stock');
    }
    const f = s.finishingPasses ? s.maximumStepover : 0;
    if (s.roughingPasses) {
        const a = s.axialStockToLeave + f;
        const floor = s.grooveBottomRadius + s.radialStockToLeave + f;
        for (const z of turnPlungePositions(s.grooveFront - a - width, s.grooveBack + a, s.maximumGroovingStepover)) {
            plunge(g, s, z, floor);
        }
    }
    if (s.finishingPasses) {
        const a = s.axialStockToLeave;
        const floor = s.grooveBottomRadius + s.radialStockToLeave;
        const z0 = s.grooveFront - a - width;
        const z1 = s.grooveBack + a;
        if (z0 <= z1 + 1e-9) {
            plunge(g, s, (z0 + z1) / 2, floor);
        } else {
            finishPass(g, s, [{ z: z0, x: floor }, { z: z1, x: floor }]);
        }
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
    const g = start(tool, s);
    const prof = requireTurnTool(profilingTool, ['general'], 'Profile grooving: the profiling tool', s.toolClearanceAngleBack);
    const outer = profile.outer;
    if (outer.some((p) => p.z > stock.zFront + 1e-9 || p.z < stock.zBack - 1e-9)) {
        throw new Error('The profile reaches outside the stock');
    }
    if (outer.some((p) => p.x > s.startRadius + 1e-9)) {
        throw new Error('The part reaches above the start radius');
    }
    const regions = turnUndercuts(outer, prof, Math.max(5 * s.tolerance, 0.005));
    if (!regions.length) {
        throw new Error('The profile has no undercut the profiling tool leaves: there is nothing to groove');
    }
    const shape = turnShape(g.model);
    const width = g.model.width;
    const f = s.finishingPasses ? s.maximumStepover : 0;
    const rough = turnTipPath(outer, shape, { radial: s.radialStockToLeave + f, axial: s.axialStockToLeave + f }, { tolerance: s.tolerance });
    const fine = turnTipPath(outer, shape, { radial: s.radialStockToLeave, axial: s.axialStockToLeave }, { tolerance: s.tolerance });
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
            const floor: TurnPoint[] = [{ z: z0, x: turnPathAt(fine, z0, 'back') }];
            for (const p of fine) {
                if (p.z < z0 - 1e-12 && p.z > z1 + 1e-12) {
                    floor.push(p);
                }
            }
            floor.push({ z: z1, x: turnPathAt(fine, z1, 'front') });
            finishPass(g, s, floor);
        }
    }
    return g.w.done();
}
