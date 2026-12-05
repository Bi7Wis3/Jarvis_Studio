import { describe, expect, it } from 'vitest';
import type { P2 } from './geometry';
import { insideRegion, loopArea } from './offset';
import { ballMill, bullMill, domeShape, flatMill, jobFor, prismShape, surfaceOf } from './shapes3d.fixtures';
import { profileHeight, toolProfile, type Grid } from './simulate';
import { coverWalls, dropAlong, dropAt, levelRegions, padSurface, toolEnd, toolSurface, type Surface3d } from './surface3d';
import { newTool } from './tools';

const plate = { x0: -20, y0: -20, x1: 20, y1: 20, top: 0 };
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);

/** The drop-cutter worked out the slow way at one cell: every model cell under the tool. */
function brute(s: Surface3d, height: (r: number) => number, R: number, k: number, axial = 0): number {
    const g = s.grid;
    const i = k % g.nx;
    const j = (k - i) / g.nx;
    let best = -Infinity;
    for (let jj = 0; jj < g.ny; jj++) {
        for (let ii = 0; ii < g.nx; ii++) {
            const r = Math.hypot((ii - i) * g.cellX, (jj - j) * g.cellY);
            const m = s.model[jj * g.nx + ii];
            if (r <= R + 1e-9 && m > -Infinity) {
                best = Math.max(best, m - height(r));
            }
        }
    }
    return best > -Infinity ? Math.max(s.floor, best + axial) : s.floor;
}

const radiusMill = () => {
    const t = newTool('radius mill', 'rm', 5);
    t.body = { ...t.body, diameter: 6, 'corner-radius': 1 };
    return t;
};

const centre = (s: Surface3d, k: number): P2 => {
    const i = k % s.grid.nx;
    return [s.grid.x0 + (i + 0.5) * s.grid.cellX, s.grid.y0 + ((k - i) / s.grid.nx + 0.5) * s.grid.cellY];
};

