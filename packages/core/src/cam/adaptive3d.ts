// 3D adaptive clearing: roughing level by level from the stock's top down, each level cleared by passes that move the
// cleared area on by at most the optimal load, so the tool does not take a full-width cut.
//
// C is the area the tool has cleared at a level, to begin with everything beside the stock. The next pass runs along the
// boundary of C shrunk by (tool radius - load), kept inside the area the tool's centre may be in, and rounded; only the
// stretches where the tool still meets material are cut, led in and out along the pass through cleared area. A tool
// centre on such a pass has the disc of radius (R - load) round it inside C, so the radial depth never exceeds the
// load. Where nothing beside cleared area is left and material remains (a closed pocket), the tool goes down by a helix
// and carries on from there.
//
// With rest machining C starts as everything but the standing stock the tool can reach at the level (limits3d.ts
// restRough), so only that is cleared; with a machining boundary the areas are cut back to it.

import ClipperLib from 'clipper-lib';
import type { P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase } from './job';
import { flatAreas } from './horizontal3d';
import { checkFeeds, fieldFor, fitHelix, leave, millingTool, new3dBase, round4, stockLeft, writeHelix } from './link3d';
import { boundaryRegions, restRough, type StandingStock } from './limits3d';
import { pathWriter } from './moves';
import { offsetRegions, oriented, regionLoops, segmentInside, type Region2 } from './offset';
import { combineRegions, densify, growField, levelRegions, thinPoints, type Surface3d } from './surface3d';
import { depthLevels, type Toolpath } from './toolpath';
import type { CamTool } from './tools';

export interface Adaptive3dParams {
    /** How far the straight pieces may stray from the true outlines. */
    tolerance: number;
    /** The most the tool's side bites into the material. */
    optimalLoad: number;
    /** Passes are rounded at least this much. */
    minCuttingRadius: number;
    /** Height between levels (maximum roughing stepdown). */
    maxStepdown: number;
    direction: 'climb' | 'conventional';
    /** Extra levels at the heights of the part's flat areas. */
    flatAreaDetection: boolean;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
    /** Degrees of descent along the entry helix. */
    rampAngle: number;
    helixDiameter: number;
    rampClearance: number;
    /** Lifted by this much while crossing cleared area. */
    liftHeight: number;
    noEngagementFeed: number;
}

export interface Adaptive3dOperation extends OperationBase {
    type: 'adaptive3d';
    adaptive3d: Adaptive3dParams;
}

export function newAdaptive3dOperation(id: string, name: string, tool: CamTool): Adaptive3dOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    const { profile } = millingTool(tool, '3D adaptive clearing');
    const flat = 2 * (profile.kind === 'flat' ? profile.radius : profile.flat);
    // Light: the owner's router has backlash.
    const load = flat > 0 ? Math.min(0.2 * diameter, flat) : 0.2 * diameter;
    return {
        ...base,
        type: 'adaptive3d',
        adaptive3d: {
            tolerance: 0.05,
            optimalLoad: round4(load),
            minCuttingRadius: round4(0.1 * diameter),
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            direction: 'climb',
            flatAreaDetection: false,
            stockToLeave: true,
            radialStock: round4(Math.min(0.5, diameter / 10)),
            axialStock: round4(Math.min(0.5, diameter / 10)),
            rampAngle: 2,
            helixDiameter: round4(0.9 * diameter),
            rampClearance: 1,
            liftHeight: 0.5,
            noEngagementFeed: base.feeds.cutting,
        },
    };
}

// ---- Polygons ----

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

