// 2D drawings (SolidWorks drawings, docs/SOLIDWORKS_REFERENCE.md part F): sheets with a sheet format and title
// block, drawing views of a part or the assembly (model, projected, section and detail views) and annotations
// (dimensions, notes, center marks, centerlines, geometric tolerances, datum features, surface finish symbols).
// The kernel projects each view with hidden-line removal; drawingCompose.ts lays a sheet out as plain lines and text
// that the browser draws and the PDF, DXF and SVG writers write.

import type { Vec3 } from './index';

export type P2 = [number, number];

/** Paper: sheet mm, y up, origin at the sheet's lower left corner. View coordinates: model mm in the view's plane. */

export type SheetSizeId = 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A' | 'B' | 'C' | 'D' | 'E' | 'custom';

/** Standard sheet sizes, landscape, in mm (ISO 216 and ANSI Y14.1). */
export const SHEET_SIZES: Record<Exclude<SheetSizeId, 'custom'>, { width: number; height: number; label: string }> = {
    A0: { width: 1189, height: 841, label: 'A0 (ISO) 1189 × 841 mm' },
    A1: { width: 841, height: 594, label: 'A1 (ISO) 841 × 594 mm' },
    A2: { width: 594, height: 420, label: 'A2 (ISO) 594 × 420 mm' },
    A3: { width: 420, height: 297, label: 'A3 (ISO) 420 × 297 mm' },
    A4: { width: 297, height: 210, label: 'A4 (ISO) 297 × 210 mm' },
    A: { width: 279.4, height: 215.9, label: 'A (ANSI) 11 × 8.5 in' },
    B: { width: 431.8, height: 279.4, label: 'B (ANSI) 17 × 11 in' },
    C: { width: 558.8, height: 431.8, label: 'C (ANSI) 22 × 17 in' },
    D: { width: 863.6, height: 558.8, label: 'D (ANSI) 34 × 22 in' },
    E: { width: 1117.6, height: 863.6, label: 'E (ANSI) 44 × 34 in' },
};

export type DrawingOrientation = 'front' | 'back' | 'top' | 'bottom' | 'left' | 'right' | 'isometric' | 'dimetric' | 'trimetric';

export const ORIENTATIONS: DrawingOrientation[] = ['front', 'top', 'right', 'left', 'bottom', 'back', 'isometric', 'dimetric', 'trimetric'];

/** Display style of a view (SolidWorks: Wireframe, Hidden Lines Visible, Hidden Lines Removed). */
export type DisplayStyle = 'wireframe' | 'hiddenVisible' | 'hiddenRemoved';

/** Tangent edges (Drawing View Properties): shown as visible lines, shown in their own thin font, or left out. */
export type TangentEdges = 'visible' | 'withFont' | 'removed';

export interface ViewScale {
    /** sheet: the sheet's scale; parent: the parent view's (derived views); custom: `custom` as [a, b] for a:b. */
    mode: 'sheet' | 'parent' | 'custom';
    custom?: [number, number];
}

export interface ViewDisplay {
    /** Derived views: use the parent's style and tangent edges. */
    useParent?: boolean;
    style: DisplayStyle;
    tangent: TangentEdges;
    /**
     * Hidden-line quality: high is exact (lines and arcs exact), draft works on the model's mesh (much faster on
     * threads, sweeps and spline faces, edges as polylines); auto (default) chooses draft for such models.
     */
    quality?: HlrQuality;
}

export type HlrQuality = 'auto' | 'high' | 'draft';

export type HatchPattern = 'ansi31' | 'ansi32' | 'ansi37' | 'solid';

export interface HatchStyle {
    pattern: HatchPattern;
    /** Pattern scale: 1 is 2.5 mm between lines on the sheet. */
    scale: number;
    /** Degrees added to the pattern's own 45°. */
    angle: number;
}

interface ViewCommon {
    id: string;
    /** Drawing View1, Section View A-A, Detail View B (2 : 1)... */
    name: string;
    /** Where the view's middle is on the sheet (sheet mm). Aligned views keep only the part along their alignment. */
    at: P2;
    scale: ViewScale;
    display: ViewDisplay;
    /** projected: lengths in the view's plane; true: model lengths (isometric views). */
    dimensionType: 'projected' | 'true';
    /** The view's label under it (section and detail views: on by default). */
    showLabel: boolean;
    /** Derived views stay in line with their parent unless the alignment is broken. */
    aligned?: boolean;
    /** The view cannot be dragged. */
    locked?: boolean;
}

