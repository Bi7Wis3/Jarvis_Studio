// The toolbars of each workspace, the list of every tool, and which form edits a history item.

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
    { id: 'inspect', label: 'Inspect', icon: 'check', collapse: 1, tools: [checkTool, ...evaluateTools, ...analysisTools] },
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

/** Every tool, including those only reached by editing or by the sketcher (finish, plane). */
export const ALL_TOOLS: ToolDef[] = [
    ...new Map([...PART_GROUPS, ...SKETCH_GROUPS, ...ASSEMBLY_GROUPS].flatMap((g) => g.tools).map((t) => [t.id, t])).values(),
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
