// Small helpers the tool forms share: reading numbers and vectors, adding a part, saving a feature.

import { shapeHalfExtents, type Feature, type Material, type Part, type Vec3 } from '@jarvis/core';
import { runTool, select, useStudio } from '../state';
import { loadedMeshBounds } from '../meshes';
import { nextFeatureName, type Nameable } from '../featureNames';
import { stepAtBar } from '../historyOps';
import { valueText } from '../numberText';
import type { Values, Result, Ctx } from './types';

// ---- Helpers ------------------------------------------------------------------------------------------

export const fmt = valueText;

export function num(v: Values, key: string, label: string, opts: { min?: number; positive?: boolean } = {}): number {
    const raw = v[key];
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(n)) {
        throw new Error(`${label} must be a number.`);
    }
    if (opts.positive && n <= 0) {
        throw new Error(`${label} must be greater than 0.`);
    }
    if (opts.min !== undefined && n < opts.min) {
        throw new Error(`${label} must be at least ${opts.min}.`);
    }
    return n;
}

export function vec(v: Values, key: string, label: string): Vec3 {
    return [0, 1, 2].map((i) => num(v, `${key}${i}`, `${label} ${'XYZ'[i]}`)) as Vec3;
}

export function vecValues(key: string, value: Vec3): Values {
    return { [`${key}0`]: fmt(value[0]), [`${key}1`]: fmt(value[1]), [`${key}2`]: fmt(value[2]) };
}

export const opts = (...pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }));

/** Wraps validation errors in the same shape as a server error, so the popup shows them inline. */
export async function attempt(build: () => Promise<Result>): Promise<Result> {
    try {
        return await build();
    } catch (e) {
        return { text: e instanceof Error ? e.message : String(e), isError: true };
    }
}

export function half(part: Part | null): Vec3 {
    return part ? shapeHalfExtents(part.shape) : [10, 10, 10];
}

/**
 * Centre and half size of a part in its own frame: of its built body when that is loaded (a part built from
 * sketches has no size of its own), else of its base shape about the origin.
 */
export function partBox(part: Part | null): { centre: Vec3; half: Vec3 } {
    const box = part ? loadedMeshBounds(part.id) : null;
    if (box) {
        const [lo, hi] = box;
        return { centre: [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2) as Vec3, half: [0, 1, 2].map((i) => (hi[i] - lo[i]) / 2) as Vec3 };
    }
    return { centre: [0, 0, 0], half: half(part) };
}

/** The full part from the history (the viewport copy may be cut back by the timeline). */
export function fullPart(id: string): Part | undefined {
    return useStudio.getState().history?.parts.find((p) => p.id === id);
}

export const PLA_GREY: Material = { color: '#b8bcc4', metalness: 0, roughness: 0.7 };
export const STEEL: Material = { color: '#a3a9b0', metalness: 0.9, roughness: 0.32 };
export const BRASS: Material = { color: '#c9a24a', metalness: 1, roughness: 0.3 };

/** Adds one part, selects it and reports like the server does. */
export async function addPart(part: Record<string, unknown>): Promise<Result & { id?: string }> {
    const result = await runTool('parts_add', { parts: [part] });
    const id = /Added \d+ part\(s\): ([^,]+?)\.$/.exec(result.text)?.[1];
    if (!result.isError && id) {
        select(id);
    }
    return { ...result, id };
}

/** Adds a feature, or updates the edited one in place (keeping its id and name). */
export function saveFeature(ctx: Ctx, feature: Record<string, unknown>): Promise<Result> {
    if (ctx.edit?.feature) {
        const { name: _name, op: _op, ...fields } = feature;
        return runTool('features_update', { partId: ctx.edit.partId, updates: [{ id: ctx.edit.feature.id, ...fields }] });
    }
    if (!ctx.part) {
        return Promise.resolve({ text: 'Select a part first.', isError: true });
    }
    // New steps are named the SolidWorks way (Boss-Extrude1, Fillet2); what they do is in their tooltip. Names
    // count steps below the rollback bar too (the viewport copy of the part leaves them out).
    const all = fullPart(ctx.part.id)?.features ?? ctx.part.features;
    const name = nextFeatureName(all, feature as unknown as Nameable);
    // While the part is rolled back the step goes in at the bar, which then moves below it (as in SolidWorks).
    const before = stepAtBar(useStudio.getState().history, ctx.part.id);
    return runTool('features_add', { partId: ctx.part.id, features: [{ ...feature, name }], ...(before ? { before } : {}) });
}

/** The edited feature, when it has this op. */
export function edited<O extends Feature['op']>(ctx: Ctx, op: O): Extract<Feature, { op: O }> | null {
    const f = ctx.edit?.feature;
    return f && f.op === op ? (f as Extract<Feature, { op: O }>) : null;
}
