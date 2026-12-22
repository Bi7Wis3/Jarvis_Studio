import { describe, expect, it } from 'vitest';
import { CUBE10_GCODE as cube } from './fixtures/cube10';
import { parseGcode } from './gcode';
import { packLayers, readPackedLayers, unpackLayers } from './pack';

const f32 = (v: number) => Math.fround(v);

describe('packed layers', () => {
    it('come back as they went, to single precision', () => {
        const layers = parseGcode(cube).layers;
        const bytes = packLayers(layers);
        const back = unpackLayers(bytes);
        expect(back).toEqual(layers.map((l) => ({
            z: f32(l.z), height: f32(l.height),
            paths: l.paths.map((p) => ({ type: p.type, width: f32(p.width), points: p.points.map(f32) })),
        })));
        const packed = readPackedLayers(bytes.buffer as ArrayBuffer);
        expect(packed.layerPaths[packed.z.length]).toBe(packed.pathType.length);
        expect(packed.pathPoints[packed.pathType.length] * 2).toBe(packed.points.length);
    });

    it('read from a copy that does not start on a 4-byte boundary, and refuse what is not theirs', () => {
        const bytes = packLayers([{ z: 0.2, height: 0.2, paths: [{ type: 'Perimeter', width: 0.4, points: [0, 0, 1, 1] }] }, { z: 0.4, height: 0.2, paths: [] }]);
        const shifted = new Uint8Array(bytes.length + 1);
        shifted.set(bytes, 1);
        expect(unpackLayers(shifted.subarray(1))).toEqual([
            { z: f32(0.2), height: f32(0.2), paths: [{ type: 'Perimeter', width: f32(0.4), points: [0, 0, 1, 1] }] },
            { z: f32(0.4), height: f32(0.2), paths: [] },
        ]);
        expect(() => readPackedLayers(new Uint8Array(24))).toThrow(/not in a form/);
        expect(() => readPackedLayers(bytes.subarray(0, bytes.length - 3))).toThrow(/cut short/);
        expect(unpackLayers(packLayers([]))).toEqual([]);
    });
});
