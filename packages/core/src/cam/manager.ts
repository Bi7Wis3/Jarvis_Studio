// The operation manager's commands on a job, as pure functions: folders, order, copies, and the text written for
// notes. The order of `job.operations` is the machining order; a folder's operations always stand together in it,
// so the tree and the order agree.

import type { CamFolder, CamJob, CamOperation } from './job';

/** A row at the top level of a job's tree: an operation, or a folder with its operations. */
export type TreeItem = { kind: 'operation'; op: CamOperation } | { kind: 'folder'; folder: CamFolder; ops: CamOperation[] };

/** The key of a folder among operation ids (which are never like it). */
export const folderKey = (id: string): string => `folder:${id}`;
export const isFolderKey = (key: string): boolean => key.startsWith('folder:');
export const folderIdOf = (key: string): string => key.slice('folder:'.length);

/** The folder an operation is in, when the job has that folder. */
export function folderOf(job: Pick<CamJob, 'folders'>, op: CamOperation): string | null {
    return op.folder && job.folders?.some((f) => f.id === op.folder) ? op.folder : null;
}

/** The operations in tree order: each folder's operations gathered where its first one stands. */
export function inFolderOrder(operations: CamOperation[], folders: CamFolder[] | undefined): CamOperation[] {
    const known = new Set((folders ?? []).map((f) => f.id));
    if (!known.size) {
        return operations;
    }
    const out: CamOperation[] = [];
    const done = new Set<string>();
    for (const op of operations) {
        const f = op.folder && known.has(op.folder) ? op.folder : null;
        if (!f) {
            out.push(op);
        } else if (!done.has(f)) {
            done.add(f);
            out.push(...operations.filter((o) => o.folder === f));
        }
    }
    return out;
}

/** The rows of a job's tree in order; empty folders come last. */
export function jobTree(job: Pick<CamJob, 'operations' | 'folders'>): TreeItem[] {
    const folders = job.folders ?? [];
    const items: TreeItem[] = [];
    const seen = new Set<string>();
    for (const op of inFolderOrder(job.operations, folders)) {
        const folder = op.folder ? folders.find((f) => f.id === op.folder) : undefined;
        if (!folder) {
            items.push({ kind: 'operation', op });
        } else if (!seen.has(folder.id)) {
            seen.add(folder.id);
            items.push({ kind: 'folder', folder, ops: job.operations.filter((o) => o.folder === folder.id) });
        }
    }
    for (const folder of folders) {
        if (!seen.has(folder.id)) {
            items.push({ kind: 'folder', folder, ops: [] });
        }
    }
    return items;
}

const flatten = (items: TreeItem[]): CamOperation[] => items.flatMap((i) => i.kind === 'operation' ? [i.op] : i.ops);

/** An operation with its folder set (or taken away). */
function inFolder(op: CamOperation, folder: string | null): CamOperation {
    const { folder: _old, ...rest } = op;
    return (folder ? { ...rest, folder } : rest) as CamOperation;
}

/**
 * Moves operations next to another one (taking its folder), or into a folder (after its last operation), or to the
 * end of the job. What is moved keeps its own order.
 */
export function placeOperations(job: Pick<CamJob, 'operations' | 'folders'>, ids: string[], to: { before?: string; after?: string; folder?: string | null }): CamOperation[] {
    const anchor = to.before ?? to.after;
    if (anchor && ids.includes(anchor)) {
        return job.operations;
    }
    const moving = job.operations.filter((o) => ids.includes(o.id));
    const rest = job.operations.filter((o) => !ids.includes(o.id));
    const target = anchor ? rest.find((o) => o.id === anchor) : undefined;
    if (anchor && !target) {
        throw new Error(`There is no operation ${anchor}`);
    }
    const folder = to.folder !== undefined ? to.folder : target ? folderOf(job, target) : null;
    if (folder && !job.folders?.some((f) => f.id === folder)) {
        throw new Error(`There is no folder ${folder}`);
    }
    let at = rest.length;
    if (target) {
        at = rest.indexOf(target) + (to.after ? 1 : 0);
    } else if (folder) {
        const members = rest.map((o, i) => o.folder === folder ? i : -1).filter((i) => i >= 0);
        at = members.length ? members[members.length - 1] + 1 : rest.length;
    }
    rest.splice(at, 0, ...moving.map((o) => inFolder(o, folder)));
    return inFolderOrder(rest, job.folders);
}

