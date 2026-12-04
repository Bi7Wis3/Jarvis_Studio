// Display analyses of a part's tessellated surface (SolidWorks Draft Analysis, Thickness Analysis, curvature): per
// triangle or vertex values and colours, plus the counts and areas for the form's report. Plain arrays in, plain data
// out; the view draws the colours over the part (analysisView.tsx). Values come from the tessellation.

import type { P3 } from './picking';

export interface AnalysisMesh {
    positions: ArrayLike<number>;
    indices: ArrayLike<number>;
    /** Face ordinal of each triangle. */
    triFace: ArrayLike<number>;
}

type RGB = [number, number, number];

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: P3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: P3): P3 => {
    const l = len(a);
    return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

function vertex(mesh: AnalysisMesh, i: number): P3 {
    return [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
}

/** The three corners of triangle t. */
export function corners(mesh: AnalysisMesh, t: number): [P3, P3, P3] {
    return [vertex(mesh, mesh.indices[t * 3]), vertex(mesh, mesh.indices[t * 3 + 1]), vertex(mesh, mesh.indices[t * 3 + 2])];
}

/** Unit normal (winding) and area of triangle t. */
export function triangle(mesh: AnalysisMesh, t: number): { normal: P3; area: number; centre: P3 } {
    const [a, b, c] = corners(mesh, t);
    const n = cross(sub(b, a), sub(c, a));
    return { normal: unit(n), area: len(n) / 2, centre: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3] };
}

const triangleCount = (mesh: AnalysisMesh) => Math.floor(mesh.indices.length / 3);

// ---- Draft analysis ---------------------------------------------------------------------------------------------

export type DraftClass = 'positive' | 'negative' | 'required' | 'straddle' | 'positiveSteep' | 'negativeSteep';

export const DRAFT_COLORS: Record<DraftClass, RGB> = {
    positive: [0.2, 0.75, 0.3],
    negative: [0.85, 0.25, 0.25],
    required: [0.95, 0.8, 0.2],
    straddle: [0.3, 0.6, 0.95],
    positiveSteep: [0.55, 0.85, 0.55],
    negativeSteep: [0.95, 0.55, 0.55],
};

export const DRAFT_LABELS: Record<DraftClass, string> = {
    positive: 'Positive draft',
    negative: 'Negative draft',
    required: 'Draft required',
    straddle: 'Straddle faces',
    positiveSteep: 'Positive steep faces',
    negativeSteep: 'Negative steep faces',
};

/** Draft angle of a surface normal against the direction of pull, degrees: +90 facing it, -90 facing away. */
export function draftAngle(normal: P3, pull: P3): number {
    return (Math.asin(Math.max(-1, Math.min(1, dot(unit(normal), unit(pull))))) * 180) / Math.PI;
}

export interface DraftResult {
    /** RGB per triangle. */
    colors: Float32Array;
    classes: Map<number, DraftClass>;
    report: { kind: DraftClass; faces: number; area: number }[];
}

/**
 * Draft of every face against the pull direction and the reference angle (degrees). With `classify` each face takes
 * one class (positive, negative, draft required, straddle, and with `steep` the steep curved faces that are partly
 * below the angle); without it each triangle is coloured on a scale from -angle (red) through 0 (yellow) to +angle
 * (green).
 */
export function draftAnalysis(mesh: AnalysisMesh, pull: P3, reference: number, classify: boolean, steep: boolean): DraftResult {
    const count = triangleCount(mesh);
    const angles = new Float64Array(count);
    const areas = new Float64Array(count);
    const range = new Map<number, { min: number; max: number; area: number }>();
    for (let t = 0; t < count; t++) {
        const { normal, area } = triangle(mesh, t);
        angles[t] = draftAngle(normal, pull);
        areas[t] = area;
        if (area <= 0) continue;
        const face = mesh.triFace[t];
        const r = range.get(face) ?? { min: Infinity, max: -Infinity, area: 0 };
        r.min = Math.min(r.min, angles[t]);
        r.max = Math.max(r.max, angles[t]);
        r.area += area;
        range.set(face, r);
    }
    const ref = Math.abs(reference);
    const classes = new Map<number, DraftClass>();
    for (const [face, r] of range) {
        let kind: DraftClass;
        if (r.min >= ref) kind = 'positive';
        else if (r.max <= -ref) kind = 'negative';
        else if (r.min < -ref && r.max > ref) kind = 'straddle';
        else if (steep && r.max >= ref && r.min > -ref) kind = 'positiveSteep';
        else if (steep && r.min <= -ref && r.max < ref) kind = 'negativeSteep';
        else kind = 'required';
        classes.set(face, kind);
    }
    const colors = new Float32Array(count * 3);
    for (let t = 0; t < count; t++) {
        const rgb = classify ? DRAFT_COLORS[classes.get(mesh.triFace[t]) ?? 'required'] : scaleColor(angles[t] / Math.max(ref, 1e-6));
        colors.set(rgb, t * 3);
    }
    const totals = new Map<DraftClass, { faces: number; area: number }>();
    for (const [face, kind] of classes) {
        const entry = totals.get(kind) ?? { faces: 0, area: 0 };
        entry.faces++;
        entry.area += range.get(face)!.area;
        totals.set(kind, entry);
    }
    const order: DraftClass[] = ['positive', 'required', 'negative', 'straddle', 'positiveSteep', 'negativeSteep'];
    return { colors, classes, report: order.filter((k) => totals.has(k)).map((kind) => ({ kind, ...totals.get(kind)! })) };
}

/** -1 red, 0 yellow, +1 green, clamped. */
function scaleColor(x: number): RGB {
    const v = Math.max(-1, Math.min(1, x));
    return v < 0 ? [0.9, 0.8 + 0.55 * v, 0.2 + 0.05 * v] as RGB : [0.9 - 0.7 * v, 0.8 - 0.05 * v, 0.2 + 0.1 * v] as RGB;
}

// ---- Ray casting (for thickness) --------------------------------------------------------------------------------

interface Node {
    min: P3;
    max: P3;
    left?: Node;
    right?: Node;
    tris?: number[];
}

/** A bounding volume hierarchy over the triangles, split at the median of the longest side. */
export function buildBvh(mesh: AnalysisMesh): Node {
    const count = triangleCount(mesh);
    const centres: P3[] = [];
    const boxes: [P3, P3][] = [];
    for (let t = 0; t < count; t++) {
        const [a, b, c] = corners(mesh, t);
        boxes.push([[Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])],
            [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])]]);
        centres.push([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
    }
    const make = (tris: number[]): Node => {
        const min: P3 = [Infinity, Infinity, Infinity];
        const max: P3 = [-Infinity, -Infinity, -Infinity];
        for (const t of tris) {
            for (let k = 0; k < 3; k++) {
                min[k] = Math.min(min[k], boxes[t][0][k]);
                max[k] = Math.max(max[k], boxes[t][1][k]);
            }
        }
        if (tris.length <= 8) {
            return { min, max, tris };
        }
        const extent = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
        const axis = extent.indexOf(Math.max(...extent));
        const sorted = [...tris].sort((x, y) => centres[x][axis] - centres[y][axis]);
        const half = sorted.length >> 1;
        return { min, max, left: make(sorted.slice(0, half)), right: make(sorted.slice(half)) };
    };
    return make(Array.from({ length: count }, (_, t) => t));
}

