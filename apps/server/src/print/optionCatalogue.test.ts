import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { layoutKeys, leftOut, optionValueProblem, PRINT_LAYOUT, resolveLayout } from '@jarvis/core/print';
import type { Project } from '@jarvis/core';
import type { MeshService } from '../meshes.js';
import { ProjectStore } from '../store.js';
import { PrintJobs } from './printJobs.js';
import { PrintProfileStore } from './profileStore.js';
import { PrusaSlicer } from './prusaSlicer.js';
import { registerPrintRoutes } from './routes.js';
import type { Slicer } from './slicer.js';

const slicer = new PrusaSlicer();
const real = slicer.find();
const dir = mkdtempSync(join(tmpdir(), 'print-options-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function jobs(with_: Slicer) {
    const store = ProjectStore.scratch({ name: 'Options test', parts: [], view: {} } as unknown as Project);
    return new PrintJobs(store, {} as MeshService, new PrintProfileStore(join(mkdtempSync(join(dir, 'p-')), 'print')), with_, dir);
}

describe('the installed slicer\'s settings', () => {
    it.skipIf(!real)('are read once, and our layout fits them: every key known, none twice, nothing left over', { timeout: 60000 }, () => {
        const catalogue = slicer.catalogue()!;
        expect(slicer.catalogue()).toBe(catalogue);
        expect(catalogue.version).toBe(real!.version);
        const keys = new Set(catalogue.options.map((o) => o.key));
        const listed = layoutKeys(PRINT_LAYOUT);
        expect(listed.filter((k, i) => listed.indexOf(k) !== i)).toEqual([]);
        if (catalogue.version.startsWith('2.9')) {
            // The table was written against 2.9: every key it lists is one the slicer has.
            expect(listed.filter((k) => !keys.has(k))).toEqual([]);
        }
        expect(catalogue.options.filter((o) => leftOut(o.key))).toEqual([]);
        const { pages, placed, more } = resolveLayout(catalogue);
        const shown = Object.values(pages).flatMap((ps) => ps.flatMap((p) => p.groups.flatMap((g) => g.rows.map((r) => r.key))));
        expect(new Set(shown)).toEqual(keys);
        expect(shown).toHaveLength(keys.size);
        expect(placed + more).toBe(keys.size);
        // A record for the report: how many settings there are and where they went.
        console.log(`PrusaSlicer ${catalogue.version}: ${keys.size} settings, ${placed} placed by our table, ${more} under More`);
        const get = (key: string) => catalogue.options.find((o) => o.key === key)!;
        expect(get('layer_height')).toMatchObject({ type: 'float', unit: 'mm', default: '0.3' });
        expect(get('layer_height').help.length).toBeGreaterThan(20);
        expect(get('support_material_style')).toMatchObject({ type: 'enum', choices: ['grid', 'snug', 'organic'] });
        expect(get('fill_density')).toMatchObject({ type: 'percent', default: '20%' });
        expect(get('first_layer_height').type).toBe('floatOrPercent');
        expect(get('perimeters').type).toBe('int');
        expect(get('temperature')).toMatchObject({ type: 'list', item: 'int' });
        expect(get('wipe')).toMatchObject({ type: 'list', item: 'bool' });
        expect(get('bed_shape').type).toBe('points');
        expect(get('start_gcode').type).toBe('text');
        expect(get('start_filament_gcode')).toMatchObject({ type: 'list', item: 'text' });
        expect(get('filament_retract_length')).toMatchObject({ nullable: true, default: 'nil' });
        expect(get('layer_gcode').type).toBe('text');
        // The slicer's own defaults are values of the types our table gives them.
        const wrong = catalogue.options.filter((o) => o.default !== '' && optionValueProblem(o, o.default)).map((o) => `${o.key} = ${o.default}`);
        expect(wrong).toEqual([]);
    });

    it.skipIf(!real)('are answered at /api/print/options with our layout', { timeout: 60000 }, async () => {
        const app = Fastify();
        registerPrintRoutes(app, jobs(slicer));
        const answer = (await app.inject({ method: 'GET', url: '/api/print/options' })).json();
        expect(answer.version).toBe(real!.version);
        expect(answer.layout.process[0].title).toBe('Layers and perimeters');
        expect(answer.kindOf.support_material_style).toBe('process');
        expect(answer.kindOf.temperature).toBe('filament');
        expect(answer.kindOf.bed_shape).toBe('printer');
        expect(answer.options.length).toBe(answer.placed + answer.more);
    });

    it('are refused plainly without the slicer', async () => {
        const missing: Slicer = { id: 'none', name: 'PrusaSlicer', install: 'sudo apt install prusa-slicer', find: () => null, catalogue: () => null, slice: () => Promise.reject(new Error('no')) };
        const app = Fastify();
        registerPrintRoutes(app, jobs(missing));
        const answer = await app.inject({ method: 'GET', url: '/api/print/options' });
        expect(answer.statusCode).toBe(400);
        expect(answer.json().error).toMatch(/not found on this computer.*sudo apt install prusa-slicer/);
    });
});
