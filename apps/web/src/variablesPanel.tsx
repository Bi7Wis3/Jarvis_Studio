// Equations > Global variables: the project's named values (wall = 2, width = wall * 10) in a table in the left
// panel, worked out while typing. OK saves them, then every equation that uses them is worked out again.

import { useState, type KeyboardEvent } from 'react';
import { equationValueText } from '@jarvis/core/equations';
import type { ToolDef } from './toolDefs/types';
import { currentVariables, saveVariables } from './variables';
import { checkRows, deleteRow, editRow, isBlank, rowsOf, toVariables, type VariableRow } from './variablesTable';
import './sketchEquations';
import './variablesPanel.css';

/** The rows as last edited, for OK. */
let latest: VariableRow[] | null = null;

function VariablesTable() {
    const [rows, setRows] = useState(() => rowsOf(currentVariables()));
    latest = rows;
    const { checks } = checkRows(rows);
    const change = (i: number, patch: Partial<Pick<VariableRow, 'name' | 'expression' | 'comment'>>) => setRows((r) => editRow(r, i, patch));
    // Enter goes to the next row's name (the empty row at the end adds a variable) instead of OK.
    const enter = (i: number) => (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== 'Enter') {
            return;
        }
        event.preventDefault();
        const table = event.currentTarget.closest('.var-table');
        window.setTimeout(() => table?.querySelector<HTMLInputElement>(`[data-var-row="${i + 1}"]`)?.focus(), 0);
    };
    return (
        <div className="var-table" role="table" aria-label="Global variables">
            <div className="var-head" role="row">
                <span role="columnheader">Name</span>
                <span role="columnheader">Value / equation</span>
                <span role="columnheader">Evaluates to</span>
                <span role="columnheader">Comment</span>
                <span />
            </div>
            {rows.map((row, i) => {
                const check = checks[i];
                const blank = isBlank(row);
                return (
                    <div key={row.id} className={`var-row ${check.error ? 'bad' : ''}`} role="row">
                        <input
                            value={row.name}
                            placeholder={blank ? 'Add' : ''}
                            data-var-row={i}
                            aria-label="Name"
                            spellCheck={false}
                            onChange={(e) => change(i, { name: e.target.value })}
                            onKeyDown={enter(i)}
                        />
                        <input
                            value={row.expression}
                            aria-label="Value or equation"
                            spellCheck={false}
                            onChange={(e) => change(i, { expression: e.target.value })}
                            onKeyDown={enter(i)}
                        />
                        <span className="var-value" title={check.value !== undefined ? String(check.value) : undefined}>
                            {check.value !== undefined ? equationValueText(check.value) : ''}
                        </span>
                        <input
                            value={row.comment}
                            aria-label="Comment"
                            onChange={(e) => change(i, { comment: e.target.value })}
                            onKeyDown={enter(i)}
                        />
                        {blank ? <span /> : (
                            <button type="button" className="var-delete" title="Delete this variable" aria-label={`Delete ${row.name || 'this row'}`}
                                onClick={() => setRows((r) => deleteRow(r, i))}>
                                ×
                            </button>
                        )}
                        {check.error && <small className="var-error">{check.error}</small>}
                    </div>
                );
            })}
            <p className="tb-note var-help">Use a variable by typing = in a number field or a dimension: =wall*10. Units: 3mm, 1in, 45deg.</p>
        </div>
    );
}

export const equationsTool: ToolDef = {
    id: 'equations',
    label: 'Global variables',
    icon: 'equations',
    hint: 'Named values for equations: type =name in any number field',
    panel: true,
    width: 420,
    unavailable: (ctx) => (ctx.project ? null : 'Open a project first.'),
    top: () => <VariablesTable />,
    apply: async () => {
        const rows = latest ?? rowsOf(currentVariables());
        if (!checkRows(rows).ok) {
            return { text: 'Fix the rows marked in red first.', isError: true };
        }
        const saved = await saveVariables(toVariables(rows));
        if (saved.error) {
            return { text: saved.error, isError: true };
        }
        if (saved.problems.length) {
            return { text: `Saved. These could not be worked out again:\n${saved.problems.join('\n')}`, isError: true };
        }
        return { text: '', isError: false };
    },
};
