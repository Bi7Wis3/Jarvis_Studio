// The operation manager's right-click menus, in the order of the owner's screens, and the commands they and the
// tree's keys run. Entries not built yet are greyed.

import {
    addFolder, copyName, folderIdOf, folderKey, folderSuppressed, isFolderKey, jobTree, operationMismatch, operationsOfRows, placeOperations, removeFolders, stepRows,
    type CamJob, type CamOperation, type OperationType,
} from '@jarvis/core/cam';
import { showError, type MenuEntry } from '../menus';
import { runTool, useStudio } from '../state';
import { CAM_GROUPS } from '../toolDefs';
import { useViewMenu } from '../viewMenu';
import { editJob, editOperation, newOperation as startOperation, postProcess, useJobs } from './camJobs';

const later = (label: string, title = 'Not built yet'): MenuEntry => ({ label, onSelect: () => { }, disabled: true, title });
const NO_OPTIONAL = 'GRBL has no block delete, so an operation cannot be posted to be skipped at the machine';

/** Runs a server tool; a refusal shows in the error bubble. */
async function run(name: string, args: Record<string, unknown>): Promise<boolean> {
    const result = await runTool(name, args);
    if (result.isError) {
        showError(result.text);
    }
    return !result.isError;
}

/** The job as saved now (menus may outlive a change). */
const saved = (id: string): CamJob | null => useStudio.getState().history?.cam?.jobs.find((j) => j.id === id) ?? null;

// The job menu lists 2D milling in its own order.
/** The operations that are built, by the menu they are in and their name there. */
const BUILT: Record<string, OperationType> = {
    'cam-2d Face': 'face', 'cam-drilling Drill': 'drill', 'cam-2d 2D Contour': 'contour2d', 'cam-2d 2D Pocket': 'pocket2d',
    'cam-3d Pocket Clearing': 'pocket3d', 'cam-3d Parallel': 'parallel3d', 'cam-3d Contour': 'contour3d', 'cam-3d Horizontal': 'horizontal3d',
    'cam-3d Radial': 'radial3d', 'cam-3d Spiral': 'spiral3d', 'cam-3d Scallop': 'scallop3d', 'cam-3d Pencil': 'pencil3d', 'cam-3d Ramp': 'ramp3d', 'cam-3d Project': 'project3d', 'cam-3d Morph': 'morph3d', 'cam-3d Flow': 'flow3d', 'cam-3d Morphed Spiral': 'morphedSpiral3d', 'cam-3d Adaptive Clearing': 'adaptive3d',
    'cam-2d 2D Adaptive Clearing': 'adaptive2d', 'cam-2d 2D Chamfer': 'chamfer2d', 'cam-2d Slot': 'slot', 'cam-2d Thread': 'thread', 'cam-2d Trace': 'trace', 'cam-2d Bore': 'bore', 'cam-2d Circular': 'circular',
    'cam-turning Turning Profile': 'turnProfile', 'cam-turning Turning Profile Groove': 'turnProfileGroove', 'cam-turning Turning Face': 'turnFace',
    'cam-turning Turning Single Groove': 'turnGroove', 'cam-turning Turning Chamfer': 'turnChamfer', 'cam-turning Turning Part': 'turnPart',
    'cam-turning Turning Thread': 'turnThread',
};

const ORDER_2D = ['Face', '2D Adaptive Clearing', '2D Pocket', '2D Contour', '2D Chamfer', 'Slot', 'Circular', 'Bore', 'Thread', 'Trace', 'Engrave'];

