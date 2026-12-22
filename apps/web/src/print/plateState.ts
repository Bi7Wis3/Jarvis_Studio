// The build plate's own state in the Print workspace: the copy selected, a drag under way (its ghost), picking a face
// to lay down, the gap for Arrange, and each plate part's mesh turned Z up. The plate itself is the job's (printState).

import { create } from 'zustand';
import { useMemo } from 'react';
import { DEFAULT_GAP, type PlateInstance, type PlateItem, type PrintJob, type Quat } from '@jarvis/core/print';
import { useStudio } from '../state';
import { bedOf, checkShown, extentCache, instanceList, plateDiffers, shownPlacements, type PartPoints } from './plateModel';
import { shownPlate } from './printModel';
import { changeJob, chosenProfile, usePrint, type PrintJobChange } from './printState';

/** A part's mesh for the plate: points Z up, and per triangle its face (for Lay on face). */
export interface PlateShape extends PartPoints {
    /** The triangles' corner indexes into points / 3. */
    index: Uint32Array;
    triFace: Uint32Array;
}

interface PlateState {
    selected: string | null;
    /** Waiting for a face of the selected copy to be clicked. */
    layingFace: boolean;
    /** A copy being dragged: where it would go. */
    drag: { key: string; instance: PlateInstance; /** Degrees turned on the ring, as snapped. */ turned?: number } | null;
    gap: number;
    shapes: Record<string, PlateShape>;
}

export const usePlate = create<PlateState>(() => ({ selected: null, layingFace: false, drag: null, gap: DEFAULT_GAP, shapes: {} }));

export const selectInstance = (key: string | null): void => usePlate.setState({ selected: key, layingFace: false });

export const setPlateShape = (partId: string, shape: PlateShape): void => usePlate.setState((s) => ({ shapes: { ...s.shapes, [partId]: shape } }));

const extents = extentCache();

/** A part's extent after a turn, from its loaded mesh; null until it has loaded. */
export function extentOf(partId: string, q: Quat) {
    const shape = usePlate.getState().shapes[partId];
    return shape ? extents(partId, shape.points, q) : null;
}

/** What the view and the panel share: the plate as shown with every copy placed, the copies and the checks. */
export function useShownPlate() {
    const history = useStudio((s) => s.history);
    const workspace = useStudio((s) => s.workspace);
    const activePart = useStudio((s) => s.activePart);
    const server = usePrint((s) => s.server);
    const shapes = usePlate((s) => s.shapes);
    const saved = history?.printJob;
    const job: PrintJob | null = saved ?? server?.job ?? null;
    const parts = useMemo(() => (history?.parts ?? []).filter((p) => !p.instanceOf), [history?.parts]);
    const printer = chosenProfile(server, job, 'printer');
    const bed = bedOf(printer);
    const ids = parts.map((p) => p.id);
    const raw = job ? shownPlate(saved, job, workspace, activePart, ids) : [];
    const rawKey = JSON.stringify(raw);
    const answeredKey = JSON.stringify(server?.job.plate ?? null);
    const bedKey = JSON.stringify(bed);
    return useMemo(() => {
        const nameOf = (id: string) => parts.find((p) => p.id === id)?.name ?? id;
        const plate = shownPlacements(raw, server?.job.plate, extentOf, bed);
        const { copies, check } = checkShown(plate, shapes, nameOf, bed, extentOf);
        return { job, saved, parts, bed, raw, plate, copies, check, list: instanceList(plate, nameOf), nameOf };
    }, [rawKey, answeredKey, bedKey, shapes, parts, job]);
}

/**
 * Saves a new plate (one step of Undo). Until the project has a job of its own the plate as shown goes with it, as
 * every first change does.
 */
export async function commitPlate(plate: PlateItem[], extra: PrintJobChange = {}): Promise<boolean> {
    return changeJob({ ...extra, plate });
}

/** The plate to send with a slice: the one shown, when it is not the one saved. */
export const plateToSlice = (shown: PlateItem[], saved: PrintJob | undefined): PlateItem[] | undefined =>
    (saved && !plateDiffers(shown, saved.plate) ? undefined : shown);

/** Arranges every copy afresh on the server, `gap` mm apart (one step of Undo); the plate shown is saved first. */
export async function arrangeOnServer(shown: PlateItem[], saved: PrintJob | undefined, gap: number): Promise<boolean> {
    if (plateDiffers(shown, saved?.plate) && !(await changeJob({ plate: shown }))) {
        return false;
    }
    usePrint.setState({ busy: true, error: null });
    try {
        const response = await fetch('/api/print/arrange', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gap }) });
        const data = await response.json().catch(() => ({})) as { job?: PrintJob; error?: string };
        if (!response.ok || !data.job) {
            throw new Error(data.error ?? response.statusText);
        }
        const job = data.job;
        usePrint.setState((s) => ({ server: s.server ? { ...s.server, job } : s.server }));
        return true;
    } catch (error) {
        usePrint.setState({ error: error instanceof Error ? error.message : String(error) });
        return false;
    } finally {
        usePrint.setState({ busy: false });
    }
}
