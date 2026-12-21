import { rmSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const dir = await vi.hoisted(async () => {
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const d = mkdtempSync(path.join(os.tmpdir(), 'jarvis-equations-test-'));
    process.env.JARVIS_PROJECTS_DIR = d;
    return d;
});

import { ProjectStore } from './store.js';
import { createTools, type StudioTool } from './tools.js';

let store: ProjectStore;
let tools: StudioTool[];

function run(name: string, args: unknown = {}): string {
    const found = tools.find((t) => t.name === name);
    if (!found) {
        throw new Error(`no tool ${name}`);
    }
    return found.run(args);
}

const part = () => store.get().parts.find((p) => p.id === 'plate')!;

beforeEach(() => {
    store = new ProjectStore();
    tools = createTools(store);
    store.remove('scratch');
    run('project_new', { name: 'Scratch' });
    run('parts_add', {
        parts: [{
            name: 'Plate',
            shape: { kind: 'box', size: [40, 4, 40] },
            position: [0, 2, 0],
            material: { color: '#333333', metalness: 0, roughness: 0.6 },
            features: [{ op: 'fillet', radius: 1, name: 'A' }],
        }],
    });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('variables and equations tools', () => {
    it('keeps the variables with the project and lists their values', () => {
        const text = run('variables_set', { variables: [{ name: ' width ', expression: '= wall * 10' }, { name: 'wall', expression: '2', comment: 'sheet' }] });
        expect(text).toBe('width = wall * 10 (20)\nwall = 2 (2)  // sheet');
        expect(store.get().variables).toEqual([{ name: 'width', expression: 'wall * 10' }, { name: 'wall', expression: '2', comment: 'sheet' }]);
        expect(run('variables_get')).toBe(text);
        run('variables_set', { variables: [] });
        expect(store.get().variables).toBeUndefined();
    });
    it('refuses a bad or repeated name', () => {
        expect(() => run('variables_set', { variables: [{ name: 'sin', expression: '1' }] })).toThrow();
        expect(() => run('variables_set', { variables: [{ name: 'a', expression: '1' }, { name: 'A', expression: '2' }] })).toThrow();
    });
    it('keeps equations with a step and with the base body, through later edits of the step', () => {
        run('variables_set', { variables: [{ name: 'r', expression: '1.5' }] });
        const id = part().features![0].id;
        run('equations_set', { partId: 'plate', featureId: id, equations: { radius: '= r * 2' } });
        expect(part().features![0].equations).toEqual({ radius: '= r * 2' });
        run('features_update', { partId: 'plate', updates: [{ id, radius: 3 }] });
        expect(part().features![0].equations).toEqual({ radius: '= r * 2' });
        run('equations_set', { partId: 'plate', equations: { size0: '=r*20' } });
        expect(part().equations).toEqual({ size0: '=r*20' });
        expect(() => run('equations_set', { partId: 'plate', featureId: id, equations: { radius: '=nope' } })).toThrow();
        run('equations_set', { partId: 'plate', featureId: id, equations: {} });
        expect(part().features![0].equations).toBeUndefined();
    });
});
