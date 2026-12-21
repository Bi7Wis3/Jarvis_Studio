// Finishing a sketch: the finish panel that saves it as a sketch or turns it into an extrude, cut or revolve.

import { useEffect, useState } from 'react';
import type { Feature, Part, Sketch, SketchShape } from '@jarvis/core';
import { clearEditing, runTool, setWorkspace, useStudio } from '../state';
import { captureToolCalls, type ToolCall } from '../preview';
import { RegionPickSession, useRegionPick } from '../regionPick';
import { showError } from '../menus';
import { solvesAtOnce } from '../sketchSettings';
import { nextFeatureName, type Nameable } from '../featureNames';
import { closeSketch, currentSketch, finishDefaults, setTool, sketchProfiles, useSketcher, type FinishOp, solveSketch } from '../sketcher';
import { axisOptions, axisValue, revolveStepFields, revolveValues } from '../revolveAxis';
import { askDiscard } from '../sketchBar';
import { keepSketchUndo } from '../sketcher/undoKeep';
import { followers } from '../sketchLinks';
import { endName } from '../historyText';
import { fmt, num, opts, attempt, fullPart, PLA_GREY, addPart } from './helpers';
import {
    cutsInward, type FinishChoice, isBlind, extrudeValues, extrudeFields, extrudeOptions, extrudeExtras, extrudePatch, extrudeResets,
    revolveFields, revolveOptions,
} from './profileOptions';
import type { Values, Result, Ctx, PopupApi, ToolDef } from './types';

function finishOp(v: Values): FinishOp {
    const choice = v.op as FinishChoice;
    const mode = choice === 'sketch' ? 'sketch' : choice === 'cut' ? 'cut' : v.result === 'new' ? 'new' : (v.result as 'add' | 'cut') ?? 'add';
    return {
        op: choice === 'revolve' ? 'revolve' : 'extrude',
        mode,
        distance: Number(v.distance) || 0,
        direction: v.direction as FinishOp['direction'],
        ...revolveOptions(v, v.axis),
        ...extrudeOptions(v, mode === 'cut'),
    };
}

export function sketchEditTarget(): { feature: Feature | null; base: SketchShape | null; partId: string } | null {
    const edit = useSketcher.getState().edit;
    const part = edit && fullPart(edit.partId);
    if (!edit || !part) {
        return null;
    }
    const feature = edit.featureId ? part.features?.find((f) => f.id === edit.featureId) ?? null : null;
    return { feature, base: !edit.featureId && part.shape.kind === 'sketch' ? part.shape : null, partId: part.id };
}

/** The part's sketch steps, oldest first. */
export function sketchSteps(part: Part | null | undefined): Extract<Feature, { op: 'sketch' }>[] {
    return (part?.features ?? []).filter((f): f is Extract<Feature, { op: 'sketch' }> => f.op === 'sketch');
}

/** A fresh id and name for the next sketch step of a part: sketch-3, "Sketch3". */
function nextSketch(part: Part | null | undefined): { id: string; name: string } {
    const ids = new Set((part?.features ?? []).map((f) => f.id));
    let n = sketchSteps(part).length + 1;
    while (ids.has(`sketch-${n}`)) {
        n += 1;
    }
    return { id: `sketch-${n}`, name: nextFeatureName(part?.features, { op: 'sketch' }) };
}

/** An extrude or revolve step that builds from a sketch (inline or by reference); `stored` is the step being edited. */
export function sketchOpFeature(op: FinishOp, source: { sketchRef: string } | { sketch: unknown }, label: string, distance: number, angle: number,
    stored?: Feature | null): Record<string, unknown> {
    if (op.op === 'extrude') {
        const verb = op.mode === 'cut' ? 'Cut' : 'Extrude';
        const upTo = !isBlind(op.end) && !op.through;
        const size = upTo ? endName(op.end) : op.through ? 'through all' : `${fmt(distance)} mm`;
        return {
            op: 'extrude', name: `${verb} ${size} · ${label}`, ...source, mode: op.mode === 'cut' ? 'cut' : 'add',
            direction: op.direction, ...(op.through ? { through: true } : upTo ? {} : { distance }),
            ...extrudeExtras(op, op.mode === 'cut'),
        };
    }
    return {
        op: 'revolve', name: `${op.mode === 'cut' ? 'Revolve cut' : 'Revolve'} ${fmt(angle)}° · ${label}`, ...source,
        mode: op.mode === 'cut' ? 'cut' : 'add', ...revolveStepFields({ ...op, angle }, stored),
    };
}

