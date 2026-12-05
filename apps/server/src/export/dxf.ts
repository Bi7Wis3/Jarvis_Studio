// DXF export of 2D outlines (a sketch's profiles, or a flat face of a part laid flat): lines, arcs and circles stay
// exact, other curves (ellipses, splines, conics) go out as polylines. Written as AutoCAD R12 ASCII with only an
// ENTITIES section, which laser cutters, CAM programs and every CAD program read. Units: millimetres.

import type { SketchProfile } from '@jarvis/core';
import { segmentPoints } from '@jarvis/core/curves';

export type P2 = [number, number];

export type DxfEntity =
    | { kind: 'line'; a: P2; b: P2 }
    /** Counter-clockwise from `start` to `end`, degrees. */
    | { kind: 'arc'; centre: P2; radius: number; start: number; end: number }
    | { kind: 'circle'; centre: P2; radius: number }
    | { kind: 'polyline'; points: P2[]; closed: boolean };

const deg = (r: number) => (r * 180) / Math.PI;
const angleOf = (c: P2, p: P2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
/** 0..2π. */
const wrap = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

/** The circle through three points, or null when they are in line. */
export function circleThrough(a: P2, b: P2, c: P2): { centre: P2; radius: number } | null {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-12) {
        return null;
    }
    const sq = (p: P2) => p[0] * p[0] + p[1] * p[1];
    const x = (sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d;
    const y = (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
    return { centre: [x, y], radius: Math.hypot(a[0] - x, a[1] - y) };
}

/** An arc from `a` through `mid` to `b`, as a DXF arc (which always runs counter-clockwise). */
export function arcThrough(a: P2, mid: P2, b: P2): DxfEntity {
    const circle = circleThrough(a, mid, b);
    if (!circle) {
        return { kind: 'line', a, b };
    }
    const [sa, sm, sb] = [a, mid, b].map((p) => angleOf(circle.centre, p));
    // Counter-clockwise from a to b passes the middle point when it lies within that sweep.
    const ccw = wrap(sm - sa) < wrap(sb - sa);
    const [start, end] = ccw ? [sa, sb] : [sb, sa];
    return { kind: 'arc', centre: circle.centre, radius: circle.radius, start: deg(wrap(start)), end: deg(wrap(end)) };
}

/** The profiles of a sketch as DXF entities, in the sketch's own 2D coordinates. */
export function sketchEntities(profiles: readonly SketchProfile[]): DxfEntity[] {
    const out: DxfEntity[] = [];
    for (const p of profiles) {
        switch (p.kind) {
            case 'circle':
                out.push({ kind: 'circle', centre: p.center, radius: p.radius });
                break;
            case 'rect': {
                const [cx, cy] = p.center;
                const [w, h] = [p.width / 2, p.height / 2];
                const r = Math.min(p.radius ?? 0, w, h);
                if (r <= 0) {
                    out.push({ kind: 'polyline', points: [[cx - w, cy - h], [cx + w, cy - h], [cx + w, cy + h], [cx - w, cy + h]], closed: true });
                    break;
                }
                // Straight sides between corner arcs.
                const corners: [P2, number][] = [[[cx + w - r, cy - h + r], -90], [[cx + w - r, cy + h - r], 0], [[cx - w + r, cy + h - r], 90], [[cx - w + r, cy - h + r], 180]];
                corners.forEach(([c, a0], i) => {
                    out.push({ kind: 'arc', centre: c, radius: r, start: (a0 + 360) % 360, end: (a0 + 90 + 360) % 360 });
                    const next = corners[(i + 1) % 4];
                    const endA = ((a0 + 90) * Math.PI) / 180;
                    const startB = (next[1] * Math.PI) / 180;
                    out.push({ kind: 'line', a: [c[0] + r * Math.cos(endA), c[1] + r * Math.sin(endA)], b: [next[0][0] + r * Math.cos(startB), next[0][1] + r * Math.sin(startB)] });
                });
                break;
            }
            case 'slot': {
                const [a, b] = [p.from, p.to];
                const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
                const n: P2 = [-Math.sin(dir) * p.radius, Math.cos(dir) * p.radius];
                out.push({ kind: 'line', a: [a[0] + n[0], a[1] + n[1]], b: [b[0] + n[0], b[1] + n[1]] });
                out.push({ kind: 'line', a: [a[0] - n[0], a[1] - n[1]], b: [b[0] - n[0], b[1] - n[1]] });
                out.push({ kind: 'arc', centre: b, radius: p.radius, start: deg(wrap(dir - Math.PI / 2)), end: deg(wrap(dir + Math.PI / 2)) });
                out.push({ kind: 'arc', centre: a, radius: p.radius, start: deg(wrap(dir + Math.PI / 2)), end: deg(wrap(dir + (3 * Math.PI) / 2)) });
                break;
            }
            case 'polygon':
                out.push({ kind: 'polyline', points: p.points, closed: true });
                break;
            case 'ellipse': {
                const points: P2[] = [];
                const ax: P2 = [p.major[0] - p.center[0], p.major[1] - p.center[1]];
                const major = Math.hypot(ax[0], ax[1]);
                const u: P2 = [ax[0] / major, ax[1] / major];
                for (let i = 0; i < 96; i++) {
                    const t = (i / 96) * 2 * Math.PI;
                    const x = major * Math.cos(t);
                    const y = p.minor * Math.sin(t);
                    points.push([p.center[0] + x * u[0] - y * u[1], p.center[1] + x * u[1] + y * u[0]]);
                }
                out.push({ kind: 'polyline', points, closed: true });
                break;
            }
            case 'path': {
                let at = p.start;
                for (const s of p.segments) {
                    if (s.kind === 'line') {
                        out.push({ kind: 'line', a: at, b: s.to });
                    } else if (s.kind === 'arc') {
                        out.push(arcThrough(at, s.through, s.to));
                    } else {
                        out.push({ kind: 'polyline', points: segmentPoints(at, s, 64), closed: false });
                    }
                    at = s.to;
                }
                if (Math.hypot(at[0] - p.start[0], at[1] - p.start[1]) > 1e-9) {
                    out.push({ kind: 'line', a: at, b: p.start });
                }
                break;
            }
        }
    }
    return out;
}

const n = (v: number) => (Math.abs(v) < 1e-12 ? '0' : String(Number(v.toFixed(6))));

/** An R12 ASCII DXF of the entities on layer 0. */
export function writeDxf(entities: readonly DxfEntity[], layer = '0'): string {
    const out: string[] = [];
    const pair = (code: number, value: string | number) => out.push(String(code), typeof value === 'number' ? n(value) : value);
    pair(0, 'SECTION');
    pair(2, 'HEADER');
    pair(9, '$ACADVER');
    pair(1, 'AC1009');
    pair(9, '$INSUNITS');
    pair(70, '4');
    pair(0, 'ENDSEC');
    pair(0, 'SECTION');
    pair(2, 'ENTITIES');
    for (const e of entities) {
        if (e.kind === 'line') {
            pair(0, 'LINE');
            pair(8, layer);
            pair(10, e.a[0]); pair(20, e.a[1]); pair(30, 0);
            pair(11, e.b[0]); pair(21, e.b[1]); pair(31, 0);
        } else if (e.kind === 'circle') {
            pair(0, 'CIRCLE');
            pair(8, layer);
            pair(10, e.centre[0]); pair(20, e.centre[1]); pair(30, 0);
            pair(40, e.radius);
        } else if (e.kind === 'arc') {
            pair(0, 'ARC');
            pair(8, layer);
            pair(10, e.centre[0]); pair(20, e.centre[1]); pair(30, 0);
            pair(40, e.radius);
            pair(50, e.start);
            pair(51, e.end);
        } else {
            pair(0, 'POLYLINE');
            pair(8, layer);
            pair(66, '1');
            pair(10, 0); pair(20, 0); pair(30, 0);
            pair(70, e.closed ? '1' : '0');
            for (const p of e.points) {
                pair(0, 'VERTEX');
                pair(8, layer);
                pair(10, p[0]); pair(20, p[1]); pair(30, 0);
            }
            pair(0, 'SEQEND');
            pair(8, layer);
        }
    }
    pair(0, 'ENDSEC');
    pair(0, 'EOF');
    return `${out.join('\n')}\n`;
}
