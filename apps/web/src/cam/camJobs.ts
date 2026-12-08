// The CAM jobs panel: what is selected or being edited, the toolpaths of it, and the actions of the CAM toolbar.

import { optionsNow } from '../options';
import { create } from 'zustand';
import { isManualOperation, newManualOperation, nextName, ownSettings, takesFinishTolerance } from '@jarvis/core/cam';
import {
    defaultStock, defaultTurning, defaultWcs, fitToMachine, isTurning, isTurnType, newTurnOperation, operationMismatch, requireTurnOperationTool, turnJobMachine,
    newParallelOperation, newContour3dOperation, newPocket3dOperation, newHorizontalOperation, newRadialOperation, newSpiralOperation, newScallopOperation, newPencilOperation, newRampOperation, newProjectOperation, newMorphOperation, newFlowOperation, newAdaptive3dOperation, newMorphedSpiralOperation, newAdaptiveOperation, newChamferOperation, newSlotOperation, newThreadOperation, newTraceOperation, newBoreOperation, newCircularOperation, newContourOperation, newDrillOperation, newFaceOperation, newPocketOperation, OPERATION_KINDS, withTool,
    type CamJob, type CamOperation, type CamTool, type JobGeometry, type JobType, type Machine, type MillOperation, type MillOperationType, type OperationType,
    type Toolpath, type TurnProfile, type TurnStock,
} from '@jarvis/core/cam';
import { runTool, useStudio } from '../state';
import { openToolLibrary } from './camState';
import { openSimulation } from './simState';

export interface Editing {
    kind: 'job' | 'operation';
    job: CamJob;
    /** The operation being edited; null until its tool is chosen. */
    operation: CamOperation | null;
    /** What kind of operation the form makes or edits. */
    type: OperationType;
    operationId: string;
    operationName: string;
    isNew: boolean;
    newJob: boolean;
    /** Opened by Edit notes: the notes come first, ready to type in. */
    notes?: boolean;
}

export interface Preview {
    part: string;
    geometry: JobGeometry;
    operations: { id: string; path: Toolpath | null; error: string | null }[];
    /** What the job asks of its machine that it cannot do. */
    warnings: string[];
    /** Turning jobs: the bar and the part's outline about the spindle line, in the job's frame (Z, X radius). */
    turning?: { profile: TurnProfile; stock: TurnStock };
}

interface JobsState {
    jobId: string | null;
    operationId: string | null;
    editing: Editing | null;
    preview: Preview | null;
    /** Why there is no preview. */
    problem: string | null;
    message: { text: string; error: boolean } | null;
    /** Counts up to work the toolpaths out again. */
    generation: number;
    /** The machine profiles of this computer; null until asked for. */
    machines: Machine[] | null;
    /** Rows of the current job selected together (operation ids, folder keys); `operationId` is the one last clicked. */
    selected: string[];
    /** The job, operation or folder key whose name is being typed in the tree. */
    renaming: string | null;
    /** Jobs and folders (by key) shown closed in the tree. */
    closed: Record<string, boolean>;
    /** A preview request is outstanding: the server is working the toolpaths out. */
    planning: boolean;
    /** The form's OK is waiting for the server (which answers once the toolpaths it is working on are done). */
    saving: boolean;
    /** Post process is waiting for the program. */
    posting: boolean;
}

export const useJobs = create<JobsState>(() => ({
    jobId: null, operationId: null, editing: null, preview: null, problem: null, message: null, generation: 0, machines: null,
    selected: [], renaming: null, closed: {}, planning: false, saving: false, posting: false,
}));

const part = (): string | null => useStudio.getState().activePart;
export const jobsOfPart = (jobs: CamJob[] | undefined, id: string | null): CamJob[] => (jobs ?? []).filter((j) => j.part === id);
const jobs = (): CamJob[] => jobsOfPart(useStudio.getState().history?.cam?.jobs, part());
const current = (): CamJob | null => jobs().find((j) => j.id === useJobs.getState().jobId) ?? jobs()[0] ?? null;

function blankJob(type: JobType = 'milling'): CamJob | null {
    const project = useStudio.getState().history;
    const id = part();
    if (!project || !id) {
        return null;
    }
    return {
        id: crypto.randomUUID(), name: nextName('Job ', (project.cam?.jobs ?? []).map((j) => j.name)), type, comment: '', part: id,
        stock: defaultStock(), wcs: defaultWcs(), program: project.name, programComment: '', workOffset: 1,
        ...(type === 'turning' ? { turning: defaultTurning() } : {}), operations: [],
    };
}

/** A new job's type changed in its form: a turning job gets its stock and spindle settings. */
export const withJobType = (job: CamJob, type: JobType): CamJob =>
    type === 'turning' ? { ...job, type, turning: job.turning ?? defaultTurning() } : { ...job, type };