/**
 * Finishes the sketch. A new sketch becomes a named sketch step of the part (a brand-new part starts empty with it),
 * optionally followed by an Extrude, Cut or Revolve that uses it. Editing saves the sketch back in place.
 */
/**
 * Does leaving the sketch need the operation panel? Only when the sketch was started from Extrude, Cut or Revolve
 * (the feature is what was asked for), or it is the own sketch of a feature or base body being edited. A plain
 * sketch, new or edited, is saved as it is: the features that use it are made afterwards, from the part.
 */
export function finishNeedsPanel(): boolean {
    const target = sketchEditTarget();
    if (target) {
        return target.feature?.op !== 'sketch';
    }
    return useSketcher.getState().intent !== 'sketch';
}

/**
 * Leaves the sketch without saving it; when a new sketch has something drawn or an edited one was changed, the
 * sketch bar asks first (sketchBar.ts), and `then` runs once the sketch is left.
 */
export function discardSketch(then?: () => void): void {
    askDiscard(then ?? null);
}

/** Saves the sketch and goes back to the part, without a panel. */
async function exitSketchSaving(ctx: Ctx): Promise<void> {
    const result = await finishTool.apply!({ op: 'sketch', result: 'add', distance: '10', direction: 'normal', through: false, axis: 'v', angle: '360' }, ctx);
    if (result.isError) {
        showError(result.text);
    }
}

