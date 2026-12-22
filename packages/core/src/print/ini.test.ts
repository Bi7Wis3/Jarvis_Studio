import { describe, expect, it } from 'vitest';
import { formatIni, iniValueProblem, iniValues, parseIni, withIniValues, withoutIniKeys } from './ini';
import { bedBox, parseDuration, printJobProblem, profileSummary, newPrintJob } from './job';

const TEXT = '# made by hand\nbed_shape = 0x0,400x0,400x400,0x400\n\nlayer_gcode = \nstart_gcode = G28\\nG1 Z5 ; home\nunknown_key=7\n';

describe('ini files', () => {
    it('reads and writes a file unchanged, comments and unknown keys kept in order', () => {
        const file = parseIni(TEXT);
        expect(iniValues(file)).toEqual({ bed_shape: '0x0,400x0,400x400,0x400', layer_gcode: '', start_gcode: 'G28\\nG1 Z5 ; home', unknown_key: '7' });
        expect(formatIni(file)).toBe(TEXT.replace('unknown_key=7', 'unknown_key = 7'));
    });

    it('changes keys where they are and adds new ones at the end', () => {
        const file = withIniValues(parseIni(TEXT), { layer_gcode: 'M117', fill_density: '20%' });
        const out = formatIni(withoutIniKeys(file, ['unknown_key']));
        expect(out.split('\n')).toEqual(['# made by hand', 'bed_shape = 0x0,400x0,400x400,0x400', '', 'layer_gcode = M117', 'start_gcode = G28\\nG1 Z5 ; home', 'fill_density = 20%', '']);
        expect(iniValueProblem('a b', '1')).toMatch(/not a setting/);
        expect(iniValueProblem('start_gcode', 'G28\nG1')).toMatch(/one line/);
        expect(iniValueProblem('start_gcode', 'G28\\nG1')).toBeNull();
    });
});

describe('profiles and jobs', () => {
    it('sums up each kind of profile, with the slicer\'s defaults for keys left out', () => {
        expect(profileSummary('printer', 'P', { bed_shape: '-5x-5,295x-5,295x295,-5x295', max_print_height: '300', nozzle_diameter: '0.6,0.4' }))
            .toEqual({ kind: 'printer', name: 'P', bed: [300, 300, 300], bedOrigin: [-5, -5], nozzle: 0.6 });
        expect(profileSummary('process', 'Q', { layer_height: '0.2', first_layer_height: '150%', fill_density: '15%' }))
            .toEqual({ kind: 'process', name: 'Q', layerHeight: 0.2, firstLayerHeight: expect.closeTo(0.3, 9), infill: 15, supports: false, brim: 0 });
        expect(profileSummary('filament', 'F', { filament_type: 'PETG', temperature: '240', bed_temperature: '80' }))
            .toEqual({ kind: 'filament', name: 'F', type: 'PETG', nozzleTemperature: 240, bedTemperature: 80, diameter: 1.75 });
        expect(bedBox({})).toEqual({ min: [0, 0], max: [200, 200] });
    });

    it('checks a job\'s own values and reads time estimates', () => {
        const job = newPrintJob();
        expect(printJobProblem(job)).toBeNull();
        expect(printJobProblem({ ...job, overrides: { infill: 120 } })).toMatch(/0 to 100/);
        expect(printJobProblem({ ...job, plate: [{ partId: 'a', copies: 0 }] })).toMatch(/one copy/);
        expect(printJobProblem({ ...job, plate: [{ partId: 'a', copies: 1 }, { partId: 'a', copies: 2 }] })).toMatch(/twice/);
        expect(parseDuration('1d 2h 3m 4s')).toBe(93784);
        expect(parseDuration('14m 51s')).toBe(891);
    });
});
