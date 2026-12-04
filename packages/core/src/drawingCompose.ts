// Lays a drawing sheet out as plain primitives on the paper (sheet mm, y up): the sheet format, every view's edges
// from the kernel's hidden-line projection, section hatching, cutting lines, detail circles, labels and annotations.
// The browser draws the primitives as SVG and the server writes the same primitives to PDF, DXF and SVG, so what is
// shown is what is exported.

import type { Vec3 } from './index';
import {
    viewDisplay, viewLabel, viewScale, findView, sectionSight, scaleText, type Annotation, type CenterMarkAnnotation,
    type CenterlineAnnotation, type DatumAnnotation, type DetailView, type DimensionAnnotation, type DimRef, type Drawing,
    type DrawingSheet, type DrawingView, type GtolAnnotation, type GtolSymbol, type HatchStyle, type MaterialCondition,
    type NoteAnnotation, type P2, type SectionView, type SurfaceFinishAnnotation, type TitleBlock,
} from './drawing';
import { CAP_HEIGHT, textWidth } from './drawingText';

// ---- Kernel geometry of a view ---------------------------------------------------------------------------------

/** One projected edge in view coordinates; arcs run counter-clockwise from a0 to a1 (radians, a1 > a0). */
export type GeoShape =
    | { t: 'line'; a: P2; b: P2 }
    | { t: 'arc'; c: P2; r: number; a0: number; a1: number }
    | { t: 'circle'; c: P2; r: number }
    | { t: 'poly'; pts: P2[] };

export interface GeoEdge {
    /** Visible, or hidden behind the model. */
    vis: boolean;
    /** sharp: an edge between faces at an angle; smooth: a tangent edge; outline: a silhouette of a curved face. */
    cls: 'sharp' | 'smooth' | 'outline';
    s: GeoShape;
}

/** What the kernel gives for one view. */
export interface ViewGeometry {
    edges: GeoEdge[];
    /** Model vertices in the view, with their model position (for true lengths). */
    points: { p: P2; m: Vec3 }[];
    /** Circular edges seen face on: centre and radius in the view, model centre; full circles or arcs. */
    circles: { c: P2; r: number; m: Vec3; full: boolean }[];
    /** Section views: the cut faces' boundary loops, for hatching. */
    cut: P2[][];
    /** Bounding box of the edges, or null when there are none. */
    box: [P2, P2] | null;
    /** Why the view could not be made, if it could not. */
    error?: string;
}

// ---- Primitives ---------------------------------------------------------------------------------------------

export type Pen =
    | 'visible' | 'hidden' | 'tangent' | 'thin' | 'center' | 'hatch' | 'cut' | 'section' | 'sectionThick'
    | 'dim' | 'dangling' | 'note' | 'format' | 'formatThin';

export interface PenStyle {
    /** Line width, sheet mm. */
    width: number;
    /** Dash pattern, sheet mm (on, off, ...). */
    dash?: number[];
    /** DXF layer. */
    layer: string;
    /** Colour on paper (and the DXF colour index next to it). */
    color: string;
    aci: number;
}

/** Line types and widths after ISO 128 (wide 0.5, narrow 0.25 or 0.18). */
export const PENS: Record<Pen, PenStyle> = {
    visible: { width: 0.5, layer: 'VISIBLE', color: '#000000', aci: 7 },
    hidden: { width: 0.25, dash: [3, 1.5], layer: 'HIDDEN', color: '#000000', aci: 7 },
    tangent: { width: 0.18, dash: [6, 1.2, 1, 1.2, 1, 1.2], layer: 'TANGENT', color: '#000000', aci: 8 },
    thin: { width: 0.25, layer: 'THIN', color: '#000000', aci: 7 },
    center: { width: 0.18, dash: [8, 1.5, 1.5, 1.5], layer: 'CENTER', color: '#000000', aci: 7 },
    hatch: { width: 0.18, layer: 'HATCH', color: '#000000', aci: 7 },
    cut: { width: 0.7, layer: 'VISIBLE', color: '#000000', aci: 7 },
    section: { width: 0.25, dash: [10, 1.5, 1.5, 1.5], layer: 'SECTION', color: '#000000', aci: 7 },
    sectionThick: { width: 0.7, layer: 'SECTION', color: '#000000', aci: 7 },
    dim: { width: 0.18, layer: 'DIM', color: '#000000', aci: 7 },
    dangling: { width: 0.18, layer: 'DIM', color: '#8a7a00', aci: 50 },
    note: { width: 0.25, layer: 'NOTE', color: '#000000', aci: 7 },
    format: { width: 0.7, layer: 'FORMAT', color: '#000000', aci: 7 },
    formatThin: { width: 0.25, layer: 'FORMAT', color: '#000000', aci: 7 },
};

export type Prim = (
    | { t: 'line'; a: P2; b: P2 }
    | { t: 'poly'; pts: P2[]; closed?: boolean }
    | { t: 'circle'; c: P2; r: number }
    /** Counter-clockwise from a0 to a1, radians. */
    | { t: 'arc'; c: P2; r: number; a0: number; a1: number }
    /** `at` is the baseline point the anchor refers to; angle in degrees counter-clockwise. */
    | { t: 'text'; at: P2; text: string; h: number; anchor: 'start' | 'middle' | 'end'; angle?: number; bold?: boolean }
    /** Solid fill of loops by the even-odd rule. */
    | { t: 'fill'; loops: P2[][] }
) & { pen: Pen; owner?: string };

/** How a view sits on the sheet: sheet point = origin + scale × view point. */
export interface ViewPlacement {
    id: string;
    origin: P2;
    scale: number;
    /** The view's outline on the sheet (its edges' box, a little larger), or null before its geometry is known. */
    box: [P2, P2] | null;
}

export interface ComposedSheet {
    width: number;
    height: number;
    prims: Prim[];
    views: ViewPlacement[];
    /** Annotations whose references were not found in their view any more (drawn in the dangling colour). */
    dangling: string[];
}

export interface ComposeContext {
    /** The geometry of a view (a detail view's is its parent's), or null while it is being made. */
    geometry: (view: DrawingView) => ViewGeometry | null;
    /** Name of a model view's source (part name, or the project's for the assembly). */
    sourceName: (source: string) => string;
    /** Material of a source, for the title block. */
    material: (source: string) => string;
    /** Drawing views of other sheets are not needed; the sheet's place among the sheets is. */
    sheetIndex: number;
}

// ---- Small geometry ------------------------------------------------------------------------------------------

const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const len = (a: P2): number => Math.hypot(a[0], a[1]);
const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const norm = (a: P2): P2 => {
    const l = len(a) || 1;
    return [a[0] / l, a[1] / l];
};
const perp = (a: P2): P2 => [-a[1], a[0]];
const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const TAU = Math.PI * 2;
const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

function arcPoints(c: P2, r: number, a0: number, a1: number, maxStep = Math.PI / 36): P2[] {
    const n = Math.max(2, Math.ceil((a1 - a0) / maxStep));
    const out: P2[] = [];
    for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
    }
    return out;
}

/** Points along a shape (lines exact, curves fine enough for clipping). */
function shapePoints(s: GeoShape): P2[] {
    switch (s.t) {
        case 'line': return [s.a, s.b];
        case 'arc': return arcPoints(s.c, s.r, s.a0, s.a1);
        case 'circle': return arcPoints(s.c, s.r, 0, TAU);
        case 'poly': return s.pts;
    }
}

function shapeBox(s: GeoShape): [P2, P2] {
    const pts = s.t === 'circle' ? [[s.c[0] - s.r, s.c[1] - s.r], [s.c[0] + s.r, s.c[1] + s.r]] as P2[] : shapePoints(s);
    let lo: P2 = [Infinity, Infinity];
    let hi: P2 = [-Infinity, -Infinity];
    for (const p of pts) {
        lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])];
        hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])];
    }
    return [lo, hi];
}

/** The parts of segment a-b inside the circle (c, r), as parameter ranges 0..1. */
function segmentInCircle(a: P2, b: P2, c: P2, r: number): [number, number] | null {
    const d = sub(b, a);
    const f = sub(a, c);
    const A = dot(d, d);
    if (A < 1e-18) {
        return dist(a, c) <= r ? [0, 1] : null;
    }
    const B = 2 * dot(f, d);
    const C = dot(f, f) - r * r;
    const disc = B * B - 4 * A * C;
    if (disc <= 0) {
        return null;
    }
    const s = Math.sqrt(disc);
    const t0 = Math.max(0, (-B - s) / (2 * A));
    const t1 = Math.min(1, (-B + s) / (2 * A));
    return t1 > t0 ? [t0, t1] : null;
}

