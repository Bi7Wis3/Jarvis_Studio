import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Sketch, SketchProfile } from '@jarvis/core';
import { loadSolver, solveGeometry } from './solver';
import { editableGeometry } from './sketchFromProfiles';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const sketch = (profiles: SketchProfile[]): Sketch => ({ plane: 'top', profiles });

describe('a sketch Jarvis wrote, opened for editing', () => {
    const cases: [string, SketchProfile[]][] = [
        ['an off-centre plate outline', [{ kind: 'rect', center: [-18, -9], width: 76, height: 98 }]],
        ['a hole', [{ kind: 'circle', center: [-6, 9.7], radius: 1.1 }]],
        ['four relief circles', [[5.55, 6.3], [-5.55, 6.3], [5.55, -6.3], [-5.55, -6.3]].map((c) => ({ kind: 'circle', center: c as [number, number], radius: 0.8 }))],
        ['a plate with a hole in it', [{ kind: 'rect', center: [0, 0], width: 50, height: 56 }, { kind: 'circle', center: [0, 9.7], radius: 1.05 }]],
    ];
    it.each(cases)('is fully defined: %s', (_name, profiles) => {
        const g = editableGeometry(sketch(profiles));
        const solved = solveGeometry(g);
        expect(solved.ok).toBe(true);
        expect(solved.dof).toBe(0);
        expect(solved.conflicting).toEqual([]);
        expect(g.constraints.some((c) => c.kind === 'distance' || c.kind === 'radius' || c.kind === 'diameter' || c.kind === 'length')).toBe(true);
    });

    it('keeps a sketch that already has its own geometry as it is', () => {
        const geometry = { points: [], curves: [], constraints: [] };
        expect(editableGeometry({ ...sketch([]), geometry })).toBe(geometry);
    });
});
