// Options > Printing on the server: the g-code folder, the default printer and each printer's defaults, new printers
// from a few facts, and the settings following profiles renamed or deleted.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import type { Part, Project } from '@jarvis/core';
import { DEFAULT_SETTINGS, type PrintingSettings } from '@jarvis/core/settings';
import type { MeshService } from '../meshes.js';
import { ProjectStore } from '../store.js';
import { PrinterConnectionStore } from './printer/connectionStore.js';
import { PrintJobs } from './printJobs.js';
import { PrintProfileStore } from './profileStore.js';
import { registerPrintRoutes } from './routes.js';
import type { Slicer } from './slicer.js';

const dir = mkdtempSync(join(tmpdir(), 'print-setup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TRONXY = 'Tronxy X5SA 400 Bowden 0.4';
const STANDARD = '0.20 mm Standard @Tronxy';
const FINE = '0.12 mm Fine @Tronxy';
const PLA = 'PLA @Tronxy';
const PETG = 'PETG @Tronxy';
const TEST_220 = { name: 'Test 220', bed: [220, 220, 250], origin: 'front-left', nozzle: 0.4, firmware: 'marlin2', heatedBed: true, bowden: false };

function box(s: number) {
    const positions = new Float32Array([-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1].map((v) => (v * s) / 2));
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
    return { positions, indices };
}

/** A slicer that writes a few lines of g-code where it is told. */
const writing: Slicer = {
    id: 'fake', name: 'PrusaSlicer', install: 'sudo apt install prusa-slicer', find: () => ({ path: '/fake', version: '2.9.2' }),
    slice: async (request) => {
        writeFileSync(request.output, 'G28\nG1 Z0.2\n');
        return { file: request.output, warnings: [] };
    },
};

function setup(slicer: Slicer = writing) {
    const project = { name: 'Setup test', parts: [{ id: 'cube', name: 'Cube', position: [0, 0, 0], rotation: [0, 0, 0], features: [], shape: { kind: 'box', size: [1, 1, 1] } } as unknown as Part], view: {} } as unknown as Project;
    const store = ProjectStore.scratch(project);
    const meshes = { ready: async () => { }, meshFor: () => box(20) } as unknown as MeshService;
    const root = mkdtempSync(join(dir, 'case-'));
    const profiles = new PrintProfileStore(join(root, 'print'));
    const exports = join(root, 'exports');
    let printing: PrintingSettings = structuredClone(DEFAULT_SETTINGS.printing);
    const jobs = new PrintJobs(store, meshes, profiles, slicer, exports, () => printing);
    const connections = new PrinterConnectionStore(join(root, 'printers.json'));
    const app = Fastify();
    registerPrintRoutes(app, jobs, { savePrinting: (next) => { printing = next; }, connections });
    return {
        store, jobs, profiles, exports, root, app, connections,
        set: (p: Partial<PrintingSettings>) => { printing = { ...printing, ...p }; },
        printing: () => printing,
    };
}

describe('Options > Printing on the server', () => {
    it('makes a printer from a few facts, refusing a name that is taken, and its summary is those facts', async () => {
        const { app, profiles } = setup();
        const made = await app.inject({ method: 'POST', url: '/api/print/printers', payload: TEST_220 });
        expect(made.statusCode).toBe(200);
        expect(made.json().profile).toEqual({ kind: 'printer', name: 'Test 220', bed: [220, 220, 250], bedOrigin: [0, 0], nozzle: 0.4 });
        expect(made.json().profiles.printer.map((p: { name: string }) => p.name)).toEqual(['Test 220', TRONXY]);
        const values = profiles.read('printer', 'Test 220').values;
        expect(values).toMatchObject({ gcode_flavor: 'marlin2', retract_length: '0.8', max_layer_height: '0.3', printer_technology: 'FFF' });
        expect(values.start_gcode).toContain('G28 ; home all axes');
        const again = await app.inject({ method: 'POST', url: '/api/print/printers', payload: { ...TEST_220, name: 'test 220' } });
        expect(again.json().error).toBe('There is already a printer profile "test 220"');
        expect((await app.inject({ method: 'POST', url: '/api/print/printers', payload: { ...TEST_220, name: 'X', bed: [220, -1, 250] } })).json().error)
            .toBe('The bed depth (Y) must be more than 0 mm');
        expect((await app.inject({ method: 'POST', url: '/api/print/printers', payload: { ...TEST_220, name: 'X', firmware: 'grbl' } })).json().error)
            .toMatch(/^The firmware must be one of/);
        expect((await app.inject({ method: 'POST', url: '/api/print/printers', payload: { ...TEST_220, name: '' } })).json().error).toBe('The profile needs a name');
        const centred = (await app.inject({ method: 'POST', url: '/api/print/printers', payload: { ...TEST_220, name: 'Delta', origin: 'centre', bed: ['180', '180', '300'] } })).json();
        expect(centred.profile).toMatchObject({ bed: [180, 180, 300], bedOrigin: [-90, -90] });
    });

    it('starts a new job on the default printer with its defaults, and follows the printer to its defaults', () => {
        const { jobs, store, set, profiles } = setup();
        profiles.create('printer', 'Test 220', { bed_shape: '0x0,220x0,220x220,0x220', max_print_height: '250' });
        // Nothing set: the first printer and the everyday profiles, as before.
        expect(jobs.job()).toMatchObject({ printer: 'Test 220', process: STANDARD, filament: PLA });
        set({ defaultPrinter: TRONXY, printers: { 'Test 220': { process: FINE, filament: PETG, connection: '' } } });
        expect(jobs.job()).toMatchObject({ printer: TRONXY, process: STANDARD, filament: PLA });
        set({ defaultPrinter: 'Test 220' });
        expect(jobs.job()).toMatchObject({ printer: 'Test 220', process: FINE, filament: PETG });
        // Defaults that no longer exist, or a default printer that does not: as before.
        set({ defaultPrinter: 'Gone', printers: { [TRONXY]: { process: 'Gone', filament: PETG, connection: '' }, 'Test 220': { process: FINE, filament: PETG, connection: '' } } });
        expect(jobs.job()).toMatchObject({ printer: 'Test 220', process: FINE, filament: PETG });

        // Another printer: what was still that printer's default follows to the new one's.
        let job = jobs.save({ printer: TRONXY });
        expect(job).toMatchObject({ printer: TRONXY, process: STANDARD, filament: PETG });
        job = jobs.save({ printer: 'Test 220' });
        expect(job).toMatchObject({ printer: 'Test 220', process: FINE, filament: PETG });
        // A profile chosen by hand stays when the printer changes.
        jobs.save({ process: '0.28 mm Draft @Tronxy' });
        expect(jobs.save({ printer: TRONXY })).toMatchObject({ printer: TRONXY, process: '0.28 mm Draft @Tronxy', filament: PETG });
        // And a change that names them wins.
        expect(jobs.save({ printer: 'Test 220', process: STANDARD })).toMatchObject({ process: STANDARD, filament: PETG });
        expect(store.get().printJob).toMatchObject({ printer: 'Test 220', process: STANDARD });
    });

    it('keeps the default printer and each printer\'s defaults in step with profiles renamed and deleted', async () => {
        const { app, printing, set } = setup();
        await app.inject({ method: 'POST', url: '/api/print/printers', payload: TEST_220 });
        set({ defaultPrinter: 'Test 220', printers: { 'Test 220': { process: FINE, filament: PLA, connection: 'abc' }, [TRONXY]: { process: STANDARD, filament: '', connection: '' } } });
        const enc = encodeURIComponent;
        const renamed = (await app.inject({ method: 'POST', url: `/api/print/profiles/printer/${enc('Test 220')}/rename`, payload: { to: 'Shop' } })).json();
        expect(renamed.printing).toEqual({ ...printing(), defaultPrinter: 'Shop' });
        expect(printing().printers).toEqual({ Shop: { process: FINE, filament: PLA, connection: 'abc' }, [TRONXY]: { process: STANDARD, filament: '', connection: '' } });
        await app.inject({ method: 'POST', url: `/api/print/profiles/filament/${enc(PLA)}/rename`, payload: { to: 'PLA' } });
        expect(printing().printers.Shop.filament).toBe('PLA');
        // The Tronxy only set its print settings: deleted, it sets nothing.
        await app.inject({ method: 'DELETE', url: `/api/print/profiles/process/${enc(STANDARD)}` });
        expect(printing().printers).toEqual({ Shop: { process: FINE, filament: 'PLA', connection: 'abc' } });
        const deleted = (await app.inject({ method: 'DELETE', url: '/api/print/profiles/printer/Shop' })).json();
        expect(deleted.printing).toEqual({ ...DEFAULT_SETTINGS.printing });
    });

    it('writes g-code to the folder set, made if missing, serves it from there, and refuses one that cannot be written', async () => {
        const { app, jobs, set, root, exports } = setup();
        await app.inject({ method: 'PUT', url: '/api/print/job', payload: { plate: [{ partId: 'cube', copies: 1 }] } });
        const folder = join(root, 'gcode', 'deep');
        set({ outputFolder: folder });
        const result = await jobs.slice();
        expect(existsSync(join(folder, result.file))).toBe(true);
        expect(existsSync(exports)).toBe(false);
        expect(jobs.gcodePath(result.file)).toBe(join(folder, result.file));
        const served = await app.inject({ method: 'GET', url: `/api/print/gcode/${result.file}` });
        expect(served.statusCode).toBe(200);
        expect(served.body).toBe(readFileSync(join(folder, result.file), 'utf8'));
        // The folder changed later: the last slice is still found where it went.
        set({ outputFolder: '' });
        expect(jobs.gcodePath(result.file)).toBe(join(folder, result.file));
        const setupState = (await app.inject({ method: 'GET', url: '/api/print/setup' })).json();
        expect(setupState.output).toEqual({ folder: exports, exportsFolder: exports, problem: null });

        const file = join(root, 'a-file');
        writeFileSync(file, 'x');
        set({ outputFolder: file });
        await expect(jobs.slice()).rejects.toThrow(`The g-code folder ${file} cannot be made (EEXIST): choose another in Options > Printing`);
        const locked = join(root, 'locked');
        set({ outputFolder: join(locked, 'inside') });
        mkdirSync(locked);
        chmodSync(locked, 0o500);
        try {
            // Root may write anywhere; the refusal is only checked where the folder really is read-only.
            if (process.getuid?.() !== 0) {
                await expect(jobs.slice()).rejects.toThrow(/cannot be made \(EACCES\): choose another in Options > Printing/);
                set({ outputFolder: locked });
                expect(jobs.outputProblem()).toBe(`The g-code folder ${locked} cannot be written to`);
            }
        } finally {
            chmodSync(locked, 0o700);
        }
    });

    it('answers everything the Printing page shows in one go', async () => {
        const { app, connections, set } = setup();
        const saved = connections.save({ name: 'Shop', host: '127.0.0.1', port: 8080 });
        set({ defaultPrinter: TRONXY });
        const state = (await app.inject({ method: 'GET', url: '/api/print/setup' })).json();
        expect(state).toMatchObject({
            slicer: { name: 'PrusaSlicer', version: '2.9.2' }, slicerProblem: null, install: 'sudo apt install prusa-slicer',
            connections: [saved], printing: { defaultPrinter: TRONXY },
        });
        expect(state.profiles.printer.map((p: { name: string }) => p.name)).toEqual([TRONXY]);
        expect(state.unpacked).toMatch(/\.cache\/jarvis-print\/prusa-slicer$/);
    });

    it('checks a program through the route without saving it, and says why a set one is not used', async () => {
        const tried: string[] = [];
        const checking: Slicer = {
            ...writing, find: () => null, where: () => ({ path: null, source: 'setting', error: 'The slicer set in Options > Printing (/x) does not exist' }),
            check: async (path) => {
                tried.push(path);
                return path === '/ok' ? { found: { path, version: '2.9.2' } } : { found: null, error: 'That path does not exist' };
            },
        };
        const { app, jobs } = setup(checking);
        expect((await app.inject({ method: 'POST', url: '/api/print/slicer/check', payload: { path: '/ok' } })).json()).toEqual({ found: { path: '/ok', version: '2.9.2' } });
        expect((await app.inject({ method: 'POST', url: '/api/print/slicer/check', payload: { path: '/no' } })).json()).toEqual({ found: null, error: 'That path does not exist' });
        expect((await app.inject({ method: 'POST', url: '/api/print/slicer/check', payload: {} })).json().error).toBe('Give the path of the program to check');
        expect(tried).toEqual(['/ok', '/no']);
        const state = (await app.inject({ method: 'GET', url: '/api/print' })).json();
        expect(state).toMatchObject({ slicer: null, slicerProblem: 'The slicer set in Options > Printing (/x) does not exist' });
        await app.inject({ method: 'PUT', url: '/api/print/job', payload: { plate: [{ partId: 'cube', copies: 1 }] } });
        await expect(jobs.slice()).rejects.toThrow('The slicer set in Options > Printing (/x) does not exist');
    });

    it('tells a connection removed to the settings', () => {
        const { connections } = setup();
        const removed: string[] = [];
        connections.onRemove = (id) => removed.push(id);
        const c = connections.save({ name: 'Shop', host: '127.0.0.1', port: 8080 });
        connections.remove(c.id);
        expect(removed).toEqual([c.id]);
    });
});
