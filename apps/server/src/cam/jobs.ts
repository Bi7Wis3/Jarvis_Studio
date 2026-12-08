// CAM jobs of the open project: saved with it (so Undo covers them), their toolpaths and their NC output.

import { DEFAULT_SETTINGS, type MachiningSettings } from '@jarvis/core/settings';
import type { MeshQuality } from '../cad/meshQuality.js';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEFAULT_PRINT, effectivePart, type Part, type Project } from '@jarvis/core';
import {
    AXES, defaultStock, defaultWcs, DRILL_CYCLES, DRILL_LATER, HEIGHT_MODES, jobGeometry, newContourOperation,
    newAdaptiveOperation, newParallelOperation, newContour3dOperation, newPocket3dOperation,
    takesFinishTolerance, newHorizontalOperation, newRadialOperation, newSpiralOperation, newScallopOperation, newPencilOperation, newRampOperation, newProjectOperation, newMorphOperation, newFlowOperation, ISO_DIRECTIONS, onLines, onFaces, UP_DOWN, newMorphedSpiralOperation, newAdaptive3dOperation, newChamferOperation, newSlotOperation, newThreadOperation, newTraceOperation, newBoreOperation, newCircularOperation, newDrillOperation, newFaceOperation, newPocketOperation, OPERATION_KINDS, ownSettings, fitToMachine, postGrbl, RAMP_TYPES, RAPID_MODES, TAB_POSITIONS, TAB_SHAPES, TRANSITIONS, wcsProblem, withTool, CORNER_MODES, TRACE_SIDES,
    defaultTurning, isManualOperation, manualLines, newManualOperation, MANUAL_COMMANDS, type CuttingOperation, isTurning, isTurnOperation, isTurnType, newTurnOperation, operationMismatch, postLatheGrbl, profilingToolFor, turnJobMachine, turnJobProfile, turnJobStock,
    turnOperationPath, turnToolpath, TURN_INFEED_MODES, TURN_OPERATION_TYPES, BOUNDARY_CONTAINMENTS, BOUNDARY_MODES, loopArea, newBoundary, newRest, newSlope, num, takesBoundary, unitScale, type P2,
    REST_SOURCES, restFromPrevious, takesRestSource, RETRACTIONS, clipRegions, selectionRegions, type Region2, HOLDER_MODES, newShaftHolder, takesShaftHolder, SPIRAL_MODES,
    inFolderOrder, noteComments, pasteOperations, stepRows, freshName, nextName, type CamFolder,
    DUPLICATE_ORDERS, jobWorkOffsets, placedPositions, sketchStockBody, STOCK_SHAPES, stockTopOf, WCS_ORIGINS, workOffsetCode, workOffsetProblem,
    type FixtureBody, type StockBody,
    type CamJob, type CamOperation, type CamTool, type JobGeometry, type MillOperation, type MillOperationType, type OperationGeometry, type OperationType, type Toolpath,
    type TurnOperation, type TurnPath, type TurnProfile, type TurnStock,
} from '@jarvis/core/cam';
import { combineContext, type CadKernel } from '../cad/kernel.js';
import type { MeshService } from '../meshes.js';
import type { ProjectStore } from '../store.js';
import type { AnyTool } from '../tools.js';
import type { MachineStore } from './machineStore.js';
import { toolSchema, type ToolStore } from './toolStore.js';
import { joinPieces } from './chains.js';
import { sketchOutlines, sketchPieces } from './sketchChains.js';
import { canonical, message, onFloors, onHoles, settingsOf, sha1, type GatheredOperation } from './plan.js';
import { camPlanner, type PlanActivity } from './planner.js';

const n = z.number().finite();
const side = z.enum(['min', 'center', 'max']);
const stock = z.object({
    mode: z.enum(['none', 'sides', 'all']),
    side: n.min(0), top: n.min(0), bottom: n.min(0),
    all: z.tuple([n.min(0), n.min(0), n.min(0), n.min(0), n.min(0), n.min(0)]),
    shape: z.enum(STOCK_SHAPES).optional(), axis: z.enum(['x', 'y', 'z']).optional(), diameter: n.min(0).optional(),
    solid: z.string().optional(), sketch: z.string().optional(), sketchOffset: n.optional(), thickness: n.min(0).optional(), reverse: z.boolean().optional(),
});
const wcsPick = z.object({ kind: z.enum(['face', 'edge', 'vertex']), at: z.tuple([n, n, n]), dir: z.tuple([n, n, n]).optional(), point: z.tuple([n, n, n]).optional() });
const wcs = z.object({
    z: z.enum(AXES), x: z.enum(AXES), from: z.enum(WCS_ORIGINS), point: z.tuple([side, side, side]),
    orientation: z.enum(['axes', 'selection']).optional(), zPick: wcsPick.optional(), xPick: wcsPick.optional(), flipZ: z.boolean().optional(), flipX: z.boolean().optional(),
    originPick: wcsPick.optional(),
});
const height = z.object({
    mode: z.enum(HEIGHT_MODES), offset: n,
    pick: z.object({ kind: z.enum(['face', 'edge', 'vertex']), at: z.tuple([n, n, n]), normal: z.tuple([n, n, n]).optional() }).optional(),
});
const feeds = z.object({
    rpm: n.positive(), clockwise: z.boolean(), cutting: n.positive(), leadIn: n.positive(), leadOut: n.positive(), plunge: n.positive(),
    retract: n.positive().optional(), coolant: z.string(),
});
const linking = z.object({
    rapidMode: z.enum(RAPID_MODES), highFeed: n.positive(), rapidRetract: z.boolean(), keepDown: z.boolean(), stayDown: n.min(0),
    leadIn: z.boolean(), leadRadius: n.min(0), leadOut: z.boolean(), sameAsLeadIn: z.boolean(), leadOutRadius: n.min(0),
    transition: z.enum(TRANSITIONS),
    // 3D linking, added later: absent on operations saved before it, which then retract fully as they did.
    retraction: z.enum(RETRACTIONS).optional(), safeDistance: n.min(0).optional(),
});
const face = z.object({
    stepover: n.positive(), passAngle: n, passExtension: n.min(0), stockOffset: n.min(0),
    direction: z.enum(['climb', 'conventional', 'both']), fromOtherSide: z.boolean(), multipleDepths: z.boolean(),
    maxStepdown: n.positive(), finishingStep: z.boolean(), finishStepdown: n.min(0), finishFeed: n.min(0), stockToLeave: z.boolean(), axialStock: n, tolerance: n.positive(),
});
const vec = z.tuple([n, n, n]);
const geometry = z.object({ faces: z.array(z.object({ at: vec, normal: vec.optional() })), edges: z.array(vec).optional(), points: z.array(vec).optional(), sketches: z.array(z.string()).optional() });
const drill = z.object({
    cycle: z.enum(DRILL_CYCLES), sameDiameter: z.boolean(), optimizeOrder: z.boolean(), orderByDepth: z.boolean(), tipThroughBottom: z.boolean(),
    breakThrough: n.min(0), peckDepth: n.positive(), peckReduction: n.min(0), minPeck: n.positive(), accumulatedPeck: n.min(0), chipBreak: n.min(0),
    dwell: z.boolean(), dwellSeconds: n.min(0),
    // Operations saved before these existed have them off or at these values.
    mergeSegments: z.boolean().default(DRILL_LATER.mergeSegments), insideOut: z.boolean().default(DRILL_LATER.insideOut),
    pitch: n.positive().default(DRILL_LATER.pitch), breakThroughLength: n.min(0).default(DRILL_LATER.breakThroughLength),
    breakThroughFeed: n.positive().default(DRILL_LATER.breakThroughFeed),
});
const lead = z.object({ on: z.boolean(), radius: n.min(0), sweep: n.min(0).max(180), length: n.min(0), perpendicular: z.boolean().optional(), verticalRadius: n.min(0).optional() });
// Linking and entries of contour, pocket and adaptive (link2d.ts); absent on operations saved before them.
const pickedPoints = z.array(z.object({ kind: z.enum(['vertex', 'edge', 'face']), at: vec }));
const entries = { entryPositions: z.boolean().optional(), entryPoints: pickedPoints.optional(), predrilled: z.boolean().optional(), predrilledPoints: pickedPoints.optional() };
const stayDown = { keepToolDown: z.boolean().optional(), stayDownDistance: n.min(0).optional(), liftHeight: n.min(0).optional(), ...entries };
// Added later to the 2D operations: absent on operations saved before them, which then cut as they did.
const feedOptimization = z.object({ on: z.boolean(), maxChange: n.min(0).lt(180), radius: n.min(0), distance: n.min(0), feed: n.positive(), innerOnly: z.boolean() });
const stepdowns = { finishingStepdowns: n.int().min(0).max(1000).optional(), finishingStepdown: n.positive().optional(), evenStepdowns: z.boolean().optional() };
const contour = z.object({
    tolerance: n.positive(), direction: z.enum(['climb', 'conventional']), roughingPasses: z.boolean(), roughingCount: n.int().min(1).max(100),
    roughingStepover: n.positive(), multipleDepths: z.boolean(), maxStepdown: n.positive(), stockToLeave: z.boolean(), radialStock: n, axialStock: n,
    leadIn: lead, leadOut: lead, sameAsLeadIn: z.boolean(),
    tabs: z.boolean().default(false), tabShape: z.enum(TAB_SHAPES).default('rectangular'), tabWidth: n.positive().default(6),
    tabHeight: n.positive().default(2), tabDistance: n.positive().default(50),
    // Operations saved before these have none, and cut as they did.
    reverse: z.boolean().optional(), tangentialExtension: n.min(0).optional(), separateEndExtension: z.boolean().optional(),
    tangentialEndExtension: n.min(0).optional(), finishingOverlap: n.min(0).optional(), ramp: z.boolean().optional(),
    rampAngle: n.positive().lt(90).optional(), rampMaxStepdown: n.positive().optional(), rampClearance: n.min(0).optional(),
    tabPositioning: z.enum(TAB_POSITIONS).optional(), tabPoints: z.array(z.object({ kind: z.enum(['vertex', 'edge', 'face']), at: vec })).optional(), finishingPasses: z.boolean().optional(),
    finishingCount: n.int().min(1).max(100).optional(), finishingStepover: n.positive().optional(), repeatFinishingPass: z.boolean().optional(),
    finishFeed: n.positive().optional(), finishAtFinalDepth: z.boolean().optional(), ...stepdowns, feedOptimization: feedOptimization.optional(),
    ...stayDown, bothWays: z.boolean().optional(), orderByDepth: z.boolean().optional(), orderByStep: z.boolean().optional(), preserveOrder: z.boolean().optional(),
    taperAngle: n.gt(-90).lt(90).optional(), cornerMode: z.enum(CORNER_MODES).optional(),
});
const pocket = z.object({
    tolerance: n.positive(), stepover: n.positive(), direction: z.enum(['climb', 'conventional']), finishingPass: z.boolean(), finishingStepover: n.positive(),
    multipleDepths: z.boolean(), maxStepdown: n.positive(), stockToLeave: z.boolean(), radialStock: n, axialStock: n,
    rampType: z.enum(RAMP_TYPES), rampAngle: n.positive().max(90), helixDiameter: n.positive(), rampClearance: n.min(0),
    // Operations saved before these have none, and cut as they did.
    rampMaxStepdown: n.positive().optional(), finishingOverlap: n.min(0).optional(), leadIn: lead.optional(), leadOut: lead.optional(),
    sameAsLeadIn: z.boolean().optional(), finishingCount: n.int().min(1).max(100).optional(), repeatFinishingPass: z.boolean().optional(),
    finishFeed: n.positive().optional(), finishAtFinalDepth: z.boolean().optional(), ...stepdowns, feedOptimization: feedOptimization.optional(),
    ...stayDown, minRampDiameter: n.positive().optional(), rampRadialClearance: n.min(0).optional(), allowCusps: z.boolean().optional(),
});
const passes = { multiplePasses: z.boolean(), stepovers: n.int().min(1).max(1000), stepover: n.positive(), direction: z.enum(['climb', 'conventional']),
    repeatFinishingPass: z.boolean(), stockToLeave: z.boolean(), radialStock: n.min(0), tolerance: n.positive() };
