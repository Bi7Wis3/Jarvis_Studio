import { describe, expect, it } from 'vitest';
import { contour3dToolpath, newContour3dOperation } from './contour3d';
import { exactDrop } from './dropExact';
import { filletedDrop, filletRadius, newFillets } from './fillet3d';
import type { OperationGeometry } from './geometry';
import { newProjectOperation, projectToolpath } from './project3d';
import { ballMill, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge } from './shapes3d.fixtures';
import { toolProfile } from './simulate';

// A floor at 0 with a wall from x = 5 up to 10, and a second wall from y = 6: an inside corner along each wall's
// foot and an upright one where the two walls meet.
const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const shape = prismShape([plate, { x0: 5, y0: -18, x1: 18, y1: 18, top: 10 }, { x0: -18, y0: 6, x1: 18, y1: 18, top: 10 }], -5);
const g = jobFor(shape, 2, 1);
const s = surfaceOf(shape, g, 0.25);
const ball = toolProfile(ballMill(6));
// The tip of a 3 mm ball beside the wall's foot rounded to 5 mm: its centre runs on an arc of radius 2 about (0, 5).
const rounded = (x: number) => x <= 0 ? 0 : 2 - Math.sqrt(4 - x * x);

describe('fillets', { timeout: 300000 }, () => {
    it('starts off, a little larger than the tool, and checks the radius', () => {
        expect(newFillets(6)).toEqual({ fillets: false, filletRadius: 3.3 });
        expect(filletRadius({ fillets: false, filletRadius: -1 })).toBe(0);
        expect(filletRadius({})).toBe(0);
        expect(filletRadius({ fillets: true, filletRadius: 4 })).toBe(4);
        expect(() => filletRadius({ fillets: true, filletRadius: 0 })).toThrow('fillet radius');
    });

    it('places a ball as if the foot of a wall were rounded to the fillet radius, and nowhere else differently', () => {
        const opts = { floor: s.floor };
        const plain = exactDrop(s.triangles!, ball, opts);
        const drop = filletedDrop(s.triangles!, ball, opts, 5);
        for (let x = -8; x <= 2 - 1e-9; x += 0.05) {
            // Within the slack that keeps the facets of meshed hollow faces from counting as corners.
            expect(Math.abs(drop.at(x, -6) - rounded(x))).toBeLessThan(3e-3);
            expect(drop.at(x, -6)).toBeGreaterThanOrEqual(plain(x, -6));
        }
        // Away from the corner, and on top of the wall, exactly the plain height.
        for (const [x, y] of [[-8, -6], [-3.5, -10], [9, -6], [12, 0], [6.5, -3]]) {
            expect(drop.at(x, y)).toBe(plain(x, y));
        }
        // Past where the rounded foot ends the tool is up on the wall's top edge.
        expect(drop.at(2.2, -6)).toBeGreaterThan(8);
        // A fillet no larger than the tool changes nothing; another tool is refused.
        expect(filletedDrop(s.triangles!, ball, opts, 3).at(1.5, -6)).toBe(plain(1.5, -6));
        expect(() => filletedDrop(s.triangles!, toolProfile(flatMill(6)), opts, 5)).toThrow('ball end mills only');
    });

    it('rounds a projected pass into the corner and a contour round the upright corner', () => {
        const line: OperationGeometry = { regions: [], holes: [], problems: [], chains: [{ points: [[-8, -6, 0], [1.9, -6, 0]], closed: false }] };
        const o = newProjectOperation('p', 'P', ballMill(6));
        o.project.tolerance = 0.001;
        o.project.fillets = true;
        o.project.filletRadius = 5;
        const path = projectToolpath(o, g, line, s);
        for (const { to } of feedPieces(path, ['cut'])) {
            expect(Math.abs(to[2] - rounded(to[0]))).toBeLessThan(0.004);
        }
        expect(worstGouge(path, ballMill(6), shape, 0, 0.05, 0.001).depth).toBeLessThan(0.002);

        const c = newContour3dOperation('c', 'C', ballMill(6));
        c.contour3d.tolerance = 0.001;
        c.contour3d.maxStepdown = 1;
        const corner = (fillets: boolean) => {
            c.contour3d.fillets = fillets;
            c.contour3d.filletRadius = 5;
            // How near the tool's centre comes to the upright corner at (5, 6), at the levels between the feet and the tops.
            const cuts = feedPieces(contour3dToolpath(c, g, s), ['cut']).filter(({ to }) => to[2] > 2.5 && to[2] < 6.5);
            return Math.min(...cuts.map(({ to }) => Math.hypot(5 - to[0], 6 - to[1])));
        };
        expect(corner(false)).toBeCloseTo(3 * Math.SQRT2, 2);
        // Rounded to 5: the centre runs on an arc of radius 2 about (0, 1), so 5 * sqrt(2) - 2 from the corner.
        expect(corner(true)).toBeCloseTo(5 * Math.SQRT2 - 2, 2);
    });
});
