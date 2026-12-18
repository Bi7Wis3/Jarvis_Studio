import { describe, expect, it, vi } from 'vitest';
import type { ExtrudeTarget, Feature } from '@jarvis/core';
import type { PickItem } from './pickField';
import { refItem } from './referenceDefs';
import { extrudeExtras, extrudeFields, extrudeOptions, extrudePatch, extrudeResets, extrudeValues } from './toolDefs/profileOptions';
import { targetItem, targetOf } from './extrudeTargets';
import type { Values } from './toolDefs';

// The sketcher's wasm URL only resolves in the browser.
vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

const steps = [{ id: 'p1', op: 'plane', name: 'Plane1', definition: { kind: 'offset', base: 'top', distance: 5 } }] as Feature[];
const face: PickItem = { kind: 'face', at: [1, 2, 3], normal: [0, 1, 0] };
const form = (patch: Values): Values => ({ direction: 'normal', mode: 'add', ...extrudeValues({}), ...patch });
const saved = (v: Values) => extrudeExtras(extrudeOptions(v, false, true), false);
const shown = (v: Values) => extrudeFields(() => true, () => false).filter((f) => !f.show || f.show(v)).map((f) => f.key);

describe('extrude: up to something picked', () => {
    it('shows the selection box of the end condition chosen', () => {
        expect(shown(form({ end: 'upToVertex' }))).toContain('toVertex');
        expect(shown(form({ end: 'upToSurface' }))).toContain('toSurface');
        expect(shown(form({ end: 'upToSurface' }))).not.toContain('offset');
        expect(shown(form({ end: 'offsetFromSurface' }))).toEqual(expect.arrayContaining(['toSurface', 'offset', 'offsetReverse', 'translateSurface']));
        expect(shown(form({ end: 'upToBody' }))).toContain('toBody');
        expect(shown(form({ end: 'upToBody' }))).not.toContain('distance');
        expect(shown(form({ second: true, end2: 'upToSurface' }))).toContain('toSurface2');
    });

    it('saves the pick and opens again with it', () => {
        const targets: [string, string, PickItem, ExtrudeTarget][] = [
            ['upToSurface', 'toSurface', face, { face: { at: [1, 2, 3], normal: [0, 1, 0] } }],
            ['upToSurface', 'toSurface', refItem('plane:p1', steps), { plane: { planeRef: 'p1' } }],
            ['upToSurface', 'toSurface', refItem('front', steps), { plane: 'front' }],
            ['upToBody', 'toBody', face, { face: { at: [1, 2, 3], normal: [0, 1, 0] } }],
            ['upToVertex', 'toVertex', { kind: 'vertex', at: [4, 5, 6] }, { vertex: [4, 5, 6] }],
            ['upToVertex', 'toVertex', refItem('origin', steps), { point: [0, 0, 0] }],
            ['upToVertex', 'toVertex', { kind: 'edge', at: [5, 0, 0], model: { geom: { type: 'line', a: [0, 0, 0], b: [10, 0, 0] }, click: [4, 0, 0] } },
                { edge: [5, 0, 0], shape: { type: 'line', a: [0, 0, 0], b: [10, 0, 0] } }],
        ];
        for (const [end, box, item, to] of targets) {
            const extras = saved(form({ end, [box]: [item] }));
            expect(extras).toEqual({ end, to });
            if (to && 'point' in to) {
                expect(targetOf('upToVertex', targetItem(to, steps))).toEqual(to);
            }
            const again = form(extrudeValues(extras as Parameters<typeof extrudeValues>[0], steps));
            expect(again.end).toBe(end);
            expect(saved(again)).toEqual(extras);
        }
    });

    it('saves the offset options, and both directions', () => {
        const v = form({ end: 'offsetFromSurface', toSurface: [face], offset: '2', offsetReverse: true, second: true, end2: 'upToSurface', toSurface2: [face] });
        expect(saved(v)).toEqual({
            end: 'offsetFromSurface', to: { face: { at: [1, 2, 3], normal: [0, 1, 0] } }, offset: 2, offsetReverse: true,
            second: { end: 'upToSurface', to: { face: { at: [1, 2, 3], normal: [0, 1, 0] } } },
        });
    });

    it('asks for the pick on OK, and clears the old one when the end condition changes', () => {
        expect(() => saved(form({ end: 'upToSurface' }))).toThrow(/Pick the face or plane/);
        const stored = { id: 'e', op: 'extrude', mode: 'add', sketchRef: 's', end: 'offsetFromSurface', to: { vertex: [0, 0, 0] }, offset: 2 } as unknown as Feature;
        expect(extrudeResets(stored, { distance: 5 }, false)).toEqual({ end: 'blind', to: null, offset: null });
    });

    it('keeps Mid plane to Blind and Through all', () => {
        expect(extrudePatch('end', form({ direction: 'symmetric', end: 'upToSurface' }))).toEqual({ through: false, direction: 'normal' });
        expect(extrudePatch('direction', form({ direction: 'symmetric', end: 'upToBody' }))).toEqual({ end: 'blind', through: false });
        expect(extrudePatch('end', form({ direction: 'symmetric', end: 'throughAll' }))).toEqual({ through: true });
    });
});
