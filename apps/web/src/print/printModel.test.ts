import { describe, expect, it } from 'vitest';
import { newPrintJob, packLayers, parseGcode, readPackedLayers, type GcodeLayer } from '@jarvis/core/print';
import { CUBE10_GCODE } from '../../../../packages/core/src/print/fixtures/cube10';
import {
    allOnPlate, buildLayerLines, clampCopies, featureColour, formatLength, formatTime, formatWeight, gcodeToScene, layerRanges, legend,
    overrideChange, shownPlate, typedNumber, withCopies, withPart,
} from './printModel';

const LAYERS: GcodeLayer[] = [
    {
        z: 0.2, height: 0.2, paths: [
            { type: 'Skirt/Brim', width: 0.5, points: [0, 0, 10, 0, 10, 10] },
            { type: 'External perimeter', width: 0.45, points: [1, 1, 2, 1] },
        ],
    },
    { z: 0.4, height: 0.2, paths: [] },
    { z: 0.6, height: 0.2, paths: [{ type: 'Internal infill', width: 0.45, points: [3, 3, 4, 4, 5, 3, 6, 4] }] },
];

describe('layer preview buffers', () => {
    it('hold one segment per pair of points, layer after layer, with the draw range of each layer', () => {
        const lines = buildLayerLines(readPackedLayers(packLayers(LAYERS)), [5, 5]);
        expect(lines.positions.length).toBe(9 * 3);
        // 2 + 1 segments in the first layer, none in the second, 3 in the third.
        expect([...lines.layerEnd]).toEqual([6, 6, 12]);
        expect([...lines.index]).toEqual([0, 1, 1, 2, 3, 4, 5, 6, 6, 7, 7, 8]);
        // The first point (0, 0) at Z 0.2, the bed's middle (5, 5) at the origin; g-code Y runs to the view's -Z.
        expect([...lines.positions.subarray(0, 3)].map((v) => Number(v.toFixed(5)))).toEqual([-5, 0.2, 5]);
        expect([...lines.positions.subarray(24, 27)].map((v) => Number(v.toFixed(5)))).toEqual([1, 0.6, 1]);
        // Each point wears its path's colour.
        const hex = (i: number) => `#${[...lines.colours.subarray(3 * i, 3 * i + 3)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
        expect(hex(0)).toBe(featureColour('Skirt/Brim'));
        expect(hex(3)).toBe(featureColour('External perimeter'));
        expect(hex(8)).toBe(featureColour('Internal infill'));
        expect(lines.min.map((v) => Number(v.toFixed(5)))).toEqual([-5, 0.2, -5]);
        expect(lines.max.map((v) => Number(v.toFixed(5)))).toEqual([5, 0.6, 5]);
    });

    it('split into the layers below and the top one for any slider position', () => {
        const ends = new Uint32Array([6, 6, 12]);
        expect(layerRanges(ends, 1)).toEqual({ below: 0, top: [0, 6] });
        expect(layerRanges(ends, 2)).toEqual({ below: 6, top: [6, 0] });
        expect(layerRanges(ends, 3)).toEqual({ below: 6, top: [6, 6] });
        expect(layerRanges(ends, 99)).toEqual({ below: 6, top: [6, 6] });
        expect(layerRanges(ends, 0)).toEqual({ below: 0, top: [0, 0] });
        expect(layerRanges(new Uint32Array(0), 1)).toEqual({ below: 0, top: [0, 0] });
    });

    it('are built from a real slice: the cube stands on the bed, centred where the slicer put it', () => {
        const packed = readPackedLayers(packLayers(parseGcode(CUBE10_GCODE).layers));
        const lines = buildLayerLines(packed, [200, 200]);
        expect(lines.layerEnd.length).toBe(packed.z.length);
        expect(lines.layerEnd[lines.layerEnd.length - 1]).toBe(lines.index.length);
        // Ordered by layer: the ends never go down.
        expect([...lines.layerEnd].every((v, i, all) => i === 0 || v >= all[i - 1])).toBe(true);
        // Upright: the first layer at the bottom, about 10 mm high in all.
        expect(lines.min[1]).toBeCloseTo(packed.z[0], 5);
        expect(lines.max[1]).toBeGreaterThan(9.5);
        // The cube itself (without the skirt) is about 10 mm across, around the bed's middle.
        const cube = legend(packed.types).map((l) => l.type);
        expect(cube).toContain('External perimeter');
        expect(Math.abs((lines.min[0] + lines.max[0]) / 2)).toBeLessThan(2);
        expect(Math.abs((lines.min[2] + lines.max[2]) / 2)).toBeLessThan(2);
    });
});

describe('g-code to the view', () => {
    it('turns Z up into Y up, as the STL export turns Y up into Z up', () => {
        expect(gcodeToScene(210, 190, 3, [200, 200])).toEqual([10, 3, 10]);
        expect(gcodeToScene(200, 200, 0, [200, 200])).toEqual([0, 0, -0]);
        // A rotation of +90 degrees about X (the STL export) of the view point gives back the g-code point.
        const [x, y, z] = gcodeToScene(5, 7, 2, [0, 0]);
        expect([x, -z, y]).toEqual([5, 7, 2]);
    });
});

describe('result text', () => {
    it('gives time in hours and minutes', () => {
        expect(formatTime(0)).toBe('–');
        expect(formatTime(20)).toBe('under 1 min');
        expect(formatTime(12 * 60 + 20)).toBe('12 min');
        expect(formatTime(2 * 3600 + 5 * 60)).toBe('2 h 05 min');
        expect(formatTime(3600)).toBe('1 h 00 min');
    });

    it('gives filament in metres and grams', () => {
        expect(formatLength(1234.5)).toBe('1.23 m');
        expect(formatLength(80)).toBe('0.08 m');
        expect(formatWeight(3.71)).toBe('3.7 g');
        expect(formatWeight(123.4)).toBe('123 g');
    });

    it('lists the feature types present in legend order', () => {
        expect(legend(['Internal infill', 'Something new', 'Perimeter']).map((l) => l.type)).toEqual(['Perimeter', 'Internal infill', 'Something new']);
    });
});

describe('plate and overrides', () => {
    const job = { ...newPrintJob(), printer: 'P' };

    it('starts with the part being edited when nothing is saved, in the part workspace only', () => {
        expect(shownPlate(undefined, job, 'part', 'a', ['a', 'b'])).toEqual([{ partId: 'a', copies: 1 }]);
        expect(shownPlate(undefined, job, 'assembly', 'a', ['a', 'b'])).toEqual([]);
        expect(shownPlate(undefined, job, 'part', 'gone', ['a', 'b'])).toEqual([]);
        // A saved plate, even an empty one, is the user's.
        expect(shownPlate(job, job, 'part', 'a', ['a', 'b'])).toEqual([]);
        const saved = { ...job, plate: [{ partId: 'b', copies: 3 }] };
        expect(shownPlate(saved, saved, 'part', 'a', ['a', 'b'])).toEqual([{ partId: 'b', copies: 3 }]);
    });

    it('ticks parts on and off in the project order, keeping copies', () => {
        const order = ['a', 'b', 'c'];
        let plate = withPart([], 'c', true, order);
        plate = withPart(plate, 'a', true, order);
        expect(plate).toEqual([{ partId: 'a', copies: 1 }, { partId: 'c', copies: 1 }]);
        plate = withCopies(plate, 'c', 4);
        expect(withPart(plate, 'c', true, order)).toEqual(plate);
        expect(withPart(plate, 'a', false, order)).toEqual([{ partId: 'c', copies: 4 }]);
        expect(allOnPlate(plate, order)).toEqual([{ partId: 'a', copies: 1 }, { partId: 'b', copies: 1 }, { partId: 'c', copies: 4 }]);
    });

    it('keeps copies whole, from 1 to 999', () => {
        expect(clampCopies(0)).toBe(1);
        expect(clampCopies(-3)).toBe(1);
        expect(clampCopies(2.6)).toBe(3);
        expect(clampCopies(5000)).toBe(999);
        expect(clampCopies(NaN)).toBe(1);
        expect(withCopies([{ partId: 'a', copies: 1 }], 'a', 1200)).toEqual([{ partId: 'a', copies: 999 }]);
    });

    it('sends an override, or null to go back to the profile value', () => {
        expect(overrideChange('layerHeight', 0.15)).toEqual({ overrides: { layerHeight: 0.15 } });
        expect(overrideChange('supports', false)).toEqual({ overrides: { supports: false } });
        expect(overrideChange('brim', null)).toEqual({ overrides: { brim: null } });
        expect(overrideChange('infill', undefined)).toEqual({ overrides: { infill: null } });
    });

    it('reads typed numbers, with a decimal comma too, and keeps every digit', () => {
        expect(typedNumber('0,12345')).toBe(0.12345);
        expect(typedNumber(' 0.0001 ')).toBe(0.0001);
        expect(typedNumber('')).toBeNull();
        expect(typedNumber('abc')).toBeNull();
    });
});
