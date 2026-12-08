// The server's side of the CAM planning worker (planWorker.ts): one long-lived worker thread, one plan at a time,
// started when first needed and again after it dies. The main thread stays free to answer everything else.

import { Worker } from 'node:worker_threads';
import type { MillPlanInput, MillPlanResult } from './plan.js';
import { unpackPath } from './pathPack.js';
import type { PlanRequest, PlanResponse } from './planWorker.js';

/** What the worker is working out now, for the busy line. */
export interface PlanActivity {
    job: string;
    /** The operation being planned (none yet while the plan starts). */
    operation?: string;
    name?: string;
    /** Its place in the job, from 0, of `count`. */
    index?: number;
    count: number;
}

/** A plan still waiting when a newer one for the same job came in. */
export class PlanSuperseded extends Error {
    constructor() {
        super('A newer request for this job\'s toolpaths came in');
    }
}

interface Pending {
    input: MillPlanInput;
    /** Plans with the same key replace one another while waiting. */
    key?: string;
    resolve: (result: MillPlanResult) => void;
    reject: (error: Error) => void;
}

export class CamPlanner {
    private worker: Worker | null = null;
    /** The hash of the mesh the worker last got: it keeps it, so the same one is not sent again. */
    private sentMesh: string | null = null;
    private queue: Pending[] = [];
    private current: (Pending & { id: number }) | null = null;
    private nextId = 1;
    private closed = false;
    activity: PlanActivity | null = null;

    plan(input: MillPlanInput, key?: string): Promise<MillPlanResult> {
        if (this.closed) {
            return Promise.reject(new Error('The toolpath planner is closed'));
        }
        return new Promise((resolve, reject) => {
            if (key) {
                for (const old of this.queue.filter((p) => p.key === key)) {
                    this.queue.splice(this.queue.indexOf(old), 1);
                    old.reject(new PlanSuperseded());
                }
            }
            this.queue.push({ input, key, resolve, reject });
            this.pump();
        });
    }

    /** Stops the worker; plans waiting or running fail. */
    async close(): Promise<void> {
        this.closed = true;
        const error = new Error('The toolpath planner is closed');
        this.current?.reject(error);
        this.current = null;
        for (const p of this.queue.splice(0)) {
            p.reject(error);
        }
        const worker = this.worker;
        this.worker = null;
        await worker?.terminate();
    }

    private spawn(): Worker {
        // In dev, tests and the installed app the server runs as TypeScript under tsx: the worker registers the same loader.
        const typescript = import.meta.url.endsWith('.ts');
        const worker = typescript
            ? new Worker(new URL('../cad/workerDev.mjs', import.meta.url), { workerData: { entry: new URL('./planWorker.ts', import.meta.url).href } })
            : new Worker(new URL('./planWorker.js', import.meta.url));
        this.worker = worker;
        this.sentMesh = null;
        worker.on('message', (response: PlanResponse) => this.onMessage(worker, response));
        worker.on('error', (error: unknown) => this.onCrash(worker, error instanceof Error ? error.message : String(error)));
        worker.on('exit', (code) => this.onCrash(worker, `it exited with code ${code}`));
        return worker;
    }

    private pump(): void {
        if (this.current || !this.queue.length || this.closed) {
            return;
        }
        const next = this.queue.shift()!;
        const worker = this.worker ?? this.spawn();
        const id = this.nextId++;
        this.current = { ...next, id };
        this.activity = { job: next.input.job, count: next.input.operations.length };
        const { mesh, ...rest } = next.input;
        const request: PlanRequest = { id, type: 'plan', input: this.sentMesh === rest.meshHash ? rest : { ...rest, mesh } };
        this.sentMesh = rest.meshHash;
        // Typed arrays are copied as bytes (structured clone); the model's meshes stay the mesh service's own.
        worker.postMessage(request);
        worker.ref();
    }

    private onMessage(worker: Worker, response: PlanResponse): void {
        const current = this.current;
        if (worker !== this.worker || !current || current.id !== response.id) {
            return;
        }
        if (response.type === 'progress') {
            this.activity = { job: current.input.job, operation: response.operation, name: response.name, index: response.index, count: current.input.operations.length };
            return;
        }
        this.current = null;
        this.activity = null;
        if (response.type === 'done') {
            const { operations, warnings } = response.result;
            current.resolve({ operations: operations.map((op) => ({ ...op, path: op.path && unpackPath(op.path) })), warnings });
        } else {
            current.reject(new Error(response.error));
        }
        this.idle(worker);
        this.pump();
    }

    /** An idle worker does not keep the process alive. */
    private idle(worker: Worker): void {
        if (!this.current && !this.queue.length) {
            worker.unref();
        }
    }

    private onCrash(worker: Worker, reason: string): void {
        if (worker !== this.worker) {
            return;
        }
        this.worker = null;
        this.sentMesh = null;
        this.activity = null;
        if (this.closed) {
            return;
        }
        console.warn(`[cam] the planning worker stopped: ${reason}`);
        const current = this.current;
        this.current = null;
        current?.reject(new Error(`Working out the toolpaths stopped unexpectedly (${reason}): try again`));
        // The next plan waiting starts a new worker.
        this.pump();
    }
}

/** The server's one planner, shared by every CamJobs. */
export const camPlanner = new CamPlanner();
