// The toolbars of each workspace, the list of every tool, and which form edits a history item.

import { newFace, newJob, newOperation, operationUnavailable, postProcess, regenerate, simulate } from '../cam/camJobs';
import type { OperationType } from '@jarvis/core/cam';
import { openToolLibrary } from '../cam/camState';
import type { Feature, Part } from '@jarvis/core';
import { curveForms } from '../sketchCurveForms';
import { dimensionForm } from '../sketchDimForms';
import { drawCommandForms } from '../sketchDrawCommandForms';
import { normalToTool } from '../sketchNormalTo';
import { evaluateTools } from '../evaluateToolDefs';
import { sectionTool } from '../sectionTool';
import { analysisTools } from '../analysisTools';
import { interferenceTool } from '../interferenceTool';
import { referenceEditor, referenceTools } from '../referenceToolDefs';
import { circularPatternTool, combineTool, linearPatternTool, patternEditor, splitTool } from '../patternToolDefs';
import { derivedSketchTool, rapidSketchTool, sketchToggleTools } from '../sketchWholeTools';
import { twoDToThreeDTools } from '../sketch2d3dForms';
import { primitiveEditor, primitiveFeatureTools } from '../primitiveToolDefs';
import { displayStyleTools } from '../displayStyleTools';
import { importTool } from '../importTool';
import { mateTool } from '../mates/MateForm';
import { equationsTool } from '../variablesPanel';
import { openFileTool, saveAsTool } from '../jarvisFileForms';
import { patternTool, transformTools, materialTool } from './bodies';
import { fastener, primitiveTools, scriptTool } from './create';
import { featureTools, solidTools } from './features';
import { loftTool, sweepTool } from './fromSketch';
import { checkTool, exportTools, historyTools, sketchHistoryTools, pictureTool, newPartTool, noEditTool } from './project';
import { sketchStartTools, constrainTools, modifyTools, sketchModeTools } from './sketchMode';
import { sketchPlaneTool } from './sketchStart';
import type { ToolDef, ToolGroup } from './types';
import {
    viewsTool, fitTool, gridTool, perspectiveTool, labelsTool, othersTool, sketchesTool, sketchVisibilityTool,
    explodeTool,
} from './view';

export const PART_GROUPS: ToolGroup[] = [
    { id: 'sketch', label: 'Sketch', icon: 'sketch', tools: [...sketchStartTools, ...primitiveFeatureTools, derivedSketchTool, rapidSketchTool] },
    { id: 'solid', label: 'Features', icon: 'extrude', collapse: 4, tools: solidTools },
    { id: 'reference', label: 'Reference geometry', short: 'Planes', icon: 'ref-plane', collapse: 2, tools: referenceTools },
    { id: 'pattern', label: 'Pattern', icon: 'pattern', tools: [linearPatternTool, circularPatternTool] },
    { id: 'material', label: 'Material', icon: 'material', tools: [materialTool, pictureTool] },
    { id: 'view', label: 'View', icon: 'views', collapse: 3, tools: [viewsTool, fitTool, gridTool, ...displayStyleTools, sectionTool, perspectiveTool, othersTool, sketchesTool, sketchVisibilityTool] },
    { id: 'inspect', label: 'Inspect', icon: 'check', collapse: 1, tools: [checkTool, equationsTool, ...evaluateTools, ...analysisTools] },
    { id: 'export', label: 'Export', icon: 'stl', collapse: 0.5, tools: exportTools.filter((t) => t.id !== 'check') },
    { id: 'history', label: 'History', icon: 'undo', tools: historyTools },
];

// Sketch mode. Selecting and leaving the sketch always stay on the bar; what is drawn, modified and constrained are
// groups of their own, so a narrow window turns each into a named menu instead of hiding every tool in one.
const SKETCH_ALWAYS = ['sk-select', 'sk-finish', 'sk-cancel'];
const SKETCH_SETUP = ['sk-options', 'sk-snaps'];
const sketchTools = (ids: string[]) => ids.flatMap((id) => sketchModeTools.filter((t) => t.id === id));
/** The Dimensions toolbar takes the dimension tools (Tools > Dimensions in SolidWorks); the rest are on Relations. */
const isDimensionTool = (t: ToolDef): boolean => t.id === 'sk-dimension' || t.id.startsWith('sk-dim-') || t.id === 'sk-fully-define';

