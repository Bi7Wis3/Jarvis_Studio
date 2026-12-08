import { describe, expect, it } from 'vitest';
import type { P2 } from './geometry';
import type { JobGeometry, MachiningBoundary, Vec3 } from './job';
import { contour3dToolpath, newContour3dOperation } from './contour3d';
import { fieldFor, tipAt } from './link3d';
import { boundaryRegions, clipToRegions, selectionRegions, silhouette, slopeAt, slopePieces } from './limits3d';
import { insideRegion, loopArea, regionLoops, toLoops, toSegment, type Region2 } from './offset';
import { newParallelOperation, parallelToolpath } from './parallel3d';
import { newPocket3dOperation, pocket3dToolpath } from './pocket3d';
import { ballMill, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape } from './shapes3d.fixtures';
import { toolProfile } from './simulate';
import type { Surface3d } from './surface3d';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
// An L standing on the ground, its edges off the cell centres and the cell edges.
const L = { x0: -10.07, y0: -9.93, x1: 9.91, y1: 10.13, inX: -2.13, inY: -1.87 };
const lShape = prismShape([{ x0: L.x0, y0: L.y0, x1: L.x1, y1: L.inY, top: 5 }, { x0: L.x0, y0: L.y0, x1: L.inX, y1: L.y1, top: 5 }], 0);
const lOutline: P2[] = [[L.x0, L.y0], [L.x1, L.y0], [L.x1, L.inY], [L.inX, L.inY], [L.inX, L.y1], [L.x0, L.y1]];
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};

const square = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const area = (regions: Region2[]) => regions.reduce((a, r) => a + loopArea(r.outer) + r.holes.reduce((h, l) => h + loopArea(l), 0), 0);
const within = (regions: Region2[], p: P2, slack = 1e-6) => regions.some((r) => insideRegion(p, r)) || toLoops(p, regions.flatMap(regionLoops)).d <= slack;
const bound = (mode: MachiningBoundary['mode'], containment: MachiningBoundary['containment'] = 'center', offset = 0, sketches?: string[]): MachiningBoundary =>
    ({ mode, containment, offset, ...(sketches ? { sketches } : {}) });