const bore = z.object({ ...passes, pitch: n.positive(), finishingPass: z.boolean(), finishingStepover: n.positive() });
const circular = z.object({ ...passes, multipleDepths: z.boolean(), maxStepdown: n.positive(), evenStepdowns: z.boolean(), leadRadius: n.min(0), leadToCenter: z.boolean() });
const adaptive = z.object({
    tolerance: n.positive(), optimalLoad: n.positive(), minCuttingRadius: n.min(0), multipleDepths: z.boolean(), maxStepdown: n.positive(),
    direction: z.enum(['climb', 'conventional']), stockToLeave: z.boolean(), radialStock: n.min(0), axialStock: n.min(0), rampAngle: n.positive().max(90),
    helixDiameter: n.positive(), rampClearance: n.min(0), liftHeight: n.min(0), noEngagementFeed: n.positive(), feedOptimization: feedOptimization.optional(),
    stayDownDistance: n.min(0).optional(), ...entries, orderByDepth: z.boolean().optional(), taperAngle: n.gt(-90).lt(90).optional(),
});
const chamfer = z.object({ tolerance: n.positive(), direction: z.enum(['climb', 'conventional']), chamferWidth: n.min(0), tipOffset: n.min(0), leadIn: lead, leadOut: lead, sameAsLeadIn: z.boolean() });
const slot = z.object({ tolerance: n.positive(), multipleDepths: z.boolean(), maxStepdown: n.positive(), rampAngle: n.positive().max(90), repeatFinishingPass: z.boolean(), stockToLeave: z.boolean(), axialStock: n.min(0), feedOptimization: feedOptimization.optional(), backoffDistance: n.min(0).optional() });
const thread = z.object({ ...passes, pitch: n.positive(), hand: z.enum(['right', 'left']), pitchDiameterOffset: n, leadRadius: n.min(0), leadToCenter: z.boolean() });
const trace = z.object({ tolerance: n.positive(), axialOffset: n, axialPasses: z.boolean(), maxStepdown: n.positive(), stepdowns: n.int().min(1).max(1000), passExtension: n.min(0), bothWays: z.boolean(), repeatFinishingPass: z.boolean(), feedOptimization: feedOptimization.optional(), compensation: z.enum(TRACE_SIDES).optional() });
const dir2 = z.enum(['climb', 'conventional']);
const dir3 = z.enum(['climb', 'conventional', 'both']);
const left = { stockToLeave: z.boolean(), radialStock: n.min(0), axialStock: n.min(0) };
const centre = { innerRadius: n.min(0), outerRadius: n.min(0), useModelCenter: z.boolean(), centerX: n, centerY: n, linkFromInsideToOutside: z.boolean(),
    multipleDepths: z.boolean(), maxStepdown: n.positive(), machineOutside: z.boolean() };
// Operations saved before fillets existed have none.
const rounded = { fillets: z.boolean().default(false), filletRadius: n.positive().default(1) };
const shaping = {
    upDownMilling: z.enum(UP_DOWN).default('any'), upDownShallowAngle: n.min(0).lt(90).default(0), minimumFragmentLength: n.min(0).default(0),
    fragmentExtension: n.min(0).default(0), leadInRadius: n.min(0).default(0), leadOutRadius: n.min(0).default(0),
};
const parallel = z.object({ tolerance: n.positive(), stepover: n.positive(), passAngle: n, direction: dir3, multipleDepths: z.boolean(), maxStepdown: n.positive(), ...shaping, ...rounded, ...left, machineOutside: z.boolean(),
    perpendicularPasses: z.boolean().optional() });
const contour3d = z.object({ tolerance: n.positive(), maxStepdown: n.positive(), direction: dir2, ...rounded, ...left, orderBottomUp: z.boolean().optional(), flatAreaDetection: z.boolean().optional() });
const pocket3d = z.object({ tolerance: n.positive(), stepover: n.positive(), maxStepdown: n.positive(), direction: dir2, flatAreaDetection: z.boolean(), ...left,
    rampAngle: n.positive().max(90), helixDiameter: n.positive(), rampClearance: n.min(0) });
const horizontal = z.object({ tolerance: n.positive(), stepover: n.positive(), direction: dir2, ...left,
    axialPasses: z.boolean().optional(), maxStepdown: n.positive().optional(), stepdowns: n.int().min(1).max(1000).optional(), orderByDepth: z.boolean().optional() });
const radial = z.object({ tolerance: n.positive(), angularStep: n.positive(), angleFrom: n, angleTo: n, direction: dir3, ...shaping, ...rounded, ...left, ...centre });
const spiral = z.object({ tolerance: n.positive(), stepover: n.positive(), clockwise: z.boolean(), ...left, ...centre, spiralMode: z.enum(SPIRAL_MODES).optional() });
// The 3D strategies' machining boundary, slope limits and rest machining (limits3d.ts); operations saved before them have none.
const boundary = z.object({ mode: z.enum(BOUNDARY_MODES), containment: z.enum(BOUNDARY_CONTAINMENTS), offset: n, sketches: z.array(z.string()).optional(),
    faces: z.array(z.object({ at: vec, normal: vec.optional() })).optional(), edges: z.array(vec).optional() });
const slope = z.object({ on: z.boolean(), from: n.min(0).max(90), to: n.min(0).max(90) });
const rest = z.object({ source: z.enum(REST_SOURCES).optional(), operations: z.array(z.string()).optional(), diameter: n.positive(), cornerRadius: n.min(0), stockToLeave: n.min(0) })
    .refine((r) => r.cornerRadius <= r.diameter / 2, { message: 'The rest material tool corner radius must be from 0 to half the tool diameter', path: ['cornerRadius'] });
// The 3D strategies' shaft and holder check (holder3d.ts); operations saved before it have none.
const shaftHolder = z.object({ mode: z.enum(HOLDER_MODES), useShaft: z.boolean(), shaftClearance: n.min(0), useHolder: z.boolean(), holderClearance: n.min(0) });
// The operation manager's own keys (manager.ts); operations saved before them have none.
const flags = { notes: z.string().max(4000).optional(), protected: z.boolean().optional(), folder: z.string().min(1).optional() };
const common = {
    id: z.string().min(1), name: z.string(), suppressed: z.boolean(), ...flags, tool: toolSchema, feeds,
    heights: z.object({ clearance: height, retract: height, feed: height, top: height, bottom: height }), linking,
    boundary: boundary.optional(), slope: slope.optional(), rest: rest.nullish(), shaftHolder: shaftHolder.nullish(),
};
// Turning: each operation's settings as the core turn*.ts files define them.
const count = (lo: number, hi: number) => n.int().min(lo).max(hi);
const turnSpeed = z.object({
    spindleSpeed: n.positive(), clockwise: z.boolean(), useConstantSurfaceSpeed: z.boolean(), surfaceSpeed: n.min(0),
    maximumSpindleSpeed: n.positive(), minimumSpindleSpeed: n.min(0), useFeedPerRevolution: z.boolean(),
    cuttingFeedrate: n.min(0), cuttingFeedratePerRevolution: n.min(0), leadInFeedrate: n.min(0), leadInFeedratePerRevolution: n.min(0),
    leadOutFeedrate: n.min(0), leadOutFeedratePerRevolution: n.min(0), coolant: z.string(),
});
const clearanceBack = n.min(0).lt(90);
const turnFace = z.object({
    speed: turnSpeed, faceZ: n, frontsideStockOffset: n.min(0), axialStockToLeave: n.min(0), multiplePasses: z.boolean(), stepover: n.positive(),
    numberOfStepovers: count(0, 10000), finishingPasses: z.boolean(), finishingStepover: n.positive(), multipleFinishingPasses: z.boolean(),
    numberOfFinishingPasses: count(1, 100), finishingFeedratePerRevolution: n.min(0), finishingFeedrate: n.min(0), innerRadius: n, outerRadius: n,
    safeDistance: n.positive(), retractDistance: n.positive(),
});
const turnProfile = z.object({
    speed: turnSpeed, tolerance: n.positive(), machineInside: z.boolean(), toolClearanceAngleBack: clearanceBack, roughingPasses: z.boolean(),
    maximumRoughingStepdown: n.positive(), finishingPasses: z.boolean(), numberOfStepovers: count(1, 100), maximumStepover: n.min(0),
    repeatFinishingPass: z.boolean(), finishingFeedratePerRevolution: n.min(0), finishingFeedrate: n.min(0), radialStockToLeave: n.min(0),
    axialStockToLeave: n.min(0), safeDistance: n.positive(), retractDistance: n.positive(), leadIn: z.boolean(), linearLeadInAngle: n.min(0).max(90),
    linearLeadInLength: n.min(0), leadOut: z.boolean(), sameAsLeadIn: z.boolean(), linearLeadOutAngle: n.min(0).max(90), linearLeadOutDistance: n.min(0),
});
const turnGrooving = {
    speed: turnSpeed, tolerance: n.positive(), maximumGroovingStepover: n.positive(), usePecking: z.boolean(), peckingDepth: n.positive(),
    peckingRetract: n.positive(), roughingPasses: z.boolean(), finishingPasses: z.boolean(), maximumStepover: n.min(0),
    finishingFeedratePerRevolution: n.min(0), finishingFeedrate: n.min(0), radialStockToLeave: n.min(0), axialStockToLeave: n.min(0),
    safeDistance: n.positive(), startRadius: n.positive(), machineInside: z.boolean().optional(),
};
const turnGroove = z.object({ ...turnGrooving, grooveFront: n, grooveBack: n, grooveBottomRadius: n.min(0) });
const turnProfileGroove = z.object({ ...turnGrooving, toolClearanceAngleBack: clearanceBack });
const turnPart = z.object({
    speed: turnSpeed, partZ: n, axialStockToLeave: n.min(0), usePecking: z.boolean(), peckingDepth: n.positive(), peckingRetract: n.positive(),
    passOver: n.min(0), reducedFeedRadius: n.min(0), reducedFeedratePerRevolution: n.min(0), reducedFeedrate: n.min(0), reducedSpindleSpeed: n.min(0),
    safeDistance: n.positive(),
});
const turnThread = z.object({
    speed: turnSpeed, machineInside: z.boolean(), threadingHand: z.enum(['right', 'left']), threadDiameter: n.positive(), threadStart: n, threadEnd: n,
    threadPitch: n.positive(), threadDepth: n.positive(), numberOfThreads: count(1, 20), infeedMode: z.enum(TURN_INFEED_MODES),
    numberOfStepdowns: count(0, 1000), firstCutDepth: n.min(0), infeedAngle: n.min(0).max(90), repeatFinishingPass: z.boolean(),
    springPasses: count(0, 20), leadIn: n.positive(), safeDistance: n.positive(),
});
const turnChamfer = z.object({
    speed: turnSpeed, corner: z.object({ z: n, x: n.min(0) }), chamferWidth: n.positive(), chamferAngle: n.gt(0).lt(90), chamferExtension: n.min(0),
    radialStockToLeave: n.min(0), axialStockToLeave: n.min(0), safeDistance: n.positive(), toolClearanceAngleBack: clearanceBack,
});
type ManualStep = Extract<CamOperation, { type: 'manualNc' }>;
const turnCommon = { id: z.string().min(1), name: z.string(), suppressed: z.boolean(), ...flags, tool: toolSchema };
const operationSchema = z.discriminatedUnion('type', [
    z.object({ id: z.string().min(1), name: z.string(), suppressed: z.boolean(), ...flags, type: z.literal('manualNc'),
        manual: z.object({ command: z.enum(MANUAL_COMMANDS), text: z.string().max(200), seconds: n.min(0).max(3600) }) }),
    z.object({ ...turnCommon, type: z.literal('turnFace'), turn: turnFace }),
    z.object({ ...turnCommon, type: z.literal('turnProfile'), turn: turnProfile }),
    z.object({ ...turnCommon, type: z.literal('turnGroove'), turn: turnGroove }),
    z.object({ ...turnCommon, type: z.literal('turnProfileGroove'), turn: turnProfileGroove }),
    z.object({ ...turnCommon, type: z.literal('turnPart'), turn: turnPart }),
    z.object({ ...turnCommon, type: z.literal('turnThread'), turn: turnThread }),
    z.object({ ...turnCommon, type: z.literal('turnChamfer'), turn: turnChamfer }),
    z.object({ ...common, type: z.literal('face'), face }),
    z.object({ ...common, type: z.literal('drill'), geometry, drill }),
    z.object({ ...common, type: z.literal('contour2d'), geometry, contour }),
    z.object({ ...common, type: z.literal('pocket2d'), geometry, pocket }),
    z.object({ ...common, type: z.literal('bore'), geometry, bore }),
    z.object({ ...common, type: z.literal('adaptive2d'), geometry, adaptive }),
    z.object({ ...common, type: z.literal('chamfer2d'), geometry, chamfer }),
    z.object({ ...common, type: z.literal('slot'), geometry, slot }),
    z.object({ ...common, type: z.literal('thread'), geometry, thread }),
    z.object({ ...common, type: z.literal('trace'), geometry, trace }),
    z.object({ ...common, type: z.literal('parallel3d'), parallel }),
    z.object({ ...common, type: z.literal('contour3d'), contour3d }),
    z.object({ ...common, type: z.literal('pocket3d'), pocket3d }),
    z.object({ ...common, type: z.literal('horizontal3d'), horizontal }),
    z.object({ ...common, type: z.literal('radial3d'), radial }),
    z.object({ ...common, type: z.literal('spiral3d'), spiral }),
    z.object({ ...common, type: z.literal('scallop3d'), scallop: z.object({ tolerance: n.positive(), stepover: n.positive(), direction: dir3, linkFromInsideToOutside: z.boolean(),
        limitStepovers: z.boolean(), numberOfStepovers: n.int().min(1).max(10000), ...shaping, ...rounded, ...left }) }),
    z.object({ ...common, type: z.literal('ramp3d'), ramp: contour3d }),
    z.object({ ...common, type: z.literal('project3d'), geometry, project: z.object({ tolerance: n.positive(), axialOffset: n, axialPasses: z.boolean(), maxStepdown: n.positive(),
        stepdowns: n.int().min(1).max(1000), orderByDepth: z.boolean(), bothWays: z.boolean(), ...shaping, ...rounded, ...left }) }),
    z.object({ ...common, type: z.literal('morph3d'), geometry, morph: z.object({ tolerance: n.positive(), useStepover: z.boolean(), stepover: n.positive(),
        numberOfStepovers: n.int().min(1).max(20000), passExtension: n.min(0), axialPasses: z.boolean(), maxStepdown: n.positive(), stepdowns: n.int().min(1).max(100),
        bothWays: z.boolean(), ...shaping, ...rounded, ...left }) }),
    z.object({ ...common, type: z.literal('flow3d'), geometry, flow: z.object({ tolerance: n.positive(), isoDirection: z.enum(ISO_DIRECTIONS), numberOfStepovers: n.int().min(1).max(20000),
        bothWays: z.boolean(), ...shaping, ...left }) }),
    z.object({ ...common, type: z.literal('morphedSpiral3d'), morphedSpiral: z.object({ tolerance: n.positive(), stepover: n.positive(), direction: dir2, linkFromInsideToOutside: z.boolean(), ...left }) }),
    z.object({ ...common, type: z.literal('adaptive3d'), adaptive3d: z.object({ tolerance: n.positive(), optimalLoad: n.positive(), minCuttingRadius: n.min(0), maxStepdown: n.positive(),
        direction: dir2, flatAreaDetection: z.boolean(), ...left, rampAngle: n.positive().lt(90), helixDiameter: n.positive(), rampClearance: n.min(0), liftHeight: n.min(0),
        noEngagementFeed: n.positive() }) }),
    z.object({ ...common, type: z.literal('pencil3d'), pencil: z.object({ tolerance: n.positive(), bitangencyAngle: n.positive().lt(90), minimumLength: n.min(0), ...shaping, ...left, overthickness: n.min(0).optional() }) }),
    z.object({ ...common, type: z.literal('circular'), geometry, circular }),
]);

