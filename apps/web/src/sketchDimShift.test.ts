import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSolver } from './solver';
import { addCircle, addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { setTool, sketchClick, sketchDown, sketchMove, sketchUp, useSketcher } from './sketcher';

// The sketcher's wasm URL only resolves in the browser; with none, the solver finds its own file.
vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const TOL = 1;
const state = () => useSketcher.getState();
const SHIFT = { shift: true };

/** A 40 mm line along u, and a circle of radius 5 whose centre is 30 above it: its edge is 25 from the line. */
function scene() {
    let g = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [40, 0] }).g;
    g = addCircle(g, { at: [20, 30] }, 5).g;
    return g;
}

describe('Smart Dimension: a circle picked by its edge with Shift', () => {
    beforeEach(() => {
        useSketcher.setState({ active: true, stage: 'draw', geometry: scene(), labels: {}, picks: [], dimDraft: null, dimDrag: null });
        setTool('dimension');
        sketchMove([60, 60], TOL);
    });

    it('measures from the centre without Shift', () => {
        sketchClick([8, 0.5], TOL);
        sketchClick([25.5, 30], TOL);
        sketchClick([32, 15], TOL);
        expect(state().dimDraft).toMatchObject({ constraint: { kind: 'distance' }, text: '30' });
        expect(state().dimDraft?.constraint).not.toHaveProperty('aCond');
    });

    it('measures from the edge when the circle is Shift-clicked', () => {
        sketchClick([8, 0.5], TOL);
        sketchClick([25.5, 30], TOL, true);
        sketchClick([32, 15], TOL);
        expect(state().dimDraft).toMatchObject({ constraint: { kind: 'distance', aCond: 'min' }, text: '25' });
    });

    it('keeps the edge when the Shift press on the circle moves and so drags the dimension out', () => {
        sketchClick([8, 0.5], TOL);
        sketchMove([25.5, 30], TOL, undefined, SHIFT);
        expect(sketchDown([25.5, 30], TOL)).toBe(true);
        sketchMove([32, 15], TOL, undefined, SHIFT);
        sketchUp(SHIFT);
        expect(state().dimDraft).toMatchObject({ constraint: { kind: 'distance', aCond: 'min' }, text: '25' });
    });

    it('takes Shift held only at the release of such a drag', () => {
        sketchClick([8, 0.5], TOL);
        expect(sketchDown([25.5, 30], TOL)).toBe(true);
        sketchMove([32, 15], TOL);
        sketchUp(SHIFT);
        expect(state().dimDraft).toMatchObject({ constraint: { kind: 'distance', aCond: 'min' }, text: '25' });
    });

    it('turns a circle already picked into an edge pick when it is Shift-clicked again', () => {
        sketchClick([25.5, 30], TOL);
        sketchClick([25.5, 30], TOL, true);
        expect(state().dimDraft).toBeNull();
        expect(state().picks).toEqual([expect.objectContaining({ type: 'curve', edge: true })]);
        sketchClick([8, 0.5], TOL);
        sketchClick([32, 15], TOL);
        expect(state().dimDraft).toMatchObject({ constraint: { kind: 'distance', aCond: 'min' }, text: '25' });
    });
});
