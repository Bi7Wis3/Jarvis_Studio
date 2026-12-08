// 2D adaptive clearing: a pocket cleared by passes that each move the cleared area out by about the optimal load, so
// the tool never takes the full-width cut a plain offset pocket takes in its first ring and in its corners.
//
// C is the area the tool has cleared so far at a level (Clipper polygons, the union of the tool swept along every
// move). The next pass runs along the boundary of G = C shrunk by (tool radius - load), rounded, and kept inside the
// tool-centre area A; only the stretches of it whose tool still meets material are cut, each led into and out of
// along the pass itself through cleared area.
//
// Engagement. For a tool centre p in G the disc of radius (R - load) about p lies in C, so all fresh material inside
// the tool lies within `load` of the cleared area: the radial depth never exceeds the load. Across the direction of
// travel the fresh material spans the load on straight stretches and on bends towards the material; on a bend away
// from it of radius rho it spans W(rho, step) = step * (2R + 2 rho - step) / (2 rho). G is opened by
// rho0 = (2R - load) / (2 (k - 1)) with k = 1.5, which makes W = 1.5 x load, after being kept inside A, so the bend
// where a pass leaves a wall or island for the front is rounded too. There the tool arrives along the wall rather than
// along the bend, so part of the crescent behind it is still uncut: the tests measure up to 2 x load in open pockets
// and 2.5 x load where a pass leaves the edge of a place narrower than 2 rho0 (beside an island). Such narrow places get
// passes rounded by rho0 / 2, then the minimum cutting radius, each with the step that keeps W at 1.5 x load, and last
// with no rounding and the step whose head-on chord is 1.5 x load; there nothing better than R + step / 2 is proven.
// Rounding the pass's inside corners (closing by the minimum cutting radius r) moves the tool up to
// r (1 / sin(a / 2) - 1) nearer a spike of material of angle a: deeper, but only into that thin spike. The entry ramp
// is the only full-width cut; in a channel too narrow for a helix the ramp's straight stretch is cut full width, and
// where the channel bends the part beyond the stretch is cut at up to the full width.

import ClipperLib from 'clipper-lib';
import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type AdaptiveOperation, type JobGeometry } from './job';
import { pickedXY } from './link2d';
import { arcPieces, newFeedOptimization, pathWriter, reduceCornerFeeds, where } from './moves';
import { insideRegion, loopMiddle, offsetRegions, oriented, regionLoops, safeOffset, toLoops, type Region2 } from './offset';
import { depthLevels, type Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

export function newAdaptiveOperation(id: string, name: string, tool: CamTool): AdaptiveOperation {
    const face = newFaceOperation(id, name, tool);
    const k = unitScale(tool);
    const diameter = num(tool.body, 'diameter') * k;
    const flat = diameter - 2 * num(tool.body, 'corner-radius') * k;
    const round = (v: number) => Number(v.toFixed(4));
    let load = 0.2 * diameter;
    if (flat > 0 && flat < load) {
        load = flat;
    }
    return {
        id,
        name,
        type: 'adaptive2d',
        suppressed: false,
        tool,
        feeds: face.feeds,
        heights: {
            clearance: { mode: 'retract', offset: 10 },
            retract: { mode: 'stock top', offset: 5 },
            feed: { mode: 'top', offset: 5 },
            top: { mode: 'stock top', offset: 0 },
            bottom: { mode: 'contour', offset: 0 },
        },
        linking: face.linking,
        geometry: { faces: [] },
        adaptive: {
            tolerance: 0.05,
            // Light: the owner's router has backlash.
            optimalLoad: round(load),
            minCuttingRadius: round(0.1 * diameter),
            multipleDepths: true,
            maxStepdown: round(Math.max(0.1, diameter / 2)),
            direction: 'climb',
            // Off, so parts come out to size, as with the pocket.
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
            rampAngle: 2,
            helixDiameter: round(0.9 * diameter),
            rampClearance: 1,
            liftHeight: 0.5,
            noEngagementFeed: face.feeds.cutting,
            feedOptimization: newFeedOptimization(face.feeds.cutting),
            stayDownDistance: 25,
            entryPositions: false,
            entryPoints: [],
            predrilled: false,
            predrilledPoints: [],
            orderByDepth: false,
            taperAngle: 0,
        },
    };
}

/** One step of the plan in XY; the same plan is cut at every depth level with the same islands standing. */
type Step =
    | { type: 'helix'; centre: P2; radius: number; endAngle: number }
    /** Down in zigzags along a to b, then across at the level; ends at a. */
    | { type: 'ramp'; a: P2; b: P2 }
    /** Up by the lift height, across through cleared area, and down. */
    | { type: 'lift'; to: P2 }
    /** Up to the retract height, across, and down into cleared area. */
    | { type: 'jump'; to: P2 }
    | { type: 'path'; lead: P2[]; cut: P2[]; out: P2[] };

// Clipper works in integers of 0.00001 mm, as in offset.ts.
const SCALE = 1e5;
type Paths = ClipperLib.Paths;
const toPath = (loop: P2[]): ClipperLib.Path => loop.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path: ClipperLib.Path): P2[] => path.map((q) => [q.X / SCALE, q.Y / SCALE] as P2);

