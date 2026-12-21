// Equations kept with history steps: saved after a form applies, shown again when the step is edited, and worked out
// again (the step re-applied through its own form's apply, without the form) when the project's variables change.

import type { Feature, Part, Project } from '@jarvis/core';
import type { VariableValues } from '@jarvis/core/equations';
import { newStepOf, resolveValues, sameNumbers, stepEquationsOf, type StepTarget } from './formEquations';
import { useRegionPick } from './regionPick';
import { runTool, useStudio } from './state';
import type { Ctx, Result, ToolDef, Values } from './toolDefs/types';
import { onVariablesChanged } from './variables';

type EditorFor = (part: Part, feature: Feature | null) => ToolDef | 'sketch';

// The tool list is loaded on first use, not with this module: it pulls in every tool, and the tools import the form.
let editorForFn: EditorFor | null = null;

async function loadEditorFor(): Promise<EditorFor> {
    editorForFn ??= (await import('./toolDefs/toolbars')).editorFor;
    return editorForFn;
}

/** Loads the tool list ahead of time, so an edit form can show its equations at once. */
export function preloadEditors(): void {
    void loadEditorFor().catch(() => undefined);
}

const history = (): Project | null => useStudio.getState().history;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function stepOf(project: Project | null, target: StepTarget): { part: Part; feature: Feature | null } | null {
    const part = project?.parts.find((p) => p.id === target.partId);
    if (!part) {
        return null;
    }
    const feature = target.featureId ? part.features?.find((f) => f.id === target.featureId) ?? null : null;
    return target.featureId && !feature ? null : { part, feature };
}

/** Whether `tool` is the form that edits the step: only then do its field keys belong to the step. */
function isEditorOf(editorFor: EditorFor, tool: ToolDef, part: Part, feature: Feature | null): boolean {
    const editor = editorFor(part, feature);
    return editor !== 'sketch' && editor.id === tool.id;
}

/** The step a form edits (ctx.edit), when the form is its editor. */
function editedTarget(editorFor: EditorFor, tool: ToolDef, ctx: Ctx): StepTarget | null {
    if (!ctx.edit) {
        return null;
    }
    const target = { partId: ctx.edit.partId, featureId: ctx.edit.feature?.id ?? null };
    const step = stepOf(ctx.project ?? history(), target);
    return step && isEditorOf(editorFor, tool, step.part, step.feature) ? target : null;
}

/** An edit form's opening values: the step's saved equations over the values the tool read from the step. */
function overlay(base: Values, saved: Record<string, string> | undefined): Values {
    if (!saved) {
        return base;
    }
    const shown = { ...base };
    for (const [key, text] of Object.entries(saved)) {
        if (key in base) {
            shown[key] = text;
        }
    }
    return shown;
}

/**
 * The values an edit form opens with: its defaults with the step's equations over them. Null while the tool list
 * is still loading (then `savedEquationsLater` gives them).
 */
export function withSavedEquations(tool: ToolDef, ctx: Ctx, base: Values): Values | null {
    if (!ctx.edit) {
        return base;
    }
    if (!editorForFn) {
        return null;
    }
    const target = editedTarget(editorForFn, tool, ctx);
    return target ? overlay(base, stepEquationsOf(ctx.project ?? history(), target)) : base;
}

/** The step's equations for an edit form that opened before the tool list had loaded. */
export async function savedEquationsLater(tool: ToolDef, ctx: Ctx): Promise<Record<string, string> | undefined> {
    const target = editedTarget(await loadEditorFor(), tool, ctx);
    return target ? stepEquationsOf(ctx.project ?? history(), target) : undefined;
}

/** Waits (up to `ms`) until `found` gives something for the project as it comes in. */
async function waitFor<T>(found: (project: Project | null) => T | null, ms = 3000): Promise<T | null> {
    for (let waited = 0; ; waited += 25) {
        const answer = found(history());
        if (answer !== null || waited >= ms) {
            return answer;
        }
        await pause(25);
    }
}

async function setEquations(target: StepTarget, equations: Record<string, string>): Promise<Result> {
    return runTool('equations_set', {
        partId: target.partId, ...(target.featureId ? { featureId: target.featureId } : {}), equations,
    });
}

/**
 * After a form applied: keeps its equations with the step it edited, or with the one step it made (found by
 * comparing the project before the apply with the one that arrives after it). Forms that edit or make no step
 * (sketch entities, views), or a step another form edits, are left alone. Returns the server's refusal, if any.
 */
