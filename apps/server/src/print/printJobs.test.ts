import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import type { Part, Project } from '@jarvis/core';
import { readPackedLayers, unpackLayers } from '@jarvis/core/print';
import type { MeshService } from '../meshes.js';
import { ProjectStore } from '../store.js';
import { PrintJobs, printJobTools } from './printJobs.js';
import { PrintProfileStore } from './profileStore.js';
import { PrusaSlicer } from './prusaSlicer.js';
import { registerPrintRoutes } from './routes.js';
import type { Slicer } from './slicer.js';

const dir = mkdtempSync(join(tmpdir(), 'print-jobs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A box mesh of the given size about the origin (the app's Y-up frame). */
function box(x: number, y: number, z: number) {
    const positions = new Float32Array([
        -x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z, -x, -y, z, x, -y, z, x, y, z, -x, y, z,
    ].map((v) => v / 2));
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
    return { positions, indices };
}

const part = (id: string, name: string) => ({ id, name, position: [0, 0, 0], rotation: [0, 0, 0], features: [], shape: { kind: 'box', size: [1, 1, 1] } }) as unknown as Part;

function setup(slicer: Slicer = new PrusaSlicer()) {
    const project = { name: 'Print test', parts: [part('cube', 'Cube'), part('big', 'Big')], view: {} } as unknown as Project;
    const store = ProjectStore.scratch(project);
    const meshes = {
        ready: async () => { },
        meshFor: (p: Part) => p.id === 'cube' ? box(20, 20, 20) : box(500, 10, 10),
    } as unknown as MeshService;
    const profiles = new PrintProfileStore(join(mkdtempSync(join(dir, 'p-')), 'print'));
    const exports = mkdtempSync(join(dir, 'exports-'));
    return { store, jobs: new PrintJobs(store, meshes, profiles, slicer, exports), exports };
}

const missing: Slicer = {
    id: 'none', name: 'PrusaSlicer', install: 'sudo apt install prusa-slicer', find: () => null,
    slice: () => Promise.reject(new Error('not here')),
};

const real = new PrusaSlicer().find();

describe('print jobs', () => {
    it('start from the first profiles with an empty plate, and are saved with the project', () => {
        const { store, jobs } = setup(missing);
        expect(jobs.job()).toEqual({ printer: 'Tronxy X5SA 400 Bowden 0.4', process: '0.20 mm Standard @Tronxy', filament: 'PLA @Tronxy', plate: [], overrides: {} });
        jobs.save({ plate: [{ partId: 'cube', copies: 2 }], overrides: { infill: 30, brim: 3 } });
        jobs.save({ overrides: { brim: null, supports: true } });
        expect(store.get().printJob).toMatchObject({ plate: [{ partId: 'cube', copies: 2 }], overrides: { infill: 30, supports: true } });
        expect(store.get().printJob!.overrides).not.toHaveProperty('brim');
        expect(() => jobs.save({ overrides: { infill: 101 } })).toThrow(/infill/);
        expect(() => jobs.save({ plate: [{ partId: 'nope', copies: 1 }] })).toThrow(/no part nope/);
        expect(() => jobs.save({ plate: [{ partId: 'cube', copies: 0 }] })).toThrow();
        jobs.renamed('process', '0.20 mm Standard @Tronxy', 'Mine');
        expect(jobs.job().process).toBe('Mine');
    });

    it('refuse plainly what cannot be sliced', async () => {
        const { jobs } = setup(missing);
        await expect(jobs.slice()).rejects.toThrow('PrusaSlicer was not found on this computer. Install it with: sudo apt install prusa-slicer');
        const ready = { ...missing, find: () => ({ path: '/x', version: '1' }) };
        const { jobs: other } = setup(ready);
        await expect(other.slice()).rejects.toThrow(/plate is empty/);
        other.save({ plate: [{ partId: 'big', copies: 1 }] });
        await expect(other.slice()).rejects.toThrow('"Big" is 500 x 10 x 10 mm, larger than the bed of Tronxy X5SA 400 Bowden 0.4 (400 x 400 x 400 mm)');
        other.save({ filament: 'Gone' });
        await expect(other.slice()).rejects.toThrow(/no filament profile "Gone"/);
        other.save({ filament: '' });
        await expect(other.slice()).rejects.toThrow(/Choose a filament profile/);
        expect(other.progress()).toBeNull();
    });

    it.skipIf(!real)('slices the plate through PrusaSlicer, and serves the result', { timeout: 120000 }, async () => {
        const { jobs, store, exports } = setup();
        jobs.save({ plate: [{ partId: 'cube', copies: 2 }], overrides: { layerHeight: 0.3, infill: 10, brim: 3 } });
        const tempsBefore = readdirSync(tmpdir()).filter((f) => f.startsWith('jarvis-print-'));
        const seen: number[] = [];
        const poll = setInterval(() => {
            const p = jobs.progress();
            if (p) {
                seen.push(p.percent);
            }
        }, 5);
        const result = await jobs.slice();
        clearInterval(poll);
        expect(result.file).toMatch(/^print-test-\d{8}-\d{6}\.gcode$/);
        expect(readdirSync(exports)).toEqual([result.file]);
        expect(result.layerCount).toBe(67);
        expect(result.printTime).toBeGreaterThan(60);
        expect(result.filamentMm).toBeGreaterThan(100);
        expect(result.filamentG).toBeGreaterThan(0.3);
        const layers = unpackLayers(jobs.layers()!);
        expect(layers).toHaveLength(67);
        expect(layers[0].paths.some((p) => p.type === 'Skirt/Brim')).toBe(true);
        // Two 20 mm cubes side by side, around the bed's middle.
        const along = (axis: number) => layers[10].paths.flatMap((p) => p.points.filter((_, i) => i % 2 === axis));
        const [xs, ys] = [along(0), along(1)];
        expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeGreaterThan(40);
        expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(200, 0);
        expect((Math.max(...ys) + Math.min(...ys)) / 2).toBeCloseTo(200, 0);
        // No temporary folder is left behind.
        expect(readdirSync(tmpdir()).filter((f) => f.startsWith('jarvis-print-'))).toEqual(tempsBefore);
        expect(seen.some((p) => p > 0 && p < 100)).toBe(true);

        const app = Fastify();
        registerPrintRoutes(app, jobs);
        const state = (await app.inject({ method: 'GET', url: '/api/print' })).json();
        expect(state.slicer).toMatchObject({ name: 'PrusaSlicer', version: expect.stringMatching(/^\d/) });
        expect(state.result).toMatchObject({ file: result.file, layerCount: 67 });
        const packed = await app.inject({ method: 'GET', url: '/api/print/layers' });
        expect(packed.headers['content-type']).toBe('application/octet-stream');
        expect(readPackedLayers(new Uint8Array(packed.rawPayload)).z.length).toBe(67);
        const gcode = await app.inject({ method: 'GET', url: `/api/print/gcode/${result.file}` });
        expect(gcode.body).toBe(readFileSync(join(exports, result.file), 'utf8'));
        expect((await app.inject({ method: 'GET', url: '/api/print/gcode/..%2Fsecret.gcode' })).statusCode).toBe(404);

        const [jobTool, sliceTool] = printJobTools(jobs, store);
        expect(await jobTool.run({})).toContain('Cube (id cube) x2');
        expect((await sliceTool.run({}) as { text: string }).text).toMatch(/67 layers/);
        expect(existsSync(join(exports, result.file))).toBe(true);
    });

    it('take any other print or filament setting for this print, checked against the slicer\'s settings', () => {
        const option = (key: string, type: 'int' | 'enum' | 'list', extra = {}) => ({ key, type, unit: '', default: '', help: '', section: '', ...extra });
        const knowing: Slicer = {
            ...missing, find: () => ({ path: '/x', version: '2.9.2' }),
            catalogue: () => ({
                version: '2.9.2', options: [
                    option('perimeters', 'int'), option('support_material_style', 'enum', { choices: ['grid', 'snug', 'organic'] }),
                    option('temperature', 'list', { item: 'int' }), option('nozzle_diameter', 'list', { item: 'float' }),
                ],
            }),
        };
        const { store, jobs } = setup(knowing);
        jobs.save({ overrides: { infill: 15, more: { perimeters: '5', support_material_style: 'organic' } } });
        jobs.save({ overrides: { more: { temperature: 220, perimeters: null } } });
        expect(store.get().printJob!.overrides).toEqual({ infill: 15, more: { support_material_style: 'organic', temperature: '220' } });
        expect(() => jobs.save({ overrides: { more: { perimeters: 'many' } } })).toThrow('perimeters: "many" must be a whole number');
        expect(() => jobs.save({ overrides: { more: { support_material_style: 'tree' } } })).toThrow(/one of grid, snug, organic/);
        expect(() => jobs.save({ overrides: { more: { nozzle_diameter: '0.6' } } })).toThrow(/printer setting/);
        expect(() => jobs.save({ overrides: { more: { warp_drive: '1' } } })).toThrow('There is no setting "warp_drive" in PrusaSlicer 2.9.2');
        expect(() => jobs.save({ overrides: { more: { post_process: '/bin/true' } } })).toThrow(/runs other programs/);
        // A refused change leaves the job as it was; null takes them all away.
        expect(store.get().printJob!.overrides.more).toEqual({ support_material_style: 'organic', temperature: '220' });
        jobs.save({ overrides: { more: null } });
        expect(store.get().printJob!.overrides).toEqual({ infill: 15 });
        // An old project's job, with only the four typed overrides, is taken as it is.
        store.mutate((draft) => {
            draft.printJob = { printer: 'Tronxy X5SA 400 Bowden 0.4', process: '0.20 mm Standard @Tronxy', filament: 'PLA @Tronxy', plate: [], overrides: { layerHeight: 0.15, supports: true } };
        });
        expect(jobs.save({ overrides: { brim: 2 } }).overrides).toEqual({ layerHeight: 0.15, supports: true, brim: 2 });
    });

    it.skipIf(!real)('slices with other settings for this print: perimeters, and organic supports', { timeout: 120000 }, async () => {
        const { jobs, exports } = setup();
        jobs.save({ plate: [{ partId: 'cube', copies: 1 }], overrides: { layerHeight: 0.3, more: { perimeters: '5', thin_walls: '1' } } });
        const first = await jobs.slice();
        const gcode = readFileSync(join(exports, first.file), 'utf8');
        expect(gcode).toMatch(/^; perimeters = 5$/m);
        expect(gcode).toMatch(/^; thin_walls = 1$/m);
        jobs.save({ overrides: { supports: true, more: { perimeters: null, thin_walls: null, support_material_style: 'organic', support_material_threshold: '30' } } });
        // Two results in the same second share a name: the second waits for the next.
        await new Promise((r) => setTimeout(r, 1100));
        const second = await jobs.slice();
        const organic = readFileSync(join(exports, second.file), 'utf8');
        expect(organic).toMatch(/^; support_material_style = organic$/m);
        expect(organic).toMatch(/^; support_material = 1$/m);
        expect(organic).toMatch(/^; support_material_threshold = 30$/m);
        expect(organic).toMatch(/^; perimeters = 3$/m);
    });

    it.skipIf(!real)('cancels a slice that is running', { timeout: 60000 }, async () => {
        const { jobs } = setup();
        jobs.save({ plate: [{ partId: 'cube', copies: 30 }], overrides: { layerHeight: 0.1 } });
        const running = jobs.slice();
        // Once the slicer reports progress, so the running program is stopped.
        const stop = setInterval(() => (jobs.progress()?.percent ?? 0) > 0 && jobs.cancel(), 5);
        await expect(running).rejects.toThrow('Slicing was cancelled');
        clearInterval(stop);
        expect(jobs.cancel()).toBe(false);
    });

    it('answers the routes with plain errors', async () => {
        const { jobs } = setup(missing);
        const app = Fastify();
        registerPrintRoutes(app, jobs);
        const state = (await app.inject({ method: 'GET', url: '/api/print' })).json();
        expect(state).toMatchObject({ slicer: null, install: 'sudo apt install prusa-slicer', result: null, progress: null });
        expect(state.profiles.printer).toHaveLength(1);
        const put = await app.inject({ method: 'PUT', url: '/api/print/job', payload: { overrides: { infill: -1 } } });
        expect(put.statusCode).toBe(400);
        expect(put.json().error).toMatch(/infill/);
        const name = encodeURIComponent('0.20 mm Standard @Tronxy');
        expect((await app.inject({ method: 'GET', url: `/api/print/profiles/process/${name}` })).json().values.layer_height).toBe('0.2');
        const dup = (await app.inject({ method: 'POST', url: `/api/print/profiles/process/${name}/duplicate`, payload: {} })).json();
        expect(dup.name).toBe('0.20 mm Standard @Tronxy copy');
        await app.inject({ method: 'PUT', url: '/api/print/job', payload: { process: '0.20 mm Standard @Tronxy' } });
        const renamed = (await app.inject({ method: 'POST', url: `/api/print/profiles/process/${name}/rename`, payload: { to: 'Standard' } })).json();
        expect(renamed.job.process).toBe('Standard');
        const saved = await app.inject({ method: 'PUT', url: '/api/print/profiles/process/Fine', payload: { values: { layer_height: 0.1 } } });
        expect(saved.json().profile).toMatchObject({ name: 'Fine', layerHeight: 0.1 });
        expect((await app.inject({ method: 'DELETE', url: '/api/print/profiles/process/Fine' })).json().profiles.process.map((p: { name: string }) => p.name))
            .toEqual(['0.12 mm Fine @Tronxy', '0.20 mm Standard @Tronxy copy', '0.28 mm Draft @Tronxy', 'Standard']);
        expect((await app.inject({ method: 'GET', url: '/api/print/profiles/resin/x' })).json().error).toMatch(/no kind of profile/);
        expect((await app.inject({ method: 'GET', url: '/api/print/layers' })).statusCode).toBe(404);
        expect((await app.inject({ method: 'POST', url: '/api/print/slice' })).json().error).toMatch(/not found/);
        expect((await app.inject({ method: 'GET', url: '/api/print/progress' })).json()).toEqual({});
    });
});
