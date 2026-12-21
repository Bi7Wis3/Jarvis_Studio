import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { openingSide } from './sketchOpeningSide';

const v = (x: number, y: number, z: number) => new Vector3(x, y, z).normalize();

describe('the side a sketch is opened from', () => {
    it('faces an upright plane from the side the view is on', () => {
        // Front plane (normal +Z): a view looking toward -Z is in front of it, one looking toward +Z behind it.
        expect(openingSide(v(0, 0, 1), v(0.3, -0.2, -1), v(0, 1, 0))).toEqual([1, 0]);
        expect(openingSide(v(0, 0, 1), v(0.3, -0.2, 1), v(0, 1, 0))).toEqual([-1, 0]);
    });
    it('keeps screen up on a level plane where the view was heading', () => {
        // Top plane from above: heading -Z keeps -Z up (tilt +Z), heading +Z keeps +Z up.
        expect(openingSide(v(0, 1, 0), v(0, -0.5, -1), v(0, 1, -0.5))).toEqual([1, 0.002]);
        expect(openingSide(v(0, 1, 0), v(0, -0.5, 1), v(0, 1, 0.5))).toEqual([1, -0.002]);
        // From below, looking up while heading -Z: screen up will be +Z.
        expect(openingSide(v(0, 1, 0), v(0, 0.5, -1), v(0, 1, 0.5))).toEqual([-1, -0.002]);
        // Straight down already: screen up decides.
        expect(openingSide(v(0, 1, 0), v(0, -1, 0), v(0, 0, 1))).toEqual([1, -0.002]);
        // Heading along X: sketch +v up.
        expect(openingSide(v(0, 1, 0), v(1, -0.5, 0), v(0.5, 1, 0))).toEqual([1, 0.002]);
    });
});
