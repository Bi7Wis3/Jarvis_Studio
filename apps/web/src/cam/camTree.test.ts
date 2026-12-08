import { describe, expect, it } from 'vitest';
import {
    addFolder, copyName, folderKey, freshName, nextName, folderSuppressed, inFolderOrder, jobTree, noteComments, noteLines, operationsOfRows, pasteOperations, placeOperations,
    removeFolders, stepRows, type CamJob, type CamOperation,
} from '@jarvis/core/cam';

/** Operations reduced to what the operation manager reads. */
const op = (id: string, folder?: string, extra: Partial<CamOperation> = {}): CamOperation =>
    ({ id, name: id.toUpperCase(), suppressed: false, type: 'face', ...(folder ? { folder } : {}), ...extra }) as unknown as CamOperation;
const job = (operations: CamOperation[], folders: { id: string; name: string }[] = []): Pick<CamJob, 'operations' | 'folders'> => ({ operations, folders });
const ids = (ops: CamOperation[]) => ops.map((o) => o.id);
const placed = (ops: CamOperation[]) => ops.map((o) => `${o.id}${o.folder ? `@${o.folder}` : ''}`);

describe('operation manager tree', () => {
    it('keeps a folder\'s operations together where its first one stands, and lists empty folders last', () => {
        const j = job([op('a', 'f'), op('b'), op('c', 'f'), op('d', 'gone')], [{ id: 'f', name: 'Roughing' }, { id: 'e', name: 'Empty' }]);
        expect(ids(inFolderOrder(j.operations, j.folders))).toEqual(['a', 'c', 'b', 'd']);
        const tree = jobTree(j);
        expect(tree.map((i) => i.kind === 'operation' ? i.op.id : `${i.folder.name}[${ids(i.ops).join()}]`)).toEqual(['Roughing[a,c]', 'b', 'd', 'Empty[]']);
        // Old jobs without folders keep their order untouched.
        const old = [op('x'), op('y')];
        expect(inFolderOrder(old, undefined)).toBe(old);
    });

    it('drops operations next to another (taking its folder), into a folder, or at the end', () => {
        const j = job([op('a'), op('b', 'f'), op('c', 'f'), op('d')], [{ id: 'f', name: 'F' }]);
        expect(placed(placeOperations(j, ['d'], { before: 'a' }))).toEqual(['d', 'a', 'b@f', 'c@f']);
        expect(placed(placeOperations(j, ['a'], { after: 'b' }))).toEqual(['b@f', 'a@f', 'c@f', 'd']);
        expect(placed(placeOperations(j, ['a', 'd'], { folder: 'f' }))).toEqual(['b@f', 'c@f', 'a@f', 'd@f']);
        expect(placed(placeOperations(j, ['b'], { folder: null }))).toEqual(['a', 'c@f', 'd', 'b']);
        // Onto itself nothing moves; a missing folder is refused.
        expect(placeOperations(j, ['a'], { before: 'a' })).toBe(j.operations);
        expect(() => placeOperations(j, ['a'], { folder: 'nope' })).toThrow('There is no folder nope');
    });

    it('moves rows up and down: within a folder, out past its ends, over a whole folder, and folders as blocks', () => {
        const j = job([op('a'), op('b', 'f'), op('c', 'f'), op('d')], [{ id: 'f', name: 'F' }]);
        expect(placed(stepRows(j, ['c'], -1))).toEqual(['a', 'c@f', 'b@f', 'd']);
        expect(placed(stepRows(j, ['b'], -1))).toEqual(['a', 'b', 'c@f', 'd']);
        expect(placed(stepRows(j, ['c'], 1))).toEqual(['a', 'b@f', 'c', 'd']);
        expect(placed(stepRows(j, ['a'], 1))).toEqual(['b@f', 'c@f', 'a', 'd']);
        expect(placed(stepRows(j, [folderKey('f')], 1))).toEqual(['a', 'd', 'b@f', 'c@f']);
        // At the top nothing moves, and a block of rows keeps its shape.
        expect(placed(stepRows(j, ['a'], -1))).toEqual(placed(j.operations));
        const flat = job([op('a'), op('b'), op('c'), op('d')]);
        expect(ids(stepRows(flat, ['a', 'b'], -1))).toEqual(['a', 'b', 'c', 'd']);
        expect(ids(stepRows(flat, ['b', 'c'], -1))).toEqual(['b', 'c', 'a', 'd']);
        expect(ids(stepRows(flat, ['b', 'c'], 1))).toEqual(['a', 'd', 'b', 'c']);
    });

    it('pastes copies with new ids and names told apart, unprotected, after the target in its folder', () => {
        const j = job([op('a', undefined, { protected: true, notes: 'Hold down the clamp' }), op('b', 'f'), op('c', 'f')], [{ id: 'f', name: 'F' }]);
        let n = 0;
        const newId = () => `new${++n}`;
        const pasted = pasteOperations(j, [j.operations[0], j.operations[0]], { newId, after: 'b' });
        expect(pasted.ids).toEqual(['new1', 'new2']);
        expect(pasted.operations.map((o) => `${o.id} ${o.name} ${o.folder ?? '-'} ${o.protected ?? false}`))
            .toEqual(['a A - true', 'b B f false', 'new1 A copy f false', 'new2 A copy 2 f false', 'c C f false']);
        // The notes go with the copy; the original is not changed.
        expect(pasted.operations[2].notes).toBe('Hold down the clamp');
        expect(j.operations[0].protected).toBe(true);
        // Into another job: at the end, out of a folder that job does not have, names as they were when asked.
        const other = pasteOperations(job([op('z')]), [j.operations[1]], { newId, keepNames: true });
        expect(placed(other.operations)).toEqual(['z', 'new3']);
        expect(other.operations[1].name).toBe('B');
    });

    it('names new operations, folders and jobs with the lowest number not yet used', () => {
        expect(nextName('Contour', [])).toBe('Contour1');
        expect(nextName('Contour', ['Contour1', 'Contour3', 'Face2'])).toBe('Contour2');
        expect(nextName('Job ', ['Job 1', 'Job 2'])).toBe('Job 3');
        // A numbered name taken meanwhile moves to a free number; a name of the user's own is kept.
        expect(freshName('Contour19', ['Contour19', 'Contour1'])).toBe('Contour2');
        expect(freshName('Contour19', ['Contour1'])).toBe('Contour19');
        expect(freshName('Rough', ['Rough'])).toBe('Rough');
        const gap = addFolder(job([op('a')], [{ id: 'x', name: 'Folder2' }]), 'f');
        expect(gap.folders.map((f) => f.name)).toEqual(['Folder2', 'Folder1']);
        // A kept name already in the job is told apart all the same.
        expect(pasteOperations(job([op('a')]), [op('a')], { newId: () => 'n', keepNames: true }).operations.map((o) => o.name)).toEqual(['A', 'A copy']);
    });

    it('names copies "copy", then "copy 2" and on, also when copying a copy', () => {
        expect(copyName('Face1', ['Face1'])).toBe('Face1 copy');
        expect(copyName('Face1', ['Face1', 'Face1 copy'])).toBe('Face1 copy 2');
        expect(copyName('Face1 copy', ['Face1', 'Face1 copy'])).toBe('Face1 copy 2');
        expect(copyName('Face1 copy 2', ['Face1 copy', 'Face1 copy 2'])).toBe('Face1 copy 3');
    });

    it('makes a folder of the selected operations where the first stands, and takes folders away keeping their operations', () => {
        const j = job([op('a'), op('b'), op('c'), op('d')], [{ id: 'old', name: 'Folder1' }]);
        const made = addFolder(j, 'f', ['b', 'd']);
        expect(made.folders).toEqual([{ id: 'old', name: 'Folder1' }, { id: 'f', name: 'Folder2' }]);
        expect(placed(made.operations)).toEqual(['a', 'b@f', 'd@f', 'c']);
        expect(addFolder(job([op('a')]), 'e').operations.map((o) => o.folder)).toEqual([undefined]);
        const gone = removeFolders({ ...made, defaultFolder: 'f' }, ['f']);
        expect(placed(gone.operations)).toEqual(['a', 'b', 'd', 'c']);
        expect(gone.folders).toEqual([{ id: 'old', name: 'Folder1' }]);
        expect(gone.defaultFolder).toBeUndefined();
    });

    it('acts on a folder\'s operations, and shows it suppressed when all of them are', () => {
        const j = job([op('a'), op('b', 'f', { suppressed: true }), op('c', 'f')], [{ id: 'f', name: 'F' }]);
        expect(ids(operationsOfRows(j, [folderKey('f')]))).toEqual(['b', 'c']);
        expect(ids(operationsOfRows(j, ['c', 'a']))).toEqual(['a', 'c']);
        expect(folderSuppressed(operationsOfRows(j, [folderKey('f')]))).toBe(false);
        expect(folderSuppressed([j.operations[1]])).toBe(true);
        expect(folderSuppressed([])).toBe(false);
    });

    it('writes notes as program comments, a line each, long lines broken at spaces', () => {
        expect(noteLines('')).toEqual([]);
        expect(noteLines('Clamp (left)\n\n  second   line ')).toEqual(['Clamp (left)', 'second line']);
        const long = noteLines('word '.repeat(30));
        expect(long.every((l) => l.length <= 66)).toBe(true);
        expect(long.join(' ')).toBe('word '.repeat(30).trim());
        expect(noteComments('Clamp (left) °')).toEqual(['(Clamp  left  ?)']);
    });
});