/** A polyline cut to the inside of a circle: the pieces inside. */
function clipPolyline(pts: P2[], c: P2, r: number): P2[][] {
    const pieces: P2[][] = [];
    let current: P2[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const range = segmentInCircle(a, b, c, r);
        if (!range) {
            if (current.length > 1) {
                pieces.push(current);
            }
            current = [];
            continue;
        }
        const pa = add(a, mul(sub(b, a), range[0]));
        const pb = add(a, mul(sub(b, a), range[1]));
        if (current.length === 0 || range[0] > 1e-9) {
            if (current.length > 1) {
                pieces.push(current);
            }
            current = [pa];
        }
        current.push(pb);
        if (range[1] < 1 - 1e-9) {
            pieces.push(current);
            current = [];
        }
    }
    if (current.length > 1) {
        pieces.push(current);
    }
    return pieces;
}

/** Sutherland-Hodgman clip of a loop by a convex polygon (counter-clockwise). */
function clipLoopConvex(loop: P2[], clip: P2[]): P2[] {
    let out = loop;
    for (let i = 0; i < clip.length && out.length; i++) {
        const a = clip[i];
        const b = clip[(i + 1) % clip.length];
        const inside = (p: P2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
        const input = out;
        out = [];
        for (let j = 0; j < input.length; j++) {
            const p = input[j];
            const q = input[(j + 1) % input.length];
            const pin = inside(p);
            const qin = inside(q);
            if (pin) {
                out.push(p);
            }
            if (pin !== qin) {
                const d1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
                const d2 = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
                const t = d1 / (d1 - d2);
                out.push(add(p, mul(sub(q, p), t)));
            }
        }
    }
    return out;
}

/**
 * Hatch lines inside loops (even-odd): parallel lines at `angle` degrees, `spacing` apart, as segments. `offsets`
 * adds lines at those distances from each base line (a pattern's second line).
 */
export function hatchSegments(loops: P2[][], angle: number, spacing: number, offsets: number[] = [0]): [P2, P2][] {
    const out: [P2, P2][] = [];
    if (!loops.length || spacing <= 0) {
        return out;
    }
    const a = (angle * Math.PI) / 180;
    const u: P2 = [Math.cos(a), Math.sin(a)];
    const n: P2 = [-u[1], u[0]];
    let lo = Infinity;
    let hi = -Infinity;
    for (const loop of loops) {
        for (const p of loop) {
            const k = dot(p, n);
            lo = Math.min(lo, k);
            hi = Math.max(hi, k);
        }
    }
    if (!Number.isFinite(lo) || (hi - lo) / spacing > 20000) {
        return out;
    }
    const start = Math.floor(lo / spacing) * spacing;
    for (let base = start; base <= hi + spacing; base += spacing) {
        for (const off of offsets) {
            const k = base + off;
            if (k < lo || k > hi) {
                continue;
            }
            const ts: number[] = [];
            for (const loop of loops) {
                for (let i = 0; i < loop.length; i++) {
                    const p = loop[i];
                    const q = loop[(i + 1) % loop.length];
                    const kp = dot(p, n) - k;
                    const kq = dot(q, n) - k;
                    if ((kp < 0) !== (kq < 0)) {
                        const t = kp / (kp - kq);
                        ts.push(dot(add(p, mul(sub(q, p), t)), u));
                    }
                }
            }
            ts.sort((x, y) => x - y);
            for (let i = 0; i + 1 < ts.length; i += 2) {
                const p0 = add(mul(n, k), mul(u, ts[i]));
                const p1 = add(mul(n, k), mul(u, ts[i + 1]));
                if (dist(p0, p1) > 1e-6) {
                    out.push([p0, p1]);
                }
            }
        }
    }
    return out;
}

// ---- Numbers ------------------------------------------------------------------------------------------------

/** A value with `decimals`, optionally without trailing zeros. */
export function formatNumber(value: number, decimals: number, trim: boolean): string {
    let s = (Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value).toFixed(Math.max(0, Math.min(8, decimals)));
    if (trim && s.includes('.')) {
        s = s.replace(/0+$/, '').replace(/\.$/, '');
    }
    return s;
}

// ---- Dimensions: references and values ---------------------------------------------------------------------

function geometryTolerance(g: ViewGeometry): number {
    if (!g.box) {
        return 0.5;
    }
    return Math.max(0.05, dist(g.box[0], g.box[1]) * 0.01);
}

/** Line edges of a geometry (visible or hidden), as pairs of points. */
function geometryLines(g: ViewGeometry): [P2, P2][] {
    const out: [P2, P2][] = [];
    for (const e of g.edges) {
        if (e.s.t === 'line') {
            out.push([e.s.a, e.s.b]);
        }
    }
    return out;
}

/** A reference found again in the view's current geometry (the model may have changed), or null if it is gone. */
export function resolveRef(ref: DimRef, g: ViewGeometry | null): DimRef | null {
    if (!g) {
        return ref;
    }
    const tol = geometryTolerance(g);
    if (ref.kind === 'point') {
        let best: DimRef | null = null;
        let bestD = tol;
        for (const p of g.points) {
            const d = dist(p.p, ref.p);
            if (d <= bestD) {
                bestD = d;
                best = { kind: 'point', p: p.p, m: p.m };
            }
        }
        for (const c of g.circles) {
            const d = dist(c.c, ref.p);
            if (d <= bestD) {
                bestD = d;
                best = { kind: 'point', p: c.c, m: c.m };
            }
        }
        return best;
    }
    if (ref.kind === 'line') {
        let best: DimRef | null = null;
        let bestD = tol * 2;
        for (const [a, b] of geometryLines(g)) {
            const d1 = dist(a, ref.a) + dist(b, ref.b);
            const d2 = dist(a, ref.b) + dist(b, ref.a);
            const d = Math.min(d1, d2);
            if (d <= bestD) {
                bestD = d;
                const [pa, pb] = d1 <= d2 ? [a, b] : [b, a];
                const ma = g.points.find((p) => dist(p.p, pa) < 1e-6)?.m;
                const mb = g.points.find((p) => dist(p.p, pb) < 1e-6)?.m;
                best = { kind: 'line', a: pa, b: pb, ...(ma ? { ma } : {}), ...(mb ? { mb } : {}) };
            }
        }
        return best;
    }
    let best: DimRef | null = null;
    let bestD = tol;
    for (const c of g.circles) {
        const d = dist(c.c, ref.c) + Math.abs(c.r - ref.r) * 0.5;
        if (d <= bestD) {
            bestD = d;
            best = { kind: 'circle', c: c.c, r: c.r };
        }
    }
    return best;
}

/** The two points a linear dimension measures between. */
function linearPoints(refs: DimRef[]): { a: P2; b: P2; ma?: Vec3; mb?: Vec3 } | null {
    if (refs.length === 1 && refs[0].kind === 'line') {
        return { a: refs[0].a, b: refs[0].b, ma: refs[0].ma, mb: refs[0].mb };
    }
    if (refs.length === 2) {
        const [r0, r1] = refs;
        const pointOf = (r: DimRef): { p: P2; m?: Vec3 } | null =>
            r.kind === 'point' ? { p: r.p, m: r.m } : r.kind === 'circle' ? { p: r.c } : null;
        if (r0.kind === 'line' && r1.kind === 'line') {
            // Parallel lines: from the first line's middle square across to the second.
            const u = norm(sub(r0.b, r0.a));
            const m0 = mid(r0.a, r0.b);
            const n = perp(u);
            const off = dot(sub(r1.a, m0), n);
            return { a: m0, b: add(m0, mul(n, off)) };
        }
        if (r0.kind === 'line' || r1.kind === 'line') {
            // A point and a line: the point square to the line.
            const line = (r0.kind === 'line' ? r0 : r1) as Extract<DimRef, { kind: 'line' }>;
            const other = pointOf(r0.kind === 'line' ? r1 : r0);
            if (!other) {
                return null;
            }
            const u = norm(sub(line.b, line.a));
            const foot = add(line.a, mul(u, dot(sub(other.p, line.a), u)));
            return { a: foot, b: other.p };
        }
        const p0 = pointOf(r0);
        const p1 = pointOf(r1);
        return p0 && p1 ? { a: p0.p, b: p1.p, ma: p0.m, mb: p1.m } : null;
    }
    return null;
}

/** Angle between two lines: their crossing point and the two rays nearest the text point. */
function angleRays(refs: DimRef[], at: P2): { o: P2; u0: P2; u1: P2; angle: number } | null {
    if (refs.length !== 2 || refs[0].kind !== 'line' || refs[1].kind !== 'line') {
        return null;
    }
    const [l0, l1] = refs as Extract<DimRef, { kind: 'line' }>[];
    const d0 = sub(l0.b, l0.a);
    const d1 = sub(l1.b, l1.a);
    const den = d0[0] * d1[1] - d0[1] * d1[0];
    if (Math.abs(den) < 1e-12) {
        return null;
    }
    const t = ((l1.a[0] - l0.a[0]) * d1[1] - (l1.a[1] - l0.a[1]) * d1[0]) / den;
    const o = add(l0.a, mul(d0, t));
    // Each line gives two rays from the crossing; take the pair whose sector holds the text.
    const ta = Math.atan2(at[1] - o[1], at[0] - o[0]);
    const a0 = Math.atan2(d0[1], d0[0]);
    const a1 = Math.atan2(d1[1], d1[0]);
    let best: { s: number; e: number } | null = null;
    for (const r0 of [a0, a0 + Math.PI]) {
        for (const r1 of [a1, a1 + Math.PI]) {
            for (const [s, e] of [[r0, r1], [r1, r0]]) {
                const sweep = wrap(e - s);
                if (sweep > 1e-9 && sweep < Math.PI && wrap(ta - s) <= sweep) {
                    best = { s, e };
                }
            }
        }
    }
    if (!best) {
        return null;
    }
    const sweep = wrap(best.e - best.s);
    return { o, u0: [Math.cos(best.s), Math.sin(best.s)], u1: [Math.cos(best.e), Math.sin(best.e)], angle: (sweep * 180) / Math.PI };
}

/** The measured value of a dimension (mm or degrees) from its references, or null if it cannot be worked out. */
export function dimensionValue(dim: DimensionAnnotation, refs: DimRef[], trueLength: boolean): number | null {
    switch (dim.kind) {
        case 'diameter':
        case 'radius': {
            const c = refs[0];
            return c?.kind === 'circle' ? (dim.kind === 'diameter' ? 2 * c.r : c.r) : null;
        }
        case 'angle': {
            const rays = angleRays(refs, dim.at);
            return rays ? rays.angle : null;
        }
        case 'linear': {
            const pts = linearPoints(refs);
            if (!pts) {
                return null;
            }
            if (trueLength && pts.ma && pts.mb && (dim.orient ?? 'aligned') === 'aligned') {
                const [a, b] = [pts.ma, pts.mb];
                return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            }
            const d = sub(pts.b, pts.a);
            return dim.orient === 'horizontal' ? Math.abs(d[0]) : dim.orient === 'vertical' ? Math.abs(d[1]) : len(d);
        }
    }
}

// ---- Composition ----------------------------------------------------------------------------------------------

interface Ctx {
    out: Prim[];
    owner?: string;
    drawing: Drawing;
}

function line(ctx: Ctx, a: P2, b: P2, pen: Pen): void {
    ctx.out.push({ t: 'line', a, b, pen, ...(ctx.owner ? { owner: ctx.owner } : {}) });
}

function poly(ctx: Ctx, pts: P2[], pen: Pen, closed = false): void {
    if (pts.length > 1) {
        ctx.out.push({ t: 'poly', pts, pen, ...(closed ? { closed } : {}), ...(ctx.owner ? { owner: ctx.owner } : {}) });
    }
}

function circle(ctx: Ctx, c: P2, r: number, pen: Pen): void {
    ctx.out.push({ t: 'circle', c, r, pen, ...(ctx.owner ? { owner: ctx.owner } : {}) });
}

function arc(ctx: Ctx, c: P2, r: number, a0: number, a1: number, pen: Pen): void {
    ctx.out.push({ t: 'arc', c, r, a0, a1, pen, ...(ctx.owner ? { owner: ctx.owner } : {}) });
}

function text(ctx: Ctx, at: P2, value: string, h: number, anchor: 'start' | 'middle' | 'end', pen: Pen, angle = 0, bold = false): void {
    if (value) {
        ctx.out.push({
            t: 'text', at, text: value, h, anchor, pen, ...(angle ? { angle } : {}), ...(bold ? { bold } : {}),
            ...(ctx.owner ? { owner: ctx.owner } : {}),
        });
    }
}

function fill(ctx: Ctx, loops: P2[][], pen: Pen): void {
    if (loops.length) {
        ctx.out.push({ t: 'fill', loops, pen, ...(ctx.owner ? { owner: ctx.owner } : {}) });
    }
}

/** A filled arrowhead with its tip at `tip`, pointing along `dir`. */
function arrow(ctx: Ctx, tip: P2, dir: P2, pen: Pen): void {
    const size = ctx.drawing.options.arrowSize;
    const u = norm(dir);
    const n = perp(u);
    const back = sub(tip, mul(u, size));
    fill(ctx, [[tip, add(back, mul(n, size * 0.18)), sub(back, mul(n, size * 0.18))]], pen);
}

/** Text placed with its middle on a point, turned to read along `angle` (degrees), lifted `lift` mm off the point. */
function textOnLine(ctx: Ctx, at: P2, value: string, h: number, angle: number, lift: number, pen: Pen): void {
    let a = ((angle % 360) + 360) % 360;
    if (a > 90 && a <= 270) {
        a -= 180;
    }
    const r = (a * Math.PI) / 180;
    const up: P2 = [-Math.sin(r), Math.cos(r)];
    text(ctx, add(at, mul(up, lift)), value, h, 'middle', pen, Math.abs(a) < 1e-9 ? 0 : a);
}

// ---- Sheet format ---------------------------------------------------------------------------------------------

function margins(sheet: DrawingSheet): { left: number; right: number; top: number; bottom: number } {
    const ansi = ['A', 'B', 'C', 'D', 'E'].includes(sheet.size);
    const m = ansi ? 12.7 : 10;
    return { left: ansi ? m : 20, right: m, top: m, bottom: m };
}

/** The title block's corner and size on the sheet. */
export function titleBlockRect(sheet: DrawingSheet): { x: number; y: number; w: number; h: number } {
    const m = margins(sheet);
    const w = Math.min(180, sheet.width - m.left - m.right);
    return { x: sheet.width - m.right - w, y: m.bottom, w, h: 40 };
}

function projectionSymbol(ctx: Ctx, at: P2, projection: 'first' | 'third'): void {
    // A truncated cone: its side as a trapezoid (narrow end left) and its end as two circles; first angle puts the
    // circles right of the wide end, third angle left of the narrow end.
    const [x, y] = at;
    const big = 2.6;
    const small = 1.3;
    const length = 6;
    const trap = projection === 'first' ? x : x + 7;
    const circles: P2 = projection === 'first' ? [x + length + 4, y] : [x + 2.6, y];
    poly(ctx, [[trap, y - small], [trap + length, y - big], [trap + length, y + big], [trap, y + small]], 'formatThin', true);
    line(ctx, [trap - 1, y], [trap + length + 1, y], 'center');
    circle(ctx, circles, big, 'formatThin');
    circle(ctx, circles, small, 'formatThin');
    line(ctx, [circles[0] - big - 1, y], [circles[0] + big + 1, y], 'center');
    line(ctx, [circles[0], y - big - 1], [circles[0], y + big + 1], 'center');
}

/** The title block's values, empty fields filled from the drawing. */
export function titleValues(drawing: Drawing, sheet: DrawingSheet, ctx: ComposeContext): Required<TitleBlock> & { scale: string; size: string; sheet: string } {
    const tb = drawing.titleBlock;
    const model = drawing.sheets.flatMap((s) => s.views).find((v) => v.kind === 'model');
    const source = model?.kind === 'model' ? model.source : '';
    return {
        title: tb.title || (source ? ctx.sourceName(source) : drawing.name),
        number: tb.number || drawing.name.toUpperCase(),
        material: tb.material || (source ? ctx.material(source) : ''),
        weight: tb.weight ?? '',
        finish: tb.finish ?? '',
        drawnBy: tb.drawnBy ?? '',
        checkedBy: tb.checkedBy ?? '',
        approvedBy: tb.approvedBy ?? '',
        date: tb.date || drawing.created,
        revision: tb.revision ?? '',
        company: tb.company ?? '',
        tolerance: tb.tolerance ?? '',
        scale: scaleText(sheet.scale),
        size: sheet.size === 'custom' ? `${Math.round(sheet.width)}×${Math.round(sheet.height)}` : sheet.size,
        sheet: `${ctx.sheetIndex + 1} of ${drawing.sheets.length}`,
    };
}

function sheetFormat(ctx: Ctx, sheet: DrawingSheet, cc: ComposeContext): void {
    const m = margins(sheet);
    const { width: W, height: H } = sheet;
    const x0 = m.left;
    const y0 = m.bottom;
    const x1 = W - m.right;
    const y1 = H - m.top;
    poly(ctx, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], 'format', true);
    if (sheet.zones) {
        // 50 mm zones from the sheet's centre: numbers along the top and bottom, letters down the sides.
        const cols: number[] = [];
        for (let x = W / 2; x < x1 - 1; x += 50) cols.push(x);
        for (let x = W / 2 - 50; x > x0 + 1; x -= 50) cols.push(x);
        const rows: number[] = [];
        for (let y = H / 2; y < y1 - 1; y += 50) rows.push(y);
        for (let y = H / 2 - 50; y > y0 + 1; y -= 50) rows.push(y);
        cols.sort((a, b) => a - b);
        rows.sort((a, b) => b - a);
        const xs = [x0, ...cols.filter((x) => x > x0 + 1 && x < x1 - 1), x1];
        const ys = [y1, ...rows.filter((y) => y > y0 + 1 && y < y1 - 1), y0];
        const tick = Math.min(m.top, m.right, m.bottom) * 0.5;
        for (const x of xs.slice(1, -1)) {
            line(ctx, [x, y0], [x, y0 - tick], 'formatThin');
            line(ctx, [x, y1], [x, y1 + tick], 'formatThin');
        }
        for (const y of ys.slice(1, -1)) {
            line(ctx, [x0, y], [x0 - tick, y], 'formatThin');
            line(ctx, [x1, y], [x1 + tick, y], 'formatThin');
        }
        const h = 3;
        for (let i = 0; i + 1 < xs.length; i++) {
            const cx = (xs[i] + xs[i + 1]) / 2;
            const label = String(i + 1);
            text(ctx, [cx, y0 - m.bottom / 2 - h * CAP_HEIGHT / 2], label, h, 'middle', 'note');
            text(ctx, [cx, y1 + m.top / 2 - h * CAP_HEIGHT / 2], label, h, 'middle', 'note');
        }
        for (let i = 0; i + 1 < ys.length; i++) {
            const cy = (ys[i] + ys[i + 1]) / 2 - h * CAP_HEIGHT / 2;
            const label = String.fromCharCode(65 + (i % 26));
            text(ctx, [x0 - m.left / 2, cy], label, h, 'middle', 'note');
            text(ctx, [x1 + m.right / 2, cy], label, h, 'middle', 'note');
        }
    }
    const tb = titleBlockRect(sheet);
    const v = titleValues(ctx.drawing, sheet, cc);
    const k = tb.w / 180;
    type Cell = { x: number; y: number; w: number; h: number; label: string; value: string; big?: boolean };
    const cells: Cell[] = [
        { x: 0, y: 30, w: 90, h: 10, label: 'Company', value: v.company },
        { x: 0, y: 20, w: 60, h: 10, label: 'General tolerances', value: v.tolerance },
        { x: 60, y: 20, w: 30, h: 10, label: 'Finish', value: v.finish },
        { x: 90, y: 20, w: 90, h: 20, label: 'Title', value: v.title, big: true },
        { x: 0, y: 10, w: 30, h: 10, label: 'Drawn', value: v.drawnBy },
        { x: 30, y: 10, w: 30, h: 10, label: 'Checked', value: v.checkedBy },
        { x: 60, y: 10, w: 30, h: 10, label: 'Approved', value: v.approvedBy },
        { x: 90, y: 10, w: 64, h: 10, label: 'Drawing number', value: v.number },
        { x: 154, y: 10, w: 26, h: 10, label: 'Rev', value: v.revision },
        { x: 0, y: 0, w: 36, h: 10, label: 'Material', value: v.material },
        { x: 36, y: 0, w: 24, h: 10, label: 'Weight', value: v.weight },
        { x: 60, y: 0, w: 22, h: 10, label: 'Scale', value: v.scale },
        { x: 82, y: 0, w: 16, h: 10, label: 'Size', value: v.size },
        { x: 98, y: 0, w: 24, h: 10, label: 'Sheet', value: v.sheet },
        { x: 122, y: 0, w: 30, h: 10, label: 'Date', value: v.date },
        { x: 152, y: 0, w: 28, h: 10, label: '', value: '' },
    ];
    poly(ctx, [[tb.x, tb.y], [tb.x + tb.w, tb.y], [tb.x + tb.w, tb.y + tb.h], [tb.x, tb.y + tb.h]], 'format', true);
    for (const c of cells) {
        const x = tb.x + c.x * k;
        const y = tb.y + c.y;
        const w = c.w * k;
        poly(ctx, [[x, y], [x + w, y], [x + w, y + c.h], [x, y + c.h]], 'formatThin', true);
        if (c.label) {
            text(ctx, [x + 1, y + c.h - 2.6], c.label, 1.8, 'start', 'note');
        }
        if (c.value) {
            const h = c.big ? 5 : 3.2;
            // Long values shrink to fit their cell.
            const fit = Math.min(h, (h * (w - 2)) / Math.max(1e-6, textWidth(c.value, h)));
            text(ctx, [x + 1.5, y + (c.big ? 5 : 2)], c.value, fit, 'start', 'note');
        }
    }
    projectionSymbol(ctx, [tb.x + 155 * k, tb.y + 5], sheet.projection);
}