export interface ModelView extends ViewCommon {
    kind: 'model';
    /** A part's id, or ASSEMBLY for every shown part as placed. */
    source: string;
    orientation: DrawingOrientation;
}

export interface ProjectedView extends ViewCommon {
    kind: 'projected';
    parent: string;
    /** Side of the parent the view is placed on: x and y each -1, 0 or 1 (both non-zero: a diagonal, pictorial view). */
    direction: [number, number];
}

export interface SectionView extends ViewCommon {
    kind: 'section';
    parent: string;
    /** Letter on the cutting line and in the label (A gives SECTION A-A). */
    label: string;
    /** The cutting line in the parent view's coordinates. */
    line: [P2, P2];
    /** Which way the arrows point (the direction of sight): false is the line direction turned 90° counter-clockwise. */
    flip: boolean;
    /** Partial section: only as far as the cutting line goes. */
    partial: boolean;
    /** Slice section: only the cut faces. */
    slice: boolean;
    /** Section depth in mm beyond the cutting plane; null: the whole model behind it. */
    depth: number | null;
    hatch: HatchStyle;
    /** Emphasize outline: the cut faces' outline drawn heavier. */
    emphasize: boolean;
}

export type DetailStyle = 'perStandard' | 'broken' | 'withLeader' | 'noLeader' | 'connected';

export interface DetailView extends ViewCommon {
    kind: 'detail';
    parent: string;
    label: string;
    /** The detail circle in the parent view's coordinates. */
    centre: P2;
    radius: number;
    style: DetailStyle;
    /** Full outline: the circle drawn round the detail view; none: no outline. */
    outline: 'full' | 'none';
}

export type DrawingView = ModelView | ProjectedView | SectionView | DetailView;

/** Model view source meaning every shown part of the assembly, placed. */
export const ASSEMBLY = '*assembly';

// ---- Annotations ----------------------------------------------------------------------------------------------

/** What a dimension measures, picked in a view (view coordinates). `m` is the model point where known (true lengths). */
export type DimRef =
    | { kind: 'point'; p: P2; m?: Vec3 }
    | { kind: 'line'; a: P2; b: P2; ma?: Vec3; mb?: Vec3 }
    | { kind: 'circle'; c: P2; r: number };

export type ToleranceType = 'none' | 'basic' | 'bilateral' | 'symmetric' | 'limit' | 'min' | 'max';

export interface DimTolerance {
    type: ToleranceType;
    /** Upper deviation (bilateral, limit) or the ± value (symmetric). */
    plus: number;
    /** Lower deviation, a positive number below the value (bilateral, limit). */
    minus: number;
}

export interface DimensionAnnotation {
    id: string;
    type: 'dimension';
    view: string;
    kind: 'linear' | 'diameter' | 'radius' | 'angle';
    /** linear: two points, a line, or two lines (parallel: the distance); diameter, radius: a circle; angle: two lines. */
    refs: DimRef[];
    /** Linear dimensions: horizontal or vertical on the sheet, or parallel to the measured points. */
    orient?: 'horizontal' | 'vertical' | 'aligned';
    /** Where the text is, in view coordinates. */
    at: P2;
    /** Decimals; null: the drawing's. */
    precision?: number | null;
    tolerance?: DimTolerance;
    prefix?: string;
    suffix?: string;
    /** Text shown in place of the measured value. */
    override?: string | null;
    /** Parentheses round the value (reference dimension); null: the drawing's choice. */
    parentheses?: boolean | null;
}

export interface NoteAnnotation {
    id: string;
    type: 'note';
    /** Attached to a view (coordinates in that view, moving with it) or to the sheet (sheet mm). */
    view?: string;
    at: P2;
    text: string;
    /** Text height in mm on the sheet; unset: the drawing's. */
    height?: number;
    /** Point the leader arrow touches (same coordinates as `at`). */
    leader?: P2 | null;
    /** Degrees counter-clockwise. */
    angle?: number;
    border?: 'none' | 'box' | 'circle';
    align?: 'left' | 'center' | 'right';
    bold?: boolean;
    uppercase?: boolean;
}

export interface CenterMarkAnnotation {
    id: string;
    type: 'centerMark';
    view: string;
    centre: P2;
    radius: number;
    /** Mark size in sheet mm: the length from the centre to an end of the mark. */
    size?: number;
    /** Extended lines: the centerlines run past the circle. */
    extended: boolean;
    /** Centerline font on the extended lines. */
    font?: boolean;
}

