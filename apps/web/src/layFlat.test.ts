import { Euler, MathUtils, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@jarvis/core';
import { layFlatPlacement } from './layFlat';

const world = (p: { position: Vec3; rotation: Vec3 }, v: Vec3) =>
    new Vector3(...v).applyEuler(new Euler(...(p.rotation.map(MathUtils.degToRad) as Vec3), 'XYZ')).add(new Vector3(...p.position));

describe('layFlatPlacement', () => {
    const part = { position: [12.3456, 40, -7] as Vec3, rotation: [20, -35, 70] as Vec3 };
    const faces: [Vec3, Vec3][] = [[[5, 2, 1], [1, 0, 0]], [[0, 8, 0], [0, 1, 0]], [[0, -3, 2], [0, -1, 0]], [[1, 1, 1], [0.6, 0, 0.8]]];

    it.each(faces)('puts the face through %j with normal %j down on the ground', (point, normal) => {
        const placed = layFlatPlacement(part, point, normal);
        const spot = world(placed, point);
        expect(spot.y).toBeCloseTo(0, 8);
        expect(spot.x).toBeCloseTo(world(part, point).x, 8);
        expect(spot.z).toBeCloseTo(world(part, point).z, 8);
        const out = world(placed, [point[0] + normal[0], point[1] + normal[1], point[2] + normal[2]]).sub(spot);
        expect(out.y).toBeCloseTo(-1, 8);
    });
});
