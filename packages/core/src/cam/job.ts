// A CAM job: its stock, work coordinate system (WCS) and operations. Lengths are millimetres.
// The model is Y-up; machining coordinates are Z-up (Z along the tool).

import type { ParallelOperation } from './parallel3d';
import type { Contour3dOperation } from './contour3d';
import type { Pocket3dOperation } from './pocket3d';
import type { HorizontalOperation } from './horizontal3d';
import type { RadialOperation } from './radial3d';
import type { SpiralOperation } from './spiral3d';
import type { ScallopOperation } from './scallop3d';
import type { PencilOperation } from './pencil3d';
import type { MorphOperation } from './morph3d';
import type { FlowOperation } from './flow3d';
import type { ProjectOperation } from './project3d';
import type { RampOperation } from './ramp3d';
import type { Adaptive3dOperation } from './adaptive3d';
import type { MorphedSpiralOperation } from './morphedSpiral3d';
import type { CamTool } from './tools';
import type { TurnChamferSettings } from './turnChamfer';
import type { TurnFaceSettings } from './turnFace';
import type { TurnProfileGrooveSettings, TurnSingleGrooveSettings } from './turnGroove';
import type { TurnPartSettings } from './turnPart';
import type { TurnProfileSettings } from './turnProfile';
import type { TurnThreadSettings } from './turnThread';

export type Vec3 = [number, number, number];

export interface Box {
    min: Vec3;
    max: Vec3;
}

export const AXES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
export type Axis = typeof AXES[number];

export type StockMode = 'none' | 'sides' | 'all';

export interface Stock {
    mode: StockMode;
    /** mode 'sides': one offset around, one on top, one below. */
    side: number;
    top: number;
    bottom: number;
    /** mode 'all': -X, +X, -Y, +Y, -Z, +Z in machining axes. */
    all: [number, number, number, number, number, number];
    /**
     * Absent: a box. A cylinder lies along `axis` (machining axes, default 'z') through the middle of the model's box
     * on the other two; `side` is its radial stock, and its ends take `bottom` and `top` (axis z) or the two
     * entries of `all` for that axis (x or y). The mode does not apply to a cylinder.
     */
    shape?: 'box' | 'cylinder';
    axis?: 'x' | 'y' | 'z';
    /** 0 or absent: the smallest circle about the axis holding the part, plus twice the side stock. */
    diameter?: number;
}

/** Round stock in machining coordinates: its axis, radius and a point on the axis. */
export interface RoundStock {
    axis: 'x' | 'y' | 'z';
    radius: number;
    centre: Vec3;
}

export type Side = 'min' | 'center' | 'max';

export interface Wcs {
    /** Model directions of the machining Z (tool axis, away from the part) and X. */
    z: Axis;
    x: Axis;
    /** Which box the origin sits on, and where on it. */
    from: 'stock' | 'model';
    point: [Side, Side, Side];
}

export type JobType = 'milling' | 'turning';

/**
 * A turning job's stock and spindle. The spindle line runs along `axis` through the middle of the model's box on the
 * other two axes; Z0 is the part's front face (its furthest point along the axis), X0 the spindle line.
 */
export interface TurnJobSettings {
    /** The model axis pointing from the chuck towards the part's free front end. */
    axis: Axis;
    /** 0: the part's largest diameter plus twice the side stock. */
    stockDiameter: number;
    /** Radial. */
    sideStock: number;
    frontStock: number;
    backStock: number;
    /** A tube or a drilled bar: its hole's diameter. Absent or 0: a solid bar. */
    innerDiameter?: number;
    /** How deep the hole goes from the bar's front face, taken flat-bottomed. Absent or 0: right through. */
    holeDepth?: number;
    /** The lathe's limits, in rpm. */
    maxRpm: number;
    minRpm: number;
    maxThreadingRpm: number;
}

export const defaultTurning = (): TurnJobSettings => ({
    axis: '+x', stockDiameter: 0, sideStock: 1, frontStock: 1, backStock: 10, maxRpm: 3000, minRpm: 0, maxThreadingRpm: 600,
});

export interface CamJob {
    id: string;
    name: string;
    type: JobType;
    comment: string;
    /** The part machined. Machining coordinates are taken in the part's own frame. */
    part: string;
    stock: Stock;
    wcs: Wcs;
    program: string;
    programComment: string;
    /** 1 is the first work offset (G54). */
    workOffset: number;
    /** The machine it runs on (a profile on this computer), if one is chosen. */
    machine?: string;
    /** Turning jobs only: their stock and spindle (stock and wcs above are then not used). */
    turning?: TurnJobSettings;
    /** Free text kept with the job; written as comments at the top of the program. */
    notes?: string;
    /** Folders grouping the operations in the operation manager (manager.ts); none when absent. */
    folders?: CamFolder[];
    /** The folder new operations go into, if one is set. */
    defaultFolder?: string;
    operations: CamOperation[];
}

