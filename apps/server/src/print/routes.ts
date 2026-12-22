// HTTP routes of the Print workspace, all under /api/print. Errors answer 400 with { error } in plain words.

import { existsSync, readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { registerPrintOptionRoutes } from './optionRoutes.js';
import { isProfileKind, ProfileError } from './profileStore.js';
import type { PrintJobChange, PrintJobs } from './printJobs.js';

export function registerPrintRoutes(app: FastifyInstance, jobs: PrintJobs): void {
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
    const state = async () => {
        const found = jobs.slicer.find();
        return {
            slicer: found ? { id: jobs.slicer.id, name: jobs.slicer.name, path: found.path, version: found.version } : null,
            install: jobs.slicer.install,
            profiles: profiles.list(),
            // Every copy placed, as the plate shows it (old jobs: arranged, not saved until changed).
            job: await jobs.placedJob(),
            result: jobs.last(),
            progress: jobs.progress(),
        };
    };

    app.get('/api/print', async (_request, reply) => answer(reply, state));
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
        return { name, profiles: profiles.list(), job: jobs.job() };
    }));
    app.post<Named>('/api/print/profiles/:kind/:name/duplicate', async (request, reply) => answer(reply, () => {
        const to = body(request).to;
        const name = profiles.duplicate(kindOf(request.params.kind), request.params.name, typeof to === 'string' ? to : undefined);
        return { name, profiles: profiles.list() };
    }));
    app.delete<Named>('/api/print/profiles/:kind/:name', async (request, reply) => answer(reply, () => {
        profiles.remove(kindOf(request.params.kind), request.params.name);
        return { profiles: profiles.list() };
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
