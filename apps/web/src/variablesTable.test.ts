import { describe, expect, it } from 'vitest';
import { checkRows, deleteRow, editRow, rowsOf, toVariables } from './variablesTable';

const start = () => rowsOf([
    { name: 'wall', expression: '2' },
    { name: 'width', expression: 'wall * 10', comment: 'outside' },
]);

describe('global variables table', () => {
    it('keeps an empty row at the end to add a variable', () => {
        const rows = start();
        expect(rows).toHaveLength(3);
        const added = editRow(rows, 2, { name: 'depth' });
        expect(added).toHaveLength(4);
        expect(added[3].name).toBe('');
    });

    it('works out every row, in any order', () => {
        const rows = editRow(editRow(start(), 2, { name: 'gap' }), 2, { expression: '=width / 4 + 0.0001' });
        const { checks, ok } = checkRows(rows);
        expect(ok).toBe(true);
        expect(checks.map((c) => c.value)).toEqual([2, 20, 5.0001, undefined]);
    });

    it('reports bad names, empty values, unknown names and cycles in plain words', () => {
        let rows = editRow(start(), 2, { name: '2x', expression: '1' });
        expect(checkRows(rows).checks[2].error).toMatch(/starts with a letter/);
        rows = editRow(rows, 2, { name: 'Wall' });
        expect(checkRows(rows).checks[2].error).toMatch(/already/);
        rows = editRow(rows, 2, { name: 'depth', expression: '' });
        expect(checkRows(rows).checks[2].error).toMatch(/value or an equation/);
        rows = editRow(rows, 0, { expression: 'width / 10' });
        const { checks, ok } = checkRows(rows);
        expect(ok).toBe(false);
        expect(checks[0].error).toBeTruthy();
        expect(checks[1].error).toBeTruthy();
    });

    it('renames a variable in the equations that use it, once the new name is valid', () => {
        let rows = editRow(start(), 0, { name: '' });
        expect(rows[1].expression).toBe('wall * 10');
        rows = editRow(rows, 0, { name: 't' });
        expect(rows[1].expression).toBe('t * 10');
        rows = editRow(rows, 0, { name: 'thick' });
        expect(rows[1].expression).toBe('thick * 10');
        // A name taken by another variable renames nothing.
        rows = editRow(rows, 0, { name: 'width' });
        expect(rows[1].expression).toBe('thick * 10');
    });

    it('deletes a row and saves the rest trimmed, without the = sign', () => {
        let rows = editRow(start(), 2, { name: ' depth ', expression: ' = 3mm ' });
        rows = deleteRow(rows, 0);
        expect(toVariables(rows)).toEqual([
            { name: 'width', expression: 'wall * 10', comment: 'outside' },
            { name: 'depth', expression: '3mm' },
        ]);
        expect(checkRows(rows).checks[0].error).toBeTruthy();
    });
});
