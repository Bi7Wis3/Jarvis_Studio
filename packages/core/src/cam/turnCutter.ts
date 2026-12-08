// A turning tool as a shape in the lathe plane: its insert (nose circles and the flat-sided body behind them) and its
// holder. The simulation cuts with it; inside work checks with it that the whole tool fits the hole.

import { unitScale } from './job';
import { isTurning, num, str, type CamTool } from './tools';
import { turnToolModel, type TurnPoint } from './turning';

export interface TurnCircle {
    z: number;
    x: number;
    r: number;
}

/** A turning tool in the lathe plane, relative to its programmed point (see turning.ts), X towards the tool's back. */
export interface TurnCutter {
    /** The nose circles. */
    circles: TurnCircle[];
    /** The insert's flat-sided body behind the nose as a convex polygon (z, x); empty for a round insert. */
    body: TurnPoint[];
    /** The holder (or the boring bar, or the grooving blade) as a convex polygon; null when the tool does not give it. */
    holder: TurnPoint[] | null;
    /** False for threading inserts: a thread is a helix, which a body of revolution cannot show. */
    cuts: boolean;
    /** Inside work: X is mirrored, the tool reaching outwards from the bore. */
    inside: boolean;
}

const RAD = Math.PI / 180;

/**
 * The insert and holder of a turning tool as the simulation cuts with them. General and boring inserts: the nose
 * circle and the two cutting edges at the holder's lead angle and the insert's end angle, as long as the insert's
 * sides less the nose. Grooving inserts: the width with its two corner radii, as deep as the insert's head length.
 * Rhombic inserts get their fourth corner, triangles their third. The holder is a rectangle from the holder's cutting
 * width and head length beyond the insert (outside tools), the bar from the cutting width along Z (boring, and
 * grooving inside), or the blade as wide as the insert (grooving outside).
 */
export function turnCutter(tool: CamTool, inside = false): TurnCutter {
    if (!isTurning(tool.type)) {
        throw new Error(`The turning simulation needs a turning tool, not a ${tool.type || 'tool without a type'}`);
    }
    const m = turnToolModel(tool, 0);
    const k = unitScale(tool);
    const r = m.noseRadius;
    const mirrored = inside || m.inside;
    const h = tool.turningHolder;
    const across = num(h, 'cutting-width') * k;
    const head = num(h, 'head-length') * k || across;
    let circles: TurnCircle[] = [];
    let body: TurnPoint[] = [];
    let holder: TurnPoint[] | null = null;
    let cuts = true;
    const ic = num(tool.insert, 'diameter', 6.35) * k;
    if (m.kind === 'grooving') {
        const w = m.width;
        const deep = Math.max(num(tool.insert, 'head-length') * k, r + 0.1) || 3 * w;
        circles = r > 0 ? (w - 2 * r > 1e-9 ? [{ z: r, x: r, r }, { z: w - r, x: r, r }] : [{ z: w / 2, x: r, r }]) : [];
        body = r > 0
            ? [{ z: 0, x: r }, { z: r, x: 0 }, { z: w - r, x: 0 }, { z: w, x: r }, { z: w, x: deep }, { z: 0, x: deep }]
            : [{ z: 0, x: 0 }, { z: w, x: 0 }, { z: w, x: deep }, { z: 0, x: deep }];
        if (inside && across > 0) {
            // An inside grooving bar runs along Z out of the bore, its far side the cutting width from the tip.
            const thick = Math.min(num(h, 'shank-width') * k || across / 2, across);
            const reach = Math.max(num(h, 'overall-length') * k, head, 10);
            holder = [{ z: w, x: across - thick }, { z: w, x: across }, { z: w + reach, x: across }, { z: w + reach, x: across - thick }];
        } else if (head > 0 && across > 0) {
            holder = [{ z: 0, x: deep }, { z: w, x: deep }, { z: w, x: deep + head }, { z: 0, x: deep + head }];
        }
    } else if (m.kind === 'threading') {
        cuts = false;
        const half = Math.tan(m.threadAngle / 2 * RAD);
        const deep = Math.max(ic * 0.6, 1);
        body = [{ z: -deep * half, x: deep }, { z: 0, x: 0 }, { z: deep * half, x: deep }];
    } else {
        const C = { z: r, x: r };
        const shape = str(tool.insert, 'shape', 'C');
        if (m.includedAngle >= 180 || shape === 'R') {
            circles = [{ z: r, x: r, r }];
        } else {
            const L = m.leadAngle * RAD;
            const E = m.endAngle * RAD;
            const inc = m.includedAngle * RAD;
            // Corner to corner: an equilateral triangle round the inscribed circle (the trigon W within it), else a
            // rhombus of the corner's angle.
            const side = shape === 'T' || shape === 'W' ? ic * Math.sqrt(3) : ic / Math.sin(inc);
            const along = Math.max(side - (r > 0 ? r / Math.tan(inc / 2) : 0), 0.1);
            const tm = { z: C.z - r * Math.sin(L), x: C.x - r * Math.cos(L) };
            const tt = { z: C.z + r * Math.sin(E), x: C.x - r * Math.cos(E) };
            const e1 = { z: -Math.cos(L), x: Math.sin(L) };
            const e2 = { z: Math.cos(E), x: Math.sin(E) };
            const p1 = { z: tm.z + along * e1.z, x: tm.x + along * e1.x };
            const p3 = { z: tt.z + along * e2.z, x: tt.x + along * e2.x };
            // A rhombic insert (C, D, V, S, E, M, K) has a fourth corner opposite the cutting one; a triangle (T,
            // and the trigon W taken as one) has none.
            const triangle = shape === 'T' || shape === 'W';
            body = triangle ? [tm, p1, p3, tt] : [tm, p1, { z: p1.z + side * e2.z, x: p1.x + side * e2.x }, p3, tt];
            if (r > 0) {
                circles = [{ z: r, x: r, r }];
            }
        }
        const xs = [...body.map((p) => p.x), ...circles.map((c) => c.x + c.r)];
        const zs = [...body.map((p) => p.z), ...circles.flatMap((c) => [c.z - c.r, c.z + c.r])];
        const top = Math.max(...xs);
        const front = Math.min(...zs);
        const back = Math.max(...zs);
        if (across > 0) {
            if (m.kind === 'boring') {
                // The bar runs along Z out of the bore: its far side the cutting width from the tip.
                const thick = Math.min(num(h, 'shank-width') * k || across / 2, across);
                const reach = Math.max(num(h, 'overall-length') * k, head, 10);
                holder = [{ z: back, x: across - thick }, { z: back, x: across }, { z: back + reach, x: across }, { z: back + reach, x: across - thick }];
            } else {
                holder = [{ z: front, x: top }, { z: front + across, x: top }, { z: front + across, x: top + head }, { z: front, x: top + head }];
            }
        }
    }
    if (mirrored) {
        const flip = (p: TurnPoint) => ({ z: p.z, x: -p.x });
        circles = circles.map((c) => ({ ...c, x: -c.x }));
        body = body.map(flip);
        holder = holder ? holder.map(flip) : null;
    }
    return { circles, body, holder, cuts, inside: mirrored };
}

