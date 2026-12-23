import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OptionCatalogue } from '@jarvis/core/print';
import { checkPrusaSlicer, locatePrusaSlicer, overrideArgs, PrusaSlicer, prusaArgs, settingArgs, slicerError } from './prusaSlicer.js';

const UNPACKED = join(homedir(), '.cache', 'jarvis-print', 'prusa-slicer');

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

    it('is found from the setting first, then JARVIS_PRUSA_SLICER, then on PATH, then the unpacked copy', () => {
        const dir = mkdtempSync(join(tmpdir(), 'prusa-'));
        const program = join(dir, 'prusa-slicer');
        writeFileSync(program, '#!/bin/sh\n');
        chmodSync(program, 0o755);
        const other = join(dir, 'other');
        writeFileSync(other, '#!/bin/sh\n');
        chmodSync(other, 0o755);
        const home = mkdtempSync(join(tmpdir(), 'home-'));
        expect(locatePrusaSlicer({ JARVIS_PRUSA_SLICER: program, PATH: dir }, other, home)).toEqual({ path: other, source: 'setting' });
        expect(locatePrusaSlicer({ JARVIS_PRUSA_SLICER: program, PATH: '' }, '', home)).toEqual({ path: program, source: 'environment' });
        expect(locatePrusaSlicer({ PATH: dir }, '', home)).toEqual({ path: program, source: 'path' });
        expect(locatePrusaSlicer({ PATH: '' }, '', home)).toEqual({ path: null, source: null });
        mkdirSync(join(home, '.cache', 'jarvis-print'), { recursive: true });
        const unpacked = join(home, '.cache', 'jarvis-print', 'prusa-slicer');
        writeFileSync(unpacked, '#!/bin/sh\n');
        chmodSync(unpacked, 0o755);
        expect(locatePrusaSlicer({ PATH: '' }, '', home)).toEqual({ path: unpacked, source: 'unpacked' });
        // A wrong path set is said plainly, and nothing else is tried.
        expect(locatePrusaSlicer({ JARVIS_PRUSA_SLICER: program, PATH: dir }, join(dir, 'missing'), home))
            .toEqual({ path: null, source: 'setting', error: `The slicer set in Options > Printing (${join(dir, 'missing')}) does not exist` });
        const plain = join(dir, 'plain.txt');
        writeFileSync(plain, 'x');
        expect(locatePrusaSlicer({ PATH: dir }, plain, home).error).toMatch(/is not a program that can be run/);
        expect(locatePrusaSlicer({ PATH: dir }, dir, home).error).toMatch(/is a folder, not a program/);
        expect(locatePrusaSlicer({ JARVIS_PRUSA_SLICER: join(dir, 'missing'), PATH: dir }, '', home))
            .toEqual({ path: null, source: 'environment', error: `JARVIS_PRUSA_SLICER (${join(dir, 'missing')}) does not exist` });
        // The class says where it found it, and why not.
        expect(new PrusaSlicer({ PATH: '' }, () => join(dir, 'missing')).find()).toBeNull();
    });

    it('checks a path without saving it: only --help, no shell', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'prusa-check-'));
        const fake = join(dir, 'fake-prusa');
        const log = join(dir, 'args');
        writeFileSync(fake, `#!/bin/sh\necho "$@" > '${log}'\necho "PrusaSlicer-2.9.2+linux-x64-GTK3 based on Slic3r"\n`);
        chmodSync(fake, 0o755);
        expect(await checkPrusaSlicer(fake)).toEqual({ found: { path: fake, version: '2.9.2' } });
        expect(readFileSync(log, 'utf8').trim()).toBe('--help');
        const notIt = join(dir, 'not-it');
        writeFileSync(notIt, '#!/bin/sh\necho hello\n');
        chmodSync(notIt, 0o755);
        expect(await checkPrusaSlicer(notIt)).toEqual({ found: null, error: 'It ran, but did not answer as PrusaSlicer does' });
        const slow = join(dir, 'slow');
        writeFileSync(slow, '#!/bin/sh\nsleep 5\n');
        chmodSync(slow, 0o755);
        expect(await checkPrusaSlicer(slow, 300)).toEqual({ found: null, error: 'It did not answer within 0.3 s' });
        expect(await checkPrusaSlicer('prusa-slicer; rm -rf /')).toEqual({ found: null, error: 'That path is not a full path (it must start with /)' });
        expect(await checkPrusaSlicer(join(dir, 'nothing'))).toEqual({ found: null, error: 'That path does not exist' });
        expect(await checkPrusaSlicer('  ')).toEqual({ found: null, error: 'That path is empty' });
    });

    it.skipIf(!existsSync(UNPACKED))('checks the unpacked copy as PrusaSlicer', { timeout: 30000 }, async () => {
        expect((await checkPrusaSlicer(UNPACKED, 20000)).found).toMatchObject({ path: UNPACKED, version: expect.stringMatching(/^2\./) });
    });
});