// ---- Views ----------------------------------------------------------------------------------------------------

/** The axis across which an aligned view keeps in line with its parent (sheet direction), or null. */
function alignmentAxis(view: DrawingView): P2 | null {
    if (view.aligned === false) {
        return null;
    }
    if (view.kind === 'projected') {
        const [sx, sy] = view.direction;
        if (sx && sy) {
            return null;
        }
        return sx ? [0, 1] : [1, 0];
    }
    if (view.kind === 'section') {
        const s = sectionSight(view);
        return norm(perp(s));
    }
    return null;
}

function geometryCentre(view: DrawingView, g: ViewGeometry | null): P2 {
    if (view.kind === 'detail') {
        return view.centre;
    }
    return g?.box ? mid(g.box[0], g.box[1]) : [0, 0];
}

/** Where each view of the sheet sits: aligned views take their parent's position across the alignment. */
export function placeViews(sheet: DrawingSheet, geometry: (view: DrawingView) => ViewGeometry | null): Map<string, ViewPlacement> {
    const placed = new Map<string, ViewPlacement>();
    const place = (view: DrawingView, depth: number): ViewPlacement => {
        const known = placed.get(view.id);
        if (known) {
            return known;
        }
        const g = geometry(view);
        const s = viewScale(sheet, view);
        const c = geometryCentre(view, g);
        let origin = sub(view.at, mul(c, s));
        const axis = alignmentAxis(view);
        const parent = view.kind !== 'model' ? findView(sheet, view.parent) : undefined;
        if (axis && parent && depth < 64) {
            const pp = place(parent, depth + 1);
            const pc = geometryCentre(parent, geometry(parent));
            // Same scale: one model point lines up exactly; otherwise the views' middles line up.
            const target = Math.abs(pp.scale - s) < 1e-12 ? dot(pp.origin, axis) : dot(add(pp.origin, mul(pc, pp.scale)), axis) - dot(c, axis) * s;
            origin = add(origin, mul(axis, target - dot(origin, axis)));
        }
        let box: [P2, P2] | null = null;
        if (view.kind === 'detail') {
            const r = view.radius * s;
            const centre = add(origin, mul(view.centre, s));
            box = [sub(centre, [r, r]), add(centre, [r, r])];
        } else if (g?.box) {
            const pad = 2;
            box = [sub(add(origin, mul(g.box[0], s)), [pad, pad]), add(add(origin, mul(g.box[1], s)), [pad, pad])];
        }
        const out = { id: view.id, origin, scale: s, box };
        placed.set(view.id, out);
        return out;
    };
    for (const view of sheet.views) {
        place(view, 0);
    }
    return placed;
}

