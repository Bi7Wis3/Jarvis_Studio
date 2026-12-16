import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const data = await vi.hoisted(async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-dxf-test-'));
    process.env.JARVIS_PROJECTS_DIR = scratch;
    return scratch;
});

import type { SketchSegment } from '@jarvis/core';
import { segmentPoints } from '@jarvis/core/curves';
import { ProjectStore } from '../../store.js';
import { importIntoProject } from '../project.js';
import { curvePoints, readDxf } from './readDxf.js';
import { dxfSketch } from './toSketch.js';

afterAll(() => rmSync(data, { recursive: true, force: true }));

type Codes = (string | number)[];
const dxf = (entities: Codes[], header: Codes = [], blocks: Codes[] = []): Uint8Array => new TextEncoder().encode([
    0, 'SECTION', 2, 'HEADER', ...header, 0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS', ...blocks.flat(), 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES', ...entities.flat(), 0, 'ENDSEC', 0, 'EOF',
].join('\r\n'));
const line = (x1: number, y1: number, x2: number, y2: number): Codes => [0, 'LINE', 10, x1, 20, y1, 11, x2, 21, y2];
const square = (x: number, y: number, s: number): Codes => [0, 'LWPOLYLINE', 90, 4, 70, 1, 10, x, 20, y, 10, x + s, 20, y, 10, x + s, 20, y + s, 10, x, 20, y + s];
const placing = { factor: 1, centre: false, merge: 0.001 };
const near = (p: readonly number[], q: readonly number[]) => p.forEach((v, i) => expect(v).toBeCloseTo(q[i], 9));

describe('reading a DXF', () => {
    it('reads lines, arcs, circles and the unit', () => {
        const d = readDxf(dxf([line(0, 0, 10, 0), [0, 'ARC', 10, 0, 20, 0, 40, 5, 50, 270, 51, 90], [0, 'CIRCLE', 10, 1, 20, 2, 40, 3], [0, 'TEXT', 1, 'hello']],
            [9, '$INSUNITS', 70, 1]));
        expect(d.unit).toBe(25.4);
        expect(d.skipped).toEqual({ TEXT: 1 });
        const arc = d.curves[1] as { from: [number, number]; segment: Extract<SketchSegment, { kind: 'arc' }> };
        near(arc.from, [0, -5]);
        near(arc.segment.to, [0, 5]);
        near(arc.segment.through, [5, 0]);
        expect(d.curves[2]).toEqual({ kind: 'whole', profile: { kind: 'circle', center: [1, 2], radius: 3 } });
    });

    it('turns bulges into arcs on the right side, and mirrors what is drawn from behind', () => {
        const half: Codes = [0, 'LWPOLYLINE', 90, 2, 70, 0, 10, 0, 20, 0, 42, 1, 10, 10, 20, 0];
        const [front] = readDxf(dxf([half])).curves as { segment: Extract<SketchSegment, { kind: 'arc' }> }[];
        // Anticlockwise from (0, 0) to (10, 0): round below.
        near(front.segment.through, [5, -5]);
        const [back] = readDxf(dxf([[...half, 210, 0, 220, 0, 230, -1]])).curves as typeof front[];
        near(back.segment.to, [-10, 0]);
        near(back.segment.through, [-5, -5]);
    });

    it('keeps a clamped spline, and clamps one that is not without changing its shape', () => {
        const poles = [[0, 0], [1, 3], [4, 4], [6, 0], [9, 1]];
        const codes = (knots: number[]): Codes => [0, 'SPLINE', 70, 8, 71, 3, ...knots.flatMap((k) => [40, k]), ...poles.flatMap(([x, y]) => [10, x, 20, y])];
        const [c] = readDxf(dxf([codes([0, 0, 0, 0, 1, 2, 2, 2, 2])])).curves as { segment: Extract<SketchSegment, { kind: 'bspline' }> }[];
        expect(c.segment).toMatchObject({ degree: 3, to: [9, 1], knots: [0.5] });
        // Uniform knots: the curve runs from the cubic blend of the first three control points.
        const [u] = readDxf(dxf([codes([0, 1, 2, 3, 4, 5, 6, 7, 8])])).curves;
        const points = curvePoints(u);
        near(points[0], [(0 + 4 * 1 + 4) / 6, (0 + 4 * 3 + 4) / 6]);
        near(points[points.length - 1], [(4 + 4 * 6 + 9) / 6, (4 + 0 + 1) / 6]);
        // Its join, at the middle parameter.
        near(points[points.length >> 1], [(1 + 4 * 4 + 6) / 6, (3 + 4 * 4 + 0) / 6]);
    });

    it('explodes blocks with their place, turn, scale and mirror', () => {
        const block: Codes[] = [[0, 'BLOCK', 2, 'Mark', 10, 1, 20, 0], line(1, 0, 3, 0), [0, 'ENDBLK']];
        const [c] = readDxf(dxf([[0, 'INSERT', 2, 'MARK', 10, 10, 20, 10, 41, 2, 42, 2, 50, 90]], [], block)).curves as { from: number[]; segment: { to: number[] } }[];
        near(c.from, [10, 10]);
        near(c.segment.to, [10, 14]);
        expect(readDxf(dxf([[0, 'INSERT', 2, 'mark', 41, 2, 42, 1]], [], block)).skipped).toEqual({ 'block stretched more one way than the other': 1 });
    });

    it('refuses what is not an ASCII DXF', () => {
        expect(() => readDxf(new TextEncoder().encode('hello\nthere\n'))).toThrow(/not a DXF/);
        expect(() => readDxf(new TextEncoder().encode('AutoCAD Binary DXF\r\n'))).toThrow(/binary/);
    });
});

