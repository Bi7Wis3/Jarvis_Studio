// Tools for named parameters (SolidWorks global variables) and for the equations kept with a step's number fields.
// The rules live in @jarvis/core/equations. The studio's forms work the equations out and write the values; these
// tools keep the variables and the equation texts with the project.

import { z } from 'zod';
import {
    equationValueText, evaluateEquation, evaluateVariables, isEquation, variableKey, variableNameError, type GlobalVariable,
} from '@jarvis/core/equations';
import type { ProjectStore } from './store.js';
import type { StudioTool } from './tools.js';

const variable = z.object({
    name: z.string().describe('Letters, digits and underscores, starting with a letter; not case sensitive'),
    expression: z.string().describe('A number or an expression: "2", "wall * 10", "1in + 3mm", "sin(30) * width"'),
    comment: z.string().optional(),
});

/** The variables as a list for the assistant: name = expression = value, or the error. */
export function variablesText(variables: readonly GlobalVariable[] | undefined): string {
    if (!variables?.length) {
        return 'No variables.';
    }
    const worked = evaluateVariables(variables);
    return variables.map((v) => {
        const key = variableKey(v.name);
        const value = key in worked.errors ? `error: ${worked.errors[key]}` : equationValueText(worked.values[key]);
        return `${v.name} = ${v.expression} (${value})${v.comment ? `  // ${v.comment}` : ''}`;
    }).join('\n');
}

/** The list cleaned for keeping: names and expressions trimmed, or the reason it cannot be kept. */
export function cleanVariables(list: GlobalVariable[]): GlobalVariable[] {
    const seen: string[] = [];
    return list.map((v) => {
        const name = v.name.trim();
        const problem = variableNameError(name, seen);
        if (problem) {
            throw new Error(`Variable “${name}”: ${problem}`);
        }
        seen.push(name);
        const expression = v.expression.trim().replace(/^=\s*/, '');
        if (!expression) {
            throw new Error(`Variable “${name}” needs a value.`);
        }
        const comment = v.comment?.trim();
        return { name, expression, ...(comment ? { comment } : {}) };
    });
}

export function equationTools(store: ProjectStore): StudioTool[] {
    return [
        {
            name: 'variables_get',
            description: 'Lists the project\'s named parameters (global variables) with their expressions and values.',
            schema: {},
            run: () => variablesText(store.get().variables),
        },
        {
            name: 'variables_set',
            description: 'Sets the project\'s named parameters (SolidWorks global variables): the whole list, replacing '
                + 'the one there. An expression may use other variables in any order, numbers with units (mm, cm, m, in, '
                + 'ft, deg, rad), + - * / ^, brackets, pi and functions (sin, cos, tan, arcsin, arccos, atn, abs, exp, '
                + 'log, sqr, int, sgn; angles in degrees). Number fields of the studio\'s forms and sketch dimensions use '
                + 'them in equations that start with "=" (=wall*10); the open studio works those out again after a change. '
                + 'This tool only keeps the list: it does not change any dimension itself.',
            schema: { variables: z.array(variable) },
            run: ({ variables }: { variables: GlobalVariable[] }) => {
                const cleaned = cleanVariables(variables);
                store.mutate((draft) => {
                    if (cleaned.length) {
                        draft.variables = cleaned;
                    } else {
                        delete draft.variables;
                    }
                });
                return variablesText(cleaned);
            },
        },
        {
            name: 'equations_set',
            description: 'Keeps the equations typed into the number fields of a step\'s form (by form field key, each '
                + 'starting with "="), or of the part\'s base body when featureId is left out. The whole set for that step: '
                + 'an empty object removes them. It does not change the step\'s values.',
            schema: {
                partId: z.string(),
                featureId: z.string().optional(),
                equations: z.record(z.string(), z.string()),
            },
            run: ({ partId, featureId, equations }: { partId: string; featureId?: string; equations: Record<string, string> }) => {
                const variables = evaluateVariables(store.get().variables);
                const kept: Record<string, string> = {};
                for (const [key, text] of Object.entries(equations)) {
                    if (!isEquation(text)) {
                        throw new Error(`${key}: an equation starts with "=".`);
                    }
                    const worked = evaluateEquation(text, variables);
                    if ('error' in worked) {
                        throw new Error(`${key}: ${worked.error}`);
                    }
                    kept[key] = text.trim();
                }
                let problem: string | null = null;
                store.mutate((draft) => {
                    const part = draft.parts.find((p) => p.id === partId);
                    const target = featureId ? part?.features?.find((f) => f.id === featureId) : part;
                    if (!part || !target) {
                        problem = part ? `No step "${featureId}" in ${partId}.` : `No part with id "${partId}".`;
                        return;
                    }
                    if (Object.keys(kept).length) {
                        target.equations = kept;
                    } else {
                        delete target.equations;
                    }
                });
                return problem ?? `Kept ${Object.keys(kept).length} equation(s) for ${featureId ?? partId}.`;
            },
        },
    ];
}
