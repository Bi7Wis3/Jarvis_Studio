// Passes-tab options added to Parallel, Contour, Horizontal, Spiral and Pencil: each changes the path as asked, keeps
// the tool on or above the tip heights against the triangles, and leaves an operation without it as it was.

import { describe, expect, it } from 'vitest';
import { contour3dToolpath, newContour3dOperation, type Contour3dOperation } from './contour3d';
import { horizontalToolpath, newHorizontalOperation, type HorizontalOperation } from './horizontal3d';
import type { JobGeometry, Vec3 } from './job';
import { fieldFor, tipAt } from './link3d';
import { newParallelOperation, parallelToolpath, type ParallelOperation } from './parallel3d';
import { newPencilOperation, pencilToolpath, type PencilOperation } from './pencil3d';
import { ballMill, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape } from './shapes3d.fixtures';
import { toolProfile } from './simulate';
import { newSpiralOperation, spiralToolpath, type SpiralOperation } from './spiral3d';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
// A block with a closed pocket whose floor is at 4, and a ledge at 7 on its +X side.
const pocketBlock = prismShape([
    plate,
    { x0: -15, y0: -15, x1: 15, y1: -5, top: 10 }, { x0: -15, y0: 5, x1: 15, y1: 15, top: 10 },
    { x0: -15, y0: -5, x1: -6, y1: 5, top: 10 }, { x0: 6, y0: -5, x1: 15, y1: 5, top: 7 },
    { x0: -6, y0: -5, x1: 6, y1: 5, top: 4 },
], -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};

/**
 * The most any feed move goes below the tool's tip heights against the triangles (0 when none), sampled finely, less
 * the tolerance. Beside an upright wall the tip height jumps, so there a point counts as on the part when the tool
 * moved up to the tolerance sideways would be clear (the tolerance lets an outline stray that far).
 */
function belowTips(path: Toolpath, s: Surface3d, tool: CamTool, tolerance: number, radial = 0, axial = 0): number {
    const ctx = fieldFor(s, toolProfile(tool), radial, axial);
    let worst = 0;
    for (const { from, to } of feedPieces(path)) {
        const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.05));
        for (let i = 0; i <= n; i++) {
            const t = i / n;
            const q: Vec3 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
            let need = tipAt(ctx, q[0], q[1]);
            if (q[2] < need - tolerance - 1e-6) {
                for (let k = 0; k < 16; k++) {
                    const a = 2 * Math.PI * k / 16;
                    need = Math.min(need, tipAt(ctx, q[0] + tolerance * Math.cos(a), q[1] + tolerance * Math.sin(a)));
                }
            }
            worst = Math.max(worst, need - tolerance - q[2]);
        }
    }
    return worst;
}

const cutZs = (path: Toolpath) => [...new Set(feedPieces(path, ['cut']).map(({ to }) => Number(to[2].toFixed(6))))];

