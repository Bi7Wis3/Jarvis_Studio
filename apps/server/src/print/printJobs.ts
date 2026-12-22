// The open project's 3D print: its job (profiles, plate, overrides) is saved with the project, so Undo covers it.
// Slicing turns the plate's parts into STL, lets the slicer write its input into a temporary folder and run, keeps
// the g-code in the exports folder and the last result (totals and the packed layers for the preview) in memory, per
// project.

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Part, Project } from '@jarvis/core';
import {
    iniValueProblem, newPrintJob, overrideProblem, packLayers, parseGcode, printJobProblem, PROFILE_KINDS, resolveLayout, type PrinterProfile, type PrintJob,
    type PrintProfileKind, type SliceResult,
} from '@jarvis/core/print';
import { exportStl } from '../exportStl.js';
import type { MeshService } from '../meshes.js';
import { EXPORTS_DIR } from '../paths.js';
import { slug, type ProjectStore } from '../store.js';
import type { AnyTool } from '../tools.js';
import type { PrintProfileStore } from './profileStore.js';
import type { FoundSlicer, Slicer } from './slicer.js';

const n = z.number().finite();
const overrides = z.object({
    layerHeight: n.positive().optional(), infill: n.min(0).max(100).optional(), supports: z.boolean().optional(), brim: n.min(0).optional(),
    more: z.record(z.string(), z.string()).optional(),
}).strict();
const jobSchema = z.object({
    printer: z.string(), process: z.string(), filament: z.string(),
    plate: z.array(z.object({ partId: z.string().min(1), copies: n.int().min(1).max(1000) }).strict()),
    overrides,
}).strict();

/** A change to the job: keys left out stay; an override set to null goes back to the profile's value. */
export interface PrintJobChange {
    printer?: string;
    process?: string;
    filament?: string;
    plate?: { partId: string; copies: number }[];
    overrides?: { [K in Exclude<keyof PrintJob['overrides'], 'more'>]?: PrintJob['overrides'][K] | null } & {
        /** Other settings: a key set to null goes back to the profile's value; keys left out stay. */
        more?: Record<string, string | number | boolean | null> | null;
    };
}

export interface SliceProgress {
    percent: number;
    text: string;
    startedAt: number;
}

/** The last slice of a project: its totals and the layers packed for the preview. */
interface Kept {
    result: SliceResult;
    layers: Uint8Array;
}

/** Size of the box around an STL's triangles. */
export function stlSize(stl: Buffer): [number, number, number] {
    const count = stl.readUInt32LE(80);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let t = 0; t < count; t++) {
        const at = 84 + t * 50 + 12;
        for (let k = 0; k < 9; k++) {
            const v = stl.readFloatLE(at + k * 4);
            min[k % 3] = Math.min(min[k % 3], v);
            max[k % 3] = Math.max(max[k % 3], v);
        }
    }
    return count ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]] : [0, 0, 0];
}

// The everyday choices a new job starts on, where there are such profiles.
const STARTING: Partial<Record<PrintProfileKind, RegExp>> = { process: /standard/i, filament: /^pla\b/i };

const mm = (v: number) => String(Number(v.toFixed(2)));
const size = (s: readonly number[]) => s.map(mm).join(' x ');

function stamp(at: Date): string {
    const p = (v: number) => String(v).padStart(2, '0');
    return `${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`;
}

export class PrintJobs {
    private running: { controller: AbortController; progress: SliceProgress } | null = null;
    private readonly kept = new Map<string, Kept>();

    constructor(private store: ProjectStore, private meshes: MeshService, readonly profiles: PrintProfileStore, readonly slicer: Slicer,
        readonly exportsDir = EXPORTS_DIR) { }

    /** The project's job; until one is saved, an everyday profile of each kind (else the first) and an empty plate. */
    job(): PrintJob {
        const saved = this.store.get().printJob;
        if (saved) {
            return saved;
        }
        const job = newPrintJob();
        for (const kind of PROFILE_KINDS) {
            const names = this.profiles.names(kind);
            job[kind] = names.find((name) => STARTING[kind]?.test(name)) ?? names[0] ?? '';
        }
        return job;
    }