export interface CenterlineAnnotation {
    id: string;
    type: 'centerline';
    view: string;
    /** Two edges (view coordinates): the centerline runs midway between them. */
    a: [P2, P2];
    b: [P2, P2];
}

export type GtolSymbol =
    | 'straightness' | 'flatness' | 'circularity' | 'cylindricity' | 'profileLine' | 'profileSurface'
    | 'parallel' | 'perpendicular' | 'angularity' | 'position' | 'concentricity' | 'symmetry'
    | 'circularRunout' | 'totalRunout';

export const GTOL_SYMBOLS: GtolSymbol[] = [
    'straightness', 'flatness', 'circularity', 'cylindricity', 'profileLine', 'profileSurface', 'parallel',
    'perpendicular', 'angularity', 'circularRunout', 'totalRunout', 'position', 'concentricity', 'symmetry',
];

export type MaterialCondition = 'none' | 'M' | 'L' | 'S' | 'F' | 'P' | 'T' | 'U';

export interface GtolAnnotation {
    id: string;
    type: 'gtol';
    view?: string;
    at: P2;
    leader?: P2 | null;
    symbol: GtolSymbol;
    /** Ø before the tolerance value. */
    diameter: boolean;
    tolerance: string;
    material: MaterialCondition;
    /** Primary, secondary and tertiary datums. */
    datums: { label: string; material: MaterialCondition }[];
}

export interface DatumAnnotation {
    id: string;
    type: 'datum';
    view?: string;
    /** Where the label box is. */
    at: P2;
    /** Where the triangle sits on the feature. */
    attach: P2;
    label: string;
    /** Filled (default) or empty triangle. */
    filled?: boolean;
}

export type SurfaceFinishSymbol = 'basic' | 'required' | 'prohibited';

export interface SurfaceFinishAnnotation {
    id: string;
    type: 'surfaceFinish';
    view?: string;
    /** Where the symbol's point is (on the surface, or at the end of the leader). */
    at: P2;
    leader?: P2 | null;
    symbol: SurfaceFinishSymbol;
    /** Roughness, e.g. Ra 1.6. */
    roughness: string;
    /** Production method or treatment, written over the extension. */
    method?: string;
    /** Lay direction symbol. */
    lay?: 'none' | '=' | '⊥' | 'X' | 'M' | 'C' | 'R' | 'P';
    /** All around: a circle at the corner. */
    allAround?: boolean;
    /** Degrees counter-clockwise (0, 90, 180, 270). */
    angle?: number;
}

export type Annotation =
    | DimensionAnnotation | NoteAnnotation | CenterMarkAnnotation | CenterlineAnnotation
    | GtolAnnotation | DatumAnnotation | SurfaceFinishAnnotation;

// ---- Sheets and the drawing -----------------------------------------------------------------------------------

export interface DrawingSheet {
    id: string;
    /** Sheet1, Sheet2... */
    name: string;
    size: SheetSizeId;
    /** mm, as laid on the table (landscape for standard sizes unless portrait). */
    width: number;
    height: number;
    portrait?: boolean;
    /** Sheet scale a:b. */
    scale: [number, number];
    projection: 'first' | 'third';
    /** Letter for the next section or detail view. */
    nextViewLabel: string;
    /** Letter for the next datum feature symbol. */
    nextDatumLabel: string;
    /** Display sheet format: border, zones and title block. */
    showFormat: boolean;
    /** Zone lines and labels in the border, every 50 mm from the centre (SolidWorks' default distribution). */
    zones: boolean;
    views: DrawingView[];
    annotations: Annotation[];
}

/** Title block fields; an empty one takes its value from the drawing (title, material, scale, sheet, date). */
export interface TitleBlock {
    title?: string;
    number?: string;
    material?: string;
    weight?: string;
    finish?: string;
    drawnBy?: string;
    checkedBy?: string;
    approvedBy?: string;
    date?: string;
    revision?: string;
    company?: string;
    /** General tolerance note, e.g. ISO 2768-m. */
    tolerance?: string;
}