describe('a DXF as a sketch', () => {
    it('joins ends in any order and direction, and finds the holes', () => {
        const loose = [line(0, 0, 20, 0), line(20, 20, 20, 0), line(20, 20, 0, 20.0004), line(0, 0, 0, 20)];
        const { sketch, size } = dxfSketch(readDxf(dxf([...loose, square(5, 5, 5), [0, 'CIRCLE', 10, 15, 20, 15, 40, 2]])).curves, placing);
        expect(sketch.profiles).toHaveLength(3);
        expect(sketch.open).toBeUndefined();
        expect(size[0]).toBeCloseTo(20);
        expect(sketch.regions!.map((r) => r.loops.length).sort()).toEqual([1, 1, 3]);
        // Corners are shared points: 4 and 4, the circle's centre, the origin.
        expect(sketch.geometry!.points).toHaveLength(10);
        expect(sketch.geometry!.curves).toHaveLength(9);
    });

    it('scales, centres, keeps open chains and takes doubled curves once', () => {
        const made = dxfSketch(readDxf(dxf([square(10, 10, 10), square(10, 10, 10), line(20, 20, 30, 30)])).curves, { factor: 2, centre: true, merge: 0.001 });
        expect(made.duplicates).toBe(4);
        expect(made.size).toEqual([40, 40]);
        expect(made.branching).toBe(true);
        expect(made.sketch.geometry!.points.filter((p) => p.id !== 'origin').map((p) => Math.min(p.u, p.v)).reduce((a, b) => Math.min(a, b))).toBe(-20);
    });

    it('draws arcs anticlockwise whichever way they ran', () => {
        const { sketch } = dxfSketch(readDxf(dxf([[0, 'LWPOLYLINE', 90, 2, 70, 1, 10, 0, 20, 0, 42, -1, 10, 10, 20, 0]])).curves, placing);
        const g = sketch.geometry!;
        const arc = g.curves.find((c) => c.kind === 'arc') as { start: string; end: string };
        expect(g.points.find((p) => p.id === arc.start)).toMatchObject({ u: 10, v: 0 });
        const path = sketch.profiles[0] as { start: [number, number]; segments: SketchSegment[] };
        expect(segmentPoints(path.start, path.segments[0], 2)[0][1]).toBeCloseTo(5);
    });
});

describe('importing', () => {
    const kernel = {} as never;

    it('makes a new part, or adds a sketch on a plane of the open one, as one undoable step', async () => {
        const store = new ProjectStore();
        store.create('DXF test');
        const bytes = dxf([square(0, 0, 10)]);
        const first = await importIntoProject(store, kernel, { filename: 'plate.DXF', bytes });
        expect(first.text).toContain('1 closed outline, 10 x 10 mm');
        expect(first.warnings).toEqual(['The file names no unit; its numbers were taken as millimetres']);
        const second = await importIntoProject(store, kernel, {
            filename: 'plate.dxf', bytes, target: first.parts[0], options: { unit: 'cm', sketch: { plane: 'top', offset: 3, scale: 0.5, place: 'centre' } },
        });
        expect(second.text).toContain('50 x 50 mm');
        const steps = store.get().parts.find((p) => p.id === first.parts[0])!.features!;
        expect(steps.map((f) => f.name)).toEqual(['Sketch1', 'Sketch2']);
        expect(steps[1]).toMatchObject({ id: second.steps[0], op: 'sketch', sketch: { plane: 'top', offset: 3 } });
        store.undo();
        expect(store.get().parts[0].features).toHaveLength(1);
        await expect(importIntoProject(store, kernel, { filename: 'empty.dxf', bytes: dxf([[0, 'TEXT', 1, 'x']]) })).rejects.toThrow(/no lines or curves.*TEXT/);
    });
});
