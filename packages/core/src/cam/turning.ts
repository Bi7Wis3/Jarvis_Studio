// Turning (lathe) toolpaths: shared types, the tool model, speeds and feeds, the move writer.
//
// Lathe frame: Z along the spindle, positive away from the chuck; X the cross slide, positive away from the work,
// written as a RADIUS with X0 on the spindle centre line. A point is { z, x }. There is no Y.
//
// The programmed point (the point every turning path in the turn*.ts files refers to, and the point the lathe post
// writes) is the tool's theoretical tip:
// - X is the nose's lowest point for an outside tool (its highest point for an inside tool);
// - Z is the nose's chuck-side (-Z) tangent point; for a grooving or parting insert that is its chuck-side corner.
// With nose radius r, the nose centre is at (z + r, x + r) outside and (z + r, x - r) inside. Touching the tool on
// a turned diameter and on a faced front sets exactly this point, so tools are set up that way. Nose-radius
// compensation is in the paths themselves: the controller has none.

import { unitScale } from './job';
import type { Move, Toolpath } from './toolpath';
import { isTurning, num, str, type CamTool } from './tools';

export interface TurnPoint {
    z: number;
    /** Radius. */
    x: number;
}

/** The bar in the chuck. Z of its faces in the job's frame (Z0 on the part's front face by default). */
export interface TurnStock {
    /** Along Z: zFront - zBack. */
    length: number;
    diameter: number;
    /** Z of the stock's front face: the material left on the part's front for facing. */
    zFront: number;
    zBack: number;
    /** A tube or a pre-drilled bar. */
    innerDiameter?: number;
    /** How deep the hole goes from the stock's front face, taken flat-bottomed; absent: right through. */
    holeDepth?: number;
}

/** A bar of a diameter and length whose front sticks out `frontStock` past the part's front face at Z0. */
export function turnStock(diameter: number, length: number, frontStock = 0, innerDiameter?: number, holeDepth?: number): TurnStock {
    if (!(diameter > 0) || !(length > 0)) {
        throw new Error('The stock needs a diameter and a length of more than 0');
    }
    if (innerDiameter !== undefined && !(innerDiameter >= 0 && innerDiameter < diameter)) {
        throw new Error('The stock\'s inner diameter must be 0 or more and smaller than its outer diameter');
    }
    if (holeDepth !== undefined && !(holeDepth >= 0)) {
        throw new Error('The hole depth must be 0 or more');
    }
    const deep = innerDiameter && holeDepth && holeDepth < length ? { holeDepth } : {};
    return { length, diameter, zFront: frontStock, zBack: frontStock - length, ...(innerDiameter ? { innerDiameter, ...deep } : {}) };
}

/** Radius of the stock's hole (0 for a solid bar). */
export const turnHoleRadius = (stock: TurnStock): number => (stock.innerDiameter ?? 0) / 2;

/** Z of the bottom of the stock's hole: -Infinity when it goes right through (or there is none). */
export const turnHoleBottom = (stock: TurnStock): number =>
    stock.innerDiameter && stock.holeDepth ? stock.zFront - stock.holeDepth : -Infinity;

/** Radius of the stock's hole at a Z: 0 behind its bottom. */
export const turnHoleAt = (stock: TurnStock, z: number): number => z >= turnHoleBottom(stock) - 1e-9 ? turnHoleRadius(stock) : 0;

/** The bar's half section (z, radius), a closed outline: the hole cut out of it. */
export function turnStockSection(stock: TurnStock): TurnPoint[] {
    const r = stock.diameter / 2;
    const h = turnHoleRadius(stock);
    const bottom = Math.max(turnHoleBottom(stock), stock.zBack);
    if (!(h > 0)) {
        return [{ z: stock.zFront, x: 0 }, { z: stock.zFront, x: r }, { z: stock.zBack, x: r }, { z: stock.zBack, x: 0 }];
    }
    const out = [{ z: stock.zFront, x: h }, { z: stock.zFront, x: r }, { z: stock.zBack, x: r }];
    if (bottom > stock.zBack) {
        out.push({ z: stock.zBack, x: 0 }, { z: bottom, x: 0 });
    }
    out.push({ z: bottom, x: h });
    return out;
}

