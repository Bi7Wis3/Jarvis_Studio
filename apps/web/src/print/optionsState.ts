// The slicer's settings for the profile editor and the per-print settings: the catalogue (asked for once), the values
// of the chosen profiles (for the placeholders of per-print settings), and which profile the editor has open.

import { create } from 'zustand';
import type { PrintOption, PrintProfile, PrintProfileKind } from '@jarvis/core/print';
import { loadOptions as loadSettings } from '../options';
import type { OptionsAnswer } from './optionModel';
import { reloadPrint, usePrint } from './printState';

interface OptionsState {
    answer: OptionsAnswer | null;
    byKey: Map<string, PrintOption>;
    error: string | null;
    loading: boolean;
    /** The profile open in the editor (in place of the Print panel, or of Options > Printing: `from`), or null. */
    editing: { kind: PrintProfileKind; name: string; from?: 'options' } | null;
    /** The saved values of profiles asked for, by "kind/name". */
    values: Record<string, Record<string, string>>;
}

export const useOptions = create<OptionsState>(() => ({ answer: null, byKey: new Map(), error: null, loading: false, editing: null, values: {} }));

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
const profileUrl = (kind: PrintProfileKind, name: string) => `/profiles/${kind}/${encodeURIComponent(name)}`;
export const valuesKey = (kind: PrintProfileKind, name: string) => `${kind}/${name}`;

/** Asks for the catalogue unless it is here (or `again`). */
export async function loadOptions(again = false): Promise<void> {
    const s = useOptions.getState();
    if ((s.answer && !again) || s.loading) {
        return;
    }
    useOptions.setState({ loading: true, error: null });
    try {
        const answer = await call<OptionsAnswer>('GET', '/options');
        useOptions.setState({ answer, byKey: new Map(answer.options.map((o) => [o.key, o])) });
    } catch (error) {
        useOptions.setState({ error: message(error) });
    } finally {
        useOptions.setState({ loading: false });
    }
}

/** The saved values of a profile, asked for again each time. */
export async function loadProfileValues(kind: PrintProfileKind, name: string): Promise<Record<string, string> | null> {
    if (!name) {
        return null;
    }
    try {
        const { values } = await call<{ values: Record<string, string> }>('GET', profileUrl(kind, name));
        useOptions.setState((s) => ({ values: { ...s.values, [valuesKey(kind, name)]: values } }));
        return values;
    } catch {
        return null;
    }
}

export const openEditor = (kind: PrintProfileKind, name: string, from?: 'options'): void => {
    useOptions.setState({ editing: { kind, name, ...(from ? { from } : {}) } });
    void loadOptions();
};

/** A profile renamed (`to`) or deleted (`to` null), for Options > Printing's working copy of the settings. */
export type ProfileListener = (kind: PrintProfileKind, from: string, to: string | null) => void;
const listeners = new Set<ProfileListener>();

export function onProfileChange(listener: ProfileListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The server keeps the printing settings in step with the profile: the app's settings are asked for again. */
function told(kind: PrintProfileKind, from: string, to: string | null): void {
    void loadSettings();
    for (const listener of listeners) {
        listener(kind, from, to);
    }
}

export const closeEditor = (): void => useOptions.setState({ editing: null });

type Profiles = { profiles: Record<PrintProfileKind, PrintProfile[]> };

/** Sets changed keys of a profile (making it when there is none of that name). */
export async function saveProfile(kind: PrintProfileKind, name: string, values: Record<string, string>): Promise<void> {
    await call<Profiles>('PUT', profileUrl(kind, name), { values });
}

export async function renameProfile(kind: PrintProfileKind, name: string, to: string): Promise<string> {
    const renamed = (await call<{ name: string }>('POST', `${profileUrl(kind, name)}/rename`, { to })).name;
    told(kind, name, renamed);
    return renamed;
}

export async function duplicateProfile(kind: PrintProfileKind, name: string, to?: string): Promise<string> {
    return (await call<{ name: string }>('POST', `${profileUrl(kind, name)}/duplicate`, to === undefined ? {} : { to })).name;
}

export async function deleteProfile(kind: PrintProfileKind, name: string): Promise<void> {
    await call<Profiles>('DELETE', profileUrl(kind, name));
    told(kind, name, null);
}

/** After a profile changed on disk: the Print panel's lists and summaries, and the values kept here. */
export async function profilesChanged(kind: PrintProfileKind, name: string): Promise<void> {
    await reloadPrint();
    const job = usePrint.getState().server?.job;
    if (job && job[kind] === name) {
        await loadProfileValues(kind, name);
    }
}