export function newJob(): void {
    const job = blankJob();
    if (job) {
        useJobs.setState({ editing: { kind: 'job', job, operation: null, type: 'face', operationId: '', operationName: '', isNew: true, newJob: true }, message: null });
    }
}

const FRESH: Record<MillOperationType, (id: string, name: string, tool: CamTool) => MillOperation> = {
    face: newFaceOperation, drill: newDrillOperation, contour2d: newContourOperation, pocket2d: newPocketOperation,
    bore: newBoreOperation, circular: newCircularOperation, adaptive2d: newAdaptiveOperation,
    chamfer2d: newChamferOperation, slot: newSlotOperation, thread: newThreadOperation, trace: newTraceOperation,
    parallel3d: newParallelOperation, contour3d: newContour3dOperation, pocket3d: newPocket3dOperation, horizontal3d: newHorizontalOperation,
    radial3d: newRadialOperation, spiral3d: newSpiralOperation, scallop3d: newScallopOperation, pencil3d: newPencilOperation, ramp3d: newRampOperation, project3d: newProjectOperation, morph3d: newMorphOperation, flow3d: newFlowOperation, morphedSpiral3d: newMorphedSpiralOperation, adaptive3d: newAdaptive3dOperation,
};

export const newFace = (): void => newOperation('face');

/** Why an operation of this type cannot go into the current job, or null (none yet: a job of its kind is made). */
export function operationUnavailable(type: OperationType): string | null {
    const job = current();
    return job ? operationMismatch(job.type, type) : null;
}

/** Opens the form of a new operation in the current job, or in a new job when there is none. */
export function newOperation(type: OperationType): void {
    const found = current();
    const wrong = found ? operationMismatch(found.type, type) : null;
    if (wrong) {
        failed(wrong);
        return;
    }
    const job = found ?? blankJob(isTurnType(type) ? 'turning' : 'milling');
    if (job) {
        const id = crypto.randomUUID();
        // The lowest number free in the job: a gap left by a deletion is used again.
        const name = nextName(OPERATION_KINDS[type].label, job.operations.map((o) => o.name));
        useJobs.setState({
            editing: {
                kind: 'operation', job, operation: type === 'manualNc' ? newManualOperation(id, name) : null, type, operationId: id, operationName: name, isNew: true, newJob: !found,
            },
            jobId: job.id, message: null,
        });
    }
}

export const editJob = (job: CamJob, notes = false): void => useJobs.setState({
    editing: { kind: 'job', job, operation: null, type: 'face', operationId: '', operationName: '', isNew: false, newJob: false, notes }, jobId: job.id, message: null,
});

export const editOperation = (job: CamJob, operation: CamOperation, notes = false): void => useJobs.setState({
    editing: { kind: 'operation', job, operation, type: operation.type, operationId: operation.id, operationName: operation.name, isNew: false, newJob: false, notes },
    jobId: job.id, operationId: operation.id, message: null,
});

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Opens the tool library to choose the tool of the operation in the form; a tool that does not suit it is refused. */
export function chooseTool(): void {
    openToolLibrary((tool: CamTool) => {
        const e = useJobs.getState().editing;
        if (!e || e.kind !== 'operation') {
            return null;
        }
        const type = e.type;
        if (type === 'manualNc' || (e.operation && isManualOperation(e.operation))) {
            return null;
        }
        if (isTurnType(type)) {
            try {
                requireTurnOperationTool(type, tool);
            } catch (error) {
                return messageOf(error);
            }
            // A turning operation starts from the part's outline and the bar, which the preview reads.
            const preview = useJobs.getState().preview;
            if (!preview?.turning || preview.part !== e.job.part) {
                return 'The part\'s outline has not been read yet: wait a moment, then choose the tool again';
            }
            try {
                const fresh = newTurnOperation(type, e.operationId, e.operationName, tool,
                    { stock: preview.turning.stock, profile: preview.turning.profile, machine: turnJobMachine(e.job) });
                useJobs.setState({ editing: { ...e, operation: e.operation ? withTool(e.operation, fresh) : fresh } });
                return null;
            } catch (error) {
                return messageOf(error);
            }
        }
        if (isTurning(tool.type)) {
            return `${OPERATION_KINDS[type].label} needs a milling tool, not a ${tool.type} tool`;
        }
        // Within the job's machine, whatever the tool's library entry asks for.
        const machine = useJobs.getState().machines?.find((m) => m.id === e.job.machine) ?? null;
        const made = FRESH[type](e.operationId, e.operationName, tool);
        if (!e.operation && takesFinishTolerance(made)) {
            // A new 3D finishing operation starts with the tolerance from the options.
            ownSettings(made).tolerance = optionsNow().machining.tolerance3d;
        }
        const fresh = fitToMachine(made, machine);
        // Another tool brings its own feeds and sizes; heights, geometry and passes already set are kept.
        useJobs.setState({ editing: { ...e, operation: e.operation ? withTool(e.operation, fresh) : fresh } });
        return null;
    });
}

