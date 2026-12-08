// The CAM planning worker: works out milling toolpaths (plan.ts) off the server's main thread, one job at a time.
// It keeps each owner's toolpath cache and the last mesh it was sent, so neither crosses threads again needlessly.

import { parentPort } from 'node:worker_threads';
import { message, planMill, type MillPlanInput, type PlanCache, type PlannedOperation } from './plan.js';
import { packPath, type PackedPath } from './pathPack.js';

export type PlanRequest = { id: number; type: 'plan'; input: Omit<MillPlanInput, 'mesh'> & { mesh?: MillPlanInput['mesh'] } };

/** A plan's result with its toolpaths packed. */
export interface PackedResult {
    operations: (Omit<PlannedOperation, 'path'> & { path: PackedPath | null })[];
    warnings: string[];
}

export type PlanResponse =
    | { id: number; type: 'progress'; operation: string; name: string; index: number }
    | { id: number; type: 'done'; result: PackedResult }
    | { id: number; type: 'failed'; error: string };

const caches = new Map<string, PlanCache>();
let mesh: { hash: string; mesh: MillPlanInput['mesh'] } | null = null;

const port = parentPort!;
port.on('message', (request: PlanRequest) => {
    try {
        const { mesh: sent, ...rest } = request.input;
        if (sent) {
            mesh = { hash: rest.meshHash, mesh: sent };
        }
        if (!mesh || mesh.hash !== rest.meshHash) {
            throw new Error('The planning worker was not sent the part\'s mesh');
        }
        let cache = caches.get(rest.owner);
        if (!cache) {
            cache = new Map();
            caches.set(rest.owner, cache);
        }
        const result = planMill({ ...rest, mesh: mesh.mesh }, cache, (op, index) => {
            port.postMessage({ id: request.id, type: 'progress', operation: op.id, name: op.name, index } satisfies PlanResponse);
        });
        const transfer: ArrayBuffer[] = [];
        const operations = result.operations.map((op) => {
            if (!op.path) {
                return { ...op, path: null };
            }
            const { packed, transfer: buffers } = packPath(op.path);
            transfer.push(...buffers);
            return { ...op, path: packed };
        });
        port.postMessage({ id: request.id, type: 'done', result: { operations, warnings: result.warnings } } satisfies PlanResponse, transfer);
    } catch (error) {
        port.postMessage({ id: request.id, type: 'failed', error: message(error) } satisfies PlanResponse);
    }
});