function newOperation(job: CamJob): MenuEntry {
    const menu = (id: string, label: string): MenuEntry => {
        let tools = CAM_GROUPS.find((g) => g.id === id)!.tools.filter((t) => label !== 'Drilling' || !['Manual NC', 'Probe'].includes(t.label));
        if (id === 'cam-2d') {
            tools = ORDER_2D.map((name) => tools.find((t) => t.label === name)!).filter(Boolean);
        }
        return {
            label,
            items: tools.map((t): MenuEntry => {
                const type = BUILT[`${id} ${t.label}`];
                if (!type) {
                    return later(t.label);
                }
                // A milling job takes milling operations only, a turning job turning ones.
                const wrong = operationMismatch(job.type, type);
                return wrong ? { label: `${t.label}...`, onSelect: () => { }, disabled: true, title: wrong }
                    : { label: `${t.label}...`, onSelect: () => { useJobs.setState({ jobId: job.id }); startOperation(type); } };
            }),
        };
    };
    // A turning job shows Turning first.
    const milling = [menu('cam-drilling', 'Drilling'), menu('cam-2d', '2D Milling'), menu('cam-3d', '3D Milling'), menu('cam-multi', 'Multi-Axis Milling')];
    const turning = menu('cam-turning', 'Turning');
    return {
        label: 'New operation',
        items: [...(job.type === 'turning' ? [turning, ...milling] : [...milling, turning]), 'separator',
            { label: 'Manual NC...', onSelect: () => { useJobs.setState({ jobId: job.id }); startOperation('manualNc'); } }, later('Probe...')],
    };
}

// ---- Commands on rows of one job (operation ids and folder keys) ----

/** The order and folders of a job sent to the server as they now stand. */
const arrange = (job: CamJob, operations: CamOperation[], extra: Record<string, unknown> = {}) =>
    run('cam_operations_arrange', { job: job.id, operations: operations.map((o) => ({ id: o.id, folder: o.folder ?? null })), ...extra });

/** The rows a command acts on: the selection when the row is in it, else the row alone. */
export function rowsFor(key: string): string[] {
    const { selected } = useJobs.getState();
    return selected.includes(key) ? selected : [key];
}

export function startRename(key: string): void {
    useJobs.setState({ renaming: key });
}

export async function rename(job: CamJob, key: string, name: string): Promise<void> {
    useJobs.setState({ renaming: null });
    const fresh = saved(job.id);
    if (!fresh) {
        return;
    }
    if (key === job.id) {
        await run('cam_job_save', { id: job.id, name });
    } else if (isFolderKey(key)) {
        await run('cam_operations_arrange', { job: job.id, folders: (fresh.folders ?? []).map((f) => f.id === folderIdOf(key) ? { ...f, name } : f) });
    } else {
        await run('cam_operation_save', { job: job.id, id: key, name });
    }
}

export async function moveRows(job: CamJob, keys: string[], by: -1 | 1): Promise<void> {
    const fresh = saved(job.id);
    if (fresh) {
        await arrange(fresh, stepRows(fresh, keys, by));
    }
}

/** Where dragged rows land: before or after a row, or into a folder. */
export interface DropPlace {
    key: string;
    zone: 'before' | 'after' | 'into';
}

/** Dragged rows put down: operations next to an operation (in its folder) or into a folder; folders as a block. */
export async function dropRows(job: CamJob, keys: string[], place: DropPlace): Promise<void> {
    const fresh = saved(job.id);
    if (!fresh || keys.includes(place.key)) {
        return;
    }
    const folders = keys.filter(isFolderKey).map(folderIdOf);
    const items = jobTree(fresh);
    const folderOfKey = (key: string) => isFolderKey(key) ? folderIdOf(key) : fresh.operations.find((o) => o.id === key)?.folder;
    let operations = fresh.operations;
    if (folders.length) {
        // A folder lands only at the top level: beside the row there, the folder holding the target included.
        const targetFolder = folderOfKey(place.key);
        const item = items.find((i) => i.kind === 'folder' ? i.folder.id === targetFolder : i.op.id === place.key);
        if (!item || (item.kind === 'folder' && folders.includes(item.folder.id))) {
            return;
        }
        const ids = item.kind === 'folder' ? item.ops.map((o) => o.id) : [item.op.id];
        const after = place.zone !== 'before';
        for (const f of after ? [...folders].reverse() : folders) {
            const block = fresh.operations.filter((o) => o.folder === f).map((o) => o.id);
            if (!block.length || !ids.length) {
                continue;
            }
            operations = placeOperations({ ...fresh, operations }, block, after ? { after: ids[ids.length - 1], folder: f } : { before: ids[0], folder: f });
        }
    } else if (place.zone === 'into' && isFolderKey(place.key)) {
        operations = placeOperations(fresh, keys, { folder: folderIdOf(place.key) });
    } else if (isFolderKey(place.key)) {
        // Above or below a folder: out of any folder, next to its first or last operation.
        const block = fresh.operations.filter((o) => o.folder === folderIdOf(place.key) && !keys.includes(o.id));
        operations = block.length
            ? placeOperations(fresh, keys, place.zone === 'before' ? { before: block[0].id, folder: null } : { after: block[block.length - 1].id, folder: null })
            : placeOperations(fresh, keys, { folder: null });
    } else {
        operations = placeOperations(fresh, keys, place.zone === 'before' ? { before: place.key } : { after: place.key });
    }
    await arrange(fresh, operations);
}