/** Which pen an edge is drawn with in a display style, or null when it is not drawn. */
function edgePen(e: GeoEdge, style: ReturnType<typeof viewDisplay>): Pen | null {
    if (e.cls === 'smooth' && style.tangent === 'removed') {
        return null;
    }
    if (style.style === 'wireframe') {
        return e.cls === 'smooth' && style.tangent === 'withFont' ? 'tangent' : 'visible';
    }
    if (!e.vis) {
        return style.style === 'hiddenVisible' ? 'hidden' : null;
    }
    return e.cls === 'smooth' && style.tangent === 'withFont' ? 'tangent' : 'visible';
}

function hatchOffsets(pattern: HatchStyle['pattern']): { angles: number[]; offsets: number[] } {
    switch (pattern) {
        case 'ansi32': return { angles: [45], offsets: [0, 0.4] };
        case 'ansi37': return { angles: [45, 135], offsets: [0] };
        default: return { angles: [45], offsets: [0] };
    }
}

function drawHatch(ctx: Ctx, loops: P2[][], style: HatchStyle, emphasize: boolean): void {
    if (!loops.length) {
        return;
    }
    if (style.pattern === 'solid') {
        fill(ctx, loops, 'hatch');
    } else {
        const spacing = 2.5 * Math.max(0.05, style.scale);
        const { angles, offsets } = hatchOffsets(style.pattern);
        for (const a of angles) {
            for (const [p, q] of hatchSegments(loops, a + style.angle, spacing, offsets.map((o) => o * style.scale))) {
                line(ctx, p, q, 'hatch');
            }
        }
    }
    if (emphasize) {
        for (const loop of loops) {
            poly(ctx, loop, 'cut', true);
        }
    }
}

