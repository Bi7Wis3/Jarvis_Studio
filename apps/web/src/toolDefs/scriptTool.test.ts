import { describe, expect, it, vi } from 'vitest';
import type { Part } from '@jarvis/core';
import { editorFor, noEditTool, type ToolDef } from '../toolDefs';
import { scriptEdit } from './create';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

describe('coded bodies', () => {
    const part = { id: 'p', name: 'P', position: [0, 0, 0], rotation: [0, 0, 0], material: { color: '#fff' },
        shape: { kind: 'script', code: 'return r.makeBaseBox(params.w, 1, 1);', params: { w: 2 }, size: [2, 1, 1] } } as unknown as Part;

    it('open in a form instead of the no-editor note', () => {
        const tool = editorFor(part, null);
        expect(tool).not.toBe(noEditTool);
        expect((tool as ToolDef).id).toBe('script');
    });

    it('reads the dimensions and code back from the form, at full precision', () => {
        expect(scriptEdit({ 'p.w': '2.0001', code: 'return 1;' })).toEqual({ params: { w: 2.0001 }, code: 'return 1;' });
        expect(() => scriptEdit({ 'p.w': 'x', code: 'return 1;' })).toThrow();
        expect(() => scriptEdit({ code: ' ' })).toThrow();
    });
});
