// 2D contour: the tool's edge runs along the outline of picked flat faces, outside the material, with arc leads.

import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type ContourLead, type ContourOperation, type JobGeometry } from './job';
import { arcPieces, pathWriter, where } from './moves';
import { insideLoop, loopMiddle, oriented, safeOffset, startAt, toLoops } from './offset';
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
function leads(M: P2, t: P2, awayLeft: boolean, lead: ContourLead, scale: number, tolerance: number): { into: P2[]; out: P2[] } {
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
    const leadOut = p.sameAsLeadIn ? p.leadIn : p.leadOut;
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
    if (!picked.regions.length) {
        throw new Error('Pick the faces to contour');
    }
    const tabs = !!p.tabs;
    const tabWidth = p.tabWidth ?? 0;
    const tabHeight = p.tabHeight ?? 0;
    const tabDistance = p.tabDistance ?? 0;
    if (tabs && (!(tabWidth > 0) || !(tabHeight > 0) || !(tabDistance > 0))) {
        throw new Error('The tab width, height and distance must be more than 0');
    }
    // The tool's centre stays up over the tab's width and its own diameter.
    const tabHalf = tabWidth / 2 + radius;
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Material on the right of travel is climb milling with a clockwise spindle.
    const rightMaterial = (p.direction === 'climb') === f.clockwise;
    const w = pathWriter(op.linking);
    let clearance = -Infinity;

    for (const region of picked.regions) {
        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        clearance = Math.max(clearance, h.clearance);
        const levels = depthLevels(h.top, h.bottom + axialStock, p.multipleDepths, p.maxStepdown, 0);
        if (levels[levels.length - 1] > h.retract + 1e-9) {
            throw new Error('The stock to leave puts the cut above the retract height');
        }
        const loops = [
            ...(region.outer.length >= 3 ? [{ loop: region.outer, outside: true }] : []),
            ...region.holes.filter((hole) => hole.length >= 3).map((loop) => ({ loop, outside: false })),
        ];
        for (const { loop, outside } of loops) {
            const base = radius + radialStock;
            const distances = [...Array.from({ length: roughing }, (_, i) => base + (roughing - i) * p.roughingStepover), base];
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
            const centres: P2[] = [];
            if (tabs) {
                for (const pts of passes[passes.length - 1]) {
                    const length = pts.reduce((s, a, i) => s + dist(a, pts[(i + 1) % pts.length]), 0);
                    const count = Math.max(1, Math.round(length / tabDistance));
                    if (length / count < 2 * tabHalf + 2 * radius) {
                        const [x, y] = loopMiddle(pts);
                        throw new Error(`The tabs do not fit along the outline at ${where(x, y)}: make them narrower, fewer or use a smaller tool`);
                    }
                    let run = 0;
                    let next = 0;
                    for (let i = 0; i < pts.length && next < count; i++) {
                        const a = pts[i];
                        const b = pts[(i + 1) % pts.length];
                        const l = dist(a, b);
                        for (let s = (next + 0.5) * length / count; next < count && s <= run + l + 1e-9; s = (++next + 0.5) * length / count) {
                            const t = l > 0 ? Math.min(1, Math.max(0, (s - run) / l)) : 0;
                            centres.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
                        }
                        run += l;
                    }
                }
            }
            const reach = roughing * p.roughingStepover + 10 * tolerance;
            for (const z of levels) {
                for (const pass of passes) {
                    for (const pts of pass) {
                        const near = tabs && z < bottom + tabHeight - 1e-9 ? centres.filter((c) => toLoops(c, [pts]).d <= reach) : [];
                        cutPass(pts, outside, z, h, near, bottom);
                    }
                }
            }
        }
    }

    function cutPass(pts: P2[], outside: boolean, z: number, h: Record<'clearance' | 'retract' | 'feed' | 'top' | 'bottom', number>,
        centres: P2[], bottom: number) {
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
        const fit = (lead: ContourLead, which: 'into' | 'out'): P2[] => {
            if (!lead.on) {
                return [];
            }
            for (const scale of [1, 0.5, 0.25, 0.125, 0.0625]) {
                const line = leads(M, t, awayLeft, lead, scale, tolerance)[which];
                if (!line.length) {
                    return [];
                }
                const full = which === 'into' ? [...line, M] : [M, ...line];
                if (leadClear(full, path, outside)) {
                    return line;
                }
            }
            // No room for a lead: straight down and up on the path.
            return [];
        };
        const into = fit(leadIn, 'into');
        const out = fit(leadOut, 'out');
        const entry = into.length ? into[0] : M;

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
        w.feed('plunge', [entry[0], entry[1], z], f.plunge);
        into.slice(1).forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadIn));
        if (into.length) {
            w.feed('lead', [M[0], M[1], z], f.leadIn);
        }
        const line = [...loop, M];
        if (!centres.length) {
            line.slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
        } else {
            overTabs(line, z, centres, bottom);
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
