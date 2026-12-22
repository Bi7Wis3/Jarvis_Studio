import { describe, expect, it } from 'vitest';
import {
    iniToText, joinList, layoutKeys, leftOut, listItems, optionValueProblem, overrideProblem, PRINT_LAYOUT, resolveLayout, textToIni, withFirstItem,
    type OptionCatalogue, type PrintOption,
} from './options';

const option = (key: string, type: PrintOption['type'], extra: Partial<PrintOption> = {}): PrintOption =>
    ({ key, type, unit: '', default: '', help: '', section: '', ...extra });

describe('profile layout', () => {
    it('lists each key once, and none of those left out', () => {
        const keys = layoutKeys();
        expect(keys.length).toBeGreaterThan(250);
        expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
        expect(keys.filter((k) => leftOut(k))).toEqual([]);
        expect(PRINT_LAYOUT.process.map((p) => p.title)).toEqual([
            'Layers and perimeters', 'Infill', 'Skirt and brim', 'Support material', 'Speed', 'Multiple extruders', 'Advanced', 'Output options', 'Notes',
        ]);
    });

    it('leaves out what needs the network, runs programs or is for resin printers', () => {
        expect(leftOut('print_host')).toMatch(/network/);
        expect(leftOut('printhost_apikey')).toMatch(/network/);
        expect(leftOut('post_process')).toMatch(/programs/);
        expect(leftOut('printer_technology')).toMatch(/resin/);
        expect(leftOut('layer_height')).toBeNull();
    });

    it('fits the layout to a catalogue: unknown keys dropped, unlisted ones under More', () => {
        const catalogue: OptionCatalogue = {
            version: '1', options: [
                option('layer_height', 'float'), option('perimeters', 'int'), option('temperature', 'list', { item: 'int' }),
                option('nozzle_diameter', 'list', { item: 'float' }), option('brand_new_thing', 'bool'), option('filament_new_thing', 'float'),
                option('machine_new_limit', 'list', { item: 'float' }), option('post_process', 'string'),
            ],
        };
        const { pages, kindOf, placed, more } = resolveLayout(catalogue);
        expect(placed).toBe(4);
        expect(more).toBe(3);
        expect(pages.process.map((p) => p.title)).toEqual(['Layers and perimeters', 'Advanced']);
        expect(pages.process[0].groups.map((g) => g.title)).toEqual(['Layer height', 'Vertical shells']);
        expect(pages.process[1].groups).toEqual([{ title: 'More', rows: [{ key: 'brand_new_thing', label: 'Brand new thing' }] }]);
        expect(pages.filament.find((p) => p.title === 'Advanced')!.groups.at(-1)!.rows.map((r) => r.key)).toEqual(['filament_new_thing']);
        expect(kindOf).toEqual({
            layer_height: 'process', perimeters: 'process', temperature: 'filament', nozzle_diameter: 'printer', brand_new_thing: 'process',
            filament_new_thing: 'filament', machine_new_limit: 'printer',
        });
    });
});