const FRESH: Record<MillOperationType, (id: string, name: string, tool: CamTool) => MillOperation> = {
    face: newFaceOperation, drill: newDrillOperation, contour2d: newContourOperation, pocket2d: newPocketOperation,
    bore: newBoreOperation, circular: newCircularOperation, adaptive2d: newAdaptiveOperation,
    chamfer2d: newChamferOperation, slot: newSlotOperation, thread: newThreadOperation, trace: newTraceOperation,
    parallel3d: newParallelOperation, contour3d: newContour3dOperation, pocket3d: newPocket3dOperation, horizontal3d: newHorizontalOperation,
    radial3d: newRadialOperation, spiral3d: newSpiralOperation, scallop3d: newScallopOperation, pencil3d: newPencilOperation, ramp3d: newRampOperation, morphedSpiral3d: newMorphedSpiralOperation, adaptive3d: newAdaptive3dOperation,
    project3d: newProjectOperation, morph3d: newMorphOperation, flow3d: newFlowOperation,
};
const KINDS = OPERATION_KINDS;
const own = ownSettings;
const turning = z.object({
    axis: z.enum(AXES), stockDiameter: n.min(0), sideStock: n.min(0), frontStock: n.min(0), backStock: n.min(0),
    maxRpm: n.positive(), minRpm: n.min(0), maxThreadingRpm: n.positive(), innerDiameter: n.min(0).optional(), holeDepth: n.min(0).optional(),
});
const jobSchema = z.object({
    id: z.string().min(1), name: z.string(), type: z.enum(['milling', 'turning']), comment: z.string(), part: z.string().min(1),
    stock, wcs, program: z.string(), programComment: z.string(), workOffset: n.int().min(0), machine: z.string().optional(),
    multipleOffsets: z.object({ count: n.int().min(1), increment: n.int().min(1), order: z.enum(DUPLICATE_ORDERS) }).optional(),
    fixtures: z.array(z.string().min(1)).optional(),
    turning: turning.optional(), notes: z.string().max(4000).optional(),
    folders: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(80) })).optional(), defaultFolder: z.string().optional(),
    operations: z.array(operationSchema),
});

/** An operation with the operation manager's keys of `change` laid over its own (null or '' takes one away). */
function withFlags(base: CamOperation, change: Record<string, unknown>): Record<string, unknown> {
    const { notes, protected: kept, folder, ...rest } = base;
    const pick = <T>(key: string, old: T): T | null | undefined => change[key] !== undefined ? change[key] as T | null : old;
    const nextNotes = pick('notes', notes);
    const nextFolder = pick('folder', folder);
    const nextProtected = pick('protected', kept);
    return { ...rest, ...(nextNotes ? { notes: nextNotes } : {}), ...(nextFolder ? { folder: nextFolder } : {}), ...(nextProtected ? { protected: true } : {}) };
}

/** Keys set to null are taken away (a form clearing a pick or a tick), at the top and in the stock and WCS. */
function withoutNulls(input: unknown): unknown {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return input;
    }
    const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
    const job = strip(input as Record<string, unknown>);
    for (const key of ['stock', 'wcs']) {
        const inner = job[key];
        if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
            job[key] = strip(inner as Record<string, unknown>);
        }
    }
    return job;
}

/**
 * A value the schema refuses, in plain words for the forms: the operation's name, the setting's name made from its key
 * (under the operation's own settings) and what it must be, e.g. "2D Pocket1: Minimum ramp diameter must be more than 0".
 */
export function plainIssue(issue: z.core.$ZodIssue, input: unknown): string {
    let segments = issue.path.filter((p): p is string => typeof p === 'string');
    let where = '';
    if (issue.path[0] === 'operations' && typeof issue.path[1] === 'number') {
        const op = (input as { operations?: { name?: unknown }[] } | null)?.operations?.[issue.path[1]];
        where = typeof op?.name === 'string' && op.name ? `${op.name}: ` : '';
        segments = segments.slice(1);
        if (segments.length > 1) {
            segments = segments.slice(1);
        }
    }
    const words = segments.map((k) => k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()).join(' ')
        .replace(/\bmin\b/g, 'minimum').replace(/\bmax\b/g, 'maximum') || 'a value';
    const name = words[0].toUpperCase() + words.slice(1);
    const bound = (v: unknown) => (typeof v === 'bigint' ? v.toString() : String(v));
    if (issue.code === 'too_small' && (issue.origin === 'number' || issue.origin === 'int')) {
        return `${where}${name} ${issue.inclusive ? `cannot be less than ${bound(issue.minimum)}` : `must be more than ${bound(issue.minimum)}`}`;
    }
    if (issue.code === 'too_big' && (issue.origin === 'number' || issue.origin === 'int')) {
        return `${where}${name} ${issue.inclusive ? `cannot be more than ${bound(issue.maximum)}` : `must be less than ${bound(issue.maximum)}`}`;
    }
    if (issue.code === 'invalid_type' && (issue.expected === 'number' || issue.expected === 'int')) {
        return `${where}${name} must be a number`;
    }
    return `${where}${name}: ${issue.message}`;
}

function checkedJob(input: unknown): CamJob {
    const parsed = jobSchema.safeParse(withoutNulls(input));
    if (!parsed.success) {
        throw new Error(plainIssue(parsed.error.issues[0], input));
    }
    const job = parsed.data as CamJob;
    const problem = job.type === 'turning' ? null : wcsProblem(job.wcs);
    if (problem) {
        throw new Error(problem);
    }
    const offsets = workOffsetProblem(job);
    if (offsets) {
        throw new Error(offsets);
    }
    if (job.type === 'turning' && job.multipleOffsets) {
        throw new Error('Multiple work offsets are built for milling jobs only');
    }
    if (job.fixtures && new Set(job.fixtures).size !== job.fixtures.length) {
        throw new Error('A fixture is chosen twice');
    }
    if (job.fixtures?.includes(job.part)) {
        throw new Error('The part machined cannot be its own fixture');
    }
    if (job.stock.shape === 'solid' && job.stock.solid === job.part) {
        throw new Error('The part machined cannot be its own stock: choose another part');
    }
    if (job.stock.shape === 'solid' && job.stock.solid && job.fixtures?.includes(job.stock.solid)) {
        throw new Error('The stock part cannot also be a fixture');
    }
    if (job.type === 'turning') {
        job.turning ??= defaultTurning();
        if (job.turning.minRpm > job.turning.maxRpm) {
            throw new Error('The lowest spindle speed is above the highest');
        }
    }
    for (const op of job.operations) {
        const wrong = operationMismatch(job.type, op.type);
        if (wrong) {
            throw new Error(`${op.name}: ${wrong}`);
        }
    }
    if (new Set(job.operations.map((o) => o.id)).size !== job.operations.length) {
        throw new Error('Two operations of the job have the same id');
    }
    return tidyFolders(job);
}

/** A job's folders made consistent: unknown folders left out, and each folder's operations together. */
function tidyFolders(job: CamJob): CamJob {
    const folders = job.folders ?? [];
    if (new Set(folders.map((f) => f.id)).size !== folders.length) {
        throw new Error('Two folders of the job have the same id');
    }
    const known = new Set(folders.map((f) => f.id));
    const operations = job.operations.map((o) => {
        if (o.folder && !known.has(o.folder)) {
            const { folder: _gone, ...rest } = o;
            return rest as CamOperation;
        }
        return o;
    });
    const { defaultFolder, folders: _folders, ...rest } = job;
    return {
        ...rest, ...(folders.length ? { folders } : {}), ...(defaultFolder && known.has(defaultFolder) ? { defaultFolder } : {}),
        operations: inFolderOrder(operations, folders),
    };
}

/** A protected operation's toolpath as it was kept, with what it was made from (hashes). */
interface KeptPath {
    kind: 'mill' | 'turn';
    /** Its settings when it was made; another (Undo past a change) makes it again. */
    settings: string;
    /** The model and job it was made on: when they change the path is still kept, with a warning. */
    context: string;
    /** What later rest machining reads it as. */
    made: string;
    path: Toolpath | TurnPath;
}

/** Hashes of model meshes, kept while the mesh is. */
const meshHashes = new WeakMap<object, string>();
function meshHash(positions: ArrayLike<number>): string {
    const known = meshHashes.get(positions as object);
    if (known) {
        return known;
    }
    const hash = createHash('sha1');
    if (ArrayBuffer.isView(positions)) {
        hash.update(new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength));
    } else {
        hash.update(JSON.stringify(Array.from(positions)));
    }
    const out = hash.digest('hex');
    meshHashes.set(positions as object, out);
    return out;
}

/** A turning job's bar and the part's outline, with the lathe moves of each operation. */
interface TurnResult {
    stock: TurnStock;
    profile: TurnProfile;
    paths: { id: string; path: TurnPath | null; error: string | null }[];
    /** Protected operations kept on a part or bar that has changed. */
    warnings: string[];
}

/** The part a job machines (an instance: its source design). */
export function jobPart(project: Project, job: Pick<CamJob, 'part'>): Part {
    const part = project.parts.find((p) => p.id === job.part);
    if (!part) {
        throw new Error('The part of this job is no longer in the project');
    }
    return part;
}

/** Its mesh points in the part's own frame, at export quality. */
async function modelPoints(project: Project, meshes: MeshService, job: CamJob): Promise<ArrayLike<number>> {
    return (await modelMesh(project, meshes, job)).positions;
}

async function modelMesh(project: Project, meshes: MeshService, job: CamJob, quality: MeshQuality = 'machining'): Promise<{ positions: ArrayLike<number>; indices: ArrayLike<number> }> {
    const part = jobPart(project, job);
    await meshes.ready(project, quality, [part.id]);
    const mesh = meshes.meshFor(part, project, quality);
    if (!mesh) {
        throw new Error(`"${part.name}" could not be built, so it cannot be machined`);
    }
    return mesh;
}

export interface OperationPath {
    id: string;
    path: Toolpath | null;
    error: string | null;
}

/**
 * The area of a selection boundary seen along the tool, in machining coordinates, as closed loops (an outline inside
 * another a hole, one inside that an island): the closed outlines of the ticked sketches and of the picked edges, one
 * inside another a hole, joined with the shadows of the picked faces. Nothing for any other boundary. An open line,
 * an outline or a face standing along the tool, or a pick no longer on the part is refused in plain words.
 */
