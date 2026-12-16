// Curves of a DXF as a sketch: ends that meet are joined, closed outlines become profiles and regions, the rest open
// chains, and every curve goes into the sketcher's own geometry so the sketch can be edited like a drawn one.

import type { Sketch, SketchCurve, SketchGeometry, SketchPoint, SketchProfile, SketchSegment } from '@jarvis/core';
import { reverseSegment, segmentMiddle, segmentPoints } from '@jarvis/core/curves';
import { profileRegionLoops } from '@jarvis/core/profileRegions';
import type { P2 } from '@jarvis/core/splines';
import { curvePoints, transform, type DxfCurve } from './readDxf.js';

export interface DxfPlacing {
    /** Millimetres per unit of the file, times the scale. */
    factor: number;
    /** The middle of the drawing goes on the sketch origin; else the file's own origin does. */
    centre: boolean;
    /** Ends closer than this (mm) are one point. */
    merge: number;
}

export interface DxfSketch {
    sketch: Pick<Sketch, 'profiles' | 'geometry' | 'regions' | 'open'>;
    size: P2;
    /** Branching curves: lines that meet three or more at a point, whose areas only the sketcher works out. */
    branching: boolean;
    duplicates: number;
}

interface Link {
    a: number;
    b: number;
    segment: SketchSegment;
}

const distance = (p: P2, q: P2): number => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** Numbers the ends so that ends within `tolerance` of each other share a number. */
class Nodes {
    readonly at: P2[] = [];
    private readonly cells = new Map<string, number[]>();

    constructor(private readonly tolerance: number) {}

    of(p: P2): number {
        const [cx, cy] = p.map((v) => Math.floor(v / this.tolerance));
        for (let x = cx - 1; x <= cx + 1; x++) {
            for (let y = cy - 1; y <= cy + 1; y++) {
                const found = this.cells.get(`${x},${y}`)?.find((i) => distance(this.at[i], p) <= this.tolerance);
                if (found !== undefined) {
                    return found;
                }
            }
        }
        const key = `${cx},${cy}`;
        this.cells.set(key, [...this.cells.get(key) ?? [], this.at.length]);
        this.at.push(p);
        return this.at.length - 1;
    }
}

function outline(profile: SketchProfile): P2[] {
    if (profile.kind === 'path') {
        let at = profile.start;
        return [at, ...profile.segments.flatMap((s) => {
            const points = segmentPoints(at, s);
            at = s.to;
            return points;
        })];
    }
    return profile.kind === 'circle' || profile.kind === 'ellipse' ? curvePoints({ kind: 'whole', profile }) : [];
}

/** A point well inside an area with holes: the middle of the widest stretch on a few level lines across it. */
function pointInside(loops: P2[][]): P2 {
    const ys = loops[0].map((p) => p[1]);
    const [low, high] = [ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))];
    let best: { at: P2; width: number } = { at: loops[0][0], width: -1 };
    for (let k = 1; k < 16; k++) {
        const y = low + ((high - low) * (k + 0.137)) / 16.3;
        const xs = loops.flatMap((loop) => loop.flatMap((p, i) => {
            const q = loop[(i + 1) % loop.length];
            return p[1] > y !== q[1] > y ? [p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1])] : [];
        })).sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
            if (xs[i + 1] - xs[i] > best.width) {
                best = { at: [(xs[i] + xs[i + 1]) / 2, y], width: xs[i + 1] - xs[i] };
            }
        }
    }
    return best.at;
}

function circleThrough(a: P2, m: P2, b: P2): P2 | null {
    const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
    if (Math.abs(d) < 1e-12) {
        return null;
    }
    const [sa, sm, sb] = [a, m, b].map((p) => p[0] * p[0] + p[1] * p[1]);
    return [(sa * (m[1] - b[1]) + sm * (b[1] - a[1]) + sb * (a[1] - m[1])) / d, (sa * (b[0] - m[0]) + sm * (a[0] - b[0]) + sb * (m[0] - a[0])) / d];
}