/** A folder of a job's operations. Its operations stay next to each other in the machining order. */
export interface CamFolder {
    id: string;
    name: string;
}

/** What the operation manager keeps on every operation; all absent on operations saved before it. */
export interface OperationFlags {
    /** Free text; written as comments under the operation's name in the program. */
    notes?: string;
    /** The toolpath is kept as it is and the settings cannot be changed until it is unprotected. */
    protected?: boolean;
    /** The id of the job's folder it is in. */
    folder?: string;
}

/** 'hole top', 'hole bottom' and 'contour' refer to the geometry picked for the operation. */
export const HEIGHT_MODES = ['retract', 'feed', 'top', 'bottom', 'model top', 'model bottom', 'stock top', 'stock bottom', 'origin',
    'hole top', 'hole bottom', 'contour', 'selection'] as const;
export type HeightMode = typeof HEIGHT_MODES[number];

export interface Height {
    mode: HeightMode;
    offset: number;
    /**
     * For the mode 'selection': what was clicked on the part to set this height, as a point in the part's own frame
     * (on the face, at the middle of the edge, or the vertex). The height is that point's, along the tool.
     */
    pick?: { kind: 'face' | 'edge' | 'vertex'; at: Vec3; normal?: Vec3 };
}

export const HEIGHT_NAMES = ['clearance', 'retract', 'feed', 'top', 'bottom'] as const;
export type HeightName = typeof HEIGHT_NAMES[number];
export type Heights = Record<HeightName, Height>;

export interface Feeds {
    rpm: number;
    clockwise: boolean;
    cutting: number;
    leadIn: number;
    leadOut: number;
    plunge: number;
    /** Feeding back out of a hole (the drilling cycles that feed out); the plunge feedrate when absent. */
    retract?: number;
    coolant: string;
}

export interface FaceParams {
    stepover: number;
    /** Degrees from the machining X axis. */
    passAngle: number;
    passExtension: number;
    /** Added around the stock outline. */
    stockOffset: number;
    direction: 'climb' | 'conventional' | 'both';
    fromOtherSide: boolean;
    multipleDepths: boolean;
    maxStepdown: number;
    finishingStep: boolean;
    finishStepdown: number;
    finishFeed: number;
    stockToLeave: boolean;
    axialStock: number;
    /** How far short lines may stray from the arcs of leads and transitions. */
    tolerance: number;
}

export const RAPID_MODES = ['preserve', 'axial-radial', 'axial', 'radial', 'single', 'always'] as const;
export const TRANSITIONS = ['none', 'straight', 'smooth'] as const;

export interface Linking {
    rapidMode: typeof RAPID_MODES[number];
    highFeed: number;
    rapidRetract: boolean;
    keepDown: boolean;
    stayDown: number;
    leadIn: boolean;
    leadRadius: number;
    leadOut: boolean;
    sameAsLeadIn: boolean;
    leadOutRadius: number;
    transition: typeof TRANSITIONS[number];
}

export const BOUNDARY_MODES = ['none', 'box', 'silhouette', 'selection'] as const;
export const BOUNDARY_CONTAINMENTS = ['inside', 'center', 'outside'] as const;

/** Where a 3D strategy may cut, seen along the tool (limits3d.ts). */
export interface MachiningBoundary {
    /** The model's box, the part's outline, or the closed outlines of chosen sketches. */
    mode: typeof BOUNDARY_MODES[number];
    /** The tool kept inside the boundary, its centre on it, or kept outside it (allowed past it by its radius). */
    containment: typeof BOUNDARY_CONTAINMENTS[number];
    /** Moves the boundary further out (below 0: in), mm. */
    offset: number;
    /** Ids of the sketch steps whose closed outlines make the boundary (selection). */
    sketches?: string[];
}

/** Only where the surface under the tool slopes within these angles (degrees from level) is cut. */
export interface SlopeLimit {
    on: boolean;
    from: number;
    to: number;
}

export const REST_SOURCES = ['tool', 'previous'] as const;

/**
 * Rest machining: cut only where a larger tool, given by its end, could not reach and left material (limits3d.ts).
 * The stock to leave is what that tool is taken to have left on walls and floors. Pocket and adaptive clearing can
 * take the rest material from the stock the job's earlier operations leave instead (source 'previous').
 */
export interface RestMachining {
    /** Absent: 'tool'. */
    source?: typeof REST_SOURCES[number];
    diameter: number;
    cornerRadius: number;
    stockToLeave: number;
}

/** What every operation has. */
export interface OperationBase extends OperationFlags {
    id: string;
    name: string;
    suppressed: boolean;
    /** The job's own copy of the tool, so later library edits do not change old programs. */
    tool: CamTool;
    feeds: Feeds;
    heights: Heights;
    linking: Linking;
    /** 3D strategies only; none when absent. */
    boundary?: MachiningBoundary;
    slope?: SlopeLimit;
    /** 3D finishing strategies only; off when absent (null: taken off in a form). */
    rest?: RestMachining | null;
}

