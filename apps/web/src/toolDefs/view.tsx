// View tools: standard views, fit, grid, perspective, labels, what is shown, and explode.

import { refit, runTool, setPerspective, setSketchHidden, useStudio } from '../state';
import { SketchNormalTo } from '../sketchNormalTo';
import { Icon } from '../icons';
import { useSketcher } from '../sketcher';
import { hiddenStepsNow } from '../stepVisibility';
import { fmt } from './helpers';
import { sketchSteps } from './sketchFinish';
import type { ToolDef } from './types';

// ---- View ---------------------------------------------------------------------------------------------

export const VIEWS: { id: string; label: string; key?: string; azimuth: number; elevation: number }[] = [
    { id: 'iso', label: 'Iso', key: '4', azimuth: 45, elevation: 35.26 },
    { id: 'front', label: 'Front', key: '1', azimuth: 0, elevation: 0 },
    { id: 'top', label: 'Top', key: '2', azimuth: 0, elevation: 89 },
    { id: 'right', label: 'Right', key: '3', azimuth: 90, elevation: 0 },
    { id: 'left', label: 'Left', azimuth: -90, elevation: 0 },
    { id: 'back', label: 'Back', azimuth: 180, elevation: 0 },
    // From below, the front at the top of the screen; Trimetric and Dimetric look from the front, right and above as
    // Isometric does (SOLIDWORKS_REFERENCE E3).
    { id: 'bottom', label: 'Bottom', azimuth: 0, elevation: -89 },
    { id: 'trimetric', label: 'Trimetric', azimuth: 35, elevation: 20 },
    { id: 'dimetric', label: 'Dimetric', azimuth: 20.7048, elevation: 19.4712 },
];

export async function setView(azimuth: number, elevation: number): Promise<void> {
    await runTool('view_set', { azimuth, elevation });
    refit();
}

export async function fitView(): Promise<void> {
    if (useStudio.getState().history?.view.focus) {
        await runTool('view_set', { focus: null });
    }
    refit();
}

let explodeTimer: number | undefined;

function explodeTo(factor: number): void {
    window.clearTimeout(explodeTimer);
    explodeTimer = window.setTimeout(() => void runTool('assembly_explode', { factor }), 220);
}

export const viewsTool: ToolDef = {
    id: 'views',
    label: 'Views',
    icon: 'views',
    hint: 'standard views',
    noApply: true,
    width: 236,
    top: () => (
        <div className="tb-views">
            {VIEWS.map((view) => (
                <button key={view.id} type="button" onClick={() => void setView(view.azimuth, view.elevation)}>
                    {view.label}
                    {view.key && <kbd>{view.key}</kbd>}
                </button>
            ))}
            <SketchNormalTo />
        </div>
    ),
};
export const fitTool: ToolDef = { id: 'fit', label: 'Fit all', icon: 'fit', shortcut: 'F', instant: () => void fitView() };
export const gridTool: ToolDef = {
    id: 'grid',
    label: 'Grid',
    icon: 'grid',
    hint: '10 mm cells',
    shortcut: 'G',
    instant: () => useStudio.setState((s) => ({ grid: !s.grid })),
    active: (_, s) => s.grid,
};
/** The view a Perspective choice is for: the sketch being drawn (flat by default), else the 3D view. */
export const perspectiveView = (): 'sketch' | 'model' => {
    const s = useSketcher.getState();
    return s.active && s.stage === 'draw' ? 'sketch' : 'model';
};
export const perspectiveTool: ToolDef = {
    id: 'perspective',
    label: 'Perspective',
    icon: 'perspective',
    hint: 'off: a flat view without perspective. Sketching and the 3D view each keep their own choice',
    instant: () => {
        const view = perspectiveView();
        setPerspective(view, !useStudio.getState().perspective[view]);
    },
    active: (_, s) => s.perspective,
};
export const labelsTool: ToolDef = {
    id: 'labels',
    label: 'Labels',
    icon: 'labels',
    hint: 'callouts',
    instant: ({ project }) => void runTool('view_set', { labels: !project?.view.labels }),
    active: ({ project }) => project?.view.labels ?? false,
};
export const othersTool: ToolDef = {
    id: 'others',
    label: 'Show other parts',
    icon: 'ghost',
    hint: 'in context: the rest of the assembly as faint ghosts',
    // The same switch as Isolated / In context above the tree.
    instant: () => useStudio.setState((s) => ({ partView: s.partView === 'inContext' ? 'isolated' : 'inContext' })),
    active: (_, s) => s.showOthers,
};
export const sketchesTool: ToolDef = {
    id: 'sketches',
    label: 'Show sketches',
    icon: 'sketch',
    hint: 'the part\'s sketch steps as curves',
    instant: () => useSketcher.setState((s) => ({ showSketches: !s.showSketches })),
    active: () => useSketcher.getState().showSketches,
};
/** Hides the sketch picked in the view, or shows all of the part's hidden sketches again. */
export const sketchVisibilityTool: ToolDef = {
    id: 'sketch-visibility',
    label: 'Hide or show sketches',
    icon: 'eye',
    hint: 'hide the clicked sketch, or show all (right-click a sketch hides it too)',
    needsPart: true,
    noApply: true,
    width: 280,
    top: (_, ctx) => {
        const part = ctx.part!;
        const hidden = hiddenStepsNow();
        const steps = sketchSteps(part);
        if (!steps.length) {
            return <p className="tb-note">This part has no sketches.</p>;
        }
        return (
            <div className="tb-sketch-list">
                {steps.map((f) => {
                    const off = hidden.has(`${part.id}/${f.id}`);
                    return (
                        <button key={f.id} type="button" className={off ? '' : 'on'} onClick={() => setSketchHidden(part.id, f.id, !off)}>
                            <Icon name={off ? 'eye-off' : 'eye'} size={14} />
                            <span>{f.name ?? f.id}</span>
                        </button>
                    );
                })}
            </div>
        );
    },
};
export const explodeTool: ToolDef = {
    id: 'explode',
    label: 'Explode',
    icon: 'explode',
    noApply: true,
    width: 260,
    fields: () => [{ key: 'factor', label: 'Explode', kind: 'range', min: 0, max: 1, step: 0.01 }],
    defaults: ({ project }) => ({ factor: fmt(project?.view.explode ?? 0) }),
    onChange: (key, v) => {
        if (key === 'factor') {
            explodeTo(Number(v.factor));
        }
    },
};