/**
 * Why a bar for inside work (a boring bar, an inside grooving or threading bar) cannot go into a hole of `hole`
 * radius, or null. The holder's cutting width is taken as the bar's size across from the insert's tip: with the tip
 * held `clearance` off the wall as it comes in and goes out, its far side must stay clear of the other side.
 * A tool with no cutting width given is not checked.
 */
export function turnBarProblem(tool: CamTool, hole: number, clearance: number): string | null {
    const across = num(tool.turningHolder, 'cutting-width') * unitScale(tool);
    if (!(across > 0)) {
        return null;
    }
    const need = across + clearance;
    if (need >= 2 * hole - 1e-9) {
        const f = (v: number) => Number(v.toFixed(4));
        return `The bar does not fit the hole: it is ${f(across)} mm across from the insert's tip (cutting width), so with the ${f(clearance)} mm `
            + `safe distance it comes in by it needs a hole of more than ${f(need)} mm, and the hole is ${f(2 * hole)} mm`;
    }
    return null;
}

/** The finished part's silhouette: x = radius, points from the front (highest Z) to the back. */
export interface TurnProfile {
    outer: TurnPoint[];
    /** The bore, front to back, if the part has one. */
    inner?: TurnPoint[];
}

/** What the lathe can do. Machine settings, never built into the toolpath code. */
export interface TurnMachine {
    maxRpm: number;
    minRpm: number;
    /** Rapid rates in mm/min, for the time estimate only. */
    rapidX?: number;
    rapidZ?: number;
    /** Highest feed in mm/min the axes take; the post warns above it. */
    maxFeed?: number;
    /** Above this spindle speed the threading sync is not trusted; the post warns. */
    maxThreadingRpm?: number;
}

/** Speeds and feeds of one operation (the option names of the Tool tab). */
export interface TurnSpeed {
    /** rpm, also the threading speed. */
    spindleSpeed: number;
    /** M3 when true, M4 otherwise. */
    clockwise: boolean;
    /** Approximated: the speed is changed between passes, never inside a cut. */
    useConstantSurfaceSpeed: boolean;
    /** m/min. */
    surfaceSpeed: number;
    maximumSpindleSpeed: number;
    minimumSpindleSpeed: number;
    useFeedPerRevolution: boolean;
    /** mm/min, when feed per revolution is off. */
    cuttingFeedrate: number;
    /** mm/rev. */
    cuttingFeedratePerRevolution: number;
    leadInFeedrate: number;
    leadInFeedratePerRevolution: number;
    leadOutFeedrate: number;
    leadOutFeedratePerRevolution: number;
    /** 'disabled', 'flood', ... */
    coolant: string;
}

// Modest starting values for a small lathe being rebuilt.
export const TURN_DEFAULT_RPM = 800;
export const TURN_MODEST_RPM = 1200;
export const TURN_ROUGH_FEED = 0.08;
export const TURN_FINISH_FEED = 0.04;

/** Starting speeds from the tool, kept modest: at most 1200 rpm and 0.08 mm/rev, never above the machine. */
export function turnSpeed(tool: CamTool, machine: TurnMachine, feedPerRev = TURN_ROUGH_FEED): TurnSpeed {
    const m = tool.motion;
    const k = unitScale(tool);
    const perRev = m['feed-mode'] !== 'per-minute';
    const toolRpm = num(m, 'spindle-rpm', TURN_DEFAULT_RPM) || TURN_DEFAULT_RPM;
    const rpm = Math.max(machine.minRpm, Math.min(toolRpm, TURN_MODEST_RPM, machine.maxRpm));
    const rev = (key: string) => {
        const v = num(m, key);
        const mmRev = perRev ? v * k : rpm > 0 ? v * k / rpm : 0;
        return mmRev > 0 ? Math.min(mmRev, feedPerRev) : feedPerRev;
    };
    const cutting = rev('cutting-feedrate');
    const leadIn = rev('entry-feedrate');
    const leadOut = rev('exit-feedrate');
    // The tool keeps surface speed in mm/min (or inches/min); here it is m/min.
    const surface = num(m, 'surface-speed') * (tool.unit === 'inches' ? 0.0254 : 0.001);
    return {
        spindleSpeed: rpm, clockwise: m.clockwise !== false,
        useConstantSurfaceSpeed: false, surfaceSpeed: surface > 0 ? Math.min(surface, 100) : 60,
        maximumSpindleSpeed: Math.min(machine.maxRpm, TURN_MODEST_RPM), minimumSpindleSpeed: machine.minRpm,
        useFeedPerRevolution: true,
        cuttingFeedrate: cutting * rpm, cuttingFeedratePerRevolution: cutting,
        leadInFeedrate: leadIn * rpm, leadInFeedratePerRevolution: leadIn,
        leadOutFeedrate: leadOut * rpm, leadOutFeedratePerRevolution: leadOut,
        coolant: tool.coolant || 'disabled',
    };
}