export interface FaceOperation extends OperationBase {
    type: 'face';
    face: FaceParams;
}

/**
 * What was picked on the model for an operation, in the part's own frame: faces by a point on each and its outward
 * normal, edges by the point halfway along each, points (drilling only: a hole is drilled at each), and whole sketches by
 * the id of their sketch step (operations that follow lines: trace, project, morph).
 */
export interface OperationPicks {
    faces: { at: Vec3; normal?: Vec3 }[];
    edges?: Vec3[];
    points?: Vec3[];
    sketches?: string[];
}

export const DRILL_CYCLES = ['drilling', 'counterboring', 'chip breaking', 'deep drilling', 'break through', 'tapping', 'left tapping',
    'right tapping', 'tapping chip breaking', 'reaming', 'boring', 'stop boring'] as const;

export interface DrillParams {
    cycle: typeof DRILL_CYCLES[number];
    /** Every hole of the part with the diameter of a picked one, not only those picked. */
    sameDiameter: boolean;
    /** Shortest way round the holes; otherwise in the order picked. */
    optimizeOrder: boolean;
    /** Shallow holes first. */
    orderByDepth: boolean;
    /** Carries the tip's cone past the bottom, so the full diameter reaches it. */
    tipThroughBottom: boolean;
    /** Extra depth past the bottom when the tip goes through. */
    breakThrough: number;
    /** Chip breaking and deep drilling: depth of the first peck. */
    peckDepth: number;
    /** Taken off each following peck. */
    peckReduction: number;
    minPeck: number;
    /** Chip breaking: a full retract each time this much has been drilled since the last one (0: never). */
    accumulatedPeck: number;
    /** Chip breaking: how far the tool backs off to break the chip. */
    chipBreak: number;
    /** Counterboring and boring always dwell at the bottom; the other cycles when this is set. */
    dwell: boolean;
    dwellSeconds: number;
    // Added later: absent on operations saved before them (DRILL_LATER in drill.ts gives their values).
    /** A picked hole starts at the top of the coaxial segments at least as wide that stand on it. */
    mergeSegments?: boolean;
    /** Holes nearest the middle of them all first. */
    insideOut?: boolean;
    /** Tapping: the thread's pitch when the tool has none of its own (mm). */
    pitch?: number;
    /** Break through drilling: from this far above the hole's bottom down, the break-through feedrate. */
    breakThroughLength?: number;
    breakThroughFeed?: number;
}

export interface DrillOperation extends OperationBase {
    type: 'drill';
    geometry: OperationPicks;
    drill: DrillParams;
}

/** Leads of a contour: an arc of the radius through the sweep angle, then a straight piece, in the cutting plane. */
export interface ContourLead {
    on: boolean;
    radius: number;
    sweep: number;
    length: number;
}

export interface ContourParams {
    /** How far straight pieces may stray from the true curves. */
    tolerance: number;
    direction: 'climb' | 'conventional';
    /** Passes further out first, each this much nearer the wall. */
    roughingPasses: boolean;
    roughingCount: number;
    roughingStepover: number;
    multipleDepths: boolean;
    maxStepdown: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    leadIn: ContourLead;
    leadOut: ContourLead;
    sameAsLeadIn: boolean;
    /**
     * Tabs: bridges left standing at the bottom of the cut, so a part cut free of the stock stays held. Absent on
     * operations saved before tabs existed: off.
     */
    tabs?: boolean;
    tabShape?: typeof TAB_SHAPES[number];
    /** Width of the material left, along the outline. */
    tabWidth?: number;
    /** Height above the bottom of the cut. */
    tabHeight?: number;
    /** Tabs are spread evenly, about this far apart along the outline. */
    tabDistance?: number;
    // Added later: absent on operations saved before them, which then cut as they did.
    /** Ticked sketches: the tool on the other side of their lines (inside a closed outline, on the right of an open line). */
    reverse?: boolean;
    /** Open lines are carried on straight past their start (and their end, unless it has its own) by this much. */
    tangentialExtension?: number;
    separateEndExtension?: boolean;
    tangentialEndExtension?: number;
    /** A closed pass runs on past its start by this much before leading out. */
    finishingOverlap?: number;
    /** Down to each level along the pass at the ramp angle, in place of straight down. */
    ramp?: boolean;
    rampAngle?: number;
    /** Most the ramp drops in one turn round a closed pass (or one way and back along an open one). */
    rampMaxStepdown?: number;
    /** Height above the level being cut where the ramp begins. */
    rampClearance?: number;
}

export const TAB_SHAPES = ['rectangular', 'triangular'] as const;

export interface ContourOperation extends OperationBase {
    type: 'contour2d';
    geometry: OperationPicks;
    contour: ContourParams;
}

export const RAMP_TYPES = ['helix', 'plunge', 'profile', 'zigzag'] as const;

