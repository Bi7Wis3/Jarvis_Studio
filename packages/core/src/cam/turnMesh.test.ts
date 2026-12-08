import { describe, expect, it } from 'vitest';
import { turnPathAt } from './turnEnvelope';
import { profileFromMesh } from './turnMesh';

const N = 48;

/** A turned solid along model +Y: rings of (z, radius) from the front, joined by quads, capped at both ends. */
function revolve(rings: { z: number; r: number }[]): { positions: number[]; indices: number[] } {
    const positions: number[] = [];
    const indices: number[] = [];
    const ring = (z: number, r: number) => {
        const start = positions.length / 3;
        for (let i = 0; i < N; i++) {
            const a = 2 * Math.PI * i / N;
            positions.push(r * Math.cos(a), z, r * Math.sin(a));
        }
        return start;
    };
    const starts = rings.map((q) => ring(q.z, q.r));
    for (let k = 1; k < rings.length; k++) {
        const [a, b] = [starts[k - 1], starts[k]];
        for (let i = 0; i < N; i++) {
            const j = (i + 1) % N;
            indices.push(a + i, b + i, b + j, a + i, b + j, a + j);
        }
    }
    for (const [k, z] of [[0, rings[0].z], [rings.length - 1, rings[rings.length - 1].z]]) {
        const centre = positions.length / 3;
        positions.push(0, z, 0);
        for (let i = 0; i < N; i++) {
            indices.push(centre, starts[k] + i, starts[k] + (i + 1) % N);
        }
    }
    return { positions, indices };
}

/**
 * A turned solid along model +Y from its closed half section (z, radius), with `n` points round: each corner a ring,
 * or one point on the axis. Pieces along the axis are left out (they are inside the solid).
 */
export function revolveSection(section: { z: number; r: number }[], n = 256): { positions: number[]; indices: number[] } {
    const positions: number[] = [];
    const indices: number[] = [];
    const starts = section.map((q) => {
        const start = positions.length / 3;
        if (q.r <= 0) {
            positions.push(0, q.z, 0);
            return start;
        }
        for (let i = 0; i < n; i++) {
            const a = 2 * Math.PI * i / n;
            positions.push(q.r * Math.cos(a), q.z, q.r * Math.sin(a));
        }
        return start;
    });
    for (let k = 0; k < section.length; k++) {
        const p = section[k];
        const q = section[(k + 1) % section.length];
        const [a, b] = [starts[k], starts[(k + 1) % section.length]];
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            if (p.r > 0 && q.r > 0) {
                indices.push(a + i, b + i, b + j, a + i, b + j, a + j);
            } else if (p.r > 0) {
                indices.push(a + i, b, a + j);
            } else if (q.r > 0) {
                indices.push(a, b + i, b + j);
            }
        }
    }
    return { positions, indices };
}

const axis = { origin: [0, 0, 0] as [number, number, number], dir: [0, 1, 0] as [number, number, number] };

describe('profile from a mesh', () => {
    it('recovers a stepped cylinder within one slice of each step, never below it', () => {
        // Radius 5 from Z 0 to -10, a face square to the axis, radius 8 to -20.
        const { positions, indices } = revolve([{ z: 0, r: 5 }, { z: -10, r: 5 }, { z: -10, r: 8 }, { z: -20, r: 8 }]);
        for (const step of [0.1, 0.15]) {
            const p = profileFromMesh(positions, indices, axis, step).outer;
            expect(p[0].z).toBeCloseTo(0, 12);
            expect(p.at(-1)!.z).toBeCloseTo(-20, 12);
            for (let z = 0; z >= -20; z -= 0.01) {
                const x = turnPathAt(p, z, 'max');
                const truth = z > -10 ? 5 : 8;
                expect(x).toBeGreaterThanOrEqual(truth - 1e-9);
                if (z > -10 + step + 1e-9) {
                    expect(x).toBeLessThanOrEqual(5 + step / 10 + 1e-9);
                }
                if (z <= -10) {
                    expect(x).toBeLessThanOrEqual(8 + 1e-9);
                }
            }
        }
    });

    it('recovers a cone within the tolerance', () => {
        const { positions, indices } = revolve([{ z: 0, r: 3 }, { z: -12, r: 9 }]);
        const p = profileFromMesh(positions, indices, axis, 0.2, 0.01).outer;
        for (let z = 0; z >= -12; z -= 0.05) {
            const truth = 3 + 0.5 * -z;
            const x = turnPathAt(p, z, 'max');
            expect(x).toBeGreaterThanOrEqual(truth - 1e-9);
            expect(x).toBeLessThanOrEqual(truth + 0.01 + 1e-9);
        }
        // A cone is one straight piece.
        expect(p.length).toBe(2);
    });

    it('recovers a sphere within the tolerance, the axis given anywhere', () => {
        const rings = Array.from({ length: 65 }, (_, i) => {
            const a = Math.PI * i / 64;
            return { z: 10 * Math.cos(a) - 10, r: Math.max(1e-9, 10 * Math.sin(a)) };
        });
        const { positions, indices } = revolve(rings);
        // Move the part and give the axis through its new place.
        const moved = positions.map((v, i) => v + [5, 2, -3][i % 3]);
        const p = profileFromMesh(moved, indices, { origin: [5, 2, -3], dir: [0, 2, 0] }, 0.1, 0.005).outer;
        for (let z = -0.5; z >= -19.5; z -= 0.05) {
            const truth = Math.sqrt(100 - (z + 10) ** 2);
            expect(Math.abs(turnPathAt(p, z, 'max') - truth)).toBeLessThanOrEqual(0.05);
        }
    });

    it('says plainly what is wrong', () => {
        const { positions, indices } = revolve([{ z: 0, r: 5 }, { z: -10, r: 5 }]);
        expect(() => profileFromMesh(positions, indices, axis, 0)).toThrow(/step/);
        expect(() => profileFromMesh(positions, indices, { origin: [0, 0, 0], dir: [0, 0, 0] }, 0.1)).toThrow(/axis/);
        expect(() => profileFromMesh([], null, axis, 0.1)).toThrow(/no triangles/);
        expect(() => profileFromMesh(positions, [0, 1, 99999], axis, 0.1)).toThrow(/does not have/);
    });
});

