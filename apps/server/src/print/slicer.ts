// A slicing program run on this computer. PrusaSlicer is the one there is (prusaSlicer.ts); another can be added
// beside it by implementing this.

import type { OptionCatalogue, PrintOverrides } from '@jarvis/core/print';

export interface SliceRequest {
    /**
     * The parts as binary STL (mm, Z up, their own frame), each printed once per transform: the 3MF build item
     * transform (plate.ts threeMfTransform) putting that copy where it stands on the bed, printer coordinates.
     */
    parts: { name: string; stl: Uint8Array; transforms: number[][] }[];
    /** A copy stands above the bed (on supports): the slicer must not drop it. */
    lifted?: boolean;
    /** An empty folder of the caller's for the slicer's input files; the caller removes it. */
    workDir: string;
    /** The three profile files. */
    printer: string;
    process: string;
    filament: string;
    overrides: PrintOverrides;
    /** The g-code file to write. */
    output: string;
    onProgress?: (percent: number, text: string) => void;
    signal?: AbortSignal;
    /** Default 10 minutes. */
    timeoutMs?: number;
}

export interface SliceOutput {
    file: string;
    /** What the slicer warned of, in its own words. */
    warnings: string[];
}

/** Where the program was found: the path set in Options, JARVIS_PRUSA_SLICER, PATH, or the copy unpacked for the studio. */
export type SlicerSource = 'setting' | 'environment' | 'path' | 'unpacked';

export interface FoundSlicer {
    path: string;
    version: string;
    source?: SlicerSource;
}

export interface SlicerLocation {
    path: string | null;
    /** Where it was looked for last (the setting or the environment when either is set), null when nowhere had it. */
    source: SlicerSource | null;
    /** Why the program set (in Options or the environment) cannot be used. */
    error?: string;
}

/** A program tried without saving it: what it is, or why it is not the slicer. */
export interface SlicerCheck {
    found: { path: string; version: string } | null;
    error?: string;
}

export interface Slicer {
    id: string;
    name: string;
    /** How the owner installs it, for the message when it is not found. */
    install: string;
    find(): FoundSlicer | null;
    /** Where it is looked for, and why a set path cannot be used. */
    where?(): SlicerLocation;
    /** Tries a program without saving it. */
    check?(path: string): Promise<SlicerCheck>;
    /** Every setting the program offers (null when it is not found); throws when it cannot be read. */
    catalogue?(): OptionCatalogue | null;
    slice(request: SliceRequest): Promise<SliceOutput>;
}
