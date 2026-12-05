// The Drawing workspace's state in this browser: which drawing and sheet is open, what is selected, the tool in use
// and its picks, the sheet's pan and zoom, and each view's projection fetched from the server's CAD kernel.

import { create } from 'zustand';
import type { Project } from '@jarvis/core';
import {
    ASSEMBLY, viewProjection, type Drawing, type DrawingSheet, type DrawingView, type ViewProjection,
} from '@jarvis/core/drawing';
import type { ViewGeometry } from '@jarvis/core/drawingCompose';
import { runTool, useStudio } from '../state';
import { showError } from '../menus';

export type DrawingToolId =
    | 'newDrawing' | 'standard3' | 'model' | 'projected' | 'section' | 'detail'
    | 'dimension' | 'note' | 'centerMark' | 'centerline' | 'gtol' | 'datum' | 'surfaceFinish' | 'sheet';

export interface DrawingUi {
    /** The drawing open in the workspace (an id in project.drawings). */
    drawingId: string | null;
    sheetIndex: number;
    /** Views and annotations selected (ids), in the order picked. */
    selected: string[];
    /** The tool whose form is in the left panel, or the item whose properties are shown ('props'). */
    tool: DrawingToolId | 'props' | null;
    /** Paper shown: the sheet point at the canvas's middle and pixels per mm. */
    pan: [number, number] | null;
    zoom: number;
    /** A drawing changed in this browser and not yet echoed by the server (drags show it at once). */
    pending: Drawing | null;
}

export const useDrawingUi = create<DrawingUi>(() => ({
    drawingId: null,
    sheetIndex: 0,
    selected: [],
    tool: null,
    pan: null,
    zoom: 0,
    pending: null,
}));

/** The drawing shown: the one being changed here, else the project's. */
export function currentDrawing(project: Project | null, ui: Pick<DrawingUi, 'drawingId' | 'pending'>): Drawing | null {
    const list = project?.drawings ?? [];
    if (ui.pending && ui.pending.id === (ui.drawingId ?? ui.pending.id)) {
        return ui.pending;
    }
    return list.find((d) => d.id === ui.drawingId) ?? list[0] ?? null;
}

export function useCurrentDrawing(): Drawing | null {
    const project = useStudio((s) => s.project);
    const drawingId = useDrawingUi((s) => s.drawingId);
    const pending = useDrawingUi((s) => s.pending);
    return currentDrawing(project, { drawingId, pending });
}

export function currentSheet(drawing: Drawing | null, index: number): DrawingSheet | null {
    return drawing ? drawing.sheets[Math.min(index, drawing.sheets.length - 1)] ?? null : null;
}

let saving = Promise.resolve();

/**
 * Saves a changed drawing through the server (undoable there). It shows at once; the server's copy replaces it when
 * the save is echoed back.
 */
export function saveDrawing(drawing: Drawing): Promise<void> {
    useDrawingUi.setState({ pending: drawing, drawingId: drawing.id });
    saving = saving.then(async () => {
        const result = await runTool('drawings_set', { drawing });
        if (result.isError) {
            showError(result.text);
        }
        // Keep showing it until the project echoes a version (this one or a later one).
        if (useDrawingUi.getState().pending === drawing) {
            useDrawingUi.setState({ pending: null });
        }
    });
    return saving;
}

/** A change to the open drawing's current sheet, saved. */
export function changeSheet(change: (sheet: DrawingSheet, drawing: Drawing) => DrawingSheet | void): void {
    const ui = useDrawingUi.getState();
    const drawing = currentDrawing(useStudio.getState().project, ui);
    if (!drawing) {
        return;
    }
    const copy: Drawing = JSON.parse(JSON.stringify(drawing));
    const index = Math.min(ui.sheetIndex, copy.sheets.length - 1);
    const out = change(copy.sheets[index], copy);
    if (out) {
        copy.sheets[index] = out;
    }
    void saveDrawing(copy);
}

/** A change to the open drawing, saved. */
export function changeDrawing(change: (drawing: Drawing) => Drawing | void): void {
    const ui = useDrawingUi.getState();
    const drawing = currentDrawing(useStudio.getState().project, ui);
    if (!drawing) {
        return;
    }
    const copy: Drawing = JSON.parse(JSON.stringify(drawing));
    void saveDrawing(change(copy) ?? copy);
}