/** mm/rev at a spindle speed, in mm/min. */
export const feedPerMinute = (feedPerRev: number, rpm: number): number => feedPerRev * rpm;

/** The spindle speed for a surface speed (m/min) at a diameter (mm), within the machine's range, whole rpm. */
export function rpmFor(surfaceSpeed: number, diameter: number, maxRpm: number, minRpm = 0): number {
    if (!(maxRpm > 0) || minRpm > maxRpm) {
        throw new Error('The spindle speed range is not valid');
    }
    const rpm = diameter > 0 ? surfaceSpeed * 1000 / (Math.PI * diameter) : maxRpm;
    return Math.round(Math.max(minRpm, Math.min(maxRpm, rpm)));
}

/** Why speeds cannot be used, or null. */
export function turnSpeedProblem(s: TurnSpeed): string | null {
    if (!(s.maximumSpindleSpeed > 0) || s.minimumSpindleSpeed > s.maximumSpindleSpeed) {
        return 'The spindle speed range is not valid';
    }
    if (s.useConstantSurfaceSpeed ? !(s.surfaceSpeed > 0) : !(s.spindleSpeed > 0)) {
        return s.useConstantSurfaceSpeed ? 'The surface speed must be more than 0' : 'The spindle speed must be more than 0';
    }
    if (!s.useConstantSurfaceSpeed && s.spindleSpeed > s.maximumSpindleSpeed + 1e-9) {
        return `The spindle speed is above the maximum of ${s.maximumSpindleSpeed} rpm`;
    }
    const feeds = s.useFeedPerRevolution
        ? [s.cuttingFeedratePerRevolution, s.leadInFeedratePerRevolution, s.leadOutFeedratePerRevolution]
        : [s.cuttingFeedrate, s.leadInFeedrate, s.leadOutFeedrate];
    if (!feeds.every((f) => f > 0 && Number.isFinite(f))) {
        return 'The cutting, lead-in and lead-out feedrates must be more than 0';
    }
    return null;
}

export interface TurnRates {
    rpm: number;
    /** mm/min. */
    cutting: number;
    leadIn: number;
    leadOut: number;
}

/**
 * Spindle speed and feeds (mm/min) for one pass whose largest diameter is `diameter`. With constant surface speed
 * the speed suits that diameter, so the surface speed is never exceeded within the pass.
 * `cutting` overrides the cutting feed (mm/rev, or mm/min without feed per revolution).
 */
export function turnRates(s: TurnSpeed, diameter: number, cutting?: number): TurnRates {
    const rpm = s.useConstantSurfaceSpeed
        ? rpmFor(s.surfaceSpeed, diameter, s.maximumSpindleSpeed, s.minimumSpindleSpeed)
        : s.spindleSpeed;
    const f = (perRev: number, perMin: number) => s.useFeedPerRevolution ? feedPerMinute(perRev, rpm) : perMin;
    return {
        rpm,
        cutting: cutting !== undefined ? f(cutting, cutting) : f(s.cuttingFeedratePerRevolution, s.cuttingFeedrate),
        leadIn: f(s.leadInFeedratePerRevolution, s.leadInFeedrate),
        leadOut: f(s.leadOutFeedratePerRevolution, s.leadOutFeedrate),
    };
}

