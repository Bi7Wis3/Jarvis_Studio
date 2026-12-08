// 2D contour: the tool's edge runs along the outline of picked flat faces or ticked sketches, outside the material,
// with arc leads; beside an open sketch line on one side of it.

import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type ContourLead, type ContourOperation, type JobGeometry } from './job';
import { pickedXY, stayDown } from './link2d';
import { arcPieces, newFeedOptimization, pathWriter, reduceCornerFeeds, where } from './moves';
import { insideLoop, levelOutlines, lineOffset, loopLength, loopMiddle, offsetRegions, oriented, safeOffset, startAt, toLine, toLoops, toSegment, type Region2 } from './offset';
import { checkRest, piecesInside, restBesideLoop, restReach } from './rest2d';
import { stepLevels, type Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

export function newContourOperation(id: string, name: string, tool: CamTool): ContourOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    const round = (v: number) => Number(v.toFixed(4));
    const lead = (): ContourLead => ({ on: true, radius: round(diameter / 10), sweep: 90, length: round(diameter / 10), perpendicular: false, verticalRadius: round(diameter / 10) });
    return {
        id,
        name,
        type: 'contour2d',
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
        contour: {
            tolerance: 0.01,
            direction: 'climb',
            roughingPasses: false,
            roughingCount: 1,
            roughingStepover: round(0.4 * diameter),
            // On from the start: full depth in one pass is too much for a light machine.
            multipleDepths: true,
            maxStepdown: round(Math.max(0.1, diameter / 2)),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
            leadIn: lead(),
            leadOut: lead(),
            sameAsLeadIn: true,
            tabs: false,
            tabShape: 'rectangular',
            tabWidth: 6,
            tabHeight: 2,
            tabDistance: 50,
            reverse: false,
            tangentialExtension: 0,
            separateEndExtension: false,
            tangentialEndExtension: 0,
            finishingOverlap: 0,
            ramp: false,
            rampAngle: 2,
            rampMaxStepdown: round(Math.max(0.1, diameter / 2)),
            rampClearance: 2.5,
            tabPositioning: 'distance',
            tabPoints: [],
            finishingPasses: false,
            finishingCount: 1,
            finishingStepover: round(Math.max(0.05, diameter / 20)),
            repeatFinishingPass: false,
            finishFeed: face.feeds.cutting,
            finishAtFinalDepth: false,
            finishingStepdowns: 0,
            finishingStepdown: 0.2,
            evenStepdowns: false,
            feedOptimization: newFeedOptimization(face.feeds.cutting),
            keepToolDown: false,
            stayDownDistance: 50,
            liftHeight: 0,
            entryPositions: false,
            entryPoints: [],
            predrilled: false,
            predrilledPoints: [],
            bothWays: false,
            orderByDepth: false,
            orderByStep: false,
            preserveOrder: false,
            taperAngle: 0,
            cornerMode: 'roll',
        },
    };
}

const dist = (a: P2, b: P2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

const unit = (a: P2, b: P2): P2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};

/**
 * The lead into M (travelling along t) from the side n, and the lead out of M continuing on the same circle:
 * a straight piece, then an arc ending tangent at M; mirrored on the way out.
 */
export function leads(M: P2, t: P2, awayLeft: boolean, lead: ContourLead, scale: number, tolerance: number): { into: P2[]; out: P2[] } {
    const R = lead.radius * scale;
    const L = lead.length * scale;
    const phi = Math.min(lead.sweep, 180) * Math.PI / 180;
    const n: P2 = awayLeft ? [-t[1], t[0]] : [t[1], -t[0]];
    const s = awayLeft ? 1 : -1;
    const into: P2[] = [];
    const out: P2[] = [];
    if (R > 0 && phi > 0) {
        const C: P2 = [M[0] + R * n[0], M[1] + R * n[1]];
        const theta = Math.atan2(M[1] - C[1], M[0] - C[0]);
        const N = arcPieces(R, phi, tolerance);
        const on = (a: number): P2 => [C[0] + R * Math.cos(a), C[1] + R * Math.sin(a)];
        const tangent = (a: number): P2 => [-s * Math.sin(a), s * Math.cos(a)];
        const a0 = theta - s * phi;
        const A = on(a0);
        const tA = tangent(a0);
        // Perpendicular: the straight piece points straight away from the pass, not along the arc's end.
        into.push(lead.perpendicular ? [A[0] + L * n[0], A[1] + L * n[1]] : [A[0] - L * tA[0], A[1] - L * tA[1]]);
        for (let j = 0; j < N; j++) {
            into.push(on(a0 + s * phi * j / N));
        }
        for (let j = 1; j <= N; j++) {
            out.push(on(theta + s * phi * j / N));
        }
        const a1 = theta + s * phi;
        const B = on(a1);
        const tB = tangent(a1);
        out.push(lead.perpendicular ? [B[0] + L * n[0], B[1] + L * n[1]] : [B[0] + L * tB[0], B[1] + L * tB[1]]);
    } else if (L > 0) {
        into.push(lead.perpendicular ? [M[0] + L * n[0], M[1] + L * n[1]] : [M[0] - L * t[0], M[1] - L * t[1]]);
        out.push(lead.perpendicular ? [M[0] + L * n[0], M[1] + L * n[1]] : [M[0] + L * t[0], M[1] + L * t[1]]);
    }
    return { into: into.filter((p) => Math.hypot(p[0] - M[0], p[1] - M[1]) > 1e-9), out: out.filter((p) => Math.hypot(p[0] - M[0], p[1] - M[1]) > 1e-9) };
}