export const SKETCH_GROUPS: ToolGroup[] = [
    { id: 'sketch', label: 'Sketch', icon: 'sketch', tools: sketchTools(SKETCH_ALWAYS) },
    { id: 'draw', label: 'Draw', icon: 'line', collapse: 4,
        tools: sketchModeTools.filter((t) => !SKETCH_ALWAYS.includes(t.id) && !SKETCH_SETUP.includes(t.id)) },
    { id: 'modify', label: 'Modify', icon: 'trim', collapse: 2, tools: modifyTools },
    { id: 'dimensions', label: 'Dimensions', icon: 'dimension', collapse: 3.5, tools: constrainTools.filter(isDimensionTool) },
    { id: 'relations', label: 'Relations', icon: 'c-coincident', collapse: 3, tools: constrainTools.filter((t) => !isDimensionTool(t)) },
    { id: 'view', label: 'View and snaps', short: 'View', icon: 'views', collapse: 1,
        tools: [viewsTool, fitTool, perspectiveTool, othersTool, ...sketchTools(SKETCH_SETUP), ...sketchToggleTools, rapidSketchTool, ...displayStyleTools] },
    { id: '2d-to-3d', label: '2D to 3D', short: '2D to 3D', icon: 'add-front', collapse: 0, tools: twoDToThreeDTools },
    { id: 'history', label: 'History', icon: 'undo', tools: sketchHistoryTools },
];

export const ASSEMBLY_GROUPS: ToolGroup[] = [
    { id: 'insert', label: 'Insert', icon: 'box', collapse: 3, tools: [fastener, newPartTool] },
    { id: 'mates', label: 'Mates', icon: 'mate', tools: [mateTool] },
    { id: 'transform', label: 'Transform', icon: 'move', collapse: 4, tools: transformTools },
    { id: 'pattern', label: 'Pattern', icon: 'pattern', tools: [patternTool, explodeTool] },
    { id: 'material', label: 'Material', icon: 'material', tools: [materialTool, pictureTool] },
    { id: 'view', label: 'View', icon: 'views', collapse: 5, tools: [viewsTool, fitTool, gridTool, ...displayStyleTools, sectionTool, perspectiveTool, labelsTool] },
    { id: 'inspect', label: 'Inspect', icon: 'measure', collapse: 1, tools: [...evaluateTools, interferenceTool] },
    { id: 'export', label: 'Export', icon: 'stl', collapse: 1, tools: exportTools },
    { id: 'history', label: 'History', icon: 'undo', tools: historyTools },
];

/** An entry of the machining ribbon. Those not built yet are shown, and say so. */
const cam = (id: string, label: string, icon: string, extra: Partial<ToolDef> = {}): ToolDef =>
    ({ id: `cam-${id}`, label, icon, ...(extra.instant ? {} : { soon: 'not built yet' }), ...extra });
const menu = (prefix: string, icon: string, labels: string[]): ToolDef[] =>
    labels.map((label) => cam(`${prefix}-${label.toLowerCase().replace(/\W+/g, '-')}`, label, icon));
/** An entry that starts an operation; greyed while the job in hand is of the other kind (milling or turning). */
const op = (type: OperationType, hint: string, start = () => newOperation(type)): Partial<ToolDef> =>
    ({ hint, instant: start, unavailable: () => operationUnavailable(type) });

