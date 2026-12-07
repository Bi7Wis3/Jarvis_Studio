import { describe, expect, it } from 'vitest';
import type { JobGeometry } from './job';
import { contour3dToolpath, newContour3dOperation } from './contour3d';
import { inRest, restArea } from './limits3d';
import { newParallelOperation, parallelToolpath } from './parallel3d';
import { newPencilOperation, pencilToolpath } from './pencil3d';
import { newSpiralOperation, spiralToolpath } from './spiral3d';
import { ballMill, domeShape, feedPieces, jobFor, prismShape, surfaceOf, worstGouge, type Shape } from './shapes3d.fixtures';
import { toolProfile } from './simulate';
import type { Surface3d } from './surface3d';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
// Two blocks 6 high with a slot 9 wide between them: a 12 mm flat end mill cannot get in, a 6 mm ball can.
const slotted = prismShape([plate, { x0: -14, y0: -10, x1: -4.5, y1: 10, top: 6 }, { x0: 4.5, y0: -10, x1: 14, y1: 10, top: 6 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
const RES = 0.25;
const rest = (diameter: number, cornerRadius = 0, stockToLeave = 0) => ({ diameter, cornerRadius, stockToLeave });

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};

const parallel = (change?: (o: ReturnType<typeof newParallelOperation>) => void) => {
    const o = newParallelOperation('p', 'Parallel1', ballMill(6));
    o.parallel.stepover = 1;
    o.linking.stayDown = 5;
    change?.(o);
    return o;
};

describe('3D rest machining', { timeout: 300000 }, () => {
    it('finds rest material in a slot a larger flat end mill cannot enter, and none at the open wall feet', () => {
        const { s } = setup(slotted);
        const m = restArea(rest(12), s, { profile: toolProfile(ballMill(6)), radial: 0, axial: 0 }, 0.02);
        // In the slot, on its floor and beside its walls.
        for (const [x, y] of [[0, 0], [1.5, 5], [-1.5, -8], [3.5, 0]]) {
            expect(inRest(m, x, y), `${x}, ${y}`).toBe(true);
        }
        // The open plate, the block tops and the feet of the outer walls, which a flat end mill reaches whole.
        for (const [x, y] of [[16.5, 0], [-17, 5], [0, 16], [9, 0], [-9, 4], [10, 13]]) {
            expect(inRest(m, x, y), `${x}, ${y}`).toBe(false);
        }
        expect(() => restArea(rest(0), s, { profile: toolProfile(ballMill(6)), radial: 0, axial: 0 }, 0.02)).toThrow('diameter must be more than 0');
        expect(() => restArea(rest(12, 7), s, { profile: toolProfile(ballMill(6)), radial: 0, axial: 0 }, 0.02)).toThrow('corner radius');
        expect(() => restArea(rest(12, 0, -1), s, { profile: toolProfile(ballMill(6)), radial: 0, axial: 0 }, 0.02)).toThrow('stock to leave');
    });

    it('cuts parallel passes only in the slot, down to the feet of its walls, without gouging', () => {
        const { g, s } = setup(slotted);
        let t = performance.now();
        const plain = parallelToolpath(parallel(), g, s);
        const off = performance.now() - t;
        // Absent or taken off, the path is as it was.
        expect(parallelToolpath(parallel((o) => {
            o.rest = null;
        }), g, s)).toEqual(plain);
        t = performance.now();
        const o = parallel((x) => {
            x.rest = rest(12);
        });
        const path = parallelToolpath(o, g, s);
        const on = performance.now() - t;
        console.log(`parallel on the slotted part: ${off.toFixed(0)} ms without rest machining, ${on.toFixed(0)} ms with it`);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        const ends = cuts.flatMap(({ from, to }) => [from, to]);
        // Nothing on the open ground: only over the slot, its mouth and the rims beside it.
        ends.forEach((q) => expect(Math.abs(q[0]) < 5 && Math.abs(q[1]) < 13.5, `${q}`).toBe(true));
        // Right at the foot of each wall: the ball touching floor and wall, its centre 1.5 from the middle.
        for (const side of [-1, 1]) {
            expect(ends.some((q) => Math.abs(q[0] - side * 1.5) < 0.1 && q[2] < 0.01), `side ${side}`).toBe(true);
        }
        expect(feedPieces(plain, ['cut']).some(({ to }) => Math.abs(to[0]) > 10)).toBe(true);
        expect(worstGouge(path, o.tool, slotted, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
    });

    it('says so when the rest tool reaches everywhere this tool does', () => {
        const { g, s } = setup(slotted);
        for (const r of [rest(6, 3), rest(4, 2), rest(4)]) {
            expect(() => parallelToolpath(parallel((o) => {
                o.rest = r;
            }), g, s), `${r.diameter} ${r.cornerRadius}`).toThrow('the rest material tool reaches everywhere this tool does');
        }
        // A flat end mill reaches every point of a dome and the corner at its foot: no rest from grid noise.
        const d = setup(dome);
        expect(() => parallelToolpath(parallel((o) => {
            o.rest = rest(12);
        }), d.g, d.s)).toThrow('the rest material tool reaches everywhere this tool does');
    });

    it('counts the stock the rest tool left as rest material all over', () => {
        const { s } = setup(slotted);
        const ball = toolProfile(ballMill(6));
        // On floors and tops, however thin; on walls once thicker than about half a cell's diagonal.
        const thin = restArea(rest(12, 0, 0.1), s, { profile: ball, radial: 0, axial: 0 }, 0.02);
        expect(inRest(thin, 0, 16)).toBe(true);
        expect(inRest(thin, 9, 0)).toBe(true);
        expect(inRest(restArea(rest(12, 0, 0.5), s, { profile: ball, radial: 0, axial: 0 }, 0.02), 16.5, 0)).toBe(true);
        // The operation's own stock is in both tools alike: alone it adds nothing.
        const own = restArea(rest(12), s, { profile: toolProfile(ballMill(6)), radial: 0.3, axial: 0.2 }, 0.02);
        expect(inRest(own, 0, 0)).toBe(true);
        expect(inRest(own, 16.5, 0)).toBe(false);
        expect(inRest(own, 9, 0)).toBe(false);
    });

    it('limits spiral passes and pencil corners to the slot', () => {
        const { g, s } = setup(slotted);
        const spiral = newSpiralOperation('s', 'Spiral1', ballMill(6));
        spiral.spiral.stepover = 1;
        const pencil = newPencilOperation('c', 'Pencil1', ballMill(6));
        const paths = [spiralToolpath({ ...spiral, rest: rest(12) }, g, s), pencilToolpath({ ...pencil, rest: rest(12) }, g, s)];
        // Without it, the pencil also runs along the feet of the outer walls.
        expect(feedPieces(pencilToolpath(pencil, g, s), ['cut']).some(({ to }) => Math.abs(to[0]) > 15)).toBe(true);
        for (const path of paths) {
            const cuts = feedPieces(path, ['cut']);
            expect(cuts.length).toBeGreaterThan(2);
            cuts.flatMap(({ from, to }) => [from, to]).forEach((q) => expect(Math.abs(q[0]) < 5 && Math.abs(q[1]) < 13.5, `${q}`).toBe(true));
        }
    });

    it('cuts contour loops to the rest areas', () => {
        const { g, s } = setup(slotted);
        const o = newContour3dOperation('c', 'Contour1', ballMill(6));
        o.contour3d.maxStepdown = 1.5;
        const plain = contour3dToolpath(o, g, s);
        o.rest = rest(12);
        const path = contour3dToolpath(o, g, s);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        const ends = cuts.flatMap(({ from, to }) => [from, to]);
        ends.forEach((q) => expect(Math.abs(q[0]) < 5 && Math.abs(q[1]) < 13.5, `${q}`).toBe(true));
        // The waterlines along the slot's walls are kept: the ball's centre 3 off the wall.
        expect(cuts.some(({ from, to }) => [from, to].every((q) => Math.abs(Math.abs(q[0]) - 1.5) < 0.05 && q[2] < 3) && from[1] * to[1] < 0)).toBe(true);
        expect(feedPieces(plain, ['cut']).some(({ to }) => Math.abs(to[0]) > 15)).toBe(true);
        expect(worstGouge(path, o.tool, slotted, Math.SQRT2 * RES, 0.08, o.contour3d.tolerance).depth).toBeLessThan(1e-3);
    });
});
