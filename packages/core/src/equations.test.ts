import { describe, expect, it } from 'vitest';
import { evaluateEquation, evaluateVariables, equationVariables, isEquation, renameInEquation, variableNameError } from './equations';

describe('global variables', () => {
    it('works out variables in any order', () => {
        const r = evaluateVariables([{ name: 'width', expression: 'wall * 10' }, { name: 'wall', expression: '2' }]);
        expect(r.values).toEqual({ width: 20, wall: 2 });
        expect(r.errors).toEqual({});
    });
    it('reports a variable that refers to itself, and the ones that use it', () => {
        const r = evaluateVariables([{ name: 'a', expression: 'b + 1' }, { name: 'b', expression: 'a' }, { name: 'c', expression: '3' }]);
        expect(Object.keys(r.errors).sort()).toEqual(['a', 'b']);
        expect(r.values).toEqual({ c: 3 });
    });
    it('reads units, quoted names and degrees', () => {
        const vars = evaluateVariables([{ name: 'Wall', expression: '1in + 3mm + 5cm' }]);
        expect(vars.values.wall).toBeCloseTo(78.4, 9);
        expect(evaluateEquation('= "Wall" / 2', vars)).toEqual({ value: 39.2 });
        expect((evaluateEquation('=sin(30)') as { value: number }).value).toBeCloseTo(0.5, 12);
        expect((evaluateEquation('=arctan(1)') as { value: number }).value).toBeCloseTo(45, 12);
        expect((evaluateEquation('1rad') as { value: number }).value).toBeCloseTo(180 / Math.PI, 12);
    });
    it('keeps fine values', () => {
        expect(evaluateEquation('=0.0001 + 0.00001')).toEqual({ value: 0.00011 });
    });
    it('says what is wrong', () => {
        expect(evaluateEquation('=nope * 2')).toEqual({ error: 'Unknown name “nope” at “nope * 2”' });
        const vars = evaluateVariables([{ name: 'a', expression: '1/0' }]);
        expect('error' in evaluateEquation('=a', vars)).toBe(true);
        expect('error' in evaluateEquation('=1/0')).toBe(true);
    });
    it('checks names', () => {
        expect(variableNameError('wall')).toBeNull();
        expect(variableNameError('2wall')).not.toBeNull();
        expect(variableNameError('sin')).not.toBeNull();
        expect(variableNameError('pi')).not.toBeNull();
        // A unit only counts against a number: m is a fine name (a gear's module).
        expect(variableNameError('m')).toBeNull();
        expect(evaluateEquation('=2m + 2 * m', evaluateVariables([{ name: 'm', expression: '1.5' }]))).toEqual({ value: 2003 });
        expect(variableNameError('Wall', ['wall'])).not.toBeNull();
    });
    it('finds and renames the variables of an equation', () => {
        expect(isEquation(' =wall')).toBe(true);
        expect(isEquation('12')).toBe(false);
        expect(equationVariables('= wall * "Width" + sin(wall)', ['wall', 'width', 'sin'])).toEqual(['wall', 'width']);
        expect(renameInEquation('=wall * "Wall" + wallet', 'wall', 'thickness')).toBe('=thickness * "thickness" + wallet');
    });
});