export interface DrawingOptions {
    /** Decimals of dimensions. */
    precision: number;
    /** Decimals of angles. */
    anglePrecision: number;
    /** Text height of dimensions and notes, sheet mm. */
    textHeight: number;
    /** Arrow length, sheet mm. */
    arrowSize: number;
    /** Every dimension in a drawing is a reference one: parentheses round each (off: plain values). */
    parentheses: boolean;
    /** Remove trailing zeros (12.50 as 12.5). */
    trimZeros: boolean;
    /** Center marks on every circle seen face on when a view is made. */
    autoCenterMarks: boolean;
    /** Centerlines on cylinders seen from the side when a view is made. */
    autoCenterlines: boolean;
}

export interface Drawing {
    id: string;
    /** Draw1, Draw2... */
    name: string;
    sheets: DrawingSheet[];
    titleBlock: TitleBlock;
    options: DrawingOptions;
    /** When the drawing was made (YYYY-MM-DD): the title block's default date. */
    created: string;
}

export const DEFAULT_DRAWING_OPTIONS: DrawingOptions = {
    precision: 2,
    anglePrecision: 1,
    textHeight: 3.5,
    arrowSize: 3,
    parentheses: false,
    trimZeros: false,
    autoCenterMarks: true,
    autoCenterlines: false,
};

export const DEFAULT_HATCH: HatchStyle = { pattern: 'ansi31', scale: 1, angle: 0 };

// ---- Helpers ------------------------------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const unit = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};
const clean3 = (a: Vec3): Vec3 => a.map((v) => (Math.abs(v) < 1e-12 ? 0 : v)) as Vec3;

/**
 * A view's frame in the model (Y up, as the app's parts): `d` points from the model at the viewer, `x` right and `y`
 * up on the paper. View coordinates of a model point p are (p·x, p·y).
 */
export interface ViewFrame {
    d: Vec3;
    x: Vec3;
    y: Vec3;
}

function frameFrom(d: Vec3, up: Vec3): ViewFrame {
    const n = unit(d);
    const y = unit(sub(up, scale3(n, dot(up, n))));
    return { d: clean3(n), x: clean3(cross(y, n)), y: clean3(y) };
}

/** Viewing direction from azimuth (from +Z towards +X) and elevation, in degrees. */
function pictorial(azimuth: number, elevation: number): ViewFrame {
    const a = (azimuth * Math.PI) / 180;
    const e = (elevation * Math.PI) / 180;
    return frameFrom([Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], [0, 1, 0]);
}

/** Frames of the named orientations: the part's Front (+Z), Top (+Y) and Right (+X) as in its Front/Top/Right planes. */
export function orientationFrame(orientation: DrawingOrientation): ViewFrame {
    switch (orientation) {
        case 'front': return frameFrom([0, 0, 1], [0, 1, 0]);
        case 'back': return frameFrom([0, 0, -1], [0, 1, 0]);
        case 'top': return frameFrom([0, 1, 0], [0, 0, -1]);
        case 'bottom': return frameFrom([0, -1, 0], [0, 0, 1]);
        case 'right': return frameFrom([1, 0, 0], [0, 1, 0]);
        case 'left': return frameFrom([-1, 0, 0], [0, 1, 0]);
        case 'isometric': return pictorial(45, (Math.atan(1 / Math.SQRT2) * 180) / Math.PI);
        // Two axes equally foreshortened.
        case 'dimetric': return pictorial(45, 20.705);
        // All three foreshortened differently.
        case 'trimetric': return pictorial(30, 25);
    }
}

/** A direction in a view's plane (view coordinates) as a model direction. */
export function viewToModel(frame: ViewFrame, v: P2): Vec3 {
    return add3(scale3(frame.x, v[0]), scale3(frame.y, v[1]));
}

/** A model point in a view's coordinates. */
export function modelToView(frame: ViewFrame, p: Vec3): P2 {
    return [dot(p, frame.x), dot(p, frame.y)];
}

/**
 * The frame of a view placed on side `s` (a unit direction in the parent's paper plane) of a parent with frame `f`:
 * third angle shows the side of the model facing `s`, first angle the opposite side. The paper axis across `s`
 * stays, so the two views line up along it.
 */
export function sideFrame(f: ViewFrame, s: P2, projection: 'first' | 'third'): ViewFrame {
    const len = Math.hypot(s[0], s[1]) || 1;
    const u: P2 = [s[0] / len, s[1] / len];
    const t: P2 = [-u[1], u[0]];
    const s3 = viewToModel(f, u);
    const t3 = viewToModel(f, t);
    const sign = projection === 'third' ? 1 : -1;
    const d = scale3(s3, sign);
    // The old viewing direction becomes the paper direction away from the parent.
    const along = scale3(f.d, -sign);
    const map = (axis: P2): Vec3 => add3(scale3(along, axis[0] * u[0] + axis[1] * u[1]), scale3(t3, axis[0] * t[0] + axis[1] * t[1]));
    return { d: clean3(unit(d)), x: clean3(unit(map([1, 0]))), y: clean3(unit(map([0, 1]))) };
}

