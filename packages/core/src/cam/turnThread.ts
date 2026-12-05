// Turning Thread: every pass written out as a spindle-synchronised G33 move (the lathe has no threading cycle).
// Each pass: rapid to its start in the air in front of the thread, rapid in to depth, G33 to the end, rapid out
// in X, rapid back in Z. One spindle speed throughout, so the passes stay in phase.

import type { CamTool } from './tools';
import {
    requireFinite, requireTurnTool, turnSpeed, turnSpeedProblem, turnWriter,
    type TurnMachine, type TurnPath, type TurnSpeed,
} from './turning';

export const TURN_INFEED_MODES = ['constant area', 'constant infeed'] as const;

export interface TurnThreadSettings {
    /** Only the spindle speed is used: threading never changes speed. */
    speed: TurnSpeed;
    /** Default false: an outside thread. */
    machineInside: boolean;
    /** Only 'right' is made (cut towards the chuck with the spindle as set). */
    threadingHand: 'right' | 'left';
    /** Crest diameter: the major diameter outside, the minor (bore) diameter inside. */
    threadDiameter: number;
    /** Z where the thread starts (its front end) and ends (towards the chuck). */
    threadStart: number;
    threadEnd: number;
    /** mm. Default the insert's pitch, or 1. */
    threadPitch: number;
    /** Radial depth from the crest to the tip. Default 0.6134 x pitch outside, 0.5413 x pitch inside (ISO metric). */
    threadDepth: number;
    /** Multi-start threads: each start is one pitch on; the G33 lead is pitch x starts. Default 1. */
    numberOfThreads: number;
    /** Default 'constant area': each pass removes the same area, depth_i = depth x sqrt(i / n). */
    infeedMode: typeof TURN_INFEED_MODES[number];
    /** Passes (0: as many as the first cut depth needs). Default 0. */
    numberOfStepdowns: number;
    /** Depth of the first pass when the number of passes is not given. Default 0.1 mm. */
    firstCutDepth: number;
    /** Degrees from radial: the tool also moves towards the chuck by depth x tan(angle). Default 29.5; 0 = radial. */
    infeedAngle: number;
    /** Spring passes at the final depth. Default on, 1. */
    repeatFinishingPass: boolean;
    springPasses: number;
    /** Air in front of the thread for the axis to come up to speed. Default 2 x pitch, at least 2 mm. */
    leadIn: number;
    /** X clearance from the crest for the rapids. Default 1 mm. */
    safeDistance: number;
}

export function newTurnThreadSettings(tool: CamTool, machine: TurnMachine, thread: { threadDiameter: number; threadStart: number; threadEnd: number }): TurnThreadSettings {
    const model = requireTurnTool(tool, ['threading'], 'Threading');
    const pitch = Number(tool.insert['thread-pitch']) > 0 ? Number(tool.insert['thread-pitch']) * (tool.unit === 'inches' ? 25.4 : 1) : 1;
    const speed = turnSpeed(tool, machine);
    // Threading is gentler still: at most 600 rpm to start with.
    speed.spindleSpeed = Math.max(machine.minRpm, Math.min(speed.spindleSpeed, 600));
    return {
        speed, machineInside: model.inside, threadingHand: 'right', ...thread,
        threadPitch: pitch, threadDepth: (model.inside ? 0.5413 : 0.6134) * pitch, numberOfThreads: 1,
        infeedMode: 'constant area', numberOfStepdowns: 0, firstCutDepth: 0.1, infeedAngle: 29.5,
        repeatFinishingPass: true, springPasses: 1, leadIn: Math.max(2 * pitch, 2), safeDistance: 1,
    };
}

/** The radial depth of each pass (spring passes not included). */
export function turnThreadDepths(s: Pick<TurnThreadSettings, 'threadDepth' | 'infeedMode' | 'numberOfStepdowns' | 'firstCutDepth'>): number[] {
    const d = s.threadDepth;
    let n = Math.round(s.numberOfStepdowns);
    if (!(n >= 1)) {
        if (!(s.firstCutDepth > 0)) {
            throw new Error('Give the number of passes or a first cut depth of more than 0');
        }
        n = s.infeedMode === 'constant area' ? Math.ceil((d / s.firstCutDepth) ** 2 - 1e-9) : Math.ceil(d / s.firstCutDepth - 1e-9);
    }
    if (n > 1000) {
        throw new Error('The thread takes more than 1000 passes: give a deeper first cut');
    }
    return Array.from({ length: n }, (_, i) => s.infeedMode === 'constant area' ? d * Math.sqrt((i + 1) / n) : d * (i + 1) / n);
}

