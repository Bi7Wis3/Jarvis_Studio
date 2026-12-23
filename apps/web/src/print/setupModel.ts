// Options > Printing without the browser: what GET /api/print/setup answers, the slicer line, a printer's defaults in
// the settings, and the facts of a new printer as typed.

import {
    FIRMWARES, newPrinterProblem, type BedOrigin, type FilamentProfile, type Firmware, type NewPrinter, type PrinterConnection, type PrinterProfile,
    type ProcessProfile,
} from '@jarvis/core/print';
import type { PrinterDefaults, PrintingSettings } from '@jarvis/core/settings';

export type SlicerSource = 'setting' | 'environment' | 'path' | 'unpacked';

/** What GET /api/print/setup answers. */
export interface PrintSetupState {
    slicer: { id: string; name: string; path: string; version: string; source: SlicerSource | null } | null;
    slicerProblem: string | null;
    install: string;
    /** Where the studio's own unpacked copy would be. */
    unpacked: string;
    profiles: { printer: PrinterProfile[]; process: ProcessProfile[]; filament: FilamentProfile[] };
    connections: PrinterConnection[];
    output: { folder: string; exportsFolder: string; problem: string | null };
    printing: PrintingSettings;
}

const WHERE: Record<SlicerSource, string> = {
    setting: 'at the path set below',
    environment: 'through JARVIS_PRUSA_SLICER',
    path: 'on PATH',
    unpacked: 'as the unpacked copy',
};

/** The slicer in use in one line: "PrusaSlicer 2.9.2, found on PATH", or why there is none. */
export function slicerLine(s: Pick<PrintSetupState, 'slicer' | 'slicerProblem'>): { text: string; ok: boolean } {
    if (s.slicer) {
        return { text: `${s.slicer.name} ${s.slicer.version}, found ${s.slicer.source ? WHERE[s.slicer.source] : `at ${s.slicer.path}`}`, ok: true };
    }
    return { text: s.slicerProblem ?? 'PrusaSlicer was not found on this computer', ok: false };
}

const mm = (v: number): string => (Number.isFinite(v) ? String(Number(v.toFixed(4))) : '?');

export const bedText = (p: PrinterProfile): string => `${mm(p.bed[0])} x ${mm(p.bed[1])} x ${mm(p.bed[2])} mm`;

export const NO_DEFAULTS: PrinterDefaults = { process: '', filament: '', connection: '' };

/** A printer's defaults with a change; an entry that sets nothing is left out. */
export function withPrinterDefaults(p: PrintingSettings, printer: string, change: Partial<PrinterDefaults>): PrintingSettings {
    const next = { ...NO_DEFAULTS, ...p.printers[printer], ...change };
    const printers = { ...p.printers };
    if (next.process || next.filament || next.connection) {
        printers[printer] = next;
    } else {
        delete printers[printer];
    }
    return { ...p, printers };
}

/** A full path, or '' (the setting then finds or uses the default). */
export const fullPath = (path: string): boolean => path === '' || /^(\/|[A-Za-z]:[\\/])/.test(path);

/** The new printer form as typed: text for numbers, so any precision can be typed. */
export interface NewPrinterForm {
    name: string;
    x: string;
    y: string;
    z: string;
    origin: BedOrigin;
    nozzle: string;
    firmware: Firmware;
    heatedBed: boolean;
    bowden: boolean;
}

export const NEW_PRINTER_FORM: NewPrinterForm = {
    name: '', x: '220', y: '220', z: '250', origin: 'front-left', nozzle: '0.4', firmware: 'marlin2', heatedBed: true, bowden: false,
};

/** A number as typed (a comma taken for the decimal point), or null. */
export function typed(text: string): number | null {
    const clean = text.trim().replace(',', '.');
    if (!clean) {
        return null;
    }
    const n = Number(clean);
    return Number.isFinite(n) ? n : null;
}

/** The facts the form gives, or the reason they cannot make a printer. */
export function newPrinterOf(form: NewPrinterForm, taken: string[]): { printer: NewPrinter } | { problem: string } {
    const name = form.name.trim();
    if (!name) {
        return { problem: 'Give the printer a name' };
    }
    if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) {
        return { problem: `There is already a printer called "${name}"` };
    }
    const [x, y, z, nozzle] = [form.x, form.y, form.z, form.nozzle].map(typed);
    if (x === null || y === null || z === null) {
        return { problem: 'Give the bed size as numbers in mm' };
    }
    if (nozzle === null) {
        return { problem: 'Give the nozzle diameter as a number in mm' };
    }
    if (!FIRMWARES.includes(form.firmware)) {
        return { problem: 'Choose the firmware' };
    }
    const printer: NewPrinter = { name, bed: [x, y, z], origin: form.origin, nozzle, firmware: form.firmware, heatedBed: form.heatedBed, bowden: form.bowden };
    const problem = newPrinterProblem(printer);
    return problem ? { problem } : { printer };
}

/** The connection a printer offers, if it is still saved. */
export function printerConnection(p: PrintingSettings, printer: string, connections: PrinterConnection[]): PrinterConnection | null {
    const id = p.printers[printer]?.connection;
    return id ? connections.find((c) => c.id === id) ?? null : null;
}
