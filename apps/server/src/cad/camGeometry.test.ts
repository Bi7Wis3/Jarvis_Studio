import { beforeAll, describe, expect, it } from 'vitest';
import { draw, makeBox, makeCylinder, type Shape3D } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import type { Frame, HoleGeometry, P2, PlanarRegion } from '@jarvis/core/cam';
import { initOC } from './build.js';
import { camGeometry } from './camGeometry.js';

const SLOW = 120_000;
const TOL = 0.01;
// As drilling asks; contours and pockets say so.
const opts = { sameDiameter: false, tolerance: TOL, drill: true };
const contourOpts = { ...opts, drill: false };

// Model is Y-up. Machining Z along +Y; X along +X; Y = Z x X = -Z of the model.
const TOP: Frame = { x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0], origin: [0, 0, 0] };
const SHIFTED: Frame = { ...TOP, origin: [5, 20, -3] };
// From below: Z along -Y, Y = Z x X = +Z of the model.
const BELOW: Frame = { x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0], origin: [0, 0, 0] };

const cylY = (r: number, x: number, z: number, y0: number, y1: number): Shape3D => makeCylinder(r, y1 - y0, [x, y0, z], [0, 1, 0]);

/** A rounded rectangle's solid, x0..x1 by z0..z1 by y0..y1, corner radius r. */
function roundedBox(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, r: number): Shape3D {
    let s: Shape3D = makeBox([x0 + r, y0, z0], [x1 - r, y1, z1]).fuse(makeBox([x0, y0, z0 + r], [x1, y1, z1 - r]));
    for (const [x, z] of [[x0 + r, z0 + r], [x1 - r, z0 + r], [x0 + r, z1 - r], [x1 - r, z1 - r]]) {
        s = s.fuse(cylY(r, x, z, y0, y1));
    }
    return s.simplify();
}

/*
 * A 100 x 20 x 60 plate (x -50..50, y 0..20, z -30..30) with: a 10 mm through hole at (x -30, z 0) and its twin at
 * (-30, -20); an 8 mm blind hole at (-10, 10), floor at y 8; a counterbore at (10, -15): 6 mm through, 12 mm down to
 * y 14; a round-cornered pocket x 20..46, z -5..25 (corner radius 4), floor at y 12, round island of radius 3 at
 * (33, 10) standing up to the top.
 */
let plate: Shape3D;

beforeAll(async () => {
    await initOC();
    const pocket = roundedBox(20, 46, -5, 25, 12, 21, 4).cut(cylY(3, 33, 10, 11, 22));
    plate = makeBox([-50, 0, -30], [50, 20, 30])
        .cut(cylY(5, -30, 0, -1, 21))
        .cut(cylY(5, -30, -20, -1, 21))
        .cut(cylY(4, -10, 10, 8, 21))
        .cut(cylY(3, 10, -15, -1, 21))
        .cut(cylY(6, 10, -15, 14, 21))
        .cut(pocket)
        .simplify();
}, SLOW);

const THROUGH = { at: [-25, 10, 0] as Vec3, normal: [-1, 0, 0] as Vec3 };
const BLIND = { at: [-6, 14, 10] as Vec3, normal: [-1, 0, 0] as Vec3 };
const FLOOR = { at: [40, 12, 0] as Vec3, normal: [0, 1, 0] as Vec3 };
const TOP_FACE = { at: [-40, 20, 25] as Vec3, normal: [0, 1, 0] as Vec3 };

function expectHole(h: HoleGeometry | undefined, want: HoleGeometry): void {
    expect(h).toBeDefined();
    for (const k of ['x', 'y', 'diameter', 'top', 'bottom'] as const) {
        expect(h![k]).toBeCloseTo(want[k], 6);
    }
    expect(h!.through).toBe(want.through);
}

const area = (loop: P2[]): number => loop.reduce((s, p, i) => {
    const q = loop[(i + 1) % loop.length];
    return s + p[0] * q[1] - q[0] * p[1];
}, 0) / 2;

/** Distance from p to the outline of a rounded rectangle (machining XY bounds, corner radius r). */
function offRounded(p: P2, x0: number, x1: number, y0: number, y1: number, r: number): number {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const qx = Math.abs(p[0] - cx) - ((x1 - x0) / 2 - r);
    const qy = Math.abs(p[1] - cy) - ((y1 - y0) / 2 - r);
    return Math.abs(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r);
}

const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const segments = (loop: P2[]): [P2, P2][] => loop.map((p, i) => [p, loop[(i + 1) % loop.length]]);

