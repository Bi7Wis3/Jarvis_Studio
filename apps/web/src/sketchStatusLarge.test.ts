import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchGeometry } from '@jarvis/core';
import { loadSolver, solveGeometry } from './solver';
import { addCircle, addConstraint, addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { definedEntities } from './sketchStatus';

// The sketcher's wasm URL only resolves in the browser; with none, the solver finds its own file.
vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

/** A sketch of well over 160 points: `count` loose lines in a row, nothing holding them. */
function looseLines(count: number): { g: SketchGeometry; ids: string[] } {
    let g: SketchGeometry = EMPTY_GEOMETRY;
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
        const line = addLine(g, { at: [i * 3, 50] }, { at: [i * 3 + 2, 50] });
        g = line.g;
        ids.push(line.id);
    }
    return { g, ids };
}

describe('defined entities of a large sketch', () => {
    it('tells the defined entities from the free ones past the size the whole sketch is probed at', () => {
        let { g, ids } = looseLines(100);
        expect(g.points.length).toBeGreaterThan(160);
        // A circle on the origin with a diameter: fully defined.
        const sized = addCircle(g, { point: 'origin', at: [0, 0] }, 5);
        g = addConstraint(sized.g, { kind: 'diameter', curve: sized.id, value: 10 }).g;
        // A circle on the origin with no size: its radius is free.
        const unsized = addCircle(g, { point: 'origin', at: [0, 0] }, 8);
        g = unsized.g;
        // A circle with a size but no place: free to move.
        const adrift = addCircle(g, { at: [40, -40] }, 3);
        g = addConstraint(adrift.g, { kind: 'diameter', curve: adrift.id, value: 6 }).g;
        // A line held at both ends by dimensions to the axes.
        const held = addLine(g, { at: [10, 10] }, { at: [30, 10] });
        g = held.g;
        const line = g.curves.find((c) => c.id === held.id)!;
        const [a, b] = line.kind === 'line' ? [line.a, line.b] : ['', ''];
        for (const [point, u, v] of [[a, 10, 10], [b, 30, 10]] as const) {
            g = addConstraint(g, { kind: 'distance', a: point, b: 'axis-v', value: u }).g;
            g = addConstraint(g, { kind: 'distance', a: point, b: 'axis-u', value: v }).g;
        }
        expect(solveGeometry(g).ok).toBe(true);
        const defined = definedEntities(g)!;
        expect(defined).not.toBeNull();
        expect(defined.has(sized.id)).toBe(true);
        expect(defined.has(unsized.id)).toBe(false);
        expect(defined.has(adrift.id)).toBe(false);
        expect(defined.has(held.id)).toBe(true);
        expect(defined.has(a) && defined.has(b)).toBe(true);
        expect(ids.some((id) => defined.has(id))).toBe(false);
    });

    it('gives the same answer as the whole-sketch probe on the same relations', () => {
        // The same small figure, once alone (probed whole) and once among loose lines (probed in parts).
        const figure = (g0: SketchGeometry) => {
            const l1 = addLine(g0, { point: 'origin', at: [0, 0] }, { at: [20, 0] });
            const l2 = addLine(l1.g, { point: l1.b, at: [20, 0] }, { at: [20, 15] });
            let g = addConstraint(l2.g, { kind: 'horizontal', line: l1.id }).g;
            g = addConstraint(g, { kind: 'length', line: l1.id, value: 20 }).g;
            g = addConstraint(g, { kind: 'vertical', line: l2.id }).g;
            return { g, ids: [l1.id, l2.id, l1.b, l2.b] };
        };
        const small = figure(EMPTY_GEOMETRY);
        const large = figure(looseLines(100).g);
        const [whole, parts] = [definedEntities(small.g)!, definedEntities(large.g)!];
        expect(small.ids.map((id) => whole.has(id))).toEqual([true, false, true, false]);
        expect(large.ids.map((id) => parts.has(id))).toEqual([true, false, true, false]);
    });
});
