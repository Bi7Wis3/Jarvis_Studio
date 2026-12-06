// Bore: opens out round holes with a tool smaller than the hole, by a helix running down the hole's wall.

import type { HoleGeometry, OperationGeometry } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type BoreOperation, type Heights, type JobGeometry, type Vec3 } from './job';
import { arcPieces, pathWriter, where } from './moves';
import type { Toolpath } from './toolpath';
import { isTurning, num, type CamTool } from './tools';

const round = (v: number) => Number(v.toFixed(4));

/** Heights as the drill operation starts them: from the picked hole's top to its bottom. */
export const holeHeights = (): Heights => ({
    clearance: { mode: 'retract', offset: 10 },
    retract: { mode: 'stock top', offset: 5 },
    feed: { mode: 'top', offset: 5 },
    top: { mode: 'hole top', offset: 0 },
    bottom: { mode: 'hole bottom', offset: 0 },
});

export function newBoreOperation(id: string, name: string, tool: CamTool): BoreOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    return {
        id,
        name,
        type: 'bore',
        suppressed: false,
        tool,
        feeds: face.feeds,
        heights: holeHeights(),
        linking: face.linking,
        geometry: { faces: [] },
        bore: {
            tolerance: 0.01,
            pitch: diameter > 0 ? round(Math.min(1, diameter / 4)) : 1,
            multiplePasses: false,
            stepovers: 1,
            stepover: diameter > 0 ? round(0.4 * diameter) : 1,
            finishingPass: false,
            finishingStepover: 0.2,
            direction: 'climb',
            repeatFinishingPass: false,
            stockToLeave: false,
            radialStock: 0,
        },
    };
}

/** The holes in nearest neighbour order from the first. */
export function nearestHoles<T extends { hole: HoleGeometry }>(items: T[]): T[] {
    const left = [...items];
    const out: T[] = [];
    let at: [number, number] | null = null;
    while (left.length) {
        let i = 0;
        if (at) {
            let best = Infinity;
            left.forEach((p, j) => {
                const d = Math.hypot(p.hole.x - at![0], p.hole.y - at![1]);
                if (d < best - 1e-12) {
                    best = d;
                    i = j;
                }
            });
        }
        const [next] = left.splice(i, 1);
        out.push(next);
        at = [next.hole.x, next.hole.y];
    }
    return out;
}

export interface PassOptions {
    multiplePasses: boolean;
    stepovers: number;
    stepover: number;
    finishingPass?: boolean;
    finishingStepover?: number;
    repeatFinishingPass: boolean;
}

/**
 * Radii of the tool centre's passes in a hole, smallest first, the wall pass at `wall`. Passes inside the centre are
 * left out.
 */
export function passRadii(wall: number, p: PassOptions): number[] {
    const rough = p.finishingPass ? wall - (p.finishingStepover ?? 0) : wall;
    const out: number[] = [];
    if (p.multiplePasses) {
        for (let i = p.stepovers; i >= 1; i--) {
            out.push(rough - i * p.stepover);
        }
    }
    out.push(rough);
    if (p.finishingPass) {
        out.push(wall);
    }
    if (p.repeatFinishingPass) {
        out.push(wall);
    }
    return out.filter((r) => r > 1e-9);
}

/** Checks the pass settings shared by bore and circular. */
export function checkPasses(p: PassOptions): void {
    if (p.multiplePasses) {
        if (!Number.isInteger(p.stepovers) || p.stepovers < 1) {
            throw new Error('The number of stepovers must be a whole number of at least 1');
        }
        if (p.stepovers > 1000) {
            throw new Error('The number of stepovers can be at most 1000');
        }
        if (!(p.stepover > 0)) {
            throw new Error('The stepover must be more than 0');
        }
    }
    if (p.finishingPass && !(p.finishingStepover! > 0)) {
        throw new Error('The finishing stepover must be more than 0');
    }
}

/** The tool's radius, or an error when it is not a milling tool with a diameter. */
export function millRadius(tool: CamTool, what: string): number {
    if (isTurning(tool.type)) {
        throw new Error(`${what} needs a milling tool`);
    }
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    if (!(diameter > 0)) {
        throw new Error('The tool has no diameter');
    }
    return diameter / 2;
}

