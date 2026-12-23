// Print mode (FDM slicing): like CAM it lies over the part or assembly in view, with the left panel its own. The
// server keeps the job with the project and runs the slicer; this store holds what it answered, the slice under way
// and the sliced layers for the preview.

import { create } from 'zustand';
import {
    readPackedLayers, type FilamentProfile, type PackedLayers, type PrinterProfile, type PrintJob, type PrintProfile, type ProcessProfile, type SliceResult,
} from '@jarvis/core/print';
import { setCamMode } from '../cam/camState';
import type { OverrideKey } from './printModel';

export interface SliceProgress {
    percent: number;
    text: string;
    startedAt: number;
}

/** What GET /api/print answers. */
export interface PrintServerState {
    slicer: { id: string; name: string; path: string; version: string; source?: string | null } | null;
    /** Why the program set in Options > Printing (or the environment) cannot be used. */
    slicerProblem?: string | null;
    install: string;
    profiles: { printer: PrinterProfile[]; process: ProcessProfile[]; filament: FilamentProfile[] };
    job: PrintJob;
    result: SliceResult | null;
    progress: SliceProgress | null;
}

/** A change to the job (PUT /api/print/job): keys left out stay, an override set to null goes back to the profile's. */
export interface PrintJobChange {
    printer?: string;
    process?: string;
    filament?: string;
    plate?: PrintJob['plate'];
    overrides?: Partial<Record<OverrideKey, unknown>>;
}

interface PrintState {
    active: boolean;
    server: PrintServerState | null;
    /** Waiting for the server: loading, saving or slicing. */
    busy: boolean;
    slicing: boolean;
    progress: SliceProgress | null;
    error: string | null;
    layers: PackedLayers | null;
    /** The result the layers belong to (its file name). */
    layersOf: string | null;
    /** The layer shown on top, 1-based. */
    layer: number;
    /** What the view shows: the sliced layers, or the plate ('model'). */
    show: 'layers' | 'model';
}

export const usePrint = create<PrintState>(() => ({
    active: false, server: null, busy: false, slicing: false, progress: null, error: null, layers: null, layersOf: null, layer: 0, show: 'model',
}));

/** Print and CAM are exclusive: entering one leaves the other. */
export function setPrintMode(active: boolean): void {
    if (active) {
        setCamMode(false);
        // The panel asks the server for its state as it opens.
        usePrint.setState({ active: true, error: null });
    } else if (usePrint.getState().active) {
        usePrint.setState({ active: false });
    }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await fetch(`/api/print${url}`, {
        method,
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
        throw new Error(String(data.error ?? data.message ?? response.statusText));
    }
    return data as T;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Asks the server for its state again, and fetches the layers of its last result if they are not here yet. */
export async function reloadPrint(): Promise<void> {
    try {
        const server = await call<PrintServerState>('GET', '');
        usePrint.setState({ server });
        if (server.progress && !usePrint.getState().slicing) {
            // A slice started elsewhere (the assistant) is still running: follow it.
            followProgress();
        }
        await loadLayers(server.result);
    } catch (error) {
        usePrint.setState({ error: message(error) });
    }
}

/** `fresh`: a slice just made here, whose layers then take the plate's place in the view. */
async function loadLayers(result: SliceResult | null, fresh = false): Promise<void> {
    if (!result) {
        usePrint.setState({ layers: null, layersOf: null, layer: 0 });
        return;
    }
    if (usePrint.getState().layersOf === result.file) {
        return;
    }
    const response = await fetch('/api/print/layers');
    if (!response.ok) {
        usePrint.setState({ layers: null, layersOf: null, layer: 0 });
        return;
    }
    const layers = readPackedLayers(await response.arrayBuffer());
    usePrint.setState({ layers, layersOf: result.file, layer: layers.z.length, ...(fresh ? { show: 'layers' as const } : {}) });
}

/** Saves a change to the job; the project (and so Undo) gets it from the server. */
export async function changeJob(change: PrintJobChange): Promise<boolean> {
    usePrint.setState({ busy: true, error: null });
    try {
        const { job } = await call<{ job: PrintJob }>('PUT', '/job', change);
        usePrint.setState((s) => ({ server: s.server ? { ...s.server, job } : s.server }));
        return true;
    } catch (error) {
        usePrint.setState({ error: message(error) });
        return false;
    } finally {
        usePrint.setState({ busy: false });
    }
}

let polling: number | undefined;

function followProgress(): void {
    window.clearInterval(polling);
    const ask = async () => {
        try {
            const now = await call<Partial<SliceProgress>>('GET', '/progress');
            if (now.text === undefined) {
                if (usePrint.getState().slicing) {
                    // Ours has not started yet, or has just ended: slice() stops the polling.
                    return;
                }
                window.clearInterval(polling);
                polling = undefined;
                // A slice that was not ours ended: show its result.
                usePrint.setState({ progress: null });
                void reloadPrint();
                return;
            }
            usePrint.setState({ progress: now as SliceProgress });
        } catch {
            // The bar stays as it is.
        }
    };
    polling = window.setInterval(() => void ask(), 500);
    void ask();
}

/** Slices the plate. `plate`: the plate as shown, saved first when the project has none yet. */
export async function slice(plate?: PrintJob['plate']): Promise<void> {
    if (usePrint.getState().slicing) {
        return;
    }
    if (plate && !(await changeJob({ plate }))) {
        return;
    }
    usePrint.setState({ slicing: true, error: null, progress: { percent: 0, text: 'Starting', startedAt: Date.now() } });
    followProgress();
    try {
        const result = await call<SliceResult>('POST', '/slice');
        usePrint.setState((s) => ({ server: s.server ? { ...s.server, result, progress: null } : s.server }));
        await loadLayers(result, true);
    } catch (error) {
        usePrint.setState({ error: message(error) });
    } finally {
        window.clearInterval(polling);
        polling = undefined;
        usePrint.setState({ slicing: false, progress: null });
    }
}

export async function cancelSlice(): Promise<void> {
    try {
        await call('POST', '/cancel');
    } catch (error) {
        usePrint.setState({ error: message(error) });
    }
}

export const setLayer = (layer: number): void => usePrint.setState({ layer });

export const showPrint = (show: 'layers' | 'model'): void => usePrint.setState({ show });

/** The profile of a kind chosen in the job, if there is one of that name. */
export function chosenProfile<K extends 'printer' | 'process' | 'filament'>(server: PrintServerState | null, job: PrintJob | null, kind: K): PrintServerState['profiles'][K][number] | null {
    if (!server || !job) {
        return null;
    }
    return (server.profiles[kind] as PrintProfile[]).find((p) => p.name === job[kind]) as PrintServerState['profiles'][K][number] ?? null;
}