/** A projected view's frame: straight sides as sideFrame, diagonals as a pictorial view tilted towards the side. */
export function projectedFrame(f: ViewFrame, direction: [number, number], projection: 'first' | 'third'): ViewFrame {
    const [sx, sy] = direction;
    if (sx && sy) {
        const sign = projection === 'third' ? 1 : -1;
        const d = unit(add3(add3(scale3(f.x, sx * sign), scale3(f.y, sy * sign)), f.d));
        return frameFrom(d, Math.abs(dot(f.y, d)) > 0.99 ? scale3(f.d, -sy) : f.y);
    }
    return sideFrame(f, [sx, sy], projection);
}

/** The direction of sight of a section line (unit, view coordinates): the line turned 90°, or the other way if flipped. */
export function sectionSight(view: Pick<SectionView, 'line' | 'flip'>): P2 {
    const [a, b] = view.line;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    const n: P2 = [-dy / l, dx / l];
    return view.flip ? [-n[0], -n[1]] : n;
}

/**
 * A section view looks along its arrows: its frame is the side view on the side the arrows point away from (the
 * viewer stands behind the cutting plane), so it lines up with the parent along the cutting line.
 */
export function sectionFrame(f: ViewFrame, view: Pick<SectionView, 'line' | 'flip'>): ViewFrame {
    const sight = sectionSight(view);
    return sideFrame(f, [-sight[0], -sight[1]], 'third');
}

export function findView(sheet: DrawingSheet, id: string): DrawingView | undefined {
    return sheet.views.find((v) => v.id === id);
}

/** The model view a view comes from, following parents (null if the chain is broken). */
export function rootView(sheet: DrawingSheet, view: DrawingView): ModelView | null {
    let v: DrawingView | undefined = view;
    for (let i = 0; v && i < 64; i++) {
        if (v.kind === 'model') {
            return v;
        }
        v = findView(sheet, v.parent);
    }
    return null;
}

/** The frame of any view, following its parents. */
export function viewFrame(sheet: DrawingSheet, view: DrawingView, depth = 0): ViewFrame | null {
    if (depth > 64) {
        return null;
    }
    if (view.kind === 'model') {
        return orientationFrame(view.orientation);
    }
    const parent = findView(sheet, view.parent);
    const pf = parent ? viewFrame(sheet, parent, depth + 1) : null;
    if (!pf) {
        return null;
    }
    switch (view.kind) {
        case 'projected': return projectedFrame(pf, view.direction, sheet.projection);
        case 'section': return sectionFrame(pf, view);
        case 'detail': return pf;
    }
}

/** A view's scale as a number (paper mm per model mm). */
export function viewScale(sheet: DrawingSheet, view: DrawingView, depth = 0): number {
    const ratio = (r: [number, number] | undefined) => (r && r[0] > 0 && r[1] > 0 ? r[0] / r[1] : 1);
    if (view.scale.mode === 'custom') {
        return ratio(view.scale.custom);
    }
    if (view.scale.mode === 'parent' && view.kind !== 'model' && depth < 64) {
        const parent = findView(sheet, view.parent);
        if (parent) {
            return viewScale(sheet, parent, depth + 1);
        }
    }
    return ratio(sheet.scale);
}

/** The display style a view uses (derived views may use their parent's). */
export function viewDisplay(sheet: DrawingSheet, view: DrawingView, depth = 0): ViewDisplay {
    if (view.display.useParent && view.kind !== 'model' && depth < 64) {
        const parent = findView(sheet, view.parent);
        if (parent) {
            return viewDisplay(sheet, parent, depth + 1);
        }
    }
    return view.display;
}

/** What the kernel is asked to project for a view; detail views show their parent's projection. */
export interface ViewProjection {
    source: string;
    frame: ViewFrame;
    /** Section: a model point on the cutting plane, the direction of sight, and the line's extent for partial ones. */
    section?: {
        origin: Vec3;
        sight: Vec3;
        /** Along the cutting line from `origin` (model mm), for partial sections. */
        along?: { dir: Vec3; from: number; to: number };
        depth: number | null;
        slice: boolean;
    };
    /** Hidden-line quality (the view's display); left out means auto. */
    quality?: HlrQuality;
}