/** Where the tool centre may go in a hole: its wall radius, or an error when the tool does not fit. */
export function wallRadius(hole: HoleGeometry, toolRadius: number, radialStock: number): number {
    if (!(hole.diameter > 0)) {
        throw new Error(`The pick at ${where(hole.x, hole.y)} is a point, not a round hole: pick the hole's wall`);
    }
    const wall = hole.diameter / 2 - toolRadius - radialStock;
    if (!(wall > 1e-9)) {
        throw new Error(`The tool does not fit into the hole at ${where(hole.x, hole.y)}`);
    }
    return wall;
}

export function boreToolpath(op: BoreOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const toolRadius = millRadius(op.tool, 'Boring');
    const p = op.bore;
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0) || !(f.leadIn > 0) || !(f.leadOut > 0)) {
        throw new Error('The cutting, plunge, lead-in and lead-out feedrates must be more than 0');
    }
    if (!(p.pitch > 0)) {
        throw new Error('The pitch must be more than 0');
    }
    checkPasses(p);
    const radialStock = p.stockToLeave ? p.radialStock : 0;
    if (!(radialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    if (!picked.holes.length) {
        throw new Error('Pick the holes to bore');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    // Climb inside a hole with a clockwise spindle runs counter-clockwise seen from +Z.
    const s = (p.direction === 'climb') === f.clockwise ? 1 : -1;

    const plan = nearestHoles(picked.holes.map((hole) => {
        const wall = wallRadius(hole, toolRadius, radialStock);
        const h = resolveHeights(op.heights, g, { top: hole.top, bottom: hole.bottom });
        if (!(h.bottom < h.top - 1e-9)) {
            throw new Error(`The hole at ${where(hole.x, hole.y)} has no depth: set the bottom height below its top`);
        }
        const turns = (h.top - h.bottom) / p.pitch;
        if (turns > 10000) {
            throw new Error(`The pitch gives more than 10000 turns of the helix in the hole at ${where(hole.x, hole.y)}`);
        }
        // The hole is made from solid: helixes further in come first, so no core is left standing in the middle for
        // the tool to run into, and no ring between two helixes.
        const radii = passRadii(wall, p);
        const filled: number[] = [];
        let outer = radii[radii.length - 1];
        for (const r of [...radii].reverse()) {
            while (outer - r > 1.6 * toolRadius + 1e-9) {
                outer -= 1.6 * toolRadius;
                filled.unshift(outer);
            }
            filled.unshift(r);
            outer = r;
        }
        while (filled[0] > 0.9 * toolRadius + 1e-9) {
            filled.unshift(Math.max(filled[0] - 1.6 * toolRadius, 0.5 * toolRadius));
        }
        return { hole, h, radii: filled, turns };
    }));

    const w = pathWriter(op.linking);
    let clearance = -Infinity;
    for (const { hole, h, radii, turns } of plan) {
        const { x, y } = hole;
        clearance = Math.max(clearance, h.clearance);
        const at = w.at();
        if (!at) {
            w.rapid([x, y, h.clearance]);
        } else {
            const travel = Math.max(at[2], h.retract);
            w.rapid([at[0], at[1], travel]);
            w.rapid([x, y, travel]);
        }
        w.rapid([x, y, h.retract]);
        w.rapid([x, y, h.feed]);
        const drop = h.top - h.bottom;
        radii.forEach((r, i) => {
            if (i > 0) {
                // Up the middle of the hole, which is already open, for the next helix.
                w.retract([x, y, h.feed], f.leadOut);
            }
            const on = (a: number, z: number): Vec3 => [x + r * Math.cos(a), y + r * Math.sin(a), z];
            // Down to the top in air, out to the helix's start, and from there the helix cuts its own way down.
            w.feed('plunge', [x, y, h.top], f.plunge);
            w.feed('lead', on(0, h.top), f.leadIn);
            const perTurn = arcPieces(r, 2 * Math.PI, tolerance);
            const n = Math.max(1, Math.ceil(perTurn * turns - 1e-9));
            const sweep = s * 2 * Math.PI * turns;
            for (let j = 1; j <= n; j++) {
                w.feed('cut', on(sweep * j / n, j === n ? h.bottom : h.top - drop * j / n), f.cutting);
            }
            // One flat turn at the bottom, so the floor is flat.
            for (let j = 1; j <= perTurn; j++) {
                w.feed('cut', on(sweep + s * 2 * Math.PI * j / perTurn, h.bottom), f.cutting);
            }
            w.feed('lead', [x, y, h.bottom], f.leadOut);
        });
        w.retract([x, y, h.retract], f.leadOut);
    }
    const last = w.at()!;
    w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    return w.done();
}