export interface PocketParams {
    tolerance: number;
    /** Distance between passes, at most the tool's flat width. */
    stepover: number;
    direction: 'climb' | 'conventional';
    /** A last pass along the walls, taking off the finishing stepover. */
    finishingPass: boolean;
    finishingStepover: number;
    multipleDepths: boolean;
    maxStepdown: number;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    rampType: typeof RAMP_TYPES[number];
    /** Degrees of descent along the helix. */
    rampAngle: number;
    helixDiameter: number;
    /** Height above the level being cut where the ramp begins. */
    rampClearance: number;
    // Added later: absent on operations saved before them, which then cut as they did.
    /** Most a ramp drops in one turn of a helix or profile, or one way and back along a zig-zag. */
    rampMaxStepdown?: number;
    /** The finishing pass runs on past its start by this much. */
    finishingOverlap?: number;
    /** Arc leads onto and off the finishing pass, inside the pocket. */
    leadIn?: ContourLead;
    leadOut?: ContourLead;
    sameAsLeadIn?: boolean;
}

export interface PocketOperation extends OperationBase {
    type: 'pocket2d';
    geometry: OperationPicks;
    pocket: PocketParams;
}


/** 2D chamfer: the edges of picked outlines broken with a chamfer mill (or another tool with a tapered end). */
export interface ChamferParams {
    tolerance: number;
    direction: 'climb' | 'conventional';
    /** Width of the chamfer, across the tool. */
    chamferWidth: number;
    /** How far the tool's tip goes below the bottom of the chamfer, so the tip itself does not cut. */
    tipOffset: number;
    leadIn: ContourLead;
    leadOut: ContourLead;
    sameAsLeadIn: boolean;
}

export interface ChamferOperation extends OperationBase {
    type: 'chamfer2d';
    geometry: OperationPicks;
    chamfer: ChamferParams;
}

/** Slot: a slot as wide as the tool (or wider by nothing) cut along its centre line, ramping down end to end. */
export interface SlotParams {
    tolerance: number;
    multipleDepths: boolean;
    maxStepdown: number;
    /** Degrees of descent while running along the slot; 90 plunges straight down at one end. */
    rampAngle: number;
    /** The floor pass once more. */
    repeatFinishingPass: boolean;
    stockToLeave: boolean;
    axialStock: number;
}

export interface SlotOperation extends OperationBase {
    type: 'slot';
    geometry: OperationPicks;
    slot: SlotParams;
}

/** Thread: a thread milled in a round hole with a thread mill, one helix turn at the pitch per pass. */
export interface ThreadParams {
    tolerance: number;
    pitch: number;
    hand: 'right' | 'left';
    /** Added to the cut's diameter, to make the thread looser (more) or tighter (less). */
    pitchDiameterOffset: number;
    multiplePasses: boolean;
    stepovers: number;
    stepover: number;
    direction: 'climb' | 'conventional';
    repeatFinishingPass: boolean;
    stockToLeave: boolean;
    radialStock: number;
    leadRadius: number;
    leadToCenter: boolean;
}

export interface ThreadOperation extends OperationBase {
    type: 'thread';
    geometry: OperationPicks;
    thread: ThreadParams;
}

/** Trace: the tool's centre follows picked edges, at their own height plus an offset. */
export interface TraceParams {
    tolerance: number;
    /** Added to the height of the edges: less than 0 cuts below them. */
    axialOffset: number;
    /** Several passes down to the axial offset. */
    axialPasses: boolean;
    maxStepdown: number;
    stepdowns: number;
    /** Each run longer by this at both ends (open runs only). */
    passExtension: number;
    /** Open runs back and forth, instead of always from the same end. */
    bothWays: boolean;
    repeatFinishingPass: boolean;
}

export interface TraceOperation extends OperationBase {
    type: 'trace';
    geometry: OperationPicks;
    trace: TraceParams;
}


/** Bore: a round hole opened out by one helix down its wall, with a tool smaller than the hole. */
export interface BoreParams {
    tolerance: number;
    /** How far the helix descends per turn. */
    pitch: number;
    /** Helixes at smaller diameters first, each a stepover nearer the wall. */
    multiplePasses: boolean;
    stepovers: number;
    stepover: number;
    /** A last helix taking off only the finishing stepover. */
    finishingPass: boolean;
    finishingStepover: number;
    direction: 'climb' | 'conventional';
    /** The last helix once more, as a spring pass. */
    repeatFinishingPass: boolean;
    stockToLeave: boolean;
    radialStock: number;
}

export interface BoreOperation extends OperationBase {
    type: 'bore';
    geometry: OperationPicks;
    bore: BoreParams;
}

/** Circular: the wall of a round hole or the outside of a round boss milled in full circles, level by level. */
export interface CircularParams {
    tolerance: number;
    multiplePasses: boolean;
    stepovers: number;
    stepover: number;
    multipleDepths: boolean;
    maxStepdown: number;
    /** All levels the same height, instead of full steps and a smaller last one. */
    evenStepdowns: boolean;
    direction: 'climb' | 'conventional';
    repeatFinishingPass: boolean;
    stockToLeave: boolean;
    radialStock: number;
    /** Radius of the arc that leads onto and off each circle. */
    leadRadius: number;
    /** Start and end each circle's leads at the hole's centre. */
    leadToCenter: boolean;
}

