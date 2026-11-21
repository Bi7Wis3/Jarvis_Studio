// Starting a sketch: the sketch and draw tools, the sketch plane form and the sketch options.

import { useStudio } from '../state';
import { setSnapModel, useSketchModel } from '../sketchModel';
import { SKETCH_SETTING_FIELDS, SolveButton, sketchSettingValues, sketchSettingsOf } from '../sketchSettingsForm';
import { gridSnapStep } from '../sketchSettings';
import { SPLINE_OPTION_FIELDS, applySplineOptions, splineOptionValues } from '../sketchSplineForms';
import { choosePlane, setTool, startSketch, useSketcher, type SketchIntent, type SketchTool, setSketchSettings } from '../sketcher';
import { evaluate } from '../sketchGeometry';
import { angledPlane } from '../sketchMath';
import { opts, attempt } from './helpers';
import type { Ctx, ToolDef } from './types';

// ---- Sketcher -----------------------------------------------------------------------------------------

/** Starts a sketch on the part being edited, or for a new part when there is none. */
export function beginSketch(ctx: Ctx, intent: SketchIntent): void {
    const { workspace } = useStudio.getState();
    startSketch(workspace === 'part' ? ctx.part?.id ?? null : null, intent);
}

const DRAW_TOOLS: { id: SketchTool; label: string; key?: string; icon?: string; hint: string }[] = [
    { id: 'line', label: 'Line', key: 'L', hint: 'click points; click the start to close' },
    { id: 'midpointLine', label: 'Midpoint line', icon: 'midpoint-line', hint: 'the middle, then an end; it grows both ways' },
    { id: 'rect', label: 'Rectangle', key: 'R', icon: 'rectangle', hint: 'two corners; type w,h' },
    { id: 'centerRect', label: 'Centre rectangle', icon: 'center-rect', hint: 'centre, then a corner; type w,h' },
    { id: 'rect3', label: '3 point rectangle', icon: 'rect-3pt', hint: 'two corners for one side at any angle, then the width' },
    { id: 'centerRect3', label: '3 point centre rectangle', icon: 'center-rect-3pt', hint: 'centre, the middle of a side at any angle, then the width' },
    { id: 'parallelogram', label: 'Parallelogram', icon: 'parallelogram', hint: 'two corners for one side, then the next corner' },
    { id: 'circle', label: 'Circle', key: 'C', hint: 'centre, then a point; type the diameter' },
    { id: 'perimeterCircle', label: 'Perimeter circle', icon: 'perimeter-circle', hint: 'three points on the circle' },
    { id: 'arc', label: 'Arc', key: 'A', hint: 'start, end, then a point on the arc' },
    { id: 'centerArc', label: 'Centre arc', icon: 'center-arc', hint: 'centre, start, then where it ends' },
    { id: 'tangentArc', label: 'Tangent arc', icon: 'tangent-arc', hint: 'from the end of a line or arc, tangent to it' },
    { id: 'slot', label: 'Slot', key: 'S', hint: 'two centres, then the width' },
    { id: 'centerSlot', label: 'Centrepoint straight slot', icon: 'center-slot', hint: 'centre, an end centre, then the width' },
    { id: 'arcSlot3', label: '3 point arc slot', icon: 'arc-slot-3pt', hint: 'start, end, a point on the arc, then the width' },
    { id: 'centerArcSlot', label: 'Centrepoint arc slot', icon: 'center-arc-slot', hint: 'arc centre, start, round to the end, then the width' },
    { id: 'polygon', label: 'Polygon', key: 'P', hint: 'centre, then a corner' },
    { id: 'ellipse', label: 'Ellipse', hint: 'centre, the first axis, then the second' },
    { id: 'partialEllipse', label: 'Partial ellipse', icon: 'partial-ellipse', hint: 'centre, both axes, then round to where it ends' },
    { id: 'spline', label: 'Spline', hint: 'points it runs through; double-click ends it' },
    { id: 'styleSpline', label: 'Style spline (Bezier)', icon: 'style-spline', hint: 'control vertices of a Bezier or B-spline curve; double-click ends it' },
    { id: 'parabola', label: 'Parabola', hint: 'focus, vertex, then where it starts and ends' },
    { id: 'conic', label: 'Conic', hint: 'both ends, the top vertex, then Rho' },
];

