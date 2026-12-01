import { describe, expect, it } from 'vitest';
import type { Part } from '@jarvis/core';
import type { AssemblyMates, Mate } from '@jarvis/core/mates';
import { holdingMatesOf } from './mateAnalysis';

const box = (id: string, y: number): Part => ({ id, name: id, shape: { kind: 'box', size: [10, 2, 10] }, position: [0, y, 0], rotation: [0, 0, 0],
    material: { color: '#888', metalness: 0, roughness: 1 } }) as Part;
const planes = (id: string, a: string, b: string): Mate[] => (['top', 'right', 'front'] as const).map((plane) => ({
    id: `${id}-${plane}`, name: `${id} ${plane}`, type: 'coincident', alignment: 'aligned',
    refs: [{ part: a, pick: { kind: 'plane', plane } }, { part: b, pick: { kind: 'plane', plane } }],
}) as unknown as Mate);

describe('the mates that hold a component', () => {
    const parts = [box('plate', 0), box('chip', 0), box('pads', 0), box('loose', 20)];
    const assembly = { mates: [...planes('chip', 'chip', 'plate'), ...planes('pads', 'pads', 'chip')] } as AssemblyMates;

    it('are its mates to what stays put, not those to what follows it', () => {
        expect(holdingMatesOf(parts, assembly, 'chip').map((m) => m.id)).toEqual(['chip-top', 'chip-right', 'chip-front']);
        expect(holdingMatesOf(parts, assembly, 'pads').map((m) => m.id)).toEqual(['pads-top', 'pads-right', 'pads-front']);
    });

    it('are none for a component that can move, or the fixed one', () => {
        expect(holdingMatesOf(parts, assembly, 'loose')).toEqual([]);
        expect(holdingMatesOf(parts, assembly, 'plate')).toEqual([]);
    });
});