function drawViewEdges(ctx: Ctx, sheet: DrawingSheet, view: DrawingView, g: ViewGeometry, at: ViewPlacement): void {
    const style = viewDisplay(sheet, view);
    const toSheet = (p: P2): P2 => add(at.origin, mul(p, at.scale));
    const detail = view.kind === 'detail' ? view : null;
    for (const e of g.edges) {
        const pen = edgePen(e, style);
        if (!pen) {
            continue;
        }
        const s = e.s;
        if (detail) {
            const box = shapeBox(s);
            const far = Math.max(dist(box[0], detail.centre), dist(box[1], detail.centre), dist([box[0][0], box[1][1]], detail.centre), dist([box[1][0], box[0][1]], detail.centre));
            if (far <= detail.radius) {
                // Wholly inside: drawn exactly.
            } else {
                for (const piece of clipPolyline(shapePoints(s), detail.centre, detail.radius)) {
                    poly(ctx, piece.map(toSheet), pen);
                }
                continue;
            }
        }
        switch (s.t) {
            case 'line': line(ctx, toSheet(s.a), toSheet(s.b), pen); break;
            case 'arc': arc(ctx, toSheet(s.c), s.r * at.scale, s.a0, s.a1, pen); break;
            case 'circle': circle(ctx, toSheet(s.c), s.r * at.scale, pen); break;
            case 'poly': poly(ctx, s.pts.map(toSheet), pen); break;
        }
    }
    // Section hatching (also in a detail view of a section).
    const section = view.kind === 'section' ? view : detail ? sectionParent(sheet, detail) : null;
    if (section && g.cut.length) {
        let loops = g.cut;
        if (detail) {
            const clip = arcPoints(detail.centre, detail.radius, 0, TAU, Math.PI / 48).slice(0, -1);
            loops = loops.map((l) => clipLoopConvex(l, clip)).filter((l) => l.length > 2);
        }
        drawHatch(ctx, loops.map((l) => l.map(toSheet)), section.hatch, section.emphasize);
    }
}

function sectionParent(sheet: DrawingSheet, view: DetailView): SectionView | null {
    const parent = findView(sheet, view.parent);
    return parent?.kind === 'section' ? parent : null;
}

/** The cutting line of a section view, drawn on its parent. */
function drawCuttingLine(ctx: Ctx, view: SectionView, parent: ViewPlacement): void {
    const toSheet = (p: P2): P2 => add(parent.origin, mul(p, parent.scale));
    const a = toSheet(view.line[0]);
    const b = toSheet(view.line[1]);
    const u = norm(sub(b, a));
    const sight = sectionSight(view);
    const thick = 6;
    line(ctx, a, b, 'section');
    line(ctx, a, add(a, mul(u, thick)), 'sectionThick');
    line(ctx, b, sub(b, mul(u, thick)), 'sectionThick');
    const h = ctx.drawing.options.textHeight * 1.4;
    for (const end of [a, b]) {
        // An arrow square to the line at each end, pointing the way of sight, with the letter beside it.
        const outward = end === a ? mul(u, -1) : u;
        // The arrow's tip touches the line's end; its tail is on the side the viewer stands.
        const tail = sub(end, mul(sight, 8));
        line(ctx, tail, sub(end, mul(sight, ctx.drawing.options.arrowSize * 0.6)), 'dim');
        arrow(ctx, end, sight, 'dim');
        const labelAt = add(add(tail, mul(outward, h * 0.8)), mul(sight, 1));
        text(ctx, sub(labelAt, [0, (h * CAP_HEIGHT) / 2]), view.label, h, 'middle', 'note');
    }
}

/** The detail circle of a detail view, drawn on its parent. */
function drawDetailCircle(ctx: Ctx, view: DetailView, parent: ViewPlacement, detailAt: ViewPlacement | undefined): void {
    const c = add(parent.origin, mul(view.centre, parent.scale));
    const r = view.radius * parent.scale;
    const h = ctx.drawing.options.textHeight * 1.4;
    const dir: P2 = [Math.SQRT1_2, Math.SQRT1_2];
    const edge = add(c, mul(dir, r));
    const capLift = (h * CAP_HEIGHT) / 2;
    switch (view.style) {
        case 'broken': {
            const gap = Math.min(0.6, (h * 0.9) / Math.max(r, 1e-6));
            arc(ctx, c, r, Math.PI / 4 + gap, Math.PI / 4 - gap + TAU, 'thin');
            text(ctx, sub(edge, [0, capLift]), view.label, h, 'middle', 'note');
            break;
        }
        case 'withLeader': {
            circle(ctx, c, r, 'thin');
            const end = add(edge, mul(dir, h * 1.5));
            line(ctx, edge, end, 'thin');
            text(ctx, add(end, [h * 0.2, -capLift]), view.label, h, 'start', 'note');
            break;
        }
        case 'connected': {
            circle(ctx, c, r, 'thin');
            if (detailAt?.box) {
                const target = mid(detailAt.box[0], detailAt.box[1]);
                const u = norm(sub(target, c));
                const rd = (detailAt.box[1][0] - detailAt.box[0][0]) / 2;
                line(ctx, add(c, mul(u, r)), sub(target, mul(u, rd)), 'thin');
            }
            text(ctx, add(edge, [h * 0.3, h * 0.2]), view.label, h, 'start', 'note');
            break;
        }
        default: {
            circle(ctx, c, r, 'thin');
            text(ctx, add(edge, [h * 0.3, h * 0.2]), view.label, h, 'start', 'note');
        }
    }
}

function drawViewLabel(ctx: Ctx, sheet: DrawingSheet, view: DrawingView, at: ViewPlacement): void {
    if (!view.showLabel || !at.box) {
        return;
    }
    const lines = viewLabel(sheet, view);
    const h = ctx.drawing.options.textHeight * 1.2;
    const x = (at.box[0][0] + at.box[1][0]) / 2;
    let y = at.box[0][1] - h * 1.6;
    lines.forEach((l, i) => {
        text(ctx, [x, y], l, i === 0 ? h : h * 0.8, 'middle', 'note', 0, i === 0);
        y -= h * 1.5;
    });
}

// ---- Annotations ----------------------------------------------------------------------------------------------

/** Converts annotation coordinates (view coordinates of an attached view, else sheet mm) to the sheet. */
type ToSheet = (p: P2) => P2;

function dimensionText(drawing: Drawing, dim: DimensionAnnotation, value: number | null): { main: string; plus?: string; minus?: string; boxed: boolean } {
    const o = drawing.options;
    const angle = dim.kind === 'angle';
    const decimals = dim.precision ?? (angle ? o.anglePrecision : o.precision);
    const fmt = (v: number) => formatNumber(v, decimals, o.trimZeros);
    const prefix = dim.kind === 'diameter' ? 'Ø' : dim.kind === 'radius' ? 'R' : '';
    const unit = angle ? '°' : '';
    const tol = dim.tolerance ?? { type: 'none', plus: 0, minus: 0 };
    let core = dim.override ?? (value === null ? '?' : `${prefix}${fmt(value)}${unit}`);
    let plus: string | undefined;
    let minus: string | undefined;
    if (dim.override == null && value !== null) {
        switch (tol.type) {
            case 'symmetric': core += ` ±${fmt(Math.abs(tol.plus))}${unit}`; break;
            case 'bilateral':
                plus = `${tol.plus >= 0 ? '+' : ''}${fmt(tol.plus)}`;
                minus = `${tol.minus > 0 ? '-' : tol.minus < 0 ? '+' : ''}${fmt(Math.abs(tol.minus))}`;
                break;
            case 'limit':
                plus = `${prefix}${fmt(value + tol.plus)}${unit}`;
                minus = `${prefix}${fmt(value - tol.minus)}${unit}`;
                core = '';
                break;
            case 'min': core += ' MIN'; break;
            case 'max': core += ' MAX'; break;
            default: break;
        }
    }
    const parens = dim.parentheses ?? o.parentheses;
    const main = `${dim.prefix ?? ''}${core}${dim.suffix ?? ''}`;
    return { main: parens && main ? `(${main})` : main, plus, minus, boxed: tol.type === 'basic' };
}