/** The projection the kernel must make for a view (a detail view's is its parent's). */
export function viewProjection(sheet: DrawingSheet, view: DrawingView, depth = 0): ViewProjection | null {
    if (depth > 64) {
        return null;
    }
    if (view.kind === 'detail') {
        const parent = findView(sheet, view.parent);
        return parent ? viewProjection(sheet, parent, depth + 1) : null;
    }
    const root = rootView(sheet, view);
    const frame = viewFrame(sheet, view);
    if (!root || !frame) {
        return null;
    }
    const q = viewDisplay(sheet, view).quality;
    const quality = q && q !== 'auto' ? { quality: q } : {};
    if (view.kind !== 'section') {
        return { source: root.source, frame, ...quality };
    }
    const parent = findView(sheet, view.parent);
    const pf = parent ? viewFrame(sheet, parent) : null;
    if (!pf) {
        return null;
    }
    const [a, b] = view.line;
    const origin = viewToModel(pf, a);
    const sight = viewToModel(pf, sectionSight(view));
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dir = viewToModel(pf, len ? [(b[0] - a[0]) / len, (b[1] - a[1]) / len] : [1, 0]);
    return {
        source: root.source,
        frame,
        section: {
            origin: clean3(origin),
            sight: clean3(sight),
            ...(view.partial ? { along: { dir: clean3(dir), from: 0, to: len } } : {}),
            depth: view.depth,
            slice: view.slice,
        },
        ...quality,
    };
}

/** Next letter after `label` (A, B... Z, AA, AB...), skipping I, O and Q as drafting standards do. */
export function nextLabel(label: string): string {
    const skip = new Set(['I', 'O', 'Q']);
    const letters = (label || 'A').toUpperCase().split('');
    for (let tries = 0; tries < 30; tries++) {
        let i = letters.length - 1;
        while (i >= 0) {
            if (letters[i] === 'Z') {
                letters[i] = 'A';
                i--;
            } else {
                letters[i] = String.fromCharCode(letters[i].charCodeAt(0) + 1);
                break;
            }
        }
        if (i < 0) {
            letters.unshift('A');
        }
        if (!letters.some((c) => skip.has(c))) {
            return letters.join('');
        }
    }
    return letters.join('');
}

/** Scale as text, 2 : 1. */
export function scaleText(r: [number, number]): string {
    const n = (v: number) => String(Math.round(v * 1000) / 1000);
    return `${n(r[0])} : ${n(r[1])}`;
}

/** A scale as a ratio of small numbers (0.5 as [1, 2], 2.5 as [5, 2]). */
export function ratioOf(scale: number): [number, number] {
    if (scale >= 1) {
        for (const d of [1, 2, 4, 5, 10]) {
            const n = scale * d;
            if (Math.abs(n - Math.round(n)) < 1e-9) {
                return [Math.round(n), d];
            }
        }
        return [Math.round(scale * 100) / 100, 1];
    }
    for (const n of [1, 2, 4, 5, 10]) {
        const d = n / scale;
        if (Math.abs(d - Math.round(d)) < 1e-9) {
            return [n, Math.round(d)];
        }
    }
    return [1, Math.round(100 / scale) / 100];
}

/** Preferred drawing scales (ISO 5455), largest first. */
const PREFERRED = [50, 20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000];

/**
 * The largest preferred scale at which a model `size` (width, height, depth in mm) fits a standard three-view
 * layout on a sheet of `width` × `height` mm (with room for the border, title block and gaps).
 */
export function fittingScale(size: Vec3, width: number, height: number): number {
    const [w, h, d] = size.map((v) => Math.max(v, 1e-3));
    const across = w + d + Math.max(w, d) * 0.9;
    const up = h + d;
    const usableW = width - 60;
    const usableH = height - 90;
    for (const s of PREFERRED) {
        if (across * s * 1.35 <= usableW && up * s * 1.35 <= usableH) {
            return s;
        }
    }
    return PREFERRED[PREFERRED.length - 1];
}

