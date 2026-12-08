// The later options of the 2D operations: finishing passes and stepdowns, tabs at picked points, rest machining and
// feed optimization.

import { describe, expect, it } from 'vitest';
import { adaptiveToolpath, newAdaptiveOperation } from './adaptive';
import { contourToolpath, newContourOperation } from './contour';
import type { OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { reduceCornerFeeds } from './moves';
import { insideRegion, loopArea, toLoops } from './offset';
import { newPocketOperation, pocketToolpath } from './pocket';
import { newSlotOperation, slotToolpath } from './slot';
import { stepLevels, type Move, type Toolpath } from './toolpath';
import { newTool } from './tools';
import { newTraceOperation, traceToolpath } from './trace';

const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const mill = (diameter = 6) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter, 'corner-radius': 0 };
    t.motion = { ...t.motion, 'cutting-feedrate': 600, 'plunge-feedrate': 150 };
    return t;
};

const square = (half: number, cx = 0, cy = 0): P2[] => [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]];
const cw = (loop: P2[]): P2[] => [...loop].reverse();
const picked = (regions: PlanarRegion[]): OperationGeometry => ({ regions, holes: [], problems: [] });
const boss: PlanarRegion = { z: -5, outer: square(10), holes: [] };
const pocket: PlanarRegion = { z: -5, outer: square(15), holes: [] };

const contour = () => {
    const o = newContourOperation('c', 'Contour1', mill());
    o.contour.multipleDepths = false;
    return o;
};
const pocketOp = () => {
    const o = newPocketOperation('p', 'Pocket1', mill());
    o.pocket.multipleDepths = false;
    return o;
};