/**
 * Moves rows one place up (-1) or down (1) among their neighbours: an operation within its folder, out of it past
 * either end, and over a whole folder at the top level; a folder past its neighbours. Rows given are operation ids
 * and folder keys; ones that cannot go further stay.
 */
export function stepRows(job: Pick<CamJob, 'operations' | 'folders'>, keys: string[], by: -1 | 1): CamOperation[] {
    let ops = inFolderOrder(job.operations, job.folders);
    const order = jobTree({ ...job, operations: ops }).flatMap((i) => i.kind === 'operation' ? [i.op.id] : [folderKey(i.folder.id), ...i.ops.map((o) => o.id)]);
    const wanted = order.filter((k) => keys.includes(k));
    // A row held at the end holds the moving rows behind it, so a block keeps its shape.
    const stuck = new Set<string>();
    for (const key of by < 0 ? wanted : [...wanted].reverse()) {
        const next = stepRow({ ...job, operations: ops }, key, by, stuck);
        if (next) {
            ops = next;
        } else {
            stuck.add(key);
        }
    }
    return ops;
}

const keyOf = (i: TreeItem): string => i.kind === 'operation' ? i.op.id : folderKey(i.folder.id);
const emptyFolder = (i: TreeItem): boolean => i.kind === 'folder' && !i.ops.length;

/** One row moved one place, or null when it cannot go (an empty folder stays last). */
function stepRow(job: Pick<CamJob, 'operations' | 'folders'>, key: string, by: -1 | 1, stuck: Set<string>): CamOperation[] | null {
    const items = jobTree(job);
    const top = items.findIndex((i) => keyOf(i) === key);
    if (top >= 0) {
        const other = top + by;
        if (other < 0 || other >= items.length || stuck.has(keyOf(items[other])) || emptyFolder(items[top]) || emptyFolder(items[other])) {
            return null;
        }
        const next = [...items];
        [next[top], next[other]] = [next[other], next[top]];
        return flatten(next);
    }
    // An operation in a folder.
    const at = items.findIndex((i) => i.kind === 'folder' && i.ops.some((o) => o.id === key));
    if (at < 0) {
        return null;
    }
    const folder = items[at] as Extract<TreeItem, { kind: 'folder' }>;
    const k = folder.ops.findIndex((o) => o.id === key);
    const other = k + by;
    const next: TreeItem[] = [...items];
    if (other >= 0 && other < folder.ops.length) {
        if (stuck.has(folder.ops[other].id)) {
            return null;
        }
        const ops = [...folder.ops];
        [ops[k], ops[other]] = [ops[other], ops[k]];
        next[at] = { ...folder, ops };
        return flatten(next);
    }
    // Past the folder's end: out of it, just above or below it.
    next[at] = { ...folder, ops: folder.ops.filter((o) => o.id !== key) };
    next.splice(by < 0 ? at : at + 1, 0, { kind: 'operation', op: inFolder(folder.ops[k], null) });
    return flatten(next);
}

/** The lowest-numbered name `base1`, `base2`, ... not in `taken` (a gap left by a deletion is used again). */
export function nextName(base: string, taken: Iterable<string>): string {
    const names = new Set(taken);
    for (let n = 1; ; n++) {
        if (!names.has(`${base}${n}`)) {
            return `${base}${n}`;
        }
    }
}

/**
 * The name of a new operation that would repeat one already in the job: a numbered name ("Contour19", made while
 * another save took that number) moves to the lowest number free; any other name is kept as given.
 */
export function freshName(name: string, taken: Iterable<string>): string {
    const names = new Set(taken);
    const numbered = /^(.*\D)\d+$/.exec(name);
    return names.has(name) && numbered ? nextName(numbered[1], names) : name;
}

/** A name not yet in the job for a copy: "Face1 copy", then "Face1 copy 2" and on. */
export function copyName(name: string, taken: Iterable<string>): string {
    const names = new Set(taken);
    const base = `${name.replace(/ copy(?: \d+)?$/, '')} copy`;
    if (!names.has(base)) {
        return base;
    }
    for (let n = 2; ; n++) {
        if (!names.has(`${base} ${n}`)) {
            return `${base} ${n}`;
        }
    }
}

/**
 * Copies of operations put into a job: new ids, names told apart from those already there (unless `keepNames`),
 * not protected (a copy has no kept toolpath of its own). They go after `after` (in its folder) or at the end,
 * into `folder` when given, else into a folder of the same id in this job if there is one.
 */