// ---- The tool -------------------------------------------------------------------------------------------------

export type TurnToolKind = 'general' | 'boring' | 'grooving' | 'threading';

/**
 * A turning tool as the toolpaths see it. Angles in degrees, lengths in mm.
 * Flanks are measured from the Z axis looking from the front to the back: a rising flank (the radius growing
 * towards the chuck, a shoulder) is cut by the main edge; a falling flank (descending towards the chuck) by the
 * trailing edge.
 */
export interface TurnToolModel {
    kind: TurnToolKind;
    inside: boolean;
    hand: 'L' | 'R' | 'N';
    noseRadius: number;
    /** The insert's included angle at the cutting corner (180 for a round insert). */
    includedAngle: number;
    /** The holder's cutting edge (lead) angle: between the main edge and the feed direction towards the chuck. */
    leadAngle: number;
    /** 180 - lead - included: the trailing edge's angle above the Z axis. */
    endAngle: number;
    /** Steepest rising flank the tool can follow (90 or more: a square shoulder). */
    risingLimit: number;
    /** Steepest falling flank: the end angle less the back clearance. */
    fallingLimit: number;
    /** Grooving and parting: the insert's cutting width. */
    width: number;
    /** Threading: the thread form's angle. */
    threadAngle: number;
}

// Included angle of the cutting corner per ISO insert shape (as outline.ts draws them), W the trigon.
const CORNER: Record<string, number> = { C: 80, D: 55, V: 35, T: 60, S: 90, E: 75, M: 86, K: 55, W: 80 };

// ISO holder style letter: cutting edge angle.
const STYLE: Record<string, number> = {
    A: 90, B: 75, D: 45, E: 60, F: 90, G: 90, H: 107.5, J: 93, K: 75, L: 95, M: 50, N: 63, P: 117.5, Q: 107.5,
    R: 75, S: 45, T: 60, U: 93, V: 72.5, W: 60, Y: 85,
};

function styleAngle(style: string): number | null {
    const s = style.trim().toUpperCase();
    // A full ISO holder code (PCLNR...) carries the style third; a bare letter is the style itself.
    const letter = /^[CDMPS][A-Z][A-Z]/.test(s) && s.length >= 5 ? s[2] : s.length === 1 ? s : '';
    return letter && STYLE[letter] !== undefined ? STYLE[letter] : null;
}

/**
 * The tool model of a turning tool. The lead angle comes from the holder's 'cutting-angle' (or 'lead-angle') if
 * set, else from its ISO style letter, else 93 degrees (90 - included/2 for a neutral holder).
 * `backClearance` is kept between the trailing edge and a falling flank.
 */
export function turnToolModel(tool: CamTool, backClearance = 2): TurnToolModel {
    if (!isTurning(tool.type)) {
        throw new Error(`This needs a turning tool, not a ${tool.type || 'tool without a type'}`);
    }
    if (!(backClearance >= 0 && backClearance < 90)) {
        throw new Error('The back clearance angle must be 0 to 90 degrees');
    }
    const k = unitScale(tool);
    const kind: TurnToolKind = tool.type === 'turning boring' ? 'boring' : tool.type === 'turning grooving' ? 'grooving'
        : tool.type === 'turning threading' ? 'threading' : 'general';
    const shape = str(tool.insert, 'shape', kind === 'grooving' ? 'groove square' : 'C');
    const handText = str(tool.turningHolder, 'hand', 'R').toUpperCase();
    const hand = handText === 'L' ? 'L' : handText === 'N' ? 'N' : 'R';
    const ic = num(tool.insert, 'diameter', 6.35) * k;
    let nose = Math.max(0, num(tool.insert, 'corner-radius')) * k;
    const inside = kind === 'boring' || (kind === 'threading' && tool.insert['internal-thread'] === true);
    let width = 0;
    let included = CORNER[shape] ?? 80;
    if (kind === 'grooving' || shape.startsWith('groove')) {
        width = (num(tool.insert, 'insert-width') || num(tool.insert, 'groove-width')) * k;
        if (!(width > 0)) {
            throw new Error('The grooving tool needs a width of more than 0');
        }
        nose = shape === 'groove round' ? width / 2 : Math.min(nose, width / 2);
        included = 90;
    } else if (shape === 'R') {
        nose = Math.max(nose, ic / 2);
        included = 180;
    }
    const threadAngle = kind === 'threading' ? num(tool.insert, 'thread-angle', 60) || 60 : 0;
    if (kind === 'threading') {
        included = threadAngle;
    }
    const given = num(tool.turningHolder, 'cutting-angle') || num(tool.turningHolder, 'lead-angle');
    let lead = given > 0 ? given : styleAngle(str(tool.turningHolder, 'style')) ?? (hand === 'N' ? 90 - included / 2 : 93);
    if (kind === 'grooving' || kind === 'threading') {
        lead = kind === 'grooving' ? 90 : 90 - threadAngle / 2;
    }
    // A round insert has no corner; how far its holder lets it dip is not known, so 45 degrees each way.
    const endAngle = kind === 'grooving' ? 90 : shape === 'R' ? 45 : Math.max(0, 180 - lead - included);
    return {
        kind, inside, hand, noseRadius: nose, includedAngle: included, leadAngle: lead, endAngle,
        risingLimit: kind === 'grooving' ? 90 : Math.min(lead, 90),
        fallingLimit: kind === 'grooving' ? 90 : Math.max(0, endAngle - backClearance),
        width, threadAngle,
    };
}

