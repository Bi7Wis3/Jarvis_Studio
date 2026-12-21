// Named parameters (SolidWorks global variables) and the equations typed into number fields. A variable is a name
// and an expression, which may use other variables, numbers with units (100in + 3mm), the functions of
// expression.ts and pi. Names are not case sensitive; in an expression they are written bare or in double quotes.
// Values are plain numbers in the document's units (mm, degrees); trigonometric functions work in degrees.

import { compileExpression, reservedName } from './expression';

export interface GlobalVariable {
    name: string;
    /** What it equals: a number or an expression, without the "=" sign. */
    expression: string;
    comment?: string;
}

/** The variables worked out: values and errors by name in lower case. */
export interface VariableValues {
    values: Record<string, number>;
    errors: Record<string, string>;
}

export const NO_VARIABLES: VariableValues = { values: {}, errors: {} };

/** The name as it is looked up: trimmed, lower case. */
export const variableKey = (name: string): string => name.trim().toLowerCase();

/** Why a variable cannot have this name (`others`: the names already taken), or null. */
export function variableNameError(name: string, others: readonly string[] = []): string | null {
    const n = name.trim();
    if (!n) {
        return 'Give the variable a name.';
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) {
        return 'A name starts with a letter and has only letters, digits and underscores.';
    }
    if (reservedName(n)) {
        return `“${n}” is a function, constant or unit of equations; choose another name.`;
    }
    if (others.some((o) => variableKey(o) === variableKey(n))) {
        return `There is a variable “${n}” already.`;
    }
    return null;
}

const EQUATION_OPTIONS = { degrees: true, units: true } as const;

/** Works out every variable, whatever order they are listed in. One that refers to itself, directly or not, is an error. */
export function evaluateVariables(variables: readonly GlobalVariable[] | undefined): VariableValues {
    const list = variables ?? [];
    const keys = list.map((v) => variableKey(v.name));
    const values: Record<string, number> = {};
    const errors: Record<string, string> = {};
    const state = new Map<string, 'busy' | 'done'>();
    class Failed extends Error {}
    const lookup: Record<string, number> = {};
    const evaluate = (key: string): number => {
        if (state.get(key) === 'done') {
            if (key in errors) {
                throw new Failed(`“${key}” has an error`);
            }
            return values[key];
        }
        if (state.get(key) === 'busy') {
            throw new Failed(`“${key}” refers to itself`);
        }
        state.set(key, 'busy');
        const variable = list[keys.indexOf(key)];
        try {
            const compiled = compileExpression(variable.expression.replace(/^\s*=/, ''), keys, EQUATION_OPTIONS);
            if ('error' in compiled) {
                throw new Failed(compiled.error);
            }
            const value = compiled.f(lookup);
            if (!Number.isFinite(value)) {
                throw new Failed('The result is not a number');
            }
            values[key] = value;
        } catch (e) {
            if (!(e instanceof Failed)) {
                throw e;
            }
            errors[key] = e.message;
            state.set(key, 'done');
            throw new Failed(`“${variable.name.trim()}”: ${e.message}`);
        }
        state.set(key, 'done');
        return values[key];
    };
    for (const key of new Set(keys)) {
        Object.defineProperty(lookup, key, { get: () => evaluate(key), enumerable: true });
    }
    for (const key of keys) {
        try {
            evaluate(key);
        } catch (e) {
            if (!(e instanceof Failed)) {
                throw e;
            }
        }
    }
    return { values, errors };
}

/** Whether a number field's text is an equation: it starts with "=". */
export const isEquation = (text: unknown): text is string => typeof text === 'string' && text.trimStart().startsWith('=');

/** An equation's text without its "=" sign and outer spaces. */
export const equationBody = (text: string): string => text.trim().replace(/^=/, '').trim();

/**
 * The value of an equation (with or without its "=") given the variables. A variable that has an error itself makes
 * the equation one.
 */
export function evaluateEquation(text: string, variables: VariableValues = NO_VARIABLES): { value: number } | { error: string } {
    const names = [...Object.keys(variables.values), ...Object.keys(variables.errors)];
    const compiled = compileExpression(equationBody(text), names, EQUATION_OPTIONS);
    if ('error' in compiled) {
        return { error: compiled.error };
    }
    let broken: string | null = null;
    const lookup: Record<string, number> = {};
    for (const name of names) {
        Object.defineProperty(lookup, name, {
            get: () => {
                if (name in variables.errors) {
                    broken ??= name;
                    return NaN;
                }
                return variables.values[name];
            },
        });
    }
    const value = compiled.f(lookup);
    if (broken) {
        return { error: `The variable “${broken}” has an error: ${variables.errors[broken]}` };
    }
    return Number.isFinite(value) ? { value } : { error: 'The result is not a number.' };
}

/** The variables of `names` an equation uses (lower case), in the order they first appear. */
export function equationVariables(text: string, names: readonly string[]): string[] {
    const known = new Set(names.map(variableKey));
    const found: string[] = [];
    for (const m of equationBody(text).matchAll(/"([^"]*)"|([A-Za-z_][A-Za-z0-9_]*)(?!\s*\()/g)) {
        const key = variableKey(m[1] ?? m[2]);
        if (known.has(key) && !found.includes(key)) {
            found.push(key);
        }
    }
    return found;
}

/** An equation with every use of the variable `from` written as `to` (a variable renamed). */
export function renameInEquation(text: string, from: string, to: string): string {
    const key = variableKey(from);
    return text.replace(/"([^"]*)"|([A-Za-z_][A-Za-z0-9_]*)(?!\s*\()/g, (all, quoted: string | undefined, bare: string | undefined) => {
        if (variableKey(quoted ?? bare ?? '') !== key) {
            return all;
        }
        return quoted !== undefined ? `"${to}"` : to;
    });
}

/** A value as an equation shows it next to its text: up to six decimals, no trailing zeros. */
export const equationValueText = (value: number): string => String(Math.round(value * 1e6) / 1e6 + 0);
