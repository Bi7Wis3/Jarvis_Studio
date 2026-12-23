// The open project's 3D print: its job (profiles, plate, overrides) is saved with the project, so Undo covers it.
// The plate says where every copy stands on the bed (core plate.ts); copies without a place yet are placed when the
// plate is next used. Slicing turns the plate's parts into STL, lets the slicer write its input (each copy where it
// stands) into a temporary folder and run, keeps
// the g-code in the exports folder and the last result (totals and the packed layers for the preview) in memory, per
// project.

import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Part, Project } from '@jarvis/core';
import { DEFAULT_SETTINGS, type PrintingSettings } from '@jarvis/core/settings';
import {
    arrangePlate, checkPlate, DEFAULT_GAP, footprintHull, iniValueProblem, newPrintJob, overrideProblem, packLayers, parseGcode, placedBox, placedHull,
    placementOf, placePlate, PlateError, printJobProblem, PROFILE_KINDS, resolveLayout, threeMfTransform, turnedExtent, type BedVolume, type Extent,
    type PlateItem, type PrinterProfile, type PrintJob, type PrintProfileKind, type ProcessProfile, type Quat, type SliceResult,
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
const instance = z.object({ x: n, y: n, rotation: z.tuple([n, n, n, n]), lift: n.min(0).optional() }).strict();
const jobSchema = z.object({
    printer: z.string(), process: z.string(), filament: z.string(),
    plate: z.array(z.object({ partId: z.string().min(1), copies: n.int().min(1).max(1000), instances: z.array(instance).optional() }).strict()),
    overrides,
}).strict();

/** A change to the job: keys left out stay; an override set to null goes back to the profile's value. */
export interface PrintJobChange {
    printer?: string;
    process?: string;
    filament?: string;
    /** The whole plate; copies without instances (or fewer instances than copies) are placed by the server. */
    plate?: PlateItem[];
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

/** The last slice of a project: its totals, the layers packed for the preview, and the folder its g-code went to. */
interface Kept {
    result: SliceResult;
    layers: Uint8Array;
    dir: string;
}

/** The corners of an STL's triangles, x, y, z each (repeated where triangles share them). */
export function stlPoints(stl: Uint8Array): Float32Array {
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const count = view.getUint32(80, true);
    const out = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) {
        for (let k = 0; k < 9; k++) {
            out[t * 9 + k] = view.getFloat32(84 + t * 50 + 12 + k * 4, true);
        }
    }
    return out;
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

    /** `printing`: Options > Printing (the default printer, each printer's defaults, the g-code folder). */
    constructor(private store: ProjectStore, private meshes: MeshService, readonly profiles: PrintProfileStore, readonly slicer: Slicer,
        readonly exportsDir = EXPORTS_DIR, readonly printing: () => PrintingSettings = () => DEFAULT_SETTINGS.printing) { }

    /**
     * The project's job; until one is saved, the default printer (else the first) with its default print settings and
     * filament (else an everyday profile of each kind, else the first) and an empty plate.
     */
    job(): PrintJob {
        const saved = this.store.get().printJob;
        if (saved) {
            return saved;
        }
        const job = newPrintJob();
        const printers = this.profiles.names('printer');
        const preferred = this.printing().defaultPrinter;
        job.printer = printers.includes(preferred) ? preferred : printers[0] ?? '';
        job.process = this.starting('process', job.printer);
        job.filament = this.starting('filament', job.printer);
        return job;
    }

    /** The profile of a kind a job on this printer starts with: the printer's default when it exists, else an everyday one. */
    starting(kind: 'process' | 'filament', printer: string, names = this.profiles.names(kind)): string {
        const set = printer ? this.printing().printers[printer]?.[kind] : undefined;
        if (set && names.includes(set)) {
            return set;
        }
        return names.find((name) => STARTING[kind]?.test(name)) ?? names[0] ?? '';
    }

    /** Where g-code is written: the folder set in Options > Printing, else the studio's exports folder. */
    outputDir(): string {
        return this.printing().outputFolder || this.exportsDir;
    }

    /** Why g-code cannot be written to the folder set, or null (a folder not there yet is made at the next slice). */
    outputProblem(dir = this.outputDir()): string | null {
        try {
            if (!existsSync(dir)) {
                return null;
            }
            if (!statSync(dir).isDirectory()) {
                return `The g-code folder ${dir} is a file, not a folder`;
            }
            accessSync(dir, constants.W_OK);
            return null;
        } catch {
            return `The g-code folder ${dir} cannot be written to`;
        }
    }

    /** Saves a change as it is (copies may stay unplaced): one step of Undo. */
    save(change: PrintJobChange): PrintJob {
        const job = this.checked(change);
        this.store.mutate((draft) => {
            draft.printJob = job;
        });
        return job;
    }

    /** Saves a change with every copy on the plate placed: one step of Undo. */
    async savePlaced(change: PrintJobChange): Promise<PrintJob> {
        const job = this.checked(change);
        const placed = { ...job, plate: await this.placedPlate(job) };
        this.store.mutate((draft) => {
            draft.printJob = placed;
        });
        return placed;
    }

    /** The job with every copy placed, as the plate shows it; not saved. */
    async placedJob(): Promise<PrintJob> {
        const job = this.job();
        if (job.plate.every((item) => (item.instances?.length ?? 0) === item.copies)) {
            return job;
        }
        return { ...job, plate: await this.placedPlate(job) };
    }

    /** Arranges every copy on the plate afresh (turns kept), `gap` mm apart, and saves it: one step of Undo. */
    async arrange(gap = DEFAULT_GAP): Promise<PrintJob> {
        if (!(gap >= 0) || !Number.isFinite(gap)) {
            throw new Error('The gap between parts must be 0 mm or more');
        }
        const job = this.job();
        if (!job.plate.length) {
            throw new Error('The plate is empty: add the parts to print');
        }
        const shapes = await this.shapes(job.plate.map((p) => p.partId));
        const plate = arrangePlate(job.plate, (id, q) => shapes.extent(id, q), this.bed(job), gap, (id) => shapes.name(id));
        const arranged = { ...job, plate };
        this.store.mutate((draft) => {
            draft.printJob = arranged;
        });
        return arranged;
    }

    /** The printer's printable box (200 mm each way while no printer profile is chosen). */
    private bed(job: PrintJob): BedVolume {
        const printer = job.printer ? this.printerOf(job) : null;
        return printer ? { origin: printer.bedOrigin, size: printer.bed } : { origin: [0, 0], size: [200, 200, 200] };
    }

    private printerOf(job: PrintJob): PrinterProfile | null {
        try {
            return this.profiles.read('printer', job.printer).profile as PrinterProfile;
        } catch {
            return null;
        }
    }

    private async placedPlate(job: PrintJob): Promise<PlateItem[]> {
        if (job.plate.every((item) => (item.instances?.length ?? 0) === item.copies)) {
            return job.plate;
        }
        const shapes = await this.shapes(job.plate.map((p) => p.partId));
        return placePlate(job.plate, (id, q) => shapes.extent(id, q), this.bed(job), DEFAULT_GAP, (id) => shapes.name(id));
    }

    /** The parts as they print (fine mesh, own frame, Z up): STL, and the extent after a turn. */
    private async shapes(partIds: string[]) {
        const project = this.store.get();
        // Exports are meshed at fine, whatever the view uses.
        await this.meshes.ready(project, 'fine', partIds);
        const kept = new Map<string, { part: Part; stl: Buffer; points: Float32Array; fromPreview: boolean }>();
        const get = (id: string) => {
            let shape = kept.get(id);
            if (!shape) {
                const part = project.parts.find((p) => p.id === id);
                if (!part) {
                    throw new Error(`A part on the plate (${id}) is no longer in the project`);
                }
                // Each part in its own frame, as designed: its up is the printer's up until the plate turns it.
                const stl = exportStl(project, (p: Part) => this.meshes.meshFor(p, project, 'fine'), [part.id], { ownFrame: true });
                shape = { part, stl, points: stlPoints(stl), fromPreview: !this.meshes.meshFor(part, project, 'fine') };
                kept.set(id, shape);
            }
            return shape;
        };
        return {
            get,
            name: (id: string) => project.parts.find((p) => p.id === id)?.name ?? id,
            // A part with nothing to print has an empty box at its origin (slicing refuses it plainly).
            extent: (id: string, q: Quat): Extent => (get(id).points.length ? turnedExtent(get(id).points, q) : { min: [0, 0, 0], max: [0, 0, 0] }),
        };
    }

    private checked(change: PrintJobChange): PrintJob {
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
        // Another printer: print settings and filament still at the last printer's defaults go to the new one's.
        const printer = change.printer ?? base.printer;
        const follow = (kind: 'process' | 'filament'): string => {
            if (change[kind] !== undefined) {
                return change[kind];
            }
            return printer !== base.printer && base[kind] === this.starting(kind, base.printer) ? this.starting(kind, printer) : base[kind];
        };
        const parsed = jobSchema.safeParse({
            printer, process: follow('process'), filament: follow('filament'),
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
            const problem = this.slicer.where?.().error;
            throw new Error(problem ?? `${this.slicer.name} was not found on this computer. Install it with: ${this.slicer.install}`);
        }
        return found;
    }

    /** The g-code folder, made if missing; a plain refusal when it cannot be written to. */
    private writableOutput(): string {
        const dir = this.outputDir();
        try {
            mkdirSync(dir, { recursive: true });
        } catch (error) {
            throw new Error(`The g-code folder ${dir} cannot be made (${(error as NodeJS.ErrnoException).code ?? 'error'}): choose another in Options > Printing`);
        }
        const problem = this.outputProblem(dir);
        if (problem) {
            throw new Error(`${problem}: choose another in Options > Printing`);
        }
        return dir;
    }

    async slice(): Promise<SliceResult> {
        if (this.running) {
            throw new Error('A slice is already running: wait for it or cancel it');
        }
        const job = this.job();
        this.found();
        const dir = this.writableOutput();
        const files = {} as Record<PrintProfileKind, string>;
        for (const kind of PROFILE_KINDS) {
            if (!job[kind]) {
                throw new Error(`Choose a ${kind} profile`);
            }
            files[kind] = this.profiles.file(kind, job[kind]);
        }
        const printer = this.profiles.read('printer', job.printer).profile as PrinterProfile;
        const process = this.profiles.read('process', job.process).profile as ProcessProfile;
        if (!job.plate.length) {
            throw new Error('The plate is empty: add the parts to print');
        }
        const project = this.store.get();
        for (const item of job.plate) {
            if (!project.parts.some((p) => p.id === item.partId)) {
                throw new Error(`A part on the plate (${item.partId}) is no longer in the project`);
            }
        }
        const controller = new AbortController();
        const running = { controller, progress: { percent: 0, text: 'Preparing the parts', startedAt: Date.now() } };
        this.running = running;
        const temp = mkdtempSync(join(tmpdir(), 'jarvis-print-'));
        try {
            const shapes = await this.shapes(job.plate.map((p) => p.partId));
            for (const item of job.plate) {
                const { part, stl } = shapes.get(item.partId);
                if (!stlSize(stl).some((v) => v > 0)) {
                    throw new Error(`"${part.name}" has no solid to print`);
                }
            }
            const bed: BedVolume = { origin: printer.bedOrigin, size: printer.bed };
            const plate = placePlate(job.plate, (id, q) => shapes.extent(id, q), bed, DEFAULT_GAP, (id) => shapes.name(id));
            const warnings = plateWarnings(plate, shapes, bed, printer, job.overrides.supports ?? process.supports);
            const models = plate.map((item) => {
                const { part, stl, fromPreview } = shapes.get(item.partId);
                if (fromPreview) {
                    warnings.push(`"${part.name}" had no CAD solid: its preview shape was printed`);
                }
                const transforms = item.instances.map((instance) => threeMfTransform(placementOf(shapes.extent(item.partId, instance.rotation), instance)));
                return { name: part.name, stl, transforms };
            });
            const lifted = plate.some((item) => item.instances.some((i) => (i.lift ?? 0) > 0));
            if (controller.signal.aborted) {
                throw new Error('Slicing was cancelled');
            }
            const at = new Date();
            const name = `${slug(project.name)}-${stamp(at)}.gcode`;
            const output = join(dir, name);
            rmSync(output, { force: true });
            running.progress = { ...running.progress, text: 'Slicing' };
            const out = await this.slicer.slice({
                parts: models, workDir: temp, printer: files.printer, process: files.process, filament: files.filament, overrides: job.overrides,
                lifted, output,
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
            this.kept.set(slug(project.name), { result, layers: packLayers(layers), dir });
            return result;
        } finally {
            this.running = null;
            rmSync(temp, { recursive: true, force: true });
        }
    }

    /**
     * A g-code file this studio wrote, by name: where a kept slice wrote it, else in the g-code folder now set, else in
     * the exports folder; null for a name it never writes.
     */
    gcodePath(file: string): string | null {
        if (!/^[a-z0-9-]+\.gcode$/.test(file)) {
            return null;
        }
        const kept = [...this.kept.values()].find((k) => k.result.file === file);
        if (kept) {
            return join(kept.dir, file);
        }
        const here = join(this.outputDir(), file);
        return existsSync(here) ? here : join(this.exportsDir, file);
    }
}

/**
 * Refuses a plate that cannot print (a copy off the bed, too tall, or lifted without supports) in plain words, and
 * answers the warnings of one that can (copies overlapping).
 */
function plateWarnings(plate: { partId: string; instances: PlateItem['instances'] }[], shapes: { extent: (id: string, q: Quat) => Extent; name: (id: string) => string; get: (id: string) => { points: Float32Array } },
    bed: BedVolume, printer: PrinterProfile, supports: boolean): string[] {
    const named: { name: string; lift: number; box: Extent; hull: [number, number][] }[] = [];
    for (const item of plate) {
        (item.instances ?? []).forEach((instance, k) => {
            const turned = shapes.extent(item.partId, instance.rotation);
            named.push({
                name: `${shapes.name(item.partId)} ${k + 1}`, lift: instance.lift ?? 0, box: placedBox(turned, instance),
                hull: placedHull(footprintHull(shapes.get(item.partId).points, instance.rotation), turned, instance),
            });
        });
    }
    const check = checkPlate(named, bed);
    const list = (indexes: number[]) => indexes.map((i) => `"${named[i].name}"`).join(', ');
    if (check.outside.length) {
        throw new PlateError(`${list(check.outside)} ${check.outside.length > 1 ? 'reach' : 'reaches'} past the bed of ${printer.name} (${size(bed.size.slice(0, 2))} mm): move ${check.outside.length > 1 ? 'them' : 'it'} onto the bed, turn ${check.outside.length > 1 ? 'them' : 'it'} or arrange the plate`);
    }
    if (check.tooTall.length) {
        throw new PlateError(`${list(check.tooTall)} ${check.tooTall.length > 1 ? 'are' : 'is'} taller than ${printer.name} can print (${mm(bed.size[2])} mm): lay ${check.tooTall.length > 1 ? 'them' : 'it'} down or lower the lift`);
    }
    const lifted = named.filter((n) => n.lift > 0);
    if (lifted.length && !supports) {
        throw new PlateError(`${lifted.map((n) => `"${n.name}"`).join(', ')} ${lifted.length > 1 ? 'stand' : 'stands'} above the bed: that prints only on supports. Turn supports on or set the lift to 0`);
    }
    return check.overlaps.map(([a, b]) => `"${named[a].name}" and "${named[b].name}" overlap on the plate`);
}

const describeJob = (jobs: PrintJobs, project: Project, job: PrintJob): string => {
    const o = job.overrides;
    const names = jobs.profiles.list();
    const at = (p: PlateItem) => (p.instances?.length ? ` at ${p.instances.map((i) => `(${mm(i.x)}, ${mm(i.y)}${i.lift ? `, lift ${mm(i.lift)}` : ''})`).join(', ')}` : ' (not placed yet)');
    const plate = job.plate.map((p) => `${project.parts.find((part) => part.id === p.partId)?.name ?? '(missing part)'} (id ${p.partId}) x${p.copies}${at(p)}`);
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
                + 'answer lists the profiles there are), the plate (parts to print, each [{partId, copies, instances?}]; replaces the whole plate; '
                + 'instances, one per copy: {x, y (mm, the middle of the copy\'s footprint on the bed, printer coordinates), rotation (unit '
                + 'quaternion [x, y, z, w] from the part\'s own frame, Z up), lift (mm above the bed, needs supports; default 0)}; copies '
                + 'without instances are placed beside the others, or all arranged when none are placed; arrange: true arranges every copy '
                + 'afresh), and '
                + 'overrides of the process profile for this print: layerHeight (mm), infill (percent 0 to 100), supports (true/false), '
                + 'brim (width in mm, 0 for none); more: any other print-settings or filament setting by its PrusaSlicer key, value as in its '
                + '.ini file ({"support_material_style": "organic", "perimeters": "5"}). null takes an override (or one key of more) away. '
                + 'A part\'s own frame has its design up (Y) as the printer\'s up (Z); each copy rests on the bed after its turn. '
                + 'With no arguments it only answers the job.',
            schema: {
                printer: z.string().optional(), process: z.string().optional(), filament: z.string().optional(),
                plate: z.array(z.object({
                    partId: z.string(), copies: z.number().int().min(1),
                    instances: z.array(z.object({ x: z.number(), y: z.number(), rotation: z.array(z.number()).length(4), lift: z.number().optional() })).optional(),
                })).optional(),
                arrange: z.boolean().optional(),
                overrides: z.object({
                    layerHeight: z.number().nullish(), infill: z.number().nullish(), supports: z.boolean().nullish(), brim: z.number().nullish(),
                    more: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullish(),
                }).optional(),
            },
            run: async ({ arrange, ...args }: PrintJobChange & { arrange?: boolean }) => {
                if (Object.values(args).some((v) => v !== undefined)) {
                    await jobs.savePlaced(args);
                }
                if (arrange) {
                    await jobs.arrange();
                }
                return { text: describeJob(jobs, store.get(), await jobs.placedJob()) };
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