    save(change: PrintJobChange): PrintJob {
        const base = this.job();
        const merged: Record<string, unknown> = { ...base.overrides };
        const { more, ...typed } = change.overrides ?? {};
        for (const [key, value] of Object.entries(typed)) {
            if (value === null || value === undefined) {
                delete merged[key];
            } else {
                merged[key] = value;
            }
        }
        if (more !== undefined) {
            merged.more = this.mergedMore(base.overrides.more ?? {}, more);
            if (!Object.keys(merged.more as object).length) {
                delete merged.more;
            }
        }
        const parsed = jobSchema.safeParse({
            printer: change.printer ?? base.printer, process: change.process ?? base.process, filament: change.filament ?? base.filament,
            plate: change.plate ?? base.plate, overrides: merged,
        });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new Error(`The print job is not right: ${issue.path.join(' ')} ${issue.message}`);
        }
        const job = parsed.data as PrintJob;
        const problem = printJobProblem(job);
        if (problem) {
            throw new Error(problem);
        }
        const parts = this.store.get().parts;
        const missing = job.plate.find((p) => !parts.some((part) => part.id === p.partId));
        if (missing) {
            throw new Error(`There is no part ${missing.partId} in the project`);
        }
        this.store.mutate((draft) => {
            draft.printJob = job;
        });
        return job;
    }

    /** The other per-print settings with a change applied, each checked against the slicer's catalogue. */
    private mergedMore(base: Record<string, string>, change: Record<string, string | number | boolean | null> | null): Record<string, string> {
        if (change === null) {
            return {};
        }
        if (typeof change !== 'object' || Array.isArray(change)) {
            throw new Error('Give the other settings as more: { key: value }');
        }
        const out = { ...base };
        const catalogue = this.slicer.catalogue?.() ?? null;
        const kindOf = catalogue ? resolveLayout(catalogue).kindOf : {};
        for (const [key, raw] of Object.entries(change)) {
            if (raw === null || raw === undefined) {
                delete out[key];
                continue;
            }
            const value = typeof raw === 'boolean' ? (raw ? '1' : '0') : String(raw);
            // Without the slicer the setting cannot be checked beyond its form; nothing can be sliced then anyway.
            const problem = catalogue ? overrideProblem(key, value, catalogue, kindOf) : iniValueProblem(key, value);
            if (problem) {
                throw new Error(problem);
            }
            out[key] = value;
        }
        return out;
    }

    /** A profile renamed: the open project's job follows it. */
    renamed(kind: PrintProfileKind, from: string, to: string): void {
        const saved = this.store.get().printJob;
        if (saved && saved[kind] === from) {
            this.store.mutate((draft) => {
                draft.printJob = { ...saved, [kind]: to };
            });
        }
    }

    progress = (): SliceProgress | null => this.running?.progress ?? null;

    /** Stops a slice that is running; false when none is. */
    cancel(): boolean {
        if (!this.running) {
            return false;
        }
        this.running.controller.abort();
        return true;
    }

    private key = (): string => slug(this.store.get().name);

    last = (): SliceResult | null => this.kept.get(this.key())?.result ?? null;

    layers = (): Uint8Array | null => this.kept.get(this.key())?.layers ?? null;

    /** The slicer, or a plain refusal saying how to install it. */
    found(): FoundSlicer {
        const found = this.slicer.find();
        if (!found) {
            throw new Error(`${this.slicer.name} was not found on this computer. Install it with: ${this.slicer.install}`);
        }
        return found;
    }

    async slice(): Promise<SliceResult> {
        if (this.running) {
            throw new Error('A slice is already running: wait for it or cancel it');
        }
        const job = this.job();
        this.found();
        const files = {} as Record<PrintProfileKind, string>;
        for (const kind of PROFILE_KINDS) {
            if (!job[kind]) {
                throw new Error(`Choose a ${kind} profile`);
            }
            files[kind] = this.profiles.file(kind, job[kind]);
        }
        const printer = this.profiles.read('printer', job.printer).profile as PrinterProfile;
        if (!job.plate.length) {
            throw new Error('The plate is empty: add the parts to print');
        }
        const project = this.store.get();
        const parts = job.plate.map((item) => {
            const part = project.parts.find((p) => p.id === item.partId);
            if (!part) {
                throw new Error(`A part on the plate (${item.partId}) is no longer in the project`);
            }
            return { part, copies: item.copies };
        });
        const controller = new AbortController();
        const running = { controller, progress: { percent: 0, text: 'Preparing the parts', startedAt: Date.now() } };
        this.running = running;
        const temp = mkdtempSync(join(tmpdir(), 'jarvis-print-'));
        try {
            // Exports are meshed at fine, whatever the view uses.
            await this.meshes.ready(project, 'fine', parts.map((p) => p.part.id));
            const warnings: string[] = [];
            const models = parts.map(({ part, copies }) => {
                const mesh = this.meshes.meshFor(part, project, 'fine');
                if (!mesh) {
                    warnings.push(`"${part.name}" had no CAD solid: its preview shape was printed`);
                }
                // Each part in its own frame, as designed: its up is the printer's up.
                const stl = exportStl(project, (p: Part) => this.meshes.meshFor(p, project, 'fine'), [part.id], { ownFrame: true });
                const extent = stlSize(stl);
                if (extent[0] > printer.bed[0] || extent[1] > printer.bed[1] || extent[2] > printer.bed[2]) {
                    throw new Error(`"${part.name}" is ${size(extent)} mm, larger than the bed of ${printer.name} (${size(printer.bed)} mm)`);
                }
                if (!extent.some((v) => v > 0)) {
                    throw new Error(`"${part.name}" has no solid to print`);
                }
                return { name: part.name, stl, copies };
            });
            if (controller.signal.aborted) {
                throw new Error('Slicing was cancelled');
            }
            mkdirSync(this.exportsDir, { recursive: true });
            const at = new Date();
            const name = `${slug(project.name)}-${stamp(at)}.gcode`;
            const output = join(this.exportsDir, name);
            rmSync(output, { force: true });
            running.progress = { ...running.progress, text: 'Slicing' };
            const out = await this.slicer.slice({
                parts: models, workDir: temp, printer: files.printer, process: files.process, filament: files.filament, overrides: job.overrides,
                center: [printer.bedOrigin[0] + printer.bed[0] / 2, printer.bedOrigin[1] + printer.bed[1] / 2], output,
                signal: controller.signal,
                onProgress: (percent, text) => {
                    running.progress = { ...running.progress, percent, text };
                },
            });
            running.progress = { ...running.progress, percent: 95, text: 'Reading the g-code' };
            const parsed = parseGcode(readFileSync(out.file, 'utf8'));
            const { layers, ...stats } = parsed;
            if (!layers.length) {
                warnings.push('The g-code lays down no plastic');
            }
            const result: SliceResult = { ...stats, file: name, warnings: [...warnings, ...out.warnings], at: at.getTime() };
            this.kept.set(slug(project.name), { result, layers: packLayers(layers) });
            return result;
        } finally {
            this.running = null;
            rmSync(temp, { recursive: true, force: true });
        }
    }

    /** A g-code file this studio wrote, by name; null when there is none. */
    gcodePath(file: string): string | null {
        return /^[a-z0-9-]+\.gcode$/.test(file) ? join(this.exportsDir, file) : null;
    }
}

