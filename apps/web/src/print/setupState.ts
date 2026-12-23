// Options > Printing's store: what the server says of the slicer, profiles, saved connections and g-code folder (GET
// /api/print/setup), and the actions that change profiles and connections at once (as they do in the Print panel).

import { create } from 'zustand';
import type { NewPrinter, PrinterConnection, PrintProfileKind } from '@jarvis/core/print';
import { usePrinter } from './printer/printerState';
import { deleteProfile, duplicateProfile, renameProfile } from './optionsState';
import { changeJob, reloadPrint, usePrint } from './printState';
import type { PrintSetupState } from './setupModel';

interface SetupStore {
    setup: PrintSetupState | null;
    loading: boolean;
    error: string | null;
}

export const useSetup = create<SetupStore>(() => ({ setup: null, loading: false, error: null }));

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await fetch(url, {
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

export async function loadSetup(): Promise<void> {
    useSetup.setState({ loading: true });
    try {
        const setup = await call<PrintSetupState>('GET', '/api/print/setup');
        useSetup.setState({ setup, error: null });
        // The printer panel shows the same saved connections.
        usePrinter.setState({ connections: setup.connections });
    } catch (error) {
        useSetup.setState({ error: message(error) });
    } finally {
        useSetup.setState({ loading: false });
    }
}

/** Tries a program as the slicer without saving it. */
export async function checkSlicer(path: string): Promise<{ found: { path: string; version: string } | null; error?: string }> {
    try {
        return await call('POST', '/api/print/slicer/check', { path });
    } catch (error) {
        return { found: null, error: message(error) };
    }
}

/** After a profile changed: this page's lists and the Print panel's. */
async function changed(): Promise<void> {
    await Promise.all([loadSetup(), reloadPrint()]);
}

export async function addPrinter(printer: NewPrinter): Promise<string> {
    const { name } = await call<{ name: string }>('POST', '/api/print/printers', printer);
    await changed();
    return name;
}

export async function renameAny(kind: PrintProfileKind, name: string, to: string): Promise<string> {
    const renamed = await renameProfile(kind, name, to);
    await changed();
    return renamed;
}

export async function duplicateAny(kind: PrintProfileKind, name: string): Promise<string> {
    const copy = await duplicateProfile(kind, name);
    await changed();
    return copy;
}

/** Deletes a profile; the open project's print moves to another one of that kind, as the editor's Delete does. */
export async function deleteAny(kind: PrintProfileKind, name: string): Promise<void> {
    const server = usePrint.getState().server;
    await deleteProfile(kind, name);
    if (server?.job[kind] === name) {
        const next = server.profiles[kind].map((p) => p.name).find((n) => n !== name);
        if (next) {
            await changeJob({ [kind]: next });
        }
    }
    await changed();
}

/** Adds a saved connection, or changes the one with this id. */
export async function saveConnection(connection: { id?: string; name: string; host: string; port: number }): Promise<PrinterConnection> {
    const answer = await call<{ connection: PrinterConnection; connections: PrinterConnection[] }>('PUT', '/api/print/printer/connections', connection);
    usePrinter.setState({ connections: answer.connections });
    await loadSetup();
    return answer.connection;
}

export async function removeConnection(id: string): Promise<void> {
    const answer = await call<{ connections: PrinterConnection[] }>('DELETE', `/api/print/printer/connections/${encodeURIComponent(id)}`);
    usePrinter.setState({ connections: answer.connections });
    await loadSetup();
}
