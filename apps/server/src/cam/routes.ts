// HTTP routes of the tool library, all under /api/cam. Every change answers with the libraries as they now are.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ToolStoreError, type ToolStore } from './toolStore.js';

// The largest stock libraries are a few megabytes.
const MAX_LIBRARY_BYTES = 32 * 1024 * 1024;

export function registerCamRoutes(app: FastifyInstance, store: ToolStore): void {
    const answer = (reply: FastifyReply, change: () => object | void) => {
        try {
            const result = change() ?? {};
            return { libraries: store.list(), ...result };
        } catch (error) {
            // The store and the file reader explain themselves.
            if (error instanceof ToolStoreError || (error instanceof Error && /XML|tool library/.test(error.message))) {
                return reply.code(400).send({ error: error.message });
            }
            throw error;
        }
    };
    type Ids = { Params: { library: string; id: string } };
    const body = (request: { body?: unknown }) => (request.body ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => typeof v === 'string' ? v : '';

    app.get('/api/cam/tools', async (_request, reply) => answer(reply, () => { }));
    app.post('/api/cam/libraries', async (request, reply) =>
        answer(reply, () => ({ library: store.addLibrary(text(body(request).name)).id })));
    app.put<Ids>('/api/cam/libraries/:library', async (request, reply) =>
        answer(reply, () => store.renameLibrary(request.params.library, text(body(request).name))));
    app.delete<Ids>('/api/cam/libraries/:library', async (request, reply) =>
        answer(reply, () => store.removeLibrary(request.params.library)));
    app.put<Ids>('/api/cam/libraries/:library/tools', async (request, reply) =>
        answer(reply, () => { store.saveTool(request.params.library, request.body); }));
    app.delete<Ids>('/api/cam/libraries/:library/tools/:id', async (request, reply) =>
        answer(reply, () => store.removeTool(request.params.library, request.params.id)));
    app.put<Ids>('/api/cam/libraries/:library/holders', async (request, reply) =>
        answer(reply, () => { store.saveHolder(request.params.library, request.body); }));
    app.delete<Ids>('/api/cam/libraries/:library/holders/:id', async (request, reply) =>
        answer(reply, () => store.removeHolder(request.params.library, request.params.id)));
    app.post('/api/cam/import', { bodyLimit: MAX_LIBRARY_BYTES }, async (request, reply) =>
        answer(reply, () => ({ imported: store.importHsmlib(text(body(request).name), text(body(request).xml)) })));
}