/** The tool model, or a plain-words error when the tool is not one of `kinds`. */
export function requireTurnTool(tool: CamTool, kinds: TurnToolKind[], what: string, backClearance = 2): TurnToolModel {
    if (!isTurning(tool.type)) {
        throw new Error(`${what} needs a turning tool, not a ${tool.type || 'tool without a type'}`);
    }
    const model = turnToolModel(tool, backClearance);
    if (!kinds.includes(model.kind)) {
        const names: Record<TurnToolKind, string> = { general: 'general turning', boring: 'boring', grooving: 'grooving', threading: 'threading' };
        throw new Error(`${what} needs a ${kinds.map((k) => names[k]).join(' or ')} tool, not a ${names[model.kind]} tool`);
    }
    return model;
}

// ---- Moves -------------------------------------------------------------------------------------------------------

/** 'thread' is a spindle-synchronised move (G33); 'speed' changes the spindle speed where the tool stands. */
export type TurnMoveKind = 'rapid' | 'plunge' | 'lead' | 'cut' | 'thread' | 'dwell' | 'speed';

export interface TurnMove {
    kind: TurnMoveKind;
    /** The programmed point (theoretical tip) after the move. */
    to: TurnPoint;
    /** mm/min; on 'thread' moves the pitch times the spindle speed, for the time only. */
    feed?: number;
    /** 'thread': the lead in mm per revolution (the G33 K word). */
    pitch?: number;
    /** 'dwell': seconds. */
    seconds?: number;
    /** 'speed': the new spindle speed. */
    rpm?: number;
}

export interface TurnPath {
    moves: TurnMove[];
    clockwise: boolean;
    coolant: string;
    /** Minutes at the programmed feeds and dwells; rapids are not counted. */
    cuttingMinutes: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}

export interface TurnWriter {
    moves: TurnMove[];
    at(): TurnPoint | null;
    rapid(to: TurnPoint): void;
    feed(kind: 'plunge' | 'lead' | 'cut', to: TurnPoint, feed: number): void;
    /** A G33 pass to `to` with the lead (mm/rev) at the spindle speed in force. */
    thread(to: TurnPoint, lead: number): void;
    dwell(seconds: number): void;
    /** Changes the spindle speed. Call it only where the tool is clear of the work. */
    speed(rpm: number): void;
    done(): TurnPath;
}

const samePoint = (a: TurnPoint, b: TurnPoint): boolean => Math.abs(a.z - b.z) < 1e-9 && Math.abs(a.x - b.x) < 1e-9;

