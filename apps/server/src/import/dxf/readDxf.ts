// Reads the 2D curves of an ASCII DXF file (any version) as sketch segments, in the file's own units and axes. Blocks
// are exploded. What is not a curve (text, dimensions, hatches) is counted, for the import's report.

import { segmentPoints } from '@jarvis/core/curves';
import type { SketchProfile, SketchSegment } from '@jarvis/core';
import { nurbsPieces, type P2 } from '@jarvis/core/splines';

/** One curve: a segment from a point, or a whole circle or ellipse. */
export type DxfCurve =
    | { kind: 'segment'; from: P2; segment: SketchSegment }
    | { kind: 'whole'; profile: Extract<SketchProfile, { kind: 'circle' | 'ellipse' }> };

export interface DxfDrawing {
    curves: DxfCurve[];
    /** Millimetres per unit as the file says ($INSUNITS), or null when it names none. */
    unit: number | null;
    /** Entities left out, by type. */
    skipped: Record<string, number>;
}

interface Entity {
    type: string;
    codes: [number, string][];
    /** POLYLINE: its VERTEX entities. */
    vertices: Entity[];
}

/** $INSUNITS values as millimetres. */
const UNITS: Record<number, number> = {
    1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 25.4e-6, 9: 0.0254, 10: 914.4, 13: 0.001, 14: 100, 15: 10000, 16: 100000,
};
const TAU = Math.PI * 2;
const MAX_DEPTH = 16;
/** Curves past this many are refused: blocks inserted in blocks can multiply without end. */
const MAX_CURVES = 200_000;

const all = (e: Entity, code: number): number[] => e.codes.filter(([c]) => c === code).map(([, v]) => Number(v));
const num = (e: Entity, code: number, fallback = 0): number => {
    const found = e.codes.find(([c]) => c === code);
    const value = found ? Number(found[1]) : fallback;
    return Number.isFinite(value) ? value : fallback;
};
const str = (e: Entity, code: number): string => e.codes.find(([c]) => c === code)?.[1] ?? '';
const point = (e: Entity, code = 10): P2 => [num(e, code), num(e, code + 10)];
const points = (e: Entity, code: number): P2[] => {
    const ys = all(e, code + 10);
    return all(e, code).map((x, i) => [x, ys[i] ?? 0]);
};

function pairsOf(bytes: Uint8Array): [number, string][] {
    const text = new TextDecoder('utf-8').decode(bytes);
    if (text.startsWith('AutoCAD Binary DXF')) {
        throw new Error('it is a binary DXF; save it as an ASCII (text) DXF');
    }
    const lines = text.split(/\r\n|\n|\r/);
    const pairs: [number, string][] = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = Number(lines[i].trim());
        if (!Number.isInteger(code) || lines[i].trim() === '') {
            throw new Error(`it is not a DXF file, or it is damaged (line ${i + 1})`);
        }
        pairs.push([code, lines[i + 1].trim()]);
    }
    if (!pairs.some(([c, v]) => c === 0 && v === 'SECTION')) {
        throw new Error('it is not a DXF file');
    }
    return pairs;
}

/** The entities between two pair indexes, with the vertices of old-style polylines gathered under them. */
function entitiesOf(pairs: [number, string][], from: number, to: number): Entity[] {
    const out: Entity[] = [];
    let current: Entity | null = null;
    let polyline: Entity | null = null;
    for (let i = from; i < to; i++) {
        const [code, value] = pairs[i];
        if (code !== 0) {
            current?.codes.push([code, value]);
            continue;
        }
        current = { type: value, codes: [], vertices: [] };
        if (value === 'SEQEND') {
            polyline = null;
        } else if (value === 'VERTEX' && polyline) {
            polyline.vertices.push(current);
        } else {
            polyline = value === 'POLYLINE' ? current : null;
            out.push(current);
        }
    }
    return out;
}

const line = (from: P2, to: P2): DxfCurve[] => (Math.hypot(to[0] - from[0], to[1] - from[1]) > 0
    ? [{ kind: 'segment', from, segment: { kind: 'line', to } }] : []);

/** The vertices of a polyline with their bulges (the tangent of a quarter of the arc's angle, left-turning positive). */
function polyline(vertices: { at: P2; bulge: number }[], closed: boolean): DxfCurve[] {
    const n = vertices.length;
    return vertices.slice(0, closed && n > 1 ? n : n - 1).flatMap(({ at: a, bulge }, i): DxfCurve[] => {
        const b = vertices[(i + 1) % n].at;
        if (!bulge || (a[0] === b[0] && a[1] === b[1])) {
            return line(a, b);
        }
        const through: P2 = [(a[0] + b[0]) / 2 + (bulge * (b[1] - a[1])) / 2, (a[1] + b[1]) / 2 - (bulge * (b[0] - a[0])) / 2];
        return [{ kind: 'segment', from: a, segment: { kind: 'arc', to: b, through } }];
    });
}