/** The dimension's text at `at` along a line at `angle` degrees, with any stacked tolerance and a box for basic ones. */
function dimensionLabel(ctx: Ctx, at: P2, angle: number, label: ReturnType<typeof dimensionText>, pen: Pen): void {
    const h = ctx.drawing.options.textHeight;
    let a = ((angle % 360) + 360) % 360;
    if (a > 90 && a <= 270) {
        a -= 180;
    }
    const r = (a * Math.PI) / 180;
    const u: P2 = [Math.cos(r), Math.sin(r)];
    const up: P2 = [-u[1], u[0]];
    const lift = 0.9;
    const mainW = textWidth(label.main, h);
    const stackH = h * 0.7;
    const stackW = label.plus || label.minus ? Math.max(textWidth(label.plus ?? '', stackH), textWidth(label.minus ?? '', stackH)) : 0;
    const limits = !label.main && (label.plus || label.minus);
    const total = limits ? stackW : mainW + (stackW ? stackW + 0.6 : 0);
    const start = add(sub(at, mul(u, total / 2)), mul(up, lift));
    const deg = Math.abs(a) < 1e-9 ? 0 : a;
    if (label.main) {
        text(ctx, start, label.main, h, 'start', pen, deg);
    }
    if (label.plus || label.minus) {
        const sx = limits ? start : add(start, mul(u, mainW + 0.6));
        const upper = limits ? h * 0.9 : stackH;
        if (label.plus) text(ctx, add(sx, mul(up, h * 0.55)), label.plus, upper, 'start', pen, deg);
        if (label.minus) text(ctx, add(sx, mul(up, -h * 0.2)), label.minus, upper, 'start', pen, deg);
    }
    if (label.boxed) {
        const pad = 0.8;
        const p0 = add(sub(start, mul(u, pad)), mul(up, -pad));
        const corners: P2[] = [p0, add(p0, mul(u, total + 2 * pad)), add(add(p0, mul(u, total + 2 * pad)), mul(up, h * CAP_HEIGHT + 2 * pad)), add(p0, mul(up, h * CAP_HEIGHT + 2 * pad))];
        poly(ctx, corners, pen, true);
    }
}

function drawLinear(ctx: Ctx, dim: DimensionAnnotation, refs: DimRef[], toSheet: ToSheet, value: number | null, pen: Pen): void {
    const pts = linearPoints(refs);
    if (!pts) {
        return;
    }
    const a = toSheet(pts.a);
    const b = toSheet(pts.b);
    const q = toSheet(dim.at);
    const orient = dim.orient ?? 'aligned';
    let u: P2 = orient === 'horizontal' ? [1, 0] : orient === 'vertical' ? [0, 1] : norm(sub(b, a));
    if (len(sub(b, a)) < 1e-9 && orient === 'aligned') {
        u = [1, 0];
    }
    const n = perp(u);
    // The dimension line runs along u at the text's offset.
    const off = dot(sub(q, a), n);
    const pa = add(a, mul(n, off));
    const pb = add(b, mul(n, off - dot(sub(b, a), n)));
    const gap = 1;
    const over = 2;
    const ext = (from: P2, to: P2) => {
        const d = sub(to, from);
        const l = len(d);
        if (l < gap + 0.1) {
            return;
        }
        const k = norm(d);
        line(ctx, add(from, mul(k, gap)), add(to, mul(k, over)), pen);
    };
    ext(a, pa);
    ext(b, pb);
    const span = len(sub(pb, pa));
    const dir = norm(sub(pb, pa));
    const arrowLen = ctx.drawing.options.arrowSize;
    const label = dimensionText(ctx.drawing, dim, value);
    const labelW = textWidth(label.main, ctx.drawing.options.textHeight);
    const along = dot(sub(q, pa), dir);
    const inside = span > 2 * arrowLen + 1;
    if (inside) {
        line(ctx, pa, pb, pen);
        arrow(ctx, pa, mul(dir, -1), pen);
        arrow(ctx, pb, dir, pen);
    } else {
        // Too short for the arrows between the extension lines: they point in from outside.
        line(ctx, sub(pa, mul(dir, arrowLen * 2)), add(pb, mul(dir, arrowLen * 2)), pen);
        arrow(ctx, pa, dir, pen);
        arrow(ctx, pb, mul(dir, -1), pen);
    }
    // Text outside the extension lines: the dimension line reaches it.
    if (along < -1 || along > span + 1) {
        const end = along < 0 ? pa : pb;
        const reach = add(pa, mul(dir, along + (along < 0 ? -labelW / 2 : labelW / 2)));
        line(ctx, end, reach, pen);
    }
    const angle = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
    dimensionLabel(ctx, add(pa, mul(dir, along)), angle, label, pen);
}

function drawCircular(ctx: Ctx, dim: DimensionAnnotation, refs: DimRef[], toSheet: ToSheet, scale: number, value: number | null, pen: Pen): void {
    const c0 = refs[0];
    if (c0?.kind !== 'circle') {
        return;
    }
    const c = toSheet(c0.c);
    const r = c0.r * scale;
    const q = toSheet(dim.at);
    let u = norm(sub(q, c));
    if (len(sub(q, c)) < 1e-9) {
        u = [Math.SQRT1_2, Math.SQRT1_2];
    }
    const near = add(c, mul(u, r));
    const far = sub(c, mul(u, r));
    const label = dimensionText(ctx.drawing, dim, value);
    const h = ctx.drawing.options.textHeight;
    const w = textWidth(label.main, h);
    const outside = len(sub(q, c)) > r;
    // A short shoulder under the text when it is outside the circle.
    const right = q[0] >= c[0];
    const shoulderEnd: P2 = outside ? add(q, [right ? w : -w, 0]) : q;
    if (dim.kind === 'diameter') {
        line(ctx, outside ? q : far, outside ? far : near, pen);
        arrow(ctx, near, outside ? mul(u, -1) : u, pen);
        arrow(ctx, far, outside ? mul(u, 1) : mul(u, -1), pen);
        if (!outside) {
            line(ctx, far, near, pen);
        }
    } else {
        line(ctx, outside ? q : c, outside ? near : near, pen);
        if (!outside) {
            line(ctx, c, near, pen);
        }
        arrow(ctx, near, outside ? mul(u, -1) : u, pen);
    }
    if (outside) {
        line(ctx, q, shoulderEnd, pen);
        dimensionLabel(ctx, mid(q, shoulderEnd), 0, label, pen);
    } else {
        const angle = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
        dimensionLabel(ctx, q, angle, label, pen);
    }
}

function drawAngle(ctx: Ctx, dim: DimensionAnnotation, refs: DimRef[], toSheet: ToSheet, value: number | null, pen: Pen): void {
    const rays = angleRays(refs, dim.at);
    if (!rays) {
        return;
    }
    const o = toSheet(rays.o);
    const q = toSheet(dim.at);
    const r = Math.max(2, dist(o, q));
    const s = Math.atan2(rays.u0[1], rays.u0[0]);
    const e = Math.atan2(rays.u1[1], rays.u1[0]);
    const e1 = s + wrap(e - s);
    arc(ctx, o, r, s, e1, pen);
    const p0 = add(o, mul(rays.u0, r));
    const p1 = add(o, mul(rays.u1, r));
    arrow(ctx, p0, perp(rays.u0).map((v) => -v) as P2, pen);
    arrow(ctx, p1, perp(rays.u1), pen);
    // Extension lines from the lines' nearest ends out to the arc.
    for (const [ref, u] of [[refs[0], rays.u0], [refs[1], rays.u1]] as const) {
        if (ref.kind !== 'line') continue;
        const ends = [toSheet(ref.a), toSheet(ref.b)].map((p) => dot(sub(p, o), u));
        const reach = Math.max(...ends);
        if (reach < r - 1) {
            line(ctx, add(o, mul(u, Math.max(reach + 1, 0))), add(o, mul(u, r + 2)), pen);
        }
    }
    const label = dimensionText(ctx.drawing, dim, value);
    const midA = s + wrap(e - s) / 2;
    const at = add(o, mul([Math.cos(midA), Math.sin(midA)], r));
    dimensionLabel(ctx, at, (midA * 180) / Math.PI - 90, label, pen);
}

function drawNote(ctx: Ctx, note: NoteAnnotation, toSheet: ToSheet): void {
    const h = note.height ?? ctx.drawing.options.textHeight;
    const lines = (note.uppercase ? note.text.toUpperCase() : note.text).split('\n');
    const at = toSheet(note.at);
    const angle = note.angle ?? 0;
    const r = (angle * Math.PI) / 180;
    const u: P2 = [Math.cos(r), Math.sin(r)];
    const up: P2 = [-u[1], u[0]];
    const align = note.align ?? 'left';
    const widths = lines.map((l) => textWidth(l, h, note.bold));
    const w = Math.max(0, ...widths);
    const step = h * 1.5;
    const totalH = h * CAP_HEIGHT + step * (lines.length - 1);
    // `at` is the top left (left), top middle (center) or top right (right) of the text block.
    const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
    lines.forEach((l, i) => {
        const base = add(at, mul(up, -(h * CAP_HEIGHT) - i * step));
        text(ctx, base, l, h, anchor, 'note', angle, note.bold);
    });
    const left = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
    const pad = 1;
    const corner = (x: number, y: number): P2 => add(add(at, mul(u, x)), mul(up, y));
    const box: P2[] = [corner(left - pad, pad), corner(left + w + pad, pad), corner(left + w + pad, -totalH - pad), corner(left - pad, -totalH - pad)];
    if (note.border === 'box') {
        poly(ctx, box, 'note', true);
    } else if (note.border === 'circle') {
        const centre = corner(left + w / 2, -totalH / 2);
        circle(ctx, centre, Math.hypot(w / 2 + pad, totalH / 2 + pad), 'note');
    }
    if (note.leader) {
        const tip = toSheet(note.leader);
        // The leader leaves from the nearer side of the text block, at the first line's middle height.
        const leftEnd = corner(left - pad, -(h * CAP_HEIGHT) / 2);
        const rightEnd = corner(left + w + pad, -(h * CAP_HEIGHT) / 2);
        const from = dist(leftEnd, tip) <= dist(rightEnd, tip) ? leftEnd : rightEnd;
        line(ctx, from, tip, 'note');
        arrow(ctx, tip, sub(tip, from), 'note');
    }
}

