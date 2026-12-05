// The shape of a tool as 2D outlines, drawn from its own numbers: the library preview and, later, simulation.
// Mill tools: half profile [radius, height] with the tip at height 0. Turning tools: flat view with the tool tip
// region at the origin, the shank going to +y.

import { isTurning, num, str, type CamTool, type ToolHolder } from './tools';

export type Point = [number, number];

export interface MillOutline {
    /** Cutting part, shaft above it and holder, each a half profile from the axis outwards and back. */
    cutter: Point[];
    shaft: Point[];
    holder: Point[];
    height: number;
    radius: number;
}

const arc = (cx: number, cy: number, r: number, from: number, to: number, steps = 12): Point[] =>
    Array.from({ length: steps + 1 }, (_, i) => {
        const a = (from + (to - from) * i / steps) * Math.PI / 180;
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Point;
    });

/** The cutting end: from the axis at the tip out to the full radius. */
function tip(t: CamTool, r: number): Point[] {
    const angle = num(t.body, 'taper-angle');
    const tipR = num(t.body, 'tip-diameter') / 2;
    const corner = Math.min(num(t.body, 'corner-radius'), r);
    switch (t.type) {
        case 'ball end mill':
            return arc(0, r, r, -90, 0);
        case 'bull nose end mill':
            return [[0, 0], ...arc(r - corner, corner, corner, -90, 0)];
        case 'radius mill': {
            // Rounds an outside edge: a hollow quarter circle from the tip diameter outwards.
            const inner = Math.max(r - corner, 0);
            return [[0, 0], ...arc(inner + corner, 0, corner, 180, 90)];
        }
        case 'drill':
        case 'spot drill':
        case 'center drill': {
            // The taper angle is the full point angle.
            const half = angle > 0 && angle < 180 ? angle / 2 : 90;
            return [[0, 0], [tipR, 0], [r, Math.max(r - tipR, 0) / Math.tan(half * Math.PI / 180)]];
        }
        case 'counter sink':
        case 'chamfer mill': {
            // The taper angle is measured from the axis.
            const a = angle > 0 && angle < 90 ? angle : 45;
            return [[0, 0], [tipR, 0], [r, Math.max(r - tipR, 0) / Math.tan(a * Math.PI / 180)]];
        }
        default:
            return corner > 0 ? [[0, 0], ...arc(r - corner, corner, corner, -90, 0)] : [[0, 0], [r, 0]];
    }
}

export function holderProfile(holder: ToolHolder, base: number): Point[] {
    let y = base;
    const out: Point[] = [[0, base]];
    for (const s of holder.sections) {
        y += s.length;
        out.push([s.diameter / 2, y]);
    }
    out.push([0, y]);
    return out;
}

export function millOutline(t: CamTool): MillOutline {
    const r = num(t.body, 'diameter') / 2;
    const shaftR = num(t.body, 'shaft-diameter', r * 2) / 2;
    const end = tip(t, r);
    const endHeight = end[end.length - 1][1];
    const flute = Math.max(num(t.body, 'flute-length'), endHeight);
    const shoulder = Math.max(num(t.body, 'shoulder-length'), flute);
    const below = num(t.body, 'body-length') || shoulder;
    const top = Math.max(below, flute);
    const neck = Math.min(shoulder, top);
    const cutter: Point[] = [...end, [r, flute], [0, flute]];
    const shaft: Point[] = [[0, flute], [r, flute], [r, neck], [shaftR, neck], [shaftR, top], [0, top]];
    const holder = t.holder?.sections.length ? holderProfile(t.holder, top) : [];
    const all = [...cutter, ...shaft, ...holder];
    return {
        cutter, shaft, holder,
        height: Math.max(...all.map((p) => p[1])),
        radius: Math.max(...all.map((p) => p[0])),
    };
}

// Included angle of the corner that cuts, per ISO insert shape.
const CORNER: Record<string, number> = { C: 80, D: 55, V: 35, T: 60, S: 90, E: 75, M: 86, K: 55 };