/** Copied operations, with the kind of job they came from. */
let clipboard: { type: CamJob['type']; operations: CamOperation[] } | null = null;
export const hasClipboard = (): boolean => !!clipboard?.operations.length;

export function copyRows(job: CamJob, keys: string[]): void {
    const ops = operationsOfRows(job, keys);
    if (ops.length) {
        clipboard = { type: job.type, operations: structuredClone(ops) };
        useJobs.setState({ message: { text: `${ops.length} operation${ops.length === 1 ? '' : 's'} copied`, error: false } });
    }
}

/** Pastes after the last operation selected (into its folder), into a selected folder, or at the end of the job. */
export async function pasteRows(job: CamJob, keys: string[]): Promise<void> {
    if (!clipboard?.operations.length) {
        return;
    }
    const fresh = saved(job.id) ?? job;
    const ops = keys.filter((k) => !isFolderKey(k));
    const lastOp = inOrder(fresh, ops).pop();
    const folder = !lastOp ? keys.filter(isFolderKey).map(folderIdOf).pop() : undefined;
    await run('cam_operations_paste', { job: job.id, operations: clipboard.operations, ...(lastOp ? { after: lastOp } : folder ? { folder } : {}) });
}

const inOrder = (job: CamJob, ids: string[]): string[] => operationsOfRows(job, ids).map((o) => o.id);

/** Copies right after the rows; a folder is copied as a new folder after it. */
export async function duplicateRows(job: CamJob, keys: string[]): Promise<void> {
    const fresh = saved(job.id) ?? job;
    for (const f of keys.filter(isFolderKey).map(folderIdOf)) {
        const folder = fresh.folders?.find((x) => x.id === f);
        const ops = fresh.operations.filter((o) => o.folder === f);
        if (folder && ops.length) {
            // Names not yet in the job: the folder's and its operations' ("Face1 copy", then "Face1 copy 2" and on).
            const folders = (saved(job.id) ?? fresh).folders ?? [];
            await run('cam_operations_paste', { job: job.id, operations: ops, after: ops[ops.length - 1].id,
                newFolder: { id: crypto.randomUUID(), name: copyName(folder.name, folders.map((x) => x.name)) } });
        }
    }
    const ops = operationsOfRows(fresh, keys.filter((k) => !isFolderKey(k)));
    if (ops.length) {
        await run('cam_operations_paste', { job: job.id, operations: ops, after: ops[ops.length - 1].id });
    }
}

/** Operations deleted; folders taken away with their operations kept, out of them. */
export async function deleteRows(job: CamJob, keys: string[]): Promise<void> {
    const fresh = saved(job.id);
    if (!fresh) {
        return;
    }
    const folders = keys.filter(isFolderKey).map(folderIdOf);
    const ids = keys.filter((k) => !isFolderKey(k) && fresh.operations.some((o) => o.id === k));
    if (folders.length) {
        const left = removeFolders(fresh, folders);
        await arrange(fresh, left.operations, { folders: left.folders, defaultFolder: left.defaultFolder ?? null });
    }
    if (ids.length) {
        await run('cam_operation_remove', { job: job.id, ids });
    }
    useJobs.setState({ selected: [], operationId: null });
}

export async function flagRows(job: CamJob, keys: string[], change: { suppressed?: boolean; protected?: boolean }): Promise<void> {
    const ids = operationsOfRows(saved(job.id) ?? job, keys).map((o) => o.id);
    if (ids.length) {
        await run('cam_operations_flag', { job: job.id, ids, ...change });
    }
}