export interface CircularOperation extends OperationBase {
    type: 'circular';
    geometry: OperationPicks;
    circular: CircularParams;
}

/** 2D adaptive clearing: a pocket or the stock around a part cleared with the tool's engagement held near a set load. */
export interface AdaptiveParams {
    tolerance: number;
    /** The width of cut the passes aim for. */
    optimalLoad: number;
    /** The tool's centre never turns tighter than this. */
    minCuttingRadius: number;
    multipleDepths: boolean;
    maxStepdown: number;
    direction: 'climb' | 'conventional';
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /** Degrees of descent along the entry helix. */
    rampAngle: number;
    helixDiameter: number;
    rampClearance: number;
    /** How far the tool lifts off the floor when it moves back without cutting. */
    liftHeight: number;
    /** Feedrate of those moves. */
    noEngagementFeed: number;
}

export interface AdaptiveOperation extends OperationBase {
    type: 'adaptive2d';
    geometry: OperationPicks;
    adaptive: AdaptiveParams;
}

export type MillOperation = FaceOperation | DrillOperation | ContourOperation | PocketOperation | BoreOperation | CircularOperation | AdaptiveOperation
    | ChamferOperation | SlotOperation | ThreadOperation | TraceOperation
    | ParallelOperation | Contour3dOperation | Pocket3dOperation | HorizontalOperation | RadialOperation | SpiralOperation | ScallopOperation | PencilOperation | RampOperation | Adaptive3dOperation | MorphedSpiralOperation | ProjectOperation | MorphOperation | FlowOperation;

/** What a turning operation has: no milling feeds, heights or linking; its speeds are in its own settings. */
export interface TurnOperationBase extends OperationFlags {
    id: string;
    name: string;
    suppressed: boolean;
    /** The job's own copy of a turning tool. */
    tool: CamTool;
}

export interface TurnFaceOperation extends TurnOperationBase { type: 'turnFace'; turn: TurnFaceSettings }
export interface TurnProfileOperation extends TurnOperationBase { type: 'turnProfile'; turn: TurnProfileSettings }
export interface TurnGrooveOperation extends TurnOperationBase { type: 'turnGroove'; turn: TurnSingleGrooveSettings }
export interface TurnProfileGrooveOperation extends TurnOperationBase { type: 'turnProfileGroove'; turn: TurnProfileGrooveSettings }
export interface TurnPartOperation extends TurnOperationBase { type: 'turnPart'; turn: TurnPartSettings }
export interface TurnThreadOperation extends TurnOperationBase { type: 'turnThread'; turn: TurnThreadSettings }
export interface TurnChamferOperation extends TurnOperationBase { type: 'turnChamfer'; turn: TurnChamferSettings }

export type TurnOperation = TurnFaceOperation | TurnProfileOperation | TurnGrooveOperation | TurnProfileGrooveOperation | TurnPartOperation
    | TurnThreadOperation | TurnChamferOperation;

/** The commands a manual NC step can put into the program: those a GRBL control can carry out. */
export const MANUAL_COMMANDS = ['comment', 'stop', 'optional stop', 'dwell', 'pass through'] as const;
export type ManualCommand = typeof MANUAL_COMMANDS[number];

/** A step between operations that cuts nothing: a comment, a stop, a dwell or a line of the user's own. */
export interface ManualOperation extends OperationFlags {
    id: string;
    name: string;
    suppressed: boolean;
    type: 'manualNc';
    manual: { command: ManualCommand; text: string; seconds: number };
}

export const newManualOperation = (id: string, name: string): ManualOperation => ({
    id, name, suppressed: false, type: 'manualNc', manual: { command: 'comment', text: '', seconds: 1 },
});
export const isManualOperation = (op: CamOperation): op is ManualOperation => op.type === 'manualNc';
/** An operation that cuts: it has a tool and a toolpath. */
export type CuttingOperation = MillOperation | TurnOperation;

/** The lines a manual NC step adds to a GRBL program. */
export function manualLines(op: ManualOperation): string[] {
    const { command, text, seconds } = op.manual;
    const plain = text.replace(/[^\x20-\x7e]/g, '?').trim();
    const note = `(${plain.replace(/[()]/g, ' ').slice(0, 70)})`;
    switch (command) {
        case 'comment':
            if (!plain) {
                throw new Error(`${op.name}: type the comment`);
            }
            return [note];
        case 'stop': return plain ? [note, 'M0'] : ['M0'];
        case 'optional stop': return plain ? [note, 'M1'] : ['M1'];
        case 'dwell':
            if (!(seconds > 0)) {
                throw new Error(`${op.name}: the dwell time must be more than 0`);
            }
            return [`G4 P${Number(seconds.toFixed(3))}`];
        default:
            if (!plain) {
                throw new Error(`${op.name}: type the line to pass through`);
            }
            if (/[\r\n]/.test(text.trim())) {
                throw new Error(`${op.name}: pass through takes one line`);
            }
            return [plain];
    }
}

