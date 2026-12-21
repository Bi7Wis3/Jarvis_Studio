// Equations kept with steps: saved after an apply, shown on edit, and re-applied when the variables change.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Feature, Part, Project } from '@jarvis/core';
import { evaluateVariables } from '@jarvis/core/equations';
import { useRegionPick } from './regionPick';
import { useStudio } from './state';
import { keepStepEquations, reapplyStepEquations, savedEquationsLater, withSavedEquations } from './stepEquations';
import type { Ctx, ToolDef, Values } from './toolDefs/types';

const calls: { name: string; args: Record<string, unknown> }[] = [];
vi.mock('./state', async (original) => ({
    ...(await original<typeof import('./state')>()),
    runTool: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (name === 'equations_set') {
            setStep(args.partId as string, (args.featureId as string | undefined) ?? null, { equations: args.equations });
        }
        return { text: 'ok', isError: false };
    },
}));

const applied: { values: Values; ctx: Ctx; picked: unknown }[] = [];

/** A stand-in fillet form: one radius, read from the step and written back like features_update. */
const filletTool: ToolDef = {
    id: 'fillet',
    label: 'Fillet',
    icon: 'fillet',
    fields: () => [{ key: 'radius', label: 'Radius', kind: 'number' }],
    defaults: (ctx) => ({ radius: String((ctx.edit?.feature as { radius?: number } | null)?.radius ?? 1) }),
    apply: async (v, ctx) => {
        applied.push({ values: v, ctx, picked: useRegionPick.getState().picked });
        setStep(ctx.edit!.partId, ctx.edit!.feature!.id, { radius: Number(v.radius) });
        return { text: 'Updated.', isError: false };
    },
};

vi.mock('./toolDefs/toolbars', () => ({
    editorFor: (_part: Part, feature: Feature | null) => (feature?.op === 'fillet' ? filletTool : feature ? 'sketch' : filletTool),
}));

function setStep(partId: string, featureId: string | null, patch: Record<string, unknown>): void {
    const history = useStudio.getState().history!;
    const parts = history.parts.map((p) => {
        if (p.id !== partId) {
            return p;
        }
        if (!featureId) {
            return { ...p, ...patch } as Part;
        }
        return { ...p, features: p.features!.map((f) => (f.id === featureId ? { ...f, ...patch } as Feature : f)) };
    });
    useStudio.setState({ history: { ...history, parts } });
}

const features = (): Feature[] => [
    { id: 'f1', op: 'fillet', name: 'Fillet1', radius: 1, equations: { radius: '=wall*2' }, regions: [[3, 4]] } as unknown as Feature,
    { id: 'f2', op: 'extrude', name: 'Boss-Extrude1', equations: { distance: '=wall' } } as unknown as Feature,
];

beforeEach(() => {
    calls.length = 0;
    applied.length = 0;
    useRegionPick.setState({ active: false, sketchKey: null, picked: [] });
    useStudio.setState({ history: { parts: [{ id: 'p1', name: 'Part1', shape: { kind: 'box' }, features: features() }] } as unknown as Project });
});

const project = () => useStudio.getState().history!;
const part = () => project().parts[0];
const fillet = () => part().features![0];

describe('re-applying steps after a variable change', () => {
    it('applies each changed step with its worked-out values, as the edit form would', async () => {
        const problems = await reapplyStepEquations(evaluateVariables([{ name: 'wall', expression: '0.00003' }]));
        expect(problems).toEqual(['Boss-Extrude1: cannot be worked out again.']);
        expect(applied).toHaveLength(1);
        expect(applied[0].values.radius).toBe('0.00006');
        expect(applied[0].ctx.edit).toEqual({ partId: 'p1', feature: expect.objectContaining({ id: 'f1' }) });
        // The step's own regions while it ran; the store is put back after.
        expect(applied[0].picked).toEqual([[3, 4]]);
        expect(useRegionPick.getState().picked).toEqual([]);
        expect((fillet() as unknown as { radius: number }).radius).toBe(0.00006);
        // The step kept its equations: no second call needed.
        expect(calls.filter((c) => c.name === 'equations_set')).toEqual([]);
    });

    it('skips steps whose numbers did not change, and reports equations that fail', async () => {
        setStep('p1', 'f1', { radius: 4 });
        await reapplyStepEquations(evaluateVariables([{ name: 'wall', expression: '2' }]));
        expect(applied).toHaveLength(0);
        const problems = await reapplyStepEquations(evaluateVariables([]));
        expect(problems[0]).toMatch(/^Fillet1: /);
        expect(applied).toHaveLength(0);
    });
});

describe('keeping equations after an apply', () => {
    it('keeps them with the step an edit form changed, and removes them when they were taken out', async () => {
        const ctx: Ctx = { part: part(), project: project(), edit: { partId: 'p1', feature: fillet() } };
        await keepStepEquations(filletTool, ctx, { radius: '=wall' }, project());
        expect(calls.at(-1)).toEqual({ name: 'equations_set', args: { partId: 'p1', featureId: 'f1', equations: { radius: '=wall' } } });
        await keepStepEquations(filletTool, ctx, {}, project());
        expect(calls.at(-1)!.args.equations).toEqual({});
    });

    it('leaves steps without equations and steps of another form alone', async () => {
        setStep('p1', 'f1', { equations: undefined });
        const ctx: Ctx = { part: part(), project: project(), edit: { partId: 'p1', feature: fillet() } };
        await keepStepEquations(filletTool, ctx, {}, project());
        const other: ToolDef = { ...filletTool, id: 'sk-finish' };
        await keepStepEquations(other, ctx, { radius: '=wall' }, project());
        expect(calls).toEqual([]);
    });

    it('finds the new step a form made', async () => {
        const before = project();
        const ctx: Ctx = { part: part(), project: before, edit: null };
        const kept = keepStepEquations(filletTool, ctx, { radius: '=wall' }, before);
        // The new project arrives over the socket a moment later.
        setTimeout(() => useStudio.setState({
            history: { ...before, parts: [{ ...part(), features: [...part().features!, { id: 'f3', op: 'fillet', radius: 2 } as unknown as Feature] }] },
        }), 50);
        expect(await kept).toBeNull();
        expect(calls).toEqual([{ name: 'equations_set', args: { partId: 'p1', featureId: 'f3', equations: { radius: '=wall' } } }]);
    });

    it('shows the saved equations when the step is edited', async () => {
        const ctx: Ctx = { part: part(), project: project(), edit: { partId: 'p1', feature: fillet() } };
        expect(await savedEquationsLater(filletTool, ctx)).toEqual({ radius: '=wall*2' });
        expect(withSavedEquations(filletTool, ctx, { radius: '1', other: '3' })).toEqual({ radius: '=wall*2', other: '3' });
    });
});