/** A new folder holding the operations selected (or empty, at the end), named at once. */
export async function newFolder(job: CamJob, keys: string[]): Promise<void> {
    const fresh = saved(job.id);
    if (!fresh) {
        return;
    }
    const id = crypto.randomUUID();
    const made = addFolder(fresh, id, keys.filter((k) => !isFolderKey(k)));
    if (await arrange(fresh, made.operations, { folders: made.folders })) {
        useJobs.setState({ selected: [folderKey(id)], renaming: folderKey(id) });
    }
}

const setClosed = (keys: string[], closed: boolean) => useJobs.setState((s) => ({ closed: { ...s.closed, ...Object.fromEntries(keys.map((k) => [k, closed])) } }));
const openKeys = (job: CamJob): string[] => [job.id, ...(job.folders ?? []).map((f) => `${job.id}/${f.id}`)];
export const expandAll = (job: CamJob): void => setClosed(openKeys(job), false);
export const collapseAll = (job: CamJob): void => setClosed(openKeys(job), true);

export function selectAll(job: CamJob): void {
    const keys = jobTree(job).flatMap((i) => i.kind === 'operation' ? [i.op.id] : [folderKey(i.folder.id), ...i.ops.map((o) => o.id)]);
    useJobs.setState({ jobId: job.id, selected: keys, operationId: keys[0] ?? null });
}

export async function duplicateJob(job: CamJob): Promise<void> {
    const { operations, ...rest } = job;
    const id = crypto.randomUUID();
    const names = (useStudio.getState().history?.cam?.jobs ?? []).map((j) => j.name);
    if (await run('cam_job_save', { ...rest, id, name: copyName(job.name, names) }) && operations.length) {
        await run('cam_operations_paste', { job: id, operations, keepNames: true });
    }
}

// ---- Menus ----

const at = (event: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuEntry[]) => {
    event.preventDefault();
    useViewMenu.setState({ menu: { x: event.clientX, y: event.clientY, items } });
};

export function jobMenu(event: Parameters<typeof at>[0], job: CamJob): void {
    useJobs.setState({ jobId: job.id, operationId: null, selected: [] });
    const ops = job.operations.filter((o) => o.type !== 'manualNc');
    const all = job.operations.map((o) => o.id);
    const jobs = useStudio.getState().history?.cam?.jobs.filter((j) => j.part === job.part) ?? [];
    const allProtected = ops.length > 0 && ops.every((o) => o.protected);
    const allSuppressed = folderSuppressed(job.operations);
    at(event, [
        { label: 'Edit...', onSelect: () => editJob(job) },
        { label: 'Edit notes...', onSelect: () => editJob(job, true) },
        { label: allProtected ? 'Unprotect' : 'Protect', disabled: !ops.length, title: 'All its operations', onSelect: () => void flagRows(job, all, { protected: !allProtected }) },
        later('Optional', NO_OPTIONAL),
        'separator',
        { label: allSuppressed ? 'Unsuppress' : 'Suppress', disabled: !all.length, title: 'All its operations', onSelect: () => void flagRows(job, all, { suppressed: !allSuppressed }) },
        newOperation(job), later('Create from template'),
        { label: 'New folder', onSelect: () => void newFolder(job, []) },
        { label: 'Make default folder', checked: !job.defaultFolder, title: 'New operations go into the job itself', onSelect: () => void run('cam_operations_arrange', { job: job.id, defaultFolder: null }) },
        'separator',
        { label: 'Expand all', onSelect: () => expandAll(job) },
        { label: 'Collapse all', onSelect: () => collapseAll(job) },
        { label: 'Duplicate', hint: 'Ctrl+D', onSelect: () => void duplicateJob(job) },
        later('Copy', 'Use Duplicate to copy a job'),
        { label: 'Paste', hint: 'Ctrl+V', disabled: !hasClipboard(), onSelect: () => void pasteRows(job, []) },
        { label: 'Rename', hint: 'F2', onSelect: () => startRename(job.id) },
        { label: 'Delete', hint: 'Delete', danger: true, onSelect: () => void runTool('cam_job_remove', { job: job.id }) },
        { label: 'Move up', hint: 'Alt+Up', disabled: jobs[0]?.id === job.id, onSelect: () => void run('cam_job_move', { job: job.id, by: -1 }) },
        { label: 'Move down', hint: 'Alt+Down', disabled: jobs[jobs.length - 1]?.id === job.id, onSelect: () => void run('cam_job_move', { job: job.id, by: 1 }) },
        'separator',
        { label: 'Select all', hint: 'Ctrl+A', disabled: !all.length, onSelect: () => selectAll(job) },
        'separator',
        { label: 'Post process', disabled: !job.operations.length, onSelect: () => void postProcess() },
    ]);
}

