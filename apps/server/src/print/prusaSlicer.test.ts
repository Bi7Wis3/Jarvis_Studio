import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { locatePrusaSlicer, overrideArgs, prusaArgs, slicerError } from './prusaSlicer.js';

describe('PrusaSlicer command line', () => {
    it('loads the three profiles, sets the overrides and arranges the plate around the bed\'s middle', () => {
        const args = prusaArgs({
            printer: '/p/printer.ini', process: '/p/process.ini', filament: '/p/filament.ini',
            overrides: { layerHeight: 0.15, infill: 25, supports: true, brim: 5 }, center: [200, 200], output: '/out/a.gcode',
        }, '/t/plate.3mf');
        expect(args).toEqual([
            '--load', '/p/printer.ini', '--load', '/p/process.ini', '--load', '/p/filament.ini',
            '--layer-height', '0.15', '--fill-density', '25%', '--support-material', '--support-material-auto', '--brim-width', '5',
            '--no-binary-gcode', '--duplicate', '1', '--center', '200,200', '--export-gcode', '--output', '/out/a.gcode', '/t/plate.3mf',
        ]);
        expect(overrideArgs({})).toEqual([]);
        expect(overrideArgs({ supports: false, brim: 0, infill: 0 })).toEqual(['--fill-density', '0%', '--no-support-material', '--brim-width', '0']);
    });

    it('turns what the slicer says into a plain error', () => {
        expect(slicerError('10 => Processing triangulated mesh\nAll objects are outside of the print volume.\n', '')).toBe('All objects are outside of the print volume.');
        expect(slicerError('', '[2026-12-22 14:22:38.899719] [0x000070252c88c400] [error]   stl_open_count_facets: The input is an empty file: e.stl\ne.stl: Loading of a model file failed.\n'))
            .toBe('stl_open_count_facets: The input is an empty file: e.stl e.stl: Loading of a model file failed.');
        expect(slicerError('', '')).toMatch(/without saying why/);
    });

    it('is found from JARVIS_PRUSA_SLICER first, then on PATH', () => {
        const dir = mkdtempSync(join(tmpdir(), 'prusa-'));
        const program = join(dir, 'prusa-slicer');
        writeFileSync(program, '#!/bin/sh\n');
        chmodSync(program, 0o755);
        expect(locatePrusaSlicer({ JARVIS_PRUSA_SLICER: program, PATH: '' })).toBe(program);
        expect(locatePrusaSlicer({ JARVIS_PRUSA_SLICER: join(dir, 'missing'), PATH: dir })).toBeNull();
        expect(locatePrusaSlicer({ PATH: dir })).toBe(program);
    });
});
