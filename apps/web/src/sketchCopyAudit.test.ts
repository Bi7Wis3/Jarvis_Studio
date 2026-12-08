// Audit of the tools that make copies or repeated geometry: what each adds per copy (curves, construction, points,
// relations by kind) and how long the sketch then takes to solve. Prints a table; the checks hold the counts that
// matter (no helper geometry growing with the count where the reference adds none).

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchGeometry } from '@jarvis/core';
import { loadSolver, solveGeometry } from './solver';
import { addConstraint, addLine, addPolygon, EMPTY_GEOMETRY } from './sketchGeometry';
import { circularSketchPattern, linearSketchPattern } from './sketchPattern';
import { mirrorCurves, offsetEntities, transformEntities, type Transform } from './sketchEdit';
import { mirrorDrawn } from './sketchDynamicMirror';
import { segmentEntity } from './sketchSegment';
import { addInscribedPolygon } from './sketchDrawVariants';
import { insertBlock, makeBlock } from './sketchBlocks';
import { addModelCurves } from './sketchModel';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

type Pt = [number, number];
const N = 60;

/** An open zigzag of n lines, starting at `from`. */
function zigzag(n: number, from: Pt = [0, 0]): { g: SketchGeometry; ids: string[] } {
    const points = Array.from({ length: n + 1 }, (_, i) => ({ id: `z${i}`, u: from[0] + i * 2, v: from[1] + (i % 2 ? 1 : 0) }));
    const curves = Array.from({ length: n }, (_, i) => ({ id: `zl${i}`, kind: 'line' as const, a: `z${i}`, b: `z${i + 1}` }));
    return { g: { points, curves, constraints: [] }, ids: curves.map((c) => c.id) };
}

/** A closed regular polygon of n lines (no relations). */
function ring(n: number, r = 50): { g: SketchGeometry; ids: string[] } {
    const points = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, u: r * Math.cos((2 * Math.PI * i) / n), v: r * Math.sin((2 * Math.PI * i) / n) }));
    const curves = Array.from({ length: n }, (_, i) => ({ id: `rl${i}`, kind: 'line' as const, a: `r${i}`, b: `r${(i + 1) % n}` }));
    return { g: { points, curves, constraints: [] }, ids: curves.map((c) => c.id) };
}

const seed = (): SketchGeometry => ({
    points: [{ id: 'a', u: 30, v: -2 }, { id: 'b', u: 31, v: 1 }, { id: 'c', u: 33, v: 1 }, { id: 'd', u: 34, v: -2 }],
    curves: [{ id: 'l1', kind: 'line', a: 'a', b: 'b' }, { id: 'l2', kind: 'line', a: 'b', b: 'c' }, { id: 'l3', kind: 'line', a: 'c', b: 'd' }],
    constraints: [],
});

interface Row { tool: string; copies: number; real: number; construction: number; points: number; relations: Record<string, number>; solveMs: number | null; ok: boolean | null }
const rows: Row[] = [];

function measure(tool: string, before: SketchGeometry, after: SketchGeometry, copies: number, solve = true): Row {
    const had = new Set(before.curves.map((c) => c.id));
    const added = after.curves.filter((c) => !had.has(c.id));
    const kinds: Record<string, number> = {};
    const hadK = new Set(before.constraints.map((k) => k.id));
    for (const k of after.constraints.filter((x) => !hadK.has(x.id))) {
        kinds[k.kind] = (kinds[k.kind] ?? 0) + 1;
    }
    let solveMs: number | null = null;
    let ok: boolean | null = null;
    if (solve) {
        const t = performance.now();
        ok = solveGeometry(after).ok;
        solveMs = performance.now() - t;
    }
    const row = {
        tool, copies, real: added.filter((c) => !c.construction).length, construction: added.filter((c) => c.construction).length,
        points: after.points.length - before.points.length, relations: kinds, solveMs, ok,
    };
    rows.push(row);
    return row;
}

function ok<T>(r: T): Exclude<T, string | { error: string }> {
    if (typeof r === 'string' || (r && typeof r === 'object' && 'error' in r)) {
        throw new Error(typeof r === 'string' ? r : (r as { error: string }).error);
    }
    return r as Exclude<T, string | { error: string }>;
}

