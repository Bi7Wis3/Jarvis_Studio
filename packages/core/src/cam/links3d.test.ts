import { describe, expect, it } from 'vitest';
import type { JobGeometry, Linking, Vec3 } from './job';
import { resolveHeights } from './job';
import { contour3dToolpath, newContour3dOperation } from './contour3d';
import { holderGuard, shaftHolderPath } from './holder3d';
import { type StandingStock } from './limits3d';
import { newParallelOperation, parallelToolpath } from './parallel3d';
import { newPocket3dOperation, pocket3dToolpath } from './pocket3d';
import { ballMill, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape } from './shapes3d.fixtures';
import { Simulation, toolProfile } from './simulate';
import type { Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const boxes = prismShape([plate, { x0: -10, y0: -6, x1: -3, y1: 6, top: 8 }, { x0: 4, y0: -6, x1: 12, y1: 6, top: 5 }], -5);
// Two blocks 6 high with a slot 9 wide between them: a 12 mm flat end mill cannot get in, a 6 mm ball can.
const slotted = prismShape([plate, { x0: -14, y0: -10, x1: -4.5, y1: 10, top: 6 }, { x0: 4.5, y0: -10, x1: 14, y1: 10, top: 6 }], -5);
// A block 30 high on a plate: a holder 20 wide on a short tool cannot get down beside it.
const tower = prismShape([{ x0: -25, y0: -12, x1: 25, y1: 12, top: 0 }, { x0: 0, y0: -6, x1: 12, y1: 6, top: 30 }], -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};

const parallel = (tool: CamTool, link: Partial<Linking> = {}) => {
    const o = newParallelOperation('p', 'Parallel', tool);
    o.parallel.stepover = 2;
    o.linking = { ...o.linking, keepDown: false, ...link };
    return o;
};

/** The lowest the tool comes over the part (the true drop-cutter height) on the rapids across from pass to pass. */
function linkGap(path: Toolpath, tool: CamTool, shape: Shape, safe: number): number {
    const p = toolProfile(tool);
    let least = Infinity;
    let where = '';
    path.moves.forEach((m, i) => {
        if (i === 0 || m.kind === 'cut' || m.kind === 'dwell') {
            return;
        }
        const a = path.moves[i - 1].to;
        const b = m.to;
        // Straight up from the part or down onto where a pass starts: never nearer it than the pass itself (which
        // worstGouge checks, within the tolerance).
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-9 || m.kind !== 'rapid') {
            return;
        }
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
        for (let k = 0; k <= n; k++) {
            const t = k / n;
            const q: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
            const gap = q[2] - shape.drop(p, q[0], q[1]);
            if (gap < least) {
                least = gap;
                where = `${m.kind} ${i} ${a} -> ${m.to} at ${q}`;
            }
        }
    });
    if (least < safe - 1e-3) {
        console.log(`nearest link: ${least} on ${where}`);
    }
    return least;
}