function hitsBox(node: Node, origin: P3, inv: P3, far: number): boolean {
    let lo = 0;
    let hi = far;
    for (let k = 0; k < 3; k++) {
        let t1 = (node.min[k] - origin[k]) * inv[k];
        let t2 = (node.max[k] - origin[k]) * inv[k];
        if (t1 > t2) [t1, t2] = [t2, t1];
        lo = Math.max(lo, t1);
        hi = Math.min(hi, t2);
        if (lo > hi) return false;
    }
    return true;
}

/** Distance along the ray to the triangle (Möller–Trumbore), or Infinity. */
function rayTriangle(origin: P3, dir: P3, a: P3, b: P3, c: P3): number {
    const e1 = sub(b, a);
    const e2 = sub(c, a);
    const p = cross(dir, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-14) return Infinity;
    const s = sub(origin, a);
    const u = dot(s, p) / det;
    if (u < 0 || u > 1) return Infinity;
    const q = cross(s, e1);
    const v = dot(dir, q) / det;
    if (v < 0 || u + v > 1) return Infinity;
    const t = dot(e2, q) / det;
    return t > 0 ? t : Infinity;
}

/** Nearest hit along a ray, skipping triangle `skip` and hits closer than `near`. */
export function castRay(mesh: AnalysisMesh, bvh: Node, origin: P3, dir: P3, skip = -1, near = 1e-6): number {
    const inv: P3 = [1 / dir[0], 1 / dir[1], 1 / dir[2]];
    let best = Infinity;
    const stack: Node[] = [bvh];
    while (stack.length) {
        const node = stack.pop()!;
        if (!hitsBox(node, origin, inv, best)) continue;
        if (node.tris) {
            for (const t of node.tris) {
                if (t === skip) continue;
                const [a, b, c] = corners(mesh, t);
                const d = rayTriangle(origin, dir, a, b, c);
                if (d > near && d < best) best = d;
            }
        } else {
            stack.push(node.left!, node.right!);
        }
    }
    return best;
}

// ---- Thickness analysis -----------------------------------------------------------------------------------------

export interface ThicknessResult {
    /** Wall thickness at each triangle (Infinity where the ray found no wall: an open shell). */
    thickness: Float64Array;
    colors: Float32Array;
    /** Four ranges up to (thin) or from (thick) the target: faces counted in their most critical range, and area. */
    ranges: { from: number; to: number; faces: number; area: number }[];
    min: number;
    max: number;
}

export const THICKNESS_COLORS: RGB[] = [[0.85, 0.15, 0.15], [0.95, 0.5, 0.15], [0.95, 0.85, 0.2], [0.45, 0.8, 0.3]];
const NEUTRAL: RGB = [0.55, 0.58, 0.62];

