import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { newTool, type CamJob } from '@jarvis/core/cam';
import type { Part, Project } from '@jarvis/core';
import type { CadKernel } from '../cad/kernel.js';
import type { MeshService } from '../meshes.js';
import type { ProjectStore } from '../store.js';
import { CamJobs } from './jobs.js';
import { MachineStore } from './machineStore.js';
import { ToolStore } from './toolStore.js';

const dir = mkdtempSync(join(tmpdir(), 'cam-setup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A box as a mesh: 8 corners and 12 triangles. */
function boxMesh(lo: number[], hi: number[]): { positions: Float32Array; indices: Uint32Array } {
    const positions: number[] = [];
    for (let k = 0; k < 8; k++) {
        positions.push(k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]);
    }
    const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    return { positions: new Float32Array(positions), indices: new Uint32Array(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d])) };
}

/**
 * The job's part at x = 100, a 40 x 10 x 20 mm block about its own origin; a blank part 1 mm further along X; a clamp
 * part over the block's +X end.
 */
function setup() {
    const part = (id: string, name: string, position: number[]) => ({ id, name, position, rotation: [0, 0, 0], features: [] }) as unknown as Part;
    let project = { name: 'Test', parts: [part('p', 'Block', [100, 0, 0]), part('blank', 'Blank', [101, 0, 0]), part('clamp', 'Clamp', [100, 0, 0])], view: {} } as unknown as Project;
    const store = {
        get: () => project,
        mutate: (change: (draft: Project) => void) => {
            const draft = structuredClone(project);
            change(draft);
            project = draft;
        },
    } as unknown as ProjectStore;
    const shapes: Record<string, ReturnType<typeof boxMesh>> = {
        p: boxMesh([-20, 0, -10], [20, 10, 10]),
        blank: boxMesh([-25, -1, -15], [25, 12, 15]),
        clamp: boxMesh([15, 9, -5], [25, 14, 5]),
    };
    const meshes = { ready: async () => { }, meshFor: (p: Part) => shapes[p.id] } as unknown as MeshService;
    const tools = new ToolStore(join(dir, `${Math.random()}.json`));
    const library = tools.addLibrary('Mills');
    tools.saveTool(library.id, newTool('flat end mill', 't1', 1));
    const kernel = {} as unknown as CadKernel;
    const machines = new MachineStore(join(dir, `${Math.random()}-machines.json`));
    return new CamJobs(store, meshes, tools, kernel, machines, () => ({ tolerance3d: 0.001, modelAccuracy: 'standard' }));
}

const storeOf = (jobs: CamJobs) => (jobs as unknown as { store: ProjectStore }).store;