describe('3D retraction policy', { timeout: 300000 }, () => {
    it('keeps the moves of full retraction when no policy is given', () => {
        for (const shape of [dome, boxes]) {
            const { g, s } = setup(shape);
            const plain = parallelToolpath(parallel(ballMill(6)), g, s);
            expect(parallelToolpath(parallel(ballMill(6), { retraction: 'full', safeDistance: 1 }), g, s)).toEqual(plain);
            const c = newContour3dOperation('c', 'Contour', ballMill(6));
            const cPlain = contour3dToolpath(c, g, s);
            expect(contour3dToolpath({ ...c, linking: { ...c.linking, retraction: 'full' } }, g, s)).toEqual(cPlain);
        }
    });

    it('goes only as high as it must, the safe distance clear of the part all the way across', () => {
        for (const shape of [dome, boxes]) {
            const { g, s } = setup(shape);
            const h = resolveHeights(newParallelOperation('p', 'P', ballMill(6)).heights, g);
            const full = parallelToolpath(parallel(ballMill(6)), g, s);
            for (const safe of [0.5, 2]) {
                const o = parallel(ballMill(6), { retraction: 'minimum', safeDistance: safe });
                const path = parallelToolpath(o, g, s);
                // The same cuts, linked lower.
                expect(feedPieces(path, ['cut'])).toEqual(feedPieces(full, ['cut']));
                expect(linkGap(path, o.tool, shape, safe), `safe ${safe}`).toBeGreaterThanOrEqual(safe - 1e-3);
                const links = path.moves.filter((m) => m.kind === 'rapid');
                expect(links.filter((m) => m.to[2] < h.retract - 1e-6).length).toBeGreaterThan(10);
                expect(worstGouge(path, o.tool, shape, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
            }
            // On a flat plate a pass starts the safe distance above where the last ended, so the rapid across is level.
            expect(() => parallelToolpath(parallel(ballMill(6), { retraction: 'minimum', safeDistance: -1 }), g, s)).toThrow('safe distance');
        }
    });

    it('goes straight across the safe distance above the part where it can, and no nearer anywhere', () => {
        for (const shape of [dome, boxes]) {
            const { g, s } = setup(shape);
            const minimum = parallelToolpath(parallel(ballMill(6), { retraction: 'minimum', safeDistance: 1 }), g, s);
            const o = parallel(ballMill(6), { retraction: 'shortest', safeDistance: 1 });
            const path = parallelToolpath(o, g, s);
            expect(feedPieces(path, ['cut'])).toEqual(feedPieces(minimum, ['cut']));
            expect(linkGap(path, o.tool, shape, 1)).toBeGreaterThanOrEqual(1 - 1e-3);
            // No longer a way through the air than minimum retraction's.
            const air = (t: Toolpath) => t.moves.reduce((sum, m, i) => sum + (i > 0 && m.kind === 'rapid'
                ? Math.hypot(m.to[0] - t.moves[i - 1].to[0], m.to[1] - t.moves[i - 1].to[1], m.to[2] - t.moves[i - 1].to[2]) : 0), 0);
            expect(air(path)).toBeLessThanOrEqual(air(minimum) + 1e-6);
            expect(worstGouge(path, o.tool, shape, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
        }
    });

    it('links contour levels by the policy too, clear of the part', () => {
        const { g, s } = setup(boxes);
        for (const retraction of ['minimum', 'shortest'] as const) {
            const c = newContour3dOperation('c', 'Contour', flatMill(6));
            c.linking = { ...c.linking, keepDown: false, retraction, safeDistance: 1 };
            const path = contour3dToolpath(c, g, s);
            expect(linkGap(path, c.tool, boxes, 1), retraction).toBeGreaterThanOrEqual(1 - 1e-3);
            expect(worstGouge(path, c.tool, boxes, Math.SQRT2 * RES, 0.08, c.contour3d.tolerance).depth).toBeLessThan(1e-3);
        }
    });
});

/** A 6 mm ball mill standing 12 mm out of a holder 20 wide: flutes 10, shoulder 10, shaft 6 wide up to 12. */
const shortTool = (): CamTool => {
    const t = ballMill(6);
    t.body = { ...t.body, 'flute-length': 10, 'shoulder-length': 10, 'shaft-diameter': 6, 'body-length': 12 };
    t.holder = { description: 'test', sections: [{ diameter: 20, length: 0 }, { diameter: 20, length: 40 }] };
    return t;
};

describe('3D shaft and holder check', { timeout: 300000 }, () => {
    const holder = { mode: 'trim' as const, useShaft: true, shaftClearance: 1, useHolder: true, holderClearance: 2 };

    it('trims the cuts where the holder would come too near, keeping the rest as planned', () => {
        const { g, s } = setup(tower);
        const o = { ...parallel(shortTool(), { keepDown: true, stayDown: 25 }), shaftHolder: holder };
        const plain = parallelToolpath(o, g, s);
        const path = shaftHolderPath(plain, o, g, s, o.parallel.tolerance);
        const guard = holderGuard(o.tool, holder, s)!;
        const cuts = feedPieces(path);
        expect(cuts.length).toBeGreaterThan(10);
        // Every feed move keeps the shaft and holder their clearance, looked at finely.
        for (const { from, to } of cuts) {
            const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 0.05));
            for (let k = 0; k <= n; k++) {
                const t = k / n;
                const q: Vec3 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
                expect(guard.clear(q), `${q}`).toBe(true);
            }
        }
        // Down on the plate the holder (radius 10, 2 clear, 12 above the tip) stays 12 from the tower: nothing nearer.
        expect(cuts.some(({ to }) => to[2] < 1 && to[0] > -12 + 1e-3 && to[0] < 0 && Math.abs(to[1]) < 5)).toBe(false);
        // The plain path cuts there, and the top of the tower is still cut.
        expect(feedPieces(plain).some(({ to }) => to[2] < 1 && to[0] > -6 && to[0] < 0 && Math.abs(to[1]) < 5)).toBe(true);
        expect(cuts.some(({ to }) => Math.abs(to[2] - 30) < 1e-6)).toBe(true);
        expect(path.warnings?.some((w) => w.includes('mm of cuts are left out'))).toBe(true);
        expect(worstGouge(path, o.tool, tower, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
        // Rapids between pieces go up to the retract height before going across.
        const h = resolveHeights(o.heights, g);
        path.moves.forEach((m, i) => {
            if (i > 0 && m.kind === 'rapid' && Math.hypot(m.to[0] - path.moves[i - 1].to[0], m.to[1] - path.moves[i - 1].to[1]) > 1e-6) {
                expect(Math.min(m.to[2], path.moves[i - 1].to[2])).toBeGreaterThanOrEqual(h.retract - 1e-9);
            }
        });
    });

    it('detects the tool length needed, or fails, and leaves the path alone where all is clear', () => {
        const { g, s } = setup(tower);
        const detecting = { ...holder, mode: 'detect' as const, useShaft: false };
        const o = { ...parallel(shortTool()), shaftHolder: detecting };
        const plain = parallelToolpath(o, g, s);
        const detect = shaftHolderPath(plain, o, g, s, o.parallel.tolerance);
        expect(detect.moves).toEqual(plain.moves);
        const said = detect.warnings?.find((w) => w.includes('further out of the holder'));
        expect(said).toBeDefined();
        // Beside the tower the holder foot must clear its top (30) by 2: at least 32 - 12 = 20 further out.
        const more = Number(/stand ([\d.]+) mm/.exec(said!)![1]);
        expect(more).toBeGreaterThan(19.9);
        // Standing that much further out the holder clears everywhere; a little less, it does not.
        const out = (d: number) => {
            const t = shortTool();
            t.body = { ...t.body, 'body-length': 12 + d };
            return { ...o, tool: t };
        };
        expect(shaftHolderPath(plain, out(more + 0.002), g, s, 0.01).warnings ?? []).toEqual([]);
        expect(shaftHolderPath(plain, out(more - 0.05), g, s, 0.01).warnings?.length).toBe(1);
        expect(() => shaftHolderPath(plain, { ...o, shaftHolder: { ...holder, mode: 'fail' } }, g, s, 0.01)).toThrow('nearer the part than its clearance');
        // A long tool clears everywhere: the same path, no warning.
        const long = shortTool();
        long.body = { ...long.body, 'flute-length': 40, 'shoulder-length': 40, 'body-length': 45 };
        const lo = { ...parallel(long), shaftHolder: holder };
        const lp = parallelToolpath(lo, g, s);
        expect(shaftHolderPath(lp, lo, g, s, 0.01)).toBe(lp);
        expect(shaftHolderPath(lp, { ...lo, shaftHolder: { ...holder, mode: 'disabled' } }, g, s, 0.01)).toBe(lp);
    });
});

describe('3D rest machining from earlier operations', { timeout: 600000 }, () => {
    it('finishes only where a 12 mm pocket left material, without gouging', () => {
        const { g, s } = setup(slotted);
        const first = newPocket3dOperation('r', 'Pocket', flatMill(12));
        first.pocket3d.stockToLeave = false;
        first.pocket3d.flatAreaDetection = true;
        first.pocket3d.maxStepdown = 2;
        const firstPath = pocket3dToolpath(first, g, s);
        const sim = new Simulation({ geometry: g, operations: [{ id: 'r', name: 'Pocket', tool: first.tool, path: firstPath }], resolution: RES, maxCells: 1e6 });
        sim.advanceTo(sim.moves.length);
        const before: StandingStock = { grid: sim.grid, heights: sim.heights };
        const o = parallel(ballMill(6), { keepDown: true, stayDown: 5 });
        o.rest = { source: 'previous', diameter: 12, cornerRadius: 0, stockToLeave: 0 };
        const path = parallelToolpath(o, g, s, undefined, before);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        // Only over the slot and the rims beside it: the open plate and the block tops the pocket cut flat.
        cuts.flatMap(({ from, to }) => [from, to]).forEach((q) => expect(Math.abs(q[0]) < 5.5 && Math.abs(q[1]) < 13.5, `${q}`).toBe(true));
        // Down to the floor of the slot.
        expect(cuts.some(({ from, to }) => Math.min(from[0], to[0]) < 0 && Math.max(from[0], to[0]) > 0 && Math.abs(from[2]) < 1e-3 && Math.abs(to[2]) < 1e-3)).toBe(true);
        expect(worstGouge(path, o.tool, slotted, Math.SQRT2 * RES, 0.08, o.parallel.tolerance).depth).toBeLessThan(1e-3);
        // From chosen operations it is the same; without the stock it cannot be planned.
        expect(parallelToolpath({ ...o, rest: { ...o.rest, source: 'operations', operations: ['r'] } }, g, s, undefined, before)).toEqual(path);
        expect(() => parallelToolpath(o, g, s)).toThrow();
    });
});
