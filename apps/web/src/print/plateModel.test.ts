import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { quatFromAngles, turnedExtent, type BedVolume, type PlateItem, type Quat } from '@jarvis/core/print';
import {
    angleBetween, bedMatrix, bedToView, checkShown, copyStates, extentCache, instanceList, keptSelection, plateBlocker, plateDiffers, plateStatus,
    rayOnBed, shownPlacements, snapMove, snapTurn, viewToBed, withCopiesPlaced, withCopy, withInstance, withoutInstance, zUp,
} from './plateModel';
import { gcodeToScene } from './printModel';

const BED: BedVolume = { origin: [0, 0], size: [200, 200, 150] };
const CUBE = new Float32Array([0, 0, 0, 20, 0, 0, 0, 20, 0, 20, 20, 0, 0, 0, 20, 20, 0, 20, 0, 20, 20, 20, 20, 20]);
const shapes = { a: { points: CUBE }, b: { points: CUBE } };
const extentOf = (id: string, q: Quat) => (id in shapes ? turnedExtent(CUBE, q) : null);
const nameOf = (id: string) => (id === 'a' ? 'Block' : 'Peg');
const I: Quat = [0, 0, 0, 1];

describe('bed and view', () => {
    it('meet as the layer preview has them: bed middle at the origin, bed Z up, bed Y away from the front', () => {
        const centre = [200, 200];
        for (const p of [[0, 0, 0], [400, 10, 5], [123.4567, 300.0001, 42]]) {
            expect(bedToView(p, centre)).toEqual(gcodeToScene(p[0], p[1], p[2], [200, 200]));
            expect(viewToBed(bedToView(p, centre), centre).map((v) => Number(v.toFixed(9)))).toEqual(p);
            // The matrix the plate group wears does the same.
            const v = new Vector3(...p).applyMatrix4(new Matrix4().fromArray(bedMatrix(centre)));
            v.toArray().forEach((c, i) => expect(c).toBeCloseTo(bedToView(p, centre)[i], 9));
        }
        // Not a mirror: bed X, Y, Z stay a right-handed set in the view.
        const m = new Matrix4().fromArray(bedMatrix(centre));
        expect(m.determinant()).toBeCloseTo(1, 9);
    });

    it('turns a part\'s Y-up mesh Z up as it is printed', () => {
        // The app's up (Y) is the printer's up (Z); the app's front (+Z) is the bed's front (-Y).
        expect([...zUp([1, 2, 3])]).toEqual([1, -3, 2]);
    });

    it('finds where the pointer meets the bed', () => {
        // Straight down onto the bed's middle, from 100 mm up.
        expect(rayOnBed([0, 100, 0], [0, -1, 0], [200, 200])).toEqual([200, 200]);
        // Towards the back of the bed (view -Z) is bed +Y.
        const p = rayOnBed([0, 100, 0], [0, -1, -1], [200, 200])!;
        expect(p[0]).toBeCloseTo(200);
        expect(p[1]).toBeCloseTo(300);
        expect(rayOnBed([0, 100, 0], [0, 1, 0], [200, 200])).toBeNull();
        expect(rayOnBed([0, 100, 0], [1, 0, 0], [200, 200])).toBeNull();
    });
});

describe('dragging on the plate', () => {
    it('snaps to whole millimetres, 10 mm with Shift, free with Alt or Ctrl', () => {
        expect(snapMove([100, 50], [12.34, -0.6])).toEqual([112, 49]);
        expect(snapMove([100.25, 50], [0, 0])).toEqual([100, 50]);
        expect(snapMove([100, 50], [12.34, -6], { coarse: true })).toEqual([110, 40]);
        expect(snapMove([100, 50], [12.345678, -0.6], { free: true })).toEqual([112.3457, 49.4]);
    });

    it('turns in 15° steps, 90° with Shift, free with Alt or Ctrl', () => {
        expect(snapTurn(22)).toBe(15);
        expect(snapTurn(-38)).toBe(-45);
        expect(snapTurn(50, { coarse: true })).toBe(90);
        expect(snapTurn(22.456, { free: true })).toBe(22.46);
        expect(angleBetween([0, 0], [1, 0], [0, 1])).toBeCloseTo(90);
        expect(angleBetween([0, 0], [0, 1], [1, 0])).toBeCloseTo(-90);
        expect(angleBetween([0, 0], [-1, 0.01], [-1, -0.01])).toBeCloseTo(1.146, 2);
    });
});

