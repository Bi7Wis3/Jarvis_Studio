import { describe, expect, it } from 'vitest';
import { formatIni, iniValueProblem, iniValues, parseIni } from './ini';
import { profileSummary } from './job';
import { newPrinterProblem, printerProfileValues, type NewPrinter } from './printerTemplate';

const TEST_220: NewPrinter = { name: 'Test 220', bed: [220, 220, 250], origin: 'front-left', nozzle: 0.4, firmware: 'marlin2', heatedBed: true, bowden: false };

/** The values written as an .ini file and read back, as the profile store does. */
const roundTrip = (values: Record<string, string>) => iniValues(parseIni(formatIni({ lines: Object.entries(values).map(([key, value]) => ({ key, value })) })));

describe('new printer profile', () => {
    it('gives a profile whose summary is the facts it was made from', () => {
        const values = roundTrip(printerProfileValues(TEST_220));
        expect(profileSummary('printer', 'Test 220', values)).toEqual({ kind: 'printer', name: 'Test 220', bed: [220, 220, 250], bedOrigin: [0, 0], nozzle: 0.4 });
        expect(values.gcode_flavor).toBe('marlin2');
        // Every value keeps to one line.
        expect(Object.entries(printerProfileValues(TEST_220)).map(([k, v]) => iniValueProblem(k, v)).filter(Boolean)).toEqual([]);
    });

    it('centres the bed on 0, 0 when asked', () => {
        const values = printerProfileValues({ ...TEST_220, bed: [180, 180, 300], origin: 'centre' });
        expect(values.bed_shape).toBe('-90x-90,90x-90,90x90,-90x90');
        expect(profileSummary('printer', 'Delta', values)).toMatchObject({ bed: [180, 180, 300], bedOrigin: [-90, -90] });
        // The prime line and the park stay on the bed.
        expect(values.start_gcode).toContain('G1 X-85 Y-80 F6000');
        expect(values.end_gcode).toContain('G1 X-80 Y80 F6000 ; park at the back');
    });

    it('retracts by the feed, limits layers by the nozzle and heats only what is there', () => {
        const direct = printerProfileValues(TEST_220);
        const bowden = printerProfileValues({ ...TEST_220, bowden: true, nozzle: 0.6, heatedBed: false, firmware: 'klipper' });
        expect([direct.retract_length, direct.wipe, direct.retract_lift]).toEqual(['0.8', '0', '0.2']);
        expect([bowden.retract_length, bowden.wipe, bowden.retract_lift]).toEqual(['5', '1', '0']);
        expect([direct.min_layer_height, direct.max_layer_height]).toEqual(['0.08', '0.3']);
        expect([bowden.min_layer_height, bowden.max_layer_height]).toEqual(['0.12', '0.45']);
        expect(direct.start_gcode).toMatch(/M190 S\[first_layer_bed_temperature\]/);
        expect(direct.end_gcode).toContain('M140 S0');
        expect(bowden.start_gcode).not.toMatch(/M1[49]0/);
        expect(bowden.end_gcode).not.toContain('M140');
        expect([direct.autoemit_temperature_commands, bowden.autoemit_temperature_commands]).toEqual(['1', '0']);
        expect(bowden.gcode_flavor).toBe('klipper');
    });

    it('refuses facts that cannot be a printer, in plain words', () => {
        expect(newPrinterProblem(TEST_220)).toBeNull();
        expect(newPrinterProblem({ ...TEST_220, bed: [220, 0, 250] })).toBe('The bed depth (Y) must be more than 0 mm');
        expect(newPrinterProblem({ ...TEST_220, nozzle: 0 })).toMatch(/nozzle/);
        expect(newPrinterProblem({ ...TEST_220, firmware: 'grbl' as never })).toMatch(/^The firmware must be one of Marlin 2/);
        // Fine values are kept as typed.
        expect(printerProfileValues({ ...TEST_220, bed: [220.0001, 220, 250] }).bed_shape).toBe('0x0,220.0001x0,220.0001x220,0x220');
    });
});