function drawCenterMark(ctx: Ctx, mark: CenterMarkAnnotation, toSheet: ToSheet, scale: number): void {
    const c = toSheet(mark.centre);
    const r = mark.radius * scale;
    const size = mark.size ?? 2.5;
    line(ctx, [c[0] - size, c[1]], [c[0] + size, c[1]], 'thin');
    line(ctx, [c[0], c[1] - size], [c[0], c[1] + size], 'thin');
    if (mark.extended) {
        const gap = 1;
        const reach = r + 3;
        if (reach > size + gap) {
            const pen: Pen = mark.font === false ? 'thin' : 'center';
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                line(ctx, [c[0] + dx * (size + gap), c[1] + dy * (size + gap)], [c[0] + dx * reach, c[1] + dy * reach], pen);
            }
        }
    }
}

function drawCenterline(ctx: Ctx, cl: CenterlineAnnotation, toSheet: ToSheet): void {
    const [a0, a1] = cl.a.map(toSheet);
    let [b0, b1] = cl.b.map(toSheet);
    if (dist(a0, b0) + dist(a1, b1) > dist(a0, b1) + dist(a1, b0)) {
        [b0, b1] = [b1, b0];
    }
    const m0 = mid(a0, b0);
    const m1 = mid(a1, b1);
    const u = norm(sub(m1, m0));
    line(ctx, sub(m0, mul(u, 3)), add(m1, mul(u, 3)), 'center');
}

/** A geometric characteristic symbol in a box of size `s` with its lower left at `p`. */
function gtolGlyph(ctx: Ctx, symbol: GtolSymbol, p: P2, s: number): void {
    const c: P2 = [p[0] + s / 2, p[1] + s / 2];
    const k = s * 0.32;
    const pen: Pen = 'note';
    switch (symbol) {
        case 'straightness': line(ctx, [c[0] - k, c[1]], [c[0] + k, c[1]], pen); break;
        case 'flatness': poly(ctx, [[c[0] - k, c[1] - k * 0.45], [c[0] + k * 0.6, c[1] - k * 0.45], [c[0] + k, c[1] + k * 0.45], [c[0] - k * 0.6, c[1] + k * 0.45]], pen, true); break;
        case 'circularity': circle(ctx, c, k * 0.8, pen); break;
        case 'cylindricity':
            circle(ctx, c, k * 0.65, pen);
            line(ctx, [c[0] - k * 0.95, c[1] - k], [c[0] - k * 0.35, c[1] + k], pen);
            line(ctx, [c[0] + k * 0.35, c[1] - k], [c[0] + k * 0.95, c[1] + k], pen);
            break;
        case 'profileLine': arc(ctx, [c[0], c[1] - k * 0.5], k, 0, Math.PI, pen); break;
        case 'profileSurface':
            arc(ctx, [c[0], c[1] - k * 0.5], k, 0, Math.PI, pen);
            line(ctx, [c[0] - k, c[1] - k * 0.5], [c[0] + k, c[1] - k * 0.5], pen);
            break;
        case 'parallel':
            line(ctx, [c[0] - k * 0.8, c[1] - k], [c[0] - k * 0.1, c[1] + k], pen);
            line(ctx, [c[0] + k * 0.1, c[1] - k], [c[0] + k * 0.8, c[1] + k], pen);
            break;
        case 'perpendicular':
            line(ctx, [c[0] - k, c[1] - k], [c[0] + k, c[1] - k], pen);
            line(ctx, [c[0], c[1] - k], [c[0], c[1] + k], pen);
            break;
        case 'angularity':
            line(ctx, [c[0] - k, c[1] - k], [c[0] + k, c[1] - k], pen);
            line(ctx, [c[0] - k, c[1] - k], [c[0] + k * 0.7, c[1] + k * 0.6], pen);
            break;
        case 'position':
            circle(ctx, c, k * 0.6, pen);
            line(ctx, [c[0] - k, c[1]], [c[0] + k, c[1]], pen);
            line(ctx, [c[0], c[1] - k], [c[0], c[1] + k], pen);
            break;
        case 'concentricity':
            circle(ctx, c, k * 0.4, pen);
            circle(ctx, c, k * 0.85, pen);
            break;
        case 'symmetry':
            line(ctx, [c[0] - k, c[1]], [c[0] + k, c[1]], pen);
            line(ctx, [c[0] - k * 0.6, c[1] + k * 0.5], [c[0] + k * 0.6, c[1] + k * 0.5], pen);
            line(ctx, [c[0] - k * 0.6, c[1] - k * 0.5], [c[0] + k * 0.6, c[1] - k * 0.5], pen);
            break;
        case 'circularRunout': {
            const a: P2 = [c[0] - k * 0.6, c[1] - k];
            const b: P2 = [c[0] + k * 0.6, c[1] + k];
            line(ctx, a, b, pen);
            arrow(ctx, b, sub(b, a), pen);
            break;
        }
        case 'totalRunout': {
            for (const dx of [-0.5, 0.3]) {
                const a: P2 = [c[0] + k * dx - k * 0.3, c[1] - k * 0.6];
                const b: P2 = [c[0] + k * dx + k * 0.5, c[1] + k];
                line(ctx, a, b, pen);
                arrow(ctx, b, sub(b, a), pen);
            }
            line(ctx, [c[0] - k * 1.1, c[1] - k * 0.6], [c[0] + k * 0.6, c[1] - k * 0.6], pen);
            break;
        }
    }
}

/** A material condition modifier: a letter in a circle. Returns its width. */
function modifier(ctx: Ctx, m: MaterialCondition, at: P2, h: number): number {
    if (m === 'none') {
        return 0;
    }
    const r = h * 0.55;
    const c: P2 = [at[0] + r, at[1] + (h * CAP_HEIGHT) / 2];
    circle(ctx, c, r, 'note');
    text(ctx, [c[0], at[1] + (h * CAP_HEIGHT * 0.15)], m, h * 0.7, 'middle', 'note');
    return 2 * r;
}

/** Frame width of a feature control frame's tolerance or datum cell content. */
function cellWidth(textValue: string, m: MaterialCondition, h: number, diameter = false): number {
    return textWidth(`${diameter ? 'Ø' : ''}${textValue}`, h) + (m !== 'none' ? h * 1.1 + 0.6 : 0);
}

function drawGtol(ctx: Ctx, g: GtolAnnotation, toSheet: ToSheet): void {
    const h = ctx.drawing.options.textHeight;
    const H = h * 2;
    const pad = h * 0.4;
    const at = toSheet(g.at);
    const cells: { w: number; draw: (x: number) => void }[] = [];
    cells.push({ w: H, draw: (x) => gtolGlyph(ctx, g.symbol, [x, at[1]], H) });
    const tolW = cellWidth(g.tolerance, g.material, h, g.diameter) + 2 * pad;
    cells.push({
        w: tolW,
        draw: (x) => {
            const base: P2 = [x + pad, at[1] + (H - h * CAP_HEIGHT) / 2];
            const t = `${g.diameter ? 'Ø' : ''}${g.tolerance}`;
            text(ctx, base, t, h, 'start', 'note');
            modifier(ctx, g.material, [base[0] + textWidth(t, h) + 0.6, base[1]], h);
        },
    });
    for (const d of g.datums.filter((x) => x.label)) {
        const w = cellWidth(d.label, d.material, h) + 2 * pad;
        cells.push({
            w,
            draw: (x) => {
                const base: P2 = [x + pad, at[1] + (H - h * CAP_HEIGHT) / 2];
                text(ctx, base, d.label, h, 'start', 'note');
                modifier(ctx, d.material, [base[0] + textWidth(d.label, h) + 0.6, base[1]], h);
            },
        });
    }
    let x = at[0];
    for (const cell of cells) {
        poly(ctx, [[x, at[1]], [x + cell.w, at[1]], [x + cell.w, at[1] + H], [x, at[1] + H]], 'note', true);
        cell.draw(x);
        x += cell.w;
    }
    if (g.leader) {
        const tip = toSheet(g.leader);
        const leftMid: P2 = [at[0], at[1] + H / 2];
        const rightMid: P2 = [x, at[1] + H / 2];
        const from = dist(leftMid, tip) <= dist(rightMid, tip) ? leftMid : rightMid;
        line(ctx, from, tip, 'note');
        arrow(ctx, tip, sub(tip, from), 'note');
    }
}

