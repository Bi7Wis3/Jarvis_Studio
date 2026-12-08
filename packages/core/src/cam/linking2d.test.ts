// Linking and the later pass options of the 2D operations: staying down, entry and pre-drilled positions, upright
// and perpendicular leads, contour order, both ways, wall taper and sharp corners, and the pocket's ramp options.

import ClipperLib from 'clipper-lib';
import { describe, expect, it } from 'vitest';
import { adaptiveToolpath, newAdaptiveOperation } from './adaptive';
import { contourToolpath, leads, newContourOperation } from './contour';
import type { OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { wayIsCut } from './link2d';
import { insideRegion, loopArea, toLoops, toSegment } from './offset';
import { newPocketOperation, pocketToolpath } from './pocket';
import type { Move, Toolpath } from './toolpath';
import { newTool } from './tools';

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
const picked = (regions: PlanarRegion[], chains: OperationGeometry['chains'] = []): OperationGeometry => ({ regions, holes: [], problems: [], chains });
const boss: PlanarRegion = { z: -5, outer: square(10), holes: [] };
const pocket: PlanarRegion = { z: -5, outer: square(15), holes: [] };
const r = 3;

/** A contour as the tests use it: lead feeds told apart from the cutting feed, so links can be found by their feed. */
const contour = () => {
    const o = newContourOperation('c', 'Contour1', mill());
    Object.assign(o.contour, { maxStepdown: 2 });
    Object.assign(o.feeds, { cutting: 600, leadIn: 111, leadOut: 112, plunge: 150 });
    return o;
};
const pocketOp = () => {
    const o = newPocketOperation('p', 'Pocket1', mill());
    Object.assign(o.pocket, { maxStepdown: 2 });
    Object.assign(o.feeds, { cutting: 600, leadIn: 111, leadOut: 112, plunge: 150 });
    return o;
};
const pieces = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3; m: Move; i: number }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to, m, i }] : []);
const along = (a: Vec3, b: Vec3, n = 10): P2[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
const xy = (q: Vec3): P2 => [q[0], q[1]];
/** Signed distance of the tool centre from an outline (inside < 0) at every point of the feed moves below the top. */
const offOutline = (path: Toolpath, outline: P2[]): number[] => pieces(path, ['cut', 'lead', 'plunge'])
    .filter(({ from, to }) => Math.min(from[2], to[2]) < 0)
    .flatMap(({ from, to }) => along(from, to).map((q) => (insideRegion(q, { outer: outline, holes: [] }) ? -1 : 1) * toLoops(q, [outline]).d));

/**
 * The stay-down links (horizontal 'lead' moves at the given feed): each checked on its own, without the planner's
 * polygons, to run where moves before it, wholly at or below its height, have already swept the tool. Returns how many.
 */
function checkLinks(path: Toolpath, feed: number, tol: number): number {
    const moves = path.moves;
    let links = 0;
    for (let i = 1; i < moves.length; i++) {
        const m = moves[i];
        const a = moves[i - 1].to;
        if (m.kind !== 'lead' || m.feed !== feed || Math.hypot(m.to[0] - a[0], m.to[1] - a[1]) < 1e-9 || Math.abs(m.to[2] - a[2]) > 1e-9) {
            continue;
        }
        links++;
        const z = a[2];
        const cut: [P2, P2][] = [];
        for (let j = 1; j < i - 1; j++) {
            const q = moves[j];
            const p = moves[j - 1].to;
            if (q.kind === 'rapid' || q.kind === 'dwell') {
                continue;
            }
            if (Math.max(p[2], q.to[2]) <= z + 1e-9) {
                cut.push([xy(p), xy(q.to)]);
            } else if (q.to[2] <= z + 1e-9) {
                cut.push([xy(q.to), xy(q.to)]);
            }
        }
        for (const c of along(a, m.to, 20)) {
            for (let k = 0; k < 24; k++) {
                const e: P2 = [c[0] + r * Math.cos(k * Math.PI / 12), c[1] + r * Math.sin(k * Math.PI / 12)];
                const d = Math.min(...cut.map(([s, t]) => toSegment(e, s, t).d));
                expect(d).toBeLessThanOrEqual(r + tol);
            }
        }
    }
    return links;
}
/** How often the tool goes up to the retract height between its first and last cut. */
const retracts = (path: Toolpath, height = 5): number => {
    const first = path.moves.findIndex((m) => m.kind === 'cut');
    const cuts = path.moves.map((m) => m.kind === 'cut');
    const last = cuts.lastIndexOf(true);
    return path.moves.filter((m, i) => i > first && i < last && Math.abs(m.to[2] - height) < 1e-9 && path.moves[i - 1].to[2] < height - 1e-9).length;
};

describe('2D linking and later options', { timeout: 120000 }, () => {
    it('keeps a contour down between its levels where the way has been cut, lifted by the lift height', () => {
        const o = contour();
        // Straight tangential leads: the way from the end of one to the start of the next runs along the pass. (With
        // the arcs bending away from the wall, stock nothing has cut stays between their ends, and the tool retracts.)
        for (const lead of [o.contour.leadIn, o.contour.leadOut]) {
            Object.assign(lead, { sweep: 0, verticalRadius: 0 });
        }
        const arcs = contour();
        arcs.contour.keepToolDown = true;
        expect(retracts(contourToolpath(arcs, g, picked([boss])))).toBe(2);
        const off = contourToolpath(o, g, picked([boss]));
        expect(retracts(off)).toBe(2);
        o.contour.keepToolDown = true;
        const on = contourToolpath(o, g, picked([boss]));
        expect(retracts(on)).toBe(0);
        expect(checkLinks(on, 600, 0.005)).toBe(2);
        expect(Math.min(...offOutline(on, boss.outer))).toBeGreaterThanOrEqual(r - 1e-6);
        // Lifted: every link runs the lift height above the level it leaves.
        o.contour.liftHeight = 0.5;
        const lifted = contourToolpath(o, g, picked([boss]));
        const links = pieces(lifted, ['lead']).filter(({ from, to, m }) => m.feed === 600 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(links.length).toBe(2);
        for (const { to } of links) {
            expect([-2, -4].some((z) => Math.abs(to[2] - (z + 0.5)) < 1e-9)).toBe(true);
        }
        expect(checkLinks(lifted, 600, 0.005)).toBe(2);
        // A stay-down distance shorter than the way: it retracts as with the tick off.
        Object.assign(o.contour, { liftHeight: 0, stayDownDistance: 0.01 });
        expect(contourToolpath(o, g, picked([boss])).moves).toEqual(off.moves);
    });

    it('retracts where staying down would cross the part or uncut stock', () => {
        const o = contour();
        Object.assign(o.contour, { keepToolDown: true, multipleDepths: false, preserveOrder: true });
        // Two bosses: between them lies stock nothing has cut.
        const two = [{ z: -5, outer: square(6, -20, 0), holes: [] }, { z: -5, outer: square(6, 20, 0), holes: [] }];
        const path = contourToolpath(o, g, picked(two));
        expect(retracts(path)).toBe(1);
        // Round an outline and inside its opening: the way between crosses the part.
        const ring: PlanarRegion = { z: -5, outer: square(20), holes: [cw(square(8))] };
        expect(retracts(contourToolpath(o, g, picked([ring])))).toBe(1);
        checkLinks(path, 600, 0.005);
    });

    it('keeps a pocket down between passes and levels where the way has been cut', () => {
        const o = pocketOp();
        o.pocket.keepToolDown = false;
        const off = pocketToolpath(o, g, picked([pocket]));
        o.pocket.keepToolDown = true;
        const on = pocketToolpath(o, g, picked([pocket]));
        expect(retracts(off)).toBe(2);
        expect(retracts(on)).toBe(0);
        expect(checkLinks(on, 600, 0.005)).toBeGreaterThanOrEqual(2);
        expect(Math.max(...offOutline(on, pocket.outer))).toBeLessThanOrEqual(-r + 1e-6);
        // An island standing at every level: between its passes and those round it the way is cut too.
        const island: PlanarRegion = { z: -5, outer: square(20), holes: [cw(square(4, 6, 0))] };
        const withIsland = pocketToolpath(o, g, picked([island]));
        checkLinks(withIsland, 600, 0.005);
        expect(Math.min(...offOutline(withIsland, square(4, 6, 0)))).toBeGreaterThanOrEqual(r - 1e-6);
    });

    it('limits the adaptive moves across cleared area to the stay-down distance', () => {
        const o = newAdaptiveOperation('a', 'Adaptive1', mill());
        Object.assign(o.adaptive, { multipleDepths: false, tolerance: 0.1, noEngagementFeed: 777 });
        const across = (path: Toolpath) => pieces(path, ['lead']).filter(({ from, to, m }) => m.feed === 777 && Math.abs(to[2] - from[2]) < 1e-9)
            .map(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]));
        delete o.adaptive.stayDownDistance;
        const free = across(adaptiveToolpath(o, g, picked([pocket])));
        o.adaptive.stayDownDistance = 3;
        const held = across(adaptiveToolpath(o, g, picked([pocket])));
        expect(Math.max(...free)).toBeGreaterThan(3);
        expect(Math.max(...held)).toBeLessThanOrEqual(3 + 1e-9);
    });

    it('starts contour passes at the entry position and goes down pre-drilled holes', () => {
        const o = contour();
        Object.assign(o.contour, { multipleDepths: false, entryPositions: true, entryPoints: [{ kind: 'vertex', at: [12, -7, -5] }] });
        const path = contourToolpath(o, g, picked([boss]));
        const first = pieces(path, ['cut'])[0];
        expect(first.from[0]).toBeCloseTo(13, 6);
        expect(first.from[1]).toBeCloseTo(-7, 6);
        // In an opening: straight down the hole at each level, across to the pass, no ramp.
        const ring: PlanarRegion = { z: -5, outer: square(20), holes: [cw(square(6, 3, 2))] };
        const d = contour();
        Object.assign(d.contour, { ramp: true, predrilled: true, predrilledPoints: [{ kind: 'vertex', at: [3, 2, -5] }] });
        const drilled = contourToolpath(d, g, picked([ring]));
        const downs = pieces(drilled, ['plunge']).filter(({ from, to }) => Math.abs(to[0] - 3) < 1e-9 && Math.abs(to[1] - 2) < 1e-9 && from[0] === to[0] && from[1] === to[1]);
        expect(downs.map(({ to }) => to[2])).toEqual([-2, -4, -5]);
        for (const { i } of downs) {
            const next = drilled.moves[i + 1];
            expect(next.kind).toBe('lead');
            expect(Math.hypot(next.to[0] - 3, next.to[1] - 2)).toBeCloseTo(3, 4);
        }
        // Inside the opening the tool keeps its radius from it; the passes round the outside lie far from it.
        expect(offOutline(drilled, square(6, 3, 2)).every((d) => d <= -r + 1e-6 || d >= 10)).toBe(true);
    });

    it('takes a pre-drilled hole exactly where the plunge ramp goes down, on the edge of the start area', () => {
        const rect = (x0: number, x1: number, y0: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        for (const outer of [square(15), rect(-20, 20, -15, 15), rect(-10, 30, -10, 10), rect(-15.4375, 15.4375, -10.4, 10.4)]) {
            const o = pocketOp();
            o.pocket.rampType = 'plunge';
            const plunged = pocketToolpath(o, g, picked([{ z: -5, outer, holes: [] }]));
            const at = pieces(plunged, ['plunge'])[0].to;
            // On the first pass's loop, and a hair off it as a pick may be.
            for (const dx of [0, 4e-4]) {
                Object.assign(o.pocket, { rampType: 'predrill', predrilled: true, predrilledPoints: [{ kind: 'face', at: [at[0] + dx, at[1], -5] }] });
                const path = pocketToolpath(o, g, picked([{ z: -5, outer, holes: [] }]));
                const downs = pieces(path, ['plunge']).filter(({ from, to }) => from[0] === to[0] && from[1] === to[1]);
                expect(downs.length).toBeGreaterThan(0);
                expect(Math.hypot(downs[0].to[0] - at[0], downs[0].to[1] - at[1])).toBeLessThan(1e-3);
            }
        }
    });

    it('enters pockets down pre-drilled holes, by the Predrill ramp, and ramps at entry positions', () => {
        const o = pocketOp();
        Object.assign(o.pocket, { keepToolDown: false, rampType: 'predrill' });
        expect(() => pocketToolpath(o, g, picked([pocket]))).toThrow(/pre-drilled positions/);
        Object.assign(o.pocket, { predrilled: true, predrilledPoints: [{ kind: 'vertex', at: [0, 0, -5] }] });
        const path = pocketToolpath(o, g, picked([pocket]));
        const downs = pieces(path, ['plunge']).filter(({ from, to }) => to[0] === 0 && to[1] === 0 && from[0] === 0 && from[1] === 0);
        expect(downs.map(({ to }) => to[2])).toEqual([-2, -4, -5]);
        // A hole away from where the pocket starts (its middle) cannot be used.
        o.pocket.predrilledPoints = [{ kind: 'vertex', at: [10, 10, -5] }];
        expect(() => pocketToolpath(o, g, picked([pocket]))).toThrow(/No pre-drilled position lies where the pocket starts/);
        // An island over the middle: each place named is one a hole would do for (away from the island), until all
        // the starts have holes and the pocket goes down each.
        const ringed: PlanarRegion = { z: -5, outer: square(15), holes: [cw(square(4))] };
        const asked: P2[] = [];
        o.pocket.predrilledPoints = [{ kind: 'vertex', at: [100, 100, -5] }];
        let ring: Toolpath | null = null;
        while (!ring && asked.length < 10) {
            try {
                ring = pocketToolpath(o, g, picked([ringed]));
            } catch (e) {
                const m = String(e).match(/around X(-?[\d.]+) Y(-?[\d.]+)/)!;
                asked.push([Number(m[1]), Number(m[2])]);
                o.pocket.predrilledPoints.push({ kind: 'vertex', at: [asked[asked.length - 1][0], asked[asked.length - 1][1], -5] });
            }
        }
        expect(ring).not.toBeNull();
        for (const q of asked) {
            expect(Math.max(Math.abs(q[0]), Math.abs(q[1]))).toBeGreaterThanOrEqual(4 + r);
            expect(pieces(ring!, ['plunge']).some(({ from, to }) => to[0] === q[0] && to[1] === q[1] && from[0] === q[0] && from[1] === q[1])).toBe(true);
        }
        o.pocket.predrilledPoints = [{ kind: 'vertex', at: [10, 10, -5] }];
        // An entry position: the helix centred on it. (A stepover of 4 leaves the first pass round a square 8 wide.)
        Object.assign(o.pocket, { stepover: 4, rampType: 'helix', predrilled: false, entryPositions: true, entryPoints: [{ kind: 'face', at: [0.5, -0.3, -5] }], helixDiameter: 2 });
        const helix = pieces(pocketToolpath(o, g, picked([pocket])), ['plunge']).filter(({ from, to }) => to[2] < from[2] - 1e-9 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(helix.length).toBeGreaterThan(10);
        for (const { to } of helix) {
            expect(Math.hypot(to[0] - 0.5, to[1] + 0.3)).toBeCloseTo(1, 6);
        }
    });

    it('enters adaptive clearing down a pre-drilled hole or by a helix at the entry position', () => {
        const o = newAdaptiveOperation('a', 'Adaptive1', mill());
        Object.assign(o.adaptive, { multipleDepths: false, tolerance: 0.1, predrilled: true, predrilledPoints: [{ kind: 'vertex', at: [4, 3, -5] }] });
        const path = adaptiveToolpath(o, g, picked([pocket]));
        const firstFeed = path.moves.find((m) => m.feed !== undefined)!;
        expect(firstFeed.kind).toBe('plunge');
        expect(firstFeed.to).toEqual([4, 3, -5]);
        Object.assign(o.adaptive, { predrilled: false, entryPositions: true, entryPoints: [{ kind: 'vertex', at: [-4, 2, -5] }] });
        const helix = adaptiveToolpath(o, g, picked([pocket]));
        const ramp = pieces(helix, ['plunge']).filter(({ from, to }) => to[2] < from[2] - 1e-9 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(ramp.length).toBeGreaterThan(5);
        for (const { to } of ramp) {
            expect(Math.hypot(to[0] + 4, to[1] - 2)).toBeCloseTo(o.adaptive.helixDiameter / 2, 6);
        }
    });

    it('comes down onto the leads along upright arcs and leaves them so', () => {
        const o = contour();
        Object.assign(o.contour, { multipleDepths: false });
        o.contour.leadIn.verticalRadius = 1;
        const path = contourToolpath(o, g, picked([boss]));
        const plunge = pieces(path, ['plunge'])[0];
        expect(plunge.to[2]).toBeCloseTo(-4, 9);
        // The arc: on a quarter circle of radius 1 about the lead's start, one up from the level.
        const arc: Vec3[] = [];
        for (let i = plunge.i + 1; path.moves[i].kind === 'lead' && path.moves[i].to[2] > -5 - 1e-9 && arc.length < 1000; i++) {
            arc.push(path.moves[i].to);
            if (Math.abs(path.moves[i].to[2] + 5) < 1e-9) {
                break;
            }
        }
        const foot = arc[arc.length - 1];
        expect(foot[2]).toBeCloseTo(-5, 9);
        expect(Math.hypot(foot[0] - plunge.to[0], foot[1] - plunge.to[1])).toBeCloseTo(1, 6);
        for (const q of arc) {
            const across = Math.hypot(q[0] - foot[0], q[1] - foot[1]);
            expect(Math.hypot(across, q[2] - (-5 + 1))).toBeCloseTo(1, 2);
        }
        // Same as lead-in: up off the lead-out the same way.
        const rises = pieces(path, ['lead']).filter(({ from, to }) => to[2] > from[2] + 1e-9);
        expect(Math.max(...rises.map(({ to }) => to[2]))).toBeCloseTo(-4, 9);
        expect(Math.min(...offOutline(path, boss.outer))).toBeGreaterThanOrEqual(r - 1e-6);
        // Pocket: up off the finishing pass's lead-out along an upright arc, its foot inside the pocket.
        const p = pocketOp();
        Object.assign(p.pocket, { multipleDepths: false, keepToolDown: false, finishingPass: true, sameAsLeadIn: false });
        p.pocket.leadIn = { ...p.pocket.leadIn!, verticalRadius: 1 };
        p.pocket.leadOut = { ...p.pocket.leadOut!, verticalRadius: 1 };
        const pp = pocketToolpath(p, g, picked([pocket]));
        const up = pieces(pp, ['lead']).filter(({ from, to }) => to[2] > from[2] + 1e-9);
        expect(up.length).toBeGreaterThan(3);
        expect(Math.max(...up.map(({ to }) => to[2]))).toBeCloseTo(-4, 9);
        p.pocket.leadOut.verticalRadius = 0;
        expect(pieces(pocketToolpath(p, g, picked([pocket])), ['lead']).filter(({ from, to }) => to[2] > from[2] + 1e-9).length).toBe(0);
        expect(Math.max(...offOutline(pp, pocket.outer))).toBeLessThanOrEqual(-r + 1e-6);
    });

    it('points the straight piece of a perpendicular lead straight away from the pass', () => {
        const lead = { on: true, radius: 2, sweep: 45, length: 3, perpendicular: true };
        const { into, out } = leads([0, 0], [1, 0], true, lead, 1, 0.001);
        // Away on the left of travel along +X: +Y.
        expect(into[0][0]).toBeCloseTo(into[1][0], 9);
        expect(into[0][1] - into[1][1]).toBeCloseTo(3, 9);
        expect(out[out.length - 1][0]).toBeCloseTo(out[out.length - 2][0], 9);
        const plain = leads([0, 0], [1, 0], true, { ...lead, perpendicular: false }, 1, 0.001);
        expect(Math.abs(plain.into[0][0] - plain.into[1][0])).toBeGreaterThan(1);
    });

    it('cuts every other contour pass the other way round with Both ways', () => {
        const o = contour();
        o.contour.bothWays = true;
        const path = contourToolpath(o, g, picked([boss]));
        const signs = [-2, -4, -5].map((z) => Math.sign(loopArea(pieces(path, ['cut']).filter(({ from, to }) => from[2] === z && to[2] === z).map(({ to }) => xy(to)))));
        expect(signs[0]).toBe(-signs[1]);
        expect(signs[1]).toBe(-signs[2]);
        expect(Math.min(...offOutline(path, boss.outer))).toBeGreaterThanOrEqual(r - 1e-6);
        // Beside an open line: back and forth, staying down at the ends.
        const line = { points: [[-20, 0, -3], [20, 0, -3]] as Vec3[], closed: false };
        Object.assign(o.contour, { keepToolDown: true, maxStepdown: 1 });
        o.contour.leadIn.on = false;
        o.contour.leadOut.on = false;
        const open = contourToolpath(o, g, picked([], [line]));
        const dirs = [-1, -2, -3].map((z) => {
            const cuts = pieces(open, ['cut']).filter(({ to }) => Math.abs(to[2] - z) < 1e-9);
            return Math.sign(cuts[cuts.length - 1].to[0] - cuts[0].from[0]);
        });
        expect(dirs[0]).toBe(-dirs[1]);
        expect(dirs[1]).toBe(-dirs[2]);
        expect(retracts(open)).toBe(0);
    });

    it('orders contours by depth, by step and nearest first', () => {
        const three = [{ z: -5, outer: square(5, -30, 0), holes: [] }, { z: -5, outer: square(5, 30, 0), holes: [] }, { z: -5, outer: square(5, 0, 0), holes: [] }];
        const o = contour();
        o.contour.preserveOrder = true;
        const centreOf = (path: Toolpath) => pieces(path, ['cut']).map(({ to }) => to[0] < -15 ? -30 : to[0] > 15 ? 30 : 0).filter((c, i, all) => i === 0 || c !== all[i - 1]);
        expect(centreOf(contourToolpath(o, g, picked(three)))).toEqual([-30, 30, 0]);
        o.contour.preserveOrder = false;
        expect(centreOf(contourToolpath(o, g, picked(three)))).toEqual([-30, 0, 30]);
        // By depth: every outline at a level before the next level down.
        o.contour.orderByDepth = true;
        const zs = pieces(contourToolpath(o, g, picked(three)), ['cut']).map(({ to }) => to[2]);
        expect(zs.every((z, i) => i === 0 || z <= zs[i - 1] + 1e-9)).toBe(true);
        // By step: the roughing pass to full depth before the pass on the wall.
        const s = contour();
        Object.assign(s.contour, { roughingPasses: true, roughingCount: 1, roughingStepover: 2, orderByStep: true });
        const order = pieces(contourToolpath(s, g, picked([boss])), ['cut']).map(({ to }) => `${Math.round(toLoops(xy(to), [boss.outer]).d)} ${to[2]}`)
            .filter((k, i, all) => i === 0 || k !== all[i - 1]);
        expect(order).toEqual(['5 -2', '5 -4', '5 -5', '3 -2', '3 -4', '3 -5']);
    });

    it('moves each level towards the material by the wall taper, the outline holding at the bottom', () => {
        const o = contour();
        o.contour.taperAngle = 10;
        o.contour.leadIn.on = false;
        o.contour.leadOut.on = false;
        const path = contourToolpath(o, g, picked([boss]));
        const t = Math.tan(10 * Math.PI / 180);
        for (const z of [-2, -4, -5]) {
            const ds = pieces(path, ['cut']).filter(({ from, to }) => from[2] === z && to[2] === z).flatMap(({ from, to }) => along(from, to)).map((q) => toLoops(q, [boss.outer]).d);
            const want = r - (z + 5) * t;
            expect(Math.min(...ds)).toBeGreaterThanOrEqual(want - 1e-6);
            expect(Math.min(...ds)).toBeLessThan(want + 1e-3);
        }
        o.contour.taperAngle = 60;
        expect(() => contourToolpath(o, g, picked([boss]))).toThrow(/wall taper/);
    });

    it('carries the sides of the pass on to sharp outer corners when asked', () => {
        const o = contour();
        Object.assign(o.contour, { multipleDepths: false, cornerMode: 'sharp' });
        o.contour.leadIn.on = false;
        o.contour.leadOut.on = false;
        const path = contourToolpath(o, g, picked([boss]));
        const ds = pieces(path, ['cut']).flatMap(({ from, to }) => along(from, to)).map((q) => toLoops(q, [boss.outer]).d);
        expect(Math.min(...ds)).toBeGreaterThanOrEqual(r - 1e-6);
        expect(Math.max(...ds)).toBeCloseTo(r * Math.SQRT2, 3);
        const round = contourToolpath({ ...o, contour: { ...o.contour, cornerMode: 'roll' } }, g, picked([boss]));
        expect(Math.max(...pieces(round, ['cut']).map(({ to }) => toLoops(xy(to), [boss.outer]).d))).toBeLessThan(r + 0.02);
    });

    it('leaves a round outline as it is in the sharp corner mode, outside and inside, closed and open', () => {
        // A circle of radius 10 in pieces within the tolerance (0.01), as the kernel gives it.
        const n = 128;
        const ring: P2[] = Array.from({ length: n }, (_, i) => [10 * Math.cos(2 * Math.PI * i / n), 10 * Math.sin(2 * Math.PI * i / n)]);
        const arc = ring.slice(0, n / 2 + 1).map((q): Vec3 => [q[0], q[1], -5]);
        for (const region of [{ z: -5, outer: ring, holes: [] }, { z: -5, outer: [], holes: [cw(ring)] }]) {
            const o = contour();
            const roll = contourToolpath(o, g, picked([region]));
            o.contour.cornerMode = 'sharp';
            expect(contourToolpath(o, g, picked([region])).moves).toEqual(roll.moves);
        }
        const o = contour();
        const open = picked([], [{ points: arc, closed: false }]);
        const roll = contourToolpath(o, g, open);
        o.contour.cornerMode = 'sharp';
        expect(contourToolpath(o, g, open).moves).toEqual(roll.moves);
    });

    it('makes sharp corners only where the outline turns, a shallow one too, never nearer the outline than the tool radius', () => {
        // A box whose top rises 10 degrees to a ridge in the middle; and an L-shaped opening with one inside corner.
        const rise = 20 * Math.tan(10 * Math.PI / 180);
        const roof: P2[] = [[-20, -10], [20, -10], [20, 10], [0, 10 + rise], [-20, 10]];
        const ell: P2[] = [[0, 0], [30, 0], [30, 12], [12, 12], [12, 30], [0, 30]];
        const o = contour();
        Object.assign(o.contour, { multipleDepths: false, cornerMode: 'sharp' });
        o.contour.leadIn.on = false;
        o.contour.leadOut.on = false;
        const cut = (region: PlanarRegion, outline: P2[]) => {
            const path = contourToolpath(o, g, picked([region]));
            const pts = pieces(path, ['cut']).flatMap(({ from, to }) => along(from, to, 50));
            return { corners: pieces(path, ['cut']).length, ds: pts.map((q) => toLoops(q, [outline]).d), pts };
        };
        const outside = cut({ z: -5, outer: roof, holes: [] }, roof);
        expect(Math.min(...outside.ds)).toBeGreaterThanOrEqual(r - 1e-6);
        // The ridge turns 20 degrees: the sides carried on to meet r / cos(10 degrees) above it, not rolled round it.
        const ridge = Math.max(...outside.pts.filter((q) => Math.abs(q[0]) < 1).map((q) => q[1]));
        expect(ridge).toBeCloseTo(10 + rise + r / Math.cos(10 * Math.PI / 180), 4);
        // The two square corners below and the two 100 degree ones at the eaves sharp as well: no rolled arcs.
        expect(outside.corners).toBeLessThan(12);
        const inside = cut({ z: -5, outer: [], holes: [cw(ell)] }, ell);
        expect(Math.min(...inside.ds)).toBeGreaterThanOrEqual(r - 1e-6);
        // The inside corner of the L (12, 12): the pass runs into the corner of the two sides at (9, 9), r * sqrt(2) from it.
        expect(Math.min(...inside.pts.map((q) => Math.hypot(q[0] - 9, q[1] - 9)))).toBeLessThan(1e-6);
        expect(Math.max(...inside.ds)).toBeCloseTo(r * Math.SQRT2, 4);
    });

    it('keeps the pocket helix the radial clearance from the walls, down to the minimum ramp diameter, and leaves cusps when allowed', () => {
        // 7.4 mm wide: the tool's centre has 1.4 mm.
        const slot: PlanarRegion = { z: -5, outer: [[-20, -3.7], [20, -3.7], [20, 3.7], [-20, 3.7]], holes: [] };
        const o = pocketOp();
        Object.assign(o.pocket, { multipleDepths: false, keepToolDown: false });
        const helixMoves = (path: Toolpath) => pieces(path, ['plunge']).filter(({ from, to }) => to[2] < from[2] - 1e-9 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(helixMoves(pocketToolpath(o, g, picked([slot]))).length).toBeGreaterThan(5);
        o.pocket.minRampDiameter = 2;
        expect(helixMoves(pocketToolpath(o, g, picked([slot]))).length).toBe(0);
        // Radial clearance: the helix keeps 2 inside the first pass (round a square 8 wide with a stepover of 4).
        Object.assign(o.pocket, { minRampDiameter: 0.6, helixDiameter: 30, stepover: 4 });
        const reach = (path: Toolpath) => Math.max(...helixMoves(path).map(({ to }) => Math.max(Math.abs(to[0]), Math.abs(to[1]))));
        expect(reach(pocketToolpath(o, g, picked([pocket])))).toBeGreaterThan(3.5);
        o.pocket.rampRadialClearance = 2;
        const wide = pocketToolpath(o, g, picked([pocket]));
        expect(helixMoves(wide).length).toBeGreaterThan(5);
        expect(reach(wide)).toBeLessThanOrEqual(4 - 2 + 1e-6);
        expect(reach(wide)).toBeGreaterThan(1.5);
        // Cusps: no extra passes, so fewer moves; still nothing nearer the walls than the tool's radius.
        // (A stepover of 5.7 with a 6 mm tool leaves ridges between the passes that the extra passes take away.)
        const p = pocketOp();
        Object.assign(p.pocket, { multipleDepths: false, stepover: 5.7 });
        const full = pocketToolpath(p, g, picked([pocket]));
        p.pocket.allowCusps = true;
        const cusps = pocketToolpath(p, g, picked([pocket]));
        expect(cusps.moves.length).toBeLessThan(full.moves.length);
        expect(Math.max(...offOutline(cusps, pocket.outer))).toBeLessThanOrEqual(-r + 1e-6);
    });

    it('orders adaptive pockets by depth and reaches further into tapered walls at higher levels', () => {
        const two = [{ z: -5, outer: square(8, -20, 0), holes: [] }, { z: -5, outer: square(8, 20, 0), holes: [] }];
        const o = newAdaptiveOperation('a', 'Adaptive1', mill());
        Object.assign(o.adaptive, { tolerance: 0.1, maxStepdown: 2.5, orderByDepth: true });
        const zs = pieces(adaptiveToolpath(o, g, picked(two)), ['cut']).map(({ to }) => to[2]);
        expect(zs.every((z, i) => i === 0 || z <= zs[i - 1] + 1e-9)).toBe(true);
        o.adaptive.orderByDepth = false;
        const plain = pieces(adaptiveToolpath(o, g, picked(two)), ['cut']).map(({ to }) => to[2]);
        expect(plain.some((z, i) => i > 0 && z > plain[i - 1] + 1e-9)).toBe(true);
        // Taper: the wall pass at -2.5 stands 2.5 x tan(10) further out than at the bottom, and never past it.
        const t = Math.tan(10 * Math.PI / 180);
        Object.assign(o.adaptive, { taperAngle: 10 });
        const path = adaptiveToolpath(o, g, picked([pocket]));
        for (const z of [-2.5, -5]) {
            const reach = Math.max(...pieces(path, ['cut', 'lead']).filter(({ to }) => to[2] === z).map(({ to }) => Math.max(Math.abs(to[0]), Math.abs(to[1]))));
            const want = 15 - r + (z + 5) * t;
            expect(reach).toBeLessThanOrEqual(want + 1e-4);
            expect(reach).toBeGreaterThan(want - 0.1);
        }
    });

    it('answers whether the way is cut as the plain polygon check does, quickly or not', () => {
        // The check as it was first built: every piece near the way swept and joined, the way taken away from it.
        const S = 1e5;
        const sweep = (lines: P2[][], rr: number, arc: number) => {
            const co = new ClipperLib.ClipperOffset(2, Math.max(arc, 1e-5) * S);
            for (const line of lines) {
                const path = line.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
                if (path.length === 1 || (path.length === 2 && path[0].X === path[1].X && path[0].Y === path[1].Y)) {
                    path.splice(1, path.length - 1, { X: path[0].X + 1, Y: path[0].Y });
                }
                co.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
            }
            const out: ClipperLib.Paths = [];
            co.Execute(out, rr * S);
            return out;
        };
        const plain = (moves: Move[], a: P2, b: P2, z: number, rr: number, tol: number): boolean => {
            const lo = [Math.min(a[0], b[0]) - 2 * rr - 1e-6, Math.min(a[1], b[1]) - 2 * rr - 1e-6];
            const hi = [Math.max(a[0], b[0]) + 2 * rr + 1e-6, Math.max(a[1], b[1]) + 2 * rr + 1e-6];
            const lines: P2[][] = [];
            for (let i = 1; i < moves.length; i++) {
                const m = moves[i];
                const p = moves[i - 1].to;
                const q = m.to;
                if (m.kind === 'rapid' || m.kind === 'dwell' || Math.max(p[0], q[0]) < lo[0] || Math.min(p[0], q[0]) > hi[0] || Math.max(p[1], q[1]) < lo[1] || Math.min(p[1], q[1]) > hi[1]) {
                    continue;
                }
                if (Math.max(p[2], q[2]) <= z + 1e-9) {
                    lines.push([xy(p), xy(q)]);
                } else if (q[2] <= z + 1e-9) {
                    lines.push([xy(q)]);
                } else if (p[2] <= z + 1e-9) {
                    lines.push([xy(p)]);
                }
            }
            if (!lines.length) {
                return false;
            }
            const c = new ClipperLib.Clipper(0);
            c.AddPaths(sweep([[a, b]], rr, Math.max(tol / 8, 1e-5)), ClipperLib.PolyType.ptSubject, true);
            c.AddPaths(sweep(lines, rr + Math.max(tol / 4, 1e-5), Math.max(tol / 8, 1e-5)), ClipperLib.PolyType.ptClip, true);
            const out: ClipperLib.Paths = [];
            c.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
            return out.every((path) => Math.abs(ClipperLib.Clipper.Area(path)) < 4);
        };
        // Passes as a pocket cuts them at one level: straight rows across, and the pass round an island of many
        // points, as read off a curved face; then a level below, and a retract and plunge between.
        const moves: Move[] = [{ kind: 'rapid', to: [-14, -9, 5] }, { kind: 'plunge', to: [-14, -9, -2], feed: 150 }];
        const n = 138;
        for (const z of [-2, -4]) {
            moves.push({ kind: 'plunge', to: [-14, -9, z], feed: 150 });
            for (let row = 0; row < 4; row++) {
                const y = -9 + row * 2.5;
                moves.push({ kind: 'cut', to: [row % 2 ? -14 : 14, y, z], feed: 600 }, { kind: 'cut', to: [row % 2 ? -14 : 14, y + 2.5, z], feed: 600 });
            }
            for (let i = 0; i <= n; i++) {
                const t = 2 * Math.PI * i / n;
                const w = 7 * (1 + 0.05 * Math.sin(9 * t));
                moves.push({ kind: 'cut', to: [w * Math.cos(t), w * Math.sin(t), z], feed: 600 });
            }
            moves.push({ kind: 'rapid', to: [7, 0, 5] }, { kind: 'rapid', to: [-14, -9, 5] });
        }
        let seed = 11;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const answers = { cut: 0, not: 0 };
        for (let q = 0; q < 75; q++) {
            const k = 2 + Math.floor(rnd() * (moves.length - 2));
            const at = moves[k - 1].to;
            if (at[2] > -1) {
                q--;
                continue;
            }
            const a = xy(at);
            const next = moves[Math.min(moves.length - 1, k + Math.floor(rnd() * 60))].to;
            // Along the passes already cut, across to a later pass, or a short way anywhere.
            const pick = q % 3;
            const back = moves[Math.max(1, k - 1 - Math.floor(rnd() * 60))].to;
            const b: P2 = pick === 0 ? xy(back) : pick === 1 ? xy(next) : [a[0] + (rnd() - 0.5) * 3, a[1] + (rnd() - 0.5) * 3];
            const tol = [0.01, 0.001, 0.05][Math.floor(q / 3) % 3];
            const before = moves.slice(0, k);
            const want = plain(before, a, b, at[2], r, tol);
            expect(wayIsCut(before, a, b, at[2], r, tol)).toBe(want);
            answers[want ? 'cut' : 'not']++;
        }
        // Both answers were asked for.
        expect(answers.cut).toBeGreaterThan(15);
        expect(answers.not).toBeGreaterThan(15);
    });
});
