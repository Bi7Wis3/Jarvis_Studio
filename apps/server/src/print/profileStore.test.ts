import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PrintProfileStore } from './profileStore.js';

const root = () => join(mkdtempSync(join(tmpdir(), 'print-profiles-')), 'print');
const PRINTER = 'Tronxy X5SA 400 Bowden 0.4';
const PROCESS = '0.20 mm Standard @Tronxy';
const FILAMENT = 'PLA @Tronxy';

describe('print profile store', () => {
    it('starts with the studio\'s profiles, summed up', () => {
        const store = new PrintProfileStore(root());
        const list = store.list();
        expect(list.printer).toEqual([{ kind: 'printer', name: PRINTER, bed: [400, 400, 400], bedOrigin: [0, 0], nozzle: 0.4 }]);
        expect(list.process.map((p) => p.name)).toEqual(['0.12 mm Fine @Tronxy', PROCESS, '0.28 mm Draft @Tronxy']);
        expect(list.process[1]).toEqual({ kind: 'process', name: PROCESS, layerHeight: 0.2, firstLayerHeight: 0.24, infill: 20, supports: false, brim: 0 });
        expect(list.filament.map((p) => p.name)).toEqual(['ABS and ASA @Tronxy', 'PETG @Tronxy', FILAMENT]);
        expect(list.filament[2]).toEqual({ kind: 'filament', name: FILAMENT, type: 'PLA', nozzleTemperature: 210, bedTemperature: 60, diameter: 1.75 });
        expect(store.read('process', PROCESS).values.perimeters).toBe('3');
    });

    it('copies a default in only once, and never over the owner\'s file', () => {
        const dir = root();
        const store = new PrintProfileStore(dir);
        store.save('process', PROCESS, { fill_density: '30%' });
        store.remove('filament', FILAMENT);
        const again = new PrintProfileStore(dir);
        expect(again.read('process', PROCESS).profile).toMatchObject({ infill: 30 });
        expect(again.names('filament')).toEqual(['ABS and ASA @Tronxy', 'PETG @Tronxy']);
        // A file there before the first start is kept as it is.
        const other = join(mkdtempSync(join(tmpdir(), 'print-profiles-')), 'print');
        mkdirSync(join(other, 'printer'), { recursive: true });
        writeFileSync(join(other, 'printer', `${PRINTER}.ini`), 'nozzle_diameter = 0.6\n');
        expect(new PrintProfileStore(other).list().printer).toMatchObject([{ name: PRINTER, nozzle: 0.6, bed: [200, 200, 200] }]);
    });

    it('saves, renames, duplicates and deletes, keeping keys and comments not changed', () => {
        const store = new PrintProfileStore(root());
        const before = readFileSync(store.file('printer', PRINTER), 'utf8');
        const saved = store.save('printer', PRINTER, { nozzle_diameter: 0.6, retract_length: 4 });
        expect(saved.profile).toMatchObject({ nozzle: 0.6 });
        const after = readFileSync(store.file('printer', PRINTER), 'utf8');
        expect(after.split('\n')[0]).toBe(before.split('\n')[0]);
        expect(after.split('\n').length).toBe(before.split('\n').length);
        expect(after).toContain('retract_length = 4\n');

        expect(store.save('filament', 'PETG', { filament_type: 'PETG', temperature: 240, cooling: false }).profile)
            .toMatchObject({ type: 'PETG', nozzleTemperature: 240 });
        expect(store.read('filament', 'PETG').values.cooling).toBe('0');
        expect(store.duplicate('filament', 'PETG')).toBe('PETG copy');
        expect(store.duplicate('filament', 'PETG')).toBe('PETG copy 2');
        expect(() => store.duplicate('filament', 'PETG', 'petg copy')).toThrow(/already/);
        expect(store.rename('filament', 'PETG copy 2', 'PETG fast')).toBe('PETG fast');
        expect(() => store.rename('filament', 'PETG fast', 'PETG')).toThrow(/already/);
        store.remove('filament', 'PETG copy');
        expect(store.names('filament')).toEqual(['ABS and ASA @Tronxy', 'PETG', 'PETG @Tronxy', 'PETG fast', FILAMENT]);
        expect(() => store.read('filament', 'PETG copy')).toThrow(/no filament profile "PETG copy"/);
    });

    it('refuses names that are not plain file names, and values over several lines', () => {
        const dir = root();
        const store = new PrintProfileStore(dir);
        for (const bad of ['', '  ', '../evil', 'a/b', 'a\\b', '.hidden']) {
            expect(() => store.save('process', bad, { layer_height: 0.1 })).toThrow();
        }
        expect(existsSync(join(dir, 'evil.ini'))).toBe(false);
        expect(() => store.save('process', 'Fine', { start_gcode: 'G28\nG1' })).toThrow(/one line/);
        expect(() => store.names('resin' as never)).toThrow(/no kind of profile/);
    });
});
