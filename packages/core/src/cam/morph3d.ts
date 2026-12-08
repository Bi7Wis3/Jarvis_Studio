// 3D morph: passes spread between two picked lines, each one a blend of the two, the tool riding on the part.

import type { Chain, OperationGeometry, P2 } from './geometry';
import { resolveHeights, type JobGeometry, type OperationBase, type OperationPicks } from './job';
import { checkFeeds, fieldFor, limitRuns, millingTool, new3dBase, round4, runsAlong, runStep, stockLeft, tipAt, writeRuns, type Run, type RunContext } from './link3d';
import { limitsOf, type StandingStock } from './limits3d';
import { checkPassShaping, newPassShaping, shapePasses, type PassShaping } from './passes3d';
import { pathWriter } from './moves';
import { densify, type Surface3d } from './surface3d';
import { filletRadius, newFillets, type FilletParams } from './fillet3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';
import { linkStock } from './linkStock';

export interface MorphParams extends PassShaping, FilletParams {
    /** How far the straight pieces may stray from the surface. */
    tolerance: number;
    /** The number of passes follows from the widest place between the two lines; otherwise it is given. */
    useStepover: boolean;
    stepover: number;
    numberOfStepovers: number;
    /** Open passes carried on straight at both ends by this much. */
    passExtension: number;
    /** Several passes above one another, the last on the part. */
    axialPasses: boolean;
    maxStepdown: number;
    stepdowns: number;
    /** Open passes back and forth, instead of always from the same end. */
    bothWays: boolean;
    stockToLeave: boolean;
    radialStock: number;
    axialStock: number;
}

export interface MorphOperation extends OperationBase {
    type: 'morph3d';
    geometry: OperationPicks;
    morph: MorphParams;
}

export function newMorphOperation(id: string, name: string, tool: CamTool): MorphOperation {
    const { base, diameter } = new3dBase(id, name, tool);
    return {
        ...base,
        type: 'morph3d',
        geometry: { faces: [] },
        morph: {
            tolerance: 0.01,
            useStepover: true,
            stepover: round4(Math.max(0.05, diameter / 10)),
            numberOfStepovers: 10,
            passExtension: 0,
            axialPasses: false,
            maxStepdown: round4(Math.max(0.1, diameter / 4)),
            stepdowns: 1,
            bothWays: true,
            ...newPassShaping(),
            ...newFillets(diameter),
            stockToLeave: false,
            radialStock: 0,
            axialStock: 0,
        },
    };
}

/** The line seen from above without doubled points, a closed one ending where it starts. */
function flat(chain: Chain): P2[] {
    const out: P2[] = [];
    for (const q of chain.closed ? [...chain.points, chain.points[0]] : chain.points) {
        const last = out[out.length - 1];
        if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-9) {
            out.push([q[0], q[1]]);
        }
    }
    return out;
}

const lengthOf = (pts: P2[]): number => pts.reduce((sum, q, i) => i ? sum + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) : 0, 0);

/** `count` + 1 points an even distance apart along the line, both ends included. */
function evenly(pts: P2[], count: number): P2[] {
    const total = lengthOf(pts);
    const out: P2[] = [pts[0]];
    let i = 1;
    let before = 0;
    for (let k = 1; k < count; k++) {
        const want = total * k / count;
        let piece = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        while (i < pts.length - 1 && before + piece < want) {
            before += piece;
            i++;
            piece = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        }
        const t = piece > 0 ? Math.min(1, (want - before) / piece) : 0;
        out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
    }
    out.push(pts[pts.length - 1]);
    return out;
}

const apart = (a: P2[], b: P2[]): number => a.reduce((sum, q, i) => sum + Math.hypot(q[0] - b[i][0], q[1] - b[i][1]), 0);

/**
 * The passes between two lines as seen from above, the first on the one and the last on the other: every point of a
 * pass lies between the points the same share of the way along the two lines. The second line is turned to run with
 * the first (and a closed one started beside the first one's start).
 */