const describeJob = (jobs: PrintJobs, project: Project): string => {
    const job = jobs.job();
    const o = job.overrides;
    const names = jobs.profiles.list();
    const plate = job.plate.map((p) => `${project.parts.find((part) => part.id === p.partId)?.name ?? '(missing part)'} (id ${p.partId}) x${p.copies}`);
    const changed = [
        o.layerHeight !== undefined ? `layer height ${o.layerHeight} mm` : '', o.infill !== undefined ? `infill ${o.infill}%` : '',
        o.supports !== undefined ? `supports ${o.supports ? 'on' : 'off'}` : '', o.brim !== undefined ? `brim ${o.brim} mm` : '',
        ...Object.entries(o.more ?? {}).map(([key, value]) => `${key} = ${value}`),
    ].filter(Boolean);
    const last = jobs.last();
    return [
        `Printer: ${job.printer || '(none)'}; process: ${job.process || '(none)'}; filament: ${job.filament || '(none)'}`,
        `Plate: ${plate.join(', ') || 'empty'}`,
        `Overrides: ${changed.join(', ') || 'none (the process profile\'s values)'}`,
        ...PROFILE_KINDS.map((kind) => `${kind} profiles: ${names[kind].map((p) => p.name).join(', ') || 'none'}`),
        ...(last ? [`Last slice: ${describeResult(last)}`] : []),
    ].join('\n');
};

function describeResult(r: SliceResult): string {
    const h = Math.floor(r.printTime / 3600);
    const m = Math.round((r.printTime % 3600) / 60);
    return `${r.file}, ${h ? `${h} h ` : ''}${m} min, ${r.layerCount} layers, ${r.filamentMm.toFixed(0)} mm of filament (${r.filamentG.toFixed(1)} g, cost ${r.filamentCost.toFixed(2)})`
        + (r.warnings.length ? `. Warnings: ${r.warnings.join('; ')}` : '');
}

export function printJobTools(jobs: PrintJobs, store: ProjectStore): AnyTool[] {
    return [
        {
            name: 'print_job',
            description: 'Gets or sets the 3D print (FDM) job of the open project: the printer, process and filament profiles (by name; the '
                + 'answer lists the profiles there are), the plate (parts to print, each [{partId, copies}]; replaces the whole plate), and '
                + 'overrides of the process profile for this print: layerHeight (mm), infill (percent 0 to 100), supports (true/false), '
                + 'brim (width in mm, 0 for none); more: any other print-settings or filament setting by its PrusaSlicer key, value as in its '
                + '.ini file ({"support_material_style": "organic", "perimeters": "5"}). null takes an override (or one key of more) away. '
                + 'Parts print in their own frame, their up being the printer\'s up. '
                + 'With no arguments it only answers the job.',
            schema: {
                printer: z.string().optional(), process: z.string().optional(), filament: z.string().optional(),
                plate: z.array(z.object({ partId: z.string(), copies: z.number().int().min(1) })).optional(),
                overrides: z.object({
                    layerHeight: z.number().nullish(), infill: z.number().nullish(), supports: z.boolean().nullish(), brim: z.number().nullish(),
                    more: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullish(),
                }).optional(),
            },
            run: (args: PrintJobChange) => {
                if (Object.values(args).some((v) => v !== undefined)) {
                    jobs.save(args);
                }
                return describeJob(jobs, store.get());
            },
        },
        {
            name: 'print_slice',
            description: 'Slices the open project\'s print job with the slicer on this computer (PrusaSlicer) and writes the g-code into the exports '
                + 'folder. Answers the print time, filament and layer count; the user sees the layers in the Print workspace. Nothing is sent to a printer.',
            schema: {},
            run: async () => ({ text: describeResult(await jobs.slice()) }),
        },
    ];
}