/**
 * Wall thickness: from each triangle's centre, inward against its normal, to the next surface. `thin`: walls under the
 * target are coloured in four ranges, worst first; else walls over it (thick regions), thickest first.
 */
export function thicknessAnalysis(mesh: AnalysisMesh, target: number, thin: boolean): ThicknessResult {
    const count = triangleCount(mesh);
    const bvh = buildBvh(mesh);
    const thickness = new Float64Array(count);
    let min = Infinity;
    let max = 0;
    for (let t = 0; t < count; t++) {
        const { normal, centre, area } = triangle(mesh, t);
        if (area <= 0) {
            thickness[t] = Infinity;
            continue;
        }
        const inward: P3 = [-normal[0], -normal[1], -normal[2]];
        const d = castRay(mesh, bvh, centre, inward, t);
        thickness[t] = d;
        if (Number.isFinite(d)) {
            min = Math.min(min, d);
            max = Math.max(max, d);
        }
    }
    const top = thin ? target : Math.max(max, target * 2);
    const edges = thin ? [0, 0.25, 0.5, 0.75, 1].map((k) => k * target) : [0, 1, 2, 3, 4].map((k) => target + (k * (top - target)) / 4);
    const rangeOf = (d: number): number => {
        if (!Number.isFinite(d)) return -1;
        if (thin) return d < target ? Math.min(3, Math.floor((d / target) * 4)) : -1;
        // Thick: the thickest range is the most critical, coloured red.
        return d > target ? 3 - Math.min(3, Math.floor(((d - target) / Math.max(top - target, 1e-9)) * 4)) : -1;
    };
    const colors = new Float32Array(count * 3);
    const worst = new Map<number, { range: number; area: number }>();
    for (let t = 0; t < count; t++) {
        const r = rangeOf(thickness[t]);
        colors.set(r < 0 ? NEUTRAL : THICKNESS_COLORS[r], t * 3);
        const face = mesh.triFace[t];
        const entry = worst.get(face) ?? { range: 4, area: 0 };
        entry.area += triangle(mesh, t).area;
        if (r >= 0) entry.range = Math.min(entry.range, r);
        worst.set(face, entry);
    }
    const ranges = [0, 1, 2, 3].map((r) => {
        const from = thin ? edges[r] : edges[3 - r];
        const to = thin ? edges[r + 1] : edges[4 - r];
        const faces = [...worst.values()].filter((w) => w.range === r);
        return { from, to, faces: faces.length, area: faces.reduce((s, w) => s + w.area, 0) };
    });
    return { thickness, colors, ranges, min: Number.isFinite(min) ? min : 0, max };
}

// ---- Curvature --------------------------------------------------------------------------------------------------

export interface CurvatureResult {
    /** RGB per vertex. */
    colors: Float32Array;
    /** Largest curvature found (1/mm) and the smallest radius it means. */
    max: number;
    minRadius: number;
}

/**
 * Curvature at each vertex: the fastest the surface normal turns along a triangle side from it (1/mm, the larger
 * principal curvature), within one face only, coloured from flat (dark blue) through green to tight (red) on a log scale up to the largest.
 */
export function curvatureAnalysis(mesh: AnalysisMesh, normals: ArrayLike<number>): CurvatureResult {
    const vertices = mesh.positions.length / 3;
    const rate = new Float64Array(vertices);
    const normal = (i: number): P3 => [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]];
    for (let t = 0; t < triangleCount(mesh); t++) {
        const ids = [mesh.indices[t * 3], mesh.indices[t * 3 + 1], mesh.indices[t * 3 + 2]];
        for (let k = 0; k < 3; k++) {
            const [i, j] = [ids[k], ids[(k + 1) % 3]];
            const l = len(sub(vertex(mesh, i), vertex(mesh, j)));
            if (l < 1e-9) continue;
            const turn = Math.acos(Math.max(-1, Math.min(1, dot(unit(normal(i)), unit(normal(j)))))) / l;
            rate[i] = Math.max(rate[i], turn);
            rate[j] = Math.max(rate[j], turn);
        }
    }
    let max = 0;
    for (let i = 0; i < vertices; i++) {
        max = Math.max(max, rate[i]);
    }
    const colors = new Float32Array(vertices * 3);
    const floor = max * 1e-3;
    for (let i = 0; i < vertices; i++) {
        const x = max > 0 && rate[i] > floor ? Math.log(rate[i] / floor) / Math.log(max / floor) : 0;
        colors.set(rainbow(x), i * 3);
    }
    return { colors, max, minRadius: max > 0 ? 1 / max : Infinity };
}

/** 0 dark blue, 0.5 green, 1 red. */
export function rainbow(x: number): RGB {
    const v = Math.max(0, Math.min(1, x));
    if (v < 0.5) {
        const k = v / 0.5;
        return [0.1, 0.2 + 0.6 * k, 0.6 - 0.3 * k];
    }
    const k = (v - 0.5) / 0.5;
    return [0.1 + 0.8 * k, 0.8 - 0.6 * k, 0.3 - 0.15 * k];
}