async function selectionLoops(op: MillOperation, part: Part, project: Project, frame: JobGeometry['frame'], tolerance: number, kernel: CadKernel): Promise<P2[][] | undefined> {
    if (!takesBoundary(op) || op.boundary?.mode !== 'selection') {
        return undefined;
    }
    const ids = op.boundary.sketches ?? [];
    const faces = op.boundary.faces ?? [];
    const edges = op.boundary.edges ?? [];
    if (!ids.length && !faces.length && !edges.length) {
        throw new Error('Pick faces or edges of the part, or tick sketches, for the machining boundary');
    }
    const chains: { points: [number, number, number][]; closed: boolean }[] = [];
    if (ids.length) {
        const drawn = sketchPieces(effectivePart(part, project.parts).features ?? [], ids, frame, tolerance);
        if (drawn.problems.length) {
            throw new Error(`Machining boundary: ${drawn.problems.join('. ')}`);
        }
        chains.push(...joinPieces(drawn.pieces));
    }
    let shadows: Region2[] = [];
    if (faces.length || edges.length) {
        const read = await kernel.camGeometry(effectivePart(part, project.parts), project.print ?? DEFAULT_PRINT, frame, { faces, ...(edges.length ? { edges } : {}) },
            { sameDiameter: false, tolerance, boundary: true }, combineContext(part, project.parts));
        if (read.problems.length) {
            throw new Error(`Machining boundary: ${read.problems.join('. ')}`);
        }
        chains.push(...read.chains ?? []);
        shadows = read.shadows ?? [];
    }
    if (chains.some((c) => !c.closed)) {
        throw new Error('The machining boundary has an open line: only closed outlines can bound the area (pick every edge of a loop)');
    }
    const loops = chains.map((c) => {
        const loop = c.points.map((q): P2 => [q[0], q[1]]);
        if (Math.abs(loopArea(loop)) < 1e-9) {
            throw new Error('An outline of the machining boundary stands along the tool: seen along it, it has no area');
        }
        return loop;
    });
    const area = clipRegions(selectionRegions(loops), shadows, 'or');
    return area.flatMap((r) => [r.outer, ...r.holes]);
}

export class CamJobs {
    constructor(private store: ProjectStore, private meshes: MeshService, private tools: ToolStore, private kernel: CadKernel, private machines: MachineStore,
        private machining: () => MachiningSettings = () => DEFAULT_SETTINGS.machining,
        /** Where protected toolpaths are kept, one file per operation, so they outlast a restart; memory only when absent. */
        private protectedDir?: string) { }

    /** Protected toolpaths read so far or kept now, by operation id (null: none kept). */
    private readonly keptPaths = new Map<string, KeptPath | null>();

    private keptFile = (id: string): string | null => this.protectedDir ? join(this.protectedDir, `${sha1(id)}.json`) : null;

    /** The kept toolpath of a protected operation, when it was made with these settings. */
    private keptPath(op: CamOperation, kind: KeptPath['kind']): KeptPath | null {
        if (!this.keptPaths.has(op.id)) {
            const file = this.keptFile(op.id);
            let found: KeptPath | null = null;
            try {
                found = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as KeptPath : null;
            } catch {
                found = null;
            }
            this.keptPaths.set(op.id, found);
        }
        const kept = this.keptPaths.get(op.id);
        return kept && kept.kind === kind && kept.settings === sha1(settingsOf(op)) ? kept : null;
    }

    private keepPath(id: string, kept: KeptPath | null): void {
        this.keptPaths.set(id, kept);
        const file = this.keptFile(id);
        if (!file) {
            return;
        }
        try {
            if (kept) {
                mkdirSync(this.protectedDir!, { recursive: true });
                writeFileSync(file, JSON.stringify(kept));
            } else {
                rmSync(file, { force: true });
            }
        } catch {
            // Still kept in memory for this session.
        }
    }

    /**
     * An operation was just protected: the toolpath now shown is kept (the last one planned with these settings),
     * else the next one planned is. A path kept from an earlier protection is not used again.
     */
    private protect(op: CamOperation): void {
        const last = this.paths.get(op.id);
        this.keepPath(op.id, last && last.settings === sha1(settingsOf(op))
            ? { kind: 'mill', settings: last.settings, context: last.context, made: last.made, path: last.path } : null);
    }

    /** The mesh toolpaths are worked out on (Options > Machining). */
    private quality(): MeshQuality {
        return this.machining().modelAccuracy === 'fine' ? 'machiningFine' : 'machining';
    }

    list = (): CamJob[] => this.store.get().cam?.jobs ?? [];

    job(id: string): CamJob {
        const found = this.list().find((j) => j.id === id || j.name === id);
        if (!found) {
            throw new Error(`There is no job ${id}`);
        }
        return found;
    }

    private put(given: CamJob): void {
        const job = tidyFolders(given);
        this.store.mutate((draft) => {
            const jobs = draft.cam?.jobs ?? [];
            const at = jobs.findIndex((j) => j.id === job.id);
            draft.cam = { jobs: at < 0 ? [...jobs, job] : jobs.map((j, i) => i === at ? job : j) };
        });
    }

    blank(part?: string): CamJob {
        const found = part ?? this.store.get().parts[0]?.id;
        if (!found) {
            throw new Error('There is no part to machine');
        }
        return {
            id: randomUUID(), name: nextName('Job ', this.list().map((j) => j.name)), type: 'milling', comment: '', part: found, stock: defaultStock(), wcs: defaultWcs(),
            program: this.store.get().name, programComment: '', workOffset: 1, operations: [],
        };
    }

    /** Changes the keys given (stock, wcs and turning key by key) of a job, or of a new one. */
    save(change: Record<string, unknown>): CamJob {
        // An id of the caller's own is a new job when the part comes with it.
        const existing = change.id && (!change.part || this.list().some((j) => j.id === change.id));
        const base = existing ? this.job(String(change.id))
            : { ...this.blank(change.part as string | undefined), ...(change.id ? { id: String(change.id) } : {}) };
        if (existing && change.type !== undefined && change.type !== base.type) {
            throw new Error('The type of a job cannot be changed: make a new job');
        }
        const type = change.type ?? base.type;
        const job = checkedJob({
            ...base, ...change, id: base.id, operations: base.operations,
            stock: { ...base.stock, ...(change.stock as object | undefined) },
            wcs: { ...base.wcs, ...(change.wcs as object | undefined) },
            ...(type === 'turning' ? { turning: { ...(base.turning ?? defaultTurning()), ...(change.turning as object | undefined) } } : {}),
        });
        jobPart(this.store.get(), job);
        this.put(job);
        return job;
    }

    /** Moves a job up (-1) or down (1) among the jobs of its part. */
    moveJob(id: string, by: -1 | 1): void {
        const job = this.job(id);
        const all = this.list();
        const same = all.filter((j) => j.part === job.part);
        const at = same.indexOf(job);
        const other = same[at + by];
        if (!other) {
            return;
        }
        const i = all.indexOf(job);
        const k = all.indexOf(other);
        this.store.mutate((draft) => {
            const jobs = [...draft.cam!.jobs];
            [jobs[i], jobs[k]] = [jobs[k], jobs[i]];
            draft.cam = { jobs };
        });
    }

    remove(id: string): void {
        const job = this.job(id);
        this.store.mutate((draft) => {
            draft.cam = { jobs: draft.cam!.jobs.filter((j) => j.id !== job.id) };
        });
    }