export function turnWriter(clockwise: boolean, coolant: string): TurnWriter {
    const moves: TurnMove[] = [];
    let rpm = 0;
    let pending = 0;
    const at = (): TurnPoint | null => {
        for (let i = moves.length - 1; i >= 0; i--) {
            if (moves[i].kind !== 'speed') {
                return moves[i].to;
            }
        }
        return null;
    };
    const push = (m: TurnMove) => {
        if (!Number.isFinite(m.to.z) || !Number.isFinite(m.to.x)) {
            throw new Error('A turning move has no valid position');
        }
        if (pending) {
            moves.push({ kind: 'speed', to: m.to, rpm: pending });
            pending = 0;
        }
        moves.push(m);
    };
    return {
        moves,
        at,
        rapid: (to) => {
            const from = at();
            if (!from || !samePoint(from, to)) {
                push({ kind: 'rapid', to: { ...to } });
            }
        },
        feed: (kind, to, feed) => {
            if (!(feed > 0)) {
                throw new Error('A feedrate must be more than 0');
            }
            const from = at();
            if (!from || !samePoint(from, to)) {
                push({ kind, to: { ...to }, feed });
            }
        },
        thread: (to, lead) => {
            if (!(rpm > 0)) {
                throw new Error('Threading needs the spindle speed set first');
            }
            push({ kind: 'thread', to: { ...to }, pitch: lead, feed: lead * rpm });
        },
        dwell: (seconds) => {
            const from = at();
            if (from && seconds > 0) {
                push({ kind: 'dwell', to: { ...from }, seconds });
            }
        },
        speed: (r) => {
            if (!(r > 0)) {
                throw new Error('The spindle speed must be more than 0');
            }
            if (r === rpm && !pending) {
                return;
            }
            rpm = r;
            const from = at();
            if (from) {
                moves.push({ kind: 'speed', to: { ...from }, rpm: r });
            } else {
                pending = r;
            }
        },
        done: (): TurnPath => {
            let minutes = 0;
            let prev: TurnPoint | null = null;
            const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
            for (const m of moves) {
                if (m.kind === 'speed') {
                    continue;
                }
                if (m.kind === 'dwell') {
                    minutes += (m.seconds ?? 0) / 60;
                } else if (m.feed && prev) {
                    minutes += Math.hypot(m.to.z - prev.z, m.to.x - prev.x) / m.feed;
                }
                box.minX = Math.min(box.minX, m.to.x);
                box.maxX = Math.max(box.maxX, m.to.x);
                box.minZ = Math.min(box.minZ, m.to.z);
                box.maxZ = Math.max(box.maxZ, m.to.z);
                prev = m.to;
            }
            if (!prev) {
                throw new Error('The operation made no moves');
            }
            return { moves, clockwise, coolant, cuttingMinutes: minutes, ...box };
        },
    };
}

/**
 * The lathe moves as a Toolpath for the existing simulation and overlay: `to` is [x (radius), 0, z], so the path
 * lies in the part's XZ half-plane. Thread moves become 'cut', speed changes are left out.
 */
export function turnToolpath(path: TurnPath): Toolpath {
    const moves: Move[] = [];
    for (const m of path.moves) {
        if (m.kind === 'speed') {
            continue;
        }
        const to: [number, number, number] = [m.to.x, 0, m.to.z];
        if (m.kind === 'dwell') {
            moves.push({ kind: 'dwell', to, seconds: m.seconds });
        } else if (m.kind === 'rapid') {
            moves.push({ kind: 'rapid', to });
        } else {
            moves.push({ kind: m.kind === 'thread' ? 'cut' : m.kind, to, feed: m.feed, ...(m.kind === 'thread' ? { threading: true } : {}) });
        }
    }
    return { moves, cuttingMinutes: path.cuttingMinutes, lowestZ: path.minZ };
}

/** "Z-1.5 X3" for messages. */
export const turnWhere = (p: TurnPoint): string => `Z${Number(p.z.toFixed(4))} X${Number(p.x.toFixed(4))}`;

/** Throws unless every value is a finite number (named for the message). */
export function requireFinite(values: Record<string, number>): void {
    for (const [name, v] of Object.entries(values)) {
        if (typeof v !== 'number' || !Number.isFinite(v)) {
            throw new Error(`The ${name} must be a number`);
        }
    }
}
