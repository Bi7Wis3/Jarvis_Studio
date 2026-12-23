import { describe, expect, it } from 'vitest';
import {
    arrangeFootprints, arrangePlate, checkPlate, footprintHull, freeSpot, hullsOverlap, IDENTITY, layOnFace, placedBox, placedHull, placementOf,
    placePlate, PlateError, quatFromAngles, quatRotate, quatToAngles, threeMfTransform, turnedExtent, turnOnBed, type BedVolume, type Quat,
} from './plate';
import { printJobProblem, newPrintJob } from './job';

/** The corners of a box from `min` to `max`. */
const box = (min: number[], max: number[]) => {
    const out: number[] = [];
    for (const x of [min[0], max[0]]) {
        for (const y of [min[1], max[1]]) {
            for (const z of [min[2], max[2]]) {
                out.push(x, y, z);
            }
        }
    }
    return new Float32Array(out);
};

// A wedge 30 long (X), 20 deep (Y), 10 high at X = 0 sloping down to nothing at X = 30.
const WEDGE = new Float32Array([0, 0, 0, 30, 0, 0, 0, 20, 0, 30, 20, 0, 0, 0, 10, 0, 20, 10]);
// Its slanted face's outward normal: up and towards +X.
const SLOPE = [10 / Math.hypot(10, 30), 0, 30 / Math.hypot(10, 30)];

const BED: BedVolume = { origin: [0, 0], size: [200, 200, 150] };
const near = (a: number[], b: number[], digits = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));

describe('turns on the plate', () => {
    it('go to angles and back, about the bed\'s fixed X, then Y, then Z', () => {
        for (const angles of [[0, 0, 0], [90, 0, 0], [0, 45, 0], [10, -20, 135], [-170, 80, -5]]) {
            near(quatToAngles(quatFromAngles(angles)), angles, 9);
        }
        // 90 about Z takes X to Y; 90 about X takes Y to Z.
        near(quatRotate(quatFromAngles([0, 0, 90]), [1, 0, 0]), [0, 1, 0]);
        near(quatRotate(quatFromAngles([90, 0, 0]), [0, 1, 0]), [0, 0, 1]);
        // Angles X then Z: X first.
        near(quatRotate(quatFromAngles([90, 0, 90]), [0, 1, 0]), [0, 0, 1]);
        near(quatRotate(quatFromAngles([90, 0, 90]), [0, 0, 1]), [1, 0, 0]);
        // Of the two sets of angles for a turn, the smaller.
        near(quatToAngles(quatFromAngles([180, 33.69, 180])), [0, 146.31, 0], 9);
        near(quatToAngles(quatFromAngles([0, 120, 0])), [0, 120, 0], 9);
        expect(quatToAngles(quatFromAngles([0, 90, 30]))).toEqual([0, 90, 30].map((v, i) => i === 2 ? expect.closeTo(v, 9) : v));
    });

    it('add on the bed\'s axes, after the turn there is', () => {
        const q = turnOnBed(turnOnBed(IDENTITY, 0, 90), 2, 90);
        near(quatRotate(q, [0, 1, 0]), [0, 0, 1]);
        near(quatRotate(q, [1, 0, 0]), [0, 1, 0]);
        // Four quarter turns are none.
        let r: Quat = [...IDENTITY];
        for (let i = 0; i < 4; i++) {
            r = turnOnBed(r, 1, 90);
        }
        near(r, IDENTITY);
    });

    it('lay a face down on the bed', () => {
        const q = layOnFace(IDENTITY, SLOPE);
        near(quatRotate(q, SLOPE), [0, 0, -1]);
        // The slope's three... four corners are now the lowest points, all at one height.
        const turned = turnedExtent(WEDGE, q);
        const z = (i: number) => quatRotate(q, [WEDGE[3 * i], WEDGE[3 * i + 1], WEDGE[3 * i + 2]])[2];
        for (const corner of [1, 3, 4, 5]) {
            expect(z(corner)).toBeCloseTo(turned.min[2], 6);
        }
        // Already down: nothing changes; facing straight up: half a turn.
        near(layOnFace(IDENTITY, [0, 0, -1]), IDENTITY);
        near(quatRotate(layOnFace(IDENTITY, [0, 0, 1]), [0, 0, 1]), [0, 0, -1]);
        // From a turn already made, the face still ends down.
        const turnedFirst = quatFromAngles([30, 40, 50]);
        near(quatRotate(layOnFace(turnedFirst, SLOPE), SLOPE), [0, 0, -1]);
    });
});

