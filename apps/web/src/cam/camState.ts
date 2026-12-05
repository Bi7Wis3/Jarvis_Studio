// CAM mode and the tool library window. CAM lies over the part or assembly in view: the model and view stay as they
// are, the toolbar is CAM's own.

import { create } from 'zustand';
import type { CamTool, LibraryHolder, ToolLibrary } from '@jarvis/core/cam';

interface CamState {
    active: boolean;
    libraryOpen: boolean;
    /** Set while the library is open to choose a tool for an operation; answers why a tool is refused, if it is. */
    pick: ((tool: CamTool) => string | null) | null;
    libraries: ToolLibrary[] | null;
    error: string | null;
}

export const useCam = create<CamState>(() => ({ active: false, libraryOpen: false, pick: null, libraries: null, error: null }));

export const setCamMode = (active: boolean): void => useCam.setState({ active, ...(active ? {} : { libraryOpen: false, pick: null }) });

/** Sends a change to the tool library and takes over the libraries it answers with. False if it was refused. */
export async function camRequest(method: string, url: string, body?: unknown): Promise<Record<string, unknown> | false> {
    try {
        const response = await fetch(`/api/cam/${url}`, {
            method,
            ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        });
        const data = await response.json() as Record<string, unknown>;
        if (!response.ok) {
            throw new Error(String(data.error ?? data.message ?? response.statusText));
        }
        useCam.setState({ libraries: data.libraries as ToolLibrary[], error: null });
        return data;
    } catch (error) {
        useCam.setState({ error: error instanceof Error ? error.message : 'The tool library could not be reached.' });
        return false;
    }
}

export const reloadLibraries = () => camRequest('GET', 'tools');

export function openToolLibrary(pick: ((tool: CamTool) => string | null) | null = null): void {
    useCam.setState({ libraryOpen: true, pick, error: null });
    void reloadLibraries();
}

export const closeToolLibrary = (): void => useCam.setState({ libraryOpen: false, pick: null });

export const saveTool = (library: string, tool: CamTool) => camRequest('PUT', `libraries/${library}/tools`, tool);
export const saveHolder = (library: string, holder: LibraryHolder) => camRequest('PUT', `libraries/${library}/holders`, holder);