describe('tools that make copies: per-copy cost', () => {
    it('linear pattern, two directions with skipped instances', () => {
        const g = seed();
        const r = ok(linearSketchPattern(g, ['l1', 'l2', 'l3'], { count: 10, spacing: 6, angle: 0, count2: 7, spacing2: 5, angle2: 90, skip: [[2, 2], [3, 3]] }));
        const row = measure('linear pattern 10x7 (2 skipped)', g, r.g, 67);
        expect(row.construction).toBe(2);
    });

    it('circular pattern', () => {
        const g = seed();
        const r = ok(circularSketchPattern(g, ['l1', 'l2', 'l3'], { count: N + 1, angle: 360, centre: [0, 0], skip: [5] }));
        const row = measure('circular pattern', g, r.g, N - 1);
        expect(row.construction).toBe(2);
    });

    it('mirror entities', () => {
        const z = zigzag(N, [2, 1]);
        const r = ok(mirrorCurves(z.g, z.ids, 'axis-u'));
        measure('mirror entities', z.g, r.g, N);
    });

    it('dynamic mirror', () => {
        let g: SketchGeometry = EMPTY_GEOMETRY;
        let images: Record<string, string> = {};
        let last: Pt = [1, 1];
        const before = g;
        for (let i = 0; i < N; i++) {
            const next: Pt = [last[0] + 2, i % 2 ? 1 : 2];
            const prev = g;
            const end = g.points.find((p) => Math.abs(p.u - last[0]) < 1e-9 && Math.abs(p.v - last[1]) < 1e-9);
            const l = addLine(g, end ? { at: last, point: end.id } : { at: last }, { at: next });
            const m = mirrorDrawn(prev, l.g, 'axis-u', images);
            g = m.g;
            images = m.images;
            last = next;
        }
        measure('dynamic mirror (60 lines drawn)', before, g, N);
    });

    it('copy with a number of copies (move, rotate, scale)', () => {
        const kinds: Transform[] = [{ kind: 'move', by: [0, 5] }, { kind: 'rotate', centre: [0, 0], angle: 6 }, { kind: 'scale', centre: [0, 0], factor: 1.01 }];
        for (const t of kinds) {
            const g0 = addConstraint(seed(), { kind: 'equal', a: 'l1', b: 'l3' }).g;
            let g = g0;
            for (let k = 1; k <= N; k++) {
                const step: Transform = t.kind === 'move' ? { kind: 'move', by: [0, 5 * k] } : t.kind === 'rotate' ? { ...t, angle: 6 * k } : { ...t, factor: 1.01 ** k };
                g = ok(transformEntities(g, ['l1', 'l2', 'l3'], step, true)).g;
            }
            measure(`copy ${t.kind} x60 (seed has 1 equal)`, g0, g, N);
        }
    });

    it('offset entities: open chain, closed chain, both sides', () => {
        const z = zigzag(N);
        // The ribs at most: one per end of an open chain's side, one for closed chains.
        expect(measure('offset open chain of 60 lines', z.g, ok(offsetEntities(z.g, [z.ids[0]], { distance: 0.3 })).g, N).construction).toBe(2);
        const r = ring(N);
        expect(measure('offset closed ring of 60 lines', r.g, ok(offsetEntities(r.g, [r.ids[0]], { distance: 1 })).g, N).construction).toBe(1);
        expect(measure('offset open chain, both sides', z.g, ok(offsetEntities(z.g, [z.ids[0]], { distance: 0.3, both: true, cap: 'arcs' })).g, 2 * N).construction).toBe(4);
    });

    it('segment', () => {
        const l = addLine(EMPTY_GEOMETRY, { at: [0, 0] }, { at: [120, 0] });
        measure('segment line, 60 points', l.g, ok(segmentEntity(l.g, l.id, N, 'points')).g, N);
        measure('segment line, 60 pieces', l.g, ok(segmentEntity(l.g, l.id, N, 'segments')).g, N);
        const c: SketchGeometry = { points: [{ id: 'm', u: 0, v: 0 }], curves: [{ id: 'o', kind: 'circle', center: 'm', radius: 20 }], constraints: [] };
        measure('segment circle, 60 points', c, ok(segmentEntity(c, 'o', N, 'points')).g, N);
        measure('segment circle, 60 pieces', c, ok(segmentEntity(c, 'o', N, 'segments')).g, N);
        expect(rows.filter((x) => x.tool.startsWith('segment')).every((x) => x.construction === 0)).toBe(true);
    });

    it('polygons', () => {
        measure('polygon 40 sides (circumscribed)', EMPTY_GEOMETRY, addPolygon(EMPTY_GEOMETRY, { at: [0, 0] }, [10, 0], 40).g, 40);
        measure('polygon 40 sides (inscribed)', EMPTY_GEOMETRY, addInscribedPolygon(EMPTY_GEOMETRY, { at: [0, 0] }, [10, 0], 40).g, 40);
    });

    it('block instances', () => {
        const b = ok(makeBlock(seed(), ['l1', 'l2', 'l3'], [30, -2], 'B'));
        let g = b.g;
        for (let i = 1; i <= N; i++) {
            g = ok(insertBlock(g, b.block.id, { at: [30, -2 + 5 * i], angle: 0, scale: 1 })).g;
        }
        measure('insert block x60', b.g, g, N);
    });

    it('convert entities (locked model curves)', () => {
        const curves = Array.from({ length: N }, (_, i) => ({ kind: 'line' as const, a: [i * 2, 0] as Pt, b: [i * 2 + 2, 0] as Pt }));
        measure('convert 60 model edges', EMPTY_GEOMETRY, addModelCurves(EMPTY_GEOMETRY, curves, { construction: true, lock: true }).g, N);
    });

    it('prints the table', () => {
        const fmt = (n: number, c: number) => (c ? (n / c).toFixed(2) : String(n));
        const lines = rows.map((r) => [r.tool, r.copies, fmt(r.real, r.copies), fmt(r.construction, r.copies), fmt(r.points, r.copies),
            Object.entries(r.relations).map(([k, v]) => `${k} ${v}`).join(', '), r.solveMs === null ? '-' : `${r.solveMs.toFixed(0)} ms ${r.ok ? 'ok' : 'FAIL'}`].join(' | '));
        console.log(['tool | copies | real/copy | constr/copy | points/copy | relations (total) | solve', ...lines].join('\n'));
    });
});
