import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OptionCatalogue } from '@jarvis/core/print';
import { locatePrusaSlicer, overrideArgs, prusaArgs, settingArgs, slicerError } from './prusaSlicer.js';

describe('PrusaSlicer command line', () => {
    it('loads the three profiles, sets the overrides and keeps the plate\'s places', () => {
        const args = prusaArgs({
            printer: '/p/printer.ini', process: '/p/process.ini', filament: '/p/filament.ini',
            overrides: { layerHeight: 0.15, infill: 25, supports: true, brim: 5 }, output: '/out/a.gcode',
        }, '/t/plate.3mf');
        expect(args).toEqual([
            '--load', '/p/printer.ini', '--load', '/p/process.ini', '--load', '/p/filament.ini',
            '--layer-height', '0.15', '--fill-density', '25%', '--support-material', '--support-material-auto', '--brim-width', '5',
            '--no-binary-gcode', '--dont-arrange', '--export-gcode', '--output', '/out/a.gcode', '/t/plate.3mf',
        ]);
        // A copy lifted off the bed is not dropped onto it.
        expect(prusaArgs({ printer: 'p', process: 'q', filament: 'f', overrides: {}, lifted: true, output: 'o' }, 'i').slice(-6))
            .toEqual(['--dont-arrange', '--no-ensure-on-bed', '--export-gcode', '--output', 'o', 'i']);
        expect(overrideArgs({})).toEqual([]);
        expect(overrideArgs({ supports: false, brim: 0, infill: 0 })).toEqual(['--fill-density', '0%', '--no-support-material', '--brim-width', '0']);
    });

    it('passes any other setting as the command line takes it', () => {
        const catalogue: OptionCatalogue = {
            version: '2.9.2', options: [
                { key: 'perimeters', type: 'int', unit: '', default: '3', help: '', section: '' },
                { key: 'thin_walls', type: 'bool', unit: '', default: '0', help: '', section: '' },
                { key: 'filament_wipe', type: 'list', item: 'bool', unit: '', default: 'nil', help: '', section: '', nullable: true },
                { key: 'start_filament_gcode', type: 'list', item: 'text', unit: '', default: '', help: '', section: '' },
                { key: 'notes', type: 'text', unit: '', default: '', help: '', section: '' },
            ],
        };
        expect(overrideArgs({ more: { perimeters: '5', thin_walls: '1', filament_wipe: '0', notes: 'a\\nb\\\\c', start_filament_gcode: '"G1 X1\\nG1 Y1"' } }, catalogue))
            .toEqual(['--perimeters', '5', '--thin-walls', '--no-filament-wipe', '--notes', 'a\nb\\c', '--start-filament-gcode', '"G1 X1\\nG1 Y1"']);
        expect(settingArgs(catalogue.options[2], 'nil')).toEqual([]);
        expect(settingArgs({ key: 'z_offset', type: 'float' }, '-0.3')).toEqual(['--z-offset', '-0.3']);
        // The typed overrides come first, the rest after.
        expect(overrideArgs({ layerHeight: 0.1, more: { perimeters: '4' } }, catalogue)).toEqual(['--layer-height', '0.1', '--perimeters', '4']);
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
