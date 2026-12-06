import { describe, expect, it } from 'vitest';
import { exactDrop, triangleIndex } from './dropExact';
import type { Frame } from './job';
import { ballMill, boxMesh, bullMill, domeMesh, flatMill, wedgeMesh } from './shapes3d.fixtures';
import { profileHeight, toolProfile, type ToolProfile } from './simulate';
import { toolEnd } from './surface3d';

const frame: Frame = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] };
const flat = toolProfile(flatMill(6));
const ball = toolProfile(ballMill(6));
const bull = toolProfile(bullMill(6, 1));
const point: ToolProfile = { kind: 'cone', radius: 3, flat: 0.4, corner: 0, slope: 0.8, tipLength: 2.08, convex: true, fluteLength: 10 };
const hollow: ToolProfile = { kind: 'hollow', radius: 3, flat: 1, corner: 2, slope: 0, tipLength: 2, convex: false, fluteLength: 10 };

const floorBox = boxMesh(-14, -14, -8, 14, 14, -5);

function coneShape(r: number, h: number, n = 96): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
        const a = 2 * Math.PI * i / n;
        const b = 2 * Math.PI * (i + 1) / n;
        out.push(r * Math.cos(a), r * Math.sin(a), -5, r * Math.cos(b), r * Math.sin(b), -5, 0, 0, h - 5);
    }
    return out;
}

const SHAPES: Record<string, number[]> = {
    prism: [...floorBox, ...boxMesh(-6, -4, -5, 5, 7, 2)],
    dome: [...floorBox, ...domeMesh(0.3, -0.2, -5, 7, 16, 64)],
    cone: [...floorBox, ...coneShape(8, 9)],
    chamfer: [...floorBox, ...wedgeMesh(-4, 4, -9, 9, -5, -5, 3)],
    'thin step': [...floorBox, ...boxMesh(0, -14, -5, 14, 14, -4.8)],
};

/** Sampled points of the triangles, none of a triangle further than `spacing` from a sample. */
function samples(tris: number[], spacing: number): Float64Array {
    const out: number[] = [];
    for (let t = 0; t < tris.length; t += 9) {
        const long = Math.max(...[[0, 3], [3, 6], [6, 0]].map(([a, b]) => Math.hypot(...[0, 1, 2].map((k) => tris[t + a + k] - tris[t + b + k]))));
        const n = Math.max(1, Math.ceil(long / spacing));
        for (let i = 0; i <= n; i++) {
            for (let j = 0; j <= n - i; j++) {
                for (let k = 0; k < 3; k++) {
                    out.push(tris[t + k] + (tris[t + 3 + k] - tris[t + k]) * i / n + (tris[t + 6 + k] - tris[t + k]) * j / n);
                }
            }
        }
    }
    return Float64Array.from(out);
}

