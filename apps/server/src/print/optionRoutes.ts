// GET /api/print/options: every setting the installed slicer offers, with our layout of the profile editor's pages.

import type { FastifyInstance } from 'fastify';
import { LEFT_OUT, resolveLayout } from '@jarvis/core/print';
import type { PrintJobs } from './printJobs.js';

export function registerPrintOptionRoutes(app: FastifyInstance, jobs: PrintJobs): void {
    app.get('/api/print/options', async (_request, reply) => {
        try {
            const catalogue = jobs.slicer.catalogue?.() ?? null;
            if (!catalogue) {
                return reply.code(400).send({ error: `${jobs.slicer.name} was not found on this computer, so its settings cannot be listed. Install it with: ${jobs.slicer.install}` });
            }
            const { pages, kindOf, placed, more } = resolveLayout(catalogue);
            return {
                version: catalogue.version, options: catalogue.options, layout: pages, kindOf, placed, more,
                leftOut: LEFT_OUT.map((l) => ({ match: l.match.source, why: l.why })),
            };
        } catch (error) {
            return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
        }
    });
}
