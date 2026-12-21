// The rows of the Global variables form (variablesPanel.tsx): editing them, renaming a variable in the equations that
// use it, and checking them before OK. No React here.

import {
    evaluateVariables, renameInEquation, variableKey, variableNameError, type GlobalVariable,
} from '@jarvis/core/equations';

export interface VariableRow {
    /** Stable key for the list. */
    id: number;
    name: string;
    expression: string;
    comment: string;
    /** The last valid name: what other rows' equations call this variable. */
    was: string;
}

export interface RowCheck {
    value?: number;
    error?: string;
}

let nextId = 1;

export const blankRow = (): VariableRow => ({ id: nextId++, name: '', expression: '', comment: '', was: '' });

export const isBlank = (r: VariableRow): boolean => !r.name.trim() && !r.expression.trim() && !r.comment.trim();

/** Always one empty row at the end, to add a variable. */
export function withBlank(rows: VariableRow[]): VariableRow[] {
    return rows.length && isBlank(rows[rows.length - 1]) ? rows : [...rows, blankRow()];
}

export function rowsOf(variables: readonly GlobalVariable[]): VariableRow[] {
    return withBlank(variables.map((v) => ({
        id: nextId++, name: v.name, expression: v.expression, comment: v.comment ?? '', was: v.name,
    })));
}

const otherNames = (rows: VariableRow[], i: number) => rows.filter((r, k) => k !== i && !isBlank(r)).map((r) => r.name);

/**
 * Changes one row. A new valid name renames the variable in the other rows' equations too; names on the way that are
 * not valid (empty, taken, reserved) change nothing there.
 */
export function editRow(rows: VariableRow[], i: number, patch: Partial<Pick<VariableRow, 'name' | 'expression' | 'comment'>>): VariableRow[] {
    let out = rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
    const row = out[i];
    if (patch.name !== undefined && !variableNameError(row.name, otherNames(out, i))) {
        const to = row.name.trim();
        if (row.was && variableKey(row.was) !== variableKey(to)) {
            out = out.map((r, k) => (k === i ? r : { ...r, expression: renameInEquation(r.expression, row.was, to) }));
        }
        out[i] = { ...row, was: to };
    }
    return withBlank(out);
}

export function deleteRow(rows: VariableRow[], i: number): VariableRow[] {
    return withBlank(rows.filter((_, k) => k !== i));
}

/** Each row's value or problem, in plain words; `ok` when OK can save them. Blank rows are left out. */
export function checkRows(rows: VariableRow[]): { checks: RowCheck[]; ok: boolean } {
    const worked = evaluateVariables(toVariables(rows.filter((r, i) => !isBlank(r) && !variableNameError(r.name, otherNames(rows, i)))));
    const checks = rows.map((r, i): RowCheck => {
        if (isBlank(r)) {
            return {};
        }
        const nameError = variableNameError(r.name, otherNames(rows, i));
        if (nameError) {
            return { error: nameError };
        }
        if (!r.expression.trim().replace(/^=/, '').trim()) {
            return { error: 'Give it a value or an equation.' };
        }
        const key = variableKey(r.name);
        return key in worked.errors ? { error: worked.errors[key] } : { value: worked.values[key] };
    });
    return { checks, ok: checks.every((c) => !c.error) };
}

/** The variables the rows define, as saved: trimmed, without an "=" before the equation. */
export function toVariables(rows: VariableRow[]): GlobalVariable[] {
    return rows.filter((r) => !isBlank(r)).map((r) => ({
        name: r.name.trim(),
        expression: r.expression.trim().replace(/^=\s*/, ''),
        ...(r.comment.trim() ? { comment: r.comment.trim() } : {}),
    }));
}