    /** Adds an operation (toolId: a tool from the libraries) or changes one; without a job, in the first or a new one. */
    saveOperation(jobId: string | undefined, change: Record<string, unknown>): { job: CamJob; operation: CamOperation } {
        const job = jobId ? this.job(jobId) : this.list()[0] ?? this.blank();
        const old = change.id ? job.operations.find((o) => o.id === change.id) : undefined;
        const type = (old?.type ?? change.type ?? (job.type === 'turning' ? 'turnFace' : 'face')) as OperationType;
        if (change.id && !old && type !== 'manualNc' && !change.tool && !change.toolId) {
            throw new Error(`There is no operation ${String(change.id)}`);
        }
        if (!KINDS[type]) {
            throw new Error(`There is no operation type ${String(change.type)}: use ${Object.keys(KINDS).join(', ')}`);
        }
        if (old && change.type && change.type !== old.type) {
            throw new Error('The type of an operation cannot be changed: add a new one');
        }
        const wrong = operationMismatch(job.type, type);
        if (wrong) {
            throw new Error(wrong);
        }
        const kind = KINDS[type];
        // Likewise a new operation under the caller's id comes with its tool in full.
        if (type === 'manualNc') {
            const base = old && isManualOperation(old) ? old : newManualOperation(change.id ? String(change.id) : randomUUID(), nextName(kind.label, job.operations.map((o) => o.name)));
            const parsed = operationSchema.safeParse({
                ...withFlags(base, change), name: change.name ?? base.name, suppressed: change.suppressed ?? base.suppressed, manual: { ...base.manual, ...(change.manual as object | undefined) },
            });
            if (!parsed.success) {
                const issue = parsed.error.issues[0];
                throw new Error(`${issue.path.join(' ')}: ${issue.message}`);
            }
            manualLines(parsed.data as ManualStep);
            return this.keep(job, old, this.guarded(job, old, parsed.data as CamOperation, change));
        }
        if (old && isManualOperation(old)) {
            throw new Error('The type of an operation cannot be changed: add a new one');
        }
        let tool = change.tool as CamTool | undefined;
        if (change.toolId) {
            tool = this.tools.list().flatMap((l) => l.tools).find((t) => t.id === change.toolId);
            if (!tool) {
                throw new Error(`There is no tool ${String(change.toolId)} in the libraries`);
            }
        }
        if (!old && !tool) {
            throw new Error('Choose a tool for the operation');
        }
        if (isTurnType(type)) {
            return this.saveTurnOperation(job, type, old && isTurnOperation(old) ? old : undefined, tool, change);
        }
        if (old && isTurnOperation(old)) {
            throw new Error('The type of an operation cannot be changed: add a new one');
        }
        if (tool && isTurning(tool.type)) {
            throw new Error(`${kind.label} needs a milling tool, not a ${tool.type} tool`);
        }
        // A newly chosen tool brings its own feeds and the settings sized from it.
        const fresh = tool && tool.id !== old?.tool.id
            ? FRESH[type as MillOperationType](old?.id ?? (change.id ? String(change.id) : randomUUID()), old?.name ?? nextName(kind.label, job.operations.map((o) => o.name)), tool) : null;
        // A new operation starts within the job's machine; a change of tool on an old one too.
        if (fresh && !old && takesFinishTolerance(fresh)) {
            // A new 3D finishing operation starts with the tolerance from the options.
            ownSettings(fresh).tolerance = this.machining().tolerance3d;
        }
        const fitted = fresh ? fitToMachine(fresh, this.machines.find(job.machine)) : null;
        const base: MillOperation = old ? fitted ? withTool(old, fitted) : old : fitted!;
        // Rest machining is taken off with null; first set, it starts from twice the tool's diameter.
        const { rest: oldRest, shaftHolder: oldHolder, ...kept } = base;
        const restNext = change.rest === null ? null : change.rest || oldRest
            ? { ...newRest(num((tool ?? base.tool).body, 'diameter') * unitScale(tool ?? base.tool)), ...oldRest, ...(change.rest as object) }
            : null;
        // The shaft and holder check is taken off with null; first set, it starts from the reference's values.
        const holderNext = change.shaftHolder === null || !takesShaftHolder(base) ? null : change.shaftHolder || oldHolder
            ? { ...newShaftHolder(), ...oldHolder, ...(change.shaftHolder as object) } : null;
        const parsed = operationSchema.safeParse({
            ...withFlags(kept as CamOperation, change), name: change.name ?? base.name, suppressed: change.suppressed ?? base.suppressed, tool: tool ?? base.tool,
            feeds: { ...base.feeds, ...(change.feeds as object | undefined) },
            heights: { ...base.heights, ...(change.heights as object | undefined) },
            [kind.key]: { ...own(base), ...(change[kind.key] as object | undefined) },
            linking: { ...base.linking, ...(change.linking as object | undefined) },
            ...('geometry' in base ? { geometry: change.geometry ?? base.geometry } : {}),
            ...(change.boundary || base.boundary ? { boundary: { ...newBoundary(), ...base.boundary, ...(change.boundary as object | undefined) } } : {}),
            ...(change.slope || base.slope ? { slope: { ...newSlope(), ...base.slope, ...(change.slope as object | undefined) } } : {}),
            ...(restNext ? { rest: restNext } : {}),
            ...(holderNext ? { shaftHolder: holderNext } : {}),
        });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new Error(`${issue.path.join(' ')}: ${issue.message}`);
        }
        return this.keep(job, old, this.guarded(job, old, parsed.data as CamOperation, change));
    }

    /**
     * The checks of the operation manager's keys on a saved operation: its folder must be in the job, a protected
     * operation's settings stay as they are until it is unprotected, and protecting one keeps its toolpath.
     */
    private guarded(job: CamJob, old: CamOperation | undefined, next: CamOperation, change: Record<string, unknown>): CamOperation {
        if (next.folder && !job.folders?.some((f) => f.id === next.folder)) {
            throw new Error(`The job has no folder ${next.folder}`);
        }
        if (next.protected && isManualOperation(next)) {
            throw new Error('A manual NC step has no toolpath to protect');
        }
        if (old?.protected && change.protected !== false) {
            const before = operationSchema.safeParse(old);
            if (settingsOf(before.success ? before.data as CamOperation : old) !== settingsOf(next)) {
                throw new Error(`${old.name} is protected: unprotect it to change its settings`);
            }
        }
        if (next.protected && !old?.protected) {
            this.protect(next);
        }
        return next;
    }

    private keep(job: CamJob, old: CamOperation | undefined, given: CamOperation): { job: CamJob; operation: CamOperation } {
        // A new operation does not repeat a numbered name already in the job (two saves made at once, say).
        const operation = old ? given : { ...given, name: freshName(given.name, job.operations.filter((o) => o.id !== given.id).map((o) => o.name)) };
        const saved = { ...job, operations: old ? job.operations.map((o) => o.id === operation.id ? operation : o) : [...job.operations, operation] };
        this.put(saved);
        return { job: saved, operation };
    }

    /** The stock, outline and limits a new turning operation starts from: the part must have been built (see `ready`). */
    private turnContext(job: CamJob) {
        const project = this.store.get();
        const part = jobPart(project, job);
        const mesh = this.meshes.meshFor(part, project, this.quality());
        if (!mesh) {
            throw new Error(`"${part.name}" is not built yet, so its outline cannot be read: try again in a moment`);
        }
        const geometry = jobGeometry(job, mesh.positions);
        return { stock: turnJobStock(geometry, job), profile: turnJobProfile(mesh.positions, mesh.indices ?? null, geometry), machine: turnJobMachine(job) };
    }

    /** Builds the part of a job (or of the first job) so a turning operation can be added to it. */
    async ready(jobId?: string): Promise<void> {
        const job = jobId ? this.list().find((j) => j.id === jobId || j.name === jobId) : this.list()[0];
        if (job) {
            await this.meshes.ready(this.store.get(), this.quality(), [jobPart(this.store.get(), job).id]);
        }
    }

    private saveTurnOperation(job: CamJob, type: TurnOperation['type'], old: TurnOperation | undefined, tool: CamTool | undefined,
        change: Record<string, unknown>): { job: CamJob; operation: CamOperation } {
        const kind = KINDS[type];
        let base: TurnOperation;
        if (old && (!tool || tool.id === old.tool.id)) {
            base = tool ? { ...old, tool } : old;
        } else {
            const fresh = newTurnOperation(type, old?.id ?? (change.id ? String(change.id) : randomUUID()),
                old?.name ?? nextName(kind.label, job.operations.map((o) => o.name)), tool!, this.turnContext(job));
            base = old ? withTool(old, fresh) : fresh;
        }
        const given = (change.turn ?? {}) as Record<string, unknown>;
        const parsed = operationSchema.safeParse({
            ...base, name: change.name ?? base.name, suppressed: change.suppressed ?? base.suppressed,
            turn: { ...base.turn, ...given, speed: { ...base.turn.speed, ...(given.speed as object | undefined) } },
        });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new Error(`${issue.path.join(' ')}: ${issue.message}`);
        }
        return this.keep(job, old, this.guarded(job, old, parsed.data as CamOperation, change));
    }

    /**
     * Moves an operation (or folder: key folder:<id>) up (-1) or down (1) one place per step in its job: the order
     * they are cut in. An operation leaves its folder past either end of it.
     */
    moveOperation(jobId: string, id: string, by: number): void {
        const job = this.job(jobId);
        if (!job.operations.some((o) => o.id === id) && !job.folders?.some((f) => `folder:${f.id}` === id)) {
            throw new Error(`There is no operation ${id}`);
        }
        let operations = job.operations;
        for (let i = 0; i < Math.abs(Math.round(by)); i++) {
            operations = stepRows({ ...job, operations }, [id], by < 0 ? -1 : 1);
        }
        this.put({ ...job, operations });
    }

    removeOperation(jobId: string, ids: string | string[]): void {
        const job = this.job(jobId);
        const list = typeof ids === 'string' ? [ids] : ids;
        const missing = list.find((id) => !job.operations.some((o) => o.id === id));
        if (missing) {
            throw new Error(`There is no operation ${missing}`);
        }
        this.put({ ...job, operations: job.operations.filter((o) => !list.includes(o.id)) });
    }

    /**
     * Sets a job's machining order, its folders and which folder each operation is in, at once (drag and drop,
     * move up and down, folders made, renamed or taken away). `operations`: every operation of the job, in order.
     */
    arrange(jobId: string, change: { operations?: { id: string; folder?: string | null }[]; folders?: CamFolder[]; defaultFolder?: string | null }): CamJob {
        const job = this.job(jobId);
        const folders = change.folders ?? job.folders ?? [];
        let operations = job.operations;
        if (change.operations) {
            const ids = change.operations.map((o) => o.id);
            if (ids.length !== job.operations.length || new Set(ids).size !== ids.length || ids.some((id) => !job.operations.some((o) => o.id === id))) {
                throw new Error('Give every operation of the job once, in the new order');
            }
            operations = change.operations.map((place) => {
                const { folder: _old, ...op } = job.operations.find((o) => o.id === place.id)!;
                const folder = place.folder === undefined ? _old : place.folder;
                if (folder && !folders.some((f) => f.id === folder)) {
                    throw new Error(`There is no folder ${folder}`);
                }
                return (folder ? { ...op, folder } : op) as CamOperation;
            });
        }
        const defaultFolder = change.defaultFolder === undefined ? job.defaultFolder : change.defaultFolder ?? undefined;
        const { defaultFolder: _d, folders: _f, ...rest } = job;
        const arranged = checkedJob({ ...rest, ...(folders.length ? { folders } : {}), ...(defaultFolder ? { defaultFolder } : {}), operations });
        this.put(arranged);
        return arranged;
    }

    /** Copies of operations (from this or another job) put into a job: see `pasteOperations`. */
    paste(jobId: string, given: unknown[], options: { after?: string; folder?: string | null; keepNames?: boolean; newFolder?: CamFolder } = {}): { job: CamJob; ids: string[] } {
        const found = this.job(jobId);
        const { newFolder, ...placing } = options;
        if (newFolder && (found.folders?.some((f) => f.id === newFolder.id) || !newFolder.name.trim())) {
            throw new Error('The new folder needs a name and an id not used in the job');
        }
        // A new folder (a folder duplicated) holds the copies.
        const job = newFolder ? { ...found, folders: [...found.folders ?? [], { id: newFolder.id, name: newFolder.name.trim() }] } : found;
        if (newFolder) {
            placing.folder = newFolder.id;
        }
        const copies = given.map((raw) => {
            const parsed = operationSchema.safeParse(raw);
            if (!parsed.success) {
                const issue = parsed.error.issues[0];
                throw new Error(`${issue.path.join(' ')}: ${issue.message}`);
            }
            const op = parsed.data as CamOperation;
            const wrong = operationMismatch(job.type, op.type);
            if (wrong) {
                throw new Error(`${op.name}: ${wrong}`);
            }
            return op;
        });
        if (placing.folder && !job.folders?.some((f) => f.id === placing.folder)) {
            throw new Error(`There is no folder ${placing.folder}`);
        }
        const { operations, ids } = pasteOperations(job, copies, { ...placing, newId: randomUUID });
        const pasted = checkedJob({ ...job, operations });
        this.put(pasted);
        return { job: pasted, ids };
    }

    /** Suppresses or protects (or the reverse) several operations at once. Manual NC steps are not protected. */
    flag(jobId: string, ids: string[], change: { suppressed?: boolean; protected?: boolean }): CamJob {
        const job = this.job(jobId);
        const missing = ids.find((id) => !job.operations.some((o) => o.id === id));
        if (missing) {
            throw new Error(`There is no operation ${missing}`);
        }
        if (change.protected && ids.every((id) => isManualOperation(job.operations.find((o) => o.id === id)!))) {
            throw new Error('A manual NC step has no toolpath to protect');
        }
        const operations = job.operations.map((op) => {
            if (!ids.includes(op.id)) {
                return op;
            }
            let next: CamOperation = change.suppressed === undefined ? op : { ...op, suppressed: change.suppressed };
            if (change.protected !== undefined && !isManualOperation(op)) {
                const { protected: was, ...rest } = next;
                next = (change.protected ? { ...rest, protected: true } : rest) as CamOperation;
                if (change.protected && !was) {
                    this.protect(next);
                }
            }
            return next;
        });
        const flagged = { ...job, operations };
        this.put(flagged);
        return flagged;
    }

    /** The last toolpath of each operation, with what it was made from (the planning worker keeps its own copy to reuse). */
    private readonly paths = new Map<string, { path: Toolpath; settings: string; context: string; made: string; token?: string }>();

    /** Where milling toolpaths are worked out, off the main thread; this CamJobs's toolpath cache is its own there. */
    planner = camPlanner;
    private readonly owner = randomUUID();

    /** What the planner is working out now. */
    planning = (): PlanActivity | null => this.planner.activity;

    /** The lathe moves of a turning job's operations, with errors per operation as for milling. */
    private turnPaths(job: CamJob, mesh: { positions: ArrayLike<number>; indices?: ArrayLike<number> }, geometry: JobGeometry): TurnResult {
        const stock = turnJobStock(geometry, job);
        const profile = turnJobProfile(mesh.positions, mesh.indices ?? null, geometry);
        // The bore counts only in jobs that machine inside: kept toolpaths of other jobs stay valid as before it was read.
        const inside = job.operations.some((o) => !!(o as { turn?: { machineInside?: boolean } }).turn?.machineInside);
        const context = sha1(canonical([stock, inside ? profile : { outer: profile.outer }]));
        const warnings: string[] = [];
        const paths = job.operations.map((op) => {
            if (op.suppressed) {
                return { id: op.id, path: null, error: null };
            }
            try {
                if (isManualOperation(op)) {
                    manualLines(op);
                    return { id: op.id, path: null, error: null };
                }
                if (!isTurnOperation(op)) {
                    throw new Error('A turning job takes only turning operations');
                }
                // A protected operation keeps the lathe moves it had when it was protected.
                const kept = op.protected ? this.keptPath(op, 'turn') : null;
                if (kept) {
                    if (kept.context !== context) {
                        warnings.push(`${op.name} is protected: its toolpath was kept, though the part or the bar has changed since`);
                    }
                    return { id: op.id, path: kept.path as TurnPath, error: null };
                }
                const profiling = op.type === 'turnProfileGroove' ? profilingToolFor(op, job.operations.filter((o): o is CuttingOperation => !isManualOperation(o))) : undefined;
                const path = turnOperationPath(op, stock, profile, profiling);
                if (op.protected) {
                    this.keepPath(op.id, { kind: 'turn', settings: sha1(settingsOf(op)), context, made: context, path });
                }
                return { id: op.id, path, error: null };
            } catch (error) {
                return { id: op.id, path: null, error: message(error) };
            }
        });
        return { stock, profile, paths, warnings };
    }

    /** Another part of the project as the job's part sees it: its mesh points in the job's part's own frame. */
    private async otherPart(job: CamJob, id: string, what: string): Promise<{ name: string; positions: Float64Array; indices: ArrayLike<number> }> {
        const project = this.store.get();
        const own = jobPart(project, job);
        const other = project.parts.find((p) => p.id === id);
        if (!other) {
            throw new Error(`The ${what} part is no longer in the project`);
        }
        await this.meshes.ready(project, this.quality(), [other.id]);
        const mesh = this.meshes.meshFor(other, project, this.quality());
        if (!mesh) {
            throw new Error(`"${other.name}" (the ${what}) could not be built`);
        }
        return { name: other.name, positions: placedPositions(mesh.positions, other, own), indices: mesh.indices };
    }

    /** The job's frame and boxes, with the stock body's top when the stock is a solid or a sketch. */
    private async geometryOf(job: CamJob, mesh: { positions: ArrayLike<number> }): Promise<JobGeometry> {
        if (job.type === 'turning' || (job.stock.shape !== 'solid' && job.stock.shape !== 'sketch')) {
            return jobGeometry(job, mesh.positions);
        }
        let body: StockBody;
        if (job.stock.shape === 'solid') {
            if (!job.stock.solid) {
                throw new Error('Choose the part that is the stock');
            }
            const found = await this.otherPart(job, job.stock.solid, 'stock');
            body = { kind: 'mesh', positions: found.positions, indices: found.indices };
        } else {
            if (!job.stock.sketch) {
                throw new Error('Choose the sketch the stock is extruded from');
            }
            const project = this.store.get();
            const { loops, plane } = sketchOutlines(effectivePart(jobPart(project, job), project.parts).features ?? [], job.stock.sketch, 0.01);
            body = sketchStockBody(loops, plane, job.stock, mesh.positions);
        }
        const geometry = jobGeometry(job, mesh.positions, body);
        return { ...geometry, stockTop: stockTopOf(geometry, body) };
    }

    /** The job's fixtures, as the job's part sees them. */
    private async fixturesOf(job: CamJob): Promise<FixtureBody[]> {
        const out: FixtureBody[] = [];
        for (const id of job.fixtures ?? []) {
            out.push(await this.otherPart(job, id, 'fixture'));
        }
        return out;
    }

    /** Geometry and toolpaths of a job as given (saved or still being edited). `supersede`: a newer preview of the job replaces this one while it waits. */
    async preview(input: unknown, supersede = false): Promise<{ geometry: JobGeometry; operations: OperationPath[]; warnings: string[]; turning?: { profile: TurnProfile; stock: TurnStock } }> {
        const job = checkedJob(input);
        const project = this.store.get();
        const mesh = await modelMesh(project, this.meshes, job, this.quality());
        const geometry = await this.geometryOf(job, mesh);
        if (job.type === 'turning') {
            const { stock, profile, paths, warnings } = this.turnPaths(job, mesh, geometry);
            return {
                geometry, warnings, turning: { profile, stock },
                operations: paths.map((p) => ({ id: p.id, path: p.path ? turnToolpath(p.path) : null, error: p.error })),
            };
        }
        return this.planMill(job, project, mesh, geometry, supersede);
    }

    /**
     * A milling job's toolpaths: what needs the kernel or the project (picks, sketch outlines, kept toolpaths, other
     * parts) is gathered here, and the planning worker works out the toolpaths and the warnings from it.
     */
    private async planMill(job: CamJob, project: Project, mesh: { positions: ArrayLike<number>; indices?: ArrayLike<number> }, geometry: JobGeometry, supersede: boolean)
        : Promise<{ geometry: JobGeometry; operations: OperationPath[]; warnings: string[] }> {
        const part = jobPart(project, job);
        const gathered: GatheredOperation[] = [];
        // What protected operations' kept toolpaths are checked against: the model and the job's stock and frame.
        const meshKey = meshHash(mesh.positions);
        const context = sha1(meshKey + canonical(geometry));
        const keptWarnings: string[] = [];
        for (const op of job.operations) {
            if (!op.suppressed && isManualOperation(op)) {
                let error: string | null = null;
                try {
                    manualLines(op);
                } catch (e) {
                    error = message(e);
                }
                gathered.push({ id: op.id, kind: 'none', error });
                continue;
            }
            if (op.suppressed || isTurnOperation(op) || isManualOperation(op)) {
                gathered.push({ id: op.id, kind: 'none', error: op.suppressed ? null : 'A milling job takes only milling operations' });
                continue;
            }
            // A protected operation keeps the toolpath it had when it was protected, whatever has changed since.
            const kept = op.protected ? this.keptPath(op, 'mill') : null;
            if (kept) {
                if (kept.context !== context) {
                    keptWarnings.push(`${op.name} is protected: its toolpath was kept, though the model or the job's stock or WCS has changed since`);
                }
                gathered.push({ id: op.id, kind: 'kept', path: kept.path as Toolpath, made: kept.made });
                continue;
            }
            try {
                // The exact faces picked, read off the model by the kernel.
                const points = op.type === 'drill' ? op.geometry.points ?? [] : [];
                const lines = op.type === 'trace' || onLines(op);
                const tolerance = op.type === 'drill' ? 0.01 : Math.max(own(op).tolerance as number, 0.0001);
                let picked: OperationGeometry | null = 'geometry' in op && op.geometry.faces.length + (op.geometry.edges?.length ?? 0) > 0
                    ? await this.kernel.camGeometry(effectivePart(part, project.parts), project.print ?? DEFAULT_PRINT, geometry.frame, op.geometry,
                        { sameDiameter: op.type === 'drill' && op.drill.sameDiameter, ...(op.type === 'drill' && op.drill.mergeSegments ? { mergeSegments: true } : {}), pocket: onFloors(op), drill: onHoles(op), chains: lines, flow: onFaces(op), ...(op.type === 'chamfer2d' ? { chamfer: true } : {}), tolerance },
                        combineContext(part, project.parts))
                    : null;
                const sketches = (lines || op.type === 'contour2d' || op.type === 'pocket2d') && 'geometry' in op ? op.geometry.sketches ?? [] : [];
                if (sketches.length) {
                    // Whole sketches chosen as lines, read off the saved sketch (no kernel), joined with the picked edges.
                    const drawn = sketchPieces(effectivePart(part, project.parts).features ?? [], sketches, geometry.frame, tolerance);
                    const edges = picked?.chains ?? [];
                    picked = {
                        regions: picked?.regions ?? [], holes: picked?.holes ?? [], problems: [...(picked?.problems ?? []), ...drawn.problems],
                        chains: [...edges.filter((c) => c.closed), ...joinPieces([...edges.filter((c) => !c.closed).map((c) => c.points), ...drawn.pieces])],
                    };
                }
                if (points.length) {
                    // A picked point is a place to drill: top and bottom at its own height, the depth set by the heights.
                    const f = geometry.frame;
                    const along = (p: number[], axis: number[]) => axis.reduce((sum, c, i) => sum + c * (p[i] - f.origin[i]), 0);
                    picked = {
                        regions: picked?.regions ?? [], problems: picked?.problems ?? [],
                        holes: [...(picked?.holes ?? []), ...points.map((p) => ({ x: along(p, f.x), y: along(p, f.y), diameter: 0, top: along(p, f.z), bottom: along(p, f.z), through: false }))],
                    };
                }
                const boundary = await selectionLoops(op, part, project, geometry.frame, tolerance, this.kernel);
                const have = this.paths.get(op.id)?.token;
                gathered.push({ id: op.id, kind: 'plan', op, picked, ...(boundary ? { boundary } : {}), ...(have ? { have } : {}) });
            } catch (error) {
                gathered.push({ id: op.id, kind: 'failed', error: message(error) });
            }
        }
        const cutting = job.operations.filter((o): o is MillOperation => !o.suppressed && !isTurnOperation(o) && !isManualOperation(o));
        const machine = this.machines.find(job.machine);
        const fixtures = job.fixtures?.length ? await this.fixturesOf(job) : [];
        const planned = await this.planner.plan({
            owner: this.owner, job: job.id, geometry, mesh: { positions: mesh.positions, ...(mesh.indices ? { indices: mesh.indices } : {}) }, meshHash: meshKey,
            operations: gathered, machine, machineMissing: !!job.machine && !machine, cutting, fixtures,
        }, supersede ? `preview ${this.owner} ${job.id}` : undefined);
        const operations: OperationPath[] = planned.operations.map(({ id, path: sent, error, made, token, same }) => {
            const op = gathered.find((g) => g.id === id);
            // A toolpath this side already holds comes back as a mark only: the same object is used again.
            const path = !same ? sent : op?.kind === 'kept' ? op.path : this.paths.get(id)?.path ?? null;
            if (path && made !== undefined && op?.kind === 'plan') {
                const settings = sha1(settingsOf(op.op));
                this.paths.set(id, { path, settings, context, made, token });
                if (op.op.protected) {
                    // Protected before it had a toolpath (or after a restart without a kept one): this one is kept.
                    this.keepPath(id, { kind: 'mill', settings, context, made, path });
                }
            }
            return { id, path, error };
        });
        return { geometry, operations, warnings: [...planned.warnings, ...keptWarnings] };
    }

    /** The NC program of a job's operations (all that are not suppressed, or those named). */
    async post(jobId: string, only?: string[]): Promise<{ code: string; warnings: string[]; fileName: string; minutes: number }> {
        const job = this.job(jobId);
        const all = job.operations.filter((o) => !o.suppressed && (!only?.length || only.includes(o.id)));
        // Manual NC steps become lines before the operation that follows them, or at the end.
        const before = new Map<string, string[]>();
        let pending: string[] = [];
        const wanted: CuttingOperation[] = [];
        for (const o of all) {
            if (isManualOperation(o)) {
                pending.push(...noteComments(o.notes), ...manualLines(o));
            } else {
                before.set(o.id, pending);
                pending = [];
                wanted.push(o);
            }
        }
        const tail = pending;
        if (!wanted.length) {
            throw new Error('There is no operation to post');
        }
        const name = (job.program || job.name).replace(/[^\w.-]+/g, '_') || 'program';
        if (job.type === 'turning') {
            const draft = checkedJob(job);
            const mesh = await modelMesh(this.store.get(), this.meshes, draft, this.quality());
            // The whole job's operations, so a profile groove still finds the profile before it.
            const { paths, warnings: kept } = this.turnPaths(draft, mesh, jobGeometry(draft, mesh.positions));
            const ops = wanted.map((operation) => {
                const found = paths.find((p) => p.id === operation.id)!;
                if (found.error || !found.path) {
                    throw new Error(`${operation.name}: ${found.error ?? 'no toolpath'}`);
                }
                return { name: operation.name, notes: operation.notes, tool: operation.tool, path: found.path, before: before.get(operation.id) };
            });
            const out = postLatheGrbl({ program: job.program || job.name, comment: job.programComment || undefined, notes: job.notes, workOffset: job.workOffset, machine: turnJobMachine(job) }, ops, tail);
            return { code: out.code, warnings: [...kept, ...out.warnings], fileName: `${name}.nc`, minutes: out.minutes.total };
        }
        // Rest machining from the earlier operations needs those planned too, posted or not.
        const earlier = wanted.some((o) => !isTurnOperation(o) && takesRestSource(o) && restFromPrevious(o));
        const { operations, warnings } = await this.preview({ ...job, operations: earlier ? job.operations.filter((o) => !o.suppressed) : wanted });
        const failed = operations.find((o) => o.error && wanted.some((w) => w.id === o.id));
        if (failed) {
            throw new Error(`${wanted.find((o) => o.id === failed.id)!.name}: ${failed.error}`);
        }
        const paths = wanted.filter((o): o is MillOperation => !isTurnOperation(o)).map((operation) => ({ operation, path: operations.find((p) => p.id === operation.id)!.path!, before: before.get(operation.id) }));
        const out = postGrbl(job, paths, tail);
        const copies = jobWorkOffsets(job).length;
        return { ...out, warnings: [...warnings, ...out.warnings], fileName: `${name}.nc`, minutes: copies * paths.reduce((sum, p) => sum + p.path.cuttingMinutes, 0) };
    }
}