export const sketchDrawTools: ToolDef[] = DRAW_TOOLS.map(({ id, label, key, icon, hint }) => ({
    id: `sk-${id}`,
    label,
    icon: icon ?? id,
    hint,
    shortcut: key,
    instant: () => setTool(id),
    active: (_, s) => s.sketchTool === id,
}));

export const sketchPlaneTool: ToolDef = {
    id: 'sk-plane',
    label: 'Sketch plane',
    icon: 'sketch',
    noApply: true,
    panel: true,
    width: 300,
    fields: () => [
        { key: 'offset', label: 'Offset', kind: 'number', unit: 'mm' },
        { key: 'angle', label: 'Tilt angle', kind: 'number', unit: 'deg' },
        { key: 'axis', label: 'Tilt about', kind: 'select', options: opts(['u', 'Its horizontal axis (u)'], ['v', 'Its vertical axis (v)']),
            show: (v) => Number(v.angle) !== 0 },
    ],
    defaults: () => ({ offset: '0', angle: '0', axis: 'u' }),
    top: (api, ctx) => (
        <>
            <p className="tb-note">
                Click any face of {ctx.part && useSketcher.getState().partId ? <b>{ctx.part.name}</b> : 'a part'} in the view (curved faces
                give the tangent plane), or pick a plane. With a tilt angle the plane is turned about its own axis: a construction plane.
            </p>
            <div className="tb-views">
                {(['top', 'front', 'right'] as const).map((plane) => (
                    <button
                        key={plane}
                        type="button"
                        onClick={() => choosePlane(
                            angledPlane(plane, api.values.axis as 'u' | 'v', evaluate(String(api.values.angle)) ?? 0),
                            evaluate(String(api.values.offset)) ?? 0,
                        )}
                    >
                        {plane[0].toUpperCase() + plane.slice(1)}
                    </button>
                ))}
                {/* The part's reference planes (not tilted: a tilted plane is made with the Plane tool). */}
                {useSketcher.getState().context.filter((f) => f.op === 'plane' && !f.suppressed).map((f) => (
                    <button
                        key={f.id}
                        type="button"
                        title="A reference plane of the part (click it in the view too)"
                        onClick={() => choosePlane({ planeRef: f.id }, evaluate(String(api.values.offset)) ?? 0)}
                    >
                        {f.name ?? f.id}
                    </button>
                ))}
            </div>
        </>
    ),
};

export const sketchOptionsTool: ToolDef = {
    id: 'sk-options',
    label: 'Sketch settings',
    icon: 'grid',
    hint: 'grid, snapping, automatic relations and solve, dragging',
    fields: () => [
        { key: 'snap', label: 'Snap to grid and points', kind: 'check' },
        { key: 'snapModel', label: 'Snap to model geometry', kind: 'check' },
        ...SKETCH_SETTING_FIELDS,
        ...SPLINE_OPTION_FIELDS,
    ],
    defaults: () => {
        const s = useSketcher.getState();
        return { snap: s.snap, snapModel: useSketchModel.getState().snapModel, ...sketchSettingValues(s.settings), ...splineOptionValues() };
    },
    apply: (v) => attempt(async () => {
        const settings = sketchSettingsOf(v);
        applySplineOptions(v);
        useSketcher.setState({
            grid: gridSnapStep(settings),
            snap: !!v.snap,
        });
        setSnapModel(!!v.snapModel);
        setSketchSettings(settings);
        return { text: '', isError: false };
    }),
    extra: () => <SolveButton />,
};
