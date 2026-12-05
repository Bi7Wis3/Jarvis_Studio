import { describe, expect, it } from 'vitest';
import type { JobGeometry } from './job';
import { newFaceOperation } from './job';
import { fitToMachine, machineWarnings, newMachine } from './machine';
import { newTool } from './tools';
import type { Toolpath } from './toolpath';

const geometry = { stock: { min: [0, 0, -20], max: [350, 100, 0] } } as unknown as JobGeometry;
const path = (zs: number[]): Toolpath => ({ moves: zs.map((z) => ({ kind: 'rapid', to: [0, 0, z] })), cuttingMinutes: 0, lowestZ: Math.min(...zs) });

describe('machine checks', () => {
    it('says nothing for a machine without limits', () => {
        expect(machineWarnings(newMachine('m', 'Any'), geometry, [{ name: 'Face1', rpm: 99999, path: path([50, -200]) }])).toEqual([]);
    });

    it('warns about stock, travel and speed beyond the machine', () => {
        const router = { ...newMachine('m', 'Router'), travel: [300, 400, 90] as [number, number, number], maxRpm: 24000 };
        const warnings = machineWarnings(router, geometry, [{ name: 'Face1', rpm: 30000, path: path([75, -20]) }, { name: 'Drill2', rpm: 5000, path: null }]);
        expect(warnings).toHaveLength(3);
        expect(warnings[0]).toContain('350 mm in X');
        expect(warnings[1]).toContain('95 mm in Z');
        expect(warnings[2]).toContain('Face1 runs at 30000 rpm');
    });

    it('checks the travel of a toolpath of 300000 moves', () => {
        const router = { ...newMachine('m', 'Router'), travel: [400, 400, 90] as [number, number, number] };
        const long: Toolpath = { moves: Array.from({ length: 300000 }, (_, i) => ({ kind: 'cut' as const, to: [0, 0, -(i % 100)] as [number, number, number], feed: 100 })), cuttingMinutes: 0, lowestZ: -99 };
        expect(machineWarnings(router, geometry, [{ name: 'Pocket1', rpm: 100, path: long }])[0]).toContain('99 mm in Z');
    });

    it('brings a new operation within the machine', () => {
        const tool = newTool('flat end mill', 't', 1);
        tool.motion = { ...tool.motion, 'spindle-rpm': 24000, 'cutting-feedrate': 1240, 'entry-feedrate': 1240, 'exit-feedrate': 1240, 'plunge-feedrate': 120 };
        const op = newFaceOperation('o', 'Face1', tool);
        expect(fitToMachine(op, null)).toBe(op);
        const light = { ...newMachine('m', 'Router'), maxRpm: 12000, maxFeed: 400 };
        expect(fitToMachine(op, light).feeds).toMatchObject({ rpm: 12000, cutting: 150, leadIn: 150, leadOut: 150, plunge: 30 });
        expect(machineWarnings(light, { stock: { min: [0, 0, 0], max: [1, 1, 1] } } as unknown as JobGeometry, [{ name: 'Face1', rpm: 100, feed: 1240, path: null }])[0])
            .toContain('1240 mm/min');
    });
});
