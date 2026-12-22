// A slicing program run on this computer. PrusaSlicer is the one there is (prusaSlicer.ts); another can be added
// beside it by implementing this.

import type { OptionCatalogue, PrintOverrides } from '@jarvis/core/print';

export interface SliceRequest {
    /** The parts as binary STL (mm, Z up), each printed `copies` times; the slicer arranges them on the bed. */
    parts: { name: string; stl: Uint8Array; copies: number }[];
    /** An empty folder of the caller's for the slicer's input files; the caller removes it. */
    workDir: string;
    /** The three profile files. */
    printer: string;
    process: string;
    filament: string;
    overrides: PrintOverrides;
    /** Where the middle of the arranged parts goes, printer coordinates. */
    center: [number, number];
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

export interface FoundSlicer {
    path: string;
    version: string;
}

export interface Slicer {
    id: string;
    name: string;
    /** How the owner installs it, for the message when it is not found. */
    install: string;
    find(): FoundSlicer | null;
    /** Every setting the program offers (null when it is not found); throws when it cannot be read. */
    catalogue?(): OptionCatalogue | null;
    slice(request: SliceRequest): Promise<SliceOutput>;
}
