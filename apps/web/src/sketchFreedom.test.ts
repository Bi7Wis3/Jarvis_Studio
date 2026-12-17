import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchGeometry } from '@jarvis/core';
import { loadSolver, solveGeometry } from './solver';
import { addConstraint, addLine, addRect, EMPTY_GEOMETRY } from './sketchGeometry';
import { addModelCurves } from './sketchModel';
import { diagnose, sketchProblems } from './sketchXpert';
import { freeParts, joinEnds, unjoinedEnds } from './sketchFreedom';
import { sketchStatusText } from './sketchBar';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const bezier = (a: [number, number], b: [number, number]) => ({ kind: 'bezier' as const, poles: [a, [a[0], a[1] + 3], [b[0], b[1] + 3], b] as [number, number][] });

/** A rectangle with a side dimensioned twice, and loose curves beside it. */
function overAndUnder() {
    const r = addRect(EMPTY_GEOMETRY, [0, 0], [40, 10]);
    let g = addConstraint(r.g, { kind: 'length', line: r.lines[0], value: 40 }).g;
    g = addModelCurves(g, [bezier([60, 0], [70, 0])]).g;
    g = addLine(g, { at: [60, 20] }, { at: [80, 25] }).g;
    const second = addConstraint(g, { kind: 'length', line: r.lines[2], value: 40 });
    return { before: g, g: second.g, extra: second.id };
}

describe('over and under defined at once', () => {
    it('deleting what repeats frees nothing: the rest was free before', () => {
        const { before, g, extra } = overAndUnder();
        const free = solveGeometry(before).dof;
        const s = diagnose(g);
        expect(s[0].remove).toEqual([extra]);
        expect(s.length).toBeGreaterThan(1);
        s.forEach((x) => expect(solveGeometry(x.geometry).dof).toBe(free));
    });

    it('the status says both', () => {
        const { g } = overAndUnder();
        expect(sketchStatusText(g, 12, true)).toBe('Over defined · parts still free');
        expect(sketchStatusText(g, 0, true)).toBe('Over defined');
    });

    it('lists the free parts, their degrees of freedom adding up to the sketch', () => {
        const { before } = overAndUnder();
        const parts = freeParts(before)!;
        expect(parts.map((p) => p.dof).sort()).toEqual([3, 4, 8]);
        expect(parts.reduce((n, p) => n + p.dof, 0)).toBe(solveGeometry(before).dof);
    });

    it('repairs a sketch that is wrong in more than two places', () => {
        let g: SketchGeometry = EMPTY_GEOMETRY;
        for (const v of [0, 20, 40]) {
            const r = addRect(g, [0, v], [40, v + 10]);
            g = addConstraint(r.g, { kind: 'length', line: r.lines[0], value: 40 }).g;
            g = addConstraint(g, { kind: 'length', line: r.lines[2], value: 40 }).g;
        }
        const s = diagnose(g);
        expect(s).toHaveLength(1);
        expect(s[0].remove).toHaveLength(3);
        expect(sketchProblems(s[0].geometry).ok).toBe(true);
    });

    it('offers locks on converted geometry last', () => {
        const r = addModelCurves(EMPTY_GEOMETRY, [{ kind: 'line', a: [0, 0], b: [10, 0] }], { lock: true });
        const g = addConstraint(r.g, { kind: 'length', line: r.ids[0], value: 10 });
        const s = diagnose(g.g);
        expect(s[0].remove).toEqual([g.id]);
    });
});

describe('ends on each other', () => {
    it('finds and joins them', () => {
        let g = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [10, 0] }).g;
        const other = addLine(EMPTY_GEOMETRY, { at: [10, 0] }, { at: [10, 10] }).g;
        g = {
            ...g, points: [...g.points, ...other.points.map((p) => ({ ...p, id: `x${p.id}` }))],
            curves: [...g.curves, ...other.curves.map((c) => (c.kind === 'line' ? { ...c, id: `x${c.id}`, a: `x${c.a}`, b: `x${c.b}` } : c))],
        };
        expect(unjoinedEnds(g)).toHaveLength(1);
        const r = joinEnds(g);
        expect(r.joined).toBe(1);
        expect(unjoinedEnds(r.g)).toHaveLength(0);
        expect(solveGeometry(r.g).dof).toBe(solveGeometry(g).dof - 2);
    });

    it('curves converted one after another share their ends, locked or free', () => {
        for (const lock of [true, false]) {
            let g = addModelCurves(EMPTY_GEOMETRY, [bezier([0, 0], [10, 0])], { lock }).g;
            g = addModelCurves(g, [{ kind: 'line', a: [10, 0], b: [0, 0] }], { lock }).g;
            expect(g.points).toHaveLength(4);
            const r = solveGeometry(g);
            expect(r.redundant).toEqual([]);
            expect(r.dof).toBe(lock ? 0 : 8);
        }
    });

    it('a locked curve does not lock a free end that happens to be there', () => {
        let g = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [10, 0] }).g;
        g = addModelCurves(g, [{ kind: 'line', a: [10, 0], b: [10, 10] }], { lock: true }).g;
        expect(g.points).toHaveLength(4);
    });
});