describe('job setup', () => {
    it('loads a job saved before these settings and plans and posts it as before', async () => {
        const jobs = setup();
        // As an older file has it: no stock shape, picks, work duplicates or fixtures.
        const old = {
            id: 'old', name: 'Job 1', type: 'milling', comment: '', part: 'p',
            stock: { mode: 'sides', side: 1, top: 1, bottom: 0, all: [1, 1, 1, 1, 0, 1] },
            wcs: { z: '+y', x: '+x', from: 'stock', point: ['center', 'center', 'max'] },
            program: 'block', programComment: '', workOffset: 2, operations: [],
        } as unknown as CamJob;
        storeOf(jobs).mutate((draft) => {
            draft.cam = { jobs: [old] };
        });
        const face = jobs.saveOperation('old', { toolId: 't1' });
        expect(Object.keys(face.job).sort()).toEqual(['comment', 'id', 'name', 'operations', 'part', 'program', 'programComment', 'stock', 'type', 'wcs', 'workOffset']);
        const preview = await jobs.preview(face.job);
        expect(Object.keys(preview.geometry)).toEqual(['frame', 'model', 'stock']);
        expect(preview.geometry.stock).toEqual({ min: [-21, -11, -11], max: [21, 11, 0] });
        expect(preview.geometry.frame).toEqual({ x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0], origin: [0, 11, 0] });
        expect(preview.warnings).toEqual([]);
        const posted = await jobs.post('old');
        expect(posted.code.split('\n').filter((l) => /^G5\d$/.test(l))).toEqual(['G55']);
    });

    it('takes another part, where it is placed, as the stock', async () => {
        const jobs = setup();
        const job = jobs.save({ part: 'p', stock: { shape: 'solid', solid: 'blank' } });
        const { geometry } = await jobs.preview(job);
        // The blank is 50 x 13 x 30, 1 mm further along X than the block.
        expect([0, 1, 2].map((k) => geometry.stock.max[k] - geometry.stock.min[k])).toEqual([50, 30, 13]);
        expect(geometry.frame.origin).toEqual([1, 12, 0]);
        expect(geometry.stockTop!.z.every((z) => Math.abs(z) < 1e-9)).toBe(true);
        expect(() => jobs.save({ id: job.id, stock: { solid: 'p' } })).toThrow('cannot be its own stock');
    });

    it('extrudes a sketch of the part into the stock', async () => {
        const jobs = setup();
        const rectangle = {
            id: 'sk', op: 'sketch', name: 'Blank outline',
            sketch: {
                plane: 'top', offset: 10, profiles: [], geometry: {
                    points: [{ id: 'a', u: -25, v: -15 }, { id: 'b', u: 25, v: -15 }, { id: 'c', u: 25, v: 15 }, { id: 'd', u: -25, v: 15 }],
                    curves: [{ id: 'l1', kind: 'line', a: 'a', b: 'b' }, { id: 'l2', kind: 'line', a: 'b', b: 'c' }, { id: 'l3', kind: 'line', a: 'c', b: 'd' }, { id: 'l4', kind: 'line', a: 'd', b: 'a' }],
                    constraints: [],
                },
            },
        };
        storeOf(jobs).mutate((draft) => {
            draft.parts[0].features = [rectangle] as unknown as Part['features'];
        });
        const job = jobs.save({ part: 'p', stock: { shape: 'sketch', sketch: 'sk', sketchOffset: 2, thickness: 0 } });
        const { geometry } = await jobs.preview(job);
        const size = [0, 1, 2].map((k) => Number((geometry.stock.max[k] - geometry.stock.min[k]).toFixed(6)));
        expect([size[0], size[1]].sort((a, b) => a - b)).toEqual([30, 50]);
        // From 2 mm over the top (part Y 12) down through the block to its bottom (Y 0).
        expect(size[2]).toBe(12);
        expect(geometry.stockTop).toBeDefined();
        const thick = jobs.save({ id: job.id, stock: { thickness: 5 } });
        expect((await jobs.preview(thick)).geometry.stock.min[2]).toBeCloseTo(-5, 9);
        const open = jobs.save({ id: job.id, stock: { sketch: 'nothing' } });
        await expect(jobs.preview(open)).rejects.toThrow('The stock sketch is no longer in the part');
    });

    it('sets the work coordinates from picks and clears them with null', async () => {
        const jobs = setup();
        const job = jobs.save({
            part: 'p', wcs: {
                orientation: 'selection', zPick: { kind: 'face', at: [0, 10, 0], dir: [0, 1, 0] }, xPick: { kind: 'edge', at: [0, 10, 10], dir: [0, 0, -1] },
                from: 'selection', originPick: { kind: 'vertex', at: [-20, 10, 10], point: [-20, 10, 10] },
            },
        });
        const { geometry } = await jobs.preview(job);
        expect(geometry.frame).toEqual({ x: [0, 0, -1], y: [-1, 0, 0], z: [0, 1, 0], origin: [-20, 10, 10] });
        const back = jobs.save({ id: job.id, wcs: { orientation: null, zPick: null, xPick: null, from: 'stock', originPick: null } });
        expect(back.wcs).toEqual({ z: '+y', x: '+x', from: 'stock', point: ['center', 'center', 'max'] });
        expect(() => jobs.save({ id: job.id, wcs: { orientation: 'selection' } })).toThrow('Click a flat face or an edge');
    });

    it('posts the job at several work offsets, and refuses offsets GRBL does not have', async () => {
        const jobs = setup();
        const job = jobs.save({ part: 'p', workOffset: 1, multipleOffsets: { count: 2, increment: 2, order: 'operation' } });
        jobs.saveOperation(job.id, { toolId: 't1' });
        const once = await jobs.post(job.id);
        expect(once.code.split('\n').filter((l) => /^G5\d$/.test(l))).toEqual(['G54', 'G56']);
        const single = jobs.save({ id: job.id, multipleOffsets: null });
        expect(single.multipleOffsets).toBeUndefined();
        const plain = await jobs.post(job.id);
        expect(once.minutes).toBeCloseTo(2 * plain.minutes, 9);
        expect(() => jobs.save({ id: job.id, workOffset: 7 })).toThrow('GRBL has six work offsets');
        expect(() => jobs.save({ id: job.id, workOffset: 6, multipleOffsets: { count: 2, increment: 1, order: 'preserve' } })).toThrow('G54 to G59');
        expect(jobs.save({ id: job.id, workOffset: 0 }).workOffset).toBe(0);
        expect((await jobs.post(job.id)).code).not.toMatch(/^G5\d$/m);
        expect(() => jobs.save({ part: 'p', type: 'turning', multipleOffsets: { count: 2, increment: 1, order: 'preserve' } })).toThrow('milling jobs only');
    });

    it('warns of a toolpath reaching into a fixture', async () => {
        const jobs = setup();
        const job = jobs.save({ part: 'p', fixtures: ['clamp'] });
        const { job: withFace } = jobs.saveOperation(job.id, { toolId: 't1' });
        const { warnings } = await jobs.preview(withFace);
        expect(warnings.some((w) => /^Face1: the tool reaches into the fixture Clamp near/.test(w))).toBe(true);
        expect(() => jobs.save({ id: job.id, fixtures: ['p'] })).toThrow('cannot be its own fixture');
        const none = jobs.save({ id: job.id, fixtures: null });
        expect(none.fixtures).toBeUndefined();
        expect((await jobs.preview(jobs.job(job.id))).warnings).toEqual([]);
    });

    it('names new jobs and operations with the lowest number free, also when two saves take the same name', () => {
        const jobs = setup();
        const job = jobs.save({ part: 'p' });
        const ids = [1, 2, 3].map(() => jobs.saveOperation(job.id, { toolId: 't1' }).operation.id);
        expect(jobs.job(job.id).operations.map((o) => o.name)).toEqual(['Face1', 'Face2', 'Face3']);
        jobs.removeOperation(job.id, ids[1]);
        expect(jobs.saveOperation(job.id, { toolId: 't1' }).operation.name).toBe('Face2');
        // Made by a form opened before another save took its number.
        expect(jobs.saveOperation(job.id, { toolId: 't1', name: 'Face3' }).operation.name).toBe('Face4');
        expect(jobs.saveOperation(job.id, { toolId: 't1', name: 'Rough' }).operation.name).toBe('Rough');
        expect(jobs.save({ part: 'p' }).name).toBe('Job 2');
    });
});