/** Whether the polyline stays on the allowed side of the pass loop (touching it is allowed, crossing it is not). */
function leadClear(line: P2[], loop: P2[], outside: boolean): boolean {
    const allowed = (p: P2) => toLoops(p, [loop]).d < 1e-7 || insideLoop(p, loop) !== outside;
    for (let i = 0; i < line.length; i++) {
        if (!allowed(line[i])) {
            return false;
        }
        if (i + 1 < line.length) {
            const [a, b] = [line[i], line[i + 1]];
            if (!allowed([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) {
                return false;
            }
            for (let j = 0; j < loop.length; j++) {
                const c = loop[j];
                const d = loop[(j + 1) % loop.length];
                const r = [b[0] - a[0], b[1] - a[1]];
                const q = [d[0] - c[0], d[1] - c[1]];
                const den = r[0] * q[1] - r[1] * q[0];
                if (Math.abs(den) < 1e-18) {
                    continue;
                }
                const w = [c[0] - a[0], c[1] - a[1]];
                const t = (w[0] * q[1] - w[1] * q[0]) / den;
                const u = (w[0] * r[1] - w[1] * r[0]) / den;
                if (t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9) {
                    return false;
                }
            }
        }
    }
    return true;
}

/** Points along a polyline from distance `from` for `length` (closed: round and round; open: from <= to within it). */
export function walk(line: P2[], closed: boolean, from: number, to: number): P2[] {
    const n = line.length;
    const segs = closed ? n : n - 1;
    const cum = [0];
    for (let i = 0; i < segs; i++) {
        cum.push(cum[i] + dist(line[i], line[(i + 1) % n]));
    }
    const total = cum[segs];
    const at = (s: number): { p: P2; i: number } => {
        let u = closed ? ((s % total) + total) % total : Math.min(total, Math.max(0, s));
        let i = 0;
        while (i < segs - 1 && cum[i + 1] < u) {
            i++;
        }
        u -= cum[i];
        const l = cum[i + 1] - cum[i];
        const t = l > 0 ? Math.min(1, u / l) : 0;
        const [a, b] = [line[i], line[(i + 1) % n]];
        return { p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], i };
    };
    const out: P2[] = [at(from).p];
    if (to >= from) {
        // Every corner passed on the way, lap after lap.
        const lap = Math.floor(from / total);
        for (let k = lap; closed ? k * total < to : k <= lap; k++) {
            for (let i = 1; i <= segs; i++) {
                const s = k * total + cum[i];
                if (s > from + 1e-12 && s < to - 1e-12) {
                    out.push(line[i % n]);
                }
            }
        }
    } else {
        for (let i = segs - 1; i >= 1; i--) {
            if (cum[i] < from - 1e-12 && cum[i] > to + 1e-12) {
                out.push(line[i]);
            }
        }
    }
    out.push(at(to).p);
    return out;
}

/** Direction of travel at distance s along a closed loop. */
export function tangentAt(loop: P2[], s: number): P2 {
    const pts = walk(loop, true, s, s + 1e-6);
    const [a, b] = [pts[0], pts[pts.length - 1]];
    return dist(a, b) > 1e-15 ? unit(a, b) : unit(loop[0], loop[1 % loop.length]);
}

/** Whether the segments ab and cd cross (touching does not count). */
function crosses(a: P2, b: P2, c: P2, d: P2): boolean {
    const r = [b[0] - a[0], b[1] - a[1]];
    const q = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(den) < 1e-18) {
        return false;
    }
    const w0 = [c[0] - a[0], c[1] - a[1]];
    const t = (w0[0] * q[1] - w0[1] * q[0]) / den;
    const u = (w0[0] * r[1] - w0[1] * r[0]) / den;
    return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

/** Whether a lead keeps `want` clear of an open line, carried on straight far past both ends, and never crosses it. */
function openClear(line: P2[], extended: P2[], want: number): boolean {
    for (let i = 0; i + 1 < line.length; i++) {
        for (let j = 0; j + 1 < extended.length; j++) {
            if (crosses(line[i], line[i + 1], extended[j], extended[j + 1])) {
                return false;
            }
        }
    }
    for (let i = 0; i < line.length; i++) {
        const next = line[Math.min(i + 1, line.length - 1)];
        for (const k of [0, 0.25, 0.5, 0.75]) {
            const q: P2 = [line[i][0] + k * (next[0] - line[i][0]), line[i][1] + k * (next[1] - line[i][1])];
            if (toLine(q, extended) < want - 1e-7) {
                return false;
            }
        }
    }
    return true;
}

export function contourToolpath(op: ContourOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const tool = op.tool;
    if (isTurning(tool.type)) {
        throw new Error('Contouring needs a milling tool');
    }
    const radius = num(tool.body, 'diameter') * unitScale(tool) / 2;
    if (!(radius > 0)) {
        throw new Error('The tool has no diameter');
    }
    const p = op.contour;
    const f = op.feeds;
    const leadIn = p.leadIn;
    // Same as lead-in belongs to the lead-out: with the lead-out off there is none.
    const leadOut = p.leadOut.on && p.sameAsLeadIn ? { ...p.leadIn, on: true } : p.leadOut;
    if (!(f.cutting > 0) || !(f.plunge > 0) || (leadIn.on && !(f.leadIn > 0)) || (leadOut.on && !(f.leadOut > 0))) {
        throw new Error('The cutting, lead-in, lead-out and plunge feedrates must be more than 0');
    }
    for (const lead of [leadIn, leadOut]) {
        if (lead.on && (!(lead.radius >= 0) || !(lead.length >= 0) || !(lead.sweep >= 0) || lead.sweep > 180 || !((lead.verticalRadius ?? 0) >= 0))) {
            throw new Error('Lead radii and lengths cannot be less than 0, and the sweep must be 0 to 180 degrees');
        }
    }
    const radialStock = p.stockToLeave ? p.radialStock : 0;
    const axialStock = p.stockToLeave ? p.axialStock : 0;
    if (!(radialStock >= 0) || !(axialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    const roughing = p.roughingPasses ? Math.round(p.roughingCount) : 0;
    if (p.roughingPasses && (!(roughing >= 1) || roughing > 100 || !(p.roughingStepover > 0))) {
        throw new Error('Roughing needs 1 to 100 passes and a stepover of more than 0');
    }
    const chains = picked.chains ?? [];
    if (!picked.regions.length && !chains.length) {
        throw new Error('Pick the faces to contour');
    }
    const tabs = !!p.tabs;
    const tabWidth = p.tabWidth ?? 0;
    const tabHeight = p.tabHeight ?? 0;
    const tabDistance = p.tabDistance ?? 0;
    const atPoints = p.tabPositioning === 'points';
    if (tabs && (!(tabWidth > 0) || !(tabHeight > 0) || (!atPoints && !(tabDistance > 0)))) {
        throw new Error('The tab width, height and distance must be more than 0');
    }
    // Picked points in the part's own frame, seen along the tool.
    const tabPoints = tabs && atPoints ? pickedXY(g, p.tabPoints) : [];
    if (tabs && atPoints && !tabPoints.length) {
        throw new Error('Pick the points on the part where the tabs go');
    }
    const finishCount = p.finishingPasses ? Math.round(p.finishingCount ?? 1) : 0;
    const finishStep = p.finishingStepover ?? 0;
    if (p.finishingPasses && (!(finishCount >= 1) || finishCount > 100 || !(finishStep > 0))) {
        throw new Error('Finishing needs 1 to 100 passes and a finishing stepover of more than 0');
    }
    const finishFeed = p.finishFeed ?? f.cutting;
    if (!(finishFeed > 0)) {
        throw new Error('The finish feedrate must be more than 0');
    }
    // The finishing passes only at the last level: the levels above stop a finishing stepover beyond them.
    const finalOnly = !!p.finishAtFinalDepth && finishCount > 0 && p.multipleDepths;
    const repeat = !!p.repeatFinishingPass;
    const rest = op.rest ?? null;
    if (rest) {
        checkRest(rest);
        if (tabs) {
            throw new Error('Tabs and rest machining together are not built: untick one of them');
        }
    }
    const overlap = p.finishingOverlap ?? 0;
    const startExtension = p.tangentialExtension ?? 0;
    const endExtension = p.separateEndExtension ? p.tangentialEndExtension ?? 0 : startExtension;
    if (!(overlap >= 0) || !(startExtension >= 0) || !(endExtension >= 0)) {
        throw new Error('The finishing overlap and the tangential extensions cannot be less than 0');
    }
    const ramp = !!p.ramp;
    const rampAngle = p.rampAngle ?? 2;
    const rampStep = p.rampMaxStepdown ?? Infinity;
    const rampClearance = p.rampClearance ?? 0;
    if (ramp && (!(rampAngle > 0) || rampAngle >= 90 || !(rampStep > 0) || !(rampClearance >= 0))) {
        throw new Error('The ramp angle must be between 0 and 90 degrees, the maximum ramp stepdown more than 0 and the ramp clearance 0 or more');
    }
    const rampSlope = Math.tan(rampAngle * Math.PI / 180);
    // The wall taper moves each level above the bottom towards the material.
    const taper = p.multipleDepths ? p.taperAngle ?? 0 : 0;
    if (!(Math.abs(taper) < 90)) {
        throw new Error('The wall taper angle must be between -90 and 90 degrees');
    }
    if (taper !== 0 && rest) {
        throw new Error('A wall taper and rest machining together are not built: untick one of them');
    }
    const taperSlope = Math.tan(taper * Math.PI / 180);
    const sharp = p.cornerMode === 'sharp';
    const bothWays = !!p.bothWays;
    const entryXY = p.entryPositions ? pickedXY(g, p.entryPoints) : [];
    if (p.entryPositions && !entryXY.length) {
        throw new Error('Pick the entry positions on the part, or untick Entry positions');
    }
    const drillXY = p.predrilled ? pickedXY(g, p.predrilledPoints) : [];
    if (p.predrilled && !drillXY.length) {
        throw new Error('Pick the pre-drilled positions on the part, or untick Pre-drilled positions');
    }
    const verticalIn = leadIn.on ? leadIn.verticalRadius ?? 0 : 0;
    const verticalOut = leadOut.on ? leadOut.verticalRadius ?? 0 : 0;
    // The tool's centre stays up over the tab's width and its own diameter.
    const tabHalf = tabWidth / 2 + radius;
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Material on the right of travel is climb milling with a clockwise spindle.
    const rightMaterial = (p.direction === 'climb') === f.clockwise;
    const w = pathWriter(op.linking);
    const link = stayDown(w, p, radius, tolerance, f.cutting, f.plunge);
    let clearance = -Infinity;
    const sketched = chains.length ? levelOutlines(chains, tolerance) : { regions: [], open: [] };
    if (rest && sketched.open.length) {
        throw new Error('Rest machining takes closed outlines only: an open sketch line has no corners to clean up');
    }
    const base = radius + radialStock;
    // Finishing passes nearest the wall (the last pass alone when they are off), roughing passes beyond them.
    const finishing = Array.from({ length: Math.max(1, finishCount) }, (_, j) => base + (Math.max(1, finishCount) - 1 - j) * finishStep);
    const standOff = finalOnly ? [base + finishCount * finishStep] : [];
    const outermost = finalOnly ? standOff[0] : finishing[0];
    const roughs = Array.from({ length: roughing }, (_, i) => outermost + (roughing - i) * p.roughingStepover);
    type PassKind = { d: number; finish: boolean; upper: boolean };
    const kinds: PassKind[] = [
        ...roughs.map((d) => ({ d, finish: false, upper: true })),
        ...standOff.map((d) => ({ d, finish: false, upper: true })),
        ...finishing.map((d) => ({ d, finish: true, upper: !finalOnly })),
        ...(repeat ? [{ d: base, finish: true, upper: !finalOnly }] : []),
    ];
    const distances = kinds.map((k) => k.d);
    const reach = Math.max(...distances) - base + 10 * tolerance + tabHeight * Math.abs(taperSlope);
    let cutFeed = f.cutting;
    // Which picked tab point goes to which outline: the nearest one.
    const sources: { loop: P2[]; closed: boolean }[] = [
        ...picked.regions.flatMap((r) => [r.outer, ...r.holes]),
        ...sketched.regions.flatMap((r) => [r.outer, ...r.holes]),
    ].filter((l) => l.length >= 3).map((loop) => ({ loop, closed: true }));
    for (const { line } of sketched.open) {
        sources.push({ loop: line, closed: false });
    }
    const owner = tabPoints.map((q) => {
        let best = -1;
        let d = Infinity;
        sources.forEach((src, i) => {
            const e = src.closed ? toLoops(q, [src.loop]).d : toLine(q, src.loop);
            if (e < d) {
                [d, best] = [e, i];
            }
        });
        return best;
    });
    /** The picked tab points that belong to this outline, moved onto the nearest of its passes. */
    const pickedTabs = (source: P2[], pass: P2[][], closed: boolean): P2[] => {
        const index = sources.findIndex((src) => src.loop === source);
        return tabPoints.filter((_, i) => owner[i] === index).map((q) => {
            let best: P2 = q;
            let d = Infinity;
            for (const pts of pass) {
                const segs = closed ? pts.length : pts.length - 1;
                for (let i = 0; i < segs; i++) {
                    const near = toSegment(q, pts[i], pts[(i + 1) % pts.length]);
                    if (near.d < d) {
                        [d, best] = [near.d, near.q];
                    }
                }
            }
            return best;
        });
    };
    type Heights = Record<'clearance' | 'retract' | 'feed' | 'top' | 'bottom', number>;

    /** Tab centres spread along a pass, about the tab distance apart. */
    const layTabs = (pts: P2[], closed: boolean): P2[] => {
        const segs = closed ? pts.length : pts.length - 1;
        const length = Array.from({ length: segs }, (_, i) => dist(pts[i], pts[(i + 1) % pts.length])).reduce((s, l) => s + l, 0);
        const count = Math.max(1, Math.round(length / tabDistance));
        if (length / count < 2 * tabHalf + 2 * radius) {
            const [x, y] = loopMiddle(pts);
            throw new Error(`The tabs do not fit along the outline at ${where(x, y)}: make them narrower, fewer or use a smaller tool`);
        }
        const centres: P2[] = [];
        let run = 0;
        let next = 0;
        for (let i = 0; i < segs && next < count; i++) {
            const a = pts[i];
            const b = pts[(i + 1) % pts.length];
            const l = dist(a, b);
            for (let s = (next + 0.5) * length / count; next < count && s <= run + l + 1e-9; s = (++next + 0.5) * length / count) {
                const t = l > 0 ? Math.min(1, Math.max(0, (s - run) / l)) : 0;
                centres.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
            }
            run += l;
        }
        return centres;
    };
    /** Pass distance from the outline at level z: with a wall taper, nearer the material the higher the level. */
    const tapered = (d: number, z: number, bottom: number): number => {
        const at = d - (z - bottom) * taperSlope;
        if (!(at > 1e-9)) {
            throw new Error(`The wall taper brings the pass at Z${Number(z.toFixed(4))} onto the outline: use a smaller angle`);
        }
        return at;
    };

    // The work as units (one outline or open line each) of jobs (one pass at one level each), ordered below.
    type Job = { z: number; k: number; i: number; run: () => void };
    const units: { near: (q: P2) => number; jobs: Job[] }[] = [];
    const outlines = [...picked.regions.map((region) => ({ region, flip: false })), ...sketched.regions.map((region) => ({ region, flip: !!p.reverse }))];
    for (const { region, flip } of outlines) {
        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        clearance = Math.max(clearance, h.clearance);
        const levels = stepLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, p);
        if (levels[levels.length - 1] > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        const loops = [
            ...(region.outer.length >= 3 ? [{ loop: region.outer, outside: !flip }] : []),
            ...region.holes.filter((hole) => hole.length >= 3).map((loop) => ({ loop, outside: flip })),
        ];
        for (const { loop, outside } of loops) {
            const bottom = levels[levels.length - 1];
            // The passes at a level, each with its kind; a shrunk opening may lose the passes furthest in.
            const passCache = new Map<number, { pts: P2[][]; kind: PassKind; j: number }[]>();
            const passesAt = (z: number) => {
                const key = taperSlope ? z : 0;
                if (!passCache.has(key)) {
                    passCache.set(key, distances.map((d0, j) => {
                        const d = taperSlope ? tapered(d0, z, bottom) : d0;
                        const made = safeOffset([{ outer: oriented(loop, true), holes: [] }], outside ? d : -d, tolerance, sharp);
                        const found = made.map((r) => r.outer).filter((l) => l.length >= 3);
                        if (!found.length && j === distances.length - 1) {
                            const [x, y] = loopMiddle(loop);
                            throw new Error(`The tool does not fit into the opening at ${where(x, y)}`);
                        }
                        // A grown outline is one piece; a shrunk opening may fall apart into several.
                        return { pts: outside ? found.slice(0, 1) : found, kind: kinds[j], j };
                    }).filter((q) => q.pts.length));
                }
                return passCache.get(key)!;
            };
            // Tabs are laid out along the last pass and carried across to the passes before it.
            const lastPasses = passesAt(bottom);
            const last = lastPasses[lastPasses.length - 1].pts;
            const centres = !tabs ? [] : atPoints ? pickedTabs(loop, last, true) : last.flatMap((pts) => layTabs(pts, true));
            // Rest machining: only the stretches of each pass where the tool meets what the earlier tool left.
            const restAt = new Map<string, Region2[] | null>();
            const restZone = (z: number): Region2[] | null => {
                const reachNow = restReach(rest!, z - h.bottom);
                const key = reachNow ? `${reachNow.radius} ${reachNow.stock}` : 'all';
                if (!restAt.has(key)) {
                    const far = Math.max(...distances) + 2 * radius + rest!.diameter + rest!.stockToLeave + 10;
                    restAt.set(key, reachNow ? offsetRegions(restBesideLoop(loop, outside, reachNow, tolerance, far), radius + 2 * tolerance, tolerance) : null);
                }
                return restAt.get(key)!;
            };
            let turn = 0;
            const jobs: Job[] = [];
            levels.forEach((z, k) => {
                const final = k === levels.length - 1;
                passesAt(z).forEach((pass) => {
                    const kind = pass.kind;
                    if (!final && !kind.upper) {
                        return;
                    }
                    jobs.push({
                        z, k, i: pass.j, run: () => {
                            cutFeed = kind.finish ? finishFeed : f.cutting;
                            const zone = rest ? restZone(z) : null;
                            for (const pts of pass.pts) {
                                const near = tabs && z < bottom + tabHeight - 1e-9 ? centres.filter((c) => toLoops(c, [pts]).d <= reach) : [];
                                const pieces = zone ? piecesInside(pts, zone) : 'all';
                                if (pieces === 'all') {
                                    cutPass(pts, outside, z, h, near, bottom, k === 0 ? h.top : levels[k - 1], bothWays && turn++ % 2 === 1);
                                } else {
                                    const ccwTravel = outside ? !rightMaterial : rightMaterial;
                                    for (const piece of pieces) {
                                        cutPiece(ccwTravel ? piece : [...piece].reverse(), z, h);
                                    }
                                }
                            }
                        },
                    });
                });
            });
            units.push({ near: (q) => toLoops(q, [loop]).d, jobs });
        }
    }

    for (const { z: lineZ, line } of sketched.open) {
        const h = resolveHeights(op.heights, g, { top: lineZ, bottom: lineZ });
        clearance = Math.max(clearance, h.clearance);
        const levels = stepLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, p);
        if (levels[levels.length - 1] > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        const clean = line.filter((q, i) => i === 0 || dist(q, line[i - 1]) > 1e-9);
        if (clean.length < 2) {
            continue;
        }
        const n = clean.length;
        const t0 = unit(clean[0], clean[1]);
        const tn = unit(clean[n - 2], clean[n - 1]);
        const ext: P2[] = [
            ...(startExtension > 0 ? [[clean[0][0] - startExtension * t0[0], clean[0][1] - startExtension * t0[1]] as P2] : []),
            ...clean,
            ...(endExtension > 0 ? [[clean[n - 1][0] + endExtension * tn[0], clean[n - 1][1] + endExtension * tn[1]] as P2] : []),
        ];
        const bottom = levels[levels.length - 1];
        const passCache = new Map<number, { pts: P2[]; d: number; kind: PassKind; j: number }[]>();
        const passesAt = (z: number) => {
            const key = taperSlope ? z : 0;
            if (!passCache.has(key)) {
                passCache.set(key, distances.map((d0, j) => {
                    const d = taperSlope ? tapered(d0, z, bottom) : d0;
                    const made = lineOffset(ext, d, tolerance, !!p.reverse, sharp);
                    if (!made && j === distances.length - 1) {
                        const [x, y] = loopMiddle(clean);
                        throw new Error(`The tool does not fit beside the open line at ${where(x, y)}`);
                    }
                    if (!made || made.length < 2) {
                        return null;
                    }
                    // The tool runs on the left of the line as drawn (on its right when reversed), the material on the other side.
                    const materialRight = !p.reverse;
                    return { pts: materialRight === rightMaterial ? made : [...made].reverse(), d, kind: kinds[j], j };
                }).filter((q): q is { pts: P2[]; d: number; kind: PassKind; j: number } => !!q));
            }
            return passCache.get(key)!;
        };
        const far = 10 * (base + roughing * p.roughingStepover + (levels[0] - bottom) * Math.abs(taperSlope)
            + Math.max(leadIn.radius + leadIn.length + (leadIn.verticalRadius ?? 0), leadOut.radius + leadOut.length + (leadOut.verticalRadius ?? 0)) + 1);
        const e0 = unit(ext[0], ext[1]);
        const en = unit(ext[ext.length - 2], ext[ext.length - 1]);
        const extended: P2[] = [[ext[0][0] - far * e0[0], ext[0][1] - far * e0[1]], ...ext, [ext[ext.length - 1][0] + far * en[0], ext[ext.length - 1][1] + far * en[1]]];
        const lastPasses = passesAt(bottom);
        const lastOpen = lastPasses[lastPasses.length - 1].pts;
        const centres = !tabs ? [] : atPoints ? pickedTabs(line, [lastOpen], false) : layTabs(lastOpen, false);
        let turn = 0;
        const jobs: Job[] = [];
        levels.forEach((z, k) => {
            for (const { pts, d, kind, j } of passesAt(z)) {
                if (k < levels.length - 1 && !kind.upper) {
                    continue;
                }
                jobs.push({
                    z, k, i: j, run: () => {
                        cutFeed = kind.finish ? finishFeed : f.cutting;
                        const near = tabs && z < bottom + tabHeight - 1e-9 ? centres.filter((c) => toLine(c, pts) <= reach) : [];
                        cutOpen(pts, z, h, near, bottom, k === 0 ? h.top : levels[k - 1], extended, d, bothWays && turn++ % 2 === 1);
                    },
                });
            }
        });
        units.push({ near: (q) => toLine(q, clean), jobs });
    }

    // Order: by step puts each pass's levels together; by depth runs every outline at one level before the next level;
    // without Preserve order the nearest outline comes next.
    const preserve = p.preserveOrder ?? true;
    const byStep = (a: Job, b: Job) => p.orderByStep ? a.i - b.i || a.k - b.k : a.k - b.k || a.i - b.i;
    const runUnits = (groups: Job[][], near: ((q: P2) => number)[]) => {
        const left = groups.map((jobs, u) => ({ jobs, u }));
        while (left.length) {
            let pick = 0;
            const at = w.at();
            if (!preserve && at) {
                let best = Infinity;
                left.forEach((gr, i) => {
                    const d = near[gr.u]([at[0], at[1]]);
                    if (d < best - 1e-9) {
                        [best, pick] = [d, i];
                    }
                });
            }
            left.splice(pick, 1)[0].jobs.forEach((job) => job.run());
        }
    };
    const sorted = units.map((u) => [...u.jobs].sort(byStep));
    if (p.orderByDepth) {
        const zs = [...new Set(units.flatMap((u) => u.jobs.map((j) => Math.round(j.z * 1e9))))].sort((a, b) => b - a);
        for (const zk of zs) {
            const groups = sorted.map((jobs) => jobs.filter((j) => Math.round(j.z * 1e9) === zk));
            const kept = groups.map((jobs, u) => ({ jobs, u })).filter((gr) => gr.jobs.length);
            runUnits(kept.map((gr) => gr.jobs), kept.map((gr) => units[gr.u].near));
        }
    } else {
        runUnits(sorted, units.map((u) => u.near));
    }

    /** Lead lines into `M` and out of `E` that pass the check, shrunk until they do; none when nothing fits. */
    function fitLead(lead: ContourLead, which: 'into' | 'out', M: P2, t: P2, awayLeft: boolean, clear: (line: P2[]) => boolean): P2[] {
        if (!lead.on) {
            return [];
        }
        for (const scale of [1, 0.5, 0.25, 0.125, 0.0625]) {
            const line = leads(M, t, awayLeft, lead, scale, tolerance)[which];
            if (!line.length) {
                return [];
            }
            if (clear(which === 'into' ? [...line, M] : [M, ...line])) {
                return line;
            }
        }
        // No room for a lead: straight down and up on the path.
        return [];
    }

    /** Radius of an upright lead at `at` along `t` (backwards for a lead-in), halved until its foot is clear; 0 when none fits. */
    function fitVertical(want: number, at: P2, t: P2, sign: 1 | -1, room: number, clear: (line: P2[]) => boolean): number {
        for (let r = Math.min(want, room), k = 0; r > 1e-9 && k < 3; r /= 2, k++) {
            const foot: P2 = [at[0] + sign * r * t[0], at[1] + sign * r * t[1]];
            if (clear(sign < 0 ? [foot, at] : [at, foot])) {
                return r;
            }
        }
        return 0;
    }

    /** Height the ramp down to z starts at, below the level above. */
    function rampTop(z: number, h: Heights, above: number): number {
        const feedZ = Math.min(h.retract, Math.max(h.feed, z));
        return ramp ? Math.max(z, Math.min(feedZ, above + rampClearance)) : z;
    }

    /**
     * Down to the entry (along an upright arc of radius `vertical` coming in along t0 when it has room) and along the
     * lead into the start at `zr`; across from the last pass without retracting where that is allowed.
     */
    function enter(entry: P2, into: P2[], start: P2, zr: number, z: number, h: Heights, t0: P2, vertical: number, clear: (line: P2[]) => boolean) {
        const feedZ = Math.min(h.retract, Math.max(h.feed, z));
        const rv = vertical > 0 ? fitVertical(vertical, entry, t0, -1, feedZ - zr, clear) : 0;
        const top: P2 = rv > 0 ? [entry[0] - rv * t0[0], entry[1] - rv * t0[1]] : entry;
        if (!link.across(top, zr + rv, h.retract)) {
            link.settle();
            const at = w.at();
            if (!at) {
                w.rapid([top[0], top[1], h.clearance]);
            } else {
                const travel = Math.max(at[2], h.retract);
                w.rapid([at[0], at[1], travel]);
                w.rapid([top[0], top[1], travel]);
            }
            w.rapid([top[0], top[1], h.retract]);
            w.rapid([top[0], top[1], feedZ]);
            w.feed('plunge', [top[0], top[1], zr + rv], f.plunge);
        }
        if (rv > 0) {
            const n = arcPieces(rv, Math.PI / 2, tolerance);
            for (let k = 1; k <= n; k++) {
                const a = k / n * Math.PI / 2;
                w.feed('lead', [entry[0] - rv * Math.cos(a) * t0[0], entry[1] - rv * Math.cos(a) * t0[1], zr + rv * (1 - Math.sin(a))], f.leadIn);
            }
        }
        into.slice(1).forEach((q) => w.feed('lead', [q[0], q[1], zr], f.leadIn));
        if (into.length) {
            w.feed('lead', [start[0], start[1], zr], f.leadIn);
        }
    }

    /** Off the pass: up along an upright arc carrying on along tE when it has room, then the retract (put off when staying down). */
    function leave(tE: P2, h: Heights, feed: number, clear: (line: P2[]) => boolean) {
        const end = w.at()!;
        const rv = verticalOut > 0 ? fitVertical(verticalOut, [end[0], end[1]], tE, 1, h.retract - end[2], clear) : 0;
        if (rv > 0) {
            const n = arcPieces(rv, Math.PI / 2, tolerance);
            for (let k = 1; k <= n; k++) {
                const a = k / n * Math.PI / 2;
                w.feed('lead', [end[0] + rv * Math.sin(a) * tE[0], end[1] + rv * Math.sin(a) * tE[1], end[2] + rv * (1 - Math.cos(a))], f.leadOut);
            }
        }
        link.leave(h.retract, feed);
    }

    /** Along a ramp (points with their heights), the tool kept up over any tab it would cut into. */
    function rampOver(pts: [number, number, number][], centres: P2[], bottom: number) {
        const top = bottom + tabHeight;
        const over = (q: P2) => centres.some((c) => dist(q, c) < tabHalf - 1e-9);
        const go = (q: [number, number, number]) => {
            const at = w.at()!;
            const down = q[2] < at[2] - 1e-9;
            w.feed(down ? 'plunge' : 'cut', q, down ? f.plunge : cutFeed);
        };
        for (let i = 1; i < pts.length; i++) {
            const [a, b] = [pts[i - 1], pts[i]];
            const ts = [0, 1];
            for (const c of centres) {
                // Where the move crosses the circle the tool's centre must keep out of below the tab's top.
                const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
                const [fx, fy] = [a[0] - c[0], a[1] - c[1]];
                const A = dx * dx + dy * dy;
                const B = 2 * (fx * dx + fy * dy);
                const C = fx * fx + fy * fy - tabHalf * tabHalf;
                const disc = B * B - 4 * A * C;
                if (A > 0 && disc > 0) {
                    for (const t of [(-B - Math.sqrt(disc)) / (2 * A), (-B + Math.sqrt(disc)) / (2 * A)]) {
                        if (t > 1e-12 && t < 1 - 1e-12) {
                            ts.push(t);
                        }
                    }
                }
            }
            ts.sort((x, y) => x - y);
            const point = (t: number): [number, number, number] => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
            for (let j = 1; j < ts.length; j++) {
                const [q0, q1] = [point(ts[j - 1]), point(ts[j])];
                const lifted = over([(q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2]);
                const at = w.at()!;
                if (lifted && at[2] < top - 1e-9) {
                    w.feed('cut', [at[0], at[1], top], cutFeed);
                }
                if (lifted) {
                    go([q1[0], q1[1], Math.max(top, q1[2])]);
                } else {
                    if (at[2] > q0[2] + 1e-9 && Math.hypot(at[0] - q0[0], at[1] - q0[1]) < 1e-9) {
                        w.feed('plunge', q0, f.plunge);
                    }
                    go(q1);
                }
            }
        }
    }

    function cutPass(pts: P2[], outside: boolean, z: number, h: Heights, centres: P2[], bottom: number, above: number, flip: boolean) {
        // Both ways: every other pass the other way round, so the material is on the other side of travel.
        const material = flip ? !rightMaterial : rightMaterial;
        const ccwTravel = outside ? !material : material;
        const path = ccwTravel ? pts : [...pts].reverse();
        let longest = 0;
        let best = -1;
        let M: P2 = path[0];
        // The start keeps clear of the tabs, with room for the leads.
        const free = (q: P2) => centres.every((c) => dist(q, c) > tabHalf + 2 * radius);
        // Entry and pre-drilled positions: the start where the pass comes nearest one of them.
        let drilled: P2 | null = null;
        if (entryXY.length || drillXY.length) {
            let d = Infinity;
            let from: P2 | null = null;
            for (const q of [...entryXY, ...drillXY]) {
                path.forEach((a, i) => {
                    const near = toSegment(q, a, path[(i + 1) % path.length]);
                    if (near.d < d - 1e-12 && free(near.q)) {
                        [d, best, longest, M, from] = [near.d, 1, i, near.q, q];
                    }
                });
            }
            drilled = from && drillXY.includes(from) && d <= 2 * radius + 1e-9 ? from : null;
        }
        if (best < 0) {
            path.forEach((a, i) => {
                const b = path[(i + 1) % path.length];
                const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (l > best && free([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) {
                    best = l;
                    longest = i;
                }
            });
            if (best >= 0) {
                const [a, b] = [path[longest], path[(longest + 1) % path.length]];
                M = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            }
        }
        if (best < 0) {
            const [x, y] = loopMiddle(path);
            throw new Error(`The tabs leave no room to start the cut at ${where(x, y)}: make them narrower or fewer`);
        }
        const a = path[longest];
        const b = path[(longest + 1) % path.length];
        const t = unit(a, b);
        const loop = startAt(path, longest, M);
        // The side away from the material: outside the outline, inside an opening.
        const awayLeft = outside ? !ccwTravel : ccwTravel;
        const clear = (line: P2[]) => leadClear(line, path, outside);
        if (drilled && (dist(drilled, M) > 1e-9 && !clear([drilled, M]))) {
            drilled = null;
        }
        const length = loopLength(loop);

        // A ramp ends at M: it starts that far back along the pass, lap after lap if need be. A pre-drilled hole needs none.
        const zr = drilled ? z : rampTop(z, h, above);
        let rampPts: [number, number, number][] = [];
        let start = M;
        let tStart = t;
        if (zr > z + 1e-9) {
            const slope = Math.min(rampSlope, rampStep / length);
            const travel = (zr - z) / slope;
            if (travel / length > 2000) {
                throw new Error('The ramp angle gives more than 2000 turns along the outline');
            }
            const along = walk(loop, true, length * Math.ceil(travel / length) - travel, length * Math.ceil(travel / length));
            let run = 0;
            rampPts = along.map((q, i) => {
                run += i ? dist(along[i - 1], q) : 0;
                return [q[0], q[1], zr - (zr - z) * Math.min(1, run / travel)];
            });
            rampPts[rampPts.length - 1] = [M[0], M[1], z];
            start = along[0];
            tStart = tangentAt(loop, length * Math.ceil(travel / length) - travel);
        }
        // Down the pre-drilled hole and straight across to the pass, in place of the lead-in.
        const into = drilled ? (dist(drilled, M) > 1e-9 ? [drilled] : []) : fitLead(leadIn, 'into', start, tStart, awayLeft, clear);
        // The overlap carries on past M along the pass; the lead out leaves from where it ends.
        const extra = overlap > 0 ? walk(loop, true, 0, overlap).slice(1) : [];
        const E = extra.length ? extra[extra.length - 1] : M;
        const tE = extra.length ? tangentAt(loop, overlap) : t;
        const out = fitLead(leadOut, 'out', E, tE, awayLeft, clear);

        const t0 = into.length ? unit(into[0], into.length > 1 ? into[1] : start) : tStart;
        enter(into.length ? into[0] : start, into, start, zr, z, h, t0, drilled ? 0 : verticalIn, clear);
        if (rampPts.length) {
            rampOver(rampPts, centres, bottom);
        }
        const line = [...loop, M];
        if (!centres.length) {
            line.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], cutFeed));
            extra.forEach((q) => w.feed('cut', [q[0], q[1], z], cutFeed));
        } else {
            overTabs(line, z, centres, bottom);
            if (extra.length) {
                const piece = [M, ...extra];
                const nearby = centres.filter((c) => toLine(c, piece) <= tabHalf + 10 * tolerance);
                if (nearby.length) {
                    overTabs(piece, z, nearby, bottom);
                } else {
                    extra.forEach((q) => w.feed('cut', [q[0], q[1], z], cutFeed));
                }
            }
        }
        out.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadOut));
        const tOut = out.length ? unit(out.length > 1 ? out[out.length - 2] : E, out[out.length - 1]) : tE;
        leave(tOut, h, f.leadOut, clear);
    }

    /** One pass beside an open line: lead in at its start, along it, lead out at its end (the other way round when `flip`). */
    function cutOpen(pass: P2[], z: number, h: Heights, centres: P2[], bottom: number, above: number, extended: P2[], want: number, flip: boolean) {
        const path = flip ? [...pass].reverse() : pass;
        const n = path.length;
        const S = path[0];
        const E = path[n - 1];
        const awayLeft = flip ? !rightMaterial : rightMaterial;
        const clear = (line: P2[]) => openClear(line, extended, want);
        const length = path.slice(1).reduce((s, q, i) => s + dist(path[i], q), 0);
        const zr = rampTop(z, h, above);
        let rampPts: [number, number, number][] = [];
        if (zr > z + 1e-9 && length > 1e-6) {
            // Back and forth along the start of the pass, down to z where it began.
            const drop = zr - z;
            const stretch = Math.min(length, drop / (2 * rampSlope));
            const slope = Math.min(rampSlope, rampStep / (2 * stretch));
            const cycles = Math.ceil(drop / (2 * stretch * slope) - 1e-9);
            if (cycles > 2000) {
                throw new Error('The ramp angle gives more than 2000 ramps along the open line');
            }
            const there = walk(path, false, 0, stretch);
            const back = walk(path, false, stretch, 0);
            const lap = [...there, ...back.slice(1)];
            const perCycle = 2 * stretch;
            rampPts = [[S[0], S[1], zr]];
            for (let c = 0; c < cycles; c++) {
                let run = 0;
                lap.slice(1).forEach((q, i) => {
                    run += dist(lap[i], q);
                    rampPts.push([q[0], q[1], zr - drop * (c * perCycle + run) / (cycles * perCycle)]);
                });
            }
            rampPts[rampPts.length - 1] = [S[0], S[1], z];
        }
        const tS = unit(path[0], path[1]);
        const tN = unit(path[n - 2], path[n - 1]);
        const into = fitLead(leadIn, 'into', S, tS, awayLeft, clear);
        const out = fitLead(leadOut, 'out', E, tN, awayLeft, clear);
        const t0 = into.length ? unit(into[0], into.length > 1 ? into[1] : S) : tS;
        enter(into.length ? into[0] : S, into, S, rampPts.length ? zr : z, z, h, t0, verticalIn, clear);
        if (rampPts.length) {
            rampOver(rampPts, centres, bottom);
        }
        if (!centres.length) {
            path.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], cutFeed));
        } else {
            overTabs(path, z, centres, bottom);
        }
        out.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadOut));
        const tOut = out.length ? unit(out.length > 1 ? out[out.length - 2] : E, out[out.length - 1]) : tN;
        leave(tOut, h, f.leadOut, clear);
    }

    /** A stretch of a pass where rest material is: straight down where the earlier tool has cleared, along it, up. */
    function cutPiece(piece: P2[], z: number, h: Heights) {
        enter(piece[0], [], piece[0], z, z, h, [1, 0], 0, () => true);
        piece.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], cutFeed));
        link.leave(h.retract, f.cutting);
    }

    /** Once round the pass at z, lifting over each tab. `line` starts and ends at the same point, clear of the tabs. */
    function overTabs(line: P2[], z: number, centres: P2[], bottom: number) {
        const cum = [0];
        for (let i = 1; i < line.length; i++) {
            cum.push(cum[i - 1] + dist(line[i - 1], line[i]));
        }
        const total = cum[cum.length - 1];
        // Where along the pass each tab sits: the nearest point to its centre.
        const at = centres.map((c) => {
            let s = 0;
            let nearest = Infinity;
            for (let i = 1; i < line.length; i++) {
                const [a, b] = [line[i - 1], line[i]];
                const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
                const t = l2 > 0 ? Math.min(1, Math.max(0, ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / l2)) : 0;
                const d = Math.hypot(a[0] + t * (b[0] - a[0]) - c[0], a[1] + t * (b[1] - a[1]) - c[1]);
                if (d < nearest) {
                    [nearest, s] = [d, cum[i - 1] + t * (cum[i] - cum[i - 1])];
                }
            }
            return s;
        });
        const top = bottom + tabHeight;
        const triangular = p.tabShape === 'triangular';
        // A triangular tab is only as wide at this level as its slopes are above it.
        const half = triangular ? tabHalf * (top - z) / tabHeight : tabHalf;
        const height = (s: number): number => {
            let zz = z;
            for (const c of at) {
                const off = Math.abs(s - c);
                if (off <= half + 1e-9) {
                    zz = Math.max(zz, triangular ? z + (top - z) * (1 - off / half) : top);
                }
            }
            return zz;
        };
        type Stop = { s: number; step?: 'up' | 'down' };
        const stops: Stop[] = cum.slice(1).map((s) => ({ s }));
        for (const c of at) {
            const [from, to] = [Math.max(0, c - half), Math.min(total, c + half)];
            stops.push(triangular ? { s: from } : { s: from, step: 'up' }, { s: c }, triangular ? { s: to } : { s: to, step: 'down' });
        }
        stops.sort((a, b) => a.s - b.s || (a.step === 'down' ? 1 : 0) - (b.step === 'down' ? 1 : 0));
        let seg = 1;
        let last = -1;
        for (const stop of stops) {
            if (!stop.step && stop.s - last < 1e-9) {
                continue;
            }
            while (seg < line.length - 1 && cum[seg] < stop.s - 1e-12) {
                seg++;
            }
            const l = cum[seg] - cum[seg - 1];
            const t = l > 0 ? Math.min(1, Math.max(0, (stop.s - cum[seg - 1]) / l)) : 1;
            const x = line[seg - 1][0] + t * (line[seg][0] - line[seg - 1][0]);
            const y = line[seg - 1][1] + t * (line[seg][1] - line[seg - 1][1]);
            if (stop.step === 'up') {
                w.feed('cut', [x, y, z], cutFeed);
                w.feed('cut', [x, y, top], cutFeed);
            } else if (stop.step === 'down') {
                w.feed('cut', [x, y, top], cutFeed);
                w.feed('plunge', [x, y, z], f.plunge);
            } else {
                const zz = height(stop.s);
                // Coming down a slope into the material is at the plunge feedrate.
                const down = zz < (w.at()?.[2] ?? zz) - 1e-9;
                w.feed(down ? 'plunge' : 'cut', [x, y, zz], down ? f.plunge : cutFeed);
            }
            last = stop.s;
        }
    }

    link.settle();
    const last = w.at();
    if (!last && rest) {
        throw new Error('No pass is left: the rest material tool reaches everywhere this tool does');
    }
    if (last) {
        w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    }
    // Both ways cuts climb and conventional by turns: every corner counts then.
    return reduceCornerFeeds(w.done(), p.feedOptimization, bothWays ? null : rightMaterial);
}