/** The menu of operation and folder rows: for the one clicked, or for all selected when it is one of them. */
export function rowMenu(event: Parameters<typeof at>[0], job: CamJob, key: string): void {
    const state = useJobs.getState();
    if (state.jobId !== job.id || !state.selected.includes(key)) {
        useJobs.setState({ jobId: job.id, selected: [key], operationId: isFolderKey(key) ? null : key });
    }
    const keys = rowsFor(key);
    const ops = operationsOfRows(job, keys);
    const cutting = ops.filter((o) => o.type !== 'manualNc');
    const one = keys.length === 1 ? key : null;
    const op = one && !isFolderKey(one) ? job.operations.find((o) => o.id === one) ?? null : null;
    const folder = one && isFolderKey(one) ? job.folders?.find((f) => f.id === folderIdOf(one)) ?? null : null;
    const suppressed = ops.length > 0 && ops.every((o) => o.suppressed);
    const isProtected = cutting.length > 0 && cutting.every((o) => o.protected);
    // Move up and down are greyed where nothing would move.
    const placed = (list: CamOperation[]) => list.map((o) => `${o.id} ${o.folder ?? ''}`).join();
    const stays = (by: -1 | 1) => placed(stepRows(job, keys, by)) === placed(job.operations);
    at(event, [
        ...(keys.length > 1 ? [{ header: `${keys.length} items selected` } as MenuEntry] : []),
        { label: 'Edit...', disabled: !op, onSelect: () => op && editOperation(job, op) },
        { label: 'Edit notes...', disabled: !op, onSelect: () => op && editOperation(job, op, true) },
        { label: isProtected ? 'Unprotect' : 'Protect', disabled: !cutting.length, title: cutting.length ? 'Keep the toolpath as it is; settings cannot be changed until unprotected' : 'A manual NC step has no toolpath to protect',
            checked: isProtected, onSelect: () => void flagRows(job, keys, { protected: !isProtected }) },
        later('Optional', NO_OPTIONAL),
        'separator',
        { label: suppressed ? 'Unsuppress' : 'Suppress', disabled: !ops.length, onSelect: () => void flagRows(job, keys, { suppressed: !suppressed }) },
        newOperation(job), later('Create from template'),
        { label: 'New folder', title: 'A folder holding the selected operations', onSelect: () => void newFolder(job, keys) },
        { label: 'Make default folder', disabled: !folder, checked: !!folder && job.defaultFolder === folder.id, title: 'New operations go into this folder',
            onSelect: () => folder && void run('cam_operations_arrange', { job: job.id, defaultFolder: job.defaultFolder === folder.id ? null : folder.id }) },
        'separator',
        { label: 'Expand all', onSelect: () => expandAll(job) },
        { label: 'Collapse all', onSelect: () => collapseAll(job) },
        { label: 'Duplicate', hint: 'Ctrl+D', onSelect: () => void duplicateRows(job, keys) },
        { label: 'Copy', hint: 'Ctrl+C', disabled: !ops.length, onSelect: () => copyRows(job, keys) },
        { label: 'Paste', hint: 'Ctrl+V', disabled: !hasClipboard(), onSelect: () => void pasteRows(job, keys) },
        { label: 'Rename', hint: 'F2', disabled: !one, onSelect: () => one && startRename(one) },
        { label: 'Delete', hint: 'Delete', danger: true, title: 'A folder is taken away; its operations stay', onSelect: () => void deleteRows(job, keys) },
        { label: 'Move up', hint: 'Alt+Up', disabled: stays(-1), onSelect: () => void moveRows(job, keys, -1) },
        { label: 'Move down', hint: 'Alt+Down', disabled: stays(1), onSelect: () => void moveRows(job, keys, 1) },
        'separator',
        { label: 'Select all', hint: 'Ctrl+A', onSelect: () => selectAll(job) },
    ]);
}