/** A new sheet with the given size (standard sizes landscape unless portrait). */
export function newSheet(index: number, size: SheetSizeId = 'A3', options: Partial<DrawingSheet> = {}): DrawingSheet {
    const std = size === 'custom' ? { width: options.width ?? 420, height: options.height ?? 297 } : SHEET_SIZES[size];
    const portrait = options.portrait ?? false;
    const [w, h] = portrait ? [Math.min(std.width, std.height), Math.max(std.width, std.height)] : [std.width, std.height];
    return {
        id: options.id ?? `sheet${index}`,
        name: options.name ?? `Sheet${index}`,
        size,
        width: w,
        height: h,
        portrait,
        scale: options.scale ?? [1, 1],
        projection: options.projection ?? 'first',
        nextViewLabel: options.nextViewLabel ?? 'A',
        nextDatumLabel: options.nextDatumLabel ?? 'A',
        showFormat: options.showFormat ?? true,
        zones: options.zones ?? true,
        views: options.views ?? [],
        annotations: options.annotations ?? [],
    };
}

/** Sheet size and orientation applied to a sheet (standard sizes landscape unless portrait). */
export function resizeSheet(sheet: DrawingSheet, size: SheetSizeId, portrait: boolean, custom?: { width: number; height: number }): DrawingSheet {
    const std = size === 'custom' ? custom ?? { width: sheet.width, height: sheet.height } : SHEET_SIZES[size];
    const long = Math.max(std.width, std.height);
    const short = Math.min(std.width, std.height);
    const [width, height] = size === 'custom' ? [std.width, std.height] : portrait ? [short, long] : [long, short];
    return { ...sheet, size, portrait, width, height };
}

const VIEW_NAME = /^Drawing View(\d+)$/;

/** The next free "Drawing View<n>" name on any sheet of the drawing. */
export function nextViewName(drawing: Drawing): string {
    let n = 0;
    for (const sheet of drawing.sheets) {
        for (const v of sheet.views) {
            const m = VIEW_NAME.exec(v.name);
            if (m) {
                n = Math.max(n, Number(m[1]));
            }
        }
    }
    return `Drawing View${n + 1}`;
}

/** A fresh id not used by any view or annotation of the drawing. */
export function nextDrawingItemId(drawing: Drawing, prefix: string): string {
    const used = new Set<string>();
    for (const sheet of drawing.sheets) {
        used.add(sheet.id);
        sheet.views.forEach((v) => used.add(v.id));
        sheet.annotations.forEach((a) => used.add(a.id));
    }
    for (let i = 1; ; i++) {
        if (!used.has(`${prefix}${i}`)) {
            return `${prefix}${i}`;
        }
    }
}

/** Views that depend on `id` (its children, their children...), not including it. */
export function dependentViews(sheet: DrawingSheet, id: string): string[] {
    const out: string[] = [];
    const walk = (parent: string) => {
        for (const v of sheet.views) {
            if (v.kind !== 'model' && v.parent === parent && !out.includes(v.id)) {
                out.push(v.id);
                walk(v.id);
            }
        }
    };
    walk(id);
    return out;
}

/** Removes views (with the views derived from them and their annotations). */
export function removeViews(sheet: DrawingSheet, ids: string[]): DrawingSheet {
    const gone = new Set(ids.flatMap((id) => [id, ...dependentViews(sheet, id)]));
    return {
        ...sheet,
        views: sheet.views.filter((v) => !gone.has(v.id)),
        annotations: sheet.annotations.filter((a) => !('view' in a && a.view && gone.has(a.view))),
    };
}

/** The default label of a view, as drawn under it. */
export function viewLabel(sheet: DrawingSheet, view: DrawingView): string[] {
    const scale = scaleText(ratioOf(viewScale(sheet, view)));
    switch (view.kind) {
        case 'section': return [`SECTION ${view.label}-${view.label}`, ...(view.scale.mode === 'custom' ? [`SCALE ${scale}`] : [])];
        case 'detail': return [`DETAIL ${view.label}`, `SCALE ${scale}`];
        default: return [view.name.toUpperCase(), ...(view.scale.mode === 'custom' ? [`SCALE ${scale}`] : [])];
    }
}

/** Every view's model source part ids (ASSEMBLY means all shown parts). */
export function drawingSources(drawing: Drawing): string[] {
    const out = new Set<string>();
    for (const sheet of drawing.sheets) {
        for (const v of sheet.views) {
            if (v.kind === 'model') {
                out.add(v.source);
            }
        }
    }
    return [...out];
}