describe('3D surface', { timeout: 120000 }, () => {
    const g = jobFor(boxOnPlate, 2, 1);
    const surface = padSurface(surfaceOf(boxOnPlate, g, 0.25), 4);

    it('builds the part top from the mesh, with nothing beyond it', () => {
        const s = surfaceOf(boxOnPlate, g, 0.25);
        expect(s.floor).toBe(-5);
        const at = (x: number, y: number) => s.model[Math.floor((y - s.grid.y0) / s.grid.cellY) * s.grid.nx + Math.floor((x - s.grid.x0) / s.grid.cellX)];
        expect(at(0.1, 0.1)).toBeCloseTo(8, 5);
        expect(at(15.1, 10.1)).toBeCloseTo(0, 5);
        expect(at(21.4, 0.1)).toBe(-Infinity);
    });

    it('puts every tool on a flat plate at the plate', () => {
        const flatPlate = prismShape([plate], -5);
        const s = padSurface(surfaceOf(flatPlate, jobFor(flatPlate, 2, 1), 0.25), 4);
        for (const tool of [flatMill(), ballMill(), bullMill(6, 1)]) {
            const field = toolSurface(s, tool);
            for (const [x, y] of [[0, 0], [10.3, -7.1], [-17, 17]]) {
                expect(dropAt(field, s.grid, x, y)).toBeCloseTo(0, 6);
            }
            // Off the plate the tool still touches its edge until it is a radius away, then drops to the floor.
            expect(dropAt(field, s.grid, 21, 0)).toBeGreaterThan(-3.01);
            expect(dropAt(field, s.grid, 23, -23)).toBe(-5);
        }
    });

    it('matches a brute-force drop-cutter on random cells, also with stock to leave', () => {
        let seed = 7;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const cases = [
            { tool: flatMill(), radial: 0, axial: 0 },
            { tool: ballMill(), radial: 0, axial: 0 },
            { tool: bullMill(6, 1), radial: 0, axial: 0 },
            { tool: ballMill(), radial: 0.5, axial: 0.3 },
            { tool: flatMill(4), radial: 0.4, axial: 0 },
            // A hollow end is not convex: it takes the stamp search instead of the row envelopes.
            { tool: radiusMill(), radial: 0, axial: 0.2 },
        ];
        for (const shape of [boxOnPlate, dome]) {
            const s = padSurface(surfaceOf(shape, jobFor(shape, 2, 1), 0.3), 4);
            for (const c of cases) {
                const field = toolSurface(s, c.tool, { radial: c.radial, axial: c.axial });
                const p = toolProfile(c.tool);
                // Independent of toolEnd: a ball grown by s is a ball of radius R + s, a flat end a bull nose of corner s.
                const R = p.radius + c.radial;
                const height = p.kind === 'flat' && c.radial > 0
                    ? (r: number) => r <= p.radius ? 0 : c.radial - Math.sqrt(Math.max(0, c.radial ** 2 - (r - p.radius) ** 2))
                    : p.kind === 'bull' && p.flat === 0
                        ? (r: number) => R - Math.sqrt(Math.max(0, R * R - r * r))
                        : (r: number) => profileHeight(p, r);
                for (let n = 0; n < 60; n++) {
                    const k = Math.floor(rand() * s.model.length);
                    expect(field[k], `${c.tool.type} at ${centre(s, k)}`).toBeCloseTo(brute(s, height, R, k, c.axial), 4);
                }
            }
        }
    });

    it('gives a ball on a hemisphere the analytic offset surface', () => {
        const s = padSurface(surfaceOf(dome, jobFor(dome, 2, 1), 0.2), 4);
        const field = toolSurface(s, ballMill(6));
        const R = 3;
        let worst = 0;
        for (let d = 0; d <= 11; d += 0.37) {
            for (const a of [0, 0.7, 2.1, 4]) {
                const x = d * Math.cos(a);
                const y = d * Math.sin(a);
                const want = Math.sqrt((12 + R) ** 2 - d * d) - R;
                worst = Math.max(worst, Math.abs(dropAt(field, s.grid, x, y) - want));
            }
        }
        expect(worst).toBeLessThan(0.03);
    });

    it('leaves the floor where the tool covers no part', () => {
        const field = toolSurface(surface, ballMill());
        expect(dropAt(field, surface.grid, -25, -25)).toBe(-5);
        expect(dropAt(field, surface.grid, 0, 0)).toBeCloseTo(8, 5);
    });

    it('interpolates between cell centres and thins runs to the tolerance', () => {
        const field = toolSurface(surface, ballMill());
        const gr = surface.grid;
        const k = 40 * gr.nx + 50;
        const [x, y] = centre(surface, k);
        expect(dropAt(field, gr, x, y)).toBeCloseTo(field[k], 6);
        const mid = dropAt(field, gr, x + gr.cellX / 2, y);
        expect(mid).toBeCloseTo((field[k] + field[k + 1]) / 2, 5);
        // Across the box: the ends kept, every sample within the tolerance of what is kept.
        const run = dropAlong(field, gr, [-15, 0.3], [15, 0.3], 0.1, 0.01);
        expect(run[0][0]).toBeCloseTo(-15, 9);
        expect(run[run.length - 1][0]).toBeCloseTo(15, 9);
        expect(run.length).toBeLessThan(150);
        for (let xx = -15; xx <= 15; xx += 0.1) {
            const i = run.findIndex((q) => q[0] >= xx - 1e-9);
            if (i <= 0) {
                continue;
            }
            const [a, b] = [run[i - 1], run[i]];
            const t = (xx - a[0]) / (b[0] - a[0]);
            const z = a[2] + (b[2] - a[2]) * t;
            // 3D distance within the tolerance: vertically it may be more on the steep flanks.
            const exact = dropAt(field, gr, xx, 0.3);
            const slope = Math.abs(b[2] - a[2]) / Math.max(1e-9, b[0] - a[0]);
            expect(Math.abs(z - exact) / Math.sqrt(1 + slope * slope)).toBeLessThan(0.0101 + 0.01);
        }
    });

    it('outlines the areas at a level: outer loops counter-clockwise, holes clockwise', () => {
        const field = toolSurface(surface, flatMill(6));
        const regions = levelRegions(field, surface.grid, 4, 0.01);
        expect(regions.length).toBe(1);
        const r = regions[0];
        expect(loopArea(r.outer)).toBeGreaterThan(0);
        expect(r.holes.length).toBe(1);
        expect(loopArea(r.holes[0])).toBeLessThan(0);
        // The hole is the box grown by the tool's radius (rounded corners), to about a cell.
        const want = 12 * 8 + 2 * 3 * (12 + 8) + Math.PI * 9;
        expect(Math.abs(-loopArea(r.holes[0]) - want)).toBeLessThan(2 * 0.25 * (2 * (12 + 8) + 2 * Math.PI * 3));
        expect(insideRegion([0, 0], r)).toBe(false);
        expect(insideRegion([9.5, 0], r)).toBe(true);
        expect(insideRegion([8.5, 0], r)).toBe(false);
        // Above everything there is no hole; below the floor nothing.
        expect(levelRegions(field, surface.grid, 9, 0.01)[0].holes.length).toBe(0);
        expect(levelRegions(field, surface.grid, -6, 0.01)).toEqual([]);
    });

    it('grows a tool end by the radial stock without ever rising above the end itself', () => {
        const drill = newTool('drill', 'd', 4);
        drill.body = { ...drill.body, diameter: 6 };
        for (const tool of [flatMill(), ballMill(), bullMill(6, 1), drill]) {
            const p = toolProfile(tool);
            const e = toolEnd(p, 0.5);
            expect(e.radius).toBeCloseTo(3.5, 9);
            expect(e.height(0)).toBeCloseTo(0, 9);
            for (let r = 0; r <= 3; r += 0.1) {
                expect(e.height(r)).toBeLessThanOrEqual(profileHeight(p, r) + 1e-9);
            }
        }
    });

    it('refuses turning tools and stock to leave below 0', () => {
        expect(() => toolSurface(surface, newTool('turning general', 'tt', 9))).toThrow('Turning tools');
        expect(() => toolSurface(surface, ballMill(), { radial: -1 })).toThrow('The stock to leave cannot be less than 0');
    });

    it('makes the field for 400 x 400 cells quickly', () => {
        // 40 x 40 mm at 0.1 mm: a dome on a plate, worst case for the stamp on the steep sides.
        const small = domeShape(0, 0, 15, { x0: -20, y0: -20, x1: 20, y1: 20, top: 0 }, -5);
        const job = jobFor(small, 0, 1);
        const s = surfaceOf(small, job, 0.1);
        expect(s.grid.nx * s.grid.ny).toBe(160000);
        const times: Record<string, number> = {};
        for (const [name, tool] of [['ball 6', ballMill(6)], ['flat 6', flatMill(6)], ['bull 6 r1', bullMill(6, 1)]] as const) {
            const t0 = performance.now();
            toolSurface(s, tool);
            times[name] = Math.round(performance.now() - t0);
        }
        console.log('toolSurface 400 x 400 cells (ms):', times);
        for (const t of Object.values(times)) {
            expect(t).toBeLessThan(6000);
        }
    });
    it('moves a wall out to the next cell centre and leaves gentle slopes as read', () => {
        const g = { x0: 0, y0: 0, cellX: 1, cellY: 1, nx: 5, ny: 1 } as Grid;
        expect([...coverWalls(new Float32Array([10, 10, -Infinity, -Infinity, -Infinity]), g)]).toEqual([10, 10, 10, -Infinity, -Infinity]);
        expect([...coverWalls(new Float32Array([10, 10, 0, 0, 0]), g)]).toEqual([10, 10, 10, 0, 0]);
        expect([...coverWalls(new Float32Array([4, 3, 2, 1, 0]), g)]).toEqual([4, 3, 2, 1, 0]);
    });
});
