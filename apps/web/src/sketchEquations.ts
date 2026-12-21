// Sketch dimensions driven by equations (=wall*10): worked out again when the project's variables change, each sketch
// solved with the new values and saved as closing it in the sketcher would. The open sketch takes the new values in
// place instead (one undo step), so nothing is saved behind its back.

import type { Feature, Part, Sketch, SketchConstraint, SketchGeometry } from '@jarvis/core';
import { evaluateEquation, type VariableValues } from '@jarvis/core/equations';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { isDimension, loadSolver, solveGeometry, solverReady } from './solver';
import { collapsedCurves, unmetConstraints } from './sketchCheck';
import { syncItems } from './sketchItems';
import { refreshOffsets } from './sketchCurveOffset';
import { regionsOf } from './regionPick';
import { geometryOpenChains, geometryProfiles } from './sketchGeometry';
import { commitGeometry, useSketcher } from './sketcher';
import { runTool, useStudio } from './state';
import { onVariablesChanged } from './variables';

type Dimension = Extract<SketchConstraint, { value: number }>;

const usesEquation = (c: SketchConstraint): c is Dimension => isDimension(c) && !!c.expression && !c.driven;

/** Whether a sketch has dimensions driven by equations. */
export const hasEquations = (g: SketchGeometry | undefined): boolean => !!g?.constraints.some(usesEquation);

/**
 * The sketch with each equation-driven dimension at what its equation comes to now, not solved. An equation with an
 * error keeps the dimension's value and is reported as `<name>: <error>`.
 */
export function withEquationValues(geometry: SketchGeometry, variables: VariableValues, name = 'Sketch'):
    { geometry: SketchGeometry; changed: boolean; problems: string[] } {
    const problems: string[] = [];
    let changed = false;
    const constraints = geometry.constraints.map((c) => {
        if (!usesEquation(c)) {
            return c;
        }
        const r = evaluateEquation(c.expression!, variables);
        if ('error' in r) {
            problems.push(`${name}: ${c.expression}: ${r.error}`);
            return c;
        }
        if (r.value === c.value) {
            return c;
        }
        changed = true;
        return { ...c, value: r.value } as SketchConstraint;
    });
    return { geometry: changed ? { ...geometry, constraints } : geometry, changed, problems };
}

/**
 * Works out the equation-driven dimensions of a sketch again and solves it as the sketcher does after a dimension is
 * typed (the same checks: unmet relations, lines shrunk to points). A sketch that does not solve is left as it was.
 * Needs the solver loaded (loadSolver).
 */
export function reevaluateSketch(geometry: SketchGeometry, variables: VariableValues, name = 'Sketch'):
    { geometry: SketchGeometry; changed: boolean; problems: string[] } {
    const valued = withEquationValues(geometry, variables, name);
    if (!valued.changed) {
        return { geometry, changed: false, problems: valued.problems };
    }
    const next = syncItems(valued.geometry);
    const solved = solveGeometry(next);
    const was = new Set(collapsedCurves(next));
    const fails = !solved.ok ? 'the relations conflict with the new values'
        : unmetConstraints(solved.geometry).length ? 'not every relation can hold with the new values'
            : collapsedCurves(solved.geometry).some((id) => !was.has(id)) ? 'the new values would shrink a curve to nothing' : null;
    if (fails || !solved.ok) {
        return { geometry, changed: false, problems: [...valued.problems, `${name}: ${fails}; the sketch is left as it was.`] };
    }
    return { geometry: refreshOffsets(solved.geometry), changed: true, problems: valued.problems };
}

/** A saved sketch with new geometry: its profiles, regions and open chains made again from it (as sketchLinks.ts does). */
export function sketchWithGeometry(own: Sketch, geometry: SketchGeometry): Sketch {
    const regions = regionsOf(geometry);
    const open = geometryOpenChains(geometry);
    const { regions: _r, open: _o, ...rest } = own;
    return { ...rest, geometry, profiles: geometryProfiles(geometry).profiles, ...(regions.length ? { regions } : {}), ...(open.length ? { open } : {}) };
}

type Holder = Feature & { sketch?: Sketch; name?: string };

/** Works out the open sketch and every saved sketch again with the variables; saves what changed. The problems met. */
export async function updateSketchEquations(variables: VariableValues): Promise<string[]> {
    const problems: string[] = [];
    const parts = (useStudio.getState().history?.parts ?? []).filter((p) => !p.instanceOf);
    const sk = useSketcher.getState();
    const openHasEquations = sk.active && hasEquations(sk.geometry);
    const savedWithEquations = parts.some((p) => (p.shape.kind === 'sketch' && hasEquations(p.shape.sketch.geometry))
        || (p.features ?? []).some((f) => hasEquations((f as Holder).sketch?.geometry)));
    if (!openHasEquations && !savedWithEquations) {
        return problems;
    }
    if (!solverReady()) {
        await loadSolver(wasmUrl);
    }
    // The open sketch: new values in place (one undo step); it is saved when it is closed.
    const edit = sk.active ? sk.edit : null;
    if (openHasEquations) {
        const r = withEquationValues(sk.geometry, variables, 'The open sketch');
        problems.push(...r.problems);
        if (r.changed && !commitGeometry(r.geometry)) {
            problems.push(`The open sketch: ${useSketcher.getState().message ?? 'it does not solve with the new values'}`);
        }
    }
    const { withFollowers } = await import('./toolDefs/sketchFinish');
    for (const part of parts) {
        for (const f of (part.features ?? []) as Holder[]) {
            const own = f.sketch;
            if (!own?.geometry || own.derived || (sk.active && edit?.partId === part.id && edit.featureId === f.id) || !hasEquations(own.geometry)) {
                continue;
            }
            const name = f.name ?? 'Sketch';
            const r = reevaluateSketch(own.geometry, variables, name);
            problems.push(...r.problems);
            if (!r.changed) {
                continue;
            }
            const sketch = sketchWithGeometry(own, r.geometry);
            const answer = await runTool('features_update', { partId: part.id, updates: withFollowers(part.id, f.id, sketch, [{ id: f.id, sketch }]) });
            if (answer.isError) {
                problems.push(`${name}: ${answer.text}`);
            }
        }
        await updateBaseSketch(part, variables, sk.active && !!edit && edit.partId === part.id && edit.featureId === null, problems);
    }
    return problems;
}

async function updateBaseSketch(part: Part, variables: VariableValues, open: boolean, problems: string[]): Promise<void> {
    const shape = part.shape;
    if (shape.kind !== 'sketch' || open || !hasEquations(shape.sketch.geometry)) {
        return;
    }
    const name = `${part.name} (base body sketch)`;
    const r = reevaluateSketch(shape.sketch.geometry!, variables, name);
    problems.push(...r.problems);
    if (!r.changed) {
        return;
    }
    const answer = await runTool('parts_update', { updates: [{ id: part.id, shape: { ...shape, sketch: sketchWithGeometry(shape.sketch, r.geometry) } }] });
    if (answer.isError) {
        problems.push(`${name}: ${answer.text}`);
    }
}

onVariablesChanged(updateSketchEquations);
