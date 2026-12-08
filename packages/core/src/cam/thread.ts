// Thread: an internal thread milled in a round hole with a thread mill, one helix from end to end per pass.

import { checkPasses, holeHeights, millRadius, nearestHoles, passRadii, wallRadius } from './bore';
import type { OperationGeometry } from './geometry';
import { newFaceOperation, resolveHeights, unitScale, type JobGeometry, type ThreadOperation, type Vec3 } from './job';
import { arcPieces, pathWriter, where } from './moves';
import type { Toolpath } from './toolpath';
import { num, type CamTool } from './tools';

const round = (v: number) => Number(v.toFixed(4));

export function newThreadOperation(id: string, name: string, tool: CamTool): ThreadOperation {
    const face = newFaceOperation(id, name, tool);
    const diameter = num(tool.body, 'diameter') * unitScale(tool);
    // A thread mill made for one pitch starts at that pitch.
    const pitch = num(tool.body, 'thread-pitch') * unitScale(tool);
    return {
        id,
        name,
        type: 'thread',
        suppressed: false,
        tool,
        feeds: face.feeds,
        heights: holeHeights(),
        linking: face.linking,
        geometry: { faces: [] },
        thread: {
            tolerance: 0.01,
            pitch: pitch > 0 ? round(pitch) : 1,
            hand: 'right',
            pitchDiameterOffset: 0,
            multiplePasses: false,
            stepovers: 1,
            stepover: 0.2,
            direction: 'climb',
            repeatFinishingPass: false,
            stockToLeave: false,
            radialStock: 0,
            leadRadius: round(diameter / 10),
            leadToCenter: true,
        },
    };
}

/**
 * Which way the helix turns and whether it climbs. Climb milling inside a hole with a clockwise spindle runs
 * counter-clockwise seen from +Z (conventional, or a counter-clockwise spindle, reverses it). A right-hand thread
 * turns counter-clockwise as it rises, a left-hand one clockwise. So the turning sense is fixed by the direction and
 * the spindle, and the hand then decides whether that sense must go up or down the hole: right-hand climb runs
 * bottom up counter-clockwise, right-hand conventional top down clockwise; left-hand the other way round.
 */
export function threadSense(hand: 'right' | 'left', direction: 'climb' | 'conventional', clockwise: boolean): { ccw: boolean; up: boolean } {
    const ccw = (direction === 'climb') === clockwise;
    return { ccw, up: ccw === (hand === 'right') };
}

