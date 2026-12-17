import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchGeometry } from '@jarvis/core';
import { loadSolver, pointOf } from './solver';
import { addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { curveEndIds } from './sketchCurves';
import type { Pt } from './sketchMath';
import { deleteSelected, setTool, sketchClick, undoSketch, useSketcher } from './sketcher';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const lines = (...list: [Pt, Pt][]) => list.reduce<SketchGeometry>((g, [a, b]) => addLine(g, { at: a }, { at: b }).g, EMPTY_GEOMETRY);
const withCircle = (g: SketchGeometry): SketchGeometry => ({
    ...g, points: [...g.points, { id: 'cc', u: 0, v: 0 }], curves: [...g.curves, { id: 'ci', kind: 'circle', center: 'cc', radius: 5 }],
});
const open = (geometry: SketchGeometry) => {
    useSketcher.setState({ active: true, stage: 'draw', geometry, labels: {}, picks: [], trimPicks: [], draft: [], selection: [], snap: false, undo: [], redo: [] });
    setTool('split');
};
const now = () => useSketcher.getState().geometry;
/** How many curves end at the selected split point. */
const sharing = () => {
    const [sel] = useSketcher.getState().selection;
    return now().curves.filter((c) => curveEndIds(c).includes(sel.id)).length;
};
const where = (id: string) => {
    const p = pointOf(now(), id)!;
    return [p.u, p.v];
};

describe('Split where curves cross', () => {
    it('splits both lines at one shared point, in one undo step', () => {
        open(lines([[-10, 0], [10, 0]], [[2, -10], [2, 10]]));
        sketchClick([2.2, 0.1], 0.5);
        expect(now().curves).toHaveLength(4);
        expect(now().points).toHaveLength(5);
        expect(sharing()).toBe(4);
        const [u, v] = where(useSketcher.getState().selection[0].id);
        expect(u).toBeCloseTo(2, 9);
        expect(v).toBeCloseTo(0, 9);
        undoSketch();
        expect(now().curves).toHaveLength(2);
    });

    it('splits only the clicked line away from the crossing', () => {
        open(lines([[-10, 0], [10, 0]], [[2, -10], [2, 10]]));
        sketchClick([6, 0.1], 0.5);
        expect(now().curves).toHaveLength(3);
    });

    it('splits three lines through one point', () => {
        open(lines([[-10, 0], [10, 0]], [[0, -10], [0, 10]], [[-7, -7], [7, 7]]));
        sketchClick([0.1, 0.05], 0.5);
        expect(now().curves).toHaveLength(6);
        expect(sharing()).toBe(6);
    });

    it('joins the line to the end of another that stops on it', () => {
        for (const click of [[0.2, 0], [0, 0.2]] as Pt[]) {
            open(lines([[-10, 0], [10, 0]], [[0, 0], [0, 10]]));
            sketchClick(click, 0.5);
            expect(now().curves).toHaveLength(3);
            expect(now().points).toHaveLength(4);
            expect(sharing()).toBe(3);
        }
    });

    it('does not cut slivers when the crossing is clicked again', () => {
        open(lines([[-10, 0], [10, 0]], [[2, -10], [2, 10]]));
        sketchClick([2, 0], 0.5);
        sketchClick([2.2, 0.05], 0.5);
        expect(now().curves).toHaveLength(4);
    });

    it('splits a line and a circle at both crossings', () => {
        open(withCircle(lines([[-10, 0], [10, 0]])));
        sketchClick([5, 0], 0.5);
        expect(now().curves.map((c) => c.kind).sort()).toEqual(['circle', 'line', 'line']);
        expect(useSketcher.getState().message).toContain('Click the second split point on the circle.');
        sketchClick([-5, 0], 0.5);
        expect(now().curves.map((c) => c.kind).sort()).toEqual(['arc', 'arc', 'line', 'line', 'line']);
        expect(now().points).toHaveLength(5);
        expect(sharing()).toBe(4);
    });

    it('gives both lines back when the shared split point is deleted', () => {
        open(lines([[-10, 0], [10, 0]], [[2, -10], [2, 10]]));
        sketchClick([2, 0], 0.5);
        deleteSelected();
        expect(now().curves).toHaveLength(2);
        expect(now().points).toHaveLength(4);
        expect(now().constraints).toHaveLength(0);
    });

    it('keeps a line that ends on the split point when the split line is joined again', () => {
        open(lines([[-10, 0], [10, 0]], [[0, 0], [0, 10]]));
        sketchClick([0.2, 0], 0.5);
        deleteSelected();
        expect(now().curves).toHaveLength(2);
        expect(now().points).toHaveLength(4);
        expect(now().constraints.map((k) => k.kind)).toEqual(['pointOnCurve']);
    });
});
