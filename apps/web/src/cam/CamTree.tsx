// The operation manager's tree: jobs, their folders and operations in machining order. Click, Ctrl+click and
// Shift+click select; two slow clicks or F2 rename; drag to reorder or to move into and out of folders; the
// right-click menus and keys of camMenus.ts act on what is selected.

import { useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { folderKey, folderSuppressed, isFolderKey, jobTree, jobWorkOffsets, num, workOffsetCode, type CamJob, type CamOperation } from '@jarvis/core/cam';
import { InlineInput } from '../menus';
import { runTool } from '../state';
import { useSlowRename } from '../treeSlowClick';
import { editJob, editOperation, useJobs } from './camJobs';
import {
    copyRows, deleteRows, dropRows, duplicateJob, duplicateRows, flagRows, jobMenu, moveRows, pasteRows, rename, rowMenu, rowsFor, selectAll, startRename, type DropPlace,
} from './camMenus';

/** The rows of a job as shown, top to bottom (closed folders hide theirs). */
function shownKeys(job: CamJob, closed: Record<string, boolean>): string[] {
    return jobTree(job).flatMap((i) => i.kind === 'operation' ? [i.op.id]
        : [folderKey(i.folder.id), ...(closed[`${job.id}/${i.folder.id}`] ? [] : i.ops.map((o) => o.id))]);
}

const Lock = () => (
    <svg className="cam-lock" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-label="Protected">
        <rect x="5" y="11" width="14" height="10" rx="1.5" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
);

const FolderIcon = () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M3 6h6l2 2h10v11H3z" />
    </svg>
);

