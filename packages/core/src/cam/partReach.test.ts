// The measure of a 2D toolpath against the part, and the planning warning made from it.

import { describe, expect, it } from 'vitest';
import { chamferPlace, newChamferOperation, taperFromAxis } from './chamfer2d';
import { newContourOperation } from './contour';
import { newDrillOperation } from './drill';
import type { Vec3 } from './job';
import { partIndex, partReach, partWarning, reachSolid } from './partReach';
import { toolProfile } from './simulate';
import type { Move, Toolpath } from './toolpath';
import { newTool } from './tools';

const frame = { x: [1, 0, 0] as Vec3, y: [0, 1, 0] as Vec3, z: [0, 0, 1] as Vec3, origin: [0, 0, 0] as Vec3 };

/** A box as triangles, three corners each. */
function box(lo: Vec3, hi: Vec3): number[] {
    const c = (i: number): Vec3 => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
    const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const mill = (diameter = 6) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter, 'corner-radius': 0 };
    return t;
};
const path = (moves: [Move['kind'], Vec3][]): Toolpath => ({ moves: moves.map(([kind, to]) => ({ kind, to })), cuttingMinutes: 0, lowestZ: Math.min(...moves.map(([, p]) => p[2])) });

describe('a 2D toolpath measured against the part', () => {
    const block = partIndex(Float64Array.from(box([-10, -10, -10], [10, 10, 0])), null, frame);
    const flat = reachSolid(toolProfile(mill()), 0, 0)!;

    it('finds how deep the tool reaches, from above, from the side and along a ramp', () => {
        const top = partReach(path([['rapid', [-20, 0, 5]], ['plunge', [-20, 0, -0.05]], ['cut', [0, 0, -0.05]]]), flat, block, 0.001);
        expect(top!.depth).toBeCloseTo(0.05, 6);
        expect(top!.sideways).toBe(false);
        const side = partReach(path([['rapid', [0, 12.97, 5]], ['plunge', [0, 12.97, -5]], ['cut', [8, 12.97, -5]]]), flat, block, 0.001);
        expect(side!.depth).toBeCloseTo(0.03, 6);
        expect(side!.sideways).toBe(true);
        // Down a ramp from the side into the block's corner region: deepest at its low end.
        const ramp = partReach(path([['rapid', [-14, 0, 1]], ['cut', [-12.5, 0, -3]]]), flat, block, 0.001);
        expect(ramp!.depth).toBeCloseTo(0.5, 4);
        // Beside it, the tool touching it, nothing.
        expect(partReach(path([['rapid', [0, 13, 5]], ['plunge', [0, 13, -5]], ['cut', [8, 13, -5]]]), flat, block, 0.001)).toBeNull();
        // Stock to leave grows the tool.
        expect(partReach(path([['rapid', [0, 13.2, 5]], ['plunge', [0, 13.2, -5]], ['cut', [8, 13.2, -5]]]), reachSolid(toolProfile(mill()), 0.3, 0)!, block, 0.001)!.depth).toBeCloseTo(0.1, 6);
    });

    it('warns of a contour cutting into the part beyond its tolerance, and not within it', () => {
        const op = newContourOperation('c', 'Contour1', mill());
        const into = partWarning(op, path([['rapid', [0, 12.9, 5]], ['plunge', [0, 12.9, -5]], ['cut', [8, 12.9, -5]]]), () => block);
        expect(into).toMatch(/^The tool reaches up to 0\.100 mm into the part near X\S+ Y10 Z\S+: the model stands over the picked outline there/);
        expect(partWarning(op, path([['rapid', [0, 12.995, 5]], ['plunge', [0, 12.995, -5]], ['cut', [8, 12.995, -5]]]), () => block)).toBeNull();
        op.contour.stockToLeave = true;
        op.contour.radialStock = 0.3;
        expect(partWarning(op, path([['rapid', [0, 13.2, 5]], ['plunge', [0, 13.2, -5]], ['cut', [8, 13.2, -5]]]), () => block)).toMatch(/with the stock to leave, reaches up to 0\.100 mm/);
    });

    it('lets a chamfer mill cut its chamfer, and warns when it reaches past it', () => {
        const t = newTool('chamfer mill', 't', 1);
        t.body = { ...t.body, diameter: 6, 'taper-angle': 45, 'tip-diameter': 1 };
        const op = newChamferOperation('c', 'Chamfer1', t);
        // Along the block's edge at X10 (top Z0), as chamferToolpath places it.
        const at = chamferPlace(0.5, taperFromAxis(t), op.chamfer.chamferWidth, op.chamfer.tipOffset, 0);
        const along = (x: number): Toolpath => path([['rapid', [x, -15, 5]], ['plunge', [x, -15, at.tipZ]], ['cut', [x, 15, at.tipZ]], ['rapid', [x, 15, 5]]]);
        expect(partWarning(op, along(10 + at.offset), () => block)).toBeNull();
        // 0.1 too far in: the cone below the chamfer cuts the wall.
        expect(partWarning(op, along(10 + at.offset - 0.1), () => block)).toMatch(/reaches up to 0\.0\d\d mm into the part .*: the chamfer mill reaches past the chamfer there/);
    });

    it('tells a drill going past the bottom of its hole from one wider than the hole', () => {
        // A blind hole: its wall (radius 3, or 0.8) from Z0 down to Z-5, and its bottom.
        const hole = (radius: number) => {
            const tris: number[] = [];
            const n = 64;
            for (let i = 0; i < n; i++) {
                const [a, b] = [i / n * 2 * Math.PI, (i + 1) / n * 2 * Math.PI];
                const p = (t: number, z: number): Vec3 => [radius * Math.cos(t), radius * Math.sin(t), z];
                tris.push(...p(a, -5), ...p(b, -5), ...p(b, 0), ...p(a, -5), ...p(b, 0), ...p(a, 0));
                tris.push(0, 0, -5, ...p(b, -5), ...p(a, -5));
            }
            return partIndex(Float64Array.from(tris), null, frame);
        };
        const op = newDrillOperation('d', 'Drill1', mill(2));
        const plunge = (z: number) => path([['rapid', [0, 0, 5]], ['plunge', [0, 0, z]], ['rapid', [0, 0, 5]]]);
        expect(partWarning(op, plunge(-4.5), () => hole(3))).toBeNull();
        // 3 mm past the bottom: the measure stops at the drill's radius, but it is the depth that is wrong.
        expect(partWarning(op, plunge(-8), () => hole(3))).toMatch(/: the model has no hole that deep there$/);
        expect(partWarning(op, plunge(-5.5), () => hole(3))).toMatch(/: the model has no hole that deep there$/);
        expect(partWarning(op, plunge(-4), () => hole(0.8))).toMatch(/: the drill is wider than the hole in the model there$/);
    });

    it('is quick on a finely meshed part with a long toolpath that stays clear', () => {
        // A ring of 1000 upright facets (a hole of radius 10, finer than the machining mesh makes it) and 20 laps of a contour inside it (8000 moves).
        const tris: number[] = [];
        const n = 500;
        for (let i = 0; i < n; i++) {
            const [a, b] = [i / n * 2 * Math.PI, (i + 1) / n * 2 * Math.PI];
            const p = (t: number, z: number): Vec3 => [10 * Math.cos(t), 10 * Math.sin(t), z];
            tris.push(...p(a, -20), ...p(b, -20), ...p(b, 0), ...p(a, -20), ...p(b, 0), ...p(a, 0));
        }
        const ring = partIndex(Float64Array.from(tris), null, frame);
        const moves: [Move['kind'], Vec3][] = [['rapid', [6.99, 0, 5]]];
        for (let lap = 0; lap < 20; lap++) {
            for (let i = 0; i <= 400; i++) {
                moves.push(['cut', [6.99 * Math.cos(i / 400 * 2 * Math.PI), 6.99 * Math.sin(i / 400 * 2 * Math.PI), -lap * 0.9]]);
            }
        }
        const t0 = performance.now();
        expect(partReach(path(moves), flat, ring, 0.015)).toBeNull();
        const ms = performance.now() - t0;
        console.log(`ring: ${ms.toFixed(0)} ms`);
        expect(ms).toBeLessThan(1500);
    });
});
