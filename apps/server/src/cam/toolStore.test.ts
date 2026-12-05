import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { newTool } from '@jarvis/core/cam';
import { registerCamRoutes } from './routes.js';
import { camTools } from './tools.js';
import { ToolStore } from './toolStore.js';

const file = () => join(mkdtempSync(join(tmpdir(), 'cam-')), 'cam-tools.json');
const XML = '<tool-library><tool type="flat end mill" unit="millimeters" guid="{a}"><description>Two</description><nc number="1"/><body diameter="2"/></tool></tool-library>';

describe('tool store', () => {
    it('keeps libraries across restarts and imports without overwriting', () => {
        const path = file();
        const store = new ToolStore(path);
        const first = store.importHsmlib('Milling', XML);
        expect(first).toMatchObject({ added: 1, skipped: 0 });
        const tool = store.library('milling').tools[0];
        store.saveTool('Milling', { ...tool, description: 'Mine', body: { diameter: 2.0001 } });
        expect(store.importHsmlib('Milling', XML)).toMatchObject({ added: 0, skipped: 1 });
        const again = new ToolStore(path).library('Milling');
        expect(again.tools).toMatchObject([{ description: 'Mine', body: { diameter: 2.0001 } }]);
    });

    it('refuses bad tools and never writes over a file it cannot read', () => {
        const path = file();
        const store = new ToolStore(path);
        store.addLibrary('A');
        expect(() => store.addLibrary('a')).toThrow(/already/);
        const bad = newTool('flat end mill', 't', 1);
        bad.body.diameter = -1;
        expect(() => store.saveTool('A', bad)).toThrow(/0 or more|diameter/);
        expect(() => store.saveTool('A', { id: 'x' })).toThrow(/not complete/);

        writeFileSync(path, '{ half');
        const broken = new ToolStore(path);
        expect(() => broken.list()).toThrow(/cannot be read/);
        expect(() => broken.addLibrary('B')).toThrow(/cannot be read/);
        expect(readFileSync(path, 'utf8')).toBe('{ half');
    });

    it('answers the routes', async () => {
        const app = Fastify();
        registerCamRoutes(app, new ToolStore(file()));
        const imported = await app.inject({ method: 'POST', url: '/api/cam/import', payload: { name: 'M', xml: XML } });
        expect(imported.json().imported.added).toBe(1);
        const [library] = imported.json().libraries;
        const removed = await app.inject({ method: 'DELETE', url: `/api/cam/libraries/${library.id}/tools/a` });
        expect(removed.json().libraries[0].tools).toEqual([]);
        const refused = await app.inject({ method: 'POST', url: '/api/cam/import', payload: { name: 'M', xml: '<x/>' } });
        expect(refused.statusCode).toBe(400);
        expect(refused.json().error).toMatch(/tool library/);
        await app.close();
    });

    it('serves the assistant', () => {
        const tools = new Map(camTools(new ToolStore(file())).map((t) => [t.name, t]));
        expect(tools.get('cam_tool_save')!.run({ library: 'New', type: 'ball end mill', body: { diameter: 3 }, nc: {} })).toMatch(/T1 .*ball end mill.*D3/);
        expect(tools.get('cam_tools_list')!.run({})).toMatch(/New \(1 tools/);
    });
});
