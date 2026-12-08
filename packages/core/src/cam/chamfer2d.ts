// 2D chamfer: a tool with a tapered end runs along the edges of picked flat faces and breaks them with a chamfer.

import { tipLength } from './drill';
import type { OperationGeometry, P2 } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type ChamferOperation, type ContourLead, type JobGeometry } from './job';
import { arcPieces, pathWriter, where } from './moves';
import { insideLoop, loopMiddle, oriented, safeOffset, startAt, toLoops } from './offset';
import type { Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

const round = (v: number) => Number(v.toFixed(4));

export function newChamferOperation(id: string, name: string, tool: CamTool): ChamferOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    const lead = (): ContourLead => ({ on: true, radius: round(diameter / 10), sweep: 90, length: round(diameter / 10) });
    return {
        id,
        name,
        type: 'chamfer2d',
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
        chamfer: {
            tolerance: 0.01,
            direction: 'climb',
            chamferWidth: 0.5,
            tipOffset: 0.2,
            leadIn: lead(),
            leadOut: lead(),
            sameAsLeadIn: true,
        },
    };
}

/** The tool's taper as the angle between its cone and its axis (radians), or 0 when it has no tapered end. */
export function taperFromAxis(tool: CamTool): number {
    const angle = num(tool.body, 'taper-angle');
    switch (tool.type) {
        case 'drill':
        case 'spot drill':
        case 'center drill':
            // The taper angle is the full point angle.
            return angle > 0 && angle < 180 ? angle / 2 * Math.PI / 180 : 0;
        case 'counter sink':
        case 'chamfer mill':
            return angle > 0 && angle < 90 ? angle * Math.PI / 180 : 0;
        default:
            return 0;
    }
}

/**
 * Where the tool goes for a chamfer of width w (across, on the top face) on an edge at height z0.
 *
 * Seen in section across the edge, s sideways from the wall into the material, z up, a the taper from the axis:
 *
 *                centre       s = 0       s = w
 *                  :            |           |
 *    z0 ...........:............+...........*_____ top face
 *                  :            |        /
 *                  :            |      /     chamfer: the cone's flank
 *                  :            |    /
 *                  :            |  /
 *    z0 - d .......:............o
 *                  :          / |
 *                  :        /   |  wall, material to the right
 *    tipZ .........:___ /       |
 *                  :<--- c ---->|     (the flat ___ is tipR wide)
 *
 * The cone's radius at height h above the tip is tipR + h tan(a). Its slope is the chamfer's, so the chamfer is
 * d = w / tan(a) deep on the wall, and the tip sits a further tipOffset below: tipZ = z0 - d - tipOffset.
 * Touching the wall at z0 - d (tipOffset above the tip) puts the centre c = tipR + tipOffset tan(a) off the wall;
 * at z0 (tipOffset + d above the tip) the cone's radius is c + d tan(a) = c + w, so it reaches w into the top face,
 * the chamfer's other corner.
 */
export function chamferPlace(tipR: number, a: number, width: number, tipOffset: number, z0: number): { tipZ: number; offset: number; depth: number } {
    const depth = width / Math.tan(a);
    return { tipZ: z0 - depth - tipOffset, offset: tipR + tipOffset * Math.tan(a), depth };
}

const unit = (a: P2, b: P2): P2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};

/** Lead into M (travelling along t) from the side away from the material, and out on the same circle: as the contour. */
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
    const away = (p: P2) => Math.hypot(p[0] - M[0], p[1] - M[1]) > 1e-9;
    return { into: into.filter(away), out: out.filter(away) };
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

export function chamferToolpath(op: ChamferOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const tool = op.tool;
    if (isTurning(tool.type)) {
        throw new Error('Chamfering needs a milling tool');
    }
    const k = unitScale(tool);
    const radius = num(tool.body, 'diameter') * k / 2;
    if (!(radius > 0)) {
        throw new Error('The tool has no diameter');
    }
    const a = taperFromAxis(tool);
    const length = tipLength(tool);
    if (!(a > 0) || !(length > 0)) {
        throw new Error(`A chamfer needs a tool with a tapered end and its taper angle set (a chamfer mill, countersink or spot drill), not a ${tool.type}`);
    }
    const tipR = Math.min(num(tool.body, 'tip-diameter') * k / 2, radius);
    const p = op.chamfer;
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
    if (!(p.chamferWidth >= 0) || !(p.tipOffset >= 0)) {
        throw new Error('The chamfer width and the tip offset cannot be less than 0');
    }
    const place = chamferPlace(tipR, a, p.chamferWidth, p.tipOffset, 0);
    if (p.tipOffset + place.depth > length + 1e-9) {
        throw new Error('The chamfer is wider than the tool can cut with this tip offset');
    }
    if (!picked.regions.length) {
        throw new Error('Pick the faces to chamfer');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Material on the right of travel is climb milling with a clockwise spindle.
    const rightMaterial = (p.direction === 'climb') === f.clockwise;
    const w = pathWriter(op.linking);
    let clearance = -Infinity;

    for (const region of picked.regions) {
        const h = resolveHeights(op.heights, g, { top: region.z, bottom: region.z });
        clearance = Math.max(clearance, h.clearance);
        const z = region.z + place.tipZ;
        if (z > h.retract + 1e-9) {
            throw new Error('The chamfer is above the retract height');
        }
        const loops = [
            ...(region.outer.length >= 3 ? [{ loop: region.outer, outside: true }] : []),
            ...region.holes.filter((hole) => hole.length >= 3).map((loop) => ({ loop, outside: false })),
        ];
        for (const { loop, outside } of loops) {
            const d = place.offset;
            let found: P2[][];
            if (d < 1e-9) {
                found = [oriented(loop, true)];
            } else {
                const made = safeOffset([{ outer: oriented(loop, true), holes: [] }], outside ? d : -d, tolerance);
                found = made.map((r) => r.outer).filter((l) => l.length >= 3);
            }
            if (!found.length) {
                const [x, y] = loopMiddle(loop);
                throw new Error(`The tool does not fit into the opening at ${where(x, y)}`);
            }
            // A grown outline is one piece; a shrunk opening may fall apart into several.
            for (const pts of outside ? found.slice(0, 1) : found) {
                cutPass(pts, outside, z, h);
            }
        }
    }

    function cutPass(pts: P2[], outside: boolean, z: number, h: Record<'clearance' | 'retract' | 'feed' | 'top' | 'bottom', number>) {
        const ccwTravel = outside ? !rightMaterial : rightMaterial;
        const path = ccwTravel ? pts : [...pts].reverse();
        let longest = 0;
        let best = -1;
        path.forEach((q, i) => {
            const b = path[(i + 1) % path.length];
            const l = Math.hypot(b[0] - q[0], b[1] - q[1]);
            if (l > best) {
                best = l;
                longest = i;
            }
        });
        const A = path[longest];
        const B = path[(longest + 1) % path.length];
        const M: P2 = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
        const t = unit(A, B);
        const loop = startAt(path, longest, M);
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
        [...loop, M].slice(1).forEach((q) => w.feed('cut', [q[0], q[1], z], f.cutting));
        out.forEach((q) => w.feed('lead', [q[0], q[1], z], f.leadOut));
        const end = w.at()!;
        w.retract([end[0], end[1], Math.max(h.retract, end[2])], f.leadOut);
    }

    const last = w.at();
    if (last) {
        w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    }
    return w.done();
}
