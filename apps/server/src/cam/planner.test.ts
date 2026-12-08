import Fastify from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { newTool } from '@jarvis/core/cam';
import type { Part, Project } from '@jarvis/core';
import type { CadKernel } from '../cad/kernel.js';
import type { MeshService } from '../meshes.js';
import type { ProjectStore } from '../store.js';
import { CamJobs, registerCamJobRoutes } from './jobs.js';
import { MachineStore } from './machineStore.js';
import { packPath, unpackPath } from './pathPack.js';
import { CamPlanner, PlanSuperseded } from './planner.js';
import { ToolStore } from './toolStore.js';

const dir = mkdtempSync(join(tmpdir(), 'cam-planner-'));
const planners: CamPlanner[] = [];
afterAll(async () => {
    await Promise.all(planners.map((p) => p.close()));
    rmSync(dir, { recursive: true, force: true });
});

/** A plate with two raised blocks, as triangles in the part's own frame (Y up). */
function plateMesh(): Float32Array {
    const out: number[] = [];
    const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
        const p = (x: number, y: number, z: number) => [x, z, -y];
        const quad = (a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
        quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));
        quad(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0));
        quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));
        quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1));
        quad(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1));
        quad(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1));
    };
    box(-10, -10, -3, 10, 10, 0);
    box(-8, -6, -3, -2.5, 6, 4);
    box(2.5, -6, -3, 8, 6, 4);
    return new Float32Array(out);
}

/** A CamJobs with its own planner, and a job whose one operation takes a while to plan (a fine parallel finish). */
function setup() {
    const part = { id: 'p', name: 'Plate', position: [0, 0, 0], rotation: [0, 0, 0], features: [] } as unknown as Part;
    let project = { name: 'Test', parts: [part], view: {} } as unknown as Project;
    const store = {
        get: () => project,
        mutate: (change: (draft: Project) => void) => {
            const draft = structuredClone(project);
            change(draft);
            project = draft;
        },
    } as unknown as ProjectStore;
    const mesh = plateMesh();
    const meshes = { ready: async () => { }, meshFor: () => ({ positions: mesh }) } as unknown as MeshService;
    const tools = new ToolStore(join(dir, `${Math.random()}.json`));
    const machines = new MachineStore(join(dir, `${Math.random()}-machines.json`));
    const jobs = new CamJobs(store, meshes, tools, {} as CadKernel, machines);
    const planner = new CamPlanner();
    planners.push(planner);
    jobs.planner = planner;
    const tool = newTool('ball end mill', 'b2', 1);
    tool.body = { ...tool.body, diameter: 2, 'corner-radius': 1 };
    const { job } = jobs.saveOperation(undefined, { type: 'parallel3d', tool, parallel: { stepover: 0.03, tolerance: 0.001 } });
    const app = Fastify();
    registerCamJobRoutes(app, jobs, machines);
    return { jobs, job, planner, app };
}

/** Waits until the planner is working out an operation. */
async function planning(planner: CamPlanner): Promise<void> {
    const start = performance.now();
    while (!planner.activity?.operation) {
        if (performance.now() - start > 30000) {
            throw new Error('The plan did not start');
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

describe('CAM planning worker', () => {
    it('packs a toolpath into typed arrays and back unchanged', () => {
        const path = {
            moves: [
                { kind: 'rapid', to: [0, 0, 5] }, { kind: 'plunge', to: [0, 0, -0], feed: 300 }, { kind: 'cut', to: [1.00000001, -2.5, 1e-12], feed: 1200 },
                { kind: 'dwell', to: [1, 2, 3], seconds: 0.5, spindle: 'ccw' }, { kind: 'cut', to: [0, 0, 0], feed: 100, threading: true },
            ],
            cuttingMinutes: 0.25, lowestZ: -0, warnings: ['told'],
        } as unknown as Parameters<typeof packPath>[0];
        const { packed, transfer } = packPath(path);
        expect(transfer).toHaveLength(3);
        expect(packed.odd.map(([i]) => i)).toEqual([3, 4]);
        expect(unpackPath(structuredClone(packed))).toStrictEqual(path);
    });

    it('leaves the server free to answer other requests while a plan is worked out', { timeout: 300000 }, async () => {
        const { jobs, job, planner, app } = setup();
        let done = false;
        const start = performance.now();
        const plan = jobs.preview(job, true).finally(() => {
            done = true;
        });
        await planning(planner);
        const waits: number[] = [];
        let seen: Record<string, unknown> = {};
        while (!done) {
            const t = performance.now();
            const reply = await app.inject({ method: 'GET', url: '/api/cam/machines' });
            expect(reply.statusCode).toBe(200);
            waits.push(performance.now() - t);
            if (!Object.keys(seen).length) {
                seen = (await app.inject({ method: 'GET', url: '/api/cam/planning' })).json();
            }
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const planned = await plan;
        const took = performance.now() - start;
        console.log(`planned in ${took.toFixed(0)} ms; ${waits.length} other requests answered meanwhile, the slowest in ${Math.max(...waits).toFixed(1)} ms`);
        expect(planned.operations[0].error).toBeNull();
        expect(planned.operations[0].path!.moves.length).toBeGreaterThan(1000);
        // The plan was slow enough to tell, and the other requests did not wait for it.
        expect(waits.length).toBeGreaterThan(3);
        expect(Math.max(...waits)).toBeLessThan(250);
        expect(seen).toMatchObject({ job: job.id, name: job.operations[0].name, index: 0, count: 1 });
        expect((await app.inject({ method: 'GET', url: '/api/cam/planning' })).json()).toEqual({});
        await app.close();
    });

    it('lets a newer preview of a job replace one still waiting', { timeout: 300000 }, async () => {
        const { jobs, job, planner, app } = setup();
        const running = jobs.preview(job, true);
        await planning(planner);
        const face = jobs.saveOperation(job.id, { type: 'face', tool: newTool('flat end mill', 'f6', 1) }).job;
        const waiting = jobs.preview(face, true);
        const newer = jobs.preview(face, true);
        await expect(waiting).rejects.toBeInstanceOf(PlanSuperseded);
        // The plan already running finishes; the newer one follows it and uses the toolpath it made again.
        const [first, second] = await Promise.all([running, newer]);
        expect(first.operations[0].error).toBeNull();
        expect(second.operations.map((o) => o.error)).toEqual([null, null]);
        expect(second.operations[0].path).toEqual(first.operations[0].path);
        // Nothing changed since: the same toolpath object, not sent across again.
        expect((await jobs.preview(face, true)).operations[0].path).toBe(second.operations[0].path);
        await app.close();
    });

    it('gives a plain error when the worker dies in the middle of a plan, and plans again after', { timeout: 300000 }, async () => {
        const { jobs, job, planner, app } = setup();
        const plan = jobs.preview(job, true);
        await planning(planner);
        await (planner as unknown as { worker: { terminate: () => Promise<number> } }).worker.terminate();
        await expect(plan).rejects.toThrow(/^Working out the toolpaths stopped unexpectedly \(it exited with code 1\): try again$/);
        const reply = await app.inject({ method: 'POST', url: '/api/cam/preview', payload: { job } });
        expect(reply.statusCode).toBe(200);
        const again = reply.json() as { operations: { error: string | null; path: { moves: unknown[] } | null }[] };
        expect(again.operations[0].error).toBeNull();
        expect(again.operations[0].path!.moves.length).toBeGreaterThan(1000);
        await app.close();
    });
});