/**
 * How far the whole tool reaches from its programmed point towards its back (across the hole, for inside work): the
 * farthest point of the insert (nose circles and corners) and of its holder or bar. Inside tools are measured as
 * they sit in the hole.
 */
export function turnToolReach(tool: CamTool, inside = true): number {
    const c = turnCutter(tool, inside);
    const sign = c.inside ? -1 : 1;
    let reach = 0;
    for (const circle of c.circles) {
        reach = Math.max(reach, sign * circle.x + circle.r);
    }
    for (const p of [...c.body, ...(c.holder ?? [])]) {
        reach = Math.max(reach, sign * p.x);
    }
    return reach;
}

/** The gap kept between the tool's farthest point and the far wall of the hole. */
export const TURN_FAR_GAP = 0.01;

/**
 * Why an inside tool cannot work in a hole (or bore) of radius `wall`, or null. The tool comes in with its tip
 * `clearance` off the near wall, and that is the farthest out it works at while it travels; its farthest point (the
 * insert, nose and corners included, and the bar) must then stay clear of the far wall.
 */
export function turnBarProblem(tool: CamTool, wall: number, clearance: number): string | null {
    const reach = turnToolReach(tool, true);
    const need = reach + clearance + TURN_FAR_GAP;
    if (need > 2 * wall + 1e-9) {
        const f = (v: number) => Number(v.toFixed(4));
        return `The tool does not fit the ${f(2 * wall)} mm hole: from its cutting point to its farthest point across (the insert with its nose and `
            + `corners, and the bar) it reaches ${f(reach)} mm, so with the ${f(clearance)} mm safe distance it needs ${f(need)} mm of room across `
            + `(${f(TURN_FAR_GAP)} mm kept off the far wall), and the hole is ${f(2 * wall)} mm`;
    }
    return null;
}

/**
 * The smallest radius the tip of an inside tool may come to in a hole of radius `wall` without its far side
 * touching the far wall: retracts and leads towards the centre stop there.
 */
export function turnInwardLimit(tool: CamTool, wall: number): number {
    return turnToolReach(tool, true) - wall + TURN_FAR_GAP;
}
