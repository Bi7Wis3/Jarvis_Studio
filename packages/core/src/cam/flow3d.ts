// 3D flow: passes along the natural directions of picked faces, lines of constant U or V of each face's own
// parameters spread evenly across it, the tool riding on the part.

import type { FlowFace, OperationGeometry, P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type OperationPicks, type Vec3 } from './job';
import { checkFeeds, fieldFor, limitRuns, millingTool, new3dBase, runsAlong, runStep, stockLeft, tipAt, writeRuns, type Run, type RunContext } from './link3d';
import { limitsOf, type StandingStock } from './limits3d';
import { checkPassShaping, newPassShaping, shapePasses, type PassShaping } from './passes3d';
import { pathWriter } from './moves';
import { densify, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

/** Along U: passes run along the face's U direction, spread across V; along V the other way. */
export const ISO_DIRECTIONS = ['u', 'v'] as const;

export interface FlowParams extends PassShaping {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    isoDirection: typeof ISO_DIRECTIONS[number];
    /** The spaces between passes: one more pass than this, both edges of the face included. */
    numberOfStepovers: number;
    /** Open passes back and forth, instead of always from the same end. */
    bothWays: boolean;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface FlowOperation extends OperationBase {
    type: 'flow3d';
    geometry: OperationPicks;
    flow: FlowParams;
}

export function newFlowOperation(id: string, name: string, tool: CamTool): FlowOperation {
    const { base } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'flow3d',
        geometry: { faces: [] },
        flow: {
            tolerance: 0.01,
            isoDirection: 'u',
            numberOfStepovers: 5,
            bothWays: true,
            ...newPassShaping(),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

/** The face's point at (u, v), each 0..1 of its parameter range, between the four grid points around it. */
function pointAt(f: FlowFace, u: number, v: number): Vec3 {
    const nu = f.points.length - 1;
    const nv = f.points[0].length - 1;
    const x = Math.min(Math.max(u, 0), 1) * nu;
    const y = Math.min(Math.max(v, 0), 1) * nv;
    const i = Math.min(Math.floor(x), nu - 1);
    const j = Math.min(Math.floor(y), nv - 1);
    const s = x - i;
    const t = y - j;
    const [a, b, c, d] = [f.points[i][j], f.points[i + 1][j], f.points[i][j + 1], f.points[i + 1][j + 1]];
    return [0, 1, 2].map((k) => (a[k] * (1 - s) + b[k] * s) * (1 - t) + (c[k] * (1 - s) + d[k] * s) * t) as Vec3;
}

/**
 * The stretches of the line at `across` = c (u for along V, v for along U) that lie on the face, as ranges of the other
 * parameter: where the line crosses the face's edges, paired off in order. A line on the edge of the range is taken a
 * hair inside it, so the face's own outer edges are cut.
 */
export function insideSpans(f: FlowFace, along: 'u' | 'v', c: number): [number, number][] {
    if (!f.boundary.length) {
        return [[0, 1]];
    }
    const at = c + (c < 0.5 ? 1e-9 : -1e-9);
    const [s, w] = along === 'u' ? [0, 1] : [1, 0];
    const cuts: number[] = [];
    for (const line of f.boundary) {
        for (let i = 1; i < line.length; i++) {
            const [a, b] = [line[i - 1], line[i]];
            if ((a[w] > at) !== (b[w] > at)) {
                cuts.push(a[s] + (b[s] - a[s]) * (at - a[w]) / (b[w] - a[w]));
            }
        }
    }
    cuts.sort((x, y) => x - y);
    const spans: [number, number][] = [];
    for (let k = 0; k + 1 < cuts.length; k += 2) {
        const [a, b] = [Math.max(0, cuts[k]), Math.min(1, cuts[k + 1])];
        if (b - a > 1e-12) {
            spans.push([a, b]);
        }
    }
    return spans;
}

/**
 * The passes over one face in 3D, the first at the start of the range across and the last at its end, `n` + 1 in
 * all an even step of the parameter apart. Each pass is its stretches on the face, in the order the parameter runs.
 */
export function flowPasses(f: FlowFace, along: 'u' | 'v', n: number): Vec3[][][] {
    const count = (along === 'u' ? f.points.length : f.points[0].length) - 1;
    const passes: Vec3[][][] = [];
    for (let k = 0; k <= n; k++) {
        const c = k / n;
        const point = (t: number) => along === 'u' ? pointAt(f, t, c) : pointAt(f, c, t);
        passes.push(insideSpans(f, along, c).map(([a, b]) => {
            // The ends exactly, and every grid line between them, where the surface may bend.
            const ts = [a];
            for (let i = Math.floor(a * count) + 1; i < b * count - 1e-9; i++) {
                if (i / count > a + 1e-12) {
                    ts.push(i / count);
                }
            }
            ts.push(b);
            return ts.map(point);
        }));
    }
    return passes;
}

/** The area the face covers seen along the tool, by the grid's cells (each taken whole). */
function areaFromAbove(f: FlowFace): number {
    let sum = 0;
    for (let i = 1; i < f.points.length; i++) {
        for (let j = 1; j < f.points[0].length; j++) {
            const q = [f.points[i - 1][j - 1], f.points[i][j - 1], f.points[i][j], f.points[i - 1][j]];
            sum += Math.abs(q.reduce((s, p, k) => s + p[0] * q[(k + 1) % 4][1] - q[(k + 1) % 4][0] * p[1], 0) / 2);
        }
    }
    return sum;
}

/** A stretch seen from above without doubled points, a point every `step`. */
function flatDense(pts: Vec3[], step: number): P2[] {
    const out: P2[] = [];
    for (const q of pts) {
        const last = out[out.length - 1];
        if (!last) {
            out.push([q[0], q[1]]);
        } else if (Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-9) {
            out.push(...densify(last, [q[0], q[1]], step).slice(1));
        }
    }
    return out;
}

export function flowToolpath(op: FlowOperation, g: JobGeometry, picked: OperationGeometry, surface: Surface3d, boundary?: P2[][], standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Flow');
    const p = { ...newPassShaping(), ...op.flow };
    const f = op.feeds;
    checkFeeds(f);
    if (!ISO_DIRECTIONS.includes(p.isoDirection)) {
        throw new Error('The isometric direction must be along U or along V');
    }
    if (!Number.isInteger(p.numberOfStepovers) || p.numberOfStepovers < 1 || p.numberOfStepovers > 20000) {
        throw new Error('The number of stepovers must be a whole number from 1 to 20000');
    }
    checkPassShaping(p);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const faces = (picked.flowFaces ?? []).filter((x) => x.points.length >= 2 && x.points[0].length >= 2);
    if (!faces.length) {
        throw new Error('Pick the faces to follow');
    }
    faces.forEach((x, i) => {
        if (areaFromAbove(x) < 1e-6) {
            throw new Error(`${faces.length > 1 ? `Face ${i + 1}` : 'The face'} stands along the tool: seen from above it is a line, so there is nothing to follow`);
        }
    });
    const passes = faces.flatMap((x) => flowPasses(x, p.isoDirection, p.numberOfStepovers)).filter((pass) => pass.length);
    const zs = passes.flatMap((pass) => pass.flatMap((pts) => pts.map((q) => q[2])));
    if (!zs.length) {
        throw new Error('No pass lies on the picked faces');
    }
    const h = resolveHeights(op.heights, g, { top: Math.max(...zs), bottom: Math.min(...zs) });
    const { field, grid, floor } = fieldFor(surface, profile, radial, axial);
    const tolerance = Math.max(p.tolerance, 0.000001);
    const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: false, leads: { in: p.leadInRadius, out: p.leadOutRadius },
        ...limitsOf(op, g, surface, profile.radius, tolerance, boundary) };
    const runs: Run[] = [];
    passes.forEach((pass, k) => {
        const first = pass[0][0];
        const end = pass[pass.length - 1][pass[pass.length - 1].length - 1];
        const closed = pass.length === 1 && Math.hypot(first[0] - end[0], first[1] - end[1]) < 1e-6;
        // Up or down milling sets the way each piece runs; otherwise open passes may go back and forth.
        const backwards = p.upDownMilling === 'any' && !closed && p.bothWays && k % 2 === 1;
        const stretches = backwards ? [...pass].reverse().map((pts) => [...pts].reverse()) : pass;
        const lines: Vec3[][] = [];
        for (const pts of stretches) {
            const xy = flatDense(pts, ctx.step);
            if (xy.length >= 2) {
                lines.push(...limitRuns(ctx, runsAlong(ctx, xy, h.bottom)).map((r) => r.pts));
            }
        }
        runs.push(...shapePasses(lines, p, ctx.step, (x, y) => tipAt(ctx, x, y), ctx.tolerance).map((pts) => ({ pts, level: h.bottom })));
    });
    if (!runs.length) {
        throw new Error(`No pass is left: none lies over the part as the tool sees it, or every piece is shorter than the minimum fragment length${ctx.allowed || ctx.slope ? ', or outside the machining boundary or the slope range' : ''}`);
    }
    const w = pathWriter(op.linking);
    writeRuns(w, { ...ctx, limited: true }, runs);
    return w.done();
}
