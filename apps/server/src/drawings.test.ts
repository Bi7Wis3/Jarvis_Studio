import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Feature, Part, Project } from '@jarvis/core';
import { CadKernel } from './cad/kernel.js';
import { composeDrawing, DrawingGeometry, drawingTools } from './drawings.js';
import { writeDrawingPdf } from './export/drawingPdf.js';
import { writeDrawingDxf } from './export/drawingDxf.js';
import { sheetSvg } from '@jarvis/core/drawingSvg';
import { ProjectStore } from './store.js';
import type { Host } from './hostTools.js';

const SLOW = 180_000;
let kernel: CadKernel;

beforeAll(() => {
    kernel = CadKernel.start();
}, SLOW);

afterAll(async () => {
    await kernel.close();
});

const hole = { id: 'h', name: 'Cut-Extrude1', op: 'cut', shape: { kind: 'cylinder', radius: 5, height: 60, bevel: 0 }, position: [0, 0, 0], rotation: [0, 0, 0] } as Feature;
const plate: Part = {
    id: 'plate', name: 'Plate', shape: { kind: 'box', size: [80, 10, 50], radius: 0 }, features: [hole],
    position: [0, 0, 0], rotation: [0, 0, 0], material: { name: 'Aluminium', color: '#cccccc', metalness: 0.5, roughness: 0.4 },
} as Part;
const project: Project = { name: 'Test', parts: [plate], view: { explode: 0, explodeSpacing: null, labels: false, focus: null, autoRotate: false, azimuth: null, elevation: null } };

describe('drawings', () => {
    it('makes Standard 3 View with an isometric view and center marks, and exports it', async () => {
        const store = ProjectStore.scratch(project);
        const geometry = new DrawingGeometry(kernel);
        const host = { download: () => {}, kernel } as unknown as Host;
        const tools = drawingTools(store, host, geometry);
        const create = tools.find((t) => t.name === 'drawing_create')!;
        const result = await create.run({ source: 'Plate' });
        expect(result.text).toContain('Made Draw1');
        const drawing = store.get().drawings![0];
        const sheet = drawing.sheets[0];
        expect(sheet.views.map((v) => v.kind)).toEqual(['model', 'projected', 'projected', 'model']);
        expect(sheet.scale).toEqual([1, 1]);
        // The hole is seen face on from the top (it runs along Y): one center mark there.
        expect(sheet.annotations.filter((a) => a.type === 'centerMark')).toHaveLength(1);

        const composed = await composeDrawing(store.get(), drawing, geometry);
        expect(composed).toHaveLength(1);
        const texts = composed[0].prims.flatMap((p) => (p.t === 'text' ? [p.text] : []));
        expect(texts).toContain('Plate');
        expect(texts).toContain('Aluminium');
        expect(composed[0].prims.filter((p) => p.pen === 'visible').length).toBeGreaterThan(12);

        const pdf = writeDrawingPdf(composed, 'Test Draw1').toString('latin1');
        expect(pdf.startsWith('%PDF-1.4')).toBe(true);
        expect(pdf).toContain('/MediaBox [0 0 1190.551 841.89]');
        expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
        // The cross-reference offsets point at the objects.
        const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
        expect(pdf.slice(xref, xref + 4)).toBe('xref');
        const dxf = writeDrawingDxf(composed[0]);
        expect(dxf).toContain('\nLAYER\n2\nHIDDEN\n');
        expect(dxf).toContain('\nTEXT\n');
        expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
        const svg = sheetSvg(composed[0]);
        expect(svg).toContain('width="420mm"');
        expect(svg).toContain('>Plate</text>');
    }, SLOW);

    it('reads, replaces and deletes a drawing', async () => {
        const store = ProjectStore.scratch(project);
        const geometry = new DrawingGeometry(kernel);
        const tools = drawingTools(store, { download: () => {}, kernel } as unknown as Host, geometry);
        const run = (name: string, args: unknown) => tools.find((t) => t.name === name)!.run(args);
        await run('drawing_create', { source: 'plate', views: 'front', centerMarks: false });
        const drawing = store.get().drawings![0];
        const view = drawing.sheets[0].views[0];
        const g = JSON.parse((await run('drawing_view_geometry', { drawingId: drawing.id, viewId: view.id })).text);
        expect(g.box[1][0] - g.box[0][0]).toBeCloseTo(80);
        drawing.sheets[0].annotations.push({
            id: 'a9', type: 'dimension', view: view.id, kind: 'linear', orient: 'horizontal', at: [0, -15],
            refs: [{ kind: 'point', p: [-40, -5] }, { kind: 'point', p: [40, -5] }],
        });
        await run('drawings_set', { drawing });
        const read = JSON.parse((await run('drawing_get', { drawingId: 'Draw1' })).text);
        expect(read.dimensionTexts.a9).toBe('80.00');
        await run('drawing_remove', { drawingId: drawing.id });
        expect(store.get().drawings).toEqual([]);
    }, SLOW);
});