describe('3D pass options', { timeout: 600000 }, () => {
    it('parallel: perpendicular passes add the same passes across, on the surface', () => {
        const { g, s } = setup(dome);
        const make = (change: (o: ParallelOperation) => void) => {
            const o = newParallelOperation('p', 'Parallel1', ballMill(6));
            o.parallel.stepover = 2;
            change(o);
            return o;
        };
        const plain = parallelToolpath(make(() => undefined), g, s);
        // Absent and off are the same, move for move.
        expect(parallelToolpath(make((o) => { o.parallel.perpendicularPasses = false; }), g, s).moves).toEqual(plain.moves);
        const o = make((x) => { x.parallel.perpendicularPasses = true; });
        const both = parallelToolpath(o, g, s);
        // The first part of the path is the plain one; then passes along Y (constant X) follow.
        const cuts = feedPieces(both, ['cut']);
        // Longer than a stepover: not the stay-down moves from one pass to the next.
        const across = (c: { from: Vec3; to: Vec3 }) => Math.abs(c.to[0] - c.from[0]) < 1e-9 && Math.abs(c.to[1] - c.from[1]) > o.parallel.stepover + 1e-6;
        const alongY = cuts.filter(across);
        const alongYPlain = feedPieces(plain, ['cut']).filter(across);
        expect(alongYPlain.length).toBe(0);
        expect(alongY.length).toBeGreaterThan(10);
        const xs = [...new Set(alongY.map((c) => Number(c.to[0].toFixed(6))))].sort((a, b) => a - b);
        for (let i = 1; i < xs.length; i++) {
            expect(xs[i] - xs[i - 1]).toBeLessThanOrEqual(o.parallel.stepover + 1e-9);
        }
        expect(both.moves.length).toBeGreaterThan(1.7 * plain.moves.length);
        expect(belowTips(both, s, ballMill(6), o.parallel.tolerance)).toBeLessThanOrEqual(1e-6);
        expect(worstGouge(both, ballMill(6), dome, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
    });

    it('contour: order bottom-up cuts the same levels from the bottom', () => {
        const { g, s } = setup(boxOnPlate);
        const make = (change: (o: Contour3dOperation) => void) => {
            const o = newContour3dOperation('c', 'Contour1', flatMill(6));
            o.contour3d.maxStepdown = 2;
            change(o);
            return o;
        };
        const plain = contour3dToolpath(make(() => undefined), g, s);
        expect(contour3dToolpath(make((o) => { o.contour3d.orderBottomUp = false; o.contour3d.flatAreaDetection = false; }), g, s).moves).toEqual(plain.moves);
        const up = contour3dToolpath(make((o) => { o.contour3d.orderBottomUp = true; }), g, s);
        const down = cutZs(plain);
        const rising = cutZs(up);
        expect(rising).toEqual([...down].reverse());
        expect(rising[0]).toBeLessThan(rising[rising.length - 1]);
        expect(belowTips(up, s, flatMill(6), 0.02)).toBeLessThanOrEqual(1e-6);
    });

    it('contour: flat area detection adds a pass at each flat between the levels, at its own height', () => {
        const { g, s } = setup(pocketBlock);
        const make = (flats: boolean) => {
            const o = newContour3dOperation('c', 'Contour1', flatMill(4));
            // Levels from the stock top (11) down every 2.5 mm: the flats at 7 and 4 lie between them.
            o.contour3d.maxStepdown = 2.5;
            o.contour3d.tolerance = 0.01;
            if (flats) {
                o.contour3d.flatAreaDetection = true;
            }
            return o;
        };
        const plain = cutZs(contour3dToolpath(make(false), g, s));
        expect(plain.some((z) => Math.abs(z - 7) < 1e-6 || Math.abs(z - 4) < 1e-6)).toBe(false);
        const path = contour3dToolpath(make(true), g, s);
        const zs = cutZs(path);
        expect(zs).toContain(7);
        expect(zs).toContain(4);
        // The pass at the pocket floor runs round the pocket's walls, a tool radius in, at the floor's height.
        const floorCuts = feedPieces(path, ['cut']).filter(({ to }) => Math.abs(to[2] - 4) < 1e-9 && Math.abs(to[0]) < 6 && Math.abs(to[1]) < 5);
        expect(floorCuts.length).toBeGreaterThan(4);
        for (const { to } of floorCuts) {
            const toWall = Math.min(6 - Math.abs(to[0]), 5 - Math.abs(to[1]));
            expect(toWall).toBeGreaterThan(2 - 0.011);
        }
        expect(belowTips(path, s, flatMill(4), 0.01)).toBeLessThanOrEqual(1e-6);
        // With the axial stock the flats' levels are raised by it.
        const o = make(true);
        o.contour3d.stockToLeave = true;
        o.contour3d.axialStock = 0.3;
        o.contour3d.radialStock = 0.3;
        const raised = contour3dToolpath(o, g, s);
        expect(cutZs(raised)).toContain(4.3);
        expect(belowTips(raised, s, flatMill(4), 0.01, 0.3, 0.3)).toBeLessThanOrEqual(1e-6);
    });

    it('horizontal: axial offset passes clear each flat at steps above it, the last at the flat, in either order', () => {
        const { g, s } = setup(pocketBlock);
        const make = (change: (o: HorizontalOperation) => void) => {
            const o = newHorizontalOperation('h', 'Horizontal1', flatMill(4));
            change(o);
            return o;
        };
        const plain = horizontalToolpath(make(() => undefined), g, s);
        expect(horizontalToolpath(make((o) => { o.horizontal.axialPasses = false; o.horizontal.maxStepdown = 1; o.horizontal.stepdowns = 3; }), g, s).moves).toEqual(plain.moves);
        const o = make((x) => {
            x.horizontal.axialPasses = true;
            x.horizontal.maxStepdown = 1;
            x.horizontal.stepdowns = 3;
        });
        const byFlat = horizontalToolpath(o, g, s);
        const order = (path: Toolpath) => cutZs(path);
        // Flat by flat, highest first; the top's upper steps lie above the top height (stock top 11) and are left out.
        expect(order(byFlat)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 2, 1, 0]);
        o.horizontal.orderByDepth = true;
        const byDepth = horizontalToolpath(o, g, s);
        expect(order(byDepth)).toEqual([9, 6, 2, 11, 8, 5, 1, 10, 7, 4, 0]);
        for (const path of [byFlat, byDepth]) {
            expect(belowTips(path, s, flatMill(4), o.horizontal.tolerance)).toBeLessThanOrEqual(1e-6);
            expect(worstGouge(path, flatMill(4), pocketBlock, Math.SQRT2 * RES, 0.08, o.horizontal.tolerance).depth).toBeLessThan(1e-3);
        }
        // The upper passes over the pocket floor cover only the floor's own area.
        const above = feedPieces(byFlat, ['cut']).filter(({ to }) => Math.abs(to[2] - 6) < 1e-9);
        expect(above.length).toBeGreaterThan(0);
        expect(above.every(({ to }) => Math.abs(to[0]) <= 6 && Math.abs(to[1]) <= 5)).toBe(true);
        o.horizontal.stepdowns = 0;
        expect(() => horizontalToolpath(o, g, s)).toThrow('number of stepdowns');
    });

    it('horizontal: axial offset passes above a flat beside a sloping wall stay clear of the wall', () => {
        // The plate round the dome is the flat; the dome rises from it.
        const { g, s } = setup(dome);
        const o = newHorizontalOperation('h', 'Horizontal1', flatMill(6));
        o.horizontal.axialPasses = true;
        o.horizontal.maxStepdown = 0.5;
        o.horizontal.stepdowns = 4;
        o.horizontal.stepover = 3;
        const path = horizontalToolpath(o, g, s);
        expect(cutZs(path)).toEqual(expect.arrayContaining([1.5, 1, 0.5, 0]));
        expect(belowTips(path, s, flatMill(6), o.horizontal.tolerance)).toBeLessThanOrEqual(1e-6);
        expect(worstGouge(path, flatMill(6), dome, Math.SQRT2 * RES, 0.08, o.horizontal.tolerance).depth).toBeLessThan(1e-3);
    });

    it('spiral: concentric circles a stepover apart in place of the spiral, each closed, on the surface', () => {
        const { g, s } = setup(dome);
        const make = (change: (o: SpiralOperation) => void) => {
            const o = newSpiralOperation('s', 'Spiral1', ballMill(6));
            o.spiral.stepover = 2;
            o.spiral.outerRadius = 14;
            change(o);
            return o;
        };
        const plain = spiralToolpath(make(() => undefined), g, s);
        expect(spiralToolpath(make((o) => { o.spiral.spiralMode = 'spiral'; }), g, s).moves).toEqual(plain.moves);
        const o = make((x) => { x.spiral.spiralMode = 'circles'; });
        const path = spiralToolpath(o, g, s);
        const radii = feedPieces(path, ['cut']).map(({ to }) => Math.hypot(to[0], to[1]));
        // Every cut point lies on one of the circles (2, 4, ... 14), or on the short way between two.
        const onCircle = radii.filter((r) => Math.abs(r / 2 - Math.round(r / 2)) < 1e-6);
        expect(onCircle.length).toBeGreaterThan(0.95 * radii.length);
        expect(new Set(onCircle.map((r) => Math.round(r))).size).toBe(7);
        // From the inside out, as the spiral; the spiral's points are not on the circles.
        expect(radii[0]).toBeLessThan(2.5);
        const spiralRadii = feedPieces(plain, ['cut']).map(({ to }) => Math.hypot(to[0], to[1]));
        expect(spiralRadii.filter((r) => Math.abs(r / 2 - Math.round(r / 2)) < 1e-6).length).toBeLessThan(0.2 * spiralRadii.length);
        expect(belowTips(path, s, ballMill(6), o.spiral.tolerance)).toBeLessThanOrEqual(1e-6);
        expect(worstGouge(path, ballMill(6), dome, Math.SQRT2 * RES, 0.08, o.spiral.tolerance).depth).toBeLessThan(1e-3);
    });

    it('pencil: an overthickness finds the foot of a fillet wider than the tool, ridden with the tool itself', () => {
        // A step whose foot is rounded to an 8 mm fillet (much wider than the 2 mm ball's radius), along Y.
        const rf = 8;
        const profile: [number, number][] = [[-18, 0]];
        for (let i = 0; i <= 48; i++) {
            const a = Math.PI / 2 * i / 48;
            profile.push([-rf + rf * Math.sin(a), rf - rf * Math.cos(a)]);
        }
        profile.push([0, 10], [18, 10]);
        const mesh: number[] = [];
        const [y0, y1] = [-18, 18];
        for (let i = 1; i < profile.length; i++) {
            const [xa, za] = profile[i - 1];
            const [xb, zb] = profile[i];
            mesh.push(xa, y0, za, xb, y0, zb, xb, y1, zb, xa, y0, za, xb, y1, zb, xa, y1, za);
        }
        mesh.push(-18, -18, -5, 18, -18, -5, 18, 18, -5);
        const model = { min: [-18, -18, -5] as Vec3, max: [18, 18, 10] as Vec3 };
        const g: JobGeometry = { frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] }, model, stock: { min: [-20, -20, -5], max: [20, 20, 11] } };
        const s = surfaceFromMesh(mesh, null, g.frame, g.stock, RES);
        const tool = ballMill(4);
        const make = (over?: number) => {
            const o: PencilOperation = newPencilOperation('p', 'Pencil1', tool);
            if (over !== undefined) {
                o.pencil.overthickness = over;
            }
            return o;
        };
        // The ball rolls round the fillet without touching two places at once: no corner.
        expect(() => pencilToolpath(make(), g, s)).toThrow('No inside corners');
        expect(() => pencilToolpath(make(0), g, s)).toThrow('No inside corners');
        const o = make(6.5);
        const path = pencilToolpath(o, g, s);
        // One straight line along the floor (thinned to its ends), the length of the step.
        const all = feedPieces(path, ['cut']);
        expect(Math.max(...all.map(({ to }) => to[1])) - Math.min(...all.map(({ from }) => from[1]))).toBeGreaterThan(30);
        const cuts = all.filter(({ from, to }) => Math.abs(from[1] + to[1]) / 2 < 17);
        expect(cuts.length).toBeGreaterThan(0);
        // The grown ball (8.5) touches floor and wall with its centre at x = -8.5; the real ball rides there.
        for (const { from, to } of cuts) {
            expect((from[0] + to[0]) / 2).toBeCloseTo(-8.5, 0);
        }
        expect(belowTips(path, s, tool, o.pencil.tolerance)).toBeLessThanOrEqual(1e-6);
        o.pencil.overthickness = -1;
        expect(() => pencilToolpath(o, g, s)).toThrow('overthickness');
    });
});