describe('placing a part', () => {
    it('turns its footprint and drops it on the bed', () => {
        const block = box([-20, -5, -10], [20, 5, 10]);
        const turned = turnedExtent(block, quatFromAngles([0, 0, 90]));
        near(turned.min, [-5, -20, -10]);
        near(turned.max, [5, 20, 10]);
        const placement = placementOf(turned, { x: 100, y: 50, rotation: quatFromAngles([0, 0, 90]) });
        near(placement.translation, [100, 50, 10]);
        expect(placementOf(turned, { x: 100, y: 50, rotation: IDENTITY, lift: 5 }).translation[2]).toBeCloseTo(15);
        near(placedBox(turned, { x: 100, y: 50, rotation: IDENTITY, lift: 2 }).min, [95, 30, 2]);
        near(placedBox(turned, { x: 100, y: 50, rotation: IDENTITY, lift: 2 }).max, [105, 70, 22]);
        // A part not centred on its own origin is moved by its footprint's middle.
        const off = turnedExtent(box([40, 0, 5], [60, 10, 25]), IDENTITY);
        near(placementOf(off, { x: 0, y: 0, rotation: IDENTITY }).translation, [-50, -5, -5]);
    });

    it('writes the 3MF item transform with row vectors', () => {
        const q = quatFromAngles([0, 0, 90]);
        const t = threeMfTransform(placementOf(turnedExtent(box([0, 0, 0], [10, 10, 10]), q), { x: 200, y: 200, rotation: q }));
        near(t, [0, 1, 0, -1, 0, 0, 0, 0, 1, 205, 195, 0]);
        // A point p goes to p * M: (10, 0, 0) to (205, 205, 0), the turned corner.
        const p = [10, 0, 0];
        near([0, 1, 2].map((c) => p[0] * t[c] + p[1] * t[3 + c] + p[2] * t[6 + c] + t[9 + c]), [205, 205, 0]);
    });

    it('outlines the footprint seen from above', () => {
        const hull = footprintHull(box([-10, -10, 0], [10, 10, 5]), quatFromAngles([0, 0, 45]));
        expect(hull).toHaveLength(4);
        expect(Math.max(...hull.map((p) => p[0]))).toBeCloseTo(10 * Math.SQRT2, 5);
        expect(footprintHull(WEDGE, IDENTITY)).toHaveLength(4);
    });
});

describe('plate checks', () => {
    const square = (x: number, y: number, half: number, h = 10) => ({ box: { min: [x - half, y - half, 0], max: [x + half, y + half, h] } as never });

    it('find copies off the bed, too tall, or overlapping', () => {
        const check = checkPlate([square(50, 50, 10), square(55, 50, 10), square(195, 100, 10), square(100, 150, 10, 160), square(120, 150, 10)], BED);
        expect(check.outside).toEqual([2]);
        expect(check.tooTall).toEqual([3]);
        // Touching (100..110 and 110..130) is not overlapping.
        expect(check.overlaps).toEqual([[0, 1]]);
        // A bed not at 0, 0.
        expect(checkPlate([square(-90, 0, 10)], { origin: [-100, -100], size: [200, 200, 100] }).outside).toEqual([]);
    });

    it('go by the outline, not the box, for turned parts', () => {
        const diamond = (x: number, y: number) => {
            const q = quatFromAngles([0, 0, 45]);
            const points = box([-10, -10, 0], [10, 10, 5]);
            const turned = turnedExtent(points, q);
            const at = { x, y, rotation: q };
            return { box: placedBox(turned, at), hull: placedHull(footprintHull(points, q), turned, at) };
        };
        // Corner to corner on a diagonal: the boxes (28.28 wide) overlap, the diamonds' faces are 11 mm apart.
        expect(checkPlate([diamond(50, 50), diamond(72, 72)], BED).overlaps).toEqual([]);
        expect(checkPlate([diamond(50, 50), diamond(60, 60)], BED).overlaps).toEqual([[0, 1]]);
        expect(hullsOverlap([[0, 0], [1, 0], [0, 1]], [[2, 2], [3, 2], [2, 3]])).toBe(false);
    });
});

