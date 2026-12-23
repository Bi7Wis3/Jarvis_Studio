// The printer panel's store: what the server says of the printer (polled while the panel shows), the saved printers,
// the last refusal, and the panel's own choices (open, step, feeds). No optimistic state: the panel shows what the
// printer reports. The app connects only when Connect is pressed.

import { create } from 'zustand';
import type { PrinterConnection, PrinterState } from '@jarvis/core/print';
import { addSample, pushHistory, sampleOf, type JogRequest, type TemperatureSample } from './printerModel';

export type PanelView = 'closed' | 'open' | 'collapsed';

interface Prefs {
    view: PanelView;
    step: number;
    feedXY: number;
    feedZ: number;
    extrudeLength: number;
    extrudeFeed: number;
    /** The saved printer chosen last (its id only); '' for a new one, null when none was chosen yet. */
    chosen: string | null;
}

interface PrinterStore extends Prefs {
    state: PrinterState | null;
    connections: PrinterConnection[];
    /** The server's last refusal, as it words it. */
    error: string | null;
    /** A command or connect under way. */
    sending: boolean;
    samples: TemperatureSample[];
    history: string[];
}

const PREFS_KEY = 'jarvis.printerPanel';
const DEFAULT_PREFS: Prefs = { view: 'closed', step: 10, feedXY: 3000, feedZ: 600, extrudeLength: 5, extrudeFeed: 300, chosen: null };

function loadPrefs(): Prefs {
    try {
        const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
        const prefs = { ...DEFAULT_PREFS, ...saved };
        if (!['closed', 'open', 'collapsed'].includes(prefs.view)) {
            prefs.view = 'closed';
        }
        return prefs;
    } catch {
        return DEFAULT_PREFS;
    }
}

export const usePrinter = create<PrinterStore>(() => ({
    ...loadPrefs(), state: null, connections: [], error: null, sending: false, samples: [], history: [],
}));

/** Changes the panel's own choices and remembers them. */
export function setPrefs(change: Partial<Prefs>): void {
    usePrinter.setState(change);
    const s = usePrinter.getState();
    const prefs: Prefs = { view: s.view, step: s.step, feedXY: s.feedXY, feedZ: s.feedZ, extrudeLength: s.extrudeLength, extrudeFeed: s.extrudeFeed, chosen: s.chosen };
    try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
        // Not remembered; the panel still works.
    }
}

export const setPanelView = (view: PanelView): void => setPrefs({ view });

export const clearPrinterError = (): void => usePrinter.setState({ error: null });

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`/api/print/printer${path}`, {
        method,
        ...(body === undefined ? { headers: {} } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
        throw new Error(String(data.error ?? data.message ?? response.statusText));
    }
    return data as T;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function took(state: PrinterState): void {
    const sample = sampleOf(state, Date.now());
    usePrinter.setState((s) => ({ state, samples: sample ? addSample(s.samples, sample) : s.samples }));
}

/** Asks the server for the printer's state and the saved printers. */
export async function refreshPrinter(): Promise<void> {
    try {
        const { state, connections } = await call<{ state: PrinterState; connections: PrinterConnection[] }>('GET', '');
        usePrinter.setState({ connections });
        took(state);
    } catch {
        // The server is away (restarting): the next poll tries again.
    }
}

// --- Polling while the panel shows ----------------------------------------------------------------------------------

let timer: number | undefined;
let polling = false;

/** Once a second while connected, every 5 s otherwise; nothing while the tab is hidden. */
function pollDelay(): number {
    const s = usePrinter.getState();
    const live = s.state?.link === 'connected' || s.state?.link === 'connecting';
    return live && s.view === 'open' ? 1000 : 5000;
}

async function tick(): Promise<void> {
    if (!polling) {
        return;
    }
    if (document.visibilityState === 'visible') {
        await refreshPrinter();
    }
    if (polling) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void tick(), pollDelay());
    }
}

const onVisible = () => {
    if (polling && document.visibilityState === 'visible') {
        window.clearTimeout(timer);
        void tick();
    }
};

export function startPolling(): void {
    if (polling) {
        return;
    }
    polling = true;
    document.addEventListener('visibilitychange', onVisible);
    void tick();
}

export function stopPolling(): void {
    polling = false;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
}

/** Polls again soon: after a command, the state moves quickly. */
function pollSoon(): void {
    if (polling) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void tick(), 300);
    }
}

// --- Commands -----------------------------------------------------------------------------------------------------

/** Posts a command; a refusal shows in the panel as the server words it. */
async function post(path: string, body: unknown = {}): Promise<boolean> {
    usePrinter.setState({ sending: true, error: null });
    try {
        const answer = await call<{ state: PrinterState; connections?: PrinterConnection[] }>('POST', `/${path}`, body);
        if (answer.connections) {
            usePrinter.setState({ connections: answer.connections });
        }
        took(answer.state);
        pollSoon();
        return true;
    } catch (error) {
        usePrinter.setState({ error: message(error) });
        // A refused connect leaves the reason in the state too.
        void refreshPrinter();
        return false;
    } finally {
        usePrinter.setState({ sending: false });
    }
}

export async function saveConnection(connection: { id?: string; name: string; host: string; port: number }): Promise<PrinterConnection | null> {
    usePrinter.setState({ error: null });
    try {
        const answer = await call<{ connection: PrinterConnection; connections: PrinterConnection[] }>('PUT', '/connections', connection);
        usePrinter.setState({ connections: answer.connections });
        setPrefs({ chosen: answer.connection.id });
        return answer.connection;
    } catch (error) {
        usePrinter.setState({ error: message(error) });
        return null;
    }
}

export async function removeConnection(id: string): Promise<void> {
    usePrinter.setState({ error: null });
    try {
        const answer = await call<{ connections: PrinterConnection[] }>('DELETE', `/connections/${encodeURIComponent(id)}`);
        usePrinter.setState({ connections: answer.connections });
        if (usePrinter.getState().chosen === id) {
            setPrefs({ chosen: null });
        }
    } catch (error) {
        usePrinter.setState({ error: message(error) });
    }
}

export const connectPrinter = (id: string) => post('connect', { id });
export const disconnectPrinter = () => post('disconnect');
export const emergencyStop = () => post('emergency-stop');
export const jog = (request: JogRequest) => post('jog', request);
export const home = (axes?: ('x' | 'y' | 'z')[]) => post('home', axes ? { axes } : {});
export const motorsOff = () => post('motors-off');
export const setTemperature = (target: { nozzle?: number; bed?: number }) => post('temperature', target);
export const coolDown = () => post('cool-down');
export const setFan = (percent: number) => post('fan', { percent });
export const extrude = (length: number, feed: number) => post('extrude', { length, feed });
export const setSpeed = (percent: number) => post('speed', { percent });
export const setFlow = (percent: number) => post('flow', { percent });
export const babystep = (z: number) => post('babystep', { z });
export const level = () => post('level');
export const startPrint = (file: string) => post('print', { file });
export const pausePrint = () => post('pause');
export const resumePrint = () => post('resume');
export const cancelPrint = () => post('cancel');

/** One console line; it goes into the typed history whether or not the printer takes it. */
export async function sendCommand(line: string): Promise<boolean> {
    usePrinter.setState((s) => ({ history: pushHistory(s.history, line) }));
    return post('command', { line });
}