export interface TurnThreadPass {
    /** Radial depth below the crest. */
    depth: number;
    /** Tip Z where the G33 move starts (the flank infeed and the start offset included). */
    startZ: number;
    /** Which start of a multi-start thread. */
    start: number;
    spring: boolean;
}

export function turnThreadPasses(s: TurnThreadSettings): TurnThreadPass[] {
    const depths = turnThreadDepths(s);
    const springs = s.repeatFinishingPass ? Math.max(0, Math.round(s.springPasses)) : 0;
    const tan = Math.tan(s.infeedAngle * Math.PI / 180);
    const starts = Math.max(1, Math.round(s.numberOfThreads));
    const out: TurnThreadPass[] = [];
    for (let k = 0; k < starts; k++) {
        const all = [...depths.map((d) => ({ d, spring: false })), ...Array.from({ length: springs }, () => ({ d: depths[depths.length - 1], spring: true }))];
        for (const { d, spring } of all) {
            out.push({ depth: d, startZ: s.threadStart + s.leadIn + k * s.threadPitch - d * tan, start: k, spring });
        }
    }
    return out;
}

export function turnThreadToolpath(tool: CamTool, s: TurnThreadSettings): TurnPath {
    const model = requireTurnTool(tool, ['threading'], 'Threading');
    if (s.threadingHand !== 'right') {
        throw new Error('Only right-handed threads are made so far');
    }
    if (s.machineInside !== model.inside) {
        throw new Error(s.machineInside ? 'An inside thread needs an internal threading insert' : 'This insert is for inside threads: tick Machine inside');
    }
    requireFinite({ 'thread diameter': s.threadDiameter, 'thread start': s.threadStart, 'thread end': s.threadEnd, 'infeed angle': s.infeedAngle });
    if (!(s.threadPitch > 0)) {
        throw new Error('The thread pitch must be more than 0');
    }
    if (!(s.threadDepth > 0)) {
        throw new Error('The thread depth must be more than 0');
    }
    if (!(s.threadDiameter > 0)) {
        throw new Error('The thread diameter must be more than 0');
    }
    if (!s.machineInside && s.threadDepth >= s.threadDiameter / 2) {
        throw new Error('The thread is deeper than the radius');
    }
    if (!(s.threadEnd < s.threadStart)) {
        throw new Error('The thread must run from its start towards the chuck: its end Z must be below its start Z');
    }
    if (!(s.infeedAngle >= 0) || s.infeedAngle > model.threadAngle / 2 + 1e-9) {
        throw new Error(`The infeed angle must be 0 to ${model.threadAngle / 2} degrees (half the thread angle)`);
    }
    if (!(s.leadIn > 0)) {
        throw new Error('The lead-in must be more than 0');
    }
    if (!(s.safeDistance > 0)) {
        throw new Error('The safe distance must be more than 0');
    }
    const speed = { ...s.speed, useConstantSurfaceSpeed: false };
    const problem = turnSpeedProblem(speed);
    if (problem) {
        throw new Error(problem);
    }
    const starts = Math.max(1, Math.round(s.numberOfThreads));
    const lead = s.threadPitch * starts;
    const crest = s.threadDiameter / 2;
    const side = s.machineInside ? 1 : -1;
    const safeX = s.machineInside ? Math.max(crest - s.safeDistance, 0) : crest + s.safeDistance;
    const passes = turnThreadPasses(s);
    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    w.speed(speed.spindleSpeed);
    w.rapid({ z: passes[0].startZ, x: safeX });
    for (const p of passes) {
        const x = crest + side * p.depth;
        w.rapid({ z: p.startZ, x: safeX });
        w.rapid({ z: p.startZ, x });
        w.thread({ z: s.threadEnd, x }, lead);
        w.rapid({ z: s.threadEnd, x: safeX });
    }
    w.rapid({ z: s.threadStart + s.leadIn, x: safeX });
    return w.done();
}
