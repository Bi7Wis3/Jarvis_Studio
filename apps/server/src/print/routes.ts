// HTTP routes of the Print workspace, all under /api/print. Errors answer 400 with { error } in plain words.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { FIRMWARES, newPrinterProblem, printerProfileValues, type Firmware, type NewPrinter, type PrintProfileKind } from '@jarvis/core/print';
import { printingAfterDelete, printingAfterProfile, printingAfterRename, type PrintingSettings } from '@jarvis/core/settings';
import { registerPrintOptionRoutes } from './optionRoutes.js';
import { isProfileKind, ProfileError } from './profileStore.js';
import type { PrintJobChange, PrintJobs } from './printJobs.js';
import type { PrinterConnectionStore } from './printer/connectionStore.js';

/** What the Options page's Printing needs beside the jobs: saving the printing settings, and the saved connections. */
export interface PrintSetup {
    savePrinting(next: PrintingSettings): void;
    connections: PrinterConnectionStore;
}

/** The facts of a new printer from a request body, checked. */
export function newPrinterOf(b: Record<string, unknown>): NewPrinter {
    const bed = Array.isArray(b.bed) && b.bed.length === 3 ? b.bed.map((v) => (typeof v === 'string' && v.trim() ? Number(v) : v)) : null;
    if (!bed || !bed.every((v) => typeof v === 'number')) {
        throw new Error('Give the bed as [width X, depth Y, height Z] in mm');
    }
    const nozzle = typeof b.nozzle === 'string' && b.nozzle.trim() ? Number(b.nozzle) : b.nozzle;
    if (typeof nozzle !== 'number') {
        throw new Error('Give the nozzle diameter in mm');
    }
    const firmware = b.firmware ?? 'marlin2';
    if (!(FIRMWARES as readonly unknown[]).includes(firmware)) {
        throw new Error(`The firmware must be one of ${FIRMWARES.join(', ')}`);
    }
    const origin = b.origin ?? 'front-left';
    if (origin !== 'front-left' && origin !== 'centre') {
        throw new Error('The bed origin must be front-left or centre');
    }
    const spec: NewPrinter = {
        name: typeof b.name === 'string' ? b.name.trim() : '', bed: bed as [number, number, number], origin, nozzle, firmware: firmware as Firmware,
        heatedBed: b.heatedBed !== false, bowden: b.bowden === true,
    };
    const problem = newPrinterProblem(spec);
    if (problem) {
        throw new Error(problem);
    }
    return spec;
}