const pieces = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3; m: Move }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to, m }] : []);
const along = (a: Vec3, b: Vec3, n = 10): P2[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
/** Distance of the tool centre from the boss's outline at every point of the feed moves below the top. */
const offBoss = (path: Toolpath): number[] => pieces(path, ['cut', 'lead', 'plunge'])
    .filter(({ from, to }) => Math.min(from[2], to[2]) < 0)
    .flatMap(({ from, to }) => along(from, to).map((q) => (insideRegion(q, { outer: boss.outer, holes: [] }) ? -1 : 1) * toLoops(q, [boss.outer]).d));

describe('2D options', { timeout: 60000 }, () => {
    it('spreads the finishing stepdowns at the bottom and the roughing ones evenly', () => {
        expect(stepLevels(0, -10, true, 3, {})).toEqual([-3, -6, -9, -10]);
        expect(stepLevels(0, -10, true, 3, { evenStepdowns: true })).toEqual([-2.5, -5, -7.5, -10]);
        const fine = stepLevels(0, -10, true, 3, { finishingStepdowns: 2, finishingStepdown: 0.5 });
        expect(fine.map((z) => Number(z.toFixed(9)))).toEqual([-3, -6, -9, -9.5, -10]);
        const both = stepLevels(0, -10, true, 4, { finishingStepdowns: 2, finishingStepdown: 0.5, evenStepdowns: true });
        expect(both.map((z) => Number(z.toFixed(9)))).toEqual([-3, -6, -9, -9.5, -10]);
        // More finishing stepdowns than the depth holds: only those within it.
        expect(stepLevels(0, -1, true, 3, { finishingStepdowns: 5, finishingStepdown: 0.3 }).map((z) => Number(z.toFixed(9)))).toEqual([-0.1, -0.4, -0.7, -1]);
        expect(stepLevels(0, -10, false, 3, { finishingStepdowns: 2, finishingStepdown: 0.5 })).toEqual([-10]);
        expect(() => stepLevels(0, -10, true, 3, { finishingStepdowns: 2, finishingStepdown: 0 })).toThrow(/finishing stepdown/);
    });

    it('cuts the contour at the finishing stepdowns', () => {
        const o = contour();
        Object.assign(o.contour, { multipleDepths: true, maxStepdown: 2, finishingStepdowns: 2, finishingStepdown: 0.25 });
        const levels = [...new Set(pieces(contourToolpath(o, g, picked([boss])), ['cut']).map(({ to }) => Number(to[2].toFixed(9))))];
        expect(levels).toEqual([-2, -4, -4.5, -4.75, -5]);
    });

    it('makes contour finishing passes nearest the wall, at the finish feedrate, and repeats the last', () => {
        const o = contour();
        Object.assign(o.contour, { finishingPasses: true, finishingCount: 3, finishingStepover: 0.2, finishFeed: 111, repeatFinishingPass: true, leadIn: { ...o.contour.leadIn, on: false }, leadOut: { ...o.contour.leadOut, on: false } });
        const path = contourToolpath(o, g, picked([boss]));
        // Each pass's distance from the outline, in the order cut, read from its cuts.
        const passes: { d: number; feed: number }[] = [];
        for (const { to, m } of pieces(path, ['cut'])) {
            // The corners of a pass stand out up to the tolerance.
            const d = Number(toLoops([to[0], to[1]], [boss.outer]).d.toFixed(1));
            const last = passes[passes.length - 1];
            if (!last || Math.abs(last.d - d) > 1e-3) {
                passes.push({ d, feed: m.feed! });
            }
        }
        expect(passes).toEqual([{ d: 3.4, feed: 111 }, { d: 3.2, feed: 111 }, { d: 3, feed: 111 }]);
        // The repeat: the last pass twice over (the same distance, twice the turns).
        const atWall = pieces(path, ['cut']).filter(({ from, to }) => [from, to].every((q) => Math.abs(toLoops([q[0], q[1]], [boss.outer]).d - 3) < 0.05));
        const length = atWall.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        // The corners stand out up to the tolerance.
        expect(Math.abs(length - 2 * (80 + 2 * Math.PI * 3))).toBeLessThan(0.2);
        expect(Math.min(...offBoss(path))).toBeGreaterThanOrEqual(3 - 1e-6);
        // With roughing passes they stand beyond the finishing ones, at the cutting feed.
        o.contour.roughingPasses = true;
        o.contour.roughingCount = 1;
        o.contour.roughingStepover = 2;
        const rough = pieces(contourToolpath(o, g, picked([boss])), ['cut']);
        const far = rough.filter(({ to }) => toLoops([to[0], to[1]], [boss.outer]).d > 5.4 - 1e-6);
        expect(Math.max(...far.map(({ to }) => toLoops([to[0], to[1]], [boss.outer]).d))).toBeLessThan(5.4 + 0.01);
        expect(far.length).toBeGreaterThan(4);
        expect(far.every(({ m }) => m.feed === o.feeds.cutting)).toBe(true);
    });

    it('finishes the contour only at the final depth when asked', () => {
        const o = contour();
        Object.assign(o.contour, { multipleDepths: true, maxStepdown: 2.5, finishingPasses: true, finishingCount: 2, finishingStepover: 0.5, finishAtFinalDepth: true });
        const cuts = pieces(contourToolpath(o, g, picked([boss])), ['cut']);
        const nearest = (z: number) => Math.min(...cuts.filter(({ to }) => Math.abs(to[2] - z) < 1e-9).map(({ to }) => toLoops([to[0], to[1]], [boss.outer]).d));
        // At -2.5 the pass stops a stepover beyond the outer finishing pass: 3 + 2 x 0.5.
        expect(nearest(-2.5)).toBeCloseTo(4, 4);
        expect(nearest(-5)).toBeCloseTo(3, 4);
        const distances = [...new Set(cuts.filter(({ to }) => Math.abs(to[2] + 5) < 1e-9).map(({ to }) => Number(toLoops([to[0], to[1]], [boss.outer]).d.toFixed(3))))];
        expect(distances.filter((d) => [4, 3.5, 3].includes(d)).sort()).toEqual([3, 3.5, 4]);
    });

    it('puts tabs at the pass points nearest the picked points', () => {
        const big: PlanarRegion = { z: -5, outer: square(30), holes: [] };
        const o = contour();
        // A point on the right side, and one picked a little below the bottom side (x, y in the part's frame; z is not used).
        Object.assign(o.contour, { tabs: true, tabShape: 'rectangular', tabWidth: 4, tabHeight: 2, tabPositioning: 'points', tabPoints: [{ kind: 'vertex', at: [30, 5, -5] }, { kind: 'face', at: [-10, -31, -5] }] });
        const path = contourToolpath(o, g, picked([big]));
        const tops = pieces(path, ['cut']).filter(({ from, to }) => Math.abs(from[2] + 3) < 1e-9 && Math.abs(to[2] + 3) < 1e-9);
        expect(tops.length).toBeGreaterThan(0);
        // Every lifted stretch lies within the tab's half width plus the tool's radius of one of the two tab centres.
        const centres: P2[] = [[33, 5], [-10, -33]];
        for (const { from, to } of tops) {
            for (const q of along(from, to)) {
                expect(Math.min(...centres.map((c) => Math.hypot(q[0] - c[0], q[1] - c[1])))).toBeLessThanOrEqual(2 + 3 + 1e-3);
            }
        }
        const lifts = pieces(path, ['cut']).filter(({ from, to }) => Math.abs(from[2] + 5) < 1e-9 && Math.abs(to[2] + 3) < 1e-9);
        expect(lifts).toHaveLength(2);
        // A frame turned about Z: the picked points turn with it.
        const turned: JobGeometry = { ...g, frame: { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1], origin: [0, 0, 0] } };
        const right = contourToolpath({ ...o, contour: { ...o.contour, tabPoints: [{ kind: 'edge', at: [-5, 30, -5] }] } }, turned, picked([big]));
        const up = pieces(right, ['cut']).filter(({ from, to }) => Math.abs(from[2] + 5) < 1e-9 && Math.abs(to[2] + 3) < 1e-9);
        expect(up).toHaveLength(1);
        expect(up[0].to[0]).toBeCloseTo(33, 6);
        o.contour.tabPoints = [];
        expect(() => contourToolpath(o, g, picked([big]))).toThrow(/Pick the points/);
    });

    it('cuts a contour only where a larger tool left material, and leaves none it can reach', () => {
        // An L-shaped opening: its inside corners keep what a 12 mm tool cannot reach.
        const L: P2[] = [[-20, -20], [20, -20], [20, 0], [0, 0], [0, 20], [-20, 20]];
        const plate: PlanarRegion = { z: -5, outer: square(40), holes: [cw(L)] };
        const o = contour();
        o.contour.leadIn.on = false;
        o.contour.leadOut.on = false;
        o.rest = { diameter: 12, cornerRadius: 0, stockToLeave: 0 };
        const path = contourToolpath(o, g, picked([plate]));
        const cuts = pieces(path, ['cut']).filter(({ to }) => to[2] < 0);
        const full = pieces(contourToolpath({ ...o, rest: null }, g, picked([plate])), ['cut']);
        const length = (list: typeof cuts) => list.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        expect(length(cuts)).toBeGreaterThan(1);
        expect(length(cuts)).toBeLessThan(length(full) / 2);
        // Never nearer the wall than the tool's radius, never outside the opening.
        const hole = { outer: L, holes: [] };
        for (const { from, to } of pieces(path, ['cut', 'plunge'])) {
            for (const q of along(from, to)) {
                if (Math.min(from[2], to[2]) < 0) {
                    expect(insideRegion(q, hole)).toBe(true);
                    expect(toLoops(q, [L]).d).toBeGreaterThanOrEqual(3 - 1e-6);
                }
            }
        }
        // What the 12 mm tool left (points of the opening it could not reach) that the 6 mm tool can reach is cut.
        const missed: P2[] = [];
        for (let x = -20; x <= 20; x += 0.25) {
            for (let y = -20; y <= 20; y += 0.25) {
                const q: P2 = [x, y];
                if (!insideRegion(q, hole)) {
                    continue;
                }
                // The 12 mm tool's centre may stand 6 mm in; it reaches what lies within 6 mm of where it may stand.
                if (!reachable(q, L, 3, 0.25) || reachable(q, L, 6, 0.25)) {
                    continue;
                }
                if (!cuts.some(({ from, to }) => segDist(q, from, to) <= 3 + 0.02)) {
                    missed.push(q);
                }
            }
        }
        expect(missed).toEqual([]);
        // The 6 mm tool reaches nothing the 12 mm one did not along a straight outline: no pass is left.
        expect(() => contourToolpath({ ...o, rest: { diameter: 6, cornerRadius: 0, stockToLeave: 0 } }, g, picked([boss]))).toThrow(/No pass is left/);
        // Tabs with rest machining are refused, and an earlier tool's stock to leave beside the walls is all rest.
        expect(() => contourToolpath({ ...o, contour: { ...o.contour, tabs: true } }, g, picked([plate]))).toThrow(/Tabs and rest machining/);
        const skin = pieces(contourToolpath({ ...o, rest: { diameter: 12, cornerRadius: 0, stockToLeave: 0.5 } }, g, picked([plate])), ['cut']);
        expect(length(skin)).toBeCloseTo(length(full), 3);
    });

    it('clears a pocket only where a larger tool left material, and leaves none it can reach', () => {
        const o = pocketOp();
        o.rest = { diameter: 16, cornerRadius: 0, stockToLeave: 0 };
        const path = pocketToolpath(o, g, picked([pocket]));
        const floor = { outer: pocket.outer, holes: [] };
        const feedsBelow = pieces(path, ['cut', 'plunge', 'lead']).filter(({ from, to }) => Math.min(from[2], to[2]) < 0);
        for (const { from, to } of feedsBelow) {
            for (const q of along(from, to)) {
                expect(insideRegion(q, floor)).toBe(true);
                expect(toLoops(q, [pocket.outer]).d).toBeGreaterThanOrEqual(3 - 1e-6);
            }
        }
        const cuts = feedsBelow.filter(({ from, to, m }) => m.kind !== 'lead' && from[2] === -5 && to[2] === -5);
        const missed: P2[] = [];
        for (let x = -15; x <= 15; x += 0.25) {
            for (let y = -15; y <= 15; y += 0.25) {
                const q: P2 = [x, y];
                if (reachable(q, pocket.outer, 3, 0.25) && !reachable(q, pocket.outer, 8, 0.25) && !cuts.some(({ from, to }) => segDist(q, from, to) <= 3 + 0.02)) {
                    missed.push(q);
                }
            }
        }
        expect(missed).toEqual([]);
        // Only the corners: far less cutting than the whole pocket, and every entry is straight down in cleared air.
        const all = pocketToolpath({ ...o, rest: null }, g, picked([pocket]));
        const length = (p: Toolpath) => pieces(p, ['cut']).reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        expect(length(path)).toBeLessThan(length(all) / 3);
        for (const { from, to } of pieces(path, ['plunge'])) {
            expect(Math.hypot(to[0] - from[0], to[1] - from[1])).toBeLessThan(1e-9);
            // The tool comes down where the 16 mm tool left nothing within its reach.
            expect(reachable([to[0], to[1]], pocket.outer, 8, 0.01)).toBe(true);
        }
        // A rounded end leaves a fillet along the walls at the floor: there the rest is cut along every wall.
        const fillet = pocketToolpath({ ...o, rest: { diameter: 16, cornerRadius: 2, stockToLeave: 0 } }, g, picked([pocket]));
        expect(length(fillet)).toBeGreaterThan(length(path));
        expect(() => pocketToolpath({ ...o, rest: { diameter: 4, cornerRadius: 0, stockToLeave: 0 } }, g, picked([pocket]))).toThrow(/No pass is left/);
        expect(() => pocketToolpath({ ...o, rest: { source: 'previous', diameter: 16, cornerRadius: 0, stockToLeave: 0 } }, g, picked([pocket]))).toThrow(/previous operations/);
    });

    it('makes several pocket finishing passes at the finish feedrate, repeats the last, and can keep them to the final depth', () => {
        const o = pocketOp();
        Object.assign(o.pocket, { finishingPass: true, finishingStepover: 0.3, finishingCount: 3, finishFeed: 123, repeatFinishingPass: true, leadIn: { ...o.pocket.leadIn!, on: false }, leadOut: { ...o.pocket.leadOut!, on: false } });
        const path = pocketToolpath(o, g, picked([pocket]));
        const slow = pieces(path, ['cut']).filter(({ m }) => m.feed === 123);
        const distances = [...new Set(slow.map(({ to }) => Number(toLoops([to[0], to[1]], [pocket.outer]).d.toFixed(3))))].sort();
        expect(distances).toEqual([3, 3.3, 3.6]);
        const wall = slow.filter(({ to }) => Math.abs(toLoops([to[0], to[1]], [pocket.outer]).d - 3) < 1e-6);
        const turns = wall.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0) / (4 * 24);
        expect(turns).toBeCloseTo(2, 1);
        // The roughing stops a finishing stepover beyond the furthest finishing pass.
        // (Links onto a finishing pass's start are at the cutting feed too.)
        const starts = new Set(slow.map(({ from }) => `${from[0]} ${from[1]}`));
        const rough = pieces(path, ['cut']).filter(({ to, m }) => m.feed !== 123 && !starts.has(`${to[0]} ${to[1]}`));
        expect(Math.min(...rough.map(({ to }) => toLoops([to[0], to[1]], [pocket.outer]).d))).toBeGreaterThanOrEqual(3.9 - 1e-6);

        Object.assign(o.pocket, { multipleDepths: true, maxStepdown: 2.5, finishAtFinalDepth: true, repeatFinishingPass: false });
        const deep = pieces(pocketToolpath(o, g, picked([pocket])), ['cut']);
        expect(deep.filter(({ to, m }) => m.feed === 123 && to[2] > -5 + 1e-9)).toEqual([]);
        expect(deep.filter(({ to, m }) => m.feed === 123 && to[2] === -5).length).toBeGreaterThan(0);
        expect(Math.min(...deep.filter(({ to }) => to[2] === -2.5).map(({ to }) => toLoops([to[0], to[1]], [pocket.outer]).d))).toBeGreaterThanOrEqual(3.9 - 1e-6);
    });

    it('reduces the feed round sharp inner corners only, within the distance', () => {
        const o = contour();
        o.contour.leadIn.on = false;
        o.contour.leadOut.on = false;
        // A pocket-like opening: its corners are inner corners for the tool running inside.
        const plate: PlanarRegion = { z: -5, outer: square(40), holes: [cw(square(10))] };
        o.contour.feedOptimization = { on: true, maxChange: 25, radius: 0.25, distance: 1, feed: 50, innerOnly: true };
        const path = contourToolpath(o, g, picked([plate]));
        const slow = pieces(path, ['cut']).filter(({ m }) => m.feed === 50);
        const slowLength = slow.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        // Four sharp corners of the tool's square path inside, 1 mm either side of each.
        expect(slowLength).toBeCloseTo(8, 6);
        for (const { to } of slow) {
            expect(Math.abs(Math.abs(to[0]) - 7) < 1 + 1e-6 && Math.abs(Math.abs(to[1]) - 7) < 1 + 1e-6).toBe(true);
        }
        // Round the boss the path's corners are arcs of the tool's radius (3 mm > 0.25 mm) turning outwards: none.
        const outside = contourToolpath(o, g, picked([boss]));
        expect(pieces(outside, ['cut']).filter(({ m }) => m.feed === 50)).toEqual([]);
        // With a wider radius those arcs count, but they are outer corners: only when inner-only is off.
        o.contour.feedOptimization = { ...o.contour.feedOptimization, radius: 5 };
        expect(pieces(contourToolpath(o, g, picked([boss])), ['cut']).filter(({ m }) => m.feed === 50)).toEqual([]);
        o.contour.feedOptimization = { ...o.contour.feedOptimization, innerOnly: false };
        expect(pieces(contourToolpath(o, g, picked([boss])), ['cut']).filter(({ m }) => m.feed === 50).length).toBeGreaterThan(4);
        // Off: the path is as it was, and the time is worked out at the new feeds.
        const plain = contourToolpath({ ...o, contour: { ...o.contour, feedOptimization: { ...o.contour.feedOptimization, on: false } } }, g, picked([plate]));
        expect(path.cuttingMinutes).toBeGreaterThan(plain.cuttingMinutes);
        expect(path.moves.filter((m) => m.kind !== 'cut')).toEqual(plain.moves.filter((m) => m.kind !== 'cut'));
    });

    it('slows a pocket at the corners of its loops, including where a loop closes', () => {
        const o = pocketOp();
        o.pocket.feedOptimization = { on: true, maxChange: 25, radius: 0.1, distance: 0.5, feed: 40, innerOnly: true };
        const path = pocketToolpath(o, g, picked([pocket]));
        const slow = pieces(path, ['cut']).filter(({ m }) => m.feed === 40);
        // The outermost loop's four corners (12, 12 from the middle) are all slowed.
        for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            expect(slow.some(({ to }) => Math.hypot(to[0] - 12 * sx, to[1] - 12 * sy) < 0.5 + 1e-6)).toBe(true);
        }
        expect(loopArea(pocket.outer)).toBeGreaterThan(0);
    });

    it('slows adaptive clearing, slots and traces at their corners', () => {
        const opt = { on: true, maxChange: 25, radius: 0.25, distance: 1, feed: 40, innerOnly: true };
        const slowed = (path: Toolpath) => pieces(path, ['cut']).filter(({ m }) => m.feed === 40);
        const a = newAdaptiveOperation('a', 'A', mill());
        a.adaptive.multipleDepths = false;
        const plainA = adaptiveToolpath(a, g, picked([pocket]));
        const slowA = adaptiveToolpath({ ...a, adaptive: { ...a.adaptive, feedOptimization: opt } }, g, picked([pocket]));
        expect(slowed(plainA)).toEqual([]);
        expect(slowed(slowA).length).toBeGreaterThan(0);
        expect(slowA.moves.filter((m) => m.kind !== 'cut')).toEqual(plainA.moves.filter((m) => m.kind !== 'cut'));

        // A slot bent round a 10 mm radius: a tight curve only for a reduced feed radius above that.
        const arc = (cx: number, cy: number, r: number, from: number, to: number, n = 64): P2[] =>
            Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(from + (to - from) * i / n), cy + r * Math.sin(from + (to - from) * i / n)] as P2);
        const bent: P2[] = [
            ...arc(10, 0, 3, Math.PI, 2 * Math.PI).slice(0, -1), ...arc(0, 0, 13, 0, Math.PI / 2).slice(0, -1),
            ...arc(0, 10, 3, 0, Math.PI).slice(0, -1), ...arc(0, 0, 7, Math.PI / 2, 0).slice(0, -1),
        ];
        const slot: PlanarRegion = { z: -3, outer: loopArea(bent) > 0 ? bent : [...bent].reverse(), holes: [] };
        const s = newSlotOperation('s', 'S', mill());
        s.slot.multipleDepths = false;
        // (Where the tool turns back at an end of the slot is a corner either way.)
        const slowLength = (radius: number) => slowed(slotToolpath({ ...s, slot: { ...s.slot, feedOptimization: { ...opt, radius } } }, g, picked([slot])))
            .reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        const [tight, wide] = [slowLength(5), slowLength(20)];
        expect(tight).toBeLessThan(4 + 1e-6);
        // The whole bend: every level cut of the slot.
        const level = pieces(slotToolpath(s, g, picked([slot])), ['cut']).filter(({ from, to }) => Math.abs(from[2] - to[2]) < 1e-9)
            .reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        expect(wide).toBeCloseTo(level, 6);
        expect(level).toBeGreaterThan(10);
        expect(slowed(slotToolpath(s, g, picked([slot])))).toEqual([]);

        // A level square traced by the tool's centre: its four corners, 1 mm either side.
        const t = newTraceOperation('t', 'T', mill());
        t.trace.feedOptimization = opt;
        const chain = { points: [[0, 0, -2], [10, 0, -2], [10, 10, -2], [0, 10, -2]] as Vec3[], closed: true };
        const traced = slowed(traceToolpath(t, g, { regions: [], holes: [], chains: [chain], problems: [] }));
        const length = traced.reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
        expect(length).toBeCloseTo(8, 6);
    });

    it('leaves a path with no level cuts as it is', () => {
        const path: Toolpath = { moves: [{ kind: 'rapid', to: [0, 0, 5] }, { kind: 'plunge', to: [0, 0, -1], feed: 50 }], cuttingMinutes: 0.12, lowestZ: -1 };
        expect(reduceCornerFeeds(path, { on: true, maxChange: 25, radius: 1, distance: 1, feed: 10, innerOnly: false }, null).moves).toEqual(path.moves);
        expect(() => reduceCornerFeeds(path, { on: true, maxChange: 25, radius: 1, distance: 1, feed: 0, innerOnly: false }, null)).toThrow(/reduced feedrate/);
    });
});

