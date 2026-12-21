// Equations in the number fields of a tool form: text starting with "=" (=wall*10) worked out to the number the tool
// gets, and the plain rules for keeping them with a step. The rules of an equation are in @jarvis/core/equations.

import type { Project } from '@jarvis/core';
import { evaluateEquation, isEquation, type VariableValues } from '@jarvis/core/equations';
import type { Field, Values } from './toolDefs/types';

export interface ResolvedValues {
    /** The values with every equation that works out replaced by its number, at full precision. */
    values: Values;
    /** The equations of the fields shown, by value key, as typed. */
    equations: Record<string, string>;
    /** Why an equation of a field shown cannot be worked out, by value key. */
    errors: Record<string, string>;
}

/** The value keys of a field that hold numeric text: the field's key, or key0..key2 for a vector. */
export function numberKeys(field: Field): string[] {
    if (field.kind === 'number') {
        return [field.key];
    }
    return field.kind === 'vec' ? [0, 1, 2].map((i) => `${field.key}${i}`) : [];
}

/**
 * Works out the equations in a form's number fields. Hidden fields are worked out too (a tool may still read them)
 * but only the fields shown keep their equations and report errors.
 */
export function resolveValues(fields: readonly Field[], values: Values, variables: VariableValues): ResolvedValues {
    const out: Values = { ...values };
    const equations: Record<string, string> = {};
    const errors: Record<string, string> = {};
    for (const field of fields) {
        const shown = !field.show || field.show(values);
        for (const key of numberKeys(field)) {
            const text = values[key];
            if (!isEquation(text)) {
                continue;
            }
            const worked = evaluateEquation(text, variables);
            if ('value' in worked) {
                out[key] = String(worked.value + 0);
                if (shown) {
                    equations[key] = text.trim();
                }
            } else if (shown) {
                errors[key] = worked.error;
            }
        }
    }
    return { values: out, equations, errors };
}

/** Whether a value holds an equation; such a value is left alone by nudges and drags. */
export const holdsEquation = (values: Values, key: string): boolean => isEquation(values[key]);

/** A patch without the keys whose value is an equation (a spin, drag or derived value does not replace one). */
export function withoutEquationKeys(values: Values, patch: Values | void | undefined): Values {
    const kept: Values = {};
    for (const [key, value] of Object.entries(patch ?? {})) {
        if (!isEquation(values[key])) {
            kept[key] = value;
        }
    }
    return kept;
}

/** The step a form made or edits: a feature of a part, or the part's base body (featureId null). */
export interface StepTarget {
    partId: string;
    featureId: string | null;
}

/** The equations kept with a step, if any. */
export function stepEquationsOf(project: Project | null | undefined, target: StepTarget): Record<string, string> | undefined {
    const part = project?.parts.find((p) => p.id === target.partId);
    const owner = target.featureId ? part?.features?.find((f) => f.id === target.featureId) : part;
    return owner?.equations && Object.keys(owner.equations).length ? owner.equations : undefined;
}

/**
 * The one step that appeared between two states of the project: a new feature of a part, or a new part (its base
 * body, or its only step when it is an empty part built by that step). 'none' when nothing new is there yet,
 * 'unclear' when more than one thing appeared.
 */
export function newStepOf(before: Project | null | undefined, after: Project | null | undefined): StepTarget | 'none' | 'unclear' {
    if (!before || !after) {
        return 'none';
    }
    const old = new Map(before.parts.map((p) => [p.id, new Set((p.features ?? []).map((f) => f.id))]));
    const found: StepTarget[] = [];
    for (const part of after.parts) {
        const had = old.get(part.id);
        const features = part.features ?? [];
        if (!had) {
            const onlyStep = part.shape.kind === 'empty' && features.length === 1;
            found.push({ partId: part.id, featureId: onlyStep ? features[0].id : null });
            continue;
        }
        for (const feature of features) {
            if (!had.has(feature.id)) {
                found.push({ partId: part.id, featureId: feature.id });
            }
        }
    }
    return found.length === 0 ? 'none' : found.length === 1 ? found[0] : 'unclear';
}

/**
 * Whether the worked-out values of `keys` equal the values the step has now. The form shows a step's values with six
 * decimals, so differences below a millionth of a millimetre count as equal.
 */
export function sameNumbers(resolved: Values, current: Values, keys: readonly string[]): boolean {
    return keys.every((key) => {
        const a = resolved[key];
        if (isEquation(a)) {
            // Not worked out (a hidden field with an error): nothing to compare.
            return true;
        }
        const x = typeof a === 'string' ? Number(a) : NaN;
        const y = typeof current[key] === 'string' ? Number(current[key]) : NaN;
        return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-6;
    });
}

/** The errors as one message for the form: "Depth: …". */
export function equationErrorsText(fields: readonly Field[], errors: Record<string, string>): string {
    return Object.entries(errors).map(([key, error]) => {
        const field = fields.find((f) => numberKeys(f).includes(key));
        const axis = field?.kind === 'vec' ? ` ${(field.axes ?? ['X', 'Y', 'Z'])[Number(key.slice(-1))]}` : '';
        return `${field ? `${field.label}${axis}` : key}: ${error}`;
    }).join('\n');
}