export const finishTool: ToolDef = {
    id: 'sk-finish',
    label: 'Exit sketch',
    icon: 'finish',
    hint: 'save the sketch and go back to the part',
    instant: (ctx) => void exitSketchSaving(ctx),
    popupIf: () => finishNeedsPanel(),
    width: 300,
    panel: true,
    regionPick: 'sketcher',
    // The real result (end conditions, offsets, draft, both directions, regions) from the server, as Extrude shows it.
    previewCalls: (v, ctx) => finishPreviewCalls(v, ctx),
    fields: () => {
        const target = sketchEditTarget();
        if (target?.feature?.op === 'sketch') {
            return [];
        }
        const hasPart = !!useSketcher.getState().partId;
        const choices: [string, string][] = target?.feature
            ? target.feature.op === 'extrude' ? [['extrude', 'Extrude'], ['cut', 'Cut']] : [['revolve', 'Revolve']]
            : target?.base
                ? target.base.revolve ? [['revolve', 'Revolve']] : [['extrude', 'Extrude']]
                : [['sketch', 'Sketch only'], ['extrude', 'Extrude'], ...(hasPart ? [['cut', 'Cut'] as [string, string]] : []), ['revolve', 'Revolve']];
        const results = target
            ? (target.feature?.op === 'revolve' ? opts(['add', 'Join'], ['cut', 'Cut']) : [])
            : hasPart ? opts(['add', 'Join'], ['new', 'New body']) : [];
        return [
            ...(choices.length > 1 ? [{ key: 'op', label: 'Operation', kind: 'select' as const, options: opts(...choices) }] : []),
            // A base body's extrude has only a distance and a direction.
            ...extrudeFields((v) => v.op === 'extrude' || v.op === 'cut', (v) => v.op === 'cut', !target?.base),
            // A base body has no history, so no axis steps.
            ...revolveFields((v) => v.op === 'revolve', [{
                key: 'axis', label: 'Axis', kind: 'select', section: 'Axis of revolution', show: (v) => v.op === 'revolve',
                options: axisOptions(useSketcher.getState().geometry, target?.base ? [] : useSketcher.getState().context,
                    target?.feature?.op === 'revolve' ? axisValue(target.feature.axis) : undefined),
            }], !target?.base),
            ...(results.length ? [{ key: 'result', label: 'Result', kind: 'select' as const, options: results, section: 'Result',
                show: (v: Values) => v.op === 'extrude' || v.op === 'revolve' }] : []),
        ];
    },
    defaults: () => {
        const target = sketchEditTarget();
        const op = finishDefaults(target?.feature ?? null, target?.base ?? null);
        queueMicrotask(() => useSketcher.setState({ finishing: op }));
        const choice: FinishChoice = op.mode === 'sketch' ? 'sketch' : op.op === 'revolve' ? 'revolve' : op.mode === 'cut' ? 'cut' : 'extrude';
        const direction = !target && choice === 'cut' && cutsInward() ? 'reverse' : op.direction;
        if (direction !== op.direction) {
            queueMicrotask(() => useSketcher.setState({ finishing: { ...op, direction } }));
        }
        // Lines are picked as the axis by selecting them in the sketch.
        queueMicrotask(() => setTool('select'));
        return {
            op: choice, result: op.mode === 'new' ? 'new' : op.mode === 'cut' && op.op === 'revolve' ? 'cut' : 'add',
            distance: fmt(op.distance), direction, axis: axisValue(op.axis), ...revolveValues(op), ...extrudeValues(op, useSketcher.getState().context),
        };
    },
    onChange: (key, v) => {
        // A cut from a sketch above the part origin goes down into it, and vice versa.
        const patch: Values = key === 'op' && v.op === 'cut' ? { direction: cutsInward() ? 'reverse' : 'normal' } : {};
        Object.assign(patch, extrudePatch(key, v));
        useSketcher.setState({ finishing: finishOp({ ...v, ...patch }) });
        return patch;
    },
    // The picked areas are listed by the property manager (Selected contours).
    extra: (api) => {
        const f = sketchEditTarget()?.feature;
        if (f?.op === 'sketch' || api.values.op === 'sketch') {
            return null;
        }
        return (
            <>
                <RegionPickSession sketchKey={null} initial={f && (f.op === 'extrude' || f.op === 'revolve') ? f.regions : undefined} />
                {api.values.op === 'revolve' && <SketchAxisListener api={api} />}
                <p className="tb-note tb-hint">
                    Click areas in the view to use only those.{api.values.op === 'revolve' ? ' Click a line or centreline to revolve about it.' : ''}
                </p>
            </>
        );
    },
    applyLabel: 'OK',
    apply: (v, ctx) => attempt(async () => {
        // With Automatic solve off, leaving the sketch solves it first (as a rebuild does).
        if (!solvesAtOnce(useSketcher.getState().settings, useSketcher.getState().geometry.curves.length) && !solveSketch()) {
            throw new Error(useSketcher.getState().message ?? 'The sketch does not solve.');
        }
        const { profiles, open } = sketchProfiles();
        // A sketch saved on its own may be open (a path, a guide, reference lines); a feature needs a closed area.
        const plain = v.op === 'sketch' || sketchEditTarget()?.feature?.op === 'sketch';
        if (plain && !useSketcher.getState().geometry.curves.length) {
            throw new Error('The sketch is empty: draw something, or use Discard to leave.');
        }
        if (!plain && !profiles.length) {
            throw new Error(open ? 'The lines do not form a closed profile yet: join the last point to the first.'
                : 'Draw at least one closed profile.');
        }
        const sketch = currentSketch();
        const target = sketchEditTarget();
        const lenient = finishOp(v);
        // A base body's extrude has no options beyond distance and direction.
        const op: FinishOp = lenient.op === 'extrude' && lenient.mode !== 'sketch' && !target?.base
            ? { ...lenient, ...extrudeOptions(v, lenient.mode === 'cut', true) }
            : { ...lenient, end: 'blind', through: false, from: 0, draft: 0, draftOutward: false, flipSide: false, second: null };
        const regions = op.mode === 'sketch' ? [] : useRegionPick.getState().picked;
        const s = useSketcher.getState();
        const distance = op.op === 'extrude' && op.mode !== 'sketch' && isBlind(op.end) ? num(v, 'distance', 'Depth', { positive: true }) : 0;
        if (op.op === 'revolve' && op.mode !== 'sketch') {
            Object.assign(op, revolveOptions(v, v.axis, true));
            if (target?.base && typeof op.axis === 'object' && !('line' in op.axis)) {
                throw new Error('A base body can only revolve about the sketch axes or a line of the sketch.');
            }
        }
        const angle = op.op === 'revolve' && op.mode !== 'sketch' ? op.angle : 360;
        // The sketch's undo and redo are kept with the item it was saved as, for the next time it is opened.
        const done = (result: Result, partId: string, itemId: string | null) => {
            if (!result.isError) {
                keepSketchUndo(partId, itemId, sketch);
                closeSketch();
                clearEditing();
            }
            return result;
        };

        // Editing: write the sketch (and the step's values) back in place, keeping ids and names.
        if (target?.feature?.op === 'sketch') {
            return done(await runTool('features_update', { partId: target.partId, updates: withFollowers(target.partId, target.feature.id, sketch, [{ id: target.feature.id, sketch }]) }), target.partId, target.feature.id);
        }
        if (target?.feature) {
            const ref = 'sketchRef' in target.feature ? target.feature.sketchRef : undefined;
            const mode = op.mode === 'cut' ? 'cut' : 'add';
            let fields: Record<string, unknown> = { mode, ...revolveStepFields(op, target.feature), regions };
            if (op.op === 'extrude') {
                const extras = extrudeExtras(op, mode === 'cut');
                fields = { mode, direction: op.direction, through: op.through, ...(isBlind(op.end) ? { distance } : {}), regions, ...extras };
                Object.assign(fields, extrudeResets(target.feature, fields, op.through));
            }
            const updates = ref ? [{ id: ref, sketch }, { id: target.feature.id, ...fields }] : [{ id: target.feature.id, sketch, ...fields }];
            return done(await runTool('features_update', { partId: target.partId, updates: withFollowers(target.partId, ref ?? target.feature.id, sketch, updates) }),
                target.partId, ref ?? target.feature.id);
        }
        if (target?.base) {
            const shape = op.op === 'extrude'
                ? { kind: 'sketch', sketch, extrude: { distance, direction: op.direction } }
                : { kind: 'sketch', sketch, revolve: { axis: op.axis, ...(angle !== 360 ? { angle } : {}) } };
            return done(await runTool('parts_update', { updates: [{ id: target.partId, shape }] }), target.partId, null);
        }

        // A new sketch: a sketch step, plus the operation that uses it.
        const owner = s.partId ? fullPart(s.partId) : null;
        const intoNewPart = !owner || op.mode === 'new';
        const step = nextSketch(intoNewPart ? null : owner);
        const steps: Record<string, unknown>[] = [{ id: step.id, op: 'sketch', name: step.name, sketch }];
        if (op.mode !== 'sketch') {
            const feature = sketchOpFeature(op.mode === 'new' ? { ...op, mode: 'add' } : op, { sketchRef: step.id }, step.name, distance, angle);
            steps.push({
                ...feature,
                name: nextFeatureName(intoNewPart ? [] : owner?.features, feature as unknown as Nameable),
                ...(regions.length ? { regions } : {}),
            });
        }
        if (intoNewPart) {
            const count = useStudio.getState().history?.parts.length ?? 0;
            const added = await addPart({
                name: owner ? `${owner.name} body` : `Part ${count + 1}`,
                shape: { kind: 'empty' },
                position: owner?.position ?? [0, 0, 0],
                rotation: owner?.rotation ?? [0, 0, 0],
                material: owner?.material ?? PLA_GREY,
                features: steps,
            });
            if (!added.isError && added.id) {
                keepSketchUndo(added.id, step.id, sketch);
                closeSketch();
                clearEditing();
                setWorkspace('part', added.id);
            }
            return added;
        }
        return done(await runTool('features_add', { partId: owner!.id, features: steps }), owner!.id, step.id);
    }),
};