/** The job as it would be saved now: what the preview shows. */
export function draftJob(saved: CamJob[], state: Pick<JobsState, 'jobId' | 'editing'>): CamJob | null {
    const e = state.editing;
    if (!e) {
        return saved.find((j) => j.id === state.jobId) ?? saved[0] ?? null;
    }
    if (e.kind === 'job' || !e.operation) {
        return e.job;
    }
    const others = e.job.operations;
    const op = e.operation;
    return { ...e.job, operations: others.some((o) => o.id === op.id) ? others.map((o) => o.id === op.id ? op : o) : [...others, op] };
}

const failed = (text: string) => useJobs.setState({ message: { text: text.replace(/^Failed: /, ''), error: true } });

export async function saveEditing(): Promise<void> {
    const e = useJobs.getState().editing;
    if (!e || useJobs.getState().saving) {
        return;
    }
    useJobs.setState({ saving: true });
    try {
        await save(e);
    } finally {
        useJobs.setState({ saving: false });
    }
}

async function save(e: Editing): Promise<void> {
    // The type goes with it: the server refuses a change of type on a job that is not new.
    const { operations: _operations, ...job } = e.job;
    if (e.kind === 'job' || e.newJob) {
        const saved = await runTool('cam_job_save', job);
        if (saved.isError) {
            failed(saved.text);
            return;
        }
    }
    if (e.kind === 'operation') {
        if (!e.operation) {
            failed('Choose a tool first');
            return;
        }
        // A new operation goes into the job's default folder, if it has one.
        const into = e.isNew && !e.operation.folder && e.job.folders?.some((f) => f.id === e.job.defaultFolder) ? { folder: e.job.defaultFolder } : {};
        const saved = await runTool('cam_operation_save', { ...e.operation, ...into, job: e.job.id });
        if (saved.isError) {
            failed(saved.text);
            return;
        }
    }
    useJobs.setState({ editing: null, jobId: e.job.id, operationId: e.kind === 'operation' ? e.operationId : null, message: null });
}

/** Reads or changes the machine list; the toolpaths are checked again against it. */
export async function machineRequest(method: 'GET' | 'PUT' | 'DELETE', machine?: Machine): Promise<boolean> {
    try {
        const response = await fetch(`/api/cam/machines${method === 'DELETE' ? `/${encodeURIComponent(machine!.id)}` : ''}`, {
            method, ...(method === 'PUT' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(machine) } : {}),
        });
        const data = await response.json() as { machines?: Machine[]; error?: string };
        if (!response.ok || !data.machines) {
            failed(data.error ?? response.statusText);
            return false;
        }
        useJobs.setState((s) => ({ machines: data.machines!, generation: s.generation + (method === 'GET' ? 0 : 1), message: null }));
        return true;
    } catch (error) {
        failed(error instanceof Error ? error.message : String(error));
        return false;
    }
}

export const cancelEditing = (): void => useJobs.setState({ editing: null, message: null });

/** Opens the simulation of the job in hand, with the toolpaths as they are shown now. */
export function simulate(): void {
    const job = current();
    const preview = useJobs.getState().preview;
    if (!job || !preview) {
        failed('There is no job with toolpaths to simulate');
        return;
    }
    if (!preview.operations.some((o) => o.path)) {
        failed('No operation of the job has a toolpath yet');
        return;
    }
    useJobs.setState({ editing: null });
    openSimulation(preview, job);
}

export const regenerate = (): void => useJobs.setState((s) => ({ generation: s.generation + 1 }));

export async function postProcess(): Promise<void> {
    const job = current();
    if (!job) {
        failed('There is no job to post');
        return;
    }
    useJobs.setState({ posting: true, message: null });
    try {
        const response = await fetch('/api/cam/post', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job: job.id }) });
        const data = await response.json() as { code: string; warnings: string[]; fileName: string; minutes: number; error?: string };
        if (!response.ok) {
            failed(`Not posted: ${data.error ?? response.statusText}`);
            return;
        }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([data.code], { type: 'text/plain' }));
        link.download = data.fileName;
        link.click();
        URL.revokeObjectURL(link.href);
        useJobs.setState({ message: { text: [`${data.fileName} downloaded: ${data.minutes.toFixed(1)} min of cutting. Check it before it goes to the machine.`, ...data.warnings].join(' '), error: false } });
    } catch (error) {
        failed(`Not posted: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
        useJobs.setState({ posting: false });
    }
}