const pathsOf = (regions: Region2[]): Paths => regions.flatMap((r) => r.outer.length < 3 ? [] : [
    toPath(oriented(r.outer, true)),
    ...r.holes.filter((h) => h.length >= 3).map((h) => toPath(oriented(h, false))),
]);

/** Closed polygons grown (delta > 0) or shrunk, with round corners. */
function grow(paths: Paths, delta: number, arc: number): Paths {
    if (!paths.length) {
        return [];
    }
    const co = new ClipperLib.ClipperOffset(2, Math.max(arc, 1e-5) * SCALE);
    co.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
    const out: Paths = [];
    co.Execute(out, delta * SCALE);
    return out;
}

/** The area within r of the polylines: what a tool of radius r clears running along them. */
function sweep(lines: P2[][], r: number, arc: number): Paths {
    const co = new ClipperLib.ClipperOffset(2, Math.max(arc, 1e-5) * SCALE);
    for (const line of lines) {
        if (line.length >= 2) {
            co.AddPath(toPath(line), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
        }
    }
    const out: Paths = [];
    co.Execute(out, r * SCALE);
    return out;
}

function boolean(a: Paths, b: Paths, type: ClipperLib.ClipType): Paths {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(a, ClipperLib.PolyType.ptSubject, true);
    c.AddPaths(b, ClipperLib.PolyType.ptClip, true);
    const out: Paths = [];
    c.Execute(type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return out;
}

function regionsOf(paths: Paths): Region2[] {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(paths, ClipperLib.PolyType.ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    c.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    const out: Region2[] = [];
    const visit = (node: ClipperLib.PolyNode) => {
        const outer = fromPath(node.Contour());
        const holes: P2[][] = [];
        for (const h of node.Childs()) {
            const hole = fromPath(h.Contour());
            if (hole.length >= 3) {
                holes.push(oriented(hole, false));
            }
            h.Childs().forEach(visit);
        }
        if (outer.length >= 3) {
            out.push({ outer: oriented(outer, true), holes });
        }
    };
    tree.Childs().forEach(visit);
    return out;
}

/** Fast point and segment tests against a set of loops (even-odd), with the edges sorted into bands of Y. */
interface Area {
    has(q: P2): boolean;
    /** Whether the straight move a to b stays inside (touching the loops counts as inside). */
    holds(a: P2, b: P2): boolean;
}

function areaOf(loops: P2[][]): Area {
    const ax: number[] = [];
    const ay: number[] = [];
    const bx: number[] = [];
    const by: number[] = [];
    let lo = Infinity;
    let hi = -Infinity;
    for (const loop of loops) {
        loop.forEach((a, i) => {
            const b = loop[(i + 1) % loop.length];
            ax.push(a[0]);
            ay.push(a[1]);
            bx.push(b[0]);
            by.push(b[1]);
            lo = Math.min(lo, a[1]);
            hi = Math.max(hi, a[1]);
        });
    }
    const count = ax.length;
    if (!count) {
        return { has: () => false, holds: () => false };
    }
    const n = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt(count) * 2)));
    const h = Math.max((hi - lo) / n, 1e-9);
    const band = (y: number) => Math.max(0, Math.min(n - 1, Math.floor((y - lo) / h)));
    const bands: number[][] = Array.from({ length: n }, () => []);
    for (let e = 0; e < count; e++) {
        for (let k = band(Math.min(ay[e], by[e])); k <= band(Math.max(ay[e], by[e])); k++) {
            bands[k].push(e);
        }
    }
    const has = (q: P2): boolean => {
        if (q[1] < lo || q[1] > hi) {
            return false;
        }
        let inside = false;
        for (const e of bands[band(q[1])]) {
            if ((ay[e] > q[1]) !== (by[e] > q[1]) && q[0] < (bx[e] - ax[e]) * (q[1] - ay[e]) / (by[e] - ay[e]) + ax[e]) {
                inside = !inside;
            }
        }
        return inside;
    };
    const seen = new Int32Array(count).fill(-1);
    let stamp = 0;
    const holds = (a: P2, b: P2): boolean => {
        stamp++;
        const rx = b[0] - a[0];
        const ry = b[1] - a[1];
        const eps = 1e-9;
        for (let k = band(Math.min(a[1], b[1])); k <= band(Math.max(a[1], b[1])); k++) {
            for (const e of bands[k]) {
                if (seen[e] === stamp) {
                    continue;
                }
                seen[e] = stamp;
                const sx = bx[e] - ax[e];
                const sy = by[e] - ay[e];
                const den = rx * sy - ry * sx;
                if (Math.abs(den) < 1e-18) {
                    continue;
                }
                const wx = ax[e] - a[0];
                const wy = ay[e] - a[1];
                const t = (wx * sy - wy * sx) / den;
                const u = (wx * ry - wy * rx) / den;
                if (t > eps && t < 1 - eps && u >= -eps && u <= 1 + eps) {
                    return false;
                }
            }
        }
        return has([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    };
    return { has, holds };
}

/** The closed loop with points added so no piece is longer than s. */
function densify(loop: P2[], s: number): P2[] {
    const out: P2[] = [];
    loop.forEach((a, i) => {
        const b = loop[(i + 1) % loop.length];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / s));
        for (let j = 0; j < n; j++) {
            out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
        }
    });
    return out;
}