/** Whether a tool of radius r, its centre kept r inside the loop, can reach q (checked on a fine grid of centres). */
function reachable(q: P2, loop: P2[], r: number, step: number): boolean {
    const region = { outer: loop, holes: [] };
    const inner = (c: P2) => insideRegion(c, region) && toLoops(c, [loop]).d >= r - 1e-9;
    if (inner(q)) {
        return true;
    }
    for (let dx = -r; dx <= r; dx += step) {
        for (let dy = -r; dy <= r; dy += step) {
            if (dx * dx + dy * dy <= r * r && inner([q[0] + dx, q[1] + dy])) {
                return true;
            }
        }
    }
    // Along the ray to the nearest point of the inner offset: the centre on the line through q and its nearest wall point.
    const near = toLoops(q, [loop]);
    const len = Math.hypot(q[0] - near.q[0], q[1] - near.q[1]);
    if (len > 1e-12) {
        const c: P2 = [near.q[0] + (q[0] - near.q[0]) / len * r, near.q[1] + (q[1] - near.q[1]) / len * r];
        return inner(c) && Math.hypot(c[0] - q[0], c[1] - q[1]) <= r + 1e-9;
    }
    return false;
}

function segDist(q: P2, a: Vec3, b: Vec3): number {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(a[0] + t * dx - q[0], a[1] + t * dy - q[1]);
}