/** The insert, its cutting corner at the origin, opening towards +y. `ic` is the inscribed circle. */
export function insertOutline(t: CamTool): Point[] {
    const shape = str(t.insert, 'shape', 'C');
    const ic = num(t.insert, 'diameter', 6.35);
    const nose = num(t.insert, 'corner-radius');
    if (shape.startsWith('groove')) {
        const w = num(t.insert, 'insert-width') || num(t.insert, 'groove-width', 2);
        const h = num(t.insert, 'head-length') || w * 2;
        const r = shape === 'groove round' ? w / 2 : Math.min(nose, w / 2);
        return [...arc(-w / 2 + r, r, r, 180, 270, 6), ...arc(w / 2 - r, r, r, 270, 360, 6), [w / 2, h], [-w / 2, h]];
    }
    if (shape === 'R') {
        return arc(0, ic / 2, ic / 2, -90, 270, 48);
    }
    const a = (CORNER[shape] ?? 80) * Math.PI / 180;
    // Shapes with four sides are rhombi around the inscribed circle; the triangle is equilateral.
    const side = shape === 'T' ? ic * Math.sqrt(3) : ic / Math.sin(a);
    const half = a / 2;
    const left: Point = [-side * Math.sin(half), side * Math.cos(half)];
    const right: Point = [side * Math.sin(half), side * Math.cos(half)];
    const points: Point[] = shape === 'T' ? [[0, 0], right, left] : [[0, 0], right, [0, 2 * side * Math.cos(half)], left];
    const corner = Math.min(nose, ic / 2);
    if (corner <= 0) {
        return points;
    }
    const cy = corner / Math.sin(half);
    const degrees = half * 180 / Math.PI;
    return [...arc(0, cy, corner, 180 + degrees, 360 - degrees, 8), ...points.slice(1)];
}

/**
 * The insert as it sits in its holder: a left hand tool points 45 degrees clockwise as drawn (shank away from the
 * viewer's side of the tip), a right hand tool 45 degrees the other way, a neutral one straight ahead. Grooving and
 * round inserts sit straight in every hand.
 */
export function seatedInsert(t: CamTool): Point[] {
    const insert = insertOutline(t);
    const shape = str(t.insert, 'shape', 'C');
    const hand = str(t.turningHolder, 'hand', 'R');
    const turn = shape.startsWith('groove') || shape === 'R' ? 0 : hand === 'L' ? 45 : hand === 'R' ? -45 : 0;
    if (!turn) {
        return insert;
    }
    // The preview draws y downwards, where this turns clockwise for a positive angle.
    const a = turn * Math.PI / 180;
    return insert.map(([x, y]): Point => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
}

/** A schematic of the holder behind the insert: head and shank from their widths and lengths. */
export function turnHolderOutline(t: CamTool): Point[] {
    const h = t.turningHolder;
    const insert = seatedInsert(t);
    const base = Math.max(...insert.map((p) => p[1])) * 0.6;
    const shank = num(h, 'shank-width', 10);
    const cutting = num(h, 'cutting-width', shank);
    const head = num(h, 'head-length', shank);
    const overall = Math.max(num(h, 'overall-length', head * 3), head);
    const hand = str(h, 'hand', 'R');
    // Right hand holders carry the head to one side, left hand to the other, neutral centred.
    const x0 = hand === 'R' ? Math.min(...insert.map((p) => p[0])) : hand === 'L' ? Math.max(...insert.map((p) => p[0])) - cutting : -cutting / 2;
    const s0 = hand === 'L' ? x0 + cutting - shank : x0;
    return [[x0, base], [x0 + cutting, base], [x0 + cutting, head], [s0 + shank, head], [s0 + shank, overall], [s0, overall], [s0, head], [x0, head]];
}

export const turnOutline = (t: CamTool): { insert: Point[]; holder: Point[] } | null =>
    isTurning(t.type) ? { insert: seatedInsert(t), holder: turnHolderOutline(t) } : null;