/** Inserts a knot so its multiplicity is `degree`, on homogeneous control points. */
function saturate(poles: number[][], knots: number[], degree: number, u: number): { poles: number[][]; knots: number[] } {
    let Q = poles;
    let U = knots;
    while (U.filter((x) => x === u).length < degree) {
        let k = 0;
        while (k + 1 < U.length && U[k + 1] <= u) {
            k++;
        }
        const next: number[][] = [];
        for (let i = 0; i <= Q.length; i++) {
            if (i <= k - degree) {
                next.push(Q[i]);
            } else if (i > k || U[i] === u) {
                next.push(Q[i - 1]);
            } else {
                const a = (u - U[i]) / (U[i + degree] - U[i]);
                next.push(Q[i].map((v, c) => (1 - a) * Q[i - 1][c] + a * v));
            }
        }
        Q = next;
        U = [...U.slice(0, k + 1), u, ...U.slice(k + 1)];
    }
    return { poles: Q, knots: U };
}

function spline(e: Entity): DxfCurve[] {
    const degree = num(e, 71, 3);
    let poles = points(e, 10);
    let knots = all(e, 40);
    let weights: number[] | undefined = all(e, 41);
    if (!poles.length) {
        // Only the points it runs through.
        const fit = points(e, 11);
        return fit.length < 2 ? [] : fit.length === 2 ? line(fit[0], fit[1])
            : [{ kind: 'segment', from: fit[0], segment: { kind: 'spline', through: fit.slice(1, -1), to: fit[fit.length - 1] } }];
    }
    if (degree < 1 || poles.length <= degree || knots.length !== poles.length + degree + 1) {
        throw new Error('a spline in it has control points and knots that do not match');
    }
    weights = weights.length === poles.length && weights.some((w) => Math.abs(w - weights![0]) > 1e-12) ? weights : undefined;
    const first = knots[degree];
    const last = knots[poles.length];
    const clamped = knots.slice(0, degree + 1).every((k) => k === first) && knots.slice(-degree - 1).every((k) => k === last);
    if (!clamped) {
        let h = { poles: poles.map((p, i) => [p[0] * (weights?.[i] ?? 1), p[1] * (weights?.[i] ?? 1), weights?.[i] ?? 1]), knots };
        h = saturate(h.poles, h.knots, degree, first);
        h = saturate(h.poles, h.knots, degree, last);
        // The control points between the last of the first knot and the first of the last one.
        const start = h.knots.lastIndexOf(first) - degree;
        const end = h.knots.indexOf(last) - 1;
        const kept = h.poles.slice(start, end + 1);
        poles = kept.map((q) => [q[0] / q[2], q[1] / q[2]]);
        weights = weights && kept.map((q) => q[2]);
        knots = [...new Array(degree + 1).fill(first), ...h.knots.filter((k) => k > first && k < last), ...new Array(degree + 1).fill(last)];
    }
    if (degree === 1) {
        return poles.slice(1).flatMap((p, i) => line(poles[i], p));
    }
    const inner = knots.slice(degree + 1, -degree - 1).map((k) => (k - first) / (last - first));
    const one = (p: P2[], w?: number[], k?: number[]): DxfCurve => ({
        kind: 'segment', from: p[0],
        segment: { kind: 'bspline', poles: p.slice(1, -1), degree, to: p[p.length - 1], ...(k?.length ? { knots: k } : {}), ...(w ? { weights: w } : {}) },
    });
    // The sketcher draws Bezier curves of any degree, and B-splines of degree 3, 5 and 7; others go in as their pieces.
    return !inner.length || [3, 5, 7].includes(degree) ? [one(poles, weights, inner)]
        : nurbsPieces(poles, degree, inner, weights).pieces.map((p) => one(p.poles, p.weights));
}

function ellipse(e: Entity): DxfCurve[] {
    const center = point(e);
    const axis = point(e, 11);
    const ratio = num(e, 40, 1);
    // Parameters run from the major axis towards the other axis, which the extrusion direction can turn round.
    const turn = num(e, 230, 1) < 0 ? -1 : 1;
    const start = num(e, 41, 0);
    const sweep = ((((num(e, 42, TAU) - start) % TAU) + TAU) % TAU) || TAU;
    const major: P2 = [center[0] + axis[0], center[1] + axis[1]];
    const minor = Math.hypot(axis[0], axis[1]) * ratio;
    if (!(minor > 0)) {
        return [];
    }
    if (TAU - sweep < 1e-6) {
        return [{ kind: 'whole', profile: { kind: 'ellipse', center, major, minor } }];
    }
    const at = (t: number): P2 => [
        center[0] + axis[0] * Math.cos(t) - turn * axis[1] * ratio * Math.sin(t),
        center[1] + axis[1] * Math.cos(t) + turn * axis[0] * ratio * Math.sin(t),
    ];
    return [{ kind: 'segment', from: at(start), segment: { kind: 'ellipse', to: at(start + sweep), center, major, minor, ccw: turn > 0 } }];
}