export type CamOperation = MillOperation | TurnOperation | ManualOperation;
export type OperationType = CamOperation['type'];
export type MillOperationType = MillOperation['type'];
export type TurnOperationType = TurnOperation['type'];

export const TURN_OPERATION_TYPES: readonly TurnOperationType[] = ['turnFace', 'turnProfile', 'turnGroove', 'turnProfileGroove', 'turnPart', 'turnThread', 'turnChamfer'];
export const isTurnType = (type: OperationType): type is TurnOperationType => (TURN_OPERATION_TYPES as readonly string[]).includes(type);
export const isTurnOperation = (op: CamOperation): op is TurnOperation => isTurnType(op.type);
/** Whether a job of this type takes operations of that type, or why not. */
export function operationMismatch(job: JobType, type: OperationType): string | null {
    if (type === 'manualNc') {
        return null;
    }
    if (job === 'turning' && !isTurnType(type)) {
        return 'A turning job takes only turning operations';
    }
    if (job !== 'turning' && isTurnType(type)) {
        return 'A milling job takes only milling operations: make a turning job for turning';
    }
    return null;
}

export const defaultStock = (): Stock => ({ mode: 'sides', side: 1, top: 1, bottom: 0, all: [1, 1, 1, 1, 0, 1] });

export const defaultWcs = (): Wcs => ({ z: '+y', x: '+x', from: 'stock', point: ['center', 'center', 'max'] });

export const unitScale = (tool: CamTool): number => tool.unit === 'inches' ? 25.4 : 1;

const VECTORS: Record<Axis, Vec3> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clean = (v: number): number => Math.abs(v) < 1e-9 ? 0 : v;

export interface Frame {
    x: Vec3;
    y: Vec3;
    z: Vec3;
    /** The WCS origin in model coordinates. */
    origin: Vec3;
}

export interface JobGeometry {
    frame: Frame;
    /** In machining coordinates. */
    model: Box;
    /** For round stock, the box around the cylinder. */
    stock: Box;
    round?: RoundStock;
}

export function wcsProblem(w: Wcs): string | null {
    return w.x[1] === w.z[1] ? 'The X axis cannot lie along the Z axis' : null;
}

/**
 * A turning job's frame and boxes. Z is the spindle axis towards the front, X a fixed model axis square to it (model
 * +Y, or +X when the spindle lies along Y), the origin on the spindle line at the part's front face. A turning
 * path's point (z, x radius) is then the machining point [x, 0, z]. The stock box is the bar's: its radius on
 * X and Y, its faces on Z.
 */
export function turnJobGeometry(t: TurnJobSettings, points: ArrayLike<number>): JobGeometry {
    if (points.length < 3) {
        throw new Error('There is no model to machine');
    }
    if (!(t.sideStock >= 0) || !(t.frontStock >= 0) || !(t.backStock >= 0) || !(t.stockDiameter >= 0)
        || !((t.innerDiameter ?? 0) >= 0) || !((t.holeDepth ?? 0) >= 0)) {
        throw new Error('The stock sizes must be 0 or more');
    }
    const z = VECTORS[t.axis];
    const x: Vec3 = t.axis[1] === 'y' ? [1, 0, 0] : [0, 1, 0];
    const y = cross(z, x);
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < points.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k], points[i + k]);
            hi[k] = Math.max(hi[k], points[i + k]);
        }
    }
    const middle = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as Vec3;
    const front = Math.max(dot(lo, z), dot(hi, z));
    const origin = middle.map((v, k) => clean(z[k] !== 0 ? front * z[k] : v)) as Vec3;
    const mLo: Vec3 = [Infinity, Infinity, Infinity];
    const mHi: Vec3 = [-Infinity, -Infinity, -Infinity];
    let radius = 0;
    for (let i = 0; i + 2 < points.length; i += 3) {
        const d: Vec3 = [points[i] - origin[0], points[i + 1] - origin[1], points[i + 2] - origin[2]];
        const local: Vec3 = [dot(d, x), dot(d, y), dot(d, z)];
        for (let k = 0; k < 3; k++) {
            mLo[k] = Math.min(mLo[k], local[k]);
            mHi[k] = Math.max(mHi[k], local[k]);
        }
        radius = Math.max(radius, Math.hypot(local[0], local[1]));
    }
    const r = t.stockDiameter > 0 ? t.stockDiameter / 2 : radius + t.sideStock;
    if (!(r > 0)) {
        throw new Error('The stock needs a diameter of more than 0');
    }
    if (r < radius - 1e-9) {
        throw new Error(`The stock diameter is smaller than the part's ${Number((2 * radius).toFixed(4))} mm`);
    }
    if ((t.innerDiameter ?? 0) >= 2 * r) {
        throw new Error(`The stock's inner diameter must be smaller than its ${Number((2 * r).toFixed(4))} mm outer diameter`);
    }
    return {
        frame: { x, y, z, origin },
        model: { min: mLo.map(clean) as Vec3, max: mHi.map(clean) as Vec3 },
        stock: { min: [-r, -r, clean(mLo[2] - t.backStock)], max: [r, r, t.frontStock] },
    };
}