function expectClean(loop: P2[]): void {
    expect(loop.length).toBeGreaterThan(2);
    for (const [a, b] of segments(loop)) {
        expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(1e-7);
    }
}

/** The pocket's outline in TOP machining XY: x 20..46, y -25..5. */
const pocketOff = (p: P2): number => offRounded(p, 20, 46, -25, 5, 4);
/** The island's outline in TOP machining XY: centre (33, -10), radius 3. */
const islandOff = (p: P2): number => Math.abs(Math.hypot(p[0] - 33, p[1] + 10) - 3);

describe('CAM geometry from picks (kernel)', () => {
    it('reads a through hole and a blind hole along the tool, in a frame at the origin and in a shifted one', () => {
        const at0 = camGeometry(plate, TOP, { faces: [THROUGH, BLIND] }, opts);
        expect(at0.problems).toEqual([]);
        expect(at0.holes).toHaveLength(2);
        expectHole(at0.holes[0], { x: -30, y: 0, diameter: 10, top: 20, bottom: 0, through: true });
        expectHole(at0.holes[1], { x: -10, y: -10, diameter: 8, top: 20, bottom: 8, through: false });
        const shifted = camGeometry(plate, SHIFTED, { faces: [THROUGH, BLIND] }, opts);
        expectHole(shifted.holes[0], { x: -35, y: -3, diameter: 10, top: 0, bottom: -20, through: true });
        expectHole(shifted.holes[1], { x: -15, y: -13, diameter: 8, top: 0, bottom: -12, through: false });
    }, SLOW);

    it('gives a counterbore as two holes, a hole picked twice once, and finds the unpicked twin of the same size', () => {
        const cbore = camGeometry(plate, TOP, { faces: [{ at: [13, 7, -15], normal: [-1, 0, 0] }, { at: [16, 17, -15], normal: [-1, 0, 0] }] }, opts);
        expect(cbore.holes).toHaveLength(2);
        expectHole(cbore.holes[0], { x: 10, y: 15, diameter: 6, top: 14, bottom: 0, through: true });
        expectHole(cbore.holes[1], { x: 10, y: 15, diameter: 12, top: 20, bottom: 14, through: false });
        const twice = camGeometry(plate, TOP, { faces: [THROUGH, { at: [-35, 5, 0], normal: [1, 0, 0] }] }, opts);
        expect(twice.holes).toHaveLength(1);
        const same = camGeometry(plate, TOP, { faces: [THROUGH] }, { ...opts, sameDiameter: true });
        expect(same.holes).toHaveLength(2);
        expectHole(same.holes[1], { x: -30, y: 20, diameter: 10, top: 20, bottom: 0, through: true });
    }, SLOW);

    it('merges the counterbore over a picked hole into it, and leaves a hole with nothing over it alone', () => {
        const merged = camGeometry(plate, TOP, { faces: [{ at: [13, 7, -15], normal: [-1, 0, 0] }, THROUGH] }, { ...opts, mergeSegments: true });
        expectHole(merged.holes[0], { x: 10, y: 15, diameter: 6, top: 20, bottom: 0, through: true });
        expectHole(merged.holes[1], { x: -30, y: 0, diameter: 10, top: 20, bottom: 0, through: true });
        // The counterbore itself has nothing over it.
        const cbore = camGeometry(plate, TOP, { faces: [{ at: [16, 17, -15], normal: [-1, 0, 0] }] }, { ...opts, mergeSegments: true });
        expectHole(cbore.holes[0], { x: 10, y: 15, diameter: 12, top: 20, bottom: 14, through: false });
    }, SLOW);

    it('reads a pocket floor with its island, every point on the outline and every piece within the tolerance', () => {
        const g = camGeometry(plate, TOP, { faces: [FLOOR] }, opts);
        expect(g.problems).toEqual([]);
        expect(g.regions).toHaveLength(1);
        const [floor] = g.regions;
        expect(floor.z).toBeCloseTo(12, 9);
        expect(area(floor.outer)).toBeGreaterThan(0);
        expect(area(floor.outer)).toBeCloseTo(26 * 30 - (4 - Math.PI) * 16, 0);
        expect(floor.holes).toHaveLength(1);
        expect(area(floor.holes[0])).toBeLessThan(0);
        expectClean(floor.outer);
        expectClean(floor.holes[0]);
        for (const p of floor.outer) {
            expect(pocketOff(p)).toBeLessThan(1e-6);
        }
        for (const p of floor.holes[0]) {
            expect(islandOff(p)).toBeLessThan(1e-6);
        }
        // The sagitta of each piece: its middle strays from the true curve by at most the tolerance.
        const sag = [...segments(floor.outer).map(([a, b]) => pocketOff(mid(a, b))), ...segments(floor.holes[0]).map(([a, b]) => islandOff(mid(a, b)))];
        expect(Math.max(...sag)).toBeLessThanOrEqual(TOL + 1e-9);
        expect(Math.max(...sag)).toBeGreaterThan(TOL / 4);
    }, SLOW);

    it('reads the top face with the openings in it, and refuses a side wall, a boss and a lost pick', () => {
        const g = camGeometry(plate, TOP, {
            faces: [TOP_FACE, { at: [50, 10, 0], normal: [1, 0, 0] }, { at: [36, 16, 10], normal: [1, 0, 0] }, { at: [500, 500, 500] }],
        }, opts);
        expect(g.regions).toHaveLength(1);
        const [top] = g.regions;
        expect(top.z).toBeCloseTo(20, 9);
        expect(area(top.outer)).toBeCloseTo(100 * 60, 6);
        for (const p of top.outer) {
            expect(Math.abs(Math.abs(p[0]) - 50) < 1e-9 || Math.abs(Math.abs(p[1]) - 30) < 1e-9).toBe(true);
        }
        // Two 10 mm holes, the 8 mm one, the counterbore and the pocket.
        expect(top.holes).toHaveLength(5);
        for (const hole of top.holes) {
            expect(area(hole)).toBeLessThan(0);
        }
        expect(top.holes.map((h) => -area(h)).sort((a, b) => a - b)).toEqual([
            expect.closeTo(Math.PI * 16, 0), expect.closeTo(Math.PI * 25, 0), expect.closeTo(Math.PI * 25, 0),
            expect.closeTo(Math.PI * 36, 0), expect.closeTo(26 * 30 - (4 - Math.PI) * 16, 0),
        ]);
        expect(g.holes).toEqual([]);
        expect(g.problems).toEqual([
            'Face 2 is flat but not square to the tool axis',
            'Face 3 is the outside of a round boss, not a hole',
            'Face 4 was not found on the model (it may have changed)',
        ]);
    }, SLOW);

    it('orients the loops of a face whose normal points against the tool', () => {
        // The plate's underside in the top frame, and the pocket floor seen from below.
        const under = camGeometry(plate, TOP, { faces: [{ at: [0, 0, 0], normal: [0, -1, 0] }] }, opts).regions[0];
        expect(under.z).toBeCloseTo(0, 9);
        expect(area(under.outer)).toBeCloseTo(6000, 6);
        expect(under.holes).toHaveLength(3);
        for (const hole of under.holes) {
            expect(area(hole)).toBeLessThan(0);
        }
        const floor = camGeometry(plate, BELOW, { faces: [FLOOR] }, opts).regions[0];
        expect(floor.z).toBeCloseTo(-12, 9);
        expect(area(floor.outer)).toBeGreaterThan(0);
        expect(area(floor.holes[0])).toBeLessThan(0);
        // Mirrored: the island at (33, +10).
        for (const p of floor.holes[0]) {
            expect(Math.abs(Math.hypot(p[0] - 33, p[1] - 10) - 3)).toBeLessThan(1e-6);
        }
    }, SLOW);

    it('joins coaxial segments of a hole into one, and a drill point closes a hole', () => {
        // A block y 0..30 with a 6 mm hole down through it, cut across by a slot at y 10..15; and an 8 mm hole with a
        // 118 degree drill point, its wall ending at y 18.
        const tip = 4 / Math.tan((59 * Math.PI) / 180);
        const block = makeBox([-20, 0, -10], [20, 30, 10])
            .cut(cylY(3, -10, 0, -1, 31))
            .cut(makeBox([-21, 10, -11], [0, 15, 11]))
            .cut(cylY(4, 10, 0, 18, 31))
            .cut(draw([0, 0.001]).lineTo([4, 0.001]).lineTo([4, 0]).lineTo([0, -tip]).close()
                .sketchOnPlane('XY', [10, 18, 0]).revolve([0, 1, 0], { origin: [10, 18, 0] }) as Shape3D);
        const g = camGeometry(block, TOP, { faces: [{ at: [-7, 5, 0], normal: [-1, 0, 0] }, { at: [-7, 25, 0], normal: [-1, 0, 0] }, { at: [14, 25, 0], normal: [-1, 0, 0] }] }, opts);
        expect(g.problems).toEqual([]);
        expect(g.holes).toHaveLength(2);
        expectHole(g.holes[0], { x: -10, y: 0, diameter: 6, top: 30, bottom: 0, through: true });
        expectHole(g.holes[1], { x: 10, y: 0, diameter: 8, top: 30, bottom: 18, through: false });
    }, SLOW);

    it('keeps a pocket clear of an island that stands out beyond its foot', () => {
        // A floor at y 5 with a boss of radius 4, 3 high, its edges rounded 0.2: it meets the floor at radius 3.8 and
        // is 4 wide just above it. A plain boss of radius 3 beside it meets the floor with its full width.
        const boss = makeCylinder(4, 3, [0, 5, 0], [0, 1, 0]).fillet(0.2);
        const block = makeBox([-20, 0, -20], [20, 5, 20]).fuse(boss).fuse(cylY(3, 10, 10, 5, 8));
        const g = camGeometry(block, TOP, { faces: [{ at: [-10, 5, 10], normal: [0, 1, 0] }] }, { ...contourOpts, pocket: true });
        expect(g.problems).toEqual([]);
        const [floor] = g.regions;
        expect(floor.z).toBeCloseTo(5, 9);
        expect(floor.holes).toHaveLength(2);
        const radius = (loop: P2[], cx: number, cy: number) => loop.map((q) => Math.hypot(q[0] - cx, q[1] - cy));
        const rounded = floor.holes.find((h) => Math.abs(h[0][0]) < 5)!;
        const plain = floor.holes.find((h) => h !== rounded)!;
        // Every point within the tolerance of the boss's full width (pieces inside it by at most the tolerance).
        expect(Math.max(...radius(rounded, 0, 0))).toBeLessThanOrEqual(4 + 1e-6);
        expect(Math.min(...radius(rounded, 0, 0))).toBeGreaterThan(4 - TOL);
        expect(Math.min(...segments(rounded).map(([a, b]) => Math.hypot(...mid(a, b))))).toBeGreaterThan(4 - TOL - 1e-6);
        expect(area(rounded)).toBeLessThan(0);
        // The plain boss: its foot exactly, as before.
        for (const p of radius(plain, 10, -10)) {
            expect(Math.abs(p - 3)).toBeLessThan(1e-6);
        }
        expect(floor.holeTops![0]).toBeGreaterThanOrEqual(8 - 1e-9);
    }, SLOW);

    it('never keeps a pocket nearer an island than the edge of what it covers, less the tolerance', () => {
        // On a floor at y 5: a boss widening from radius 3 at its foot to 5 at its top 3 higher, and a T of radius 2
        // under a cap of radius 4 (its underside 3 over the floor). Seen along the tool they cover radius 5 and 4.
        const widening = draw([0, 0]).lineTo([3, 0]).lineTo([5, 3]).lineTo([0, 3]).close().sketchOnPlane('XY', [-8, 5, 0])
            .revolve([0, 1, 0], { origin: [-8, 5, 0] }) as Shape3D;
        const tee = cylY(2, 8, 0, 5, 8).fuse(cylY(4, 8, 0, 8, 10));
        const block = makeBox([-20, 0, -20], [20, 5, 20]).fuse(widening).fuse(tee);
        // The nearest a straight piece comes to a point.
        const nearest = (c: P2, [a, b]: [P2, P2]): number => {
            const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
            const t = Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
            return Math.hypot(a[0] + t * dx - c[0], a[1] + t * dy - c[1]);
        };
        for (const [frame, shift] of [[TOP, [0, 0]], [SHIFTED, [-5, -3]]] as [Frame, P2][]) {
            const g = camGeometry(block, frame, { faces: [{ at: [0, 5, 15], normal: [0, 1, 0] }] }, { ...contourOpts, pocket: true });
            expect(g.problems).toEqual([]);
            expect(g.regions[0].holes).toHaveLength(2);
            for (const [x, r] of [[-8, 5], [8, 4]]) {
                const c: P2 = [x + shift[0], shift[1]];
                const hole = g.regions[0].holes.find((h) => Math.abs(h[0][0] - c[0]) < 6)!;
                expect(area(hole)).toBeLessThan(0);
                // Not beyond what the island covers, and nowhere inside it by more than the tolerance.
                expect(Math.max(...hole.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1])))).toBeLessThanOrEqual(r + 1e-6);
                expect(Math.min(...segments(hole).map((s) => nearest(c, s)))).toBeGreaterThan(r - TOL - 1e-6);
            }
        }
    }, SLOW);

    it('runs a contour round what an island or the part covers above the picked loop, not round its smaller foot', () => {
        // The boss of radius 4 with rounded edges meets the floor at radius 3.8.
        const boss = makeCylinder(4, 3, [0, 5, 0], [0, 1, 0]).fillet(0.2);
        const block = makeBox([-20, 0, -20], [20, 5, 20]).fuse(boss);
        const radius = (loop: P2[]) => loop.map((q) => Math.hypot(q[0], q[1]));
        for (const picks of [{ faces: [{ at: [4, 6.5, 0] as Vec3, normal: [1, 0, 0] as Vec3 }] }, { faces: [], edges: [[3.8, 5, 0] as Vec3] }]) {
            const g = camGeometry(block, TOP, picks, contourOpts);
            expect(g.problems).toEqual([]);
            expect(g.regions).toHaveLength(1);
            const around = g.regions[0].outer;
            expect(area(around)).toBeGreaterThan(0);
            expect(Math.max(...radius(around))).toBeLessThanOrEqual(4 + 1e-6);
            expect(Math.min(...segments(around).map(([a, b]) => Math.hypot(...mid(a, b))))).toBeGreaterThan(4 - TOL - 1e-6);
        }
        // A plate's outline at its underside, inside the chamfer round its bottom: round the plate's full width.
        const bottom: Vec3[] = [[0, 0, 15], [0, 0, -15], [20, 0, 0], [-20, 0, 0]];
        const chamfered = makeBox([-20, 0, -15], [20, 10, 15]).chamfer(1, (e) => e.either(bottom.map((p) => (f: typeof e) => f.containsPoint(p))));
        const outline = camGeometry(chamfered, TOP, { faces: [], edges: [[0, 0, 14]] }, contourOpts);
        expect(outline.problems).toEqual([]);
        expect(outline.regions[0].z).toBeCloseTo(0, 9);
        expect(area(outline.regions[0].outer)).toBeCloseTo(40 * 30, 4);
        // A plain plate's outline stays its outline exactly.
        const plain = camGeometry(plate, TOP, { faces: [], edges: [[0, 0, 30]] }, contourOpts).regions[0].outer;
        expect(area(plain)).toBeCloseTo(6000, 6);
    }, SLOW);

    it('refuses a chamfer along the foot of a wall, an inside corner, and takes the edges along the top', () => {
        const floor = camGeometry(plate, TOP, { faces: [FLOOR] }, { ...contourOpts, chamfer: true });
        expect(floor.regions).toEqual([]);
        expect(floor.problems).toHaveLength(2);
        expect(floor.problems[0]).toContain('foot of a wall');
        const rim = camGeometry(plate, TOP, { faces: [], edges: [[33, 20, -5]] }, { ...contourOpts, chamfer: true });
        expect(rim.problems).toEqual([]);
        expect(rim.regions).toHaveLength(1);
    }, SLOW);

    describe('picked edges', () => {
        it('takes a hole\'s rim as the hole, and refuses a vertical edge and a lost one', () => {
            const g = camGeometry(plate, TOP, { faces: [THROUGH], edges: [[-25, 20, 0], [50, 10, 30], [500, 0, 0]] }, opts);
            expect(g.holes).toHaveLength(1);
            expectHole(g.holes[0], { x: -30, y: 0, diameter: 10, top: 20, bottom: 0, through: true });
            expect(g.regions).toEqual([]);
            expect(g.problems).toEqual([
                'Edge 2 does not lie flat across the tool and is not the rim of a hole along the tool axis',
                'Edge 3 was not found on the model (it may have changed)',
            ]);
            const rimOnly = camGeometry(plate, TOP, { faces: [], edges: [[-30, 0, 5]] }, { ...opts, sameDiameter: true });
            expect(rimOnly.holes).toHaveLength(2);
        }, SLOW);

        it('gives an outline edge as the outline alone (contour), the whole face for a pocket', () => {
            const contour = camGeometry(plate, TOP, { faces: [], edges: [[0, 20, 30], [0, 20, -30]] }, opts);
            expect(contour.problems).toEqual([]);
            expect(contour.regions).toHaveLength(1);
            expect(contour.regions[0].z).toBeCloseTo(20, 9);
            expect(area(contour.regions[0].outer)).toBeCloseTo(6000, 6);
            expect(contour.regions[0].holes).toEqual([]);
            const pocket = camGeometry(plate, TOP, { faces: [], edges: [[33, 12, -5]] }, { ...contourOpts, pocket: true });
            expect(pocket.regions).toHaveLength(1);
            const [floor] = pocket.regions;
            expect(floor.z).toBeCloseTo(12, 9);
            expect(area(floor.outer)).toBeCloseTo(26 * 30 - (4 - Math.PI) * 16, 0);
            expect(floor.holes).toHaveLength(1);
            expect(area(floor.holes[0])).toBeLessThan(0);
            // The face picked as well: still one region.
            expect(camGeometry(plate, TOP, { faces: [FLOOR], edges: [[33, 12, -5]] }, { ...contourOpts, pocket: true }).regions).toHaveLength(1);
        }, SLOW);

        it('reads walls and rims as outlines for contours and pockets, with the tool on the free side', () => {
            // The pocket's flat wall at x 46: for a pocket its floor with the island, for a contour the inside of its outline.
            const wall = { at: [46, 16, 10] as Vec3, normal: [-1, 0, 0] as Vec3 };
            const pocket = camGeometry(plate, TOP, { faces: [wall] }, { ...contourOpts, pocket: true });
            expect(pocket.problems).toEqual([]);
            expect(pocket.regions).toHaveLength(1);
            expect(pocket.regions[0].z).toBeCloseTo(12, 9);
            expect(pocket.regions[0].holes).toHaveLength(1);
            // The island stands up to the top of the plate (y 20), or a little over by its box.
            expect(pocket.regions[0].holeTops![0]).toBeGreaterThanOrEqual(20 - 1e-9);
            expect(pocket.regions[0].holeTops![0]).toBeLessThan(20.5);
            const inside = camGeometry(plate, TOP, { faces: [wall] }, contourOpts);
            expect(inside.regions).toHaveLength(1);
            expect(inside.regions[0].outer).toEqual([]);
            expect(inside.regions[0].holes).toHaveLength(1);
            // The island's round wall: around the island for a contour, the floor around it for a pocket.
            const island = { at: [36, 16, 10] as Vec3, normal: [1, 0, 0] as Vec3 };
            const around = camGeometry(plate, TOP, { faces: [island] }, contourOpts);
            expect(around.problems).toEqual([]);
            expect(around.regions).toHaveLength(1);
            expect(area(around.regions[0].outer)).toBeCloseTo(Math.PI * 9, 0);
            expect(around.regions[0].holes).toEqual([]);
            const floor = camGeometry(plate, TOP, { faces: [island] }, { ...contourOpts, pocket: true });
            expect(floor.regions).toHaveLength(1);
            expect(floor.regions[0].holes).toHaveLength(1);
            // The floor picked for a contour: inside its walls, around its island; no holes are made of round walls.
            const whole = camGeometry(plate, TOP, { faces: [FLOOR, THROUGH] }, contourOpts);
            expect(whole.holes).toEqual([]);
            expect(whole.regions.filter((r) => r.z > 11 && r.outer.length === 0)).toHaveLength(1);
            expect(whole.regions.filter((r) => r.z > 11 && r.outer.length > 0 && Math.abs(area(r.outer) - Math.PI * 9) < 0.5)).toHaveLength(1);
        }, SLOW);

        it('runs the tool outside a side wall and inside a bore picked at the foot of an underside', () => {
            // The plate's outer wall and its 10 mm through hole stand on its underside (y 0), which faces away from the tool.
            const side = camGeometry(plate, TOP, { faces: [{ at: [50, 10, 0], normal: [1, 0, 0] }] }, contourOpts);
            expect(side.problems).toEqual([]);
            expect(side.regions).toHaveLength(1);
            expect(side.regions[0].z).toBeCloseTo(0, 9);
            expect(area(side.regions[0].outer)).toBeCloseTo(6000, 6);
            expect(side.regions[0].holes).toEqual([]);
            const bottomEdge = camGeometry(plate, TOP, { faces: [], edges: [[0, 0, 30]] }, contourOpts);
            expect(area(bottomEdge.regions[0].outer)).toBeCloseTo(6000, 6);
            const bore = camGeometry(plate, TOP, { faces: [THROUGH] }, contourOpts);
            expect(bore.problems).toEqual([]);
            expect(bore.regions).toHaveLength(1);
            expect(bore.regions[0].outer).toEqual([]);
            expect(bore.regions[0].holes).toHaveLength(1);
            expect(area(bore.regions[0].holes[0])).toBeCloseTo(-Math.PI * 25, 0);
        }, SLOW);

        it('reads a rim with a chamfer beside it, and the wall above it, as an outline at that height', () => {
            // A ring: radius 10 outside, 4 inside, y 0..10, every edge chamfered by 1.
            const ring = cylY(10, 0, 0, 0, 10).cut(cylY(4, 0, 0, -1, 11)).chamfer(1);
            const radius = (loop: P2[]) => Math.max(...loop.map((q) => Math.hypot(q[0], q[1])));
            const rim = camGeometry(ring, TOP, { faces: [], edges: [[10, 9, 0]] }, contourOpts);
            expect(rim.problems).toEqual([]);
            expect(rim.regions).toHaveLength(1);
            expect(rim.regions[0].z).toBeCloseTo(9, 6);
            expect(rim.regions[0].holes).toEqual([]);
            expect(radius(rim.regions[0].outer)).toBeCloseTo(10, 4);
            // The outer wall stands for the rim at its foot.
            const wall = camGeometry(ring, TOP, { faces: [{ at: [10, 5, 0], normal: [1, 0, 0] }] }, contourOpts);
            expect(wall.problems).toEqual([]);
            expect(wall.regions[0].z).toBeCloseTo(1, 6);
            expect(radius(wall.regions[0].outer)).toBeCloseTo(10, 4);
            // The chamfer above the wall: the outline at its lower rim.
            const chamfer = camGeometry(ring, TOP, { faces: [{ at: [9.5, 9.5, 0], normal: [0.7071, 0.7071, 0] }] }, contourOpts);
            expect(chamfer.problems).toEqual([]);
            expect(chamfer.regions[0].z).toBeCloseTo(9, 6);
            expect(radius(chamfer.regions[0].outer)).toBeCloseTo(10, 4);
            // The bore's rim: the tool runs inside it; for a pocket it is the opening to clear.
            const bore = camGeometry(ring, TOP, { faces: [], edges: [[4, 9, 0]] }, contourOpts);
            expect(bore.problems).toEqual([]);
            expect(bore.regions[0].outer).toEqual([]);
            expect(radius(bore.regions[0].holes[0])).toBeCloseTo(4, 4);
            const pocket = camGeometry(ring, TOP, { faces: [], edges: [[4, 9, 0]] }, { ...contourOpts, pocket: true });
            expect(pocket.problems).toEqual([]);
            expect(radius(pocket.regions[0].outer)).toBeCloseTo(4, 4);
            expect(camGeometry(ring, TOP, { faces: [], edges: [[10, 9, 0]] }, { ...contourOpts, pocket: true }).problems)
                .toEqual(['Edge 1 does not close an opening the tool can clear from above']);
        }, SLOW);

        it('gives picked edges as runs of points for tracing, joined where they meet', () => {
            // Two neighbouring top edges of the plate (they meet at the corner x 50, z 30) and a bottom edge alone.
            const got = camGeometry(plate, TOP, { faces: [], edges: [[0, 20, 30], [50, 20, 0], [0, 0, 30]] }, { ...contourOpts, chains: true });
            expect(got.problems).toEqual([]);
            expect(got.regions).toEqual([]);
            expect(got.chains).toHaveLength(2);
            const [joined, alone] = got.chains!;
            expect(joined.closed).toBe(false);
            expect(joined.points.length).toBeGreaterThanOrEqual(3);
            // From one free end to the other, through the corner, all at the top (machining z 20).
            const ends = [joined.points[0], joined.points[joined.points.length - 1]].map((q) => `${q[0].toFixed(3)},${q[1].toFixed(3)}`).sort();
            expect(ends).toEqual(['-50.000,-30.000', '50.000,30.000']);
            expect(joined.points.every((q) => Math.abs(q[2] - 20) < 1e-9)).toBe(true);
            expect(alone.points).toHaveLength(2);
            // A hole's rim is a closed run.
            const rim = camGeometry(plate, TOP, { faces: [], edges: [[-30, 20, 5]] }, { ...contourOpts, chains: true });
            expect(rim.chains![0].closed).toBe(true);
            expect(camGeometry(plate, TOP, { faces: [TOP_FACE] }, { ...contourOpts, chains: true }).problems).toEqual(['Tracing follows edges: take the faces out of the selection']);
        }, SLOW);

        it('gives an opening\'s rim as a hole alone (contour) or as the area to clear (pocket)', () => {
            const contour = camGeometry(plate, TOP, { faces: [], edges: [[33, 20, -5]] }, opts);
            expect(contour.problems).toEqual([]);
            expect(contour.regions).toHaveLength(1);
            const inside: PlanarRegion = contour.regions[0];
            expect(inside.z).toBeCloseTo(20, 9);
            expect(inside.outer).toEqual([]);
            expect(inside.holes).toHaveLength(1);
            expect(area(inside.holes[0])).toBeCloseTo(-(26 * 30 - (4 - Math.PI) * 16), 0);
            for (const p of inside.holes[0]) {
                expect(pocketOff(p)).toBeLessThan(1e-6);
            }
            // A pocket from its top rim: down the wall to the floor, with the island.
            const pocket = camGeometry(plate, TOP, { faces: [], edges: [[33, 20, -5], [46, 20, 10]] }, { ...contourOpts, pocket: true });
            expect(pocket.regions).toHaveLength(1);
            expect(pocket.regions[0].z).toBeCloseTo(12, 9);
            expect(area(pocket.regions[0].outer)).toBeCloseTo(26 * 30 - (4 - Math.PI) * 16, 0);
            expect(pocket.regions[0].holes).toHaveLength(1);
            // A hole's rim in a floor that is pocketed is no pocket of its own, whichever was picked first.
            for (const edges of [[[33, 12, -5], [-25, 20, 0]], [[-25, 20, 0], [33, 12, -5]]] as Vec3[][]) {
                const both = camGeometry(plate, TOP, { faces: [TOP_FACE], edges }, { ...contourOpts, pocket: true });
                expect(both.problems).toEqual([]);
                expect(both.regions.map((r) => Math.round(r.z)).sort()).toEqual([12, 20]);
            }
            // The rim of a through hole has no floor below: the opening itself, at the rim.
            const open = camGeometry(plate, TOP, { faces: [], edges: [[-25, 20, 0]] }, { ...contourOpts, pocket: true });
            expect(open.regions).toHaveLength(1);
            expect(open.regions[0].z).toBeCloseTo(20, 9);
            expect(area(open.regions[0].outer)).toBeCloseTo(Math.PI * 25, 0);
        }, SLOW);
    });

    it('gives the machining boundary as the shadow of picked faces seen along the tool, and the loops of picked edges', () => {
        const boundary = { ...contourOpts, boundary: true };
        // The pocket floor: its outline with the island's foot as a hole.
        const floor = camGeometry(plate, TOP, { faces: [FLOOR] }, boundary);
        expect(floor.problems).toEqual([]);
        expect(floor.shadows).toHaveLength(1);
        const [sh] = floor.shadows!;
        expect(area(sh.outer)).toBeCloseTo(26 * 30 - (4 - Math.PI) * 16, 0);
        expect(sh.holes).toHaveLength(1);
        expect(Math.abs(area(sh.holes[0]))).toBeCloseTo(Math.PI * 9, 0);
        for (const p of sh.outer) {
            expect(pocketOff(p)).toBeLessThanOrEqual(TOL + 1e-6);
        }
        // A round bar lying across the tool: what it covers is a rectangle as wide as the bar.
        const bar = makeCylinder(5, 20, [0, 10, 0], [1, 0, 0]);
        const round = camGeometry(bar, TOP, { faces: [{ at: [10, 15, 0], normal: [0, 1, 0] }] }, boundary);
        expect(round.problems).toEqual([]);
        expect(round.shadows).toHaveLength(1);
        expect(area(round.shadows![0].outer)).toBeCloseTo(20 * 10, 0);
        for (const p of round.shadows![0].outer) {
            expect(p[0]).toBeGreaterThan(-1e-6);
            expect(p[0]).toBeLessThan(20 + 1e-6);
            expect(Math.abs(p[1])).toBeLessThanOrEqual(5 + 1e-6);
        }
        // A wall along the tool has no area seen along it; a lost pick is said.
        const wall = camGeometry(plate, TOP, { faces: [{ at: [50, 10, 0], normal: [1, 0, 0] }, { at: [500, 500, 500] }] }, boundary);
        expect(wall.problems).toEqual(['Face 1 stands along the tool: seen along it, it has no area', 'Face 2 was not found on the model (it may have changed)']);
        // The four edges round the top: one closed loop in machine coordinates.
        const rim = camGeometry(plate, TOP, { faces: [], edges: [[0, 20, 30], [50, 20, 0], [0, 20, -30], [-50, 20, 0]] }, boundary);
        expect(rim.problems).toEqual([]);
        expect(rim.chains).toHaveLength(1);
        expect(rim.chains![0].closed).toBe(true);
        expect(Math.abs(area(rim.chains![0].points.map((q): P2 => [q[0], q[1]])))).toBeCloseTo(100 * 60, 6);
        rim.chains![0].points.forEach((q) => expect(q[2]).toBeCloseTo(20, 9));
    }, SLOW);
});