/** A move, turn, scale and mirror: (x, y) -> (a x + c y + e, b x + d y + f). */
type Matrix = [number, number, number, number, number, number];

export function transform(curve: DxfCurve, m: Matrix): DxfCurve {
    const at = ([x, y]: P2): P2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const scale = Math.hypot(m[0], m[1]);
    if (curve.kind === 'whole') {
        const p = curve.profile;
        return { kind: 'whole', profile: p.kind === 'circle' ? { kind: 'circle', center: at(p.center), radius: p.radius * scale }
            : { kind: 'ellipse', center: at(p.center), major: at(p.major), minor: p.minor * scale } };
    }
    const s = curve.segment;
    const from = at(curve.from);
    switch (s.kind) {
        case 'arc':
            return { kind: 'segment', from, segment: { kind: 'arc', to: at(s.to), through: at(s.through) } };
        case 'ellipse':
            return { kind: 'segment', from, segment: { ...s, to: at(s.to), center: at(s.center), major: at(s.major), minor: s.minor * scale,
                ccw: m[0] * m[3] - m[1] * m[2] < 0 ? !s.ccw : s.ccw } };
        case 'bspline':
            return { kind: 'segment', from, segment: { ...s, to: at(s.to), poles: s.poles.map(at) } };
        case 'spline':
            return { kind: 'segment', from, segment: { kind: 'spline', to: at(s.to), through: s.through.map(at) } };
        default:
            return { kind: 'segment', from, segment: { kind: 'line', to: at(s.to) } };
    }
}

/** Points along a curve, its start included. */
export function curvePoints(curve: DxfCurve): P2[] {
    if (curve.kind === 'segment') {
        return [curve.from, ...segmentPoints(curve.from, curve.segment)];
    }
    const p = curve.profile;
    const a: P2 = p.kind === 'circle' ? [p.radius, 0] : [p.major[0] - p.center[0], p.major[1] - p.center[1]];
    const ratio = p.kind === 'circle' ? 1 : p.minor / Math.hypot(a[0], a[1]);
    return Array.from({ length: 96 }, (_, i): P2 => {
        const [c, s] = [Math.cos((i * TAU) / 96), Math.sin((i * TAU) / 96)];
        return [p.center[0] + a[0] * c - a[1] * ratio * s, p.center[1] + a[1] * c + a[0] * ratio * s];
    });
}