/** CAM mode: the groups, names and order of the owner's ribbon. */
export const CAM_GROUPS: ToolGroup[] = [
    {
        id: 'cam-make', label: 'Toolpath', icon: 'camPost', tools: [
            cam('generate', 'Generate toolpath', 'camGenerate', { hint: 'Work the toolpaths out again', instant: () => regenerate() }),
            cam('simulate', 'Simulate', 'camSimulate', { hint: 'Play the job: the tool cutting the stock, checked against the part', instant: () => simulate() }),
            cam('stock-simulation', 'Stock simulation', 'camStock'),
            cam('post', 'Post process', 'camPost', { hint: 'Make the NC program of the job (GRBL)', instant: () => { void postProcess(); } }),
        ],
    },
    {
        id: 'tooling', label: 'Tooling', icon: 'toolLibrary', tools: [
            cam('setup-sheet', 'Setup sheet', 'camSheet'),
            { id: 'camToolLibrary', label: 'Tool library', icon: 'toolLibrary', hint: 'Cutting tools and holders: import, add and edit', instant: () => openToolLibrary() },
            cam('task-manager', 'Task manager', 'camTasks'),
        ],
    },
    {
        id: 'cam-drilling', label: 'Drilling', icon: 'camDrill', tools: [
            cam('drilling-drill-wizard', 'Drill Wizard', 'camDrill'),
            cam('drilling-drill', 'Drill', 'camDrill', op('drill', 'Drill holes picked on the model')),
            cam('drilling-manual-nc', 'Manual NC', 'camDrill', { hint: 'A comment, stop, dwell or line of your own between operations', instant: () => newOperation('manualNc') }),
            ...menu('drilling', 'camDrill', ['Probe']),
        ],
    },
    {
        id: 'cam-2d', label: '2D Milling', icon: 'camFace', tools: [
            cam('2d-face', 'Face', 'camFace', op('face', 'Face the top of the stock', () => newFace())),
            cam('2d-2d-adaptive-clearing', '2D Adaptive Clearing', 'camPocket', op('adaptive2d', 'Clear pockets with the width of cut held near a set load')),
            cam('2d-2d-pocket', '2D Pocket', 'camPocket', op('pocket2d', 'Clear pockets down to floors picked on the model')),
            cam('2d-2d-contour', '2D Contour', 'camPocket', op('contour2d', 'Cut around the outlines of flat faces picked on the model')),
            cam('2d-slot', 'Slot', 'camPocket', op('slot', 'Cut slots along their centre lines')),
            cam('2d-thread', 'Thread', 'camPocket', op('thread', 'Mill threads in round holes with a thread mill')),
            cam('2d-circular', 'Circular', 'camPocket', op('circular', 'Mill the walls of open round holes in circles')),
            cam('2d-bore', 'Bore', 'camPocket', op('bore', 'Make or open out round holes with a smaller tool, by helixes')),
            cam('2d-trace', 'Trace', 'camPocket', op('trace', 'Run the tool tip along picked edges')),
            cam('2d-2d-chamfer', '2D Chamfer', 'camPocket', op('chamfer2d', 'Break the edges of outlines with a chamfer mill')),
            ...menu('2d', 'camPocket', ['Engrave']),
        ],
    },
    {
        id: 'cam-3d', label: '3D Milling', icon: 'cam3d', tools: [
            cam('3d-adaptive-clearing', 'Adaptive Clearing', 'cam3d', op('adaptive3d', 'Rough the whole part level by level with an even load on the tool')),
            cam('3d-pocket-clearing', 'Pocket Clearing', 'cam3d', op('pocket3d', 'Rough the whole part out of the stock, level by level')),
            cam('3d-horizontal', 'Horizontal', 'cam3d', op('horizontal3d', 'Finish the flat areas of the part')),
            cam('3d-contour', 'Contour', 'cam3d', op('contour3d', 'Finish steep walls with passes at fixed heights')),
            cam('3d-parallel', 'Parallel', 'cam3d', op('parallel3d', 'Finish the surface with parallel passes')),
            cam('3d-scallop', 'Scallop', 'cam3d', op('scallop3d', 'Finish the surface with passes an even distance apart')),
            cam('3d-pencil', 'Pencil', 'cam3d', op('pencil3d', 'Clean out inside corners with one pass along them')),
            cam('3d-radial', 'Radial', 'cam3d', op('radial3d', 'Finish the surface with passes out from a centre')),
            cam('3d-spiral', 'Spiral', 'cam3d', op('spiral3d', 'Finish the surface with one spiral pass')),
            cam('3d-morphed-spiral', 'Morphed Spiral', 'cam3d', op('morphedSpiral3d', 'Finish the surface with one spiral from the part\'s outline inwards')),
            cam('3d-ramp', 'Ramp', 'cam3d', op('ramp3d', 'Finish steep walls, ramping down along them')),
            cam('3d-project', 'Project', 'cam3d', op('project3d', 'Run the tool along picked edges, riding on the part')),
            cam('3d-morph', 'Morph', 'cam3d', op('morph3d', 'Finish the surface between two picked lines with passes that blend from one to the other')),
            cam('3d-flow', 'Flow', 'cam3d', op('flow3d', 'Finish picked faces with passes along their own directions')),
        ],
    },
    { id: 'cam-multi', label: 'Multi-Axis Milling', icon: 'camMulti', tools: menu('multi', 'camMulti', ['Flow', 'Swarf', 'Multi-Axis Contour']) },
    {
        id: 'cam-turning', label: 'Turning', icon: 'camTurn', tools: [
            cam('turning-turning-profile', 'Turning Profile', 'camTurn', op('turnProfile', 'Rough and finish the outline of the part, outside or bored')),
            cam('turning-turning-profile-groove', 'Turning Profile Groove', 'camTurn', op('turnProfileGroove', 'Groove out the undercuts the profiling tool cannot reach')),
            cam('turning-turning-face', 'Turning Face', 'camTurn', op('turnFace', 'Face the front of the bar')),
            cam('turning-turning-single-groove', 'Turning Single Groove', 'camTurn', op('turnGroove', 'Cut one groove of a set width and depth')),
            cam('turning-turning-chamfer', 'Turning Chamfer', 'camTurn', op('turnChamfer', 'Break an outside corner of the part')),
            cam('turning-turning-part', 'Turning Part', 'camTurn', op('turnPart', 'Part the finished piece off the bar')),
            cam('turning-turning-thread', 'Turning Thread', 'camTurn', op('turnThread', 'Cut a thread, one spindle-synchronised pass at a time')),
        ],
    },
    {
        id: 'cam-job', label: 'Job', icon: 'camJob', tools: [
            cam('job', 'New job', 'camJob', { hint: 'Stock, work coordinates and post settings', instant: () => newJob() }),
            cam('folder', 'Folder', 'camFolder'),
            cam('pattern', 'Pattern', 'camPattern'),
        ],
    },
    { id: 'cam-utilities', label: 'Utilities', icon: 'camTasks', tools: [cam('utilities', 'Utilities', 'camTasks')] },
    { id: 'view', label: 'View', icon: 'views', collapse: 5, tools: [viewsTool, fitTool, gridTool, ...displayStyleTools, perspectiveTool, labelsTool] },
];

