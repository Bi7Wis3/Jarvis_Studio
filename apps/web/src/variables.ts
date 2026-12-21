// The project's named parameters (global variables) in the web app: their worked-out values, saving the list, and
// what runs after they change. The rules are in @jarvis/core/equations.

import { evaluateVariables, type GlobalVariable, type VariableValues } from '@jarvis/core/equations';
import { runTool, useStudio } from './state';

let cache: { list: readonly GlobalVariable[] | undefined; worked: VariableValues } | null = null;

/** The values of `variables`, worked out once per list. */
export function variableValuesOf(variables: readonly GlobalVariable[] | undefined): VariableValues {
    if (!cache || cache.list !== variables) {
        cache = { list: variables, worked: evaluateVariables(variables) };
    }
    return cache.worked;
}

/** The open project's variables and their values, outside React. */
export const currentVariables = (): GlobalVariable[] => useStudio.getState().project?.variables ?? [];
export const currentVariableValues = (): VariableValues => variableValuesOf(useStudio.getState().project?.variables);

/** The open project's variable values, for a component. */
export function useVariableValues(): VariableValues {
    return variableValuesOf(useStudio((s) => s.project?.variables));
}

type AfterChange = (values: VariableValues) => Promise<string[]>;
const afterChange: AfterChange[] = [];

/**
 * Registers what must be worked out again once the variables have changed (steps with equations, sketch dimensions).
 * Each returns the problems it met, in plain words, for the user.
 */
export function onVariablesChanged(run: AfterChange): void {
    afterChange.push(run);
}

/** Works out again everything that uses the variables; the problems met. */
export async function recomputeEquations(): Promise<string[]> {
    const problems: string[] = [];
    for (const run of afterChange) {
        problems.push(...await run(currentVariableValues()));
    }
    return problems;
}

/**
 * Saves the list of variables, then works out again everything that uses them. Returns the server's refusal, or the
 * problems met while working out the model again (empty: all went well).
 */
export async function saveVariables(variables: GlobalVariable[]): Promise<{ error?: string; problems: string[] }> {
    const answer = await runTool('variables_set', { variables });
    if (answer.isError) {
        return { error: answer.text, problems: [] };
    }
    // The project with the new list arrives over the socket; wait for it before working anything out.
    await waitForVariables(variables);
    return { problems: await recomputeEquations() };
}

async function waitForVariables(variables: GlobalVariable[]): Promise<void> {
    const wanted = variables.map((v) => `${v.name.trim()}=${v.expression.trim().replace(/^=\s*/, '')}`).join('\n');
    for (let i = 0; i < 150; i += 1) {
        if (currentVariables().map((v) => `${v.name}=${v.expression}`).join('\n') === wanted) {
            return;
        }
        await new Promise((r) => setTimeout(r, 20));
    }
}