export async function keepStepEquations(tool: ToolDef, ctx: Ctx, equations: Record<string, string>, before: Project | null): Promise<string | null> {
    const any = Object.keys(equations).length > 0;
    if (ctx.edit) {
        const target = { partId: ctx.edit.partId, featureId: ctx.edit.feature?.id ?? null };
        const had = ctx.edit.feature?.equations ?? stepEquationsOf(history(), target);
        if (!any && !(had && Object.keys(had).length)) {
            return null;
        }
        if (!editedTarget(await loadEditorFor(), tool, ctx)) {
            return null;
        }
        const answer = await setEquations(target, equations);
        return answer.isError ? answer.text : null;
    }
    if (!any) {
        return null;
    }
    const editorFor = await loadEditorFor();
    const made = await waitFor((project) => {
        const step = newStepOf(before, project);
        return step === 'none' ? null : step;
    });
    if (!made || made === 'unclear') {
        return null;
    }
    const step = stepOf(history(), made);
    if (!step || !isEditorOf(editorFor, tool, step.part, step.feature)) {
        return null;
    }
    const answer = await setEquations(made, equations);
    return answer.isError ? answer.text : null;
}

/**
 * Runs a step's apply without its form. The sketch tools read the picked regions from the region-pick store, which
 * only a form fills: for the run it holds the step's own regions, and it is put back at once (apply reads the picks
 * before its first wait).
 */
function applyHeadless(tool: ToolDef, values: Values, ctx: Ctx, feature: Feature | null): Promise<Result> {
    const saved = useRegionPick.getState();
    const regions = feature && 'regions' in feature && Array.isArray(feature.regions) ? feature.regions as [number, number][] : [];
    useRegionPick.setState({ picked: regions.map((p) => [p[0], p[1]]) });
    try {
        return tool.apply!(values, ctx);
    } finally {
        useRegionPick.setState({ active: saved.active, sketchKey: saved.sketchKey, picked: saved.picked });
    }
}

const stepName = (part: Part, feature: Feature | null): string => (feature ? feature.name?.split(' · ')[0] || feature.id : part.name);

/** Every step with equations: the part's base body first, then its features in order. */
function stepsWithEquations(project: Project | null): StepTarget[] {
    const targets: StepTarget[] = [];
    for (const part of project?.parts ?? []) {
        if (part.equations && Object.keys(part.equations).length) {
            targets.push({ partId: part.id, featureId: null });
        }
        for (const feature of part.features ?? []) {
            if (feature.equations && Object.keys(feature.equations).length) {
                targets.push({ partId: part.id, featureId: feature.id });
            }
        }
    }
    return targets;
}

/**
 * Works out every step with equations again for new variable values and re-applies those whose numbers changed,
 * one after another. Returns the problems met, in plain words.
 */
export async function reapplyStepEquations(variables: VariableValues): Promise<string[]> {
    const targets = stepsWithEquations(history());
    if (targets.length === 0) {
        return [];
    }
    const editorFor = await loadEditorFor();
    const problems: string[] = [];
    for (const target of targets) {
        const project = history();
        const step = stepOf(project, target);
        const equations = stepEquationsOf(project, target);
        if (!step || !equations) {
            continue;
        }
        const { part, feature } = step;
        const name = stepName(part, feature);
        const tool = editorFor(part, feature);
        if (tool === 'sketch' || !tool.apply || !tool.defaults) {
            problems.push(`${name}: cannot be worked out again.`);
            continue;
        }
        // The same context the property manager gives an edit form of this step.
        const ctx: Ctx = { part, project, edit: { partId: part.id, feature } };
        let answer: Result;
        try {
            const current = tool.defaults(ctx);
            const resolved = resolveValues(tool.fields?.(ctx) ?? [], { ...current, ...equations }, variables);
            const failed = Object.values(resolved.errors)[0];
            if (failed) {
                problems.push(`${name}: ${failed}`);
                continue;
            }
            if (sameNumbers(resolved.values, current, Object.keys(equations))) {
                continue;
            }
            answer = await applyHeadless(tool, resolved.values, ctx, feature);
        } catch (error) {
            answer = { text: error instanceof Error ? error.message : String(error), isError: true };
        }
        if (answer.isError) {
            problems.push(`${name}: ${answer.text}`);
            continue;
        }
        // The changed project arrives over the socket; the next step is worked out from it.
        await waitFor((p) => (p !== project ? p : null));
        if (!stepEquationsOf(history(), target)) {
            await setEquations(target, equations);
        }
    }
    return problems;
}

onVariablesChanged(reapplyStepEquations);