describe('setting values', () => {
    it('checks a value by its type and choices', () => {
        expect(optionValueProblem(option('perimeters', 'int'), '3')).toBeNull();
        expect(optionValueProblem(option('perimeters', 'int'), '2.5')).toBe('perimeters: "2.5" must be a whole number');
        expect(optionValueProblem(option('layer_height', 'float'), '0.0001')).toBeNull();
        expect(optionValueProblem(option('layer_height', 'float'), 'thin', 'Layer height')).toBe('Layer height: "thin" must be a number');
        expect(optionValueProblem(option('fill_density', 'percent'), '15%')).toBeNull();
        expect(optionValueProblem(option('fill_density', 'percent'), '15')).toMatch(/percentage/);
        expect(optionValueProblem(option('first_layer_height', 'floatOrPercent'), '120%')).toBeNull();
        expect(optionValueProblem(option('first_layer_height', 'floatOrPercent'), '0.25')).toBeNull();
        expect(optionValueProblem(option('first_layer_height', 'floatOrPercent'), 'x%')).toMatch(/number/);
        expect(optionValueProblem(option('wipe', 'bool'), '1')).toBeNull();
        expect(optionValueProblem(option('wipe', 'bool'), 'yes')).toMatch(/0 \(off\) or 1/);
        const style = option('support_material_style', 'enum', { choices: ['grid', 'snug', 'organic'] });
        expect(optionValueProblem(style, 'organic')).toBeNull();
        expect(optionValueProblem(style, 'tree')).toBe('support_material_style: "tree" must be one of grid, snug, organic');
        expect(optionValueProblem(option('bed_shape', 'points'), '0x0,200x0,200x200,0x200')).toBeNull();
        expect(optionValueProblem(option('bed_shape', 'points'), '0x0,200x0')).toMatch(/three corners/);
        const temps = option('temperature', 'list', { item: 'int' });
        expect(optionValueProblem(temps, '215,220')).toBeNull();
        expect(optionValueProblem(temps, '215,hot')).toMatch(/has a value that must be a whole number/);
        expect(optionValueProblem(option('filament_retract_length', 'list', { item: 'float', nullable: true }), 'nil')).toBeNull();
        expect(optionValueProblem(option('retract_length', 'list', { item: 'float' }), 'nil')).toMatch(/number/);
        expect(optionValueProblem(option('start_gcode', 'text'), 'G28\nG1')).toMatch(/one line/);
    });

    it('keeps g-code on one line with the slicer\'s escapes', () => {
        const text = 'G28 ; home\nM117 C:\\path';
        expect(textToIni(text)).toBe('G28 ; home\\nM117 C:\\\\path');
        expect(iniToText(textToIni(text))).toBe(text);
        expect(iniToText('G28\\nG1 Z5\\n')).toBe('G28\nG1 Z5\n');
    });

    it('splits and joins per-extruder lists, quoting texts as the slicer does', () => {
        expect(listItems('0.4,0.6', 'float')).toEqual(['0.4', '0.6']);
        expect(listItems('PLA;PETG', 'string')).toEqual(['PLA', 'PETG']);
        expect(listItems('"; Filament gcode\\n";""', 'text')).toEqual(['; Filament gcode\\n', '']);
        expect(listItems('"say \\"hi\\"";x', 'string')).toEqual(['say "hi"', 'x']);
        expect(joinList(['; start\\n', 'PLA'], 'text')).toBe('"; start\\n";PLA');
        expect(joinList(['say "hi"'], 'string')).toBe('"say \\"hi\\""');
        expect(withFirstItem('300,300', 'float', '250')).toBe('250,250');
        expect(withFirstItem('500,200', 'float', '400')).toBe('400,200');
        expect(withFirstItem('0.4', 'float', '0.6')).toBe('0.6');
    });

    it('takes as a per-print setting only known print or filament settings with right values', () => {
        const catalogue: OptionCatalogue = {
            version: '2.9.2', options: [
                option('perimeters', 'int'), option('support_material_style', 'enum', { choices: ['grid', 'snug', 'organic'] }),
                option('temperature', 'list', { item: 'int' }), option('nozzle_diameter', 'list', { item: 'float' }), option('layer_height', 'float'),
            ],
        };
        const { kindOf } = resolveLayout(catalogue);
        expect(overrideProblem('perimeters', '5', catalogue, kindOf)).toBeNull();
        expect(overrideProblem('support_material_style', 'organic', catalogue, kindOf)).toBeNull();
        expect(overrideProblem('temperature', '220', catalogue, kindOf)).toBeNull();
        expect(overrideProblem('perimeters', 'five', catalogue, kindOf)).toMatch(/whole number/);
        expect(overrideProblem('support_material_style', 'tree', catalogue, kindOf)).toMatch(/one of grid, snug, organic/);
        expect(overrideProblem('flux_capacitor', '1', catalogue, kindOf)).toBe('There is no setting "flux_capacitor" in PrusaSlicer 2.9.2');
        expect(overrideProblem('nozzle_diameter', '0.6', catalogue, kindOf)).toBe('nozzle_diameter is a printer setting: change it in the printer profile instead');
        expect(overrideProblem('layer_height', '0.1', catalogue, kindOf)).toMatch(/layer height setting of this print/);
        expect(overrideProblem('post_process', '/bin/sh', catalogue, kindOf)).toMatch(/runs other programs/);
    });
});
