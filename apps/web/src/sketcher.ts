// Sketcher state: the plane and the constrained sketch geometry (points, curves, constraints, dimensions),
// solved by PlaneGCS on every change. Local to this browser; nothing reaches the server until the sketch is
// finished and saved as a sketch step (or a feature / new part).
// The code is in sketcher/, one file per job; this file passes on what the rest of the app uses.

export type { SnapKind } from './snapping';
export {
    setDimensionTool, setOrdinateTool, setPathLengthTool, chainOf, chooseDimensionDriven, setDimensionsDriven,
    replaceConstraint, editDimension, setDimText, cancelDimension, applyDimension, openDimensionForm, dimensionAnchor,
} from './sketcher/dimensions';
export { setDrawOptions, toggleLineArc, editCurve, replaceGeometry, startInsertPoint, endChain } from './sketcher/drawing';
export { startEditTool, finishEditTool, setSizeErrors, setEditOptions, sketchEnter } from './sketcher/editTools';
export { bringModelUnder } from './sketcher/picks';
export { setViewPicker, sketchMove, sketchDown, sketchUp, moveLabel, sketchClick, sketchEscape } from './sketcher/pointer';
export {
    constraintTool, addRelationToSelection, toggleLock, deleteConstraints, setSuppressed, startReplaceEntity,
    cancelReplaceEntity, replacingEntity, repairProblem, repairAll, fullyDefineSketch, fullyDefineSketchWith,
} from './sketcher/relations';
export { deleteSelected, toggleConstructionSelected, selectConstraint, setRelationPicking, setHighlight } from './sketcher/selection';
export {
    startSketch, choosePlane, chooseFace, sketchWasDiscarded, closeSketch, sketchProfiles, sketchEntities,
    setBeforeOutput, currentSketch, finishDefaults,
} from './sketcher/session';
export { setSketchSettings, setSnapKind } from './sketcher/snapping';
export {
    isEditTool, DEFAULT_EDIT_OPTIONS, useSketcher, fitSketch, pickSketch, settleStatus, solveSketch, describe, setTool,
    commitGeometry, recordFrame, undoSketch, redoSketch,
} from './sketcher/state';
export {
    patternCentre, linearPatternSelected, circularPatternSelected, previewPattern, startTransformPick,
    stopTransformPick, clearTransformPicks, transformSelected, stretchSelected, transformCentre,
} from './sketcher/transform';
export { enterKey, typeKey, applyTyped } from './sketcher/typedInput';
export type {
    SketchIntent, DrawTool, EditTool, SketchTool, TransformKind, FinishOp, Selected, EditOptions, DimDraft,
} from './sketcher/state';