/** The frame and boxes of a job, from the model's points (x, y, z, x, y, z, ... in model coordinates). */
export function jobGeometry(job: Pick<CamJob, 'stock' | 'wcs'> & Partial<Pick<CamJob, 'type' | 'turning'>>, points: ArrayLike<number>): JobGeometry {
    if (job.type === 'turning') {
        return turnJobGeometry(job.turning ?? defaultTurning(), points);
    }
    const problem = wcsProblem(job.wcs);
    if (problem) {
        throw new Error(problem);
    }
    if (points.length < 3) {
        throw new Error('There is no model to machine');
    }
    const z = VECTORS[job.wcs.z];
    const x = VECTORS[job.wcs.x];
    const y = cross(z, x);
    const axes = [x, y, z];
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < points.length; i += 3) {
        const p: Vec3 = [points[i], points[i + 1], points[i + 2]];
        axes.forEach((a, k) => {
            const v = dot(p, a);
            lo[k] = Math.min(lo[k], v);
            hi[k] = Math.max(hi[k], v);
        });
    }
    const s = job.stock;
    const [xn, xp, yn, yp, zn, zp] = s.mode === 'none' ? [0, 0, 0, 0, 0, 0]
        : s.mode === 'sides' ? [s.side, s.side, s.side, s.side, s.bottom, s.top]
            : s.all;
    let stockLo: Vec3 = [lo[0] - xn, lo[1] - yn, lo[2] - zn];
    let stockHi: Vec3 = [hi[0] + xp, hi[1] + yp, hi[2] + zp];
    let round: RoundStock | null = null;
    if (s.shape === 'cylinder') {
        const axis = s.axis ?? 'z';
        const k = 'xyz'.indexOf(axis);
        const [a, b] = [0, 1, 2].filter((i) => i !== k);
        const ca = (lo[a] + hi[a]) / 2;
        const cb = (lo[b] + hi[b]) / 2;
        let reach = 0;
        for (let i = 0; i + 2 < points.length; i += 3) {
            const p: Vec3 = [points[i], points[i + 1], points[i + 2]];
            reach = Math.max(reach, Math.hypot(dot(p, axes[a]) - ca, dot(p, axes[b]) - cb));
        }
        if (!(s.side >= 0) || (s.diameter !== undefined && !(s.diameter >= 0))) {
            throw new Error('The stock\'s diameter and radial stock must be 0 or more');
        }
        const radius = s.diameter && s.diameter > 0 ? s.diameter / 2 : reach + s.side;
        if (radius < reach - 1e-9) {
            throw new Error(`The stock diameter is smaller than the part's ${Number((2 * reach).toFixed(4))} mm across the cylinder's axis`);
        }
        const [ends0, ends1] = axis === 'z' ? [s.bottom, s.top] : [s.all[2 * k], s.all[2 * k + 1]];
        stockLo = [0, 0, 0];
        stockHi = [0, 0, 0];
        stockLo[k] = lo[k] - ends0;
        stockHi[k] = hi[k] + ends1;
        stockLo[a] = ca - radius;
        stockHi[a] = ca + radius;
        stockLo[b] = cb - radius;
        stockHi[b] = cb + radius;
        const centre: Vec3 = [0, 0, 0];
        centre[k] = (stockLo[k] + stockHi[k]) / 2;
        centre[a] = ca;
        centre[b] = cb;
        round = { axis, radius, centre };
    }
    const [a, b] = job.wcs.from === 'stock' ? [stockLo, stockHi] : [lo, hi];
    const at = job.wcs.point.map((side, k) => side === 'min' ? a[k] : side === 'max' ? b[k] : (a[k] + b[k]) / 2) as Vec3;
    const origin = [0, 1, 2].map((k) => clean(at[0] * x[k] + at[1] * y[k] + at[2] * z[k])) as Vec3;
    const local = (v: Vec3): Vec3 => v.map((n, k) => clean(n - at[k])) as Vec3;
    return {
        frame: { x, y, z, origin },
        model: { min: local(lo), max: local(hi) },
        stock: { min: local(stockLo), max: local(stockHi) },
        ...(round ? { round: { ...round, centre: local(round.centre) } } : {}),
    };
}

/** Machining coordinates to model coordinates. */
export const toModel = (f: Frame, p: Vec3): Vec3 =>
    [0, 1, 2].map((k) => f.origin[k] + p[0] * f.x[k] + p[1] * f.y[k] + p[2] * f.z[k]) as Vec3;