export function CamTree({ jobs }: { jobs: CamJob[] }) {
    const { jobId, operationId, selected, renaming, closed, preview, planning } = useJobs();
    const shown = jobs.find((j) => j.id === jobId) ?? jobs[0];
    const list = useRef<HTMLDivElement>(null);
    const anchor = useRef<string | null>(null);
    const [dragging, setDragging] = useState<{ job: string; keys: string[] } | null>(null);
    const [drop, setDrop] = useState<DropPlace | null>(null);
    const slow = useSlowRename((key) => startRename(key));
    const errorOf = (id: string) => preview?.operations.find((o) => o.id === id)?.error;
    const focusList = () => list.current?.focus();
    const isOpen = (key: string) => !closed[key];
    const toggle = (key: string) => useJobs.setState((s) => ({ closed: { ...s.closed, [key]: !s.closed[key] } }));

    /** A plain click selects the row; Shift+click from the last row clicked to it, Ctrl+click adds or takes it. */
    const select = (job: CamJob, key: string, event: MouseEvent) => {
        const same = jobId === job.id || (!jobId && job === jobs[0]);
        let next = [key];
        if (same && event.shiftKey && anchor.current) {
            const keys = shownKeys(job, closed);
            const a = keys.indexOf(anchor.current);
            const b = keys.indexOf(key);
            if (a >= 0 && b >= 0) {
                next = keys.slice(Math.min(a, b), Math.max(a, b) + 1);
            }
        } else if (same && (event.ctrlKey || event.metaKey)) {
            next = selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
            anchor.current = key;
        } else {
            anchor.current = key;
        }
        useJobs.setState({ jobId: job.id, selected: next, operationId: isFolderKey(key) || !next.includes(key) ? null : key });
    };
    const selectJob = (job: CamJob) => {
        anchor.current = null;
        useJobs.setState({ jobId: job.id, operationId: null, selected: [] });
    };

    const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
        if (!shown || renaming || (event.target as HTMLElement).tagName === 'INPUT') {
            return;
        }
        const keys = selected.filter((k) => isFolderKey(k) ? shown.folders?.some((f) => folderKey(f.id) === k) : shown.operations.some((o) => o.id === k));
        const onJob = !keys.length;
        const key = event.key.toLowerCase();
        const ctrl = event.ctrlKey || event.metaKey;
        if (ctrl && !event.altKey) {
            if (key === 'c' && !onJob) {
                copyRows(shown, keys);
            } else if (key === 'v') {
                void pasteRows(shown, keys);
            } else if (key === 'd') {
                void (onJob ? duplicateJob(shown) : duplicateRows(shown, keys));
            } else if (key === 'a') {
                selectAll(shown);
            } else {
                return;
            }
        } else if (event.altKey && !ctrl && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            const by = event.key === 'ArrowUp' ? -1 : 1;
            void (onJob ? runTool('cam_job_move', { job: shown.id, by }) : moveRows(shown, keys, by));
        } else if (event.altKey || ctrl) {
            return;
        } else if (event.key === 'F2') {
            if (onJob || keys.length === 1) {
                startRename(onJob ? shown.id : keys[0]);
            }
        } else if (event.key === 'Delete') {
            void (onJob ? runTool('cam_job_remove', { job: shown.id }) : deleteRows(shown, keys));
        } else if (event.key === 'Enter') {
            const op = keys.length === 1 ? shown.operations.find((o) => o.id === keys[0]) : undefined;
            if (onJob) {
                editJob(shown);
            } else if (op) {
                editOperation(shown, op);
            }
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            const rows = shownKeys(shown, closed);
            const at = rows.indexOf(operationId ?? keys[keys.length - 1] ?? '');
            const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowUp' ? -1 : 1)))];
            if (next) {
                anchor.current = next;
                useJobs.setState({ selected: [next], operationId: isFolderKey(next) ? null : next });
            }
        } else if (event.key === 'Escape' && keys.length) {
            useJobs.setState({ selected: [], operationId: null });
        } else {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
    };

    // ---- Drag and drop within a job ----

    const startDrag = (event: DragEvent<HTMLDivElement>, job: CamJob, key: string) => {
        slow.cancel();
        const keys = jobId === job.id ? rowsFor(key) : [key];
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', key);
        setDragging({ job: job.id, keys });
    };
    const endDrag = () => {
        setDragging(null);
        setDrop(null);
    };
    const dragOver = (event: DragEvent<HTMLDivElement>, job: CamJob, key: string, folderClosed: boolean) => {
        if (!dragging || dragging.job !== job.id || dragging.keys.includes(key)) {
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        const y = (event.clientY - rect.top) / rect.height;
        const folders = dragging.keys.some(isFolderKey);
        // On a folder: its top edge is above it, the rest into it (a closed folder's bottom edge below it).
        const zone: DropPlace['zone'] = isFolderKey(key) && !folders
            ? (y < 0.25 ? 'before' : folderClosed && y > 0.75 ? 'after' : 'into')
            : (y < 0.5 ? 'before' : 'after');
        if (drop?.key !== key || drop.zone !== zone) {
            setDrop({ key, zone });
        }
    };
    const dropOn = (event: DragEvent<HTMLDivElement>, job: CamJob) => {
        event.preventDefault();
        if (dragging && drop && dragging.job === job.id) {
            void dropRows(job, dragging.keys, drop);
        }
        endDrag();
    };
    const dropClass = (key: string) => drop?.key === key ? `drop-${drop.zone}` : '';

    const nameOrInput = (job: CamJob, key: string, name: string) => renaming === key ? (
        <InlineInput value={name} label="Name" className="cam-rename"
            onCommit={(next) => { focusList(); void rename(job, key, next); }}
            onCancel={() => { focusList(); useJobs.setState({ renaming: null }); }} />
    ) : <span className="ft-name cam-name">{name}</span>;

    /** What every operation and folder row does with the pointer. */
    const rowEvents = (job: CamJob, key: string, folderClosed = false) => ({
        draggable: renaming !== key,
        onDragStart: (event: DragEvent<HTMLDivElement>) => startDrag(event, job, key),
        onDragOver: (event: DragEvent<HTMLDivElement>) => dragOver(event, job, key, folderClosed),
        onDrop: (event: DragEvent<HTMLDivElement>) => dropOn(event, job),
        onDragEnd: endDrag,
        // Two slow clicks on the name rename it (treeSlowClick.ts).
        onMouseDown: (event: MouseEvent) => slow.down(key, event.button === 0 && jobId === job.id && selected.length === 1 && selected[0] === key),
        onClick: (event: MouseEvent) => {
            select(job, key, event);
            slow.click(key, event);
        },
        onContextMenu: (event: MouseEvent) => rowMenu(event, job, key),
    });

    const operationRow = (job: CamJob, op: CamOperation, depth: number) => {
        const on = jobId === job.id && (selected.includes(op.id) || operationId === op.id);
        // While the toolpaths are worked out: the operation in hand, and any that has no result yet, are marked.
        const working = planning && job.id === shown?.id && !op.suppressed && (operationId === op.id || !preview?.operations.some((o) => o.id === op.id));
        const error = working ? undefined : errorOf(op.id);
        const title = [error, op.protected ? 'Protected: the toolpath is kept as it is, and the settings cannot be changed until it is unprotected' : '',
            op.notes ? `Notes: ${op.notes}` : '', 'Double-click to edit, right-click for the menu'].filter(Boolean).join('\n');
        return (
            <div key={op.id} role="treeitem" aria-selected={on} title={title} className={`cam-node op depth${depth} ${on ? 'on' : ''} ${op.suppressed ? 'off' : ''} ${working ? 'working' : ''} ${dropClass(op.id)}`}
                {...rowEvents(job, op.id)} onDoubleClick={() => { slow.cancel(); editOperation(job, op); }}>
                <span className="cam-label">
                    {working && <i className="cam-working" aria-label="Working out its toolpath" />}
                    {error ? <i className="cam-error">!</i> : null}
                    {op.protected && <Lock />}
                    {nameOrInput(job, op.id, op.name)} {'tool' in op && <em>T{num(op.tool.nc, 'number')}</em>}
                    {op.notes && <em className="cam-has-notes" aria-label="Has notes">¶</em>}
                </span>
                <button type="button" title="Edit operation" onClick={(e) => { e.stopPropagation(); editOperation(job, op); }}>✎</button>
                <button type="button" title={op.suppressed ? 'Unsuppress' : 'Suppress: leave out of toolpaths and output'}
                    onClick={(e) => { e.stopPropagation(); void runTool('cam_operation_save', { job: job.id, id: op.id, suppressed: !op.suppressed }); }}>
                    {op.suppressed ? '▷' : '⊘'}
                </button>
                <button type="button" title="Delete operation (Undo brings it back)" onClick={(e) => { e.stopPropagation(); void runTool('cam_operation_remove', { job: job.id, id: op.id }); }}>×</button>
            </div>
        );
    };

    return (
        <div className="cam-tree" ref={list} role="tree" aria-label="Operations" aria-multiselectable tabIndex={0} onKeyDown={onKey}>
            {jobs.map((job) => {
                const jobOn = shown?.id === job.id;
                return (
                    <div key={job.id} role="group">
                        <div role="treeitem" aria-expanded={isOpen(job.id)} className={`cam-node cam-job ${jobOn && !selected.length ? 'on' : jobOn ? 'within' : ''}`}
                            title={[job.notes ? `Notes: ${job.notes}` : '', 'Double-click to edit, right-click for the menu'].filter(Boolean).join('\n')}
                            onContextMenu={(e) => jobMenu(e, job)}
                            onMouseDown={(e) => slow.down(job.id, e.button === 0 && jobOn && !selected.length)}
                            onClick={(e) => { selectJob(job); slow.click(job.id, e); }}
                            onDoubleClick={() => { slow.cancel(); editJob(job); }}>
                            <button type="button" className="cam-toggle" aria-label={isOpen(job.id) ? 'Collapse' : 'Expand'}
                                onClick={(e) => { e.stopPropagation(); toggle(job.id); }} onDoubleClick={(e) => e.stopPropagation()}>{isOpen(job.id) ? '▾' : '▸'}</button>
                            <span className="cam-label">{nameOrInput(job, job.id, job.name)} {job.workOffset > 0 && <em>{jobWorkOffsets(job).map(workOffsetCode).join(' ')}</em>}{job.notes && <em className="cam-has-notes" aria-label="Has notes">¶</em>}</span>
                            <button type="button" title="Edit job" onClick={(e) => { e.stopPropagation(); editJob(job); }}>✎</button>
                            <button type="button" title="Delete job (Undo brings it back)" onClick={(e) => { e.stopPropagation(); void runTool('cam_job_remove', { job: job.id }); }}>×</button>
                        </div>
                        {isOpen(job.id) && jobTree(job).map((item) => {
                            if (item.kind === 'operation') {
                                return operationRow(job, item.op, 1);
                            }
                            const key = folderKey(item.folder.id);
                            const open = isOpen(`${job.id}/${item.folder.id}`);
                            const on = jobId === job.id && selected.includes(key);
                            const off = folderSuppressed(item.ops);
                            const isDefault = job.defaultFolder === item.folder.id;
                            return (
                                <div key={key} role="group">
                                    <div role="treeitem" aria-expanded={open} aria-selected={on} className={`cam-node folder depth1 ${on ? 'on' : ''} ${off ? 'off' : ''} ${dropClass(key)}`}
                                        title={`Folder ${item.folder.name}: ${item.ops.length ? `${item.ops.length} operation${item.ops.length === 1 ? '' : 's'}` : 'empty'}${isDefault ? '\nNew operations go into it' : ''}\nDrag operations onto it to put them in, or out of it to take them out`}
                                        {...rowEvents(job, key, !open)} onDoubleClick={() => { slow.cancel(); toggle(`${job.id}/${item.folder.id}`); }}>
                                        <button type="button" className="cam-toggle" aria-label={open ? 'Collapse' : 'Expand'}
                                            onClick={(e) => { e.stopPropagation(); toggle(`${job.id}/${item.folder.id}`); }} onDoubleClick={(e) => e.stopPropagation()}>{open ? '▾' : '▸'}</button>
                                        <span className="cam-label"><FolderIcon /> {nameOrInput(job, key, item.folder.name)} {isDefault && <em>default</em>}</span>
                                        <button type="button" title={off ? 'Unsuppress its operations' : 'Suppress its operations'} disabled={!item.ops.length}
                                            onClick={(e) => { e.stopPropagation(); void flagRows(job, [key], { suppressed: !off }); }}>{off ? '▷' : '⊘'}</button>
                                        <button type="button" title="Take the folder away; its operations stay" onClick={(e) => { e.stopPropagation(); void deleteRows(job, [key]); }}>×</button>
                                    </div>
                                    {open && item.ops.map((op) => operationRow(job, op, 2))}
                                </div>
                            );
                        })}
                    </div>
                );
            })}
        </div>
    );
}
