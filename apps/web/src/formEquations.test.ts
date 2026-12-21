import { describe, expect, it } from 'vitest';
import type { Project } from '@jarvis/core';
import { evaluateVariables } from '@jarvis/core/equations';
import {
    equationErrorsText, newStepOf, resolveValues, sameNumbers, stepEquationsOf, withoutEquationKeys,
} from './formEquations';
import type { Field } from './toolDefs/types';

const variables = evaluateVariables([{ name: 'wall', expression: '2' }, { name: 'tiny', expression: '0.00001' }]);
const fields: Field[] = [
    { key: 'depth', label: 'Depth', kind: 'number' },
    { key: 'r', label: 'Radius', kind: 'number', show: (v) => v.shape === 'round' },
    { key: 'pos', label: 'Position', kind: 'vec' },
    { key: 'name', label: 'Name', kind: 'text' },
    { key: 'shape', label: 'Shape', kind: 'select' },
];

describe('resolveValues', () => {
    it('works out equations in number and vector fields and keeps them by key', () => {
        const r = resolveValues(fields, {
            depth: '=wall*10', pos0: '1', pos1: '="Wall"/2 + 3mm', pos2: '=1in', name: '=wall', shape: 'box',
        }, variables);
        expect(r.values).toMatchObject({ depth: '20', pos0: '1', pos1: '4', pos2: '25.4', name: '=wall' });
        expect(r.equations).toEqual({ depth: '=wall*10', pos1: '="Wall"/2 + 3mm', pos2: '=1in' });
        expect(r.errors).toEqual({});
    });

    it('never rounds the worked-out value', () => {
        const r = resolveValues(fields, { depth: '=tiny*3', shape: 'box' }, variables);
        expect(r.values.depth).toBe(String(0.00001 * 3));
        expect(resolveValues(fields, { depth: '=1/3', shape: 'box' }, variables).values.depth).toBe(String(1 / 3));
    });

    it('reports errors of shown fields and leaves their text', () => {
        const r = resolveValues(fields, { depth: '=nothing+1', shape: 'box' }, variables);
        expect(r.values.depth).toBe('=nothing+1');
        expect(Object.keys(r.errors)).toEqual(['depth']);
        expect(r.equations).toEqual({});
        expect(equationErrorsText(fields, r.errors)).toMatch(/^Depth: /);
    });

    it('works out hidden fields but keeps no equation or error for them', () => {
        const hidden = resolveValues(fields, { r: '=wall', shape: 'box' }, variables);
        expect(hidden.values.r).toBe('2');
        expect(hidden.equations).toEqual({});
        const broken = resolveValues(fields, { r: '=nope', shape: 'box' }, variables);
        expect(broken.errors).toEqual({});
        expect(resolveValues(fields, { r: '=wall', shape: 'round' }, variables).equations).toEqual({ r: '=wall' });
    });

    it('leaves plain numbers as typed', () => {
        const r = resolveValues(fields, { depth: '12.00010', shape: 'box' }, variables);
        expect(r.values.depth).toBe('12.00010');
        expect(r.equations).toEqual({});
    });
});

describe('equation helpers', () => {
    it('drops patch keys that hold an equation', () => {
        expect(withoutEquationKeys({ a: '=wall', b: '3' }, { a: '5', b: '6', c: '7' })).toEqual({ b: '6', c: '7' });
        expect(withoutEquationKeys({ a: '1' }, undefined)).toEqual({});
    });

    it('compares worked-out numbers within a millionth', () => {
        expect(sameNumbers({ d: String(1 / 3) }, { d: '0.333333' }, ['d'])).toBe(true);
        expect(sameNumbers({ d: '0.0001' }, { d: '0' }, ['d'])).toBe(false);
        expect(sameNumbers({ d: '=broken' }, { d: '1' }, ['d'])).toBe(true);
    });
});

const project = (parts: unknown[]): Project => ({ parts } as unknown as Project);

describe('newStepOf', () => {
    const before = project([{ id: 'p1', shape: { kind: 'box' }, features: [{ id: 'f1' }] }]);

    it('finds the one new feature', () => {
        const after = project([{ id: 'p1', shape: { kind: 'box' }, features: [{ id: 'f1' }, { id: 'f2' }] }]);
        expect(newStepOf(before, after)).toEqual({ partId: 'p1', featureId: 'f2' });
        expect(newStepOf(before, before)).toBe('none');
    });

    it('takes a new part as its base body, or its only step when the part is empty', () => {
        const box = project([...before.parts, { id: 'p2', shape: { kind: 'box' } }]);
        expect(newStepOf(before, box)).toEqual({ partId: 'p2', featureId: null });
        const empty = project([...before.parts, { id: 'p2', shape: { kind: 'empty' }, features: [{ id: 's1' }] }]);
        expect(newStepOf(before, empty)).toEqual({ partId: 'p2', featureId: 's1' });
    });

    it('cannot tell when more than one step appeared', () => {
        const after = project([{ id: 'p1', shape: { kind: 'box' }, features: [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }] }]);
        expect(newStepOf(before, after)).toBe('unclear');
    });

    it('reads the equations kept with a step', () => {
        const p = project([{ id: 'p1', shape: { kind: 'box' }, equations: { w: '=wall' }, features: [{ id: 'f1', equations: {} }] }]);
        expect(stepEquationsOf(p, { partId: 'p1', featureId: null })).toEqual({ w: '=wall' });
        expect(stepEquationsOf(p, { partId: 'p1', featureId: 'f1' })).toBeUndefined();
    });
});