/** Fills missing fields of a drawing read from a file or a tool, so older or partial drawings keep working. */
export function repairDrawing(input: Drawing): Drawing {
    const sheets = (input.sheets?.length ? input.sheets : [newSheet(1)]).map((s, i) => {
        const base = newSheet(i + 1, s.size ?? 'A3', s);
        return { ...base, ...s, views: s.views ?? [], annotations: s.annotations ?? [] };
    });
    return {
        id: input.id,
        name: input.name || 'Draw1',
        sheets,
        titleBlock: input.titleBlock ?? {},
        options: { ...DEFAULT_DRAWING_OPTIONS, ...(input.options ?? {}) },
        created: input.created || new Date().toISOString().slice(0, 10),
    };
}

/** Paper area left for views: inside the border and above the title block. */
export function viewArea(sheet: DrawingSheet): { x0: number; y0: number; x1: number; y1: number } {
    const ansi = ['A', 'B', 'C', 'D', 'E'].includes(sheet.size);
    const m = ansi ? 12.7 : 10;
    const left = ansi ? m : 20;
    return { x0: left + 5, y0: m + 45, x1: sheet.width - m - 5, y1: sheet.height - m - 5 };
}

/**
 * Where Standard 3 View puts the front, top and side views (and an isometric view) of a model of size w × h × d mm
 * at `scale`: third angle has the top view above and the right view right of the front view; first angle the top
 * view below and the left view right of it. The pictorial view takes the free corner.
 */
export function standardLayout(sheet: DrawingSheet, size: Vec3, scale: number, withIso: boolean): { front: P2; top: P2; side: P2; iso: P2 } {
    const [w, h, d] = size.map((v) => Math.max(v, 1e-3) * scale);
    const area = viewArea(sheet);
    const gap = Math.max(15, Math.min(30, Math.min(sheet.width, sheet.height) * 0.06));
    const isoW = withIso ? Math.max(w, d) * 1.1 + gap : 0;
    const blockW = w + gap + d + isoW;
    const blockH = h + gap + d;
    const bx = (area.x0 + area.x1) / 2 - blockW / 2;
    const by = Math.max(area.y0, (area.y0 + area.y1) / 2 - blockH / 2);
    if (sheet.projection === 'third') {
        const front: P2 = [bx + w / 2, by + h / 2];
        const top: P2 = [front[0], by + h + gap + d / 2];
        const side: P2 = [bx + w + gap + d / 2, front[1]];
        return { front, top, side, iso: [bx + w + gap + d + gap + isoW / 2 - gap / 2, top[1]] };
    }
    const front: P2 = [bx + w / 2, by + d + gap + h / 2];
    const top: P2 = [front[0], by + d / 2];
    const side: P2 = [bx + w + gap + d / 2, front[1]];
    return { front, top, side, iso: [bx + w + gap + d + gap + isoW / 2 - gap / 2, front[1]] };
}

/** A new model or derived view with the usual settings for its kind. */
export function makeView<K extends DrawingView['kind']>(
    kind: K, fields: Omit<Extract<DrawingView, { kind: K }>, 'kind' | 'scale' | 'display' | 'dimensionType' | 'showLabel'> & Partial<DrawingView>,
): Extract<DrawingView, { kind: K }> {
    const derived = kind !== 'model';
    const pictorial = kind === 'model' && ['isometric', 'dimetric', 'trimetric'].includes((fields as Partial<ModelView>).orientation ?? '');
    return {
        kind,
        scale: { mode: derived && kind !== 'detail' ? 'parent' : 'sheet' },
        display: derived ? { useParent: true, style: 'hiddenRemoved', tangent: 'visible' } : { style: 'hiddenRemoved', tangent: 'visible' },
        // Projected dimensions for orthographic views, true ones for pictorial views.
        dimensionType: pictorial ? 'true' : 'projected',
        showLabel: kind === 'section' || kind === 'detail',
        ...(derived && kind !== 'detail' ? { aligned: true } : {}),
        ...fields,
    } as Extract<DrawingView, { kind: K }>;
}

/** Hands out ids `prefix<n>` not used anywhere in the drawing, one after another (for several new items at once). */
export function drawingIdMaker(drawing: Drawing, prefix: string): () => string {
    const used = new Set<string>();
    for (const sheet of drawing.sheets) {
        used.add(sheet.id);
        sheet.views.forEach((v) => used.add(v.id));
        sheet.annotations.forEach((a) => used.add(a.id));
    }
    let i = 0;
    return () => {
        do {
            i++;
        } while (used.has(`${prefix}${i}`));
        used.add(`${prefix}${i}`);
        return `${prefix}${i}`;
    };
}
