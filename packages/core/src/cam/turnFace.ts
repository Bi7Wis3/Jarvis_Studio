// Turning Face: passes across the front from outside in to the centre, one stepover deeper in Z each time.

import type { CamTool } from './tools';
import {
    requireFinite, requireTurnTool, turnHoleRadius, turnRates, turnSpeed, turnSpeedProblem, turnWriter, TURN_FINISH_FEED,
    type TurnMachine, type TurnPath, type TurnSpeed, type TurnStock,
} from './turning';

export interface TurnFaceSettings {
    speed: TurnSpeed;
    /** Z of the finished front face. Default 0 (the part's front). */
    faceZ: number;
    /** Facing starts this far in front of the stock's front. Default 0. */
    frontsideStockOffset: number;
    /** Left on the face. Default 0. */
    axialStockToLeave: number;
    /** Default true; off: one pass straight to the face. */
    multiplePasses: boolean;
    /** Z per roughing pass. Default 0.25 mm. */
    stepover: number;
    /** At least this many roughing passes (0: as many as the stepover needs). Default 0. */
    numberOfStepovers: number;
    /** Default false. */
    finishingPasses: boolean;
    /** Z per finishing pass. Default 0.1 mm. */
    finishingStepover: number;
    multipleFinishingPasses: boolean;
    numberOfFinishingPasses: number;
    /** mm/rev (mm/min without feed per revolution). Default 0.04. */
    finishingFeedratePerRevolution: number;
    finishingFeedrate: number;
    /**
     * X each pass ends at. Default minus the nose radius: the nose's front point then reaches the centre line.
     * It may not go further past the centre than the nose radius.
     */
    innerRadius: number;
    /** X each pass starts from (before the safe distance). Default the stock's radius. */
    outerRadius: number;
    /** Clearance over the stock for rapids. Default 1 mm. */
    safeDistance: number;
    /** How far the tool backs off the face in Z before going back out. Default 0.5 mm. */
    retractDistance: number;
}

export function newTurnFaceSettings(tool: CamTool, stock: TurnStock, machine: TurnMachine): TurnFaceSettings {
    const model = requireTurnTool(tool, ['general'], 'Facing');
    const speed = turnSpeed(tool, machine);
    return {
        speed, faceZ: 0, frontsideStockOffset: 0, axialStockToLeave: 0,
        multiplePasses: true, stepover: 0.25, numberOfStepovers: 0,
        finishingPasses: false, finishingStepover: 0.1, multipleFinishingPasses: false, numberOfFinishingPasses: 1,
        finishingFeedratePerRevolution: TURN_FINISH_FEED, finishingFeedrate: TURN_FINISH_FEED * speed.spindleSpeed,
        // A tube is faced down to just inside its hole.
        innerRadius: turnHoleRadius(stock) > 0 ? Math.max(turnHoleRadius(stock) - 0.5, -model.noseRadius) : -model.noseRadius, outerRadius: stock.diameter / 2, safeDistance: 1, retractDistance: 0.5,
    };
}

/** The Z of each pass, front to back, the last one the face plus the stock to leave. */
export function turnFaceLevels(start: number, target: number, s: TurnFaceSettings): { z: number; finishing: boolean }[] {
    const total = start - target;
    if (total <= 1e-9) {
        return [{ z: target, finishing: s.finishingPasses }];
    }
    const finishCount = s.finishingPasses ? Math.max(1, Math.round(s.multipleFinishingPasses ? s.numberOfFinishingPasses : 1)) : 0;
    if (finishCount && !(s.finishingStepover > 0)) {
        throw new Error('The finishing stepover must be more than 0');
    }
    const finishTotal = Math.min(total, finishCount * s.finishingStepover);
    const rough = total - finishTotal;
    const levels: { z: number; finishing: boolean }[] = [];
    if (rough > 1e-9) {
        let count = 1;
        if (s.multiplePasses) {
            if (!(s.stepover > 0)) {
                throw new Error('The stepover must be more than 0');
            }
            count = Math.max(Math.round(s.numberOfStepovers) || 0, Math.ceil(rough / s.stepover - 1e-9));
        }
        if (count > 10000) {
            throw new Error('The stepover gives more than 10000 passes');
        }
        for (let i = 1; i <= count; i++) {
            levels.push({ z: start - rough * i / count, finishing: false });
        }
    }
    for (let i = 1; i <= finishCount; i++) {
        levels.push({ z: start - rough - finishTotal * i / finishCount, finishing: true });
    }
    levels[levels.length - 1].z = target;
    return levels;
}

export function turnFaceToolpath(tool: CamTool, stock: TurnStock, s: TurnFaceSettings): TurnPath {
    const model = requireTurnTool(tool, ['general'], 'Facing');
    if (model.hand === 'L') {
        throw new Error('A left hand tool faces from the other side: use a right hand or neutral tool');
    }
    const problem = turnSpeedProblem(s.speed);
    if (problem) {
        throw new Error(problem);
    }
    requireFinite({ 'face Z': s.faceZ, 'inner radius': s.innerRadius, 'outer radius': s.outerRadius });
    if (!(s.axialStockToLeave >= 0) || !(s.frontsideStockOffset >= 0)) {
        throw new Error('The stock to leave and the front stock offset must be 0 or more');
    }
    if (!(s.safeDistance > 0) || !(s.retractDistance > 0)) {
        throw new Error('The safe distance and the retract distance must be more than 0');
    }
    if (s.innerRadius < -model.noseRadius - 1e-9) {
        throw new Error(`Facing can go past the centre by at most the nose radius (${model.noseRadius} mm)`);
    }
    if (!(s.outerRadius > s.innerRadius)) {
        throw new Error('The outer radius must be more than the inner radius');
    }
    const finishFeed = s.speed.useFeedPerRevolution ? s.finishingFeedratePerRevolution : s.finishingFeedrate;
    if (s.finishingPasses && !(finishFeed > 0)) {
        throw new Error('The finishing feedrate must be more than 0');
    }
    const start = stock.zFront + s.frontsideStockOffset;
    const target = s.faceZ + s.axialStockToLeave;
    const levels = turnFaceLevels(start, target, s);
    const safeX = s.outerRadius + s.safeDistance;
    const home = { z: Math.max(start, target) + s.safeDistance, x: safeX };
    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    // The cut reaches the full outer diameter, so the speed suits that.
    const rough = turnRates(s.speed, 2 * s.outerRadius);
    const finish = turnRates(s.speed, 2 * s.outerRadius, finishFeed);
    w.speed(rough.rpm);
    w.rapid(home);
    for (const level of levels) {
        w.rapid({ z: level.z, x: safeX });
        w.feed('cut', { z: level.z, x: s.innerRadius }, level.finishing ? finish.cutting : rough.cutting);
        w.rapid({ z: level.z + s.retractDistance, x: s.innerRadius });
        w.rapid({ z: level.z + s.retractDistance, x: safeX });
    }
    w.rapid(home);
    return w.done();
}
