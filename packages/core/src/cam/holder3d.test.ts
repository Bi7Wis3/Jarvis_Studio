import { describe, expect, it } from 'vitest';
import type { Vec3 } from './job';
import { holderGuard, newShaftHolder, stickOutNeeded, trimPass } from './holder3d';
import { flatMill, jobFor, prismShape, surfaceOf } from './shapes3d.fixtures';
import type { CamTool } from './tools';

// A block 30 mm tall standing on x >= 0 (y from -20 to 20); the tool comes beside its face from x < 0.
const block = prismShape([{ x0: 0, y0: -20, x1: 20, y1: 20, top: 30 }], 0);
const surface = surfaceOf(block, jobFor(block), 0.5);

/** A 6 mm flat end mill: flutes 20, shoulder 25, shaft 6 mm wide up to 30 mm, a holder 20 mm wide above that. */
const tool = (holder = true): CamTool => {
    const t = flatMill(6);
    t.body = { ...t.body, 'flute-length': 20, 'shoulder-length': 25, 'shaft-diameter': 6, 'body-length': 30 };
    t.holder = holder ? { description: 'test', sections: [{ diameter: 20, length: 0 }, { diameter: 20, length: 40 }] } : null;
    return t;
};

/** Distance between an upright cylinder (radius r, foot at height f, axis d from the face x = 0) and the block. */
const gap = (d: number, r: number, f: number): number => {
    const g = d - r;
    const v = f - 30;
    return g > 0 && v > 0 ? Math.hypot(g, v) : g > 0 ? g : Math.max(v, 0);
};

/** The analytic extra stick-out for the holder (radius 10, foot 30 above the tip, clearance c) with the tip at (-d, 0, z). */
const reach = (d: number, z: number, c: number): number => {
    const g = d - 10;
    if (g >= c) {
        return 0;
    }
    return Math.max(0, (g > 0 ? Math.sqrt(c * c - g * g) : c) - z);
};

describe('holder3d', () => {
    const s = { ...newShaftHolder(), shaftClearance: 1, holderClearance: 5 };
    const guard = holderGuard(tool(), s, surface)!;

    it('keeps the shaft and holder their clearance from the part, as worked out by hand', () => {
        expect(guard).not.toBeNull();
        for (const d of [3, 3.5, 3.999, 4.001, 5, 9, 10, 12, 14.9, 15.1, 20, 40]) {
            for (const z of [-2, 0, 0.5, 2, 4.5, 6, 10]) {
                const p: Vec3 = [-d, 0, z];
                const shaftOk = gap(d, 3, z + 25) >= 1 - 1e-6;
                const holderOk = gap(d, 10, z + 30) >= 5 - 1e-6;
                // Only where the hand answer is not right at the limit.
                if (Math.abs(gap(d, 3, z + 25) - 1) > 1e-6) {
                    expect(guard.shaftClear(p), `shaft at d ${d} z ${z}`).toBe(shaftOk);
                }
                if (Math.abs(gap(d, 10, z + 30) - 5) > 1e-6 && Math.abs(gap(d, 3, z + 25) - 1) > 1e-6) {
                    expect(guard.clear(p), `all at d ${d} z ${z}`).toBe(shaftOk && holderOk);
                }
            }
        }
    });

    it('says how much further out of the holder the tool must stand', () => {
        for (const d of [4, 8, 10, 11, 12, 13.5, 14.99, 15, 20]) {
            for (const z of [0, 1, 3, 7]) {
                expect(guard.holderReach([-d, 0, z]), `d ${d} z ${z}`).toBeCloseTo(reach(d, z, 5), 6);
            }
        }
        const path: Vec3[] = [[-20, 0, 0], [-12, 0, 0]];
        expect(stickOutNeeded([path], guard, 0.05)).toBeCloseTo(reach(12, 0, 5), 6);
        expect(stickOutNeeded([[[-30, 0, 0], [-20, 0, 0]]], guard, 0.05)).toBe(0);
    });

    it('trims the pieces of a pass where the holder comes too near, cut where it stops being clear', () => {
        const fine = 1e-4;
        const pass: Vec3[] = [[-30, 0, 0], [-1, 0, 0]];
        const pieces = trimPass(pass, guard.clear, 0.2, fine);
        expect(pieces).toHaveLength(1);
        const kept = pieces[0];
        expect(kept[0]).toEqual([-30, 0, 0]);
        // At z 0 the holder (radius 10, foot at 30) keeps 5 mm from the block's top edge from 15 mm off the face.
        const end = kept[kept.length - 1];
        expect(end[0]).toBeLessThanOrEqual(-15 + 1e-9);
        expect(end[0]).toBeGreaterThan(-15 - fine - 1e-9);
        for (let i = 1; i < kept.length; i++) {
            for (let t = 0; t <= 1; t += 1 / 64) {
                const a = kept[i - 1];
                const b = kept[i];
                expect(guard.clear([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])).toBe(true);
            }
        }
        // Lifted 4 mm the holder's grown edge clears the block's top edge from 13 mm off the face (3-4-5).
        const high = trimPass([[-30, 0, 4], [-1, 0, 4]], guard.clear, 0.2, fine);
        expect(high).toHaveLength(1);
        expect(high[0][high[0].length - 1][0]).toBeLessThanOrEqual(-13 + 1e-9);
        expect(high[0][high[0].length - 1][0]).toBeGreaterThan(-13 - fine - 1e-9);
    });

    it('joins up a closed pass cut open across its start', () => {
        const ring: Vec3[] = [[-30, 0, 0], [-1, 0, 0], [-1, 5, 0], [-30, 5, 0], [-30, 0, 0]];
        const pieces = trimPass(ring, guard.clear, 0.2, 1e-4);
        expect(pieces).toHaveLength(1);
        expect(pieces[0][0][1]).toBe(5);
        expect(pieces[0][0][0]).toBeLessThanOrEqual(-15 + 1e-9);
        expect(pieces[0][pieces[0].length - 1][1]).toBe(0);
        expect(trimPass(ring, () => false, 0.2, 1e-4)).toEqual([]);
        expect(trimPass(ring, () => true, 0.2, 1e-4)).toEqual([ring]);
    });

    it('is off when disabled or when there is nothing to check, and refuses a clearance below 0', () => {
        expect(holderGuard(tool(), null, surface)).toBeNull();
        expect(holderGuard(tool(), { ...s, mode: 'disabled' }, surface)).toBeNull();
        expect(holderGuard(tool(false), { ...s, useShaft: false }, surface)).toBeNull();
        const noBody = tool(false);
        noBody.body = { ...noBody.body, 'body-length': 0 };
        expect(holderGuard(noBody, s, surface)).toBeNull();
        // The shaft alone, as wide as the cutter, is checked.
        expect(holderGuard(tool(false), s, surface)!.shaftClear([-3, 0, 0])).toBe(false);
        expect(holderGuard(tool(false), s, surface)!.holderReach([-3, 0, 0])).toBe(0);
        expect(() => holderGuard(tool(), { ...s, holderClearance: -1 }, surface)).toThrow('holder clearance');
    });
});