/** Print mode: the view only; the rest is in its panel. */
export const PRINT_GROUPS: ToolGroup[] = [
    { id: 'view', label: 'View', icon: 'views', collapse: 5, tools: [viewsTool, fitTool, gridTool, ...displayStyleTools, perspectiveTool] },
];

/** Every tool, including those only reached by editing or by the sketcher (finish, plane). */
export const ALL_TOOLS: ToolDef[] = [
    ...new Map([...PART_GROUPS, ...SKETCH_GROUPS, ...ASSEMBLY_GROUPS, ...CAM_GROUPS].flatMap((g) => g.tools).map((t) => [t.id, t])).values(),
    sketchPlaneTool,
    noEditTool,
    scriptTool,
    ...curveForms,
    dimensionForm,
    ...drawCommandForms,
    normalToTool,
    importTool,
    saveAsTool,
    openFileTool,
];

/** The editor for a history item: a feature tool by op, or a create tool by the base body's shape kind. */
export function editorFor(part: Part, feature: Feature | null): ToolDef | 'sketch' {
    if (feature && (feature.op === 'extrude' || feature.op === 'revolve') && feature.sketchRef) {
        return solidTools.find((t) => t.id === (feature.op === 'revolve' ? 'revolve' : feature.mode === 'cut' ? 'cut' : 'extrude'))!;
    }
    if (feature?.op === 'pattern') {
        return patternEditor(feature);
    }
    if (feature?.op === 'combine' || feature?.op === 'split') {
        return feature.op === 'combine' ? combineTool : splitTool;
    }
    if (feature?.op === 'import') {
        return importTool;
    }
    if (feature?.op === 'loft') {
        return feature.sections.every((s) => s.sketchRef) ? loftTool : noEditTool;
    }
    const reference = referenceEditor(feature);
    if (reference) {
        return reference;
    }
    if (feature?.op === 'sweep') {
        // The form edits sweeps of sketch steps; coils (helix paths) and inline sketches are Jarvis's.
        const path = 'helix' in feature.path ? null : feature.path;
        const stepPath = path && ('curveRef' in path || path.sketchRef);
        return stepPath && (!feature.profile || feature.profile.sketchRef) ? sweepTool : noEditTool;
    }
    if (feature ? feature.op === 'extrude' || feature.op === 'revolve' || feature.op === 'sketch' : part.shape.kind === 'sketch') {
        return 'sketch';
    }
    const primitive = primitiveEditor(feature);
    if (primitive) {
        return primitive;
    }
    if (feature) {
        const tool = Object.values(featureTools).find((t) => t.op === feature.op);
        if (feature.op === 'cut' && feature.shape.kind !== 'box' && feature.shape.kind !== 'cylinder') {
            return noEditTool;
        }
        return tool ?? noEditTool;
    }
    return [...primitiveTools, fastener, scriptTool].find((t) => t.shapes?.includes(part.shape.kind)) ?? noEditTool;
}
