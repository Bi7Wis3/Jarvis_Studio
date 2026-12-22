// A 3D print (FDM) of the project's parts: the printer, process and filament profiles chosen, the parts on the plate,
// and the few settings changed for this print only. Lengths are millimetres. The slicer itself runs on the server.

import { instanceProblem, type PlateInstance } from './plate';

export const PROFILE_KINDS = ['printer', 'process', 'filament'] as const;
export type PrintProfileKind = (typeof PROFILE_KINDS)[number];

/**
 * A part on the plate, how many of it, and where each copy stands (plate.ts). Copies without a place (old jobs, or
 * the assistant's `{ partId, copies }`) are placed when the plate is next used.
 */
export interface PlateItem {
    partId: string;
    copies: number;
    /** One per copy, at most `copies`. */
    instances?: PlateInstance[];
}

/** Settings of this print that replace the process profile's; absent keys keep the profile's value. */
export interface PrintOverrides {
    layerHeight?: number;
    /** Infill density in percent, 0 to 100. */
    infill?: number;
    supports?: boolean;
    /** Brim width in mm, 0 for none. */
    brim?: number;
    /** Any other print or filament setting for this print: slicer key to value in .ini form ("support_material_style": "organic"). */
    more?: Record<string, string>;
}

export interface PrintJob {
    /** Profile names (their file names without .ini); empty until chosen. */
    printer: string;
    process: string;
    filament: string;
    plate: PlateItem[];
    overrides: PrintOverrides;
}

export const newPrintJob = (): PrintJob => ({ printer: '', process: '', filament: '', plate: [], overrides: {} });

export interface PrinterProfile {
    kind: 'printer';
    name: string;
    /** Printable size X, Y and height Z. */
    bed: [number, number, number];
    /** The bed's lowest X and Y corner (usually 0, 0). */
    bedOrigin: [number, number];
    nozzle: number;
}

export interface ProcessProfile {
    kind: 'process';
    name: string;
    layerHeight: number;
    firstLayerHeight: number;
    /** Percent. */
    infill: number;
    supports: boolean;
    brim: number;
}

export interface FilamentProfile {
    kind: 'filament';
    name: string;
    type: string;
    nozzleTemperature: number;
    bedTemperature: number;
    diameter: number;
}

/** What the print workspace shows of a profile. */
export type PrintProfile = PrinterProfile | ProcessProfile | FilamentProfile;

export interface SliceStats {
    /** Seconds, the slicer's estimate (normal mode). */
    printTime: number;
    filamentMm: number;
    filamentG: number;
    filamentCost: number;
    layerCount: number;
}

export interface SliceResult extends SliceStats {
    /** The g-code file in the exports folder. */
    file: string;
    warnings: string[];
    /** When it was sliced, ms since 1970. */
    at: number;
}

// PrusaSlicer's own defaults, for keys a profile leaves out.
const DEFAULTS: Record<string, string> = {
    bed_shape: '0x0,200x0,200x200,0x200', max_print_height: '200', nozzle_diameter: '0.4',
    layer_height: '0.3', first_layer_height: '0.35', fill_density: '20%', support_material: '0', brim_width: '0',
    filament_type: 'PLA', temperature: '200', bed_temperature: '0', filament_diameter: '1.75',
};

const value = (values: Record<string, string>, key: string): string => values[key] ?? DEFAULTS[key] ?? '';

/** A number setting; of a list (one value per extruder) the first. */
export function iniNumber(values: Record<string, string>, key: string): number {
    const first = value(values, key).split(/[,;]/)[0].trim().replace(/%$/, '');
    const n = Number(first);
    return Number.isFinite(n) ? n : NaN;
}

/** The bed's box from bed_shape ("0x0,400x0,400x400,0x400"). */
export function bedBox(values: Record<string, string>): { min: [number, number]; max: [number, number] } {
    const points = value(values, 'bed_shape').split(',').map((p) => p.split('x').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
    if (!points.length) {
        return { min: [0, 0], max: [200, 200] };
    }
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
}

export function profileSummary(kind: PrintProfileKind, name: string, values: Record<string, string>): PrintProfile {
    if (kind === 'printer') {
        const box = bedBox(values);
        return {
            kind, name, bed: [box.max[0] - box.min[0], box.max[1] - box.min[1], iniNumber(values, 'max_print_height')],
            bedOrigin: box.min, nozzle: iniNumber(values, 'nozzle_diameter'),
        };
    }
    if (kind === 'process') {
        // A first layer height in percent is of the layer height.
        const layerHeight = iniNumber(values, 'layer_height');
        const first = value(values, 'first_layer_height');
        const firstLayerHeight = first.trim().endsWith('%') ? layerHeight * iniNumber(values, 'first_layer_height') / 100 : iniNumber(values, 'first_layer_height');
        return {
            kind, name, layerHeight, firstLayerHeight, infill: iniNumber(values, 'fill_density'),
            supports: value(values, 'support_material') === '1', brim: iniNumber(values, 'brim_width'),
        };
    }
    return {
        kind, name, type: value(values, 'filament_type').split(';')[0], nozzleTemperature: iniNumber(values, 'temperature'),
        bedTemperature: iniNumber(values, 'bed_temperature'), diameter: iniNumber(values, 'filament_diameter'),
    };
}

/** What is wrong with a job's own values, in plain words, or null. */
export function printJobProblem(job: PrintJob): string | null {
    const o = job.overrides;
    if (o.layerHeight !== undefined && !(o.layerHeight > 0)) {
        return 'The layer height must be more than 0';
    }
    if (o.infill !== undefined && !(o.infill >= 0 && o.infill <= 100)) {
        return 'The infill must be from 0 to 100 %';
    }
    if (o.brim !== undefined && !(o.brim >= 0)) {
        return 'The brim width cannot be less than 0';
    }
    if (job.plate.some((p) => !Number.isInteger(p.copies) || p.copies < 1)) {
        return 'Each part on the plate needs at least one copy';
    }
    if (new Set(job.plate.map((p) => p.partId)).size !== job.plate.length) {
        return 'A part is on the plate twice: give it more copies instead';
    }
    for (const item of job.plate) {
        if ((item.instances?.length ?? 0) > item.copies) {
            return 'A part on the plate has more placed copies than copies';
        }
        for (const instance of item.instances ?? []) {
            const problem = instanceProblem(instance);
            if (problem) {
                return problem;
            }
        }
    }
    return null;
}

/** "1d 2h 3m 4s" (PrusaSlicer's time estimate) in seconds. */
export function parseDuration(text: string): number {
    let seconds = 0;
    const units: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/g)) {
        seconds += Number(m[1]) * units[m[2]];
    }
    return seconds;
}