function drawDatum(ctx: Ctx, d: DatumAnnotation, toSheet: ToSheet): void {
    const h = ctx.drawing.options.textHeight;
    const s = h * 2;
    const at = toSheet(d.at);
    const tip = toSheet(d.attach);
    const box: P2[] = [[at[0] - s / 2, at[1] - s / 2], [at[0] + s / 2, at[1] - s / 2], [at[0] + s / 2, at[1] + s / 2], [at[0] - s / 2, at[1] + s / 2]];
    poly(ctx, box, 'note', true);
    text(ctx, [at[0], at[1] - (h * CAP_HEIGHT) / 2], d.label, h, 'middle', 'note');
    const u = norm(sub(at, tip));
    if (len(sub(at, tip)) < 1e-9) {
        return;
    }
    // The line leaves the box's side facing the triangle.
    const exit = Math.abs(u[0]) > Math.abs(u[1])
        ? add(at, [u[0] > 0 ? -s / 2 : s / 2, 0])
        : add(at, [0, u[1] > 0 ? -s / 2 : s / 2]);
    const n = perp(u);
    const th = h * 0.9;
    const apex = add(tip, mul(u, th));
    line(ctx, apex, exit, 'note');
    const tri: P2[] = [add(tip, mul(n, th * 0.6)), sub(tip, mul(n, th * 0.6)), apex];
    if (d.filled === false) {
        poly(ctx, tri, 'note', true);
    } else {
        fill(ctx, [tri], 'note');
    }
}

function drawSurfaceFinish(ctx: Ctx, sf: SurfaceFinishAnnotation, toSheet: ToSheet): void {
    const h = ctx.drawing.options.textHeight;
    const p = toSheet(sf.at);
    const a = ((sf.angle ?? 0) * Math.PI) / 180;
    const rot = (v: P2): P2 => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
    const at = (v: P2): P2 => add(p, rot(v));
    const short = h * 1.4;
    const long = h * 3;
    const sin60 = Math.sin(Math.PI / 3);
    const sEnd: P2 = [-0.5 * short, sin60 * short];
    const lEnd: P2 = [0.5 * long, sin60 * long];
    line(ctx, at([0, 0]), at(sEnd), 'note');
    line(ctx, at([0, 0]), at(lEnd), 'note');
    if (sf.symbol === 'required') {
        line(ctx, at(sEnd), at([0.5 * short, sin60 * short]), 'note');
    } else if (sf.symbol === 'prohibited') {
        const y = short * 0.6;
        circle(ctx, at([0, y]), y * 0.5, 'note');
    }
    const extW = Math.max(textWidth(sf.roughness, h), textWidth(sf.method ?? '', h), h * 2) + 1;
    if (sf.roughness || sf.method) {
        line(ctx, at(lEnd), at([lEnd[0] + extW, lEnd[1]]), 'note');
    }
    const deg = sf.angle ? sf.angle : 0;
    if (sf.roughness) {
        text(ctx, at([lEnd[0] + 0.5, lEnd[1] - h * 1.3]), sf.roughness, h, 'start', 'note', deg);
    }
    if (sf.method) {
        text(ctx, at([lEnd[0] + 0.5, lEnd[1] + 0.8]), sf.method, h, 'start', 'note', deg);
    }
    if (sf.lay && sf.lay !== 'none') {
        text(ctx, at([short * 0.5 + 0.8, 0.2]), sf.lay, h, 'start', 'note', deg);
    }
    if (sf.allAround) {
        circle(ctx, at(lEnd), h * 0.4, 'note');
    }
    if (sf.leader) {
        const tip = toSheet(sf.leader);
        line(ctx, p, tip, 'note');
        arrow(ctx, tip, sub(tip, p), 'note');
    }
}

// ---- The sheet ---------------------------------------------------------------------------------------------

/** Lays out one sheet of a drawing. */
export function composeSheet(drawing: Drawing, sheet: DrawingSheet, cc: ComposeContext): ComposedSheet {
    const ctx: Ctx = { out: [], drawing };
    if (sheet.showFormat) {
        ctx.owner = 'format';
        sheetFormat(ctx, sheet, cc);
    }
    const placed = placeViews(sheet, cc.geometry);
    for (const view of sheet.views) {
        const at = placed.get(view.id)!;
        ctx.owner = view.id;
        const g = cc.geometry(view);
        if (g && !g.error) {
            drawViewEdges(ctx, sheet, view, g, at);
        }
        if (view.kind === 'detail' && view.outline === 'full') {
            circle(ctx, add(at.origin, mul(view.centre, at.scale)), view.radius * at.scale, 'thin');
        }
        drawViewLabel(ctx, sheet, view, at);
    }
    // Cutting lines and detail circles on the parents.
    for (const view of sheet.views) {
        if (view.kind !== 'section' && view.kind !== 'detail') {
            continue;
        }
        const parent = placed.get(view.parent);
        if (!parent) {
            continue;
        }
        ctx.owner = view.id;
        if (view.kind === 'section') {
            drawCuttingLine(ctx, view, parent);
        } else {
            drawDetailCircle(ctx, view, parent, placed.get(view.id));
        }
    }
    const dangling: string[] = [];
    for (const a of sheet.annotations) {
        ctx.owner = a.id;
        const viewId = 'view' in a ? a.view : undefined;
        const view = viewId ? findView(sheet, viewId) : undefined;
        const at = viewId ? placed.get(viewId) : undefined;
        if (viewId && (!view || !at)) {
            continue;
        }
        const toSheet: ToSheet = at ? (p) => add(at.origin, mul(p, at.scale)) : (p) => p;
        const scale = at?.scale ?? 1;
        drawAnnotation(ctx, a, view, toSheet, scale, cc, dangling);
    }
    return { width: sheet.width, height: sheet.height, prims: ctx.out, views: [...placed.values()], dangling };
}

function drawAnnotation(
    ctx: Ctx, a: Annotation, view: DrawingView | undefined, toSheet: ToSheet, scale: number, cc: ComposeContext, dangling: string[],
): void {
    switch (a.type) {
        case 'dimension': {
            const g = view ? cc.geometry(view) : null;
            const found = a.refs.map((r) => resolveRef(r, g));
            const lost = found.some((r) => r === null);
            if (lost) {
                dangling.push(a.id);
            }
            const refs = found.map((r, i) => r ?? a.refs[i]);
            const value = dimensionValue(a, refs, view?.dimensionType === 'true');
            const pen: Pen = lost ? 'dangling' : 'dim';
            if (a.kind === 'linear') drawLinear(ctx, a, refs, toSheet, value, pen);
            else if (a.kind === 'angle') drawAngle(ctx, a, refs, toSheet, value, pen);
            else drawCircular(ctx, a, refs, toSheet, scale, value, pen);
            break;
        }
        case 'note': drawNote(ctx, a, toSheet); break;
        case 'centerMark': drawCenterMark(ctx, a, toSheet, scale); break;
        case 'centerline': drawCenterline(ctx, a, toSheet); break;
        case 'gtol': drawGtol(ctx, a, toSheet); break;
        case 'datum': drawDatum(ctx, a, toSheet); break;
        case 'surfaceFinish': drawSurfaceFinish(ctx, a, toSheet); break;
    }
}

/** Center marks for every full circle seen face on in a view's geometry (Auto insert, For all holes). */
export function autoCenterMarks(g: ViewGeometry, viewId: string, makeId: () => string): CenterMarkAnnotation[] {
    const out: CenterMarkAnnotation[] = [];
    for (const c of g.circles) {
        if (!c.full) {
            continue;
        }
        // One mark per centre (a hole's two ends project onto each other).
        if (out.some((m) => dist(m.centre, c.c) < 1e-6)) {
            const same = out.find((m) => dist(m.centre, c.c) < 1e-6)!;
            same.radius = Math.max(same.radius, c.r);
            continue;
        }
        out.push({ id: makeId(), type: 'centerMark', view: viewId, centre: c.c, radius: c.r, extended: true });
    }
    return out;
}

/** The value text of a dimension as shown (for the dimension form and the assistant). */
export function dimensionShownText(drawing: Drawing, sheet: DrawingSheet, dim: DimensionAnnotation, geometry: (view: DrawingView) => ViewGeometry | null): string {
    const view = findView(sheet, dim.view);
    const g = view ? geometry(view) : null;
    const refs = dim.refs.map((r) => resolveRef(r, g) ?? r);
    const label = dimensionText(drawing, dim, dimensionValue(dim, refs, view?.dimensionType === 'true'));
    return [label.main, label.plus, label.minus].filter(Boolean).join(' ');
}