/** The five heights as Z values, or an error naming the one that is wrong. */
export function resolveHeights(h: Heights, g: Pick<JobGeometry, 'model' | 'stock'> & { frame?: Frame }, picked?: { top: number; bottom: number }): Record<HeightName, number> {
    const ofPicked = (key: 'top' | 'bottom') => (): number => {
        if (!picked) {
            throw new Error('This height refers to picked geometry, and nothing is picked');
        }
        return picked[key];
    };
    const done = new Map<string, number>();
    const asking = new Set<string>();
    const value = (name: HeightName): number => {
        const known = done.get(name);
        if (known !== undefined) {
            return known;
        }
        if (asking.has(name)) {
            throw new Error(`The ${name} height refers back to itself`);
        }
        asking.add(name);
        const { mode, offset, pick } = h[name];
        const selected = (): number => {
            if (!pick || !g.frame) {
                throw new Error(`Click a face, an edge or a point on the part for the ${name} height`);
            }
            const f = g.frame;
            return (pick.at[0] - f.origin[0]) * f.z[0] + (pick.at[1] - f.origin[1]) * f.z[1] + (pick.at[2] - f.origin[2]) * f.z[2];
        };
        const from: Record<HeightMode, () => number> = {
            retract: () => value('retract'),
            feed: () => value('feed'),
            top: () => value('top'),
            bottom: () => value('bottom'),
            'model top': () => g.model.max[2],
            'model bottom': () => g.model.min[2],
            'stock top': () => g.stock.max[2],
            'stock bottom': () => g.stock.min[2],
            origin: () => 0,
            'hole top': ofPicked('top'),
            'hole bottom': ofPicked('bottom'),
            contour: ofPicked('bottom'),
            selection: selected,
        };
        const z = from[mode]() + offset;
        done.set(name, z);
        return z;
    };
    const out = Object.fromEntries(HEIGHT_NAMES.map((n) => [n, value(n)])) as Record<HeightName, number>;
    for (let i = 1; i < HEIGHT_NAMES.length; i++) {
        const above = HEIGHT_NAMES[i - 1];
        const below = HEIGHT_NAMES[i];
        if (out[below] > out[above] + 1e-9) {
            throw new Error(`The ${below} height is above the ${above} height`);
        }
    }
    return out;
}

/** The fastest feedrates a new operation starts with (mm/min), whatever the tool's library entry says. */
export const MODEST_FEED = 300;
export const MODEST_PLUNGE = 60;

/** A new face operation for a tool: its feeds, and starting heights and passes. */
export function newFaceOperation(id: string, name: string, tool: CamTool): FaceOperation {
    const k = unitScale(tool);
    const n = (key: string, fallback: number) => typeof tool.motion[key] === 'number' ? tool.motion[key] as number : fallback;
    const diameter = (typeof tool.body.diameter === 'number' ? tool.body.diameter : 0) * k;
    const radius = (typeof tool.body['corner-radius'] === 'number' ? tool.body['corner-radius'] : 0) * k;
    // Tool libraries carry feeds for rigid industrial machines. A new operation starts no faster than a light,
    // home-built machine takes comfortably; the user raises it from there, and a machine profile caps it further.
    const cutting = Math.min(n('cutting-feedrate', MODEST_FEED / k) * k, MODEST_FEED);
    return {
        id,
        name,
        type: 'face',
        suppressed: false,
        tool,
        feeds: {
            rpm: n('spindle-rpm', 10000),
            clockwise: tool.motion['clockwise'] !== false,
            cutting,
            leadIn: Math.min(n('entry-feedrate', cutting / k) * k, cutting),
            leadOut: Math.min(n('exit-feedrate', cutting / k) * k, cutting),
            plunge: Math.min(n('plunge-feedrate', MODEST_PLUNGE / k) * k, MODEST_PLUNGE),
            coolant: tool.coolant,
        },
        heights: {
            clearance: { mode: 'retract', offset: 10 },
            retract: { mode: 'stock top', offset: 5 },
            feed: { mode: 'top', offset: 5 },
            top: { mode: 'stock top', offset: 0 },
            bottom: { mode: 'model top', offset: 0 },
        },
        face: {
            stepover: Number((0.95 * (diameter - radius)).toFixed(4)),
            passAngle: 0,
            passExtension: 0,
            stockOffset: 0,
            direction: 'both',
            fromOtherSide: false,
            multipleDepths: false,
            maxStepdown: 1,
            finishingStep: false,
            finishStepdown: 0.2,
            finishFeed: cutting,
            stockToLeave: false,
            axialStock: 0,
            tolerance: 0.01,
        },
        linking: {
            rapidMode: 'preserve',
            highFeed: cutting,
            rapidRetract: true,
            keepDown: true,
            stayDown: 25,
            leadIn: true,
            leadRadius: Number((diameter / 10).toFixed(4)),
            leadOut: true,
            sameAsLeadIn: true,
            leadOutRadius: Number((diameter / 10).toFixed(4)),
            transition: 'smooth',
        },
    };
}