describe('3D machining boundary and slope', { timeout: 300000 }, () => {
    it('makes the bounding box, moved in and out by the tool and the additional offset', () => {
        const { g, s } = setup(dome);
        const [w, h] = [g.model.max[0] - g.model.min[0], g.model.max[1] - g.model.min[1]];
        expect(boundaryRegions(undefined, g, s, 3, 0.01)).toBeNull();
        expect(boundaryRegions(bound('none'), g, s, 3, 0.01)).toBeNull();
        const box = boundaryRegions(bound('box'), g, s, 3, 0.01)!;
        expect(box).toHaveLength(1);
        expect(area(box)).toBeCloseTo(w * h, 6);
        box[0].outer.forEach((q) => expect(Math.min(Math.abs(q[0] - g.model.min[0]), Math.abs(q[0] - g.model.max[0]))).toBeLessThan(1e-6));
        // Inside: the tool's whole width in from each side.
        expect(area(boundaryRegions(bound('box', 'inside'), g, s, 3, 0.01)!)).toBeCloseTo((w - 6) * (h - 6), 4);
        // Outside: out by the radius, round at the corners (the arcs a little inside the true ones).
        const out = area(boundaryRegions(bound('box', 'outside'), g, s, 3, 0.001)!);
        const full = w * h + 2 * 3 * (w + h) + Math.PI * 9;
        expect(out).toBeLessThanOrEqual(full + 1e-6);
        expect(out).toBeGreaterThan(full - 0.05);
        // The additional offset adds to the containment: inside by 3, out by 1.
        expect(area(boundaryRegions(bound('box', 'inside', 1), g, s, 3, 0.01)!)).toBeCloseTo((w - 4) * (h - 4), 4);
        expect(area(boundaryRegions(bound('box', 'center', -2), g, s, 3, 0.01)!)).toBeCloseTo((w - 4) * (h - 4), 4);
        expect(() => boundaryRegions(bound('box', 'inside', -20), g, s, 3, 0.01)).toThrow('leaves no area');
    });

    it('finds the silhouette of an L-shaped part true to the tolerance, not to the cells', () => {
        const { s } = setup(lShape);
        for (const tolerance of [0.01, 0.001]) {
            const regions = silhouette(s, tolerance);
            expect(regions).toHaveLength(1);
            expect(regions[0].holes).toHaveLength(0);
            const edges = lOutline.map((a, i): [P2, P2] => [a, lOutline[(i + 1) % lOutline.length]]);
            // Every point of the outline on the L's edges, and every corner of the L on the outline.
            for (const q of regions[0].outer) {
                expect(Math.min(...edges.map(([a, b]) => toSegment(q, a, b).d)), `${tolerance} at ${q}`).toBeLessThanOrEqual(tolerance);
            }
            for (const c of lOutline) {
                expect(toLoops(c, [regions[0].outer]).d, `${tolerance} corner ${c}`).toBeLessThanOrEqual(tolerance);
            }
            expect(Math.abs(area(regions) - loopArea(lOutline))).toBeLessThan(tolerance * 80);
        }
    });

    it('makes a selection from closed outlines, one inside another a hole, one inside that an island', () => {
        const regions = selectionRegions([square(-10, -10, 10, 10), square(-5, -5, 5, 5), square(-2, -2, 2, 2)]);
        expect(regions).toHaveLength(2);
        expect(within(regions, [7, 0], 0)).toBe(true);
        expect(within(regions, [3.5, 0], 0)).toBe(false);
        expect(within(regions, [0, 0], 0)).toBe(true);
        expect(area(regions)).toBeCloseTo(400 - 100 + 16, 6);
        const { g, s } = setup(dome);
        expect(() => boundaryRegions(bound('selection'), g, s, 3, 0.01, [])).toThrow('Pick faces or edges of the part, or tick sketches');
        // The containment moves the hole's edge too: tool inside the boundary keeps it off the hole by its radius.
        const inside = boundaryRegions(bound('selection', 'inside'), g, s, 1, 0.001, [square(-10, -10, 10, 10), square(-5, -5, 5, 5)])!;
        expect(within(inside, [5.5, 0], 0)).toBe(false);
        expect(within(inside, [6.5, 0], 0)).toBe(true);
        expect(within(inside, [9.5, 0], 0)).toBe(false);
    });

    it('cuts a polyline exactly where it crosses the boundary, never below the height there', () => {
        const circle: P2[] = Array.from({ length: 64 }, (_v, i) => [10 * Math.cos(i * Math.PI / 32), 10 * Math.sin(i * Math.PI / 32)]);
        const regions = selectionRegions([circle, square(-3, -3, 3, 3)]);
        const height = (x: number, y: number) => 1 + 0.01 * x + 0.02 * y;
        const pts: Vec3[] = [[-15, 1, 0], [-8, 2.5, 3], [0, 0.2, 0.5], [8, -2, 4], [15, -1, 0], [16, 12, 1]];
        const pieces = clipToRegions(pts, regions, height);
        // In, out at the hole, in again, out of the circle.
        expect(pieces).toHaveLength(2);
        const loops = regions.flatMap(regionLoops);
        for (const piece of pieces) {
            for (const end of [piece[0], piece[piece.length - 1]]) {
                expect(toLoops([end[0], end[1]], loops).d).toBeLessThan(1e-6);
            }
            for (let i = 1; i < piece.length; i++) {
                const m: P2 = [(piece[i - 1][0] + piece[i][0]) / 2, (piece[i - 1][1] + piece[i][1]) / 2];
                expect(within(regions, m)).toBe(true);
            }
            // The cut points lie on the pass in XY and are never below the height there.
            for (const q of [piece[0], piece[piece.length - 1]]) {
                expect(q[2]).toBeGreaterThanOrEqual(height(q[0], q[1]) - 1e-12);
            }
        }
        // The points of the pass inside the boundary are kept as they were.
        expect(pieces[1].some((q) => q[0] === 8 && q[1] === -2 && q[2] === 4)).toBe(true);
        // A closed pass cut open is joined across its start.
        const ring: Vec3[] = [...circle.map((q): Vec3 => [q[0] * 0.5 + 4, q[1] * 0.5, 0]), [9, 0, 0]];
        const holed = selectionRegions([square(-10, -10, 10, 10), square(-3, -3, 3, 3)]);
        const cut = clipToRegions(ring, holed, () => 0);
        expect(cut).toHaveLength(1);
        for (const end of [cut[0][0], cut[0][cut[0].length - 1]]) {
            expect(toLoops([end[0], end[1]], holed.flatMap(regionLoops)).d).toBeLessThan(1e-6);
        }
    });

    it('reads the slope of the tip\'s surface on a dome, and cuts passes where it passes a limit', () => {
        const { s } = setup(dome);
        const profile = toolProfile(ballMill(6));
        const { field, grid } = fieldFor(s, profile, 0, 0);
        const tip = (x: number, y: number) => tipAt({ field, grid }, x, y);
        // A ball on a sphere of radius r: the tip rides on a sphere of radius r + 3, sloped asin(d / (r + 3)).
        for (const d of [0, 2, 4.5, 7, 9.5, 11]) {
            const want = Math.asin(d / 15) * 180 / Math.PI;
            const a = 0.3;
            expect(Math.abs(slopeAt(tip, d * Math.cos(a), d * Math.sin(a)) - want), `at ${d}`).toBeLessThan(1.5);
        }
        // Along a line out from the middle: up to 30 degrees, cut at d = 7.5.
        const height = (x: number, y: number) => tip(x, y);
        const line: Vec3[] = [[0, 0, tip(0, 0)], [13, 0, tip(13, 0)]];
        const shallow = slopePieces(line, { from: 0, to: 30 }, tip, height, 0.1, 0.001);
        expect(shallow).toHaveLength(1);
        expect(shallow[0][0][0]).toBe(0);
        expect(Math.abs(shallow[0][1][0] - 7.5)).toBeLessThan(0.4);
        expect(shallow[0][1][2]).toBeGreaterThanOrEqual(tip(shallow[0][1][0], 0) - 1e-12);
        const steep = slopePieces(line, { from: 30, to: 60 }, tip, height, 0.1, 0.001);
        expect(steep).toHaveLength(1);
        expect(Math.abs(steep[0][0][0] - 7.5)).toBeLessThan(0.4);
        expect(Math.abs(steep[0][steep[0].length - 1][0] - 15 * Math.sin(Math.PI / 3))).toBeLessThan(0.4);
    });

    it('keeps parallel passes on a dome within a selection, cut at its edge, without gouging', () => {
        const { g, s } = setup(dome);
        const tool = ballMill(6);
        const make = (change?: (o: ReturnType<typeof newParallelOperation>) => void) => {
            const o = newParallelOperation('p', 'Parallel1', tool);
            o.parallel.stepover = 1.2;
            o.linking.stayDown = 5;
            change?.(o);
            return o;
        };
        const plain = parallelToolpath(make(), g, s);
        // No boundary, or one of mode none, and a slope range that takes in every slope change nothing.
        expect(parallelToolpath(make((o) => {
            o.boundary = bound('none');
            o.slope = { on: true, from: 0, to: 90 };
        }), g, s)).toEqual(plain);
        const loops = [square(-6, -5, 6, 5)];
        const o = make((x) => {
            x.boundary = bound('selection', 'center', 0, ['sk']);
        });
        const path = parallelToolpath(o, g, s, loops);
        const cuts = feedPieces(path, ['cut', 'plunge', 'lead']);
        expect(cuts.length).toBeGreaterThan(10);
        for (const { from, to } of cuts) {
            for (const q of [from, to]) {
                expect(Math.abs(q[0]) <= 6 + 1e-6 && Math.abs(q[1]) <= 5 + 1e-6, `${q}`).toBe(true);
            }
        }
        const xs = cuts.map(({ to }) => to[0]);
        expect(Math.max(...xs)).toBeCloseTo(6, 6);
        expect(Math.min(...xs)).toBeCloseTo(-6, 6);
        expect(worstGouge(path, tool, dome, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
        // Only the shallow middle with a slope range of 0 to 20 degrees: the tip's slope there is asin(d / 15).
        // The level plate around it is in the range too; links, which may cross steeper ground, are off here.
        const slope = parallelToolpath(make((x) => {
            x.slope = { on: true, from: 0, to: 20 };
            x.linking.keepDown = false;
        }), g, s);
        const reach = 15 * Math.sin(20 * Math.PI / 180);
        const ds = feedPieces(slope, ['cut']).flatMap(({ from, to }) => [from, to]).map((q) => Math.hypot(q[0], q[1]));
        ds.forEach((d) => expect(d < reach + 0.4 || d > 14.5, `${d}`).toBe(true));
        expect(ds.some((d) => Math.abs(d - reach) < 0.4)).toBe(true);
    });

    it('cuts contour loops open at the boundary', () => {
        const { g, s } = setup(dome);
        const o = newContour3dOperation('c', 'Contour1', ballMill(6));
        o.contour3d.maxStepdown = 3;
        const plain = contour3dToolpath(o, g, s);
        o.boundary = bound('box', 'inside', -9);
        // The model's box is 36 x 36: moved in by 3 + 9, the boundary is x and y within 6.
        const path = contour3dToolpath(o, g, s);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        cuts.forEach(({ from, to }) => [from, to].forEach((q) => expect(Math.max(Math.abs(q[0]), Math.abs(q[1])), `${q}`).toBeLessThanOrEqual(6 + 1e-6)));
        expect(feedPieces(plain, ['cut']).some(({ to }) => Math.max(Math.abs(to[0]), Math.abs(to[1])) > 7)).toBe(true);
        // Loops wider than the boundary are cut into open pieces ending on it; the tool may go from one to the next
        // at the level where the straight way is clear and within the boundary.
        expect(worstGouge(path, o.tool, dome, Math.SQRT2 * RES, 0.08, o.contour3d.tolerance).depth).toBeLessThan(1e-3);
        // At level 10 the loop's radius is 7.48: four arcs, eight ends on the boundary.
        const ends = new Set(cuts.flatMap(({ from, to }) => [from, to]).filter((q) => Math.abs(Math.max(Math.abs(q[0]), Math.abs(q[1])) - 6) < 1e-6).map((q) => q.join(',')));
        expect(ends.size).toBeGreaterThanOrEqual(8);
    });

    it('limits pocket clearing to the boundary at every level', () => {
        const { g, s } = setup(boxOnPlate);
        const o = newPocket3dOperation('p', 'Pocket1', flatMill(6));
        o.boundary = bound('selection', 'center', 0, ['sk']);
        const path = pocket3dToolpath(o, g, s, [square(-12, -10, 4, 10)]);
        const cuts = feedPieces(path, ['cut', 'plunge']);
        expect(cuts.length).toBeGreaterThan(10);
        cuts.forEach(({ from, to }) => [from, to].forEach((q) => expect(q[0] >= -12 - 1e-6 && q[0] <= 4 + 1e-6 && Math.abs(q[1]) <= 10 + 1e-6, `${q}`).toBe(true)));
        // It still clears up to the boundary's edge.
        expect(Math.max(...cuts.map(({ to }) => to[0]))).toBeGreaterThan(4 - 0.05);
    });
});