// ---- View geometry ---------------------------------------------------------------------------------------------

interface GeometryStore {
    /** By projection key: the geometry, or null while it is being made. */
    known: Record<string, ViewGeometry | null>;
}

export const useViewGeometry = create<GeometryStore>(() => ({ known: {} }));

/**
 * What a projection depends on: how it is seen and the build of every part it shows (their mesh keys change when
 * they rebuild), so a changed model fetches new views.
 */
export function projectionKey(projection: ViewProjection, project: Project, meshKeys: Record<string, string | null>): string {
    const ids = projection.source === ASSEMBLY
        ? project.parts.filter((p) => !(project.view.hidden ?? []).includes(p.id)).map((p) => `${p.id}:${meshKeys[p.id] ?? ''}:${p.position}:${p.rotation}:${JSON.stringify(p.repeat ?? null)}`)
        : [`${projection.source}:${meshKeys[projection.source] ?? ''}`];
    return JSON.stringify({ f: projection.frame, s: projection.section ?? null, ids });
}

const inFlight = new Set<string>();

function fetchGeometry(key: string, projection: ViewProjection): void {
    if (inFlight.has(key) || useViewGeometry.getState().known[key]) {
        return;
    }
    inFlight.add(key);
    // Called while views are worked out in a render: the store changes after it.
    queueMicrotask(() => useViewGeometry.setState((s) => (key in s.known ? s : { known: { ...s.known, [key]: null } })));
    fetch('/api/drawing-view', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(projection) })
        .then(async (response) => {
            const body = await response.json() as ViewGeometry | { error: string };
            const geometry: ViewGeometry = 'edges' in body ? body : { edges: [], points: [], circles: [], cut: [], box: null, error: body.error };
            useViewGeometry.setState((s) => ({ known: { ...s.known, [key]: geometry } }));
        })
        .catch(() => {
            useViewGeometry.setState((s) => ({ known: { ...s.known, [key]: { edges: [], points: [], circles: [], cut: [], box: null, error: 'The server did not answer.' } } }));
        })
        .finally(() => inFlight.delete(key));
}

/**
 * The geometry of each view of a sheet, fetched as needed; while a view's new geometry is on its way the last one it
 * had is shown, so views do not blink when the model changes.
 */
const lastShown = new Map<string, ViewGeometry>();

export function sheetGeometry(sheet: DrawingSheet, project: Project, meshKeys: Record<string, string | null>, known: Record<string, ViewGeometry | null>): Map<string, ViewGeometry | null> {
    const out = new Map<string, ViewGeometry | null>();
    for (const view of sheet.views) {
        const projection = viewProjection(sheet, view);
        if (!projection) {
            out.set(view.id, null);
            continue;
        }
        const key = projectionKey(projection, project, meshKeys);
        // A part still building has no mesh key yet: wait for it rather than project an old build.
        const building = projection.source !== ASSEMBLY && meshKeys[projection.source] === null;
        if (!building) {
            fetchGeometry(key, projection);
        }
        const g = known[key] ?? null;
        // A tool's ghost changes projection as it moves: never show it an old one.
        const ghost = view.id.startsWith('__ghost');
        if (g && !ghost) {
            lastShown.set(view.id, g);
        }
        out.set(view.id, g ?? (ghost ? null : lastShown.get(view.id) ?? null));
    }
    return out;
}

/** Fetches one projection now and waits for it (tools that need a view's geometry straight away). */
export async function geometryNow(projection: ViewProjection): Promise<ViewGeometry> {
    const response = await fetch('/api/drawing-view', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(projection) });
    const body = await response.json() as ViewGeometry | { error: string };
    return 'edges' in body ? body : { edges: [], points: [], circles: [], cut: [], box: null, error: body.error };
}

/** The views of the open sheet by id. */
export function viewById(sheet: DrawingSheet | null, id: string | null | undefined): DrawingView | undefined {
    return sheet && id ? sheet.views.find((v) => v.id === id) : undefined;
}