export function morphPasses(first: Chain, second: Chain, p: Pick<MorphParams, 'useStepover' | 'stepover' | 'numberOfStepovers' | 'passExtension'>, step: number): P2[][] {
    const a = flat(first);
    const b = flat(second);
    const closed = first.closed;
    const count = Math.max(2, Math.ceil(Math.max(lengthOf(a), lengthOf(b)) / step));
    const ea = evenly(a, count);
    let eb = evenly(b, count);
    if (closed) {
        // Started at the point nearest the first line's start, then run the way that keeps the two closest.
        let near = 0;
        eb.forEach((q, i) => {
            if (Math.hypot(q[0] - ea[0][0], q[1] - ea[0][1]) < Math.hypot(eb[near][0] - ea[0][0], eb[near][1] - ea[0][1])) {
                near = i;
            }
        });
        const ring = eb.slice(0, -1);
        const from = near % ring.length;
        eb = [...ring.slice(from), ...ring.slice(0, from), ring[from]];
    }
    const back = [...eb].reverse();
    if (apart(ea, back) < apart(ea, eb) - 1e-9) {
        eb = back;
    }
    const widest = ea.reduce((most, q, i) => Math.max(most, Math.hypot(q[0] - eb[i][0], q[1] - eb[i][1])), 0);
    const n = p.useStepover ? Math.ceil(widest / p.stepover - 1e-9) : p.numberOfStepovers;
    if (n > 20000) {
        throw new Error('The stepover gives more than 20000 passes');
    }
    const passes: P2[][] = [];
    for (let k = 0; k <= n; k++) {
        const t = n ? k / n : 0;
        let pass: P2[] = ea.map((q, i) => [q[0] + (eb[i][0] - q[0]) * t, q[1] + (eb[i][1] - q[1]) * t]);
        pass = pass.filter((q, i) => i === 0 || Math.hypot(q[0] - pass[i - 1][0], q[1] - pass[i - 1][1]) > 1e-9);
        if (pass.length < 2) {
            continue;
        }
        if (!closed && p.passExtension > 0) {
            const grow = (end: P2, next: P2): P2 => {
                const l = Math.hypot(end[0] - next[0], end[1] - next[1]);
                return [end[0] + (end[0] - next[0]) / l * p.passExtension, end[1] + (end[1] - next[1]) / l * p.passExtension];
            };
            const head = grow(pass[0], pass[1]);
            const tail = grow(pass[pass.length - 1], pass[pass.length - 2]);
            pass = [...densify(head, pass[0], step).slice(0, -1), ...pass, ...densify(pass[pass.length - 1], tail, step).slice(1)];
        }
        passes.push(pass);
    }
    return passes;
}

export function morphToolpath(op: MorphOperation, g: JobGeometry, picked: OperationGeometry, surface: Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    const { profile } = millingTool(op.tool, 'Morph');
    // An operation saved before the pass options existed has none: as new.
    const p = { ...newPassShaping(), ...op.morph };
    const f = op.feeds;
    checkFeeds(f);
    if (p.useStepover ? !(p.stepover > 0) : !Number.isInteger(p.numberOfStepovers) || p.numberOfStepovers < 1 || p.numberOfStepovers > 20000) {
        throw new Error(p.useStepover ? 'The stepover must be more than 0' : 'The number of stepovers must be a whole number from 1 to 20000');
    }
    if (!(p.passExtension >= 0)) {
        throw new Error('The pass extension cannot be less than 0');
    }
    if (p.axialPasses) {
        if (!Number.isInteger(p.stepdowns) || p.stepdowns < 1 || p.stepdowns > 100) {
            throw new Error('The number of stepdowns must be a whole number from 1 to 100');
        }
        if (!(p.maxStepdown > 0)) {
            throw new Error('The maximum stepdown must be more than 0');
        }
    }
    checkPassShaping(p);
    const { radial, axial } = stockLeft(p.stockToLeave, p.radialStock, p.axialStock);
    const chains = (picked.chains ?? []).filter((c) => flat(c).length >= 2);
    if (chains.length !== 2) {
        throw new Error(`Pick the edges of two lines for the passes to be spread between: ${chains.length === 1 ? 'the picked edges make one line' : `the picked edges make ${chains.length} lines`}`);
    }
    if (chains[0].closed !== chains[1].closed) {
        throw new Error('One of the two lines is closed and the other open: both must be the same');
    }
    const zs = chains.flatMap((c) => c.points.map((q) => q[2]));
    const h = resolveHeights(op.heights, g, { top: Math.max(...zs), bottom: Math.min(...zs) });
    const tolerance = Math.max(p.tolerance, 0.000001);
    const count = p.axialPasses ? p.stepdowns : 1;
    const w = pathWriter(op.linking);
    let passes: P2[][] | null = null;
    const limits = limitsOf(op, g, surface, profile.radius, tolerance, boundary, { profile, radial, axial, before });
    let any = false;
    for (let level = count - 1; level >= 0; level--) {
        // Each depth has the tool on the part with that much more left on it.
        const { field, grid, floor } = fieldFor(surface, profile, radial, axial + level * (p.axialPasses ? p.maxStepdown : 0), filletRadius(p));
        const ctx: RunContext = { field, grid, floor, heights: h, feeds: f, linking: op.linking, stock: linkStock(g, profile, standing), step: runStep(grid), tolerance, machineOutside: false, leads: { in: p.leadInRadius, out: p.leadOutRadius }, ...limits };
        passes ??= morphPasses(chains[0], chains[1], p, ctx.step);
        const runs: Run[] = [];
        passes.forEach((pass, k) => {
            // Up or down milling sets the way each piece runs; otherwise open passes may go back and forth.
            const backwards = p.upDownMilling === 'any' && !chains[0].closed && p.bothWays && k % 2 === 1;
            const lines = limitRuns(ctx, runsAlong(ctx, backwards ? [...pass].reverse() : pass, h.bottom)).map((r) => r.pts);
            runs.push(...shapePasses(lines, p, ctx.step, (x, y) => tipAt(ctx, x, y), tolerance).map((pts) => ({ pts, level: h.bottom })));
        });
        if (runs.length) {
            any = true;
            writeRuns(w, { ...ctx, limited: true }, runs);
        }
    }
    if (!any) {
        throw new Error(`No pass is left: none lies over the part as the tool sees it, or every piece is shorter than the minimum fragment length${limits.allowed || limits.slope ? ', or outside the machining boundary or the slope range' : ''}${limits.rest ? ', or away from the rest material' : ''}`);
    }
    return w.done();
}
