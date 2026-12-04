import { describe, expect, it } from 'vitest';
import { buildBvh, castRay, curvatureAnalysis, draftAnalysis, draftAngle, thicknessAnalysis, type AnalysisMesh } from './analysis';
import type { P3 } from './picking';

/** Box 0..A x 0..B x 0..C, faces 0..5 = x-, x+, y-, y+, z-, z+ (outward winding, own corners per face). */
function box(A = 40, B = 10, C = 20): AnalysisMesh & { normals: number[] } {
    const corner = (i: number): P3 => [i & 1 ? A : 0, i & 2 ? B : 0, i & 4 ? C : 0];
    const quads = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]];
    const outward: P3[] = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    const triFace: number[] = [];
    quads.forEach((q, f) => {
        const base = positions.length / 3;
        q.forEach((c) => {
            positions.push(...corner(c));
            normals.push(...outward[f]);
        });
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        triFace.push(f, f);
    });
    return { positions, indices, triFace, normals };
}

describe('draft analysis', () => {
    it('measures draft against the pull', () => {
        expect(draftAngle([0, 1, 0], [0, 1, 0])).toBeCloseTo(90);
        expect(draftAngle([1, 0, 0], [0, 1, 0])).toBeCloseTo(0);
        expect(draftAngle([0, 1, 1], [0, 1, 0])).toBeCloseTo(45);
    });

    it('sorts the faces of a box pulled up: top positive, bottom negative, sides need draft', () => {
        const result = draftAnalysis(box(), [0, 1, 0], 1, true, false);
        expect(result.classes.get(3)).toBe('positive');
        expect(result.classes.get(2)).toBe('negative');
        expect([0, 1, 4, 5].map((f) => result.classes.get(f))).toEqual(['required', 'required', 'required', 'required']);
        const required = result.report.find((r) => r.kind === 'required')!;
        expect(required.faces).toBe(4);
        expect(required.area).toBeCloseTo(2 * (10 * 20) + 2 * (40 * 10));
        expect(result.colors).toHaveLength(12 * 3);
    });
});

describe('thickness analysis', () => {
    it('casts rays through the walls', () => {
        const mesh = box();
        const bvh = buildBvh(mesh);
        expect(castRay(mesh, bvh, [20, 5, 10], [0, 1, 0])).toBeCloseTo(5);
        expect(castRay(mesh, bvh, [20, 5, 10], [1, 0, 0])).toBeCloseTo(20);
    });

    it('finds the box walls and puts the thin ones in ranges', () => {
        // Walls: 40 across x, 10 across y, 20 across z. Target 15: only the y walls (10) are thin, in the third range.
        const result = thicknessAnalysis(box(), 15, true);
        expect(result.min).toBeCloseTo(10);
        expect(result.max).toBeCloseTo(40);
        expect(result.ranges.map((r) => r.faces)).toEqual([0, 0, 2, 0]);
        expect(result.ranges[2].area).toBeCloseTo(2 * 40 * 20);
        const thick = thicknessAnalysis(box(), 15, false);
        expect(thick.ranges.reduce((n, r) => n + r.faces, 0)).toBe(4);
    });
});

describe('curvature', () => {
    it('finds no curvature on flat faces', () => {
        const mesh = box();
        const result = curvatureAnalysis(mesh, mesh.normals);
        expect(result.max).toBe(0);
        expect(result.minRadius).toBe(Infinity);
    });

    it('reads the radius of a bent strip from its normals', () => {
        // A strip on a cylinder of radius 10 about Z, its normals pointing out from the axis.
        const positions: number[] = [];
        const normals: number[] = [];
        const indices: number[] = [];
        const n = 16;
        for (let i = 0; i <= n; i++) {
            const a = (i / n) * Math.PI / 2;
            for (const z of [0, 5]) {
                positions.push(10 * Math.cos(a), 10 * Math.sin(a), z);
                normals.push(Math.cos(a), Math.sin(a), 0);
            }
            if (i < n) {
                const k = i * 2;
                indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
            }
        }
        const result = curvatureAnalysis({ positions, indices, triFace: Array(n * 2).fill(0) }, normals);
        // Round the strip the normals turn 1/10 rad per mm: radius 10.
        expect(result.minRadius).toBeCloseTo(10, 1);
    });
});