describe('arranging the plate', () => {
    const footprints = (sizes: [number, number][]) => sizes.map((size, i) => ({ name: `Part ${i + 1}`, size }));

    it('puts them in rows around the bed\'s middle, the largest first, apart by the gap', () => {
        const sizes: [number, number][] = [[20, 20], [60, 40], [20, 20], [30, 10]];
        const spots = arrangeFootprints(footprints(sizes), BED, 6);
        expect(arrangeFootprints(footprints(sizes), BED, 6)).toEqual(spots);
        const boxes = spots.map(([x, y], i) => ({ min: [x - sizes[i][0] / 2, y - sizes[i][1] / 2], max: [x + sizes[i][0] / 2, y + sizes[i][1] / 2] }));
        for (let i = 0; i < boxes.length; i++) {
            expect(boxes[i].min.every((v) => v >= 0) && boxes[i].max.every((v) => v <= 200)).toBe(true);
            for (let j = i + 1; j < boxes.length; j++) {
                const a = boxes[i];
                const b = boxes[j];
                const apart = Math.max(b.min[0] - a.max[0], a.min[0] - b.max[0], b.min[1] - a.max[1], a.min[1] - b.max[1]);
                expect(apart).toBeGreaterThanOrEqual(6 - 1e-9);
            }
        }
        // Around the middle.
        const lo = [Math.min(...boxes.map((b) => b.min[0])), Math.min(...boxes.map((b) => b.min[1]))];
        const hi = [Math.max(...boxes.map((b) => b.max[0])), Math.max(...boxes.map((b) => b.max[1]))];
        expect((lo[0] + hi[0]) / 2).toBeCloseTo(100, 0);
        expect((lo[1] + hi[1]) / 2).toBeCloseTo(100, 0);
        // The largest is in the first row (at the back).
        expect(spots[1][1]).toBe(Math.max(...spots.map((s) => s[1])));
    });

    it('refuses plainly what cannot fit', () => {
        expect(() => arrangeFootprints(footprints([[250, 10]]), BED)).toThrow(PlateError);
        expect(() => arrangeFootprints(footprints([[250, 10]]), BED)).toThrow('"Part 1" (250 x 10 mm) is larger than the bed (200 x 200 mm), even turned as it is');
        expect(() => arrangeFootprints(footprints(Array(20).fill([60, 60])), BED, 6)).toThrow('The parts do not fit on the bed with 6 mm between them: take some off the plate or make the gap smaller');
        // Nine 60 mm squares fit with 6 mm gaps (3 x 60 + 2 x 6 = 192).
        expect(arrangeFootprints(footprints(Array(9).fill([60, 60])), BED, 6)).toHaveLength(9);
    });

    it('finds a free place beside those there', () => {
        const taken = [{ min: [90, 90, 0], max: [110, 110, 10] }];
        const [x, y] = freeSpot(taken, [20, 20], BED, 6);
        expect(Math.hypot(x - 100, y - 100)).toBeCloseTo(26, 5);
        expect(freeSpot([], [20, 20], BED)).toEqual([100, 100]);
        // A full bed: its middle.
        expect(freeSpot([{ min: [0, 0], max: [200, 200] }], [20, 20], BED)).toEqual([100, 100]);
    });

    it('places the copies that have no place yet', () => {
        const extents: Record<string, Float32Array> = { a: box([0, 0, 0], [20, 20, 10]), b: box([-30, -10, -5], [30, 10, 5]) };
        const extentOf = (id: string, q: Quat) => turnedExtent(extents[id], q);
        // An old job: every copy arranged.
        const old = placePlate([{ partId: 'a', copies: 2 }, { partId: 'b', copies: 1 }], extentOf, BED);
        expect(old.map((i) => i.instances.length)).toEqual([2, 1]);
        expect(checkPlate(old.flatMap((item) => item.instances.map((i) => ({ box: placedBox(extentOf(item.partId, i.rotation), i) }))), BED))
            .toEqual({ outside: [], tooTall: [], overlaps: [] });
        // One more copy: beside the others, turned like the last copy.
        const turned = { ...old[0], instances: [old[0].instances[0], { ...old[0].instances[1], rotation: quatFromAngles([0, 0, 30]) }], copies: 3 };
        const more = placePlate([turned, old[1]], extentOf, BED);
        expect(more[0].instances.slice(0, 2)).toEqual(turned.instances);
        near(more[0].instances[2].rotation, quatFromAngles([0, 0, 30]));
        const all = more.flatMap((item) => item.instances.map((i) => ({ box: placedBox(extentOf(item.partId, i.rotation), i) })));
        expect(checkPlate(all, BED).overlaps).toEqual([]);
        // Fewer copies: the last ones go.
        expect(placePlate([{ ...more[0], copies: 1 }], extentOf, BED)[0].instances).toEqual([more[0].instances[0]]);
        // A part whose mesh is not known yet stays unplaced.
        expect(placePlate([{ partId: 'x', copies: 1 }], () => null, BED)[0].instances).toEqual([]);
        // Arrange keeps turns and lifts, and moves everything.
        const lifted = [{ partId: 'a', copies: 1, instances: [{ x: 5, y: 5, rotation: quatFromAngles([0, 0, 45]), lift: 3 }] }];
        const arranged = arrangePlate(lifted, extentOf, BED);
        expect(arranged[0].instances[0]).toMatchObject({ x: 100, y: 100, lift: 3 });
        near(arranged[0].instances[0].rotation, quatFromAngles([0, 0, 45]));
    });

    it('are checked as part of the job', () => {
        const job = newPrintJob();
        job.plate = [{ partId: 'a', copies: 1, instances: [{ x: 1, y: 2, rotation: [0, 0, 0, 1] }] }];
        expect(printJobProblem(job)).toBeNull();
        job.plate[0].instances!.push({ x: 1, y: 2, rotation: [0, 0, 0, 1] });
        expect(printJobProblem(job)).toMatch(/more placed copies/);
        job.plate[0].instances = [{ x: 1, y: 2, rotation: [0, 0, 0, 2] }];
        expect(printJobProblem(job)).toMatch(/unit quaternion/);
        job.plate[0].instances = [{ x: 1, y: 2, rotation: [0, 0, 0, 1], lift: -1 }];
        expect(printJobProblem(job)).toMatch(/lifted less than 0/);
    });
});