describe('bore from a mesh', () => {
    const N = 256;
    const sag = (r: number) => r * (1 - Math.cos(Math.PI / N));

    it('reads a blind stepped bore from the front to its floor, never too big, steps within one slice', () => {
        // Bore 12 mm to Z -8, then 8 mm to a floor at Z -15.02 (between slices); outside 24 mm, 30 mm long.
        const section = [{ z: 0, r: 6 }, { z: 0, r: 12 }, { z: -30, r: 12 }, { z: -30, r: 0 }, { z: -15.02, r: 0 }, { z: -15.02, r: 4 }, { z: -8, r: 4 }, { z: -8, r: 6 }];
        const { positions, indices } = revolveSection(section, N);
        const step = 0.05;
        const p = profileFromMesh(positions, indices, axis, step);
        const bore = p.inner!;
        expect(bore).toBeDefined();
        expect(bore[0].z).toBeCloseTo(0, 9);
        const last = bore[bore.length - 1];
        expect(last.x).toBe(0);
        expect(last.z).toBeGreaterThanOrEqual(-15.02 - 1e-9);
        expect(last.z).toBeLessThanOrEqual(-15.02 + step);
        for (let z = 0; z >= -15.02; z -= 0.005) {
            const x = turnPathAt(bore, z, 'max');
            const truth = z > -8 ? 6 : 4;
            expect(x).toBeLessThanOrEqual(truth + 1e-9);
            if (Math.abs(z + 8) > step && z > -15.02 + step) {
                expect(x).toBeGreaterThanOrEqual(truth - sag(truth) - step / 10 - 1e-6);
            }
        }
        // The outside is read as before.
        expect(turnPathAt(p.outer, -20, 'max')).toBeCloseTo(12, 6);
    });

    it('reads a through bore to the back, and none on a solid part', () => {
        const through = revolveSection([{ z: 0, r: 5 }, { z: 0, r: 10 }, { z: -20, r: 10 }, { z: -20, r: 5 }], N);
        const bore = profileFromMesh(through.positions, through.indices, axis, 0.1).inner!;
        expect(bore[bore.length - 1].z).toBeCloseTo(-20, 9);
        expect(bore.length).toBe(2);
        for (const q of bore) {
            expect(q.x).toBeLessThanOrEqual(5 + 1e-9);
            expect(q.x).toBeGreaterThanOrEqual(5 - sag(5) - 1e-6);
        }
        const solid = revolveSection([{ z: 0, r: 0 }, { z: 0, r: 10 }, { z: -20, r: 10 }, { z: -20, r: 0 }], N);
        expect(profileFromMesh(solid.positions, solid.indices, axis, 0.1).inner).toBeUndefined();
    });

    it('does not read a hollow the front closes off, and keeps a groove behind a narrower bore', () => {
        // A closed hollow inside a solid front: nothing reachable.
        const hollow = revolveSection([{ z: 0, r: 0 }, { z: 0, r: 10 }, { z: -20, r: 10 }, { z: -20, r: 0 }, { z: -15, r: 0 }, { z: -15, r: 4 }, { z: -5, r: 4 }, { z: -5, r: 0 }], N);
        expect(profileFromMesh(hollow.positions, hollow.indices, axis, 0.1).inner).toBeUndefined();
        // Bore 10 mm with a 14 mm groove from Z -8 to -12: read as it is; the toolpaths bridge it.
        const grooved = revolveSection([{ z: 0, r: 5 }, { z: 0, r: 12 }, { z: -20, r: 12 }, { z: -20, r: 5 }, { z: -12, r: 5 }, { z: -12, r: 7 }, { z: -8, r: 7 }, { z: -8, r: 5 }], N);
        const bore = profileFromMesh(grooved.positions, grooved.indices, axis, 0.05).inner!;
        expect(turnPathAt(bore, -10, 'max')).toBeGreaterThan(7 - sag(7) - 0.01);
        expect(turnPathAt(bore, -10, 'max')).toBeLessThanOrEqual(7 + 1e-9);
        expect(turnPathAt(bore, -4, 'max')).toBeLessThanOrEqual(5 + 1e-9);
        expect(bore[bore.length - 1].z).toBeCloseTo(-20, 9);
    });
});