describe('exact drop-cutter on triangles', { timeout: 300000 }, () => {
    const step = triangleIndex([...boxMesh(-20, -20, -5, 10, 20, 0), ...boxMesh(10, -20, 0, 20, 20, 8)], null, frame);

    it('meets a wall at x = 10 with a 6 mm flat tool exactly at x = 7 and 13', () => {
        const high = triangleIndex(boxMesh(10, -20, 0, 13 - 3, 20, 8), null, frame);
        const wall = triangleIndex(boxMesh(-20, -20, 0, 10, 20, 8), null, frame);
        const at = exactDrop(wall, flat, { floor: -5 });
        expect(at(13 + 1e-9, 0)).toBe(-5);
        expect(at(13 - 1e-9, 0)).toBeCloseTo(8, 9);
        expect(exactDrop(step, flat, { floor: -5 })(7 - 1e-9, 0)).toBeCloseTo(0, 9);
        expect(exactDrop(step, flat, { floor: -5 })(7 + 1e-9, 0)).toBeCloseTo(8, 9);
        expect(exactDrop(wall, flat, { radial: 0.25, floor: -5 })(13.25 + 1e-6, 0)).toBe(-5);
        expect(exactDrop(step, flat, { axial: 0.1, floor: -5 })(-10, 3)).toBeCloseTo(0.1, 9);
        expect(exactDrop(high, flat, { floor: -2 })(40, 40)).toBe(-2);
    });

    it('rounds a ball and a bull nose over an edge as their circles say', () => {
        for (const d of [0.0001, 0.5, 1.7, 2.9]) {
            expect(exactDrop(step, ball, { floor: -5 })(10 - d, 0), `ball ${d}`).toBeCloseTo(Math.max(0, 8 - (3 - Math.sqrt(9 - d * d))), 7);
            expect(exactDrop(step, bull, { floor: -5 })(10 - d, 0), `bull ${d}`).toBeCloseTo(8 - profileHeight(bull, d), 7);
        }
    });

    it('sits on a slope where its own slope matches', () => {
        // Rising 9 over 20 along X.
        const slope = triangleIndex(wedgeMesh(-10, 10, -18, 18, -5, 0, 9), null, frame);
        const m = 9 / 20;
        const z = (x: number) => 4.5 + m * x;
        const at = (p: ToolProfile) => exactDrop(slope, p, { floor: -5 })(1, 0);
        expect(at(ball)).toBeCloseTo(z(1) + 3 * (Math.sqrt(1 + m * m) - 1), 9);
        expect(at(flat)).toBeCloseTo(z(4), 9);
        const r = 2 + m / Math.sqrt(1 + m * m);
        expect(at(bull)).toBeCloseTo(z(1 + r) - profileHeight(bull, r), 9);
    });

    it('is never below densely sampled points, nor above what their spacing allows', () => {
        const spacing = 0.06;
        const cases: [string, ToolProfile, number][] = [
            ['flat', flat, 0], ['ball', ball, 0], ['bull', bull, 0], ['pointed', point, 0], ['hollow', hollow, 0],
            ['flat + stock', flat, 0.3], ['bull + stock', bull, 0.3], ['pointed + stock', point, 0.3], ['hollow + stock', hollow, 0.3],
        ];
        for (const [name, tris] of Object.entries(SHAPES)) {
            const index = triangleIndex(tris, null, frame);
            const cloud = samples(tris, spacing);
            for (const [tool, profile, radial] of cases) {
                const at = exactDrop(index, profile, { radial, floor: -9 });
                const end = toolEnd(profile, radial);
                // The grown pointed and hollow ends there are sampled: a hair of slack.
                const slack = radial > 0 && (profile.kind === 'cone' || profile.kind === 'hollow') ? 2e-3 : 1e-6;
                for (const [x, y] of [[0.13, 0.07], [5.9, 2.2], [-7.3, -5.1], [8.05, 0.4], [2.4, -9.8], [-1.7, 8.3], [11.2, 3.3]]) {
                    let low = -9;
                    let high = -9;
                    for (let i = 0; i < cloud.length; i += 3) {
                        const dx = cloud[i] - x;
                        const dy = cloud[i + 1] - y;
                        if (dx * dx + dy * dy > (end.radius + spacing) ** 2) {
                            continue;
                        }
                        const r = Math.sqrt(dx * dx + dy * dy);
                        const z = cloud[i + 2];
                        if (r <= end.radius) {
                            low = Math.max(low, z - end.height(r));
                        }
                        high = Math.max(high, z + spacing - end.height(Math.max(0, Math.min(end.radius, r - spacing))));
                    }
                    const found = at(x, y);
                    const label = `${name}, ${tool}, at ${x},${y}`;
                    expect(found, label).toBeGreaterThanOrEqual(low - slack);
                    expect(found, label).toBeLessThanOrEqual(high + slack);
                }
            }
        }
    });

    it('follows the job frame', () => {
        const turned: Frame = { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1], origin: [0, 0, 2] };
        const at = exactDrop(triangleIndex(boxMesh(0, -20, 0, 20, 20, 8), null, turned), flat, { floor: -9 });
        // The wall now runs along X with the block towards -Y; the origin is 2 up.
        expect(at(0, 3.0001)).toBe(-9);
        expect(at(0, 2.9999)).toBeCloseTo(6, 9);
    });

    it('is fast on a fine mesh', () => {
        // 204800 triangles of waves and a few steps over 128 mm.
        const n = 320;
        const z = (x: number, y: number) => 6 * Math.sin(x / 9) * Math.cos(y / 11) + (Math.hypot(x - 64, y - 64) < 30 ? 8 : 0);
        const positions = new Float64Array((n + 1) * (n + 1) * 3);
        const indices = new Uint32Array(n * n * 6);
        for (let j = 0; j <= n; j++) {
            for (let i = 0; i <= n; i++) {
                positions.set([i * 0.4, j * 0.4, z(i * 0.4, j * 0.4)], (j * (n + 1) + i) * 3);
            }
        }
        for (let j = 0; j < n; j++) {
            for (let i = 0; i < n; i++) {
                const a = j * (n + 1) + i;
                indices.set([a, a + 1, a + n + 2, a, a + n + 2, a + n + 1], (j * n + i) * 6);
            }
        }
        let t0 = performance.now();
        const index = triangleIndex(positions, indices, frame);
        console.log(`index: ${index.count} triangles in ${Math.round(performance.now() - t0)} ms`);
        for (const [name, profile] of [['flat', flat], ['ball', ball], ['bull', bull]] as const) {
            const at = exactDrop(index, profile, { floor: -20 });
            t0 = performance.now();
            for (let i = 0; i < 100000; i++) {
                at((i % 400) * 0.32, Math.floor(i / 400) * 0.51);
            }
            const each = (performance.now() - t0) / 100;
            console.log(`${name}: ${each.toFixed(1)} us a point`);
            expect(each).toBeLessThan(150);
        }
    });
});
