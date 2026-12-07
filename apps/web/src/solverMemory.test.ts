import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SketchGeometry } from '@jarvis/core';
import { loadSolver, solveGeometry } from './solver';
import { circularSketchPattern } from './sketchPattern';
import { SOLVER_PAGES, solverBytes, withRoom } from './solverMemory';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const PAGE = 65536;

describe('solver memory', () => {
    it('starts the solver binary with more memory than it was built with', async () => {
        const bytes = await solverBytes();
        const roomy = withRoom(bytes);
        expect(roomy).not.toBe(bytes);
        await WebAssembly.compile(roomy as BufferSource);
        // The memory section now reads: one memory, with a maximum, both limits at SOLVER_PAGES.
        const text = Array.from(roomy).join(',');
        const pages = [SOLVER_PAGES & 0x7f | 0x80, SOLVER_PAGES >> 7];
        expect(text).toContain([5, 6, 1, 1, ...pages, ...pages].join(','));
        expect(SOLVER_PAGES * PAGE).toBeGreaterThan(256 * 1024 * 1024);
        // Done twice it changes nothing more.
        expect(withRoom(roomy)).toBe(roomy);
    });

    it('leaves a binary without a memory of its own as it is', () => {
        const empty = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]);
        expect(withRoom(empty)).toBe(empty);
    });

    it('solves a circular pattern of 80 instances of three lines (it ran the solver out of memory)', () => {
        const seed = {
            points: [{ id: 'a', u: 30, v: -2 }, { id: 'b', u: 31, v: 1 }, { id: 'c', u: 33, v: 1 }, { id: 'd', u: 34, v: -2 }],
            curves: [
                { id: 'l1', kind: 'line', a: 'a', b: 'b' }, { id: 'l2', kind: 'line', a: 'b', b: 'c' },
                { id: 'l3', kind: 'line', a: 'c', b: 'd' },
            ],
            constraints: [],
        } as SketchGeometry;
        const made = circularSketchPattern(seed, ['l1', 'l2', 'l3'], { count: 80, angle: 360, centre: [0, 0] });
        expect('g' in made).toBe(true);
        const solved = solveGeometry((made as { g: SketchGeometry }).g);
        expect(solved.ok).toBe(true);
        expect(solved.conflicting).toEqual([]);
    }, 120_000);
});