export function registerPrintRoutes(app: FastifyInstance, jobs: PrintJobs, setup?: PrintSetup): void {
    const profiles = jobs.profiles;
    registerPrintOptionRoutes(app, jobs);
    const explain = (reply: FastifyReply, error: unknown) => reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    const answer = async (reply: FastifyReply, run: () => unknown) => {
        try {
            return await run();
        } catch (error) {
            return explain(reply, error);
        }
    };
    const body = (request: { body?: unknown }) => (request.body ?? {}) as Record<string, unknown>;
    type Named = { Params: { kind: string; name: string } };
    const kindOf = (kind: string) => {
        if (!isProfileKind(kind)) {
            throw new ProfileError(`There is no kind of profile "${kind}": use printer, process or filament`);
        }
        return kind;
    };
    const slicerState = () => {
        const found = jobs.slicer.find();
        return {
            slicer: found ? { id: jobs.slicer.id, name: jobs.slicer.name, path: found.path, version: found.version, source: found.source ?? null } : null,
            // Why the program set in Options (or the environment) cannot be used.
            slicerProblem: found ? null : jobs.slicer.where?.().error ?? null,
            install: jobs.slicer.install,
        };
    };
    /** The printing settings follow a profile renamed (to: the new name) or deleted (to: null). */
    const follow = (kind: PrintProfileKind, from: string, to: string | null) => {
        if (!setup) {
            return;
        }
        const now = jobs.printing();
        const next = kind === 'printer' ? (to === null ? printingAfterDelete(now, from) : printingAfterRename(now, from, to))
            : printingAfterProfile(now, kind, from, to ?? '');
        if (JSON.stringify(next) !== JSON.stringify(now)) {
            setup.savePrinting(next);
        }
    };
    const state = async () => {
        return {
            ...slicerState(),
            profiles: profiles.list(),
            // Every copy placed, as the plate shows it (old jobs: arranged, not saved until changed).
            job: await jobs.placedJob(),
            result: jobs.last(),
            progress: jobs.progress(),
        };
    };

    app.get('/api/print', async (_request, reply) => answer(reply, state));
    // Everything Options > Printing shows: the slicer, the profiles, the saved connections, the g-code folder, the settings.
    app.get('/api/print/setup', async (_request, reply) => answer(reply, () => ({
        ...slicerState(),
        unpacked: join(homedir(), '.cache', 'jarvis-print', 'prusa-slicer'),
        profiles: profiles.list(),
        connections: setup?.connections.list() ?? [],
        output: { folder: jobs.outputDir(), exportsFolder: jobs.exportsDir, problem: jobs.outputProblem() },
        printing: jobs.printing(),
    })));
    // A program tried as the slicer without saving it: run with --help only.
    app.post('/api/print/slicer/check', async (request, reply) => answer(reply, async () => {
        const path = body(request).path;
        if (typeof path !== 'string') {
            throw new Error('Give the path of the program to check');
        }
        if (!jobs.slicer.check) {
            throw new Error(`${jobs.slicer.name} cannot be checked`);
        }
        return jobs.slicer.check(path);
    }));
    // A new printer profile from a few facts (core printerTemplate.ts).
    app.post('/api/print/printers', async (request, reply) => answer(reply, () => {
        const spec = newPrinterOf(body(request));
        const made = profiles.create('printer', spec.name, printerProfileValues(spec));
        return { name: made.profile.name, profile: made.profile, profiles: profiles.list() };
    }));
    app.put('/api/print/job', async (request, reply) => answer(reply, async () => ({ job: await jobs.savePlaced(body(request) as PrintJobChange) })));
    // Every copy on the plate arranged afresh, `gap` mm apart (default 6): saved, one step of Undo.
    app.post('/api/print/arrange', async (request, reply) => answer(reply, async () => {
        const gap = body(request).gap;
        if (gap !== undefined && typeof gap !== 'number') {
            throw new Error('Give the gap between parts in mm as a number');
        }
        return { job: await jobs.arrange(gap) };
    }));

    app.get<Named>('/api/print/profiles/:kind/:name', async (request, reply) =>
        answer(reply, () => profiles.read(kindOf(request.params.kind), request.params.name)));
    app.put<Named>('/api/print/profiles/:kind/:name', async (request, reply) => answer(reply, () => {
        const values = body(request).values;
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
            throw new ProfileError('Give the settings to save as values: { key: value }');
        }
        const saved = profiles.save(kindOf(request.params.kind), request.params.name, values as Record<string, string | number | boolean>);
        return { ...saved, profiles: profiles.list() };
    }));
    app.post<Named>('/api/print/profiles/:kind/:name/rename', async (request, reply) => answer(reply, () => {
        const kind = kindOf(request.params.kind);
        const name = profiles.rename(kind, request.params.name, String(body(request).to ?? ''));
        jobs.renamed(kind, request.params.name, name);
        follow(kind, request.params.name, name);
        return { name, profiles: profiles.list(), job: jobs.job(), printing: jobs.printing() };
    }));
    app.post<Named>('/api/print/profiles/:kind/:name/duplicate', async (request, reply) => answer(reply, () => {
        const to = body(request).to;
        const name = profiles.duplicate(kindOf(request.params.kind), request.params.name, typeof to === 'string' ? to : undefined);
        return { name, profiles: profiles.list() };
    }));
    app.delete<Named>('/api/print/profiles/:kind/:name', async (request, reply) => answer(reply, () => {
        const kind = kindOf(request.params.kind);
        profiles.remove(kind, request.params.name);
        follow(kind, request.params.name, null);
        return { profiles: profiles.list(), printing: jobs.printing() };
    }));

    // Answers when the slice is done; GET /api/print/progress tells how far it is meanwhile.
    app.post('/api/print/slice', async (_request, reply) => answer(reply, () => jobs.slice()));
    app.post('/api/print/cancel', async () => ({ cancelled: jobs.cancel() }));
    app.get('/api/print/progress', async () => jobs.progress() ?? {});

    app.get('/api/print/layers', async (_request, reply) => {
        const layers = jobs.layers();
        if (!layers) {
            return reply.code(404).send({ error: 'Nothing has been sliced yet' });
        }
        return reply.type('application/octet-stream').header('cache-control', 'no-store').send(Buffer.from(layers.buffer, layers.byteOffset, layers.byteLength));
    });
    app.get<{ Params: { file: string } }>('/api/print/gcode/:file', async (request, reply) => {
        const path = jobs.gcodePath(request.params.file);
        if (!path || !existsSync(path)) {
            return reply.code(404).send({ error: 'There is no such g-code file' });
        }
        return reply.type('text/x-gcode; charset=utf-8').header('content-disposition', `attachment; filename="${request.params.file}"`).send(readFileSync(path));
    });
}
