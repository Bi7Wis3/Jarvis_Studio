// The operation manager's right-click menus, in the order of the owner's screens. Entries not built yet are greyed.

import { operationMismatch, type CamJob, type CamOperation, type OperationType } from '@jarvis/core/cam';
import type { MenuEntry } from '../menus';
import { runTool } from '../state';
import { CAM_GROUPS } from '../toolDefs';
import { useViewMenu } from '../viewMenu';
import { editJob, editOperation, newOperation as startOperation, postProcess, useJobs } from './camJobs';

const later = (label: string): MenuEntry => ({ label, onSelect: () => { }, disabled: true, title: 'Not built yet' });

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

/** A copy of an operation, saved into a job under a new id. */
async function copyOperation(job: string, op: CamOperation, name: string): Promise<void> {
    await runTool('cam_operation_save', { ...op, job, id: crypto.randomUUID(), name });
}

async function duplicateJob(job: CamJob): Promise<void> {
    const { operations, ...rest } = job;
    const id = crypto.randomUUID();
    const saved = await runTool('cam_job_save', { ...rest, id, name: `${job.name} copy` });
    if (!saved.isError) {
        for (const op of operations) {
            await copyOperation(id, op, op.name);
        }
    }
}

const at = (event: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuEntry[]) => {
    event.preventDefault();
    useViewMenu.setState({ menu: { x: event.clientX, y: event.clientY, items } });
};

export function jobMenu(event: Parameters<typeof at>[0], job: CamJob): void {
    useJobs.setState({ jobId: job.id, operationId: null });
    at(event, [
        { label: 'Edit...', onSelect: () => editJob(job) },
        later('Edit notes...'), later('Protect'), later('Optional'),
        'separator',
        later('Suppress'), newOperation(job), later('Create from template'), later('New folder'), later('Make default folder'),
        'separator',
        later('Expand all'), later('Collapse all'),
        { label: 'Duplicate', onSelect: () => void duplicateJob(job) },
        later('Copy'), later('Rename'),
        { label: 'Delete', danger: true, onSelect: () => void runTool('cam_job_remove', { job: job.id }) },
        later('Move up'), later('Move down'),
        'separator',
        later('Select all'),
        'separator',
        { label: 'Post process', disabled: !job.operations.length, onSelect: () => void postProcess() },
    ]);
}

export function operationMenu(event: Parameters<typeof at>[0], job: CamJob, op: CamOperation): void {
    useJobs.setState({ jobId: job.id, operationId: op.id });
    at(event, [
        { label: 'Edit...', onSelect: () => editOperation(job, op) },
        { label: op.suppressed ? 'Unsuppress' : 'Suppress', onSelect: () => void runTool('cam_operation_save', { job: job.id, id: op.id, suppressed: !op.suppressed }) },
        newOperation(job),
        { label: 'Duplicate', onSelect: () => void copyOperation(job.id, op, `${op.name} copy`) },
        { label: 'Move up', disabled: job.operations[0]?.id === op.id, onSelect: () => void runTool('cam_operation_move', { job: job.id, id: op.id, by: -1 }) },
        { label: 'Move down', disabled: job.operations[job.operations.length - 1]?.id === op.id, onSelect: () => void runTool('cam_operation_move', { job: job.id, id: op.id, by: 1 }) },
        'separator',
        { label: 'Delete', danger: true, onSelect: () => void runTool('cam_operation_remove', { job: job.id, id: op.id }) },
    ]);
}