/** The sketcher's points and curves, without relations (the sketch is under defined, as an imported one is). */
function geometryOf(links: Link[], whole: SketchProfile[], nodes: Nodes): SketchGeometry {
    const points: SketchPoint[] = [{ id: 'origin', u: 0, v: 0, fixed: true }];
    const curves: SketchCurve[] = [];
    const add = (p: P2): string => {
        points.push({ id: `p${points.length}`, u: p[0], v: p[1] });
        return points[points.length - 1].id;
    };
    const ends = new Map<number, string>();
    const end = (node: number): string => {
        if (!ends.has(node)) {
            ends.set(node, add(nodes.at[node]));
        }
        return ends.get(node)!;
    };
    const ellipseAxes = (center: P2, major: P2, minor: number) => {
        const [x, y] = [major[0] - center[0], major[1] - center[1]];
        const k = minor / Math.hypot(x, y);
        return { center: add(center), major: add(major), minor: add([center[0] - y * k, center[1] + x * k]) };
    };
    for (const { a, b, segment: s } of links) {
        const id = `c${curves.length + 1}`;
        const [from, to] = [nodes.at[a], nodes.at[b]];
        if (s.kind === 'arc') {
            const centre = circleThrough(from, s.through, to);
            if (centre) {
                const left = (to[0] - from[0]) * (s.through[1] - from[1]) - (to[1] - from[1]) * (s.through[0] - from[0]) < 0;
                curves.push({ id, kind: 'arc', center: add(centre), start: end(left ? a : b), end: end(left ? b : a) });
                continue;
            }
        } else if (s.kind === 'ellipse') {
            curves.push({ id, kind: 'ellipseArc', ...ellipseAxes(s.center, s.major, s.minor), start: end(s.ccw ? a : b), end: end(s.ccw ? b : a) });
            continue;
        } else if (s.kind === 'bspline') {
            const bezier = s.poles.length + 1 === s.degree;
            curves.push({
                id, kind: 'styleSpline', points: [end(a), ...s.poles.map(add), end(b)],
                ...(bezier ? {} : { degree: s.degree as 3 | 5 | 7 }), ...(s.knots ? { knots: s.knots } : {}), ...(s.weights ? { weights: s.weights } : {}),
            });
            continue;
        } else if (s.kind === 'spline') {
            curves.push({ id, kind: 'spline', points: [end(a), ...s.through.map(add), end(b)] });
            continue;
        }
        curves.push({ id, kind: 'line', a: end(a), b: end(b) });
    }
    for (const p of whole) {
        const id = `c${curves.length + 1}`;
        if (p.kind === 'circle') {
            curves.push({ id, kind: 'circle', center: add(p.center), radius: p.radius });
        } else if (p.kind === 'ellipse') {
            curves.push({ id, kind: 'ellipse', ...ellipseAxes(p.center, p.major, p.minor) });
        }
    }
    return { points, curves, constraints: [] };
}

export function dxfSketch(source: DxfCurve[], placing: DxfPlacing): DxfSketch {
    const k = placing.factor;
    let min: P2 = [Infinity, Infinity];
    let max: P2 = [-Infinity, -Infinity];
    for (const [x, y] of source.flatMap(curvePoints)) {
        min = [Math.min(min[0], x), Math.min(min[1], y)];
        max = [Math.max(max[0], x), Math.max(max[1], y)];
    }
    const move: P2 = placing.centre ? [(-k * (min[0] + max[0])) / 2, (-k * (min[1] + max[1])) / 2] : [0, 0];
    const nodes = new Nodes(Math.max(placing.merge, 1e-6));
    const links: Link[] = [];
    const whole: Extract<DxfCurve, { kind: 'whole' }>['profile'][] = [];
    const seen = new Set<string>();
    let duplicates = 0;
    const cell = (p: P2) => p.map((v) => Math.round(v * 1000)).join(',');
    const fresh = (key: string): boolean => {
        if (seen.has(key)) {
            duplicates++;
            return false;
        }
        seen.add(key);
        return true;
    };
    for (const curve of source.map((c) => transform(c, [k, 0, 0, k, move[0], move[1]]))) {
        if (curve.kind === 'whole') {
            const p = curve.profile;
            if (fresh(`${p.kind} ${cell(p.center)} ${p.kind === 'circle' ? Math.round(p.radius * 1000) : `${cell(p.major)} ${Math.round(p.minor * 1000)}`}`)) {
                whole.push(p);
            }
            continue;
        }
        const [a, b] = [nodes.of(curve.from), nodes.of(curve.segment.to)];
        const middle = segmentMiddle(curve.from, curve.segment);
        if (a === b && Math.max(...segmentPoints(curve.from, curve.segment).map((p) => distance(p, curve.from))) <= Math.max(placing.merge, 1e-6)) {
            continue; // shorter than the merge distance
        }
        if (fresh(`${Math.min(a, b)} ${Math.max(a, b)} ${cell(middle)}`)) {
            links.push({ a, b, segment: { ...curve.segment, to: nodes.at[b] } });
        }
    }
    const at = new Map<number, number[]>();
    links.forEach((l, i) => {
        for (const n of [l.a, l.b]) {
            at.set(n, [...at.get(n) ?? [], i]);
        }
    });
    // Chains run on through points where exactly two ends meet.
    const used = new Set<number>();
    const closed: SketchProfile[] = [...whole];
    const open: SketchProfile[] = [];
    const follow = (first: number, from: number): void => {
        const segments: SketchSegment[] = [];
        let link: number | undefined = first;
        let node = from;
        while (link !== undefined) {
            used.add(link);
            const l: Link = links[link];
            const ahead = l.a === node;
            segments.push(ahead ? l.segment : reverseSegment(nodes.at[l.a], l.segment));
            node = ahead ? l.b : l.a;
            const next: number[] = at.get(node)!;
            link = next.length === 2 ? next.find((i) => !used.has(i)) : undefined;
        }
        (node === from ? closed : open).push({ kind: 'path', start: nodes.at[from], segments });
    };
    for (const [node, meeting] of at) {
        if (meeting.length !== 2) {
            meeting.forEach((i) => !used.has(i) && follow(i, node));
        }
    }
    links.forEach((l, i) => !used.has(i) && follow(i, l.a));
    const regions = profileRegionLoops(closed, outline).map(({ outer, holes }) => {
        const loops = [closed[outer], ...holes.map((h) => closed[h])];
        return { loops, at: pointInside(loops.map(outline)) };
    });
    return {
        sketch: { profiles: closed, geometry: geometryOf(links, whole, nodes), ...(regions.length ? { regions } : {}), ...(open.length ? { open } : {}) },
        size: [k * (max[0] - min[0]), k * (max[1] - min[1])],
        branching: [...at.values()].some((m) => m.length > 2),
        duplicates,
    };
}
