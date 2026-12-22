import { describe, expect, it } from 'vitest';
import { buildCatalogue, guessType, parseSlicerHelp, parseTypeTable } from './slicerHelp';

// Written for this test in the layout of `prusa-slicer --help-fff`; the words are ours.
const SAMPLE = [
    'SomeSlicer-9.9.9 test build',
    '',
    'Actions:',
    ' --export-gcode, --gcode, -g',
    '                     Writes the result.',
    '',
    'Other options:',
    ' --loglevel N        How much to say. (default: 1)',
    '',
    'Misc options:',
    ' --bed-shape         (default: 0x0,100x0,100x100,0x100)',
    ' --bed-heat N        Warmth of the bed after the first layer. (°C, default: 0)',
    ' --cooling           Turns the fan logic on. (default: 1)',
    ' --fan-wait N',
    '                     Switch the fan on below this time. (approximate seconds, default:',
    '                     60)',
    ' --first-layer-height N',
    '                     How thick the first layer is. (mm or %, default: 0.3)',
    ' --gap-fill-enabled  Fills gaps.',
    ' --pattern           Which way the lines go (for example (a) or (b)). (lines, grid,',
    '                     honeycomb; default: grid)',
    ' --retract-length N  Pull back this much. (mm (zero to disable), default: 2)',
    ' --start-gcode ABCD  Runs first. (default: G28 ; home\\nG1 Z5\\n)',
    ' --after-layer-gcode ABCD, --layer-gcode ABCD',
    '                     Runs after each layer.',
    ' --preset-name ABCD  ',
    'Layers and Perimeters:',
    ' --walls N           How many walls. ((minimum), default: 3)',
    ' --top-fill-pattern, --external-fill-pattern, --solid-fill-pattern',
    '                     Pattern on top. (monotonic, lines; default: monotonic)',
    ' --fill-density      How full the inside is. (%, default: 20%)',
    '',
].join('\n');

describe('slicer help', () => {
    const entries = parseSlicerHelp(SAMPLE);
    const get = (key: string) => entries.find((e) => e.key === key)!;

    it('reads each setting with its unit, default, choices and help, leaving out the command-line actions', () => {
        expect(entries.map((e) => e.key)).toEqual([
            'bed_shape', 'bed_heat', 'cooling', 'fan_wait', 'first_layer_height', 'gap_fill_enabled', 'pattern', 'retract_length', 'start_gcode',
            'after_layer_gcode', 'preset_name', 'walls', 'top_fill_pattern', 'fill_density',
        ]);
        expect(get('bed_heat')).toMatchObject({ arg: 'N', unit: '°C', default: '0', help: 'Warmth of the bed after the first layer.', section: 'Misc options' });
        expect(get('bed_shape')).toMatchObject({ arg: '', default: '0x0,100x0,100x100,0x100', help: '' });
        expect(get('fan_wait')).toMatchObject({ unit: 's', default: '60', help: 'Switch the fan on below this time.' });
        expect(get('first_layer_height')).toMatchObject({ unit: 'mm or %', default: '0.3' });
        expect(get('gap_fill_enabled')).toMatchObject({ arg: '', help: 'Fills gaps.' });
        expect(get('gap_fill_enabled').default).toBeUndefined();
        expect(get('pattern')).toMatchObject({ choices: ['lines', 'grid', 'honeycomb'], default: 'grid', help: 'Which way the lines go (for example (a) or (b)).' });
        expect(get('retract_length')).toMatchObject({ unit: 'mm', default: '2' });
        expect(get('start_gcode')).toMatchObject({ arg: 'ABCD', default: 'G28 ; home\\nG1 Z5\\n' });
        expect(get('after_layer_gcode').aliases).toEqual(['layer_gcode']);
        expect(get('walls')).toMatchObject({ unit: '', default: '3', section: 'Layers and Perimeters' });
        expect(get('top_fill_pattern')).toMatchObject({ aliases: ['external_fill_pattern', 'solid_fill_pattern'], choices: ['monotonic', 'lines'] });
        expect(get('fill_density')).toMatchObject({ unit: '%', default: '20%' });
    });

    it('builds the catalogue from the help and the saved defaults, typed by the table or by what the help says', () => {
        const defaults = {
            bed_shape: '0x0,100x0,100x100,0x100', bed_heat: '0', cooling: '1', fan_wait: '60', first_layer_height: '0.3', gap_fill_enabled: '1',
            pattern: 'grid', retract_length: '2', start_gcode: 'G28 ; home\\nG1 Z5\\n', layer_gcode: '', walls: '3', top_fill_pattern: 'monotonic',
            fill_density: '20%', idle_heat: '0', extruder_colour: '""',
        };
        const types = parseTypeTable('int: walls\nlist int: bed_heat\n    idle_heat\nlist bool: cooling\nlist float: retract_length\nfloatOrPercent: first_layer_height');
        const catalogue = buildCatalogue('9.9.9', entries, defaults, types);
        const get = (key: string) => catalogue.options.find((o) => o.key === key)!;
        expect(catalogue.version).toBe('9.9.9');
        // The alias carries the help to the saved key; the profile-library name is left out.
        expect(catalogue.options.map((o) => o.key)).toEqual([
            'bed_heat', 'bed_shape', 'cooling', 'extruder_colour', 'fan_wait', 'fill_density', 'first_layer_height', 'gap_fill_enabled', 'idle_heat',
            'layer_gcode', 'pattern', 'retract_length', 'start_gcode', 'top_fill_pattern', 'walls',
        ]);
        expect(get('layer_gcode')).toMatchObject({ type: 'text', help: 'Runs after each layer.' });
        expect(get('bed_heat')).toMatchObject({ type: 'list', item: 'int', unit: '°C', default: '0' });
        expect(get('idle_heat')).toMatchObject({ type: 'list', item: 'int', help: '' });
        expect(get('bed_shape').type).toBe('points');
        expect(get('cooling')).toMatchObject({ type: 'list', item: 'bool' });
        expect(get('fan_wait').type).toBe('float');
        expect(get('first_layer_height').type).toBe('floatOrPercent');
        expect(get('gap_fill_enabled').type).toBe('bool');
        expect(get('pattern')).toMatchObject({ type: 'enum', choices: ['lines', 'grid', 'honeycomb'] });
        expect(get('start_gcode')).toMatchObject({ type: 'text', default: 'G28 ; home\\nG1 Z5\\n' });
        expect(get('walls').type).toBe('int');
        expect(get('fill_density').type).toBe('percent');
        expect(get('extruder_colour').default).toBe('');
    });

    it('guesses the type of a setting it has no table entry for', () => {
        const g = (arg: string, unit: string, value: string, key = 'x') => guessType({ key, arg, unit, choices: undefined }, value).type;
        expect(g('N', 'mm', '0.2')).toBe('float');
        expect(g('N', 'layers', '3')).toBe('int');
        expect(g('N', 'mm or %', '0')).toBe('floatOrPercent');
        expect(g('', '%', '20%')).toBe('percent');
        expect(g('', '', '1')).toBe('bool');
        expect(g('ABCD', '', '', 'end_gcode')).toBe('text');
        expect(g('ABCD', '', '[name].gcode', 'output_name')).toBe('string');
        expect(g('N', 'mm/s', '500,200')).toBe('list');
    });
});