/** The updates with those of the later sketches that are linked to this one (On edge), so one undo takes all back. */
export function withFollowers(partId: string, id: string, sketch: Sketch, updates: Record<string, unknown>[]): Record<string, unknown>[] {
    const r = followers(fullPart(partId)?.features ?? [], id, sketch);
    if (r.failed.length) {
        showError(`${r.failed.join(', ')} could not follow this change (its relations or picked regions no longer fit): open it and check.`);
    }
    return [...updates, ...r.updates.map((u) => ({ ...u }))];
}

/**
 * The calls the finish panel's OK would make, for the live preview: none for a plain sketch (it builds nothing).
 * Capturing is safe here: a captured call answers as an error, so apply neither closes the sketch nor selects.
 */
export function finishPreviewCalls(v: Values, ctx: Ctx): ToolCall[] {
    if (v.op === 'sketch' || sketchEditTarget()?.feature?.op === 'sketch') {
        return [];
    }
    const captured = captureToolCalls(() => finishTool.apply!(v, ctx));
    void captured.result.catch(() => undefined);
    return captured.calls;
}

/** Keeps a popup's `sketch` field in step with sketch curves clicked in the viewport. */
export function SketchPickListener({ api, keyName }: { api: PopupApi; keyName: string }) {
    const picked = useSketcher((s) => s.picked);
    const [seen] = useState(() => picked?.n ?? 0);
    useEffect(() => {
        if (picked && picked.n > seen) {
            api.set(keyName === 'sections'
                ? { sections: [...((api.values.sections as string[]) ?? []).filter((id) => id !== picked.id), picked.id] }
                : { [keyName]: picked.id });
        }
    }, [picked?.n]);
    return null;
}

/** Finish panel, Revolve: a line or centreline selected in the open sketch becomes the axis of revolution. */
function SketchAxisListener({ api }: { api: PopupApi }) {
    const selection = useSketcher((s) => s.selection);
    useEffect(() => {
        const only = selection.length === 1 && selection[0].type === 'curve' ? selection[0].id : null;
        const curve = only && useSketcher.getState().geometry.curves.find((c) => c.id === only);
        if (curve && curve.kind === 'line' && api.values.axis !== `line:${curve.id}`) {
            api.set({ axis: `line:${curve.id}` });
        }
    }, [selection]);
    return null;
}
