import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, SketchConstraint } from '@jarvis/core';
import { evaluateVariables } from '@jarvis/core/equations';
import { loadSolver, measure } from './solver';
import { addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { applyDimension, editDimension, setDimText, setTool, sketchDown, sketchMove, sketchUp, useSketcher } from './sketcher';
import { useStudio } from './state';
import { updateSketchEquations } from './sketchEquations';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const TOL = 1;
const state = () => useSketcher.getState();
type Dim = Extract<SketchConstraint, { value: number }>;
const dims = () => state().geometry.constraints.filter((c): c is Dim => c.kind === 'length');

/** Drags a length dimension out of the 40 mm line and types `text` into its value box. */
function dimensionLine(text: string): void {
    sketchDown([20, 1.5], TOL);
    sketchMove([22, 9], TOL);
    sketchUp();
    setDimText(text);
    applyDimension();
}

describe('sketch dimension equations', () => {
    beforeEach(() => {
        useStudio.setState({ project: { variables: [{ name: 'wall', expression: '2' }] } as unknown as Project, history: null });
        useSketcher.setState({
            active: true, stage: 'draw', edit: null, geometry: addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [40, 0] }).g,
            labels: {}, picks: [], dimDraft: null, dimDrag: null, undo: [], redo: [],
        });
        setTool('dimension');
    });

    it('takes =wall*10 in the value box, keeps the equation and shows it again when edited', () => {
        dimensionLine('=wall*10');
        expect(state().dimDraft).toBeNull();
        const [d] = dims();
        expect(d).toMatchObject({ value: 20, expression: '=wall*10' });
        expect(measure(state().geometry, d)).toBeCloseTo(20, 9);
        editDimension(d.id);
        expect(state().dimDraft?.text).toBe('=wall*10');
        // A plain number drops the equation.
        setDimText('25');
        applyDimension();
        expect(dims()[0].value).toBe(25);
        expect(dims()[0].expression).toBeUndefined();
    });

    it('keeps the box open with the error when the equation cannot be worked out', () => {
        dimensionLine('=nothing*2');
        expect(state().dimDraft?.error).toBeTruthy();
        expect(dims()).toHaveLength(0);
    });

    it('gives the open sketch the new values when the variables change', async () => {
        dimensionLine('=wall*10');
        const problems = await updateSketchEquations(evaluateVariables([{ name: 'wall', expression: '3.00005' }]));
        expect(problems).toEqual([]);
        const [d] = dims();
        expect(d.value).toBe(30.0005);
        expect(measure(state().geometry, d)).toBeCloseTo(30.0005, 7);
    });
});
