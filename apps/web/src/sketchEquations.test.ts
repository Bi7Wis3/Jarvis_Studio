import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchConstraint, SketchGeometry } from '@jarvis/core';
import { evaluateVariables } from '@jarvis/core/equations';
import { loadSolver, measure } from './solver';
import { addConstraint, addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { hasEquations, reevaluateSketch, sketchWithGeometry, withEquationValues } from './sketchEquations';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

/** A line from the origin, its length driven by `expression`. */
function lineWith(expression: string): { g: SketchGeometry; dim: string } {
    const l = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [40, 0] });
    const a = l.g.curves[0].kind === 'line' ? l.g.curves[0].a : '';
    let g = addConstraint(l.g, { kind: 'fix', point: a } as never).g;
    g = addConstraint(g, { kind: 'horizontal', line: l.id } as never).g;
    const d = addConstraint(g, { kind: 'length', line: l.id, value: 40, expression });
    return { g: d.g, dim: d.id };
}

const valueOf = (g: SketchGeometry, id: string) => g.constraints.find((c) => c.id === id) as Extract<SketchConstraint, { value: number }>;

describe('sketch dimensions driven by equations', () => {
    it('sets the new value and solves the sketch with it, to the last digit', () => {
        const { g, dim } = lineWith('=wall*10');
        expect(hasEquations(g)).toBe(true);
        const r = reevaluateSketch(g, evaluateVariables([{ name: 'wall', expression: '2.00001' }]), 'Sketch1');
        expect(r.problems).toEqual([]);
        expect(r.changed).toBe(true);
        expect(valueOf(r.geometry, dim).value).toBe(20.0001);
        expect(valueOf(r.geometry, dim).expression).toBe('=wall*10');
        expect(measure(r.geometry, valueOf(r.geometry, dim))).toBeCloseTo(20.0001, 7);
        const saved = sketchWithGeometry({ plane: 'top', profiles: [] }, r.geometry);
        expect(saved.geometry).toBe(r.geometry);
        expect(saved.open?.length).toBe(1);
    });

    it('leaves a sketch alone when nothing changed', () => {
        const { g } = lineWith('=40');
        const r = reevaluateSketch(g, evaluateVariables([]));
        expect(r).toEqual({ geometry: g, changed: false, problems: [] });
    });

    it('keeps the value and reports an equation with an error', () => {
        const { g, dim } = lineWith('=gone*2');
        const r = withEquationValues(g, evaluateVariables([]), 'Sketch1');
        expect(r.changed).toBe(false);
        expect(valueOf(r.geometry, dim).value).toBe(40);
        expect(r.problems[0]).toMatch(/^Sketch1: =gone\*2: /);
    });

    it('leaves the sketch as it was when it cannot be solved with the new values', () => {
        const { g, dim } = lineWith('=wall');
        const r = reevaluateSketch(g, evaluateVariables([{ name: 'wall', expression: '0' }]), 'Sketch1');
        expect(r.changed).toBe(false);
        expect(r.geometry).toBe(g);
        expect(valueOf(r.geometry, dim).value).toBe(40);
        expect(r.problems[0]).toMatch(/^Sketch1: .*left as it was/);
    });
});