export function registerCamJobRoutes(app: FastifyInstance, jobs: CamJobs, machines: MachineStore): void {
    const body = (request: { body?: unknown }) => (request.body ?? {}) as Record<string, unknown>;
    const explain = (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) });
    app.post('/api/cam/preview', async (request, reply) => {
        try {
            return await jobs.preview(body(request).job, true);
        } catch (error) {
            return reply.code(400).send(explain(error));
        }
    });
    // What the toolpath planner is working out now, for the busy line: {} when idle.
    app.get('/api/cam/planning', async () => jobs.planning() ?? {});
    const listed = () => ({ machines: machines.list() });
    app.get('/api/cam/machines', async () => listed());
    app.put('/api/cam/machines', async (request, reply) => {
        try {
            machines.save(request.body);
            return listed();
        } catch (error) {
            return reply.code(400).send(explain(error));
        }
    });
    app.delete('/api/cam/machines/:id', async (request, reply) => {
        try {
            machines.remove((request.params as { id: string }).id);
            return listed();
        } catch (error) {
            return reply.code(400).send(explain(error));
        }
    });
    app.post('/api/cam/post', async (request, reply) => {
        try {
            return await jobs.post(String(body(request).job));
        } catch (error) {
            return reply.code(400).send(explain(error));
        }
    });
}

const some = z.record(z.string(), z.unknown()).optional();

