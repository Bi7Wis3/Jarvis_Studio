// What the operation types share: where each keeps its own settings, and what a change of tool resets.

import { isManualOperation, isTurnOperation, type CamOperation, type OperationType } from './job';

export const OPERATION_KINDS: Record<OperationType, { key: string; label: string; sized: string[] }> = {
    face: { key: 'face', label: 'Face', sized: ['stepover', 'finishFeed'] },
    drill: { key: 'drill', label: 'Drill', sized: ['peckDepth', 'minPeck', 'accumulatedPeck', 'pitch'] },
    contour2d: { key: 'contour', label: '2D Contour', sized: ['roughingStepover', 'maxStepdown', 'leadIn', 'leadOut', 'finishFeed'] },
    pocket2d: { key: 'pocket', label: '2D Pocket', sized: ['stepover', 'finishingStepover', 'maxStepdown', 'helixDiameter', 'finishFeed'] },
    adaptive2d: { key: 'adaptive', label: '2D Adaptive Clearing', sized: ['optimalLoad', 'minCuttingRadius', 'maxStepdown', 'helixDiameter', 'noEngagementFeed'] },
    chamfer2d: { key: 'chamfer', label: '2D Chamfer', sized: ['leadIn', 'leadOut'] },
    slot: { key: 'slot', label: 'Slot', sized: ['maxStepdown'] },
    thread: { key: 'thread', label: 'Thread', sized: ['leadRadius'] },
    trace: { key: 'trace', label: 'Trace', sized: [] },
    pocket3d: { key: 'pocket3d', label: 'Pocket Clearing', sized: ['stepover', 'maxStepdown', 'radialStock', 'axialStock', 'helixDiameter'] },
    parallel3d: { key: 'parallel', label: 'Parallel', sized: ['stepover', 'maxStepdown', 'filletRadius'] },
    contour3d: { key: 'contour3d', label: 'Contour', sized: ['maxStepdown', 'filletRadius'] },
    horizontal3d: { key: 'horizontal', label: 'Horizontal', sized: ['stepover'] },
    radial3d: { key: 'radial', label: 'Radial', sized: ['maxStepdown', 'filletRadius'] },
    spiral3d: { key: 'spiral', label: 'Spiral', sized: ['stepover', 'maxStepdown'] },
    scallop3d: { key: 'scallop', label: 'Scallop', sized: ['stepover', 'filletRadius'] },
    pencil3d: { key: 'pencil', label: 'Pencil', sized: [] },
    ramp3d: { key: 'ramp', label: 'Ramp', sized: ['maxStepdown', 'filletRadius'] },
    project3d: { key: 'project', label: 'Project', sized: ['maxStepdown', 'filletRadius'] },
    morph3d: { key: 'morph', label: 'Morph', sized: ['stepover', 'maxStepdown', 'filletRadius'] },
    flow3d: { key: 'flow', label: 'Flow', sized: [] },
    morphedSpiral3d: { key: 'morphedSpiral', label: 'Morphed Spiral', sized: ['stepover'] },
    adaptive3d: { key: 'adaptive3d', label: 'Adaptive Clearing', sized: ['optimalLoad', 'minCuttingRadius', 'maxStepdown', 'radialStock', 'axialStock', 'helixDiameter', 'noEngagementFeed'] },
    bore: { key: 'bore', label: 'Bore', sized: ['pitch', 'stepover'] },
    circular: { key: 'circular', label: 'Circular', sized: ['stepover', 'maxStepdown', 'leadRadius'] },
    manualNc: { key: 'manual', label: 'Manual NC', sized: [] },
    // Turning keeps its settings under 'turn'; the speeds always come from the new tool.
    turnFace: { key: 'turn', label: 'Turning Face', sized: ['innerRadius'] },
    turnProfile: { key: 'turn', label: 'Turning Profile', sized: ['machineInside'] },
    turnGroove: { key: 'turn', label: 'Turning Single Groove', sized: ['maximumGroovingStepover'] },
    turnProfileGroove: { key: 'turn', label: 'Turning Profile Groove', sized: ['maximumGroovingStepover'] },
    turnPart: { key: 'turn', label: 'Turning Part', sized: ['passOver'] },
    turnThread: { key: 'turn', label: 'Turning Thread', sized: ['machineInside', 'threadPitch', 'threadDepth', 'leadIn'] },
    turnChamfer: { key: 'turn', label: 'Turning Chamfer', sized: [] },
};

