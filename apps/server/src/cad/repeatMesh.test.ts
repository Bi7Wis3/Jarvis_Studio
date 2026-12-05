import { describe, expect, it } from 'vitest';
import { turnAbout } from './build.js';
import { repeatMesh } from './repeatMesh.js';

const triangle = {
    positions: Float32Array.from([1, 0, 0, 2, 0, 0, 1, 1, 0]), normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: Uint32Array.from([0, 1, 2]), edges: Float32Array.from([1, 0, 0, 2, 0, 0]), triFace: Uint32Array.from([0]), segEdge: Uint32Array.from([0]),
};
const near = (a: ArrayLike<number>, b: number[]) => expect(Array.from(a).map((v) => Math.round(v * 1e5) / 1e5 + 0)).toEqual(b);

describe('a mesh repeated at the copies of a pattern', () => {
    it('shifts and turns the points, turns the normals, and numbers faces and edges on', () => {
        const shift = [1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 5];
        const quarter = turnAbout(90, [0, 0, 0], [1, 0, 0]); // y to z
        const out = repeatMesh(triangle, [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], shift, quarter]);
        near(out.positions.slice(0, 9), [1, 0, 0, 2, 0, 0, 1, 1, 0]);
        near(out.positions.slice(9, 18), [11, 0, 5, 12, 0, 5, 11, 1, 5]);
        near(out.positions.slice(18), [1, 0, 0, 2, 0, 0, 1, 0, 1]);
        near(out.normals.slice(9, 12), [0, 0, 1]);
        near(out.normals.slice(18, 21), [0, -1, 0]);
        near(out.edges.slice(6, 12), [11, 0, 5, 12, 0, 5]);
        expect(Array.from(out.indices)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
        expect(Array.from(out.triFace)).toEqual([0, 1, 2]);
        expect(Array.from(out.segEdge)).toEqual([0, 1, 2]);
    });

    it('turns about an axis that does not pass through the origin', () => {
        // Half a turn about the vertical through (5, 0, 0): (1, 0, 0) goes to (9, 0, 0).
        const m = turnAbout(180, [5, 0, 0], [0, 0, 2]);
        near(repeatMesh(triangle, [m]).positions.slice(0, 3), [9, 0, 0]);
    });
});