export function camJobTools(jobs: CamJobs): AnyTool[] {
    const folderName = (job: CamJob, id?: string) => job.folders?.find((f) => f.id === id)?.name;
    const offsets = (job: CamJob) => job.workOffset > 0 ? jobWorkOffsets(job).map(workOffsetCode).join(' ') : 'no work offset written';
    const describe = (job: CamJob) => [`${job.name} (${job.type}, id ${job.id}, ${offsets(job)})${job.notes ? `, notes: ${job.notes}` : ''}`,
        ...(job.folders?.length ? [`  folders: ${job.folders.map((f) => `${f.name} (id ${f.id})${f.id === job.defaultFolder ? ' default' : ''}`).join(', ')}`] : []),
        ...job.operations.map((o) => `  ${o.name} (${o.type}, id ${o.id})${o.suppressed ? ' suppressed' : ''}${o.protected ? ' protected' : ''}`
            + `${o.folder ? ` in folder ${folderName(job, o.folder)}` : ''}${o.notes ? ` notes: ${o.notes}` : ''}: ` + (isManualOperation(o) ? `${o.manual.command} ${o.manual.command === 'dwell' ? o.manual.seconds : o.manual.text}`
            : `T${o.tool.nc.number} ${o.tool.description}, `)
            + (isManualOperation(o) ? '' : isTurnOperation(o) ? `S${o.turn.speed.spindleSpeed}` : `S${o.feeds.rpm}, F${o.feeds.cutting}`))].join('\n');
    return [
        {
            name: 'cam_job_list',
            description: 'Lists the CAM jobs and operations of the open project. With a job id, gives that job in full (stock, wcs, heights, passes).',
            schema: { job: z.string().optional() },
            run: ({ job }) => job ? JSON.stringify(jobs.job(job)) : jobs.list().map(describe).join('\n') || 'There are no CAM jobs.',
        },
        {
            name: 'cam_job_save',
            description: 'Creates a milling or turning job (no id) or changes one. Lengths in mm. part: id of the part to machine. '
                + 'type: milling (default) or turning, set only when the job is made. '
                + 'Milling: stock: mode none|sides|all, side, top, bottom, all [-X,+X,-Y,+Y,-Z,+Z]; shape box (default) or cylinder: a cylinder lies along axis x|y|z '
                + '(machining axes, default z) through the middle of the part, diameter (0: the part\'s own plus 2 x side), side is its radial stock, its ends take '
                + 'bottom and top (axis z) or that axis\'s two entries of all (x or y), and the mode does not apply; shape solid: solid (id of another part of the project, '
                + 'as placed against the job\'s part, is the stock); shape sketch: sketch (id of a sketch step of the part whose closed outlines are extruded), sketchOffset '
                + '(how far out from the sketch plane the stock starts), thickness (0: through the part), reverse (extrude along the sketch normal instead of against it). '
                + 'wcs: z and x as model axes (+x -x +y -y +z -z; the model is Y-up), orientation axes (default) or selection: zPick and optional xPick '
                + '{kind face|edge|vertex, at [x,y,z], dir [x,y,z]} (dir: a flat face\'s outward normal, an edge\'s direction or axis), flipZ, flipX; '
                + 'from stock|model (point [x,y,z] each min|center|max on that box), origin (the part\'s origin) or selection (originPick {kind, at, point [x,y,z]}). '
                + 'workOffset 0 (none written) or 1 to 6 (G54 to G59). multipleOffsets {count, increment, order preserve|operation|tool} (milling): the job cut again at further offsets; '
                + 'null takes it away. fixtures: ids of other parts that hold the part (milling; toolpaths reaching into them are warned of). '
                + 'machine: id of a machine profile (the user manages them in the job form). '
                + 'Turning: turning: axis (the model axis from the chuck towards the part\'s free front end), stockDiameter (0: the part\'s largest '
                + 'diameter plus 2 x sideStock), sideStock (radial), frontStock, backStock, innerDiameter (a tube or a drilled bar; 0 or absent: solid), holeDepth '
                + '(from the stock\'s front; 0 or absent: through), maxRpm, minRpm, maxThreadingRpm. The spindle line runs through '
                + 'the middle of the part\'s box; X0 is that line (X a radius) and Z0 the part\'s front face. notes: free text, written as comments at the top of the program.',
            schema: {
                id: z.string().optional(), name: z.string().optional(), comment: z.string().optional(), part: z.string().optional(),
                type: z.enum(['milling', 'turning']).optional(), turning: some,
                stock: some, wcs: some, program: z.string().optional(), programComment: z.string().optional(), workOffset: z.number().optional(),
                multipleOffsets: z.record(z.string(), z.unknown()).nullish(), fixtures: z.array(z.string()).nullish(),
                machine: z.string().optional(), notes: z.string().optional(),
                folders: z.array(z.object({ id: z.string(), name: z.string() })).optional(), defaultFolder: z.string().optional(),
            },
            run: (args) => describe(jobs.save(Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)))),
        },
        {
            name: 'cam_job_remove',
            description: 'Removes a CAM job and its operations. Only when the user asks for it.',
            schema: { job: z.string() },
            run: ({ job }) => {
                jobs.remove(job);
                return 'Removed.';
            },
        },
        {
            name: 'cam_operation_save',
            description: 'Adds an operation (give type and toolId from cam_tools_list) or changes one (give id). name, notes (free text, written as comments under '
                + 'the operation\'s name in the program; \'\' takes them away), folder (id of a folder of the job; null takes it out), protected (true: its '
                + 'toolpath is kept as it is now, whatever changes, and its settings cannot be changed until protected is set false). In either kind of job, type manualNc (no tool) puts a step between '
                + 'operations: manual {command: comment|stop|optional stop|dwell|pass through, text, seconds}. A milling job takes milling types, a turning job '
                + 'only the turning types turnFace, turnProfile, turnGroove (one groove), turnProfileGroove (undercuts the tool of an earlier turnProfile on the same side cannot reach), '
                + 'turnPart, turnThread, turnChamfer, with settings under turn (lathe Z from the part\'s front face, X a radius): '
                + 'turn.speed {spindleSpeed, clockwise, useConstantSurfaceSpeed, surfaceSpeed m/min, maximumSpindleSpeed, minimumSpindleSpeed, useFeedPerRevolution, '
                + 'cuttingFeedrate(PerRevolution), leadInFeedrate(PerRevolution), leadOutFeedrate(PerRevolution), coolant}; '
                + 'turnFace: faceZ, frontsideStockOffset, axialStockToLeave, multiplePasses, stepover, numberOfStepovers, finishingPasses, finishingStepover, '
                + 'multipleFinishingPasses, numberOfFinishingPasses, finishingFeedrate(PerRevolution), innerRadius, outerRadius, safeDistance, retractDistance; '
                + 'turnProfile: machineInside (bore the part\'s bore with a boring tool; the job\'s stock needs a hole: turning.innerDiameter), tolerance, toolClearanceAngleBack, roughingPasses, maximumRoughingStepdown, finishingPasses, numberOfStepovers, '
                + 'maximumStepover, repeatFinishingPass, finishingFeedrate(PerRevolution), radialStockToLeave, axialStockToLeave, safeDistance, retractDistance, '
                + 'leadIn, linearLeadInAngle, linearLeadInLength, leadOut, sameAsLeadIn, linearLeadOutAngle, linearLeadOutDistance; '
                + 'turnGroove and turnProfileGroove: tolerance, maximumGroovingStepover, usePecking, peckingDepth, peckingRetract, roughingPasses, finishingPasses, '
                + 'maximumStepover, finishingFeedrate(PerRevolution), radialStockToLeave, axialStockToLeave, safeDistance, startRadius (inside: the bore\'s radius the bar goes in at), '
                + 'machineInside (groove the bore; grooveBottomRadius is then the groove\'s largest radius), plus grooveFront, grooveBack, '
                + 'grooveBottomRadius (turnGroove) or toolClearanceAngleBack (turnProfileGroove); turnPart: partZ, axialStockToLeave, usePecking, peckingDepth, '
                + 'peckingRetract, passOver, reducedFeedRadius, reducedFeedrate(PerRevolution), reducedSpindleSpeed, safeDistance; turnThread: machineInside, '
                + 'threadingHand (right only), threadDiameter, threadStart, threadEnd, threadPitch, threadDepth, numberOfThreads, infeedMode constant area|constant infeed, '
                + 'numberOfStepdowns, firstCutDepth, infeedAngle, repeatFinishingPass, springPasses, leadIn, safeDistance; turnChamfer: corner {z, x} (a corner of '
                + 'the part\'s outline), chamferWidth, chamferAngle, chamferExtension, radialStockToLeave, axialStockToLeave, safeDistance, toolClearanceAngleBack. '
                + 'Milling types: face (default), drill, contour2d, pocket2d, bore (a hole made or opened out by helixes, with a tool smaller than it), '
                + 'circular (the wall of an open hole milled in circles); both take holes as drill does, without points; adaptive2d (a pocket cleared with the '
                + 'width of cut held near optimalLoad; geometry as pocket2d), chamfer2d (edges of outlines broken with a tapered tool; geometry as contour2d), '
                + 'slot (a slot floor cut along its centre line), thread (holes, with a thread mill), trace (geometry.edges, and geometry.sketches: ids of sketch steps of the part whose curves are followed whole; the tool tip follows them), '
                + 'project3d (geometry.edges and geometry.sketches as trace: the lines seen along the tool, the tip riding on the part below them; settings under project), '
                + 'morph3d (geometry.edges and geometry.sketches as trace, making two lines: passes spread between the two, each a blend of them, riding on the part; settings under morph), '
                + 'flow3d (geometry.faces only: passes along each face\'s own U or V lines, numberOfStepovers + 1 of them spread evenly across it, riding on the part; settings under flow: tolerance, isoDirection u|v, numberOfStepovers, bothWays, the pass options, stock to leave). '
                + '3D, on the whole part with no geometry: pocket3d (roughing level by level), parallel3d, contour3d (waterlines), horizontal3d (flat areas), radial3d, spiral3d, scallop3d (passes an even distance apart along the surface; settings under scallop), pencil3d (one pass along inside corners; under pencil), ramp3d (steep walls, ramping down along them; under ramp), adaptive3d (roughing level by level at a constant load, flat-ended tools; under adaptive3d), morphedSpiral3d (one spiral from the part\'s outline inwards; under morphedSpiral); '
                + 'their settings go under pocket3d, parallel, contour3d, horizontal, radial, spiral. '
                + `boundary (3D strategies but flow3d): {mode ${BOUNDARY_MODES.join('|')} (box: the model's box seen along the tool; silhouette: the part's outline; selection: the closed outlines of the sketch steps in sketches, one inside another a hole), `
                + `containment ${BOUNDARY_CONTAINMENTS.join('|')} (the tool inside the boundary, its centre on it, or outside it), offset (mm, out; below 0 in), sketches, `
                + 'faces [{at, normal?}] (selection: faces of the part, part frame, whose shadow seen along the tool is part of the area), edges [[x,y,z]] (selection: edges closing into loops, as sketches)}. '
                + `shaftHolder (3D strategies; null takes it off): {mode ${HOLDER_MODES.join('|')} (trim leaves out the cuts where the shaft or holder comes nearer the part than its clearance; detect says how far the tool must stand further out of the holder; fail stops), useShaft, shaftClearance, useHolder, holderClearance} (mm). `
                + 'Passes options (optional; absent means off): parallel.perpendicularPasses (a second set at passAngle + 90), contour3d.orderBottomUp, contour3d.flatAreaDetection (an extra level at each flat area), '
                + 'horizontal.axialPasses with maxStepdown and stepdowns (passes above each flat, the last on it) and orderByDepth, spiral.spiralMode spiral|circles, pencil.overthickness (mm: corners found for the tool grown by it). '
                + 'slope (the same strategies but pocket3d, horizontal3d and adaptive3d): {on, from, to}, degrees from level: only where the surface slopes within them is cut. '
                + 'rest (the same strategies as slope, and pocket3d and adaptive3d; null takes it off): {source, diameter, cornerRadius, stockToLeave}. source tool (default): diameter, cornerRadius and stockToLeave (mm) of an earlier, larger tool (cornerRadius 0 flat, half the diameter a ball): only where that tool could not reach, and left material this tool would cut, is cut. '
                + 'source previous: the stock the operations above this one in the job leave (not suppressed; as the simulation works it out) is the rest material: only what still stands is cleared (pocket3d, adaptive3d) or cut where this tool would take more than the tolerance of it (the others). '
                + 'source operations: the same with only the operations whose ids are in rest.operations. '
                + 'drill, contour2d and pocket2d need geometry: {faces: [{at: [x,y,z], normal?: [x,y,z]}], edges: [[x,y,z]]}, points on faces and at the '
                + 'middle of edges of the part in its own frame: walls or round edges of holes along the tool for drill; for contour2d flat faces square '
                + 'to the tool (all their outlines are cut around) or edges (the closed outline each belongs to); for pocket2d pocket floors or edges of their outline. '
                + 'contour2d and pocket2d also take geometry.sketches (ids of sketch steps of the part, as trace): closed outlines are cut around (contour, one inside '
                + 'another cut inside) or cleared (pocket, one inside another an island), at the sketch\'s height unless the heights say otherwise; an open line '
                + '(contour only) is cut beside it on its left looking from its first point to its last, contour.reverse putting the tool on the other side. '
                + 'drill also takes geometry.points [[x,y,z]]: a hole is drilled at each, its depth from the bottom height. '
                + 'feeds: rpm, clockwise, cutting, leadIn, leadOut, plunge, retract (mm/min; drill only: feeding out in reaming and boring, the plunge feedrate when absent), coolant. heights: clearance, retract, feed, top, bottom, each {mode, offset} '
                + `with mode ${HEIGHT_MODES.join(', ')}. face: stepover, passAngle, passExtension, stockOffset, direction climb|conventional|both, `
                + 'fromOtherSide, multipleDepths, maxStepdown, finishingStep, finishStepdown, finishFeed, stockToLeave, axialStock, tolerance. '
                + `linking: rapidMode ${RAPID_MODES.join('|')}, highFeed, rapidRetract, keepDown, stayDown, leadIn, leadRadius, leadOut, `
                + `sameAsLeadIn, leadOutRadius, transition ${TRANSITIONS.join('|')}, `
                + `retraction ${RETRACTIONS.join('|')} (3D finishing: between passes it does not stay down between, up to the retract height, only as high as the way across needs plus safeDistance, or straight across safeDistance above the part where that clears; both keep safeDistance from the part and from the stock the earlier operations leave; default full), safeDistance (mm). `
                + `drill: cycle ${DRILL_CYCLES.join('|')}, sameDiameter, optimizeOrder, orderByDepth, tipThroughBottom, breakThrough, peckDepth, peckReduction, `
                + 'minPeck, accumulatedPeck, chipBreak, dwell, dwellSeconds, mergeSegments (auto-merge: a picked hole starts at the top of the coaxial wider segments over it), '
                + 'insideOut (holes nearest the middle first), pitch (tapping, mm, when the tool has no thread-pitch), breakThroughLength and breakThroughFeed '
                + '(break through: from that far above the hole bottom the drill feeds at breakThroughFeed). Cycles: drilling rapids out; counterboring and boring '
                + 'always dwell dwellSeconds; chip breaking, deep drilling and tapping chip breaking peck; tapping (hand from the tap), left tapping and right tapping '
                + 'feed pitch x rpm in, reverse the spindle and feed out; reaming and boring feed out at feeds.retract; stop boring stops the spindle and rapids out. contour: tolerance, direction climb|conventional, roughingPasses, roughingCount, '
                + 'roughingStepover, multipleDepths, maxStepdown, stockToLeave, radialStock, axialStock, leadIn and leadOut {on, radius, sweep, length}, sameAsLeadIn, tabs (bridges left at the bottom so a cut-out part stays held), tabShape '
                + 'rectangular|triangular, tabWidth, tabHeight, tabDistance, reverse, tangentialExtension (open lines carried on straight past their ends, mm), '
                + 'separateEndExtension, tangentialEndExtension, finishingOverlap (a closed pass runs on past its start, mm), ramp (down along the pass at rampAngle, '
                + 'rampMaxStepdown the most per turn, from rampClearance above the level before), rampAngle, rampMaxStepdown, rampClearance, '
                + 'tabPositioning distance|points with tabPoints [{kind vertex|edge|face, at: [x,y,z]}] (part frame: a tab at the pass point nearest each), finishingPasses with finishingCount and '
                + 'finishingStepover (passes nearest the wall), repeatFinishingPass, finishFeed (finishing passes, or the last pass), finishAtFinalDepth. '
                + 'contour and pocket also take finishingStepdowns and finishingStepdown (the lowest levels that far apart), evenStepdowns, and the operation\'s '
                + 'rest {diameter, cornerRadius, stockToLeave} (only where that earlier tool could not reach; null takes it off). contour, pocket, adaptive, slot and '
                + 'trace take feedOptimization {on, maxChange (deg), radius, distance, feed, innerOnly}: the feed is reduced within distance of corners. '
                + 'contour and pocket take keepToolDown, stayDownDistance and liftHeight (between passes the tool stays at the level, or liftHeight above it, '
                + 'where the straight way across has been cut and is no longer than stayDownDistance; otherwise it retracts); contour, pocket and adaptive take '
                + 'entryPositions with entryPoints and predrilled with predrilledPoints [{kind vertex|edge|face, at: [x,y,z]}] (part frame: the cut starts nearest an '
                + 'entry point; at a pre-drilled point the tool goes straight down), and the leads of contour and pocket take perpendicular and verticalRadius (an '
                + 'upright arc down onto the lead and up off it). contour also: bothWays (every other pass the other way round), orderByDepth, orderByStep, preserveOrder '
                + `(false: nearest outline next), taperAngle (deg; with multipleDepths each level above the bottom moves towards the material), cornerMode ${CORNER_MODES.join('|')}. `
                + 'pocket also: minRampDiameter, rampRadialClearance, allowCusps (no extra passes for the ridges the stepover leaves). adaptive also: stayDownDistance, '
                + 'orderByDepth, taperAngle. slot: backoffDistance (back along the slot at the end before going up). '
                + `trace: compensation ${TRACE_SIDES.join('|')} (left or right: the tool's centre a tool radius beside the line). `
                + `pocket: tolerance, stepover, direction, finishingPass, finishingStepover, multipleDepths, maxStepdown, stockToLeave, radialStock, axialStock, `
                + `rampType ${RAMP_TYPES.join('|')} (profile: down along the first pass; zigzag: back and forth along a line helixDiameter long; predrill: straight down at the pre-drilled points), rampAngle, helixDiameter, rampClearance, `
                + 'rampMaxStepdown (most a ramp drops per turn or per zig-zag), finishingOverlap, leadIn and leadOut {on, radius, sweep, length} and sameAsLeadIn (arc leads onto and off the finishing pass), '
                + 'finishingCount (passes along the walls, each finishingStepover further in), repeatFinishingPass, finishFeed, finishAtFinalDepth. '
                + 'bore: tolerance, pitch, multiplePasses, stepovers, stepover, finishingPass, finishingStepover, direction, repeatFinishingPass, stockToLeave, radialStock. '
                + 'circular: tolerance, multiplePasses, stepovers, stepover, multipleDepths, maxStepdown, evenStepdowns, direction, repeatFinishingPass, stockToLeave, radialStock, leadRadius, leadToCenter. '
                + 'adaptive: tolerance, optimalLoad, minCuttingRadius, multipleDepths, maxStepdown, direction, stockToLeave, radialStock, axialStock, rampAngle, helixDiameter, rampClearance, liftHeight, noEngagementFeed. '
                + 'chamfer: tolerance, direction, chamferWidth, tipOffset, leadIn, leadOut, sameAsLeadIn. slot: tolerance, multipleDepths, maxStepdown, rampAngle, '
                + 'repeatFinishingPass, stockToLeave, axialStock. thread: as bore without finishing, plus pitch, hand right|left, pitchDiameterOffset, leadRadius, '
                + 'leadToCenter. trace: tolerance, axialOffset, axialPasses, maxStepdown, stepdowns, passExtension, bothWays, repeatFinishingPass.',
            schema: {
                job: z.string().optional(), id: z.string().optional(), toolId: z.string().optional(), name: z.string().optional(),
                type: z.enum(['face', 'drill', 'contour2d', 'pocket2d', 'bore', 'circular', 'adaptive2d', 'chamfer2d', 'slot', 'thread', 'trace', 'parallel3d', 'contour3d', 'pocket3d', 'horizontal3d', 'radial3d', 'spiral3d', 'scallop3d', 'pencil3d', 'ramp3d', 'adaptive3d', 'morphedSpiral3d', 'project3d', 'morph3d', 'flow3d',
                    ...TURN_OPERATION_TYPES, 'manualNc']).optional(),
                suppressed: z.boolean().optional(), notes: z.string().optional(), folder: z.string().nullish(), protected: z.boolean().optional(), tool: some, feeds: some, heights: some, face: some, linking: some, turn: some, manual: some, boundary: some, slope: some, rest: z.record(z.string(), z.unknown()).nullish(), shaftHolder: z.record(z.string(), z.unknown()).nullish(),
                geometry: some, drill: some, contour: some, pocket: some, bore: some, circular: some, adaptive: some, chamfer: some, slot: some, thread: some, trace: some, parallel: some, contour3d: some, pocket3d: some, horizontal: some, radial: some, spiral: some, scallop: some, pencil: some, ramp: some, adaptive3d: some, morphedSpiral: some, project: some, morph: some, flow: some,
            },
            run: async ({ job, ...args }) => {
                // A turning operation starts from the part's outline, so the part is built first.
                await jobs.ready(job);
                const saved = jobs.saveOperation(job, Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)));
                return { text: describe(saved.job) };
            },
        },
        {
            name: 'cam_operation_move',
            description: 'Moves an operation (or a folder, id folder:<folder id>) within its CAM job, which sets the order of cutting. by: places up (negative) '
                + 'or down (positive); an operation in a folder leaves it past either end, one at the top level steps over a whole folder.',
            schema: { job: z.string(), id: z.string(), by: z.number() },
            run: ({ job, id, by }) => {
                jobs.moveOperation(job, id, by);
                return describe(jobs.job(job));
            },
        },
        {
            name: 'cam_operation_remove',
            description: 'Removes an operation (id) or several (ids) from a CAM job.',
            schema: { job: z.string(), id: z.string().optional(), ids: z.array(z.string()).optional() },
            run: ({ job, id, ids }) => {
                jobs.removeOperation(job, ids ?? (id ? [id] : []));
                return 'Removed.';
            },
        },
        {
            name: 'cam_operations_arrange',
            description: 'Sets the machining order and folders of a CAM job at once. operations: every operation of the job once, in the new order, '
                + 'each {id, folder?} (folder: a folder id, null for none, absent to keep its folder). folders: the job\'s folders [{id, name}] (an id of '
                + 'your own for a new one; one left out is taken away and its operations stay, out of it). defaultFolder: the folder new operations go '
                + 'into (null for none). A folder\'s operations are cut together, where its first one stands.',
            schema: {
                job: z.string(), operations: z.array(z.object({ id: z.string(), folder: z.string().nullish() })).optional(),
                folders: z.array(z.object({ id: z.string(), name: z.string() })).optional(), defaultFolder: z.string().nullish(),
            },
            run: ({ job, operations, folders, defaultFolder }) => describe(jobs.arrange(job, { operations, folders, defaultFolder })),
        },
        {
            name: 'cam_operations_paste',
            description: 'Puts copies of operations into a CAM job (copy and paste, duplicate): operations are full operations as cam_job_list gives them, '
                + 'from this job or another of the same kind. Each copy gets a new id and, unless keepNames, a name told apart ("Face1 copy"); copies are '
                + 'not protected. after: the operation they go after (into its folder); folder: a folder id (null: none); else at the end. newFolder {id, name}: '
                + 'a new folder made to hold them (duplicating a folder).',
            schema: {
                job: z.string(), operations: z.array(z.record(z.string(), z.unknown())), after: z.string().optional(), folder: z.string().nullish(), keepNames: z.boolean().optional(),
                newFolder: z.object({ id: z.string(), name: z.string() }).optional(),
            },
            run: ({ job, operations, after, folder, keepNames, newFolder }) => describe(jobs.paste(job, operations, { after, folder, keepNames, newFolder }).job),
        },
        {
            name: 'cam_job_move',
            description: 'Moves a CAM job up (by -1) or down (by 1) among the jobs of its part.',
            schema: { job: z.string(), by: z.union([z.literal(-1), z.literal(1)]) },
            run: ({ job, by }) => {
                jobs.moveJob(job, by);
                return jobs.list().map((j) => j.name).join(', ');
            },
        },
        {
            name: 'cam_operations_flag',
            description: 'Suppresses or unsuppresses, protects or unprotects several operations of a CAM job at once (ids). A protected operation keeps the '
                + 'toolpath it has now, whatever changes, and its settings cannot be changed until it is unprotected; manual NC steps are not protected.',
            schema: { job: z.string(), ids: z.array(z.string()), suppressed: z.boolean().optional(), protected: z.boolean().optional() },
            run: ({ job, ids, suppressed, protected: kept }) => describe(jobs.flag(job, ids, { suppressed, protected: kept })),
        },
        {
            name: 'cam_post',
            description: 'Makes the GRBL NC program of a job (milling, or the lathe\'s for a turning job) and returns its text with warnings. Nothing is sent to a machine or written to disk.',
            schema: { job: z.string() },
            run: async ({ job }: { job: string }) => {
                const out = await jobs.post(job);
                const code = out.code.length > 20000 ? `${out.code.slice(0, 20000)}\n... (${out.code.length} characters)` : out.code;
                return { text: [`${out.fileName}, ${out.minutes.toFixed(1)} min of cutting`, ...out.warnings, code].join('\n') };
            },
        },
    ];
}
