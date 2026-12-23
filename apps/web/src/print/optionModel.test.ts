import { describe, expect, it } from 'vitest';
import { PRINT_LAYOUT, type PrintOption } from '@jarvis/core/print';
import {
    bedShape, changedValues, extruderCount, findOptions, firstItem, labelOf, otherItems, rectBed, sameValue, withFirst,
} from './optionModel';

const option = (key: string, type: PrintOption['type'], extra: Partial<PrintOption> = {}): PrintOption =>
    ({ key, type, unit: '', default: '', help: '', section: '', ...extra });

describe('profile editor', () => {
    it('finds settings by label, key or group across the pages of a kind', () => {
        const organic = findOptions(PRINT_LAYOUT.process, 'organic');
        expect(organic.map((r) => r.key)).toContain('support_tree_angle');
        expect(organic[0]).toMatchObject({ page: 'Support material', group: 'Organic supports' });
        expect(findOptions(PRINT_LAYOUT.process, 'brim').map((r) => r.key)).toEqual(['skirt_distance', 'brim_type', 'brim_width', 'brim_separation', 'wipe_tower_brim_width']);
        expect(findOptions(PRINT_LAYOUT.process, 'xy spacing').map((r) => r.key)).toEqual(['support_material_xy_spacing']);
        expect(findOptions(PRINT_LAYOUT.filament, '  ')).toEqual([]);
        expect(findOptions(PRINT_LAYOUT.process, 'speed', 3)).toHaveLength(3);
    });

    it('sends only the keys changed from the saved profile', () => {
        const byKey = new Map([
            ['layer_height', option('layer_height', 'float', { default: '0.3' })],
            ['fill_density', option('fill_density', 'percent', { default: '20%' })],
            ['perimeters', option('perimeters', 'int', { default: '3' })],
            ['seam_position', option('seam_position', 'enum', { default: 'aligned', choices: ['aligned', 'rear'] })],
        ]);
        const saved = { layer_height: '0.2', fill_density: '20%' };
        expect(changedValues(byKey, saved, { layer_height: '0.20', fill_density: '25%', perimeters: '3', seam_position: 'rear' }))
            .toEqual({ fill_density: '25%', seam_position: 'rear' });
        expect(sameValue(byKey.get('layer_height')!, '0.0001', '0.00010')).toBe(true);
        expect(sameValue(byKey.get('layer_height')!, '0.0001', '0.0002')).toBe(false);
    });

    it('edits a list by its first value', () => {
        const limits = option('machine_max_feedrate_x', 'list', { item: 'float' });
        expect(firstItem(limits, '500,200')).toBe('500');
        expect(withFirst(limits, '500,200', '400')).toBe('400,200');
        expect(withFirst(limits, '300,300', '250')).toBe('250,250');
        expect(otherItems(limits, '500,200')).toEqual(['200']);
        expect(otherItems(limits, '300,300')).toEqual([]);
        expect(firstItem(option('layer_height', 'float'), '0.2')).toBe('0.2');
        expect(extruderCount({ nozzle_diameter: '0.4,0.4' })).toBe(2);
        expect(extruderCount({})).toBe(1);
    });

    it('shows a rectangular bed as size and origin', () => {
        expect(rectBed('0x0,400x0,400x400,0x400')).toEqual({ size: [400, 400], origin: [0, 0] });
        expect(rectBed('-100x-50,100x-50,100x150,-100x150')).toEqual({ size: [200, 200], origin: [100, 50] });
        expect(rectBed('0x0,10x0,5x8')).toBeNull();
        expect(bedShape({ size: [220.5, 200], origin: [0, 0] })).toBe('0x0,220.5x0,220.5x200,0x200');
        expect(bedShape({ size: [200, 200], origin: [100, 100] })).toBe('-100x-100,100x-100,100x100,-100x100');
        expect(labelOf(PRINT_LAYOUT, 'support_material_style')).toBe('Style');
        expect(labelOf(PRINT_LAYOUT, 'nothing_here')).toBe('nothing_here');
    });
});