export function pasteOperations(job: Pick<CamJob, 'operations' | 'folders'>, copies: CamOperation[], options: {
    newId: () => string; after?: string; folder?: string | null; keepNames?: boolean;
}): { operations: CamOperation[]; ids: string[] } {
    const names = job.operations.map((o) => o.name);
    const anchor = options.after ? job.operations.find((o) => o.id === options.after) : undefined;
    if (options.after && !anchor) {
        throw new Error(`There is no operation ${options.after}`);
    }
    const folder = options.folder !== undefined ? options.folder : anchor ? folderOf(job, anchor) : undefined;
    const made = copies.map((op) => {
        const { protected: _kept, ...rest } = structuredClone(op);
        // A kept name that the job already has is told apart all the same.
        const name = options.keepNames && !names.includes(op.name) ? op.name : copyName(op.name, names);
        names.push(name);
        const own = folder !== undefined ? folder : op.folder && job.folders?.some((f) => f.id === op.folder) ? op.folder : null;
        return inFolder({ ...rest, id: options.newId(), name } as CamOperation, own);
    });
    const ops = [...job.operations];
    const at = anchor ? ops.indexOf(anchor) + 1 : ops.length;
    ops.splice(at, 0, ...made);
    return { operations: inFolderOrder(ops, job.folders), ids: made.map((o) => o.id) };
}

/** A new folder ("Folder1", ...), holding the operations given, where the first of them stands. */
export function addFolder(job: Pick<CamJob, 'operations' | 'folders'>, id: string, ids: string[] = []): { folders: CamFolder[]; operations: CamOperation[] } {
    const folders = job.folders ?? [];
    const all = [...folders, { id, name: nextName('Folder', folders.map((f) => f.name)) }];
    const first = inFolderOrder(job.operations, folders).find((o) => ids.includes(o.id));
    if (!first) {
        return { folders: all, operations: job.operations };
    }
    // The folder stands where its first operation was: the others are gathered to it.
    const marked = job.operations.map((o) => ids.includes(o.id) ? inFolder(o, id) : o);
    return { folders: all, operations: inFolderOrder(gatherAt(inFolderOrder(marked, folders), first.id, id), all) };
}

function gatherAt(ops: CamOperation[], firstId: string, folder: string): CamOperation[] {
    const members = ops.filter((o) => o.folder === folder);
    const out: CamOperation[] = [];
    for (const op of ops) {
        if (op.id === firstId) {
            out.push(...members);
        } else if (op.folder !== folder) {
            out.push(op);
        }
    }
    return out;
}

/** Folders taken away; their operations stay, at the top level where they were. */
export function removeFolders(job: Pick<CamJob, 'operations' | 'folders' | 'defaultFolder'>, ids: string[]): { folders: CamFolder[]; operations: CamOperation[]; defaultFolder?: string } {
    return {
        folders: (job.folders ?? []).filter((f) => !ids.includes(f.id)),
        operations: job.operations.map((o) => o.folder && ids.includes(o.folder) ? inFolder(o, null) : o),
        ...(job.defaultFolder && !ids.includes(job.defaultFolder) ? { defaultFolder: job.defaultFolder } : {}),
    };
}

/** The operations the rows stand for: an operation itself, a folder all of its own. */
export function operationsOfRows(job: Pick<CamJob, 'operations' | 'folders'>, keys: string[]): CamOperation[] {
    const folders = new Set(keys.filter(isFolderKey).map(folderIdOf));
    return inFolderOrder(job.operations, job.folders).filter((o) => keys.includes(o.id) || (o.folder && folders.has(o.folder)));
}

/** A folder counts as suppressed when it has operations and every one is. */
export const folderSuppressed = (ops: CamOperation[]): boolean => ops.length > 0 && ops.every((o) => o.suppressed);

/** Notes as program comment text: one piece per line, long lines broken at spaces to fit `width`. */
export function noteLines(notes: string | undefined, width = 66): string[] {
    const out: string[] = [];
    for (const raw of (notes ?? '').split(/\r?\n/)) {
        let line = raw.replace(/\s+/g, ' ').trim();
        while (line.length > width) {
            const cut = line.lastIndexOf(' ', width);
            const at = cut > 0 ? cut : width;
            out.push(line.slice(0, at).trim());
            line = line.slice(at).trim();
        }
        if (line) {
            out.push(line);
        }
    }
    return out;
}

/** Notes as program comment lines, in brackets, plain ASCII. */
export const noteComments = (notes: string | undefined): string[] =>
    noteLines(notes).map((s) => `(${s.replace(/[()]/g, ' ').replace(/[^\x20-\x7e]/g, '?').trim()})`);
