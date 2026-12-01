// Serves the built web app in an installed copy, where there is no Vite server: every GET that no other route takes is a
// file of that folder.

import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';

const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

export function registerWebApp(app: FastifyInstance, folder: string): void {
    const root = resolve(folder);
    app.get<{ Params: { '*': string } }>('/*', async (request, reply) => {
        const file = resolve(root, request.params['*'] || 'index.html');
        if (!file.startsWith(root + sep)) {
            return reply.code(404).send();
        }
        let data: Buffer;
        try {
            data = await readFile(file);
        } catch {
            return reply.code(404).send();
        }
        // Vite names the files under assets/ by their content; the page itself must be asked for again after an update.
        const cache = file.startsWith(resolve(root, 'assets') + sep) ? 'public, max-age=31536000, immutable' : 'no-cache';
        return reply.type(TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream').header('cache-control', cache).send(data);
    });
}