describe('the copies on the plate', () => {
    const plate: PlateItem[] = [
        { partId: 'a', copies: 2, instances: [{ x: 50, y: 50, rotation: I }, { x: 80, y: 50, rotation: I }] },
        { partId: 'b', copies: 1, instances: [{ x: 120, y: 50, rotation: I }] },
    ];

    it('are listed by name and number, and the selection follows changes', () => {
        expect(instanceList(plate, nameOf).map((r) => [r.key, r.name])).toEqual([['a#0', 'Block 1'], ['a#1', 'Block 2'], ['b#0', 'Peg 1']]);
        const removed = withoutInstance(plate, 'a#1');
        expect(removed.plate[0]).toEqual({ partId: 'a', copies: 1, instances: [plate[0].instances![0]] });
        expect(removed.selected).toBe('a#0');
        expect(keptSelection(removed.plate, 'a#1')).toBeNull();
        expect(keptSelection(removed.plate, 'b#0')).toBe('b#0');
        // The last copy takes its part off the plate.
        expect(withoutInstance(plate, 'b#0')).toEqual({ plate: [plate[0]], selected: null });
        // One more copy is the next number; the server places it.
        expect(withCopy(plate, 'b#0')).toEqual({ plate: [plate[0], { ...plate[1], copies: 2 }], added: 'b#1' });
        expect(withCopiesPlaced(plate, 'a', 1)[0].instances).toHaveLength(1);
    });

    it('change one at a time, a lift of 0 stored as none', () => {
        const moved = withInstance(plate, 'a#1', { x: 90.0001, lift: 3 });
        expect(moved[0].instances![1]).toEqual({ x: 90.0001, y: 50, rotation: I, lift: 3 });
        expect(withInstance(moved, 'a#1', { lift: 0 })[0].instances![1]).toEqual({ x: 90.0001, y: 50, rotation: I });
        expect(moved[0].instances![0]).toBe(plate[0].instances![0]);
        expect(plateDiffers(moved, plate)).toBe(true);
        expect(plateDiffers(plate, JSON.parse(JSON.stringify(plate)))).toBe(false);
    });

    it('take the server\'s places for copies the job has not placed, else work them out', () => {
        const unplaced: PlateItem[] = [{ partId: 'a', copies: 2 }];
        const answered: PlateItem[] = [{ partId: 'a', copies: 2, instances: [{ x: 1, y: 2, rotation: I }, { x: 3, y: 4, rotation: I }] }];
        expect(shownPlacements(unplaced, answered, extentOf, BED)[0].instances).toEqual(answered[0].instances);
        // No answer (the part being edited, before the job exists): arranged here.
        const own = shownPlacements(unplaced, undefined, extentOf, BED)[0].instances!;
        expect(own.map((i) => [i.x, i.y])).toEqual([[87, 100], [113, 100]]);
        // A part whose mesh has not loaded is not shown yet.
        expect(shownPlacements([{ partId: 'z', copies: 1 }], undefined, extentOf, BED)[0].instances).toEqual([]);
    });

    it('say plainly what is wrong, and stop the slice for what cannot print', () => {
        const ok = checkShown(plate, shapes, nameOf, BED, extentOf);
        expect(plateStatus(ok.copies, ok.check)).toBe('3 items on the plate');
        expect(plateBlocker(ok.copies, ok.check)).toBeNull();
        const bad = withInstance(withInstance(withInstance(plate, 'a#1', { x: 195 }), 'b#0', { x: 52, lift: 140 }), 'a#0', { rotation: quatFromAngles([0, 0, 0]) });
        const { copies, check } = checkShown(bad, shapes, nameOf, BED, extentOf);
        expect(plateStatus(copies, check)).toBe('3 items on the plate; outside the bed: Block 2; too tall: Peg 1; overlapping: Block 1 and Peg 1');
        expect(plateBlocker(copies, check)).toBe('Block 2 is outside the bed: move it or press Arrange');
        expect(copyStates(copies, check)).toEqual({ 'a#0': 'overlap', 'a#1': 'bad', 'b#0': 'bad' });
        const tall = checkShown(withInstance(plate, 'b#0', { lift: 140 }), shapes, nameOf, BED, extentOf);
        expect(plateBlocker(tall.copies, tall.check)).toBe('Peg 1 is taller than the printer can print');
        expect(plateStatus(tall.copies.slice(0, 1), { outside: [], tooTall: [], overlaps: [] })).toBe('1 item on the plate');
    });

    it('keep the extents of the turns seen last', () => {
        const cached = extentCache(2);
        const first = cached('a', CUBE, I);
        expect(cached('a', CUBE, [0, 0, 0, 1])).toBe(first);
        expect(cached('a', new Float32Array(0), I)).toEqual({ min: [0, 0, 0], max: [0, 0, 0] });
    });
});