/** The area within r of a polyline: what a tool of radius r clears running along it. */
function sweep(line: P2[], r: number, arc: number): Paths {
    const co = new ClipperLib.ClipperOffset(2, Math.max(arc, 1e-5) * SCALE);
    co.AddPath(toPath(line), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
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

const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Point and straight-move tests against a set of loops (even-odd), with the edges sorted into bands of Y. */
interface Inside {
    has(q: P2): boolean;
    holds(a: P2, b: P2, step: number): boolean;
}

function insideOf(paths: Paths): Inside {
    const edges: [number, number, number, number][] = [];
    let lo = Infinity;
    let hi = -Infinity;
    for (const path of paths) {
        const loop = fromPath(path);
        loop.forEach((a, i) => {
            const b = loop[(i + 1) % loop.length];
            edges.push([a[0], a[1], b[0], b[1]]);
            lo = Math.min(lo, a[1]);
            hi = Math.max(hi, a[1]);
        });
    }
    const n = Math.max(1, Math.min(4096, Math.ceil(Math.sqrt(edges.length) * 2)));
    const h = Math.max((hi - lo) / n, 1e-9);
    const band = (y: number) => Math.max(0, Math.min(n - 1, Math.floor((y - lo) / h)));
    const bands: number[][] = Array.from({ length: n }, () => []);
    edges.forEach(([, ay, , by], e) => {
        for (let k = band(Math.min(ay, by)); k <= band(Math.max(ay, by)); k++) {
            bands[k].push(e);
        }
    });
    const has = (q: P2): boolean => {
        if (!edges.length || q[1] < lo || q[1] > hi) {
            return false;
        }
        let inside = false;
        for (const e of bands[band(q[1])]) {
            const [ax, ay, bx, by] = edges[e];
            if ((ay > q[1]) !== (by > q[1]) && q[0] < (bx - ax) * (q[1] - ay) / (by - ay) + ax) {
                inside = !inside;
            }
        }
        return inside;
    };
    return { has, holds: (a, b, step) => densify(a, b, step).every(has) };
}

/**
 * The shortest way from a to b through points that `ok` accepts, found on a lattice of squares and then pulled tight,
 * as the points to go through (b last). Null when there is none of at most `longest`. Every leg of the answer also
 * passes `leg`, which can look at the whole line where `ok` only looks at points along it.
 */
export function routeThrough(a: P2, b: P2, ok: (q: P2) => boolean, square: number, longest: number,
    leg: (p: P2, q: P2) => boolean = () => true): P2[] | null {
    const straight = (p: P2, q: P2) => densify(p, q, square / 2).slice(1, -1).every(ok) && leg(p, q);
    if (dist(a, b) > longest) {
        return null;
    }
    if (straight(a, b)) {
        return [b];
    }
    const at = (i: number, j: number): P2 => [a[0] + i * square, a[1] + j * square];
    interface Node {
        i: number;
        j: number;
        gone: number;
        guess: number;
        from: Node | null;
    }
    const open: Node[] = [{ i: 0, j: 0, gone: 0, guess: dist(a, b), from: null }];
    const best = new Map<string, number>([['0,0', 0]]);
    let end: Node | null = null;
    for (let tries = 0; open.length && tries < 3000 && !end; tries++) {
        let k = 0;
        for (let n = 1; n < open.length; n++) {
            if (open[n].guess < open[k].guess) {
                k = n;
            }
        }
        const node = open[k];
        open[k] = open[open.length - 1];
        open.pop();
        const here = at(node.i, node.j);
        if (dist(here, b) <= 1.5 * square && straight(here, b)) {
            end = node;
            break;
        }
        for (let di = -1; di <= 1; di++) {
            for (let dj = -1; dj <= 1; dj++) {
                if (!di && !dj) {
                    continue;
                }
                const q = at(node.i + di, node.j + dj);
                const gone = node.gone + Math.hypot(di, dj) * square;
                const key = `${node.i + di},${node.j + dj}`;
                if (gone + dist(q, b) > longest || gone >= (best.get(key) ?? Infinity) || !ok(q) || !straight(here, q)) {
                    continue;
                }
                best.set(key, gone);
                open.push({ i: node.i + di, j: node.j + dj, gone, guess: gone + dist(q, b), from: node });
            }
        }
    }
    if (!end) {
        return null;
    }
    const way: P2[] = [b];
    for (let n: Node | null = end; n; n = n.from) {
        way.unshift(at(n.i, n.j));
    }
    // Pulled tight: from each point straight on to the farthest one it can reach.
    const tight: P2[] = [];
    for (let i = 0; i < way.length - 1;) {
        let j = way.length - 1;
        while (j > i + 1 && !straight(way[i], way[j])) {
            j--;
        }
        tight.push(way[j]);
        i = j;
    }
    return tight.every((q, i) => leg(i ? tight[i - 1] : a, q)) ? tight : null;
}

// ---- The plan of one area ----

type Step =
    | { type: 'helix'; centre: P2; radius: number }
    /** Through cleared area, lifted, by these points. */
    | { type: 'lift'; way: P2[] }
    /** Up to the retract height, across, and down into cleared area or beside the stock. */
    | { type: 'jump'; to: P2 }
    | { type: 'path'; lead: P2[]; cut: P2[]; out: P2[]; wall?: boolean };

interface PlanSettings {
    radius: number;
    load: number;
    minRadius: number;
    helixRadius: number;
    leastHelix: number;
    tolerance: number;
    /** Loops as they come keep the material on the right. */
    asTheyCome: boolean;
    /** The longest way round through cleared area before retracting instead. */
    stayDown: number;
    /** Everything beside the stock. */
    beside: Paths;
    /** The stock seen from above. */
    stock: Paths;
}

interface Plan {
    steps: Step[];
    /** Stock within the tool's reach that these steps leave standing. */
    standing: Paths;
}

/**
 * The steps that clear the stock inside `area` (tool centre positions), and what they leave standing there: places that
 * can only be entered by a helix and are too small for one, and anything thinner than the tolerance.
 */
function planArea(area: Region2, s: PlanSettings): Plan {
    const { radius, load, minRadius, tolerance } = s;
    const areaPaths = pathsOf([area]);
    // The passes keep a tolerance inside the outline, which only the wall pass runs on: so no pass of a level below
    // reaches past what the wall pass of this one has cleared.
    const innerPaths = grow(areaPaths, -tolerance, tolerance / 4);
    const allowed = insideOf(areaPaths);
    // A point on the area's own boundary counts as in it.
    const nearPaths = grow(areaPaths, tolerance / 2, tolerance / 4);
    const allowedNear = insideOf(nearPaths);
    // Whether a straight line stays in the area all the way: points along it can step over a corner.
    const nearArea = regionsOf(nearPaths);
    const stays = (a: P2, b: P2): boolean => segmentInside(a, b, nearArea);
    // The width of cut the bends are planned for, as a multiple of the load.
    const target = 1.5;
    const rho = Math.max(minRadius, (2 * radius - load) / (2 * (target - 1)));
    const roundings = [...new Set([rho, rho / 2, minRadius])].filter((r) => r > 0).sort((a, b) => b - a).concat(0);
    const stepAt = (r: number): number => Math.min(load, r > 0
        ? radius + r - Math.sqrt(Math.max(0, (radius + r) ** 2 - 2 * target * load * r))
        : radius - Math.sqrt(Math.max(0, radius * radius - (target * load / 2) ** 2)));
    const spacing = Math.max(tolerance, Math.min(load / 3, radius / 6));
    const leadLength = Math.max(load, 2 * minRadius);

    const steps: Step[] = [];
    let cleared: Paths = s.beside;
    let freePaths: Paths = [];
    let free: Inside | null = null;
    // Material thinner than this waits for the last passes. It is not left: the levels below would meet it as a thin
    // column as tall as all the levels it stood through.
    let sliver = Math.max(2 * tolerance, load / 8);
    /** Tool centres whose tool meets no material thicker than a sliver. */
    const freeArea = (): Inside => {
        if (!free) {
            freePaths = grow(cleared, -(radius - sliver), tolerance / 4);
            free = insideOf(freePaths);
        }
        return free;
    };
    const clear = (line: P2[]) => {
        const thin = thinPoints(line.map((q) => [q[0], q[1], 0]), tolerance / 8).map((q) => [q[0], q[1]] as P2);
        cleared = ClipperLib.Clipper.CleanPolygons(
            boolean(cleared, sweep(thin, radius, tolerance / 4), ClipperLib.ClipType.ctUnion), tolerance / 8 * SCALE)
            .filter((q) => q.length >= 3);
        free = null;
    };

    let pos: P2 | null = null;
    let cuts = 0;
    const cutPath = (lead: P2[], cut: P2[], out: P2[], wall = false) => {
        const start = lead.length ? lead[0] : cut[0];
        if (!pos || dist(pos, start) > 1e-9) {
            const clearTool = freeArea();
            const way = pos && routeThrough(pos, start, (q) => allowedNear.has(q) && clearTool.has(q), Math.max(spacing, radius / 3), s.stayDown, stays);
            steps.push(way ? { type: 'lift', way } : { type: 'jump', to: start });
        }
        const line = [...lead, ...cut, ...out];
        steps.push({ type: 'path', lead: lead.length ? [...lead.slice(1), cut[0]] : [], cut: cut.slice(1), out, wall });
        clear(line);
        pos = line[line.length - 1];
        if (++cuts > 50000) {
            throw new Error('The optimal load gives more than 50000 cuts in one area');
        }
    };

    const front = (r: number): P2[][] => {
        let x = grow(cleared, Math.max(stepAt(r), tolerance) - radius, tolerance / 2);
        x = boolean(x, innerPaths, ClipperLib.ClipType.ctIntersection);
        if (r > 0) {
            x = grow(grow(x, -r, tolerance / 2), r, tolerance / 2);
        }
        return x.map(fromPath).map((l) => s.asTheyCome ? l : [...l].reverse()).map((l) => l.flatMap((a, i) => densify(a, l[(i + 1) % l.length], spacing).slice(0, -1)));
    };

    /** A way in to a loop that meets material all round: a short straight move from cleared area. */
    const wayIn = (loop: P2[]): { at: number; from: P2 } | null => {
        const f = freeArea();
        const order = loop.map((q, i) => ({ i, d: pos ? dist(q, pos) : i })).sort((a, b) => a.d - b.d);
        for (const { i } of order.slice(0, 60)) {
            const T = loop[i];
            for (let d = spacing; d <= radius; d += spacing) {
                for (let k = 0; k < 16; k++) {
                    const q: P2 = [T[0] + d * Math.cos(k * Math.PI / 8), T[1] + d * Math.sin(k * Math.PI / 8)];
                    if (f.has(q) && allowed.has(q) && allowed.holds(q, T, spacing) && stays(q, T)) {
                        return { at: i, from: q };
                    }
                }
            }
        }
        return null;
    };

    /** Cuts every stretch of the loops that meets material. Says whether anything was cut. */
    const cutLoops = (loops: P2[][]): boolean => {
        const f = freeArea();
        // Points out of the area (by rounding) are left alone.
        const flags = loops.map((l) => l.map((q) => !f.has(q) && allowedNear.has(q)));
        let did = false;
        for (;;) {
            let best: { li: number; i: number; j: number; d: number } | null = null;
            loops.forEach((pts, li) => {
                const fresh = flags[li];
                const n = pts.length;
                const base = fresh.indexOf(false);
                if (base < 0) {
                    const d = pos ? Math.min(...pts.map((q) => dist(q, pos!))) : 0;
                    if (n > 2 && (!best || d < best.d)) {
                        best = { li, i: -1, j: -1, d };
                    }
                    return;
                }
                for (let k = 1; k <= n; k++) {
                    const i = (base + k) % n;
                    if (!fresh[i] || fresh[(i + n - 1) % n]) {
                        continue;
                    }
                    let j = i;
                    while (fresh[(j + 1) % n]) {
                        j = (j + 1) % n;
                    }
                    const d = pos ? dist(pts[(i + n - 1) % n], pos) : 0;
                    if (!best || d < best.d) {
                        best = { li, i, j, d };
                    }
                }
            });
            if (!best) {
                return did;
            }
            const { li, i, j } = best as { li: number; i: number; j: number };
            const pts = loops[li];
            const fresh = flags[li];
            const n = pts.length;
            if (i < 0) {
                const way = wayIn(pts);
                fresh.fill(false);
                if (way) {
                    const loop = [...pts.slice(way.at), ...pts.slice(0, way.at), pts[way.at]];
                    cutPath([way.from], loop, []);
                    did = true;
                }
                continue;
            }
            const before = (i + n - 1) % n;
            const after = (j + 1) % n;
            const cut: P2[] = [];
            for (let q = i; ; q = (q + 1) % n) {
                cut.push(pts[q]);
                fresh[q] = false;
                if (q === j) {
                    break;
                }
            }
            // A stretch shorter than the tolerance is the grid's noise, not material worth a visit.
            const length = cut.reduce((sum, q, k) => sum + (k ? dist(q, cut[k - 1]) : 0), 0);
            if (length < tolerance && cut.length < 3) {
                continue;
            }
            cut.push(pts[after]);
            const lead: P2[] = [pts[before]];
            for (let q = (before + n - 1) % n, len = 0, c = 0; len < leadLength && c < n && f.has(pts[q]) && allowedNear.has(pts[q]); q = (q + n - 1) % n, c++) {
                len += dist(pts[q], lead[0]);
                lead.unshift(pts[q]);
            }
            const out: P2[] = [];
            for (let q = (after + 1) % n, len = 0, c = 0, last = pts[after]; len < leadLength && c < n && !fresh[q] && f.has(pts[q]) && allowedNear.has(pts[q]); q = (q + 1) % n, c++) {
                len += dist(pts[q], last);
                out.push(pts[q]);
                last = pts[q];
            }
            cutPath(lead, cut, out);
            did = true;
        }
    };

    /**
     * Once along the area's outline wherever the tool there reaches the stock and takes no more than the load off it.
     * Elsewhere the area was never entered, and going there would be a plunge into solid stock.
     */
    const wallPass = () => {
        const inAir = insideOf(grow(s.beside, -(radius - tolerance), tolerance / 4));
        const beside = insideOf(grow(cleared, load - radius, tolerance / 4));
        const cutting = (q: P2) => !inAir.has(q) && beside.has(q);
        for (const path of areaPaths) {
            const raw = fromPath(path);
            const loop = (s.asTheyCome ? raw : [...raw].reverse()).flatMap((a, i, all) => densify(a, all[(i + 1) % all.length], spacing).slice(0, -1));
            // Start from a point not cut, so no run is split where the loop begins.
            const first = loop.findIndex((q) => !cutting(q));
            const closed = [...loop.slice(Math.max(first, 0)), ...loop.slice(0, Math.max(first, 0))];
            closed.push(closed[0]);
            let run: P2[] = [];
            closed.forEach((q, i) => {
                if (cutting(q)) {
                    if (!run.length && i && inAir.has(closed[i - 1])) {
                        run.push(closed[i - 1]);
                    }
                    run.push(q);
                    if (i < closed.length - 1) {
                        return;
                    }
                } else if (run.length && inAir.has(q)) {
                    run.push(q);
                }
                if (run.length > 1) {
                    cutPath([], run, [], true);
                }
                run = [];
            });
        }
    };

    const skipped: Paths[] = [];
    for (let rounds = 0; ; rounds++) {
        if (rounds > 5000) {
            throw new Error('The optimal load gives more than 5000 passes');
        }
        if (roundings.some((r) => cutLoops(front(r)))) {
            continue;
        }
        // Nothing more beside cleared area. What the tool could still reach and meets material needs a way down.
        freeArea();
        let left = boolean(areaPaths, freePaths, ClipperLib.ClipType.ctDifference);
        for (const done of skipped) {
            left = boolean(left, done, ClipperLib.ClipType.ctDifference);
        }
        const pieces = combineRegions(left.length ? left.map((l) => ({ outer: fromPath(l), holes: [] })).filter((r) => oriented(r.outer, true) === r.outer) : [], [area], 'intersection')
            .filter((r) => grow(pathsOf([r]), -Math.max(tolerance * 4, load / 4), tolerance).length > 0);
        if (!pieces.length) {
            if (sliver > 2 * tolerance) {
                // The slivers now.
                sliver = 2 * tolerance;
                free = null;
                continue;
            }
            wallPass();
            // Opened by the tolerance, which takes away the noise of the offsets.
            const within = boolean(grow(areaPaths, radius - tolerance, tolerance), s.stock, ClipperLib.ClipType.ctIntersection);
            const stands = boolean(within, cleared, ClipperLib.ClipType.ctDifference);
            return { steps, standing: grow(grow(stands, -2 * tolerance, tolerance), 2 * tolerance, tolerance) };
        }
        const piece = pieces[0];
        const helix = fitHelix(piece, s.helixRadius, s.leastHelix, tolerance);
        if (!helix || !allowed.has(helix.centre)) {
            skipped.push(grow(pathsOf([piece]), tolerance, tolerance));
            continue;
        }
        steps.push({ type: 'helix', centre: helix.centre, radius: helix.radius });
        const circle = Array.from({ length: 73 }, (_v, i): P2 => [helix.centre[0] + helix.radius * Math.cos(i * Math.PI / 36), helix.centre[1] + helix.radius * Math.sin(i * Math.PI / 36)]);
        clear(circle);
        pos = circle[0];
        skipped.push(grow(sweep(circle, helix.radius + tolerance, tolerance), 0, tolerance));
    }
}

// ---- The toolpath ----

/**
 * `boundary`: the closed outlines of a selection boundary. `before`: the stock the job's earlier operations leave, for
 * rest machining from them.
 */
export function adaptive3dToolpath(op: Adaptive3dOperation, g: JobGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock): Toolpath {
    const { profile, diameter } = millingTool(op.tool, '3D adaptive clearing');
    const p = op.adaptive3d;
    const radius = profile.radius;
    const flat = 2 * (profile.kind === 'flat' ? radius : profile.flat);
    if (!(flat > 0)) {
        throw new Error('3D adaptive clearing needs a tool with a flat end');
    }
    if (!(p.optimalLoad > 0)) {
        throw new Error('The optimal load must be more than 0');
    }
    if (p.optimalLoad > flat + 1e-9) {
        throw new Error(`The optimal load can be at most ${round4(flat)} mm with this tool, its flat width`);
    }
    if (!(p.minCuttingRadius >= 0)) {
        throw new Error('The minimum cutting radius cannot be less than 0');
    }
    if (!(p.maxStepdown > 0)) {
        throw new Error('The maximum stepdown must be more than 0');
    }
    if (!(p.rampAngle > 0) || p.rampAngle >= 90 || !(p.helixDiameter > 0) || !(p.rampClearance >= 0) || !(p.liftHeight >= 0)) {
        throw new Error('The ramp angle must be between 0 and 90 degrees, the helix diameter more than 0, the ramp clearance and lift height 0 or more');
    }
    const f = op.feeds;
    checkFeeds(f);
    if (!(p.noEngagementFeed > 0)) {
        throw new Error('The no-engagement feedrate must be more than 0');
    }
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const h = resolveHeights(op.heights, g);
    const { field, grid, surface: padded, steps } = fieldFor(surface, profile, radial, axial);
    const tolerance = Math.max(p.tolerance, 0.001);
    // Against triangles the areas' outlines are found on the surface itself. A made-up grid alone is grown to be safe.
    const [heights, refine] = padded.triangles ? [field, steps] : [growField(field, grid), { jump: steps.jump }];
    const bounds = boundaryRegions(op.boundary, g, surface, radius, tolerance, boundary);
    const rough = op.rest ? restRough(op.rest, g, surface, profile, tolerance, { field: heights, grid }, before) : null;

    let levels = depthLevels(h.top, h.bottom, true, p.maxStepdown, 0);
    if (p.flatAreaDetection) {
        const flats = flatAreas(padded).map((a) => a.z + axial).filter((z) => z < h.top - tolerance && z > h.bottom + tolerance);
        levels = [...levels, ...flats].sort((a, b) => b - a).filter((z, i, all) => i === 0 || all[i - 1] - z > tolerance);
    }
    if (levels[levels.length - 1] > h.retract + 1e-9) {
        throw new Error('The stock to leave puts the cut above the retract height');
    }

    const [sx0, sy0, sx1, sy1] = [g.stock.min[0], g.stock.min[1], g.stock.max[0], g.stock.max[1]];
    const margin = radius + 2 * p.optimalLoad;
    const reach: Region2 = { outer: rect(sx0 - margin, sy0 - margin, sx1 + margin, sy1 + margin), holes: [] };
    const wide = 4 * margin;
    const wideRect = [toPath(rect(sx0 - wide, sy0 - wide, sx1 + wide, sy1 + wide))];
    const beside = boolean(wideRect, [toPath(rect(sx0, sy0, sx1, sy1))], ClipperLib.ClipType.ctDifference);
    const asTheyCome = (p.direction === 'climb') === f.clockwise;
    const settings: PlanSettings = {
        stock: [toPath(rect(sx0, sy0, sx1, sy1))],
        radius, load: p.optimalLoad, minRadius: p.minCuttingRadius, helixRadius: p.helixDiameter / 2,
        leastHelix: Math.max(p.minCuttingRadius, 0.05 * diameter), tolerance, asTheyCome, beside, stayDown: op.linking.keepDown ? op.linking.stayDown : 0,
    };
    // Walls stand upright over many levels: the same area is planned once.
    const planned = new Map<string, Plan>();
    const planOf = (area: Region2, s = settings, mark = ''): Plan => {
        const key = regionLoops(area).map((l) => l.map((q) => `${q[0].toFixed(5)},${q[1].toFixed(5)}`).join(' ')).join('|') + mark;
        let plan = planned.get(key);
        if (!plan) {
            plan = planArea(area, s);
            planned.set(key, plan);
        }
        return plan;
    };

    // What the levels so far have left standing. The tool stays a radius clear of it from then on: taking it lower down
    // would cut it from top to bottom at once.
    let standing: Paths = [];
    // Where the tool could go at the level above: it goes nowhere else from then on.
    let allowed: Paths | null = null;
    const w = pathWriter(op.linking);
    /** Down along `pts` from where the tool is, reaching z at their end; the points left are cut at z. */
    const rampAlong = (pts: P2[], z: number) => {
        const from = w.at()!;
        let length = 0;
        const gone = pts.map((q, i) => length += dist(i ? pts[i - 1] : [from[0], from[1]], q));
        if (length < 1e-6) {
            w.feed('plunge', [from[0], from[1], z], f.plunge);
            pts.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadIn));
            return;
        }
        const sloped = pts.map((q, i): [number, number, number] => [q[0], q[1], from[2] + (z - from[2]) * gone[i] / length]);
        thinPoints([from, ...sloped], tolerance / 2).slice(1).forEach((q) => w.feed('lead', q, f.leadIn));
    };
    const slope = Math.tan(p.rampAngle * Math.PI / 180);
    levels.forEach((z, li) => {
        const above = li === 0 ? h.top : levels[li - 1];
        const feedZ = Math.min(h.retract, Math.max(h.feed, z));
        const liftZ = Math.min(h.retract, z + p.liftHeight);
        let areas = combineRegions(levelRegions(heights, grid, z + 1e-5, tolerance, refine), [reach], 'intersection');
        if (bounds) {
            areas = combineRegions(areas, bounds, 'intersection');
        }
        if (standing.length) {
            // A cell more than the radius: what stands is only known to about a cell.
            const clear = radius + Math.max(grid.cellX, grid.cellY) + tolerance;
            areas = regionsOf(boolean(pathsOf(areas), grow(standing, clear, tolerance / 2), ClipperLib.ClipType.ctDifference));
        }
        if (allowed) {
            areas = regionsOf(boolean(pathsOf(areas), allowed, ClipperLib.ClipType.ctIntersection));
        }
        allowed = pathsOf(areas);
        let level = settings;
        let mark = '';
        if (rough) {
            // Only the standing stock the tool can reach counts as material: cleared is everything else.
            const cut = rough.cutAt(z);
            const near = cut.length && areas.length ? combineRegions(areas, cut, 'intersection') : [];
            const material = near.length ? combineRegions(rough.materialAt(z), offsetRegions(near, radius, tolerance / 4), 'intersection') : [];
            const stuff = pathsOf(material);
            level = { ...settings, beside: boolean(wideRect, stuff, ClipperLib.ClipType.ctDifference) };
            mark = `#${JSON.stringify(stuff)}`;
            areas = material.length ? areas.filter((a) => combineRegions([a], near, 'intersection').length > 0) : [];
        }
        let left: Paths = [];
        for (const area of areas) {
            const plan = planOf(area, level, mark);
            left = left.concat(plan.standing);
            for (const step of plan.steps) {
                if (step.type === 'helix') {
                    const start = Math.max(z, Math.min(feedZ, above + p.rampClearance));
                    if ((start - z) / (step.radius * slope) / (2 * Math.PI) > 2000) {
                        throw new Error('The ramp angle gives more than 2000 turns of the helix');
                    }
                    writeHelix(w, h, f, step.centre, step.radius, 0, asTheyCome, start, z, p.rampAngle, tolerance);
                } else if (step.type === 'jump') {
                    // Nothing stands above the level before under any place the tool goes: rapid down to just over it.
                    const [x, y] = step.to;
                    const at = w.at();
                    if (!at) {
                        w.rapid([x, y, h.clearance]);
                    } else {
                        if (at[2] < h.retract) {
                            w.retract([at[0], at[1], h.retract], f.cutting);
                        }
                        w.rapid([x, y, Math.max(w.at()![2], h.retract)]);
                    }
                    w.rapid([x, y, Math.max(liftZ, Math.min(h.retract, above + p.rampClearance))]);
                    w.feed('lead', [x, y, liftZ], p.noEngagementFeed);
                } else if (step.type === 'lift') {
                    const at = w.at()!;
                    w.feed('lead', [at[0], at[1], liftZ], p.noEngagementFeed);
                    for (const q of step.way) {
                        w.feed('lead', [q[0], q[1], liftZ], p.noEngagementFeed);
                    }

                } else {
                    const thin = step.wall ? tolerance / 20 : tolerance / 2;
                    const run = (pts: P2[], kind: 'lead' | 'cut', feed: number) => {
                        const from = w.at()!;
                        const all = thinPoints([from, ...pts.map((q): [number, number, number] => [q[0], q[1], z])], thin);
                        all.slice(1).forEach((q) => w.feed(kind, q, feed));
                    };
                    if (w.at()![2] > z + 1e-9) {
                        // Still lifted: down along the lead-in, through cleared area.
                        rampAlong(step.lead, z);
                    } else {
                        run(step.lead, 'lead', f.leadIn);
                    }
                    run(step.cut, 'cut', f.cutting);
                    run(step.out, 'lead', f.leadOut);
                }
            }
        }
        if (left.length) {
            standing = boolean(standing, left, ClipperLib.ClipType.ctUnion);
        }
        const at = w.at();
        if (at && at[2] < h.retract) {
            w.retract([at[0], at[1], h.retract], f.cutting);
        }
    });
    if (!w.at()) {
        throw new Error(rough ? rough.nothing : 'There is nothing to clear between the top and bottom heights');
    }
    leave(w, h, f);
    return w.done();
}
