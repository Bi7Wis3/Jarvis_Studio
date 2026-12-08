// Turning Part: parting off with a grooving (parting) insert, plunging in X at the part's back face.

import type { CamTool } from './tools';
import {
    requireFinite, requireTurnTool, turnHoleAt, turnRates, turnSpeed, turnSpeedProblem, turnWriter,
    type TurnMachine, type TurnPath, type TurnSpeed, type TurnStock,
} from './turning';

export interface TurnPartSettings {
    speed: TurnSpeed;
    /** Z of the part's back face: the insert's front side ends there (plus the stock to leave). */
    partZ: number;
    /** Left on the part's back face. Default 0. */
    axialStockToLeave: number;
    /** Default false. */
    usePecking: boolean;
    /** Default 1 mm. */
    peckingDepth: number;
    /** How far the tool backs out between pecks. Default 0.2 mm. */
    peckingRetract: number;
    /**
     * How far past the centre line the tip goes, so the corner on the part's side cuts through. Default the corner
     * radius plus 0.1 mm, at most half the insert width.
     */
    passOver: number;
    /** Below this radius the reduced feed is used. Default 1 mm (0: never). */
    reducedFeedRadius: number;
    /** mm/rev (mm/min without feed per revolution). Default 0.015. */
    reducedFeedratePerRevolution: number;
    reducedFeedrate: number;
    /**
     * A lower spindle speed below the reduced feed radius (0: keep the speed). The tool backs out by the pecking
     * retract to change it, so the speed never changes inside a cut.
     */
    reducedSpindleSpeed: number;
    /** Clearance over the stock for rapids. Default 1 mm. */
    safeDistance: number;
}

export function newTurnPartSettings(tool: CamTool, stock: TurnStock, machine: TurnMachine, partZ: number): TurnPartSettings {
    const model = requireTurnTool(tool, ['grooving'], 'Parting');
    const speed = turnSpeed(tool, machine, 0.03);
    speed.spindleSpeed = Math.min(speed.spindleSpeed, Math.max(machine.minRpm, 600));
    for (const k of ['cuttingFeedrate', 'leadInFeedrate', 'leadOutFeedrate'] as const) {
        speed[k] = speed[`${k}PerRevolution`] * speed.spindleSpeed;
    }
    return {
        speed, partZ, axialStockToLeave: 0, usePecking: false, peckingDepth: 1, peckingRetract: 0.2,
        passOver: Math.min(model.noseRadius + 0.1, model.width / 2),
        reducedFeedRadius: Math.min(1, stock.diameter / 2), reducedFeedratePerRevolution: 0.015, reducedFeedrate: 0.015 * speed.spindleSpeed,
        reducedSpindleSpeed: 0, safeDistance: 1,
    };
}

export function turnPartToolpath(tool: CamTool, stock: TurnStock, s: TurnPartSettings): TurnPath {
    const model = requireTurnTool(tool, ['grooving'], 'Parting');
    const problem = turnSpeedProblem(s.speed);
    if (problem) {
        throw new Error(problem);
    }
    requireFinite({ 'part Z': s.partZ, 'pass-over': s.passOver, 'reduced feed radius': s.reducedFeedRadius });
    if (!(s.axialStockToLeave >= 0)) {
        throw new Error('The stock to leave must be 0 or more');
    }
    if (s.passOver < 0) {
        throw new Error('The pass-over must be 0 or more');
    }
    if (s.passOver > model.width / 2 + 1e-9) {
        throw new Error(`The tip may go past the centre by at most half the insert width (${Number((model.width / 2).toFixed(4))} mm)`);
    }
    if (s.usePecking && !(s.peckingDepth > 0 && s.peckingRetract > 0)) {
        throw new Error('The pecking depth and retract must be more than 0');
    }
    if (!(s.safeDistance > 0)) {
        throw new Error('The safe distance must be more than 0');
    }
    const z = s.partZ - s.axialStockToLeave - model.width;
    if (z < stock.zBack - 1e-9 || s.partZ > stock.zFront + 1e-9) {
        throw new Error('The parting cut lies outside the stock');
    }
    const top = stock.diameter / 2;
    // A blind hole helps only when the whole cut lies within it.
    const hole = Math.min(turnHoleAt(stock, z), turnHoleAt(stock, s.partZ));
    const inner = hole > 0 ? hole - s.passOver : -s.passOver;
    const reducedAt = s.reducedFeedRadius > 0 ? Math.min(s.reducedFeedRadius, top) : -Infinity;
    const reducedFeed = s.speed.useFeedPerRevolution ? s.reducedFeedratePerRevolution : s.reducedFeedrate;
    if (reducedAt > inner && !(reducedFeed > 0)) {
        throw new Error('The reduced feedrate must be more than 0');
    }
    if (s.reducedSpindleSpeed < 0 || s.reducedSpindleSpeed > s.speed.maximumSpindleSpeed) {
        throw new Error(`The reduced spindle speed must be 0 to ${s.speed.maximumSpindleSpeed} rpm`);
    }
    const rates = turnRates(s.speed, 2 * top);
    const slowSpeed = s.reducedSpindleSpeed > 0 && reducedAt > inner;
    // Without a speed change the reduced feed is worked out at the speed in force.
    const slow = turnRates({ ...s.speed, useConstantSurfaceSpeed: false, spindleSpeed: slowSpeed ? s.reducedSpindleSpeed : rates.rpm },
        2 * Math.max(reducedAt, 0), reducedFeed);
    const safeX = top + s.safeDistance;
    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    w.speed(rates.rpm);
    w.rapid({ z: Math.max(stock.zFront, s.partZ) + s.safeDistance, x: safeX });
    w.rapid({ z, x: safeX });

    // Depths to stop at: pecks, the reduced feed radius, the end.
    const stops: number[] = [];
    if (s.usePecking) {
        for (let x = top - s.peckingDepth; x > inner + 1e-9; x -= s.peckingDepth) {
            stops.push(x);
        }
    }
    if (reducedAt > inner + 1e-9) {
        stops.push(reducedAt);
    }
    stops.push(inner);
    const depths = [...new Set(stops.map((x) => Number(x.toFixed(9))))].sort((a, b) => b - a);
    let changed = false;
    for (const x of depths) {
        if (slowSpeed && !changed && x < reducedAt - 1e-9) {
            // Back out to change the speed, then carry on.
            const here = w.at()!;
            if (here.x <= reducedAt + 1e-9) {
                w.rapid({ z, x: here.x + s.peckingRetract });
            }
            w.speed(slow.rpm);
            changed = true;
            w.feed('plunge', { z, x: Math.min(here.x, reducedAt) }, slow.cutting);
        }
        if (w.at()!.x > reducedAt + 1e-9 && x < reducedAt - 1e-9) {
            w.feed('plunge', { z, x: reducedAt }, rates.cutting);
        }
        w.feed('plunge', { z, x }, w.at()!.x <= reducedAt + 1e-9 ? slow.cutting : rates.cutting);
        if (s.usePecking && x > inner + 1e-9) {
            w.rapid({ z, x: x + s.peckingRetract });
        }
    }
    w.rapid({ z, x: safeX });
    return w.done();
}
