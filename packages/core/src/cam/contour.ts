// 2D contour: the tool's edge runs along the outline of picked flat faces or ticked sketches, outside the material,
// with arc leads; beside an open sketch line on one side of it.

import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type ContourLead, type ContourOperation, type JobGeometry } from './job';
import { arcPieces, pathWriter, where } from './moves';
import { insideLoop, levelOutlines, lineOffset, loopLength, loopMiddle, oriented, safeOffset, startAt, toLine, toLoops } from './offset';
import { depthLevels, type Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

export function newContourOperation(id: string, name: string, tool: CamTool): ContourOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    const round = (v: number) => Number(v.toFixed(4));
    const lead = (): ContourLead => ({ on: true, radius: round(diameter / 10), sweep: 90, length: round(diameter / 10) });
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
        into.push([A[0] - L * tA[0], A[1] - L * tA[1]]);
        for (let j = 0; j < N; j++) {
            into.push(on(a0 + s * phi * j / N));
        }
        for (let j = 1; j <= N; j++) {
            out.push(on(theta + s * phi * j / N));
        }
        const a1 = theta + s * phi;
        const B = on(a1);
        const tB = tangent(a1);
        out.push([B[0] + L * tB[0], B[1] + L * tB[1]]);
    } else if (L > 0) {
        into.push([M[0] - L * t[0], M[1] - L * t[1]]);
        out.push([M[0] + L * t[0], M[1] + L * t[1]]);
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
        if (lead.on && (!(lead.radius >= 0) || !(lead.length >= 0) || !(lead.sweep >= 0) || lead.sweep > 180)) {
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
    if (tabs && (!(tabWidth > 0) || !(tabHeight > 0) || !(tabDistance > 0))) {
        throw new Error('The tab width, height and distance must be more than 0');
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
    // The tool's centre stays up over the tab's width and its own diameter.
    const tabHalf = tabWidth / 2 + radius;
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Material on the right of travel is climb milling with a clockwise spindle.
    const rightMaterial = (p.direction === 'climb') === f.clockwise;
    const w = pathWriter(op.linking);
    let clearance = -Infinity;
    const sketched = chains.length ? levelOutlines(chains, tolerance) : { regions: [], open: [] };
    const base = radius + radialStock;
    const distances = [...Array.from({ length: roughing }, (_, i) => base + (roughing - i) * p.roughingStepover), base];
    const reach = roughing * p.roughingStepover + 10 * tolerance;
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

    const outlines = [...picked.regions.map((region) => ({ region, flip: false })), ...sketched.regions.map((region) => ({ region, flip: !!p.reverse }))];
    for (const { region, flip } of outlines) {
        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        clearance = Math.max(clearance, h.clearance);
        const levels = depthLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, 0);
        if (levels[levels.length - 1] > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        const loops = [
            ...(region.outer.length >= 3 ? [{ loop: region.outer, outside: !flip }] : []),
            ...region.holes.filter((hole) => hole.length >= 3).map((loop) => ({ loop, outside: flip })),
        ];
        for (const { loop, outside } of loops) {
            const passes = distances.map((d, i) => {
                const made = safeOffset([{ outer: oriented(loop, true), holes: [] }], outside ? d : -d, tolerance);
                const found = made.map((r) => r.outer).filter((l) => l.length >= 3);
                if (!found.length && i === distances.length - 1) {
                    const [x, y] = loopMiddle(loop);
                    throw new Error(`The tool does not fit into the opening at ${where(x, y)}`);
                }
                // A grown outline is one piece; a shrunk opening may fall apart into several.
                return outside ? found.slice(0, 1) : found;
            }).filter((l) => l.length);
            // Tabs are laid out along the last pass and carried across to the passes before it.
            const bottom = levels[levels.length - 1];
            const centres = tabs ? passes[passes.length - 1].flatMap((pts) => layTabs(pts, true)) : [];
            levels.forEach((z, k) => {
                for (const pass of passes) {
                    for (const pts of pass) {
                        const near = tabs && z < bottom + tabHeight - 1e-9 ? centres.filter((c) => toLoops(c, [pts]).d <= reach) : [];
                        cutPass(pts, outside, z, h, near, bottom, k === 0 ? h.top : levels[k - 1]);
                    }
                }
            });
        }
    }

    for (const { z: lineZ, line } of sketched.open) {
        const h = resolveHeights(op.heights, g, { top: lineZ, bottom: lineZ });
        clearance = Math.max(clearance, h.clearance);
        const levels = depthLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, 0);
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
        const passes = distances.map((d, i) => {
            const made = lineOffset(ext, d, tolerance, !!p.reverse);
            if (!made && i === distances.length - 1) {
                const [x, y] = loopMiddle(clean);
                throw new Error(`The tool does not fit beside the open line at ${where(x, y)}`);
            }
            if (!made || made.length < 2) {
                return null;
            }
            // The tool runs on the left of the line as drawn (on its right when reversed), the material on the other side.
            const materialRight = !p.reverse;
            return { pts: materialRight === rightMaterial ? made : [...made].reverse(), d };
        }).filter((q): q is { pts: P2[]; d: number } => !!q);
        const far = 10 * (base + roughing * p.roughingStepover + Math.max(leadIn.radius + leadIn.length, leadOut.radius + leadOut.length) + 1);
        const e0 = unit(ext[0], ext[1]);
        const en = unit(ext[ext.length - 2], ext[ext.length - 1]);
        const extended: P2[] = [[ext[0][0] - far * e0[0], ext[0][1] - far * e0[1]], ...ext, [ext[ext.length - 1][0] + far * en[0], ext[ext.length - 1][1] + far * en[1]]];
        const bottom = levels[levels.length - 1];
        const centres = tabs ? layTabs(passes[passes.length - 1].pts, false) : [];
        levels.forEach((z, k) => {
            for (const { pts, d } of passes) {
                const near = tabs && z < bottom + tabHeight - 1e-9 ? centres.filter((c) => toLine(c, pts) <= reach) : [];
                cutOpen(pts, z, h, near, bottom, k === 0 ? h.top : levels[k - 1], extended, d);
            }
        });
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

    /** Height the ramp down to z starts at, below the level above. */
    function rampTop(z: number, h: Heights, above: number): number {
        const feedZ = Math.min(h.retract, Math.max(h.feed, z));
        return ramp ? Math.max(z, Math.min(feedZ, above + rampClearance)) : z;
    }

    /** Down to the entry and along the lead into the start at `zr`. */
    function enter(entry: P2, into: P2[], start: P2, zr: number, z: number, h: Heights) {
        const at = w.at();
        if (!at) {
            w.rapid([entry[0], entry[1], h.clearance]);
        } else {
            const travel = Math.max(at[2], h.retract);
            w.rapid([at[0], at[1], travel]);
            w.rapid([entry[0], entry[1], travel]);
        }
        w.rapid([entry[0], entry[1], h.retract]);
        w.rapid([entry[0], entry[1], Math.min(h.retract, Math.max(h.feed, z))]);
        w.feed('plunge', [entry[0], entry[1], zr], f.plunge);
        into.slice(1).forEach((q) => w.feed('lead', [q[0], q[1], zr], f.leadIn));
        if (into.length) {
            w.feed('lead', [start[0], start[1], zr], f.leadIn);
        }
    }

    /** Along a ramp (points with their heights), the tool kept up over any tab it would cut into. */
    function rampOver(pts: [number, number, number][], centres: P2[], bottom: number) {
        const top = bottom + tabHeight;
        const over = (q: P2) => centres.some((c) => dist(q, c) < tabHalf - 1e-9);
        const go = (q: [number, number, number]) => {
            const at = w.at()!;
            const down = q[2] < at[2] - 1e-9;
            w.feed(down ? 'plunge' : 'cut', q, down ? f.plunge : f.cutting);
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
                    w.feed('cut', [at[0], at[1], top], f.cutting);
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

    function cutPass(pts: P2[], outside: boolean, z: number, h: Heights, centres: P2[], bottom: number, above: number) {
        const ccwTravel = outside ? !rightMaterial : rightMaterial;
        const path = ccwTravel ? pts : [...pts].reverse();
        let longest = 0;
        let best = -1;
        // The start keeps clear of the tabs, with room for the leads.
        const free = (q: P2) => centres.every((c) => dist(q, c) > tabHalf + 2 * radius);
        path.forEach((a, i) => {
            const b = path[(i + 1) % path.length];
            const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (l > best && free([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) {
                best = l;
                longest = i;
            }
        });
        if (best < 0) {
            const [x, y] = loopMiddle(path);
            throw new Error(`The tabs leave no room to start the cut at ${where(x, y)}: make them narrower or fewer`);
        }
        const a = path[longest];
        const b = path[(longest + 1) % path.length];
        const M: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const t = unit(a, b);
        const loop = startAt(path, longest, M);
        // The side away from the material: outside the outline, inside an opening.
        const awayLeft = outside ? !ccwTravel : ccwTravel;
        const clear = (line: P2[]) => leadClear(line, path, outside);
        const length = loopLength(loop);

        // A ramp ends at M: it starts that far back along the pass, lap after lap if need be.
        const zr = rampTop(z, h, above);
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
        const into = fitLead(leadIn, 'into', start, tStart, awayLeft, clear);
        // The overlap carries on past M along the pass; the lead out leaves from where it ends.
        const extra = overlap > 0 ? walk(loop, true, 0, overlap).slice(1) : [];
        const E = extra.length ? extra[extra.length - 1] : M;
        const out = fitLead(leadOut, 'out', E, extra.length ? tangentAt(loop, overlap) : t, awayLeft, clear);

        enter(into.length ? into[0] : start, into, start, zr, z, h);
        if (rampPts.length) {
            rampOver(rampPts, centres, bottom);
        }
        const line = [...loop, M];
        if (!centres.length) {
            line.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
            extra.forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
        } else {
            overTabs(line, z, centres, bottom);
            if (extra.length) {
                const piece = [M, ...extra];
                const nearby = centres.filter((c) => toLine(c, piece) <= tabHalf + 10 * tolerance);
                if (nearby.length) {
                    overTabs(piece, z, nearby, bottom);
                } else {
                    extra.forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
                }
            }
        }
        out.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadOut));
        const end = w.at()!;
        w.retract([end[0], end[1], Math.max(h.retract, end[2])], f.leadOut);
    }

    /** One pass beside an open line: lead in at its start, along it, lead out at its end. */
    function cutOpen(path: P2[], z: number, h: Heights, centres: P2[], bottom: number, above: number, extended: P2[], want: number) {
        const n = path.length;
        const S = path[0];
        const E = path[n - 1];
        const awayLeft = rightMaterial;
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
        const into = fitLead(leadIn, 'into', S, unit(path[0], path[1]), awayLeft, clear);
        const out = fitLead(leadOut, 'out', E, unit(path[n - 2], path[n - 1]), awayLeft, clear);
        enter(into.length ? into[0] : S, into, S, rampPts.length ? zr : z, z, h);
        if (rampPts.length) {
            rampOver(rampPts, centres, bottom);
        }
        if (!centres.length) {
            path.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
        } else {
            overTabs(path, z, centres, bottom);
        }
        out.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadOut));
        const end = w.at()!;
        w.retract([end[0], end[1], Math.max(h.retract, end[2])], f.leadOut);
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
                w.feed('cut', [x, y, z], f.cutting);
                w.feed('cut', [x, y, top], f.cutting);
            } else if (stop.step === 'down') {
                w.feed('cut', [x, y, top], f.cutting);
                w.feed('plunge', [x, y, z], f.plunge);
            } else {
                const zz = height(stop.s);
                // Coming down a slope into the material is at the plunge feedrate.
                const down = zz < (w.at()?.[2] ?? zz) - 1e-9;
                w.feed(down ? 'plunge' : 'cut', [x, y, zz], down ? f.plunge : f.cutting);
            }
            last = stop.s;
        }
    }

    const last = w.at();
    if (last) {
        w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    }
    return w.done();
}