type Loose = Record<string, Record<string, unknown>>;

/** The types that work on the whole part's surface, with nothing picked. */
export const SURFACE_TYPES: readonly OperationType[] = ['pocket3d', 'parallel3d', 'contour3d', 'horizontal3d', 'radial3d', 'spiral3d', 'scallop3d', 'pencil3d', 'ramp3d', 'adaptive3d', 'morphedSpiral3d'];
export const onSurface = (op: CamOperation): boolean => SURFACE_TYPES.includes(op.type);

/** The 3D strategies that follow picked edges on the part's surface. */
export const onLines = (op: CamOperation): boolean => op.type === 'project3d' || op.type === 'morph3d';

/** The 3D strategies that follow picked faces of the part along their own directions. */
export const onFaces = (op: CamOperation): boolean => op.type === 'flow3d';

/** The strategies that can round the part's inside corners to a fillet radius (ball end mills). */
export const FILLET_TYPES: readonly CamOperation['type'][] = ['project3d', 'morph3d', 'parallel3d', 'radial3d', 'scallop3d', 'contour3d', 'ramp3d'];

/** The strategies whose passes take the shared pass options: up or down milling, fragments and lead arcs. */
export const SHAPED_TYPES: readonly CamOperation['type'][] = ['project3d', 'morph3d', 'flow3d', 'parallel3d', 'radial3d', 'scallop3d', 'pencil3d'];
export const hasPassOptions = (op: CamOperation): boolean => SHAPED_TYPES.includes(op.type);

/** An operation's own settings (its face, drill, contour or pocket part). */
/** The 3D strategies that rough, leaving stock for the others: their tolerance is their own, not the options'. */
export const ROUGHING_TYPES: readonly CamOperation['type'][] = ['pocket3d', 'adaptive3d'];

/** Whether a new operation of this kind starts with the 3D tolerance from the options (Options > Machining). */
export const takesFinishTolerance = (op: CamOperation): boolean => (onSurface(op) || onLines(op) || onFaces(op)) && !ROUGHING_TYPES.includes(op.type);

export const ownSettings = (op: CamOperation): Record<string, unknown> => (op as unknown as Loose)[OPERATION_KINDS[op.type].key];

/** The operation with another tool: its feeds and the settings sized from the tool are the new tool's, the rest stays. */
export function withTool<T extends CamOperation>(old: T, fresh: T): T {
    return swapTool(old, fresh) as T;
}

function swapTool(old: CamOperation, fresh: CamOperation): CamOperation {
    if (isManualOperation(old) || isManualOperation(fresh)) {
        return old;
    }
    const { key, sized } = OPERATION_KINDS[old.type];
    const settings = { ...ownSettings(old) };
    for (const name of sized) {
        settings[name] = ownSettings(fresh)[name];
    }
    if (isTurnOperation(old) || isTurnOperation(fresh)) {
        if (!isTurnOperation(old) || !isTurnOperation(fresh)) {
            throw new Error('A milling operation cannot take a turning operation\'s tool, nor the other way round');
        }
        return { ...old, tool: fresh.tool, [key]: { ...settings, speed: fresh.turn.speed } };
    }
    return {
        ...old, tool: fresh.tool, feeds: fresh.feeds, [key]: settings,
        linking: { ...old.linking, leadRadius: fresh.linking.leadRadius, leadOutRadius: fresh.linking.leadOutRadius, highFeed: fresh.linking.highFeed },
    };
}