/** A closed loop simplified as a polyline from its first point back to it. */
const simplifyLoop = (loop: P2[], eps: number): P2[] => loop.length < 8 ? loop : simplify([...loop, loop[0]], eps).slice(0, -1);

const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The polyline without the points that lie within eps of the straight line past them (Douglas-Peucker). */
function simplify(line: P2[], eps: number): P2[] {
    if (line.length < 3) {
        return line;
    }
    const keep = new Uint8Array(line.length);
    keep[0] = 1;
    keep[line.length - 1] = 1;
    const stack: [number, number][] = [[0, line.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop()!;
        const [a, b] = [line[i], line[j]];
        const l = dist(a, b);
        let worst = -1;
        let at = -1;
        for (let k = i + 1; k < j; k++) {
            const q = line[k];
            const d = l > 1e-12 ? Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / l : dist(a, q);
            if (d > worst) {
                worst = d;
                at = k;
            }
        }
        if (worst > eps) {
            keep[at] = 1;
            stack.push([i, at], [at, j]);
        }
    }
    return line.filter((_, k) => keep[k]);
}

export function adaptiveToolpath(op: AdaptiveOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const tool = op.tool;
    if (isTurning(tool.type)) {
        throw new Error('Adaptive clearing needs a milling tool');
    }
    const k = unitScale(tool);
    const diameter = num(tool.body, 'diameter') * k;
    const radius = diameter / 2;
    const flat = diameter - 2 * num(tool.body, 'corner-radius') * k;
    const p = op.adaptive;
    if (!(radius > 0)) {
        throw new Error('The tool has no diameter');
    }
    if (!(flat > 0)) {
        throw new Error('Adaptive clearing needs a tool with a flat end');
    }
    if (!(p.optimalLoad > 0)) {
        throw new Error('The optimal load must be more than 0');
    }
    if (p.optimalLoad > flat + 1e-9) {
        throw new Error(`The optimal load can be at most ${Number(flat.toFixed(4))} mm with this tool, its flat width`);
    }
    if (!(p.minCuttingRadius >= 0)) {
        throw new Error('The minimum cutting radius cannot be less than 0');
    }
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0) || !(f.leadIn > 0) || !(f.leadOut > 0) || !(p.noEngagementFeed > 0)) {
        throw new Error('The cutting, plunge, lead-in, lead-out and no-engagement feedrates must be more than 0');
    }
    const radialStock = p.stockToLeave ? p.radialStock : 0;
    const axialStock = p.stockToLeave ? p.axialStock : 0;
    if (!(radialStock >= 0) || !(axialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    if (!(p.rampAngle > 0) || p.rampAngle >= 90 || !(p.helixDiameter > 0) || !(p.rampClearance >= 0)) {
        throw new Error('The ramp angle must be between 0 and 90 degrees, the helix diameter more than 0 and the ramp clearance 0 or more');
    }
    if (!(p.liftHeight >= 0)) {
        throw new Error('The lift height cannot be less than 0');
    }
    if (!picked.regions.length) {
        throw new Error('Pick the floor of the pocket');
    }
    const stayDistance = p.stayDownDistance ?? Infinity;
    if (!(stayDistance >= 0)) {
        throw new Error('The maximum stay-down distance cannot be less than 0');
    }
    const taper = p.multipleDepths ? p.taperAngle ?? 0 : 0;
    if (!(Math.abs(taper) < 90)) {
        throw new Error('The wall taper angle must be between -90 and 90 degrees');
    }
    const taperSlope = Math.tan(taper * Math.PI / 180);
    const entryXY = p.entryPositions ? pickedXY(g, p.entryPoints) : [];
    if (p.entryPositions && !entryXY.length) {
        throw new Error('Pick the entry positions on the part, or untick Entry positions');
    }
    const drillXY = p.predrilled ? pickedXY(g, p.predrilledPoints) : [];
    if (p.predrilled && !drillXY.length) {
        throw new Error('Pick the pre-drilled positions on the part, or untick Pre-drilled positions');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    const load = p.optimalLoad;
    const minRadius = p.minCuttingRadius;
    // The width of cut the bends are planned for, as a multiple of the load: below 2 to leave room for where a pass
    // leaves a wall, which the bend alone does not account for.
    const target = 1.5;
    const rho0 = Math.max(minRadius, (2 * radius - load) / (2 * (target - 1)));
    // The smallest helix worth making; below it the tool ramps in along a straight line.
    const leastHelix = Math.max(minRadius, 0.05 * diameter);
    // Samples along each pass, to find the stretches that meet material.
    const spacing = Math.max(tolerance, Math.min(load / 4, radius / 8));
    // How far each cut is led in and out along its pass through cleared area.
    const leadLength = Math.max(load, 2 * minRadius);
    // Climb with a clockwise spindle keeps the material on the right: outer loops counter-clockwise, as they come.
    const ccw = (p.direction === 'climb') === f.clockwise;
    const sense = (loop: P2[]) => ccw ? loop : [...loop].reverse();

    const w = pathWriter(op.linking);
    let clearance = -Infinity;

    // Each pocket's levels; with Order by depth every pocket's level is cut before the next level down.
    const work: { z: number; run: () => void }[][] = [];
    for (const region of picked.regions) {
        if (region.outer.length < 3) {
            throw new Error('The pocket has no outline');
        }
        const [mx, my] = loopMiddle(region.outer);
        const planned = new Map<string, Step[]>();
        const planAt = (z: number): Step[] => {
            const standing = region.holes.map((_hole, i) => i).filter((i) => {
                // Passed over only below the level by the axial stock to leave on its top.
                const top = region.holeTops?.[i];
                return typeof top !== 'number' || top > z - axialStock + 1e-9;
            });
            // A wall taper: the floor's outline at this height, grown towards the walls (round corners keep clear of them).
            const grown = taperSlope ? (z - levels[levels.length - 1]) * taperSlope : 0;
            const key = `${standing.join()} ${grown}`;
            if (!planned.has(key)) {
                const floor: Region2 = { outer: region.outer, holes: standing.map((i) => region.holes[i]) };
                const at = grown ? offsetRegions([floor], grown, tolerance / 4) : [floor];
                if (at.length !== 1) {
                    throw new Error(`The wall taper splits or closes the pocket at ${where(mx, my)} at Z${Number(z.toFixed(4))}: use a smaller angle`);
                }
                planned.set(key, planOf(at[0], mx, my));
            }
            return planned.get(key)!;
        };

        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        clearance = Math.max(clearance, h.clearance);
        const levels = depthLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, 0);
        if (levels[levels.length - 1] > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        work.push(levels.map((z, i) => ({ z, run: () => runLevel(z, i) })));
        function runLevel(z: number, i: number) {
            const above = i === 0 ? h.top : levels[i - 1];
            const feedZ = Math.min(h.retract, Math.max(h.feed, z));
            const liftZ = Math.min(h.retract, z + p.liftHeight);
            const at3 = (q: P2, zz: number): [number, number, number] => [q[0], q[1], zz];
            const goTo = (q: P2) => {
                const at = w.at();
                if (!at) {
                    w.rapid(at3(q, h.clearance));
                } else {
                    w.retract([at[0], at[1], Math.max(h.retract, at[2])], f.leadOut);
                    const travel = Math.max(w.at()![2], h.retract);
                    w.rapid([at[0], at[1], travel]);
                    w.rapid(at3(q, travel));
                }
                w.rapid(at3(q, h.retract));
                w.rapid(at3(q, feedZ));
            };
            const start = Math.max(z, Math.min(feedZ, above + p.rampClearance));
            const drop = start - z;
            const slope = Math.tan(p.rampAngle * Math.PI / 180);
            for (const step of planAt(z)) {
                if (step.type === 'helix') {
                    const { centre: c, radius: rh, endAngle } = step;
                    const s = ccw ? 1 : -1;
                    const turn = drop / (rh * slope);
                    if (turn / (2 * Math.PI) > 2000) {
                        throw new Error('The ramp angle gives more than 2000 turns of the helix');
                    }
                    const a0 = endAngle - s * turn;
                    const on = (a: number, zz: number): [number, number, number] => [c[0] + rh * Math.cos(a), c[1] + rh * Math.sin(a), zz];
                    const begin = on(a0, start);
                    goTo([begin[0], begin[1]]);
                    w.feed('plunge', begin, f.plunge);
                    const n = Math.max(1, arcPieces(rh, turn, tolerance));
                    for (let j = 1; j <= n; j++) {
                        w.feed('plunge', on(a0 + s * turn * j / n, start - drop * j / n), f.plunge);
                    }
                    // One flat turn at the level, so the floor of the ramp is flat.
                    const m = arcPieces(rh, 2 * Math.PI, tolerance);
                    for (let j = 1; j <= m; j++) {
                        w.feed('cut', on(endAngle + s * 2 * Math.PI * j / m, z), f.cutting);
                    }
                } else if (step.type === 'ramp') {
                    const { a, b } = step;
                    const run = dist(a, b);
                    goTo(a);
                    w.feed('plunge', at3(a, start), f.plunge);
                    let zz = start;
                    let from = a;
                    let to = b;
                    let legs = 0;
                    while (zz > z + 1e-12) {
                        if (++legs > 2000) {
                            throw new Error('The ramp angle gives more than 2000 passes of the ramp');
                        }
                        const dz = run * slope;
                        if (zz - dz <= z) {
                            const t = (zz - z) / dz;
                            w.feed('plunge', [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, z], f.plunge);
                            zz = z;
                        } else {
                            zz -= dz;
                            w.feed('plunge', at3(to, zz), f.plunge);
                            [from, to] = [to, from];
                        }
                    }
                    // Across the whole stretch at the level, ending at a.
                    w.feed('cut', at3(to, z), f.cutting);
                    if (to === a) {
                        w.feed('cut', at3(b, z), f.cutting);
                    }
                    w.feed('cut', at3(a, z), f.cutting);
                } else if (step.type === 'lift') {
                    const at = w.at()!;
                    w.feed('lead', [at[0], at[1], liftZ], p.noEngagementFeed);
                    w.feed('lead', at3(step.to, liftZ), p.noEngagementFeed);
                    w.feed('plunge', at3(step.to, z), f.plunge);
                } else if (step.type === 'jump') {
                    goTo(step.to);
                    w.feed('plunge', at3(step.to, z), f.plunge);
                } else {
                    step.lead.forEach((q) => w.feed('lead', at3(q, z), f.leadIn));
                    step.cut.forEach((q) => w.feed('cut', at3(q, z), f.cutting));
                    step.out.forEach((q) => w.feed('lead', at3(q, z), f.leadOut));
                }
            }
            const at = w.at()!;
            w.retract([at[0], at[1], Math.max(h.retract, at[2])], f.leadOut);
        }
    }
    if (p.orderByDepth) {
        const zs = [...new Set(work.flat().map((l) => Math.round(l.z * 1e9)))].sort((a, b) => b - a);
        for (const zk of zs) {
            work.forEach((levels) => levels.filter((l) => Math.round(l.z * 1e9) === zk).forEach((l) => l.run()));
        }
    } else {
        work.forEach((levels) => levels.forEach((l) => l.run()));
    }

    /** The plan for one floor (with the islands that stand at the level). */
    function planOf(floor: Region2, mx: number, my: number): Step[] {
        const area = safeOffset([floor], -(radius + radialStock), tolerance);
        if (!area.length) {
            throw new Error(`The tool does not fit into the pocket at ${where(mx, my)}`);
        }
        const steps: Step[] = [];
        let pos: P2 | null = null;
        let cleared: Paths = [];
        let free: Area | null = null;
        let freePaths: Paths = [];
        // The free area is worked out again only when asked for an up-to-date one; an older one is smaller, so safe.
        let stale = true;
        const cutLines: P2[][] = [];
        let runs = 0;
        // Tool centres whose tool meets no material thicker than the tolerance.
        const freeArea = (current = false): Area => {
            if (!free || (current && stale)) {
                freePaths = grow(cleared, -(radius - tolerance), tolerance / 4);
                free = areaOf(freePaths.map(fromPath));
                stale = false;
            }
            return free;
        };
        const clear = (line: P2[]) => {
            cutLines.push(line);
            // The model of what is cleared strays at most half the tolerance from the truth (arcs a quarter, the line
            // and the outline an eighth each), so a tool centre on the line stays inside the free area.
            cleared = boolean(cleared, sweep([simplify(line, tolerance / 8)], radius, tolerance / 4), ClipperLib.ClipType.ctUnion)
                .map((q) => toPath(simplifyLoop(fromPath(q), tolerance / 8)))
                .filter((q) => q.length >= 3);
            stale = true;
        };

        for (const comp of area) {
            const inside = areaOf(regionLoops(comp));
            const compPaths = pathsOf([comp]);
            if (pos) {
                freeArea(true);
                const left = boolean(compPaths, freePaths, ClipperLib.ClipType.ctDifference);
                if (!regionsOf(grow(left, -tolerance, tolerance)).length) {
                    continue;
                }
            }

            const link = (to: P2) => {
                if (pos && dist(pos, to) < 1e-9) {
                    return;
                }
                const lift = pos && dist(pos, to) <= stayDistance + 1e-9 && inside.holds(pos, to) && (freeArea().holds(pos, to) || freeArea(true).holds(pos, to));
                steps.push({ type: lift ? 'lift' : 'jump', to });
                pos = to;
            };
            const cutPath = (leadIn: P2[], cutIn: P2[], outIn: P2[]) => {
                // The samples along straight pieces are not needed as moves.
                const lead = simplify(leadIn, 1e-6);
                const cut = simplify(lead.length ? [lead[lead.length - 1], ...cutIn] : cutIn, 1e-6).slice(lead.length ? 1 : 0);
                const out = outIn.length ? simplify([cut[cut.length - 1], ...outIn], 1e-6).slice(1) : [];
                link(lead.length ? lead[0] : cut[0]);
                steps.push({ type: 'path', lead: lead.slice(1), cut: lead.length ? cut : cut.slice(1), out });
                const line = [...lead, ...cut, ...out];
                clear(line);
                pos = line[line.length - 1];
                if (++runs > 50000) {
                    throw new Error('The optimal load gives more than 50000 cuts');
                }
            };

            entry(comp, inside, compPaths);

            // The passes, each moving the cleared area out by the load.
            // Rounded after keeping inside the area, so where a pass leaves a wall for the front it bends no tighter than
            // the rest of the front. Narrow places the full rounding cannot enter get passes rounded less, each with the
            // step that keeps the width of cut at that bend within the target, and last with no rounding at all.
            const roundings = [...new Set([rho0, rho0 / 2, minRadius])].filter((r) => r > 0).sort((u, v) => v - u).concat(0);
            const stepAt = (r: number): number => Math.min(load, r > 0
                ? radius + r - Math.sqrt(Math.max(0, (radius + r) ** 2 - 2 * target * load * r))
                : radius - Math.sqrt(Math.max(0, radius * radius - (target * load / 2) ** 2)));
            const front = (mode: number): Region2[] => {
                const r = roundings[mode];
                let x = grow(cleared, Math.max(stepAt(r), tolerance) - radius, tolerance);
                if (r > 0 && minRadius > 0) {
                    x = grow(grow(x, minRadius, tolerance), -minRadius, tolerance);
                }
                let gp = boolean(x, compPaths, ClipperLib.ClipType.ctIntersection);
                if (r > 0) {
                    gp = grow(grow(gp, -r, tolerance), r, tolerance);
                }
                return regionsOf(gp);
            };
            let passes = 0;
            // Once a rounding found nothing, the next passes start from the one that did; the full rounding is tried
            // again every few passes, and every rounding before giving up.
            let first = 0;
            for (;;) {
                let loops: P2[][] = [];
                const from = passes % 6 === 0 ? 0 : first;
                const order = [...roundings.keys()].slice(from).concat([...roundings.keys()].slice(0, from));
                for (const mode of order) {
                    const candidate = front(mode).flatMap(regionLoops).map((l) => densify(sense(l), spacing));
                    const fa = freeArea(true);
                    if (candidate.some((l) => l.some((q) => !fa.has(q)))) {
                        loops = candidate;
                        first = mode;
                        break;
                    }
                }
                if (!loops.length) {
                    break;
                }
                if (++passes > 5000) {
                    throw new Error('The optimal load gives more than 5000 passes');
                }
                // The stretches still meeting material, nearest first. A cut takes its own stretch off; that it may
                // have cleared some of another one only means that one cuts less.
                const fa = freeArea(true);
                const flags = loops.map((pts) => pts.map((q) => !fa.has(q)));
                for (;;) {
                    let best: { pts: P2[]; fresh: boolean[]; i: number; j: number; d: number } | null = null;
                    for (const [li, pts] of loops.entries()) {
                        const fresh = flags[li];
                        const n = pts.length;
                        const base = fresh.indexOf(false);
                        if (base < 0) {
                            const d = pos ? Math.min(...pts.map((q) => dist(q, pos!))) : 0;
                            if (!best || d < best.d) {
                                best = { pts, fresh, i: -1, j: -1, d };
                            }
                            continue;
                        }
                        for (let s = 1; s <= n; s++) {
                            const i = (base + s) % n;
                            if (!fresh[i] || fresh[(i + n - 1) % n]) {
                                continue;
                            }
                            let j = i;
                            while (fresh[(j + 1) % n]) {
                                j = (j + 1) % n;
                            }
                            const d = pos ? dist(pts[(i + n - 1) % n], pos) : 0;
                            if (!best || d < best.d) {
                                best = { pts, fresh, i, j, d };
                            }
                        }
                    }
                    if (!best) {
                        break;
                    }
                    const { pts, fresh, i, j } = best;
                    const n = pts.length;
                    if (i < 0) {
                        cutLoop(pts, inside, cutPath);
                        fresh.fill(false);
                        continue;
                    }
                    const before = (i + n - 1) % n;
                    const after = (j + 1) % n;
                    const taken = (): void => {
                        for (let q = i; ; q = (q + 1) % n) {
                            fresh[q] = false;
                            if (q === j) {
                                break;
                            }
                        }
                    };
                    const cut: P2[] = [];
                    for (let q = i; ; q = (q + 1) % n) {
                        cut.push(pts[q]);
                        if (q === after) {
                            break;
                        }
                    }
                    // Led in and out along the pass itself, where it meets no material.
                    const lead: P2[] = [pts[before]];
                    let len = 0;
                    for (let q = (before + n - 1) % n, c = 0; !fresh[q] && len < leadLength && c < n; q = (q + n - 1) % n, c++) {
                        len += dist(pts[q], lead[0]);
                        lead.unshift(pts[q]);
                    }
                    const out: P2[] = [];
                    len = 0;
                    for (let q = (after + 1) % n, c = 0, last = pts[after]; !fresh[q] && len < leadLength && c < n; q = (q + 1) % n, c++) {
                        len += dist(pts[q], last);
                        out.push(pts[q]);
                        last = pts[q];
                    }
                    taken();
                    cutPath(lead, cut, out);
                }
            }

            // Along the walls of the area, so the pocket ends to size.
            const walls = regionLoops(comp).map((l) => densify(sense(l), spacing));
            while (walls.length) {
                let pick = 0;
                if (pos) {
                    const here = pos;
                    const d = walls.map((l) => Math.min(...l.map((q) => dist(q, here))));
                    pick = d.indexOf(Math.min(...d));
                }
                const loop = walls.splice(pick, 1)[0];
                const fa = freeArea(true);
                let s = 0;
                let best = Infinity;
                loop.forEach((q, i) => {
                    const d = (pos ? dist(q, pos) : 0) + (fa.has(q) ? 0 : 1e6);
                    if (d < best) {
                        best = d;
                        s = i;
                    }
                });
                const pts = [...loop.slice(s), ...loop.slice(0, s), loop[s]];
                cutPath([], pts, []);
            }

            // A tool with a corner radius leaves floor its flat end has not passed over: passes of their own.
            if (flat < diameter - 1e-9) {
                for (let round = 0; round < 4; round++) {
                    const near = sweep(cutLines.map((l) => simplify(l, tolerance / 8)), flat / 2 - tolerance / 4, tolerance / 4);
                    const rest = regionsOf(boolean(compPaths, near, ClipperLib.ClipType.ctDifference))
                        .filter((r) => regionsOf(grow(pathsOf([r]), -tolerance, tolerance)).length > 0);
                    if (!rest.length) {
                        break;
                    }
                    for (const l of rest.flatMap(regionLoops)) {
                        const pts = densify(sense(l), spacing);
                        cutPath([], [...pts, pts[0]], []);
                    }
                }
            }
        }
        return steps;

        /** Into a closed pass that meets material all round: along an arc from cleared area. */
        function cutLoop(pts: P2[], inside: Area, cutPath: (lead: P2[], cut: P2[], out: P2[]) => void) {
            const n = pts.length;
            let t = 0;
            if (pos) {
                const here = pos;
                pts.forEach((q, i) => {
                    if (dist(q, here) < dist(pts[t], here)) {
                        t = i;
                    }
                });
            }
            const T = pts[t];
            const a = pts[(t + n - 1) % n];
            const b = pts[(t + 1) % n];
            const l = dist(a, b) || 1;
            const d: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
            // The cleared side: left of the pass as the loops come, right when they were reversed.
            const nIn: P2 = ccw ? [-d[1], d[0]] : [d[1], -d[0]];
            const fa = freeArea();
            let lead: P2[] | null = null;
            // Best: a spiral that follows the loop, starting inside cleared area and closing on it gradually.
            const total = pts.reduce((sum, q, i) => sum + dist(q, pts[(i + 1) % n]), 0);
            const span = Math.min(total / 2, Math.max(8 * load, 4 * minRadius));
            const back: { q: P2; s: number; nq: P2 }[] = [];
            for (let i = t, s = 0, c = 0; s <= span && c < n; c++) {
                const u = pts[(i + n - 1) % n];
                const v = pts[(i + 1) % n];
                const lv = dist(u, v) || 1;
                const dq: P2 = [(v[0] - u[0]) / lv, (v[1] - u[1]) / lv];
                back.push({ q: pts[i], s, nq: ccw ? [-dq[1], dq[0]] : [dq[1], -dq[0]] });
                const j = (i + n - 1) % n;
                s += dist(pts[i], pts[j]);
                i = j;
            }
            if (back.length > 2) {
                const far = back[back.length - 1];
                const reach = far.s;
                for (let depth = spacing; depth <= 2 * radius && !lead; depth += spacing / 2) {
                    const start: P2 = [far.q[0] + depth * far.nq[0], far.q[1] + depth * far.nq[1]];
                    if (!fa.has(start)) {
                        continue;
                    }
                    const spiral = back.slice(1).reverse().map(({ q, s, nq }) => [q[0] + depth * s / reach * nq[0], q[1] + depth * s / reach * nq[1]] as P2);
                    if (spiral.every((q) => inside.has(q))) {
                        lead = spiral;
                    }
                    break;
                }
            }
            for (const rl of [...new Set([rho0, Math.max(minRadius, load), minRadius])].filter((r) => r > 0)) {
                const o: P2 = [T[0] + rl * nIn[0], T[1] + rl * nIn[1]];
                const on = (phi: number): P2 => [o[0] - rl * (nIn[0] * Math.cos(phi) + d[0] * Math.sin(phi)), o[1] - rl * (nIn[1] * Math.cos(phi) + d[1] * Math.sin(phi))];
                for (let deg = 10; deg <= 180 && !lead; deg += 5) {
                    const phi = deg * Math.PI / 180;
                    if (!fa.has(on(phi))) {
                        continue;
                    }
                    const m = Math.max(2, arcPieces(rl, phi, tolerance));
                    const arc = Array.from({ length: m + 1 }, (_, j) => on(phi * (1 - j / m)));
                    if (arc.slice(0, -1).every((q) => inside.has(q))) {
                        lead = arc.slice(0, -1);
                    }
                    break;
                }
                if (lead) {
                    break;
                }
            }
            if (!lead) {
                // No room for an arc: straight in from the nearest cleared point inward.
                for (let s = spacing; s <= 2 * radius && !lead; s += spacing) {
                    const q: P2 = [T[0] + s * nIn[0], T[1] + s * nIn[1]];
                    if (fa.has(q) && inside.has(q)) {
                        lead = [q];
                    }
                }
            }
            const cut = [...pts.slice(t), ...pts.slice(0, t), T];
            const out: P2[] = [];
            let len = 0;
            for (let q = (t + 1) % n, c = 0, last = T; len < leadLength && c < n; q = (q + 1) % n, c++) {
                len += dist(pts[q], last);
                out.push(pts[q]);
                last = pts[q];
            }
            cutPath(lead ?? [], cut, out);
        }

        /** A helix at the point of the area deepest inside it, or a straight ramp where no helix fits. */
        function entry(comp: Region2, inside: Area, compPaths: Paths) {
            const edges = regionLoops(comp);
            // A pre-drilled hole in the area: straight down there (the hole is taken to be at least the tool's width).
            const hole = drillXY.find((q) => inside.has(q));
            if (hole) {
                steps.push({ type: 'jump', to: hole });
                clear([hole, [hole[0] + 1e-4, hole[1]]]);
                pos = hole;
                return;
            }
            // An entry position in the area with room for a helix: the helix goes there.
            const wish = entryXY.find((q) => inside.has(q) && toLoops(q, edges).d >= leastHelix - 1e-12);
            if (wish) {
                const rw = Math.min(p.helixDiameter / 2, toLoops(wish, edges).d);
                const m = arcPieces(rw, 2 * Math.PI, tolerance);
                const circle = Array.from({ length: m + 1 }, (_, j) => [wish[0] + rw * Math.cos(2 * Math.PI * j / m), wish[1] + rw * Math.sin(2 * Math.PI * j / m)] as P2);
                steps.push({ type: 'helix', centre: wish, radius: rw, endAngle: 0 });
                clear(circle);
                pos = [wish[0] + rw, wish[1]];
                return;
            }
            const xs = comp.outer.map((q) => q[0]);
            const ys = comp.outer.map((q) => q[1]);
            let lo = 0;
            let hi = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
            for (let i = 0; i < 40 && hi - lo > Math.max(tolerance, 0.01 * diameter); i++) {
                const mid = (lo + hi) / 2;
                if (grow(compPaths, -mid, tolerance).length) {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            const inner = lo > 0 ? regionsOf(grow(compPaths, -lo, tolerance)) : [];
            let centre: P2 = loopMiddle(comp.outer);
            let depth = -1;
            for (const r of inner) {
                const step = Math.max(1, Math.floor(r.outer.length / 16));
                for (const c of [loopMiddle(r.outer), ...r.outer.filter((_, i) => i % step === 0)]) {
                    if (!insideRegion(c, comp)) {
                        continue;
                    }
                    const dd = toLoops(c, edges).d;
                    if (dd > depth) {
                        depth = dd;
                        centre = c;
                    }
                }
            }
            const rh = Math.min(p.helixDiameter / 2, depth);
            if (rh >= leastHelix - 1e-12) {
                const m = arcPieces(rh, 2 * Math.PI, tolerance);
                const circle = Array.from({ length: m + 1 }, (_, j) => [centre[0] + rh * Math.cos(2 * Math.PI * j / m), centre[1] + rh * Math.sin(2 * Math.PI * j / m)] as P2);
                steps.push({ type: 'helix', centre, radius: rh, endAngle: 0 });
                clear(circle);
                pos = [centre[0] + rh, centre[1]];
                return;
            }
            // Too narrow for a helix: down along the longest straight stretch inside the area.
            const source = inner.length ? inner.map((r) => r.outer) : edges;
            const cands = source.flat();
            const every = Math.max(1, Math.ceil(cands.length / 48));
            const pts = [...cands.filter((_, i) => i % every === 0), ...edges.flat().filter((_, i, all) => i % Math.max(1, Math.ceil(all.length / 48)) === 0)];
            const pairs: { a: P2; b: P2; l: number }[] = [];
            pts.forEach((a, i) => pts.slice(i + 1).forEach((b) => pairs.push({ a, b, l: dist(a, b) })));
            pairs.sort((u, v) => v.l - u.l);
            const least = Math.max(2 * leastHelix, diameter / 4);
            const found = pairs.find((q) => q.l >= least && inside.holds(q.a, q.b));
            if (!found) {
                const [cx, cy] = loopMiddle(comp.outer);
                throw new Error(`There is no room to ramp into the pocket at ${where(cx, cy)}: make it wider or use a smaller tool`);
            }
            steps.push({ type: 'ramp', a: found.a, b: found.b });
            clear([found.a, found.b]);
            pos = found.a;
        }
    }

    const last = w.at();
    if (last) {
        w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    }
    return reduceCornerFeeds(w.done(), p.feedOptimization, ccw);
}
