import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { DEFAULT_PRINT, type Project, type Shape } from '@jarvis/core';
import { CadKernel } from '../cad/kernel.js';
import { arcThrough, circleThrough, sketchEntities, writeDxf } from './dxf.js';
import { exportThreeMF } from './threeMF.js';

const SLOW = 120_000;

describe('DXF', () => {
    it('finds the circle through three points and keeps arcs counter-clockwise', () => {
        const c = circleThrough([10, 0], [0, 10], [-10, 0])!;
        expect(c.centre[0]).toBeCloseTo(0);
        expect(c.radius).toBeCloseTo(10);
        // Over the top from (10, 0) to (-10, 0): 0° to 180°.
        expect(arcThrough([10, 0], [0, 10], [-10, 0])).toMatchObject({ kind: 'arc', start: 0, end: 180 });
        // Under the bottom: the same arc read the other way, 180° to 360°.
        const under = arcThrough([10, 0], [0, -10], [-10, 0]) as { start: number; end: number };
        expect(under.start).toBeCloseTo(180);
        expect(under.end).toBeCloseTo(0);
    });

    it('writes sketch profiles: a rounded rectangle, a slot and a circle', () => {
        const entities = sketchEntities([
            { kind: 'rect', center: [0, 0], width: 40, height: 20, radius: 3 },
            { kind: 'slot', from: [0, 0], to: [10, 0], radius: 2 },
            { kind: 'circle', center: [5, 5], radius: 1.5 },
        ]);
        expect(entities.filter((e) => e.kind === 'arc')).toHaveLength(4 + 2);
        expect(entities.filter((e) => e.kind === 'line')).toHaveLength(4 + 2);
        const text = writeDxf(entities);
        expect(text.startsWith('0\nSECTION\n2\nHEADER')).toBe(true);
        expect(text).toContain('\nCIRCLE\n');
        expect(text.trimEnd().endsWith('0\nEOF')).toBe(true);
    });

    it('writes a path with a spline as lines, an arc and a polyline', () => {
        const entities = sketchEntities([{ kind: 'path', start: [0, 0], segments: [
            { kind: 'line', to: [10, 0] },
            { kind: 'arc', to: [10, 10], through: [15, 5] },
            { kind: 'spline', to: [0, 10], through: [[5, 12]] },
        ] }]);
        expect(entities.map((e) => e.kind)).toEqual(['line', 'arc', 'polyline', 'line']);
    });
});

describe('3MF', () => {
    it('packs one object per part and an item per copy, Z up', () => {
        const project = {
            name: 'Test', parts: [
                { id: 'a', name: 'Block', shape: { kind: 'box', size: [10, 10, 10] }, position: [0, 0, 0], rotation: [0, 0, 0], material: { color: '#3a7bd5', metalness: 0, roughness: 0.5 },
                    repeat: { kind: 'linear', count: 3, step: [20, 0, 0] } },
            ], view: {},
        } as unknown as Project;
        const files = unzipSync(exportThreeMF(project, () => null));
        expect(Object.keys(files).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
        const model = strFromU8(files['3D/3dmodel.model']);
        expect(model).toContain('unit="millimeter"');
        expect(model).toContain('name="Block"');
        expect(model).toContain('displaycolor="#3A7BD5FF"');
        expect(model.match(/<item /g)).toHaveLength(3);
    });
});

describe('face outline', () => {
    let kernel: CadKernel;
    beforeAll(() => {
        kernel = CadKernel.start();
    }, SLOW);
    afterAll(async () => {
        await kernel.close();
    });

    it('lays a flat face flat: the top of a plate with a hole', async () => {
        const plate: Shape = { kind: 'box', size: [40, 10, 20], radius: 0 };
        const part = { shape: plate, features: [{ id: 'h', op: 'extrude', mode: 'cut', distance: 20, sketch: { plane: 'top', offset: -5, profiles: [{ kind: 'circle', center: [0, 0], radius: 3 }] } }] };
        const entities = await kernel.faceOutline(part as never, DEFAULT_PRINT, { at: [15, 5, 5], normal: [0, 1, 0] });
        expect(entities.filter((e) => e.kind === 'line')).toHaveLength(4);
        const circle = entities.find((e) => e.kind === 'circle') as { radius: number } | undefined;
        expect(circle?.radius).toBeCloseTo(3);
    }, SLOW);
});