export function readDxf(bytes: Uint8Array): DxfDrawing {
    const pairs = pairsOf(bytes);
    let unit: number | null = null;
    let model: Entity[] = [];
    const blocks = new Map<string, { base: P2; entities: Entity[] }>();
    for (let i = 0; i < pairs.length; i++) {
        if (pairs[i][0] !== 0 || pairs[i][1] !== 'SECTION') {
            continue;
        }
        let end = i + 1;
        while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1] === 'ENDSEC')) {
            end++;
        }
        const name = pairs[i + 1]?.[1];
        if (name === 'HEADER') {
            const at = pairs.findIndex(([c, v], k) => k > i && k < end && c === 9 && v === '$INSUNITS');
            unit = at >= 0 ? UNITS[Number(pairs[at + 1]?.[1])] ?? null : null;
        } else if (name === 'ENTITIES') {
            model = entitiesOf(pairs, i + 2, end);
        } else if (name === 'BLOCKS') {
            let block: { base: P2; entities: Entity[] } | null = null;
            for (const e of entitiesOf(pairs, i + 2, end)) {
                if (e.type === 'BLOCK') {
                    block = { base: point(e), entities: [] };
                    blocks.set(str(e, 2).toLowerCase(), block);
                } else if (e.type === 'ENDBLK') {
                    block = null;
                } else {
                    block?.entities.push(e);
                }
            }
        }
        i = end;
    }
    const curves: DxfCurve[] = [];
    const skipped: Record<string, number> = {};
    const skip = (what: string): void => {
        skipped[what] = (skipped[what] ?? 0) + 1;
    };
    const read = (entities: Entity[], place: ((c: DxfCurve) => DxfCurve)[], depth: number): void => {
        for (const e of entities) {
            if (num(e, 67) === 1) {
                continue; // on a paper space sheet, not in the model
            }
            let found: DxfCurve[] = [];
            // Flat entities are written in their own axes: seen from behind (extrusion 0, 0, -1) x runs the other way.
            let mirrored = num(e, 230, 1) < 0;
            if (Math.abs(Math.abs(num(e, 230, 1)) - 1) > 1e-6) {
                skip(`${e.type} not flat in XY`);
                continue;
            }
            switch (e.type) {
                case 'LINE':
                    found = line(point(e), point(e, 11));
                    mirrored = false;
                    break;
                case 'CIRCLE':
                    found = num(e, 40) > 0 ? [{ kind: 'whole', profile: { kind: 'circle', center: point(e), radius: num(e, 40) } }] : [];
                    break;
                case 'ARC': {
                    const c = point(e);
                    const r = num(e, 40);
                    const start = (num(e, 50) * Math.PI) / 180;
                    const sweep = ((((num(e, 51) * Math.PI) / 180 - start) % TAU) + TAU) % TAU;
                    const at = (t: number): P2 => [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)];
                    found = !(r > 0) ? [] : sweep < 1e-9 ? [{ kind: 'whole', profile: { kind: 'circle', center: c, radius: r } }]
                        : [{ kind: 'segment', from: at(start), segment: { kind: 'arc', to: at(start + sweep), through: at(start + sweep / 2) } }];
                    break;
                }
                case 'ELLIPSE':
                    found = ellipse(e);
                    mirrored = false;
                    break;
                case 'SPLINE':
                    found = spline(e);
                    mirrored = false;
                    break;
                case 'LWPOLYLINE': {
                    // A bulge (42) follows its vertex (10, 20), and is left out where it is 0.
                    const vertices: { at: P2; bulge: number }[] = [];
                    for (const [code, value] of e.codes) {
                        const v = vertices[vertices.length - 1];
                        if (code === 10) vertices.push({ at: [Number(value), 0], bulge: 0 });
                        else if (code === 20 && v) v.at[1] = Number(value);
                        else if (code === 42 && v) v.bulge = Number(value);
                    }
                    found = polyline(vertices, (num(e, 70) & 1) === 1);
                    break;
                }
                case 'POLYLINE':
                    if (num(e, 70) & (16 | 64)) {
                        skip('mesh');
                        break;
                    }
                    // 16: the control points of a spline-fitted polyline, not on the curve.
                    found = polyline(e.vertices.filter((v) => !(num(v, 70) & 16)).map((v) => ({ at: point(v), bulge: num(v, 42) })), (num(e, 70) & 1) === 1);
                    break;
                case 'INSERT': {
                    const block = blocks.get(str(e, 2).toLowerCase());
                    const [sx, sy] = [num(e, 41, 1), num(e, 42, 1)];
                    if (!block || depth >= MAX_DEPTH) {
                        skip('block that is missing or nested too deep');
                        break;
                    }
                    if (!sx || Math.abs(Math.abs(sx) - Math.abs(sy)) > 1e-9 * Math.abs(sx)) {
                        skip('block stretched more one way than the other');
                        break;
                    }
                    const turn = (num(e, 50) * Math.PI) / 180;
                    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
                    const flip = mirrored ? -1 : 1;
                    const at = point(e);
                    for (let row = 0; row < Math.max(1, num(e, 71, 1)); row++) {
                        for (let column = 0; column < Math.max(1, num(e, 70, 1)); column++) {
                            const [dx, dy] = [column * num(e, 44), row * num(e, 45)];
                            const x = dx - sx * block.base[0];
                            const y = dy - sy * block.base[1];
                            const m: Matrix = [flip * sx * cos, sx * sin, -flip * sy * sin, sy * cos,
                                flip * (at[0] + x * cos - y * sin), at[1] + x * sin + y * cos];
                            read(block.entities, [(c) => transform(c, m), ...place], depth + 1);
                        }
                    }
                    break;
                }
                case 'ATTRIB':
                case 'ATTDEF':
                case 'VIEWPORT':
                    break;
                default:
                    skip(e.type);
            }
            for (const c of found) {
                const own = mirrored ? transform(c, [-1, 0, 0, 1, 0, 0]) : c;
                curves.push(place.reduce((at, move) => move(at), own));
                if (curves.length > MAX_CURVES) {
                    throw new Error(`it holds more than ${MAX_CURVES} curves`);
                }
            }
        }
    };
    read(model, [], 0);
    if (curves.some((c) => curvePoints(c).some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1])))) {
        throw new Error('it holds coordinates that are not numbers');
    }
    return { curves, unit, skipped };
}
