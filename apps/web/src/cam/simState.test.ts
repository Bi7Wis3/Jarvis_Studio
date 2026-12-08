import { describe, expect, it, vi } from 'vitest';

// Until simulate.ts is exported from the CAM index, add it here (harmless once it is).
vi.mock('@jarvis/core/cam', async (original) => ({
    ...await original<object>(),
    ...await import('../../../../packages/core/src/cam/simulate'),
}));

import { newTool, TurnSimulation, turnStock, type CamJob, type Move } from '@jarvis/core/cam';
import type { Preview } from './camJobs';
import {
    canCompare, closeSimulation, comparison, openSimulation, operationTarget, play, seek, step, stepOperation, stepTarget, tick, toEnd, toStart, useSim, type SimLike,
} from './simState';

const fake = (index: number, fraction: number): SimLike => ({
    position: { index, fraction },
    moves: { length: 10 },
    operations: [{ firstMove: 0, endMove: 4 }, { firstMove: 4, endMove: 4 }, { firstMove: 4, endMove: 10 }],
    totalTime: 10,
    advanceTo: () => { },
    timeAt: (i, f = 0) => i + f,
    positionAt: (s) => ({ index: Math.floor(s), fraction: s % 1 }),
});

describe('simulation player', () => {
    it('steps by move', () => {
        expect(stepTarget(fake(3, 0), 1)).toEqual({ index: 4, fraction: 0 });
        expect(stepTarget(fake(3, 0.5), 1)).toEqual({ index: 4, fraction: 0 });
        expect(stepTarget(fake(3, 0.5), -1)).toEqual({ index: 3, fraction: 0 });
        expect(stepTarget(fake(3, 0), -1)).toEqual({ index: 2, fraction: 0 });
        expect(stepTarget(fake(0, 0), -1)).toEqual({ index: 0, fraction: 0 });
        expect(stepTarget(fake(10, 0), 1)).toEqual({ index: 10, fraction: 0 });
    });

    it('steps by operation, skipping operations with no moves', () => {
        expect(operationTarget(fake(1, 0), 1)).toEqual({ index: 4, fraction: 0 });
        expect(operationTarget(fake(5, 0), 1)).toEqual({ index: 10, fraction: 0 });
        expect(operationTarget(fake(5, 0), -1)).toEqual({ index: 4, fraction: 0 });
        expect(operationTarget(fake(4, 0), -1)).toEqual({ index: 0, fraction: 0 });
        expect(operationTarget(fake(4, 0.2), -1)).toEqual({ index: 4, fraction: 0 });
    });

    it('opens a job, seeks, steps and plays to the end', () => {
        const tool = newTool('flat end mill', 't', 1);
        const moves: Move[] = [{ kind: 'rapid', to: [0, 0, 5] }, { kind: 'plunge', to: [0, 0, -1], feed: 60 }, { kind: 'cut', to: [10, 0, -1], feed: 60 },
            { kind: 'rapid', to: [10, 0, 5] }];
        const path = { moves, cuttingMinutes: 0, lowestZ: -1 };
        const preview: Preview = {
            part: 'p', warnings: [],
            geometry: {
                frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
                model: { min: [-10, -10, -10], max: [20, 10, -2] }, stock: { min: [-10, -10, -10], max: [20, 10, 0] },
            },
            operations: [{ id: 'a', path, error: null }, { id: 'b', path, error: null }],
        };
        const op = (id: string) => ({ id, name: id, suppressed: false, tool, feeds: { rpm: 12000 } });
        const job = { name: 'Job 1', operations: [op('a'), op('b')] } as unknown as CamJob;
        openSimulation(preview, job, null, 0.5);
        const sim = useSim.getState().sim!;
        expect(useSim.getState().error).toBeNull();
        expect(sim.moves).toHaveLength(8);
        // 6 mm plunge and 10 mm cut at 60 mm/min, and a 6 mm rapid at 1500 mm/min, twice.
        expect(sim.totalTime).toBeCloseTo(2 * (16 + 6 / 25), 6);

        seek(10);
        expect(useSim.getState().position).toBeCloseTo(10, 6);
        expect(sim.toolPosition()![0]).toBeCloseTo(4, 6);
        step(1);
        expect(sim.position).toEqual({ index: 3, fraction: 0 });
        step(-1);
        step(-1);
        expect(sim.position).toEqual({ index: 1, fraction: 0 });
        stepOperation(1);
        expect(sim.position).toEqual({ index: 4, fraction: 0 });
        expect(useSim.getState().position).toBeCloseTo(16 + 6 / 25, 6);
        toEnd();
        expect(useSim.getState().position).toBeCloseTo(sim.totalTime, 6);
        toStart();
        expect(useSim.getState().position).toBe(0);

        useSim.setState({ speed: 100 });
        play();
        expect(useSim.getState().playing).toBe(true);
        tick(0.1);
        expect(useSim.getState().position).toBeCloseTo(10, 6);
        tick(0.15);
        expect(useSim.getState().position).toBeCloseTo(25, 6);
        // A long gap counts as a quarter second at most: 25 s more at 100x passes the end, where it stops.
        tick(5);
        expect(useSim.getState().position).toBeCloseTo(sim.totalTime, 6);
        expect(useSim.getState().playing).toBe(false);
        expect(sim.position.index).toBe(8);
        closeSimulation();
        expect(useSim.getState().open).toBe(false);
    });

    it('reports a tool it cannot simulate', () => {
        const tool = newTool('turning general', 't', 1);
        const preview = {
            part: 'p', warnings: [], operations: [{ id: 'a', path: { moves: [], cuttingMinutes: 0, lowestZ: 0 }, error: null }],
            geometry: { frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] }, model: { min: [0, 0, 0], max: [1, 1, 1] }, stock: { min: [0, 0, 0], max: [1, 1, 1] } },
        } as Preview;
        openSimulation(preview, { name: 'J', operations: [{ id: 'a', name: 'a', suppressed: false, tool, feeds: { rpm: 1 } }] } as unknown as CamJob);
        const sim = useSim.getState().sim!;
        expect(sim.operations[0].error).toBe('Turning tools are not simulated yet');
        expect(sim.moves).toHaveLength(0);
        closeSimulation();
    });

    it('opens a turning job as a turned bar, compared with the part\'s outline', () => {
        const tool = newTool('turning general', 'g', 1);
        // One pass along a 20 mm bar at radius 8, from in front of it to Z -10.
        const moves: Move[] = [{ kind: 'rapid', to: [12, 0, 2] }, { kind: 'rapid', to: [8, 0, 2] }, { kind: 'cut', to: [8, 0, -10], feed: 100 },
            { kind: 'rapid', to: [12, 0, -10] }];
        const preview: Preview = {
            part: 'p', warnings: [],
            geometry: {
                frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
                model: { min: [-8, -8, -20], max: [8, 8, 0] }, stock: { min: [-10, -10, -20], max: [10, 10, 0] },
            },
            operations: [{ id: 'a', path: { moves, cuttingMinutes: 0.12, lowestZ: -10 }, error: null }],
            turning: { stock: turnStock(20, 20, 0), profile: { outer: [{ z: 0, x: 8 }, { z: -20, x: 8 }] } },
        };
        const job = {
            name: 'Lathe', type: 'turning',
            operations: [{ id: 'a', name: 'Profile', type: 'turnProfile', suppressed: false, tool, turn: { speed: { spindleSpeed: 900 }, machineInside: false } }],
        } as unknown as CamJob;
        openSimulation(preview, job);
        const state = useSim.getState();
        expect(state.error).toBeNull();
        expect(state.sim).toBeInstanceOf(TurnSimulation);
        expect(canCompare(state)).toBe(true);
        expect(state.sim!.operations[0].rpm).toBe(900);
        toEnd();
        const sim = state.sim as TurnSimulation;
        expect(sim.outer[sim.columnAt(-5)]).toBeCloseTo(8, 6);
        const c = comparison()!;
        expect(c.gougeCells).toBe(0);
        // Behind Z -10 the bar is still whole: material left.
        expect(c.restCells).toBeGreaterThan(0);
        closeSimulation();
        expect(useSim.getState().turnProfile).toBeNull();
    });
});