export function threadToolpath(op: ThreadOperation, g: JobGeometry, picked: OperationGeometry): Toolpath {
    const toolRadius = millRadius(op.tool, 'Thread milling');
    const p = op.thread;
    const f = op.feeds;
    if (!(f.cutting > 0) || !(f.plunge > 0) || !(f.leadIn > 0) || !(f.leadOut > 0)) {
        throw new Error('The cutting, plunge, lead-in and lead-out feedrates must be more than 0');
    }
    if (!(p.pitch > 0)) {
        throw new Error('The pitch must be more than 0');
    }
    if (!Number.isFinite(p.pitchDiameterOffset)) {
        throw new Error('The pitch diameter offset must be a number');
    }
    if (!(p.leadRadius >= 0)) {
        throw new Error('The lead radius cannot be less than 0');
    }
    checkPasses(p);
    const radialStock = p.stockToLeave ? p.radialStock : 0;
    if (!(radialStock >= 0)) {
        throw new Error('The stock to leave cannot be less than 0');
    }
    if (!picked.holes.length) {
        throw new Error('Pick the holes to thread');
    }
    const tolerance = Math.max(p.tolerance, 0.000001);
    const { ccw, up } = threadSense(p.hand, p.direction, f.clockwise);
    const s = ccw ? 1 : -1;

    const plan = nearestHoles(picked.holes.map((hole) => {
        const wall = wallRadius(hole, toolRadius, radialStock) + p.pitchDiameterOffset / 2;
        if (!(wall > 1e-9)) {
            throw new Error(`The tool does not fit into the hole at ${where(hole.x, hole.y)}`);
        }
        const h = resolveHeights(op.heights, g, { top: hole.top, bottom: hole.bottom });
        if (!(h.bottom < h.top - 1e-9)) {
            throw new Error(`The hole at ${where(hole.x, hole.y)} has no depth: set the bottom height below its top`);
        }
        const turns = (h.top - h.bottom) / p.pitch;
        if (turns > 10000) {
            throw new Error(`The pitch gives more than 10000 turns of the helix in the hole at ${where(hole.x, hole.y)}`);
        }
        return { hole, h, turns, radii: passRadii(wall, p) };
    }));

    const w = pathWriter(op.linking);
    let clearance = -Infinity;
    for (const { hole, h, turns, radii } of plan) {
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
        const [z0, z1] = up ? [h.bottom, h.top] : [h.top, h.bottom];
        const sweep = s * 2 * Math.PI * turns;
        for (const r of radii) {
            // In the frame of the helix's start at angle 0 (or its end at angle `sweep`), at height z.
            const point = (px: number, py: number, angle: number, z: number): Vec3 =>
                [x + px * Math.cos(angle) - py * Math.sin(angle), y + px * Math.sin(angle) + py * Math.cos(angle), z];
            // The lead arcs touch the helix from inside, turning the same way, as the circular operation's do.
            const a = Math.min(p.leadRadius, r / 2);
            const c = r - a;
            const start = a > 1e-9 ? point(c, -s * a, 0, z0) : point(Math.max(0, r - p.leadRadius), 0, 0, z0);
            const cur = w.at()!;
            if (up || p.leadToCenter) {
                // Down the middle of the hole, which is open, and out from there.
                w.feed('lead', [x, y, cur[2]], f.leadIn);
                w.feed('plunge', [x, y, z0], f.plunge);
                w.feed('lead', start, f.leadIn);
            } else {
                // Top down: across above the hole, and down onto the lead's start.
                w.feed('lead', [start[0], start[1], cur[2]], f.leadIn);
                w.feed('plunge', start, f.plunge);
            }
            if (a > 1e-9) {
                const n = arcPieces(a, Math.PI / 2, tolerance);
                for (let j = 1; j <= n; j++) {
                    const t = -s * Math.PI / 2 + s * (Math.PI / 2) * j / n;
                    w.feed('lead', point(c + a * Math.cos(t), a * Math.sin(t), 0, z0), f.leadIn);
                }
            } else {
                w.feed('lead', point(r, 0, 0, z0), f.leadIn);
            }
            const perTurn = arcPieces(r, 2 * Math.PI, tolerance);
            const n = Math.max(1, Math.ceil(perTurn * turns - 1e-9));
            for (let j = 1; j <= n; j++) {
                const t = sweep * j / n;
                w.feed('cut', [x + r * Math.cos(t), y + r * Math.sin(t), j === n ? z1 : z0 + (z1 - z0) * j / n], f.cutting);
            }
            if (a > 1e-9) {
                const m = arcPieces(a, Math.PI / 2, tolerance);
                for (let j = 1; j <= m; j++) {
                    const t = s * (Math.PI / 2) * j / m;
                    w.feed('lead', point(c + a * Math.cos(t), a * Math.sin(t), sweep, z1), f.leadOut);
                }
            } else {
                w.feed('lead', point(Math.max(0, r - p.leadRadius), 0, sweep, z1), f.leadOut);
            }
            // At the bottom the thread is all round the tool: back to the middle before going up.
            if (!up || p.leadToCenter) {
                w.feed('lead', [x, y, z1], f.leadOut);
            }
            const end = w.at()!;
            w.retract([end[0], end[1], h.feed], f.leadOut);
        }
        const end = w.at()!;
        w.retract([end[0], end[1], h.retract], f.leadOut);
    }
    const last = w.at()!;
    w.rapid([last[0], last[1], Math.max(clearance, last[2])]);
    const path = w.done();
    const warnings = threadToolWarnings(op);
    return warnings.length ? { ...path, warnings } : path;
}

/** What is wrong with the kind of tool for thread milling, in plain words. */
export function threadToolWarnings(op: ThreadOperation): string[] {
    if (op.tool.type !== 'thread mill') {
        return [`The tool is a ${op.tool.type}, not a thread mill: only a thread mill cuts the form of the thread`];
    }
    const own = num(op.tool.body, 'thread-pitch') * unitScale(op.tool);
    return own > 0 && Math.abs(own - op.thread.pitch) > 1e-9
        ? [`The thread mill is made for a pitch of ${round(own)} mm, but the operation cuts a pitch of ${round(op.thread.pitch)} mm`] : [];
}
