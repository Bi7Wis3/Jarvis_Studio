// The pure side of the printer panel: words and numbers shown, which controls the state allows (mirroring the
// server's rules in docs/PRINT_REFERENCE.md, which stays the authority), jog requests, the temperature chart's samples
// and the console's typed history.

import type { PrinterState, PrinterTemperature } from '@jarvis/core/print';

// --- Formatting ---------------------------------------------------------------------------------------------------

/** `205.3 °C`; `?` until the printer has said. */
export function formatDegrees(value: number | null | undefined): string {
    return value === null || value === undefined || !Number.isFinite(value) ? '? °C' : `${value.toFixed(1)} °C`;
}

/** The target in words: `210 °C`, `off`, or `?` until known. */
export function formatTarget(target: number | null): string {
    if (target === null || !Number.isFinite(target)) {
        return '?';
    }
    return target <= 0 ? 'off' : `${Number(target.toFixed(1))} °C`;
}

/** `198.4 °C, target 210 °C` or `21.0 °C, off`. */
export function formatTemperature(t: PrinterTemperature): string {
    const target = formatTarget(t.target);
    return `${formatDegrees(t.current)}, ${target === 'off' || target === '?' ? target : `target ${target}`}`;
}

/** Elapsed print time: `45 s`, `3 min 05 s`, `1 h 02 min`. */
export function formatElapsed(ms: number): string {
    if (!Number.isFinite(ms) || ms < 0) {
        return '–';
    }
    const seconds = Math.floor(ms / 1000);
    if (seconds < 60) {
        return `${seconds} s`;
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;
    }
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** A coordinate in mm, two decimals as Marlin reports it. */
export function formatAxis(value: number | null | undefined): string {
    return value === null || value === undefined || !Number.isFinite(value) ? '?' : value.toFixed(2);
}

/** The summed baby-step: `+0.06 mm`, `-0.01 mm`, `0 mm`. */
export function formatOffset(mm: number): string {
    const v = Number(mm.toFixed(3));
    return v === 0 ? '0 mm' : `${v > 0 ? '+' : ''}${v} mm`;
}

/** The link in words, for the header and the connection section. */
export function linkWords(state: PrinterState | null): string {
    if (!state) {
        return 'Asking the server…';
    }
    if (state.needsReset) {
        return 'Needs a reset';
    }
    switch (state.link) {
        case 'connecting': return 'Connecting';
        case 'connected': return state.print ? (state.print.state === 'paused' ? 'Paused' : 'Printing') : 'Connected';
        case 'error': return 'Error';
        default: return 'Disconnected';
    }
}

// --- What the state allows ----------------------------------------------------------------------------------------

export type PrinterControl =
    | 'connect' | 'disconnect' | 'emergencyStop' | 'move' | 'home' | 'motorsOff' | 'temperature' | 'coolDown' | 'fan'
    | 'extrude' | 'speed' | 'flow' | 'babystep' | 'level' | 'command' | 'print' | 'pause' | 'resume' | 'cancel';

/** Marlin refuses cold extrusion below this (EXTRUDE_MINTEMP). */
export const COLD_EXTRUDE = 170;

/**
 * For each control, null when the state allows it, else the reason in a few words. `file`: whether a sliced file is
 * there to print.
 */
export function controlReasons(state: PrinterState | null, file = false): Record<PrinterControl, string | null> {
    const connected = !!state && state.link === 'connected';
    const print = connected ? state.print : null;
    const notConnected = !state ? 'Asking the server' : state.link === 'connecting' ? 'Connecting' : 'The printer is not connected';
    const link = connected ? null : notConnected;
    const idle = link ?? (print ? 'A print is running: wait until it is over' : null);
    const cold = state?.nozzle.current === null || state?.nozzle.current === undefined || state.nozzle.current < COLD_EXTRUDE
        ? `Heat the nozzle to ${COLD_EXTRUDE} °C or more first` : null;
    const autolevel = state?.capabilities.AUTOLEVEL === false ? 'The firmware has no automatic bed levelling' : null;
    return {
        connect: !state ? 'Asking the server' : state.link === 'connected' || state.link === 'connecting' ? 'Disconnect first' : null,
        disconnect: !state || (state.link !== 'connected' && state.link !== 'connecting') ? 'Not connected'
            : print ? 'A print is running: cancel it first, or use the emergency stop' : null,
        emergencyStop: link,
        move: idle,
        home: idle,
        motorsOff: idle,
        temperature: link,
        coolDown: link,
        fan: link,
        extrude: idle ?? cold,
        speed: link,
        flow: link,
        babystep: link,
        level: idle ?? autolevel,
        command: link,
        print: link ?? (print ? 'A print is already running' : !file ? 'Slice the plate first' : null),
        pause: link ?? (!print ? 'No print is running' : print.state === 'paused' ? 'The print is already paused'
            : print.state === 'finishing' ? 'The print is finishing' : null),
        resume: link ?? (!print ? 'No print is running' : print.state !== 'paused' ? 'The print is not paused' : null),
        cancel: link ?? (!print ? 'No print is running' : null),
    };
}

// --- Jogging ------------------------------------------------------------------------------------------------------

export type JogButton = 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-';

export const JOG_STEPS = [0.1, 1, 10, 100] as const;

export interface JogRequest {
    axis: 'x' | 'y' | 'z';
    distance: number;
    feed: number;
}

/** The request a pad button sends: the step along its axis and sign, at the XY or Z feed. */
export function jogRequest(button: JogButton, step: number, feeds: { xy: number; z: number }): JogRequest {
    const axis = button[0] as JogRequest['axis'];
    const sign = button[1] === '-' ? -1 : 1;
    return { axis, distance: sign * step, feed: axis === 'z' ? feeds.z : feeds.xy };
}

/**
 * The pad button a key stands for: arrows move X and Y as the plate is drawn (up is +Y, away from the front),
 * Page Up and Page Down move Z. Null for any other key.
 */
export function jogKey(key: string): JogButton | null {
    switch (key) {
        case 'ArrowRight': return 'x+';
        case 'ArrowLeft': return 'x-';
        case 'ArrowUp': return 'y+';
        case 'ArrowDown': return 'y-';
        case 'PageUp': return 'z+';
        case 'PageDown': return 'z-';
        default: return null;
    }
}

// --- Temperature chart --------------------------------------------------------------------------------------------

export interface TemperatureSample {
    at: number;
    nozzle: number | null;
    nozzleTarget: number | null;
    bed: number | null;
    bedTarget: number | null;
}

/** How far back the chart reaches. */
export const CHART_WINDOW_MS = 5 * 60_000;
const CHART_MAX_SAMPLES = 600;

/** The samples with a new one added and those older than the window (or past the cap) left out. */
export function addSample(samples: TemperatureSample[], sample: TemperatureSample, windowMs = CHART_WINDOW_MS): TemperatureSample[] {
    const from = sample.at - windowMs;
    const kept = samples.filter((s) => s.at >= from && s.at <= sample.at);
    kept.push(sample);
    return kept.length > CHART_MAX_SAMPLES ? kept.slice(kept.length - CHART_MAX_SAMPLES) : kept;
}

/** A sample of the state's temperatures; null when the printer is not connected or has said nothing yet. */
export function sampleOf(state: PrinterState, at: number): TemperatureSample | null {
    if (state.link !== 'connected' || (state.nozzle.current === null && state.bed.current === null)) {
        return null;
    }
    return { at, nozzle: state.nozzle.current, nozzleTarget: state.nozzle.target, bed: state.bed.current, bedTarget: state.bed.target };
}

/** The top of the chart's scale: the highest value or target shown, rounded up to 50 °C, at least 50. */
export function chartTop(samples: TemperatureSample[], key: 'nozzle' | 'bed'): number {
    let top = 0;
    for (const s of samples) {
        top = Math.max(top, s[key] ?? 0, s[`${key}Target`] ?? 0);
    }
    return Math.max(50, Math.ceil(top / 50) * 50);
}

/** An SVG polyline's points for one series over the window ending at `now`, in a width x height box. */
export function chartPoints(samples: TemperatureSample[], pick: (s: TemperatureSample) => number | null, now: number, top: number,
    width: number, height: number, windowMs = CHART_WINDOW_MS): string {
    const points: string[] = [];
    for (const s of samples) {
        const v = pick(s);
        if (v === null) {
            continue;
        }
        const x = width - ((now - s.at) / windowMs) * width;
        const y = height - (Math.min(Math.max(v, 0), top) / top) * height;
        points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return points.join(' ');
}

// --- Console history ----------------------------------------------------------------------------------------------

export const HISTORY_MAX = 50;

/** The history with a sent line added last; a repeat of the last line is not added again. */
export function pushHistory(history: string[], line: string): string[] {
    const text = line.trim();
    if (!text || history[history.length - 1] === text) {
        return history;
    }
    const next = [...history, text];
    return next.length > HISTORY_MAX ? next.slice(next.length - HISTORY_MAX) : next;
}

/**
 * Arrow up (-1) or down (+1) through the history. `index` is the place shown now, `history.length` for the line being
 * typed. Answers the new place and the text to show (`draft` back at the end).
 */
export function stepHistory(history: string[], index: number, direction: -1 | 1, draft: string): { index: number; text: string } {
    const next = Math.min(Math.max(index + direction, 0), history.length);
    return { index: next, text: next === history.length ? draft : history[next] };
}

// --- Numbers typed ------------------------------------------------------------------------------------------------

/** A number typed (a comma as the decimal point too), or null. */
export function typedValue(text: string): number | null {
    const t = text.trim().replace(',', '.');
    if (!t) {
        return null;
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
}
