// Linear and circular sketch patterns that stay tied to the original, as in SolidWorks. A small skeleton of
// construction lines carries the pattern's step (one spacing dimension and one angle); the instances are not
// unknowns of the solver but are placed from the original by that step after every solve (sketchPatternPlace.ts),
// so they follow every change to the original, a fully defined original gives a fully defined pattern, and a
// long pattern costs the solver nothing.

import type { SketchCurve, SketchGeometry, SketchPatternRecord } from '@jarvis/core';
import { AXIS_U, ORIGIN, curveOf, pointOf } from './solver';
import { addConstraint, idMaker, type NewConstraint } from './sketchGeometry';
import { curvePoints, type EditResult } from './sketchEdit';
import { mapCurvePoints } from './sketchCurves';
import { withRecord } from './sketchPatternRecord';

import { dist, type Pt } from './sketchMath';

const SAME = 1e-6;

const P = (g: SketchGeometry, id: string): Pt => {
    const p = pointOf(g, id);
    return p ? [p.u, p.v] : [0, 0];
};

/** Builds up the new geometry: points, curves and relations. */
class Builder {
    private readonly points: SketchGeometry['points'];
    private readonly curves: SketchCurve[];
    private rest: SketchGeometry;
    readonly id: ReturnType<typeof idMaker>;

    constructor(g: SketchGeometry) {
        this.points = [...g.points];
        this.curves = [...g.curves];
        this.rest = g;
        this.id = idMaker(g);
    }

    /** The sketch so far. */
    get g(): SketchGeometry {
        return { ...this.rest, points: [...this.points], curves: [...this.curves] };
    }

    point(at: Pt): string {
        const id = this.id('p');
        this.points.push({ id, u: at[0], v: at[1] });
        return id;
    }

    curve(curve: SketchCurve): string {
        this.curves.push(curve);
        return curve.id;
    }

    /** A construction line between two existing points. */
    line(a: string, b: string): string {
        return this.curve({ id: this.id('c'), kind: 'line', a, b, construction: true });
    }

    add(...list: NewConstraint[]): void {
        for (const c of list) {
            this.rest = { ...this.rest, constraints: addConstraint(this.g, c).g.constraints };
        }
    }
}

type Placed = NonNullable<SketchPatternRecord['placed']>[number];

/**
 * Copies the curves to an instance at `place`. `given` are points of the copy that exist already (the instance's
 * anchor, when the skeleton made it). The copy is not tied by relations: placePatterns() puts it where the original
 * and the pattern's step say, after every solve.
 */
function instance(b: Builder, seed: SketchGeometry, curves: SketchCurve[], at: [number, number], place: (p: Pt) => Pt,
    given: [string, string][] = []): Placed {
    const map = new Map<string, string>(given);
    const image = (id: string) => {
        let to = map.get(id);
        if (!to) {
            to = b.point(place(P(seed, id)));
            map.set(id, to);
        }
        return to;
    };
    const copies: [string, string][] = [];
    for (const c of curves) {
        const id = b.id('c');
        b.curve({ ...mapCurvePoints(c, image), id });
        copies.push([c.id, id]);
    }
    // The anchor comes first, so a copy with nothing else still has its place.
    return { at, points: [...map], curves: copies };
}

function seedOf(g: SketchGeometry, curveIds: string[]): { curves: SketchCurve[]; anchor: string } | { error: string } {
    const curves = curveIds.map((id) => curveOf(g, id)).filter((c): c is SketchCurve => !!c);
    if (!curves.length) {
        return { error: 'Select the curves to pattern first.' };
    }
    return { curves, anchor: curvePoints(curves[0])[0] };
}

// ---- Linear -------------------------------------------------------------------------------------------

export interface LinearPatternOptions {
    /** Number of instances along direction 1, the original included. */
    count: number;
    spacing: number;
    /** Direction 1, degrees from the u axis (reverse: add 180). */
    angle: number;
    /** Dimension X spacing: a driving dimension on the spacing (else the spacing is free). */
    dimension?: boolean;
    /** Fix X-axis direction: hold the direction (else it is free to turn). */
    fixDirection?: boolean;
    /** Direction 2: instances (1 = none), spacing and angle in degrees from the u axis. */
    count2?: number;
    spacing2?: number;
    angle2?: number;
    dimension2?: boolean;
    /** Dimension angle between axes (else direction 2 is held at its own angle like direction 1). */
    dimensionAngle?: boolean;
    /** Instances to skip, as [i, j] (i along direction 1, j along direction 2; the original is [0, 0]). */
    skip?: [number, number][];
    /** Direction 1 (and 2) taken from a line of the sketch: the rows stay parallel to it (`angle` is its direction). */
    directionLine?: string;
    directionLine2?: string;
    /** Display instance count: the count is shown in the view (kept with the pattern's record). */
    showCount?: boolean;
}

/** Holds a line of the skeleton at a fixed direction from the u axis: horizontal, vertical or an angle dimension. */
function holdDirection(b: Builder, line: string, angle: number): void {
    const a = ((angle % 180) + 180) % 180;
    if (Math.abs(a) < 1e-9 || Math.abs(a - 180) < 1e-9) {
        b.add({ kind: 'horizontal', line });
    } else if (Math.abs(a - 90) < 1e-9) {
        b.add({ kind: 'vertical', line });
    } else {
        b.add({ kind: 'angle', a: AXIS_U, b: line, value: a });
    }
}

/**
 * Linear sketch pattern: `count` instances along direction 1 and `count2` along direction 2. The anchors of the
 * original's anchor (the first point of the first curve) is joined to the next instance's along each direction by a
 * construction line that carries the spacing dimension and the direction: the pattern's step. Every instance is
 * placed from the original by that step (placePatterns), not by relations.
 */
export function linearSketchPattern(g: SketchGeometry, curveIds: string[], o: LinearPatternOptions): EditResult & { created?: string[] } {
    const seed = seedOf(g, curveIds);
    if ('error' in seed) {
        return seed;
    }
    for (const line of [o.directionLine, o.directionLine2]) {
        if (line && curveIds.includes(line)) {
            return { error: 'The line that sets the direction cannot be patterned itself.' };
        }
        if (line && line !== AXIS_U && curveOf(g, line)?.kind !== 'line') {
            return { error: 'The direction is taken from a line.' };
        }
    }
    const n1 = Math.round(o.count);
    const n2 = Math.max(1, Math.round(o.count2 ?? 1));
    if (!(n1 >= 1) || n1 * n2 < 2) {
        return { error: 'The number of instances must be 2 or more.' };
    }
    if ((n1 > 1 && !(Math.abs(o.spacing) > 1e-9)) || (n2 > 1 && !(Math.abs(o.spacing2 ?? 0) > 1e-9))) {
        return { error: 'The spacing cannot be zero.' };
    }
    const rad = (d: number) => (d * Math.PI) / 180;
    const d1: Pt = [Math.cos(rad(o.angle)) * o.spacing, Math.sin(rad(o.angle)) * o.spacing];
    const d2: Pt = [Math.cos(rad(o.angle2 ?? 90)) * (o.spacing2 ?? 0), Math.sin(rad(o.angle2 ?? 90)) * (o.spacing2 ?? 0)];
    if (n2 > 1 && Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 1e-9 * Math.hypot(...d1) * Math.hypot(...d2)) {
        return { error: 'The two directions cannot be parallel.' };
    }
    const b = new Builder(g);
    const { curves, anchor } = seed;
    const a0 = P(g, anchor);
    const skip = new Set((o.skip ?? []).map(([i, j]) => `${i},${j}`));
    // Skeleton: the anchors of the next instance along each direction (made even where that instance is skipped):
    // the pattern's step is read from them.
    const anchors: (string | null)[][] = [];
    for (let j = 0; j < n2; j++) {
        anchors.push([]);
        for (let i = 0; i < n1; i++) {
            const skeleton = (i === 1 && j === 0) || (i === 0 && j === 1);
            anchors[j].push(i === 0 && j === 0 ? anchor : skeleton ? b.point([a0[0] + d1[0] * i + d2[0] * j, a0[1] + d1[1] * i + d2[1] * j]) : null);
        }
    }
    let first1: string | null = null;
    let first2: string | null = null;
    if (n1 > 1) {
        first1 = b.line(anchor, anchors[0][1]!);
        if (o.dimension !== false) {
            b.add({ kind: 'length', line: first1, value: Math.abs(o.spacing) });
        }
        if (o.directionLine) {
            b.add({ kind: 'parallel', a: first1, b: o.directionLine });
        } else if (o.fixDirection !== false) {
            holdDirection(b, first1, o.angle);
        }
    }
    if (n2 > 1) {
        first2 = b.line(anchor, anchors[1][0]!);
        if (o.dimension2 !== false) {
            b.add({ kind: 'length', line: first2, value: Math.abs(o.spacing2!) });
        }
        if (o.directionLine2) {
            b.add({ kind: 'parallel', a: first2, b: o.directionLine2 });
        } else if (first1 && o.dimensionAngle !== false) {
            const between = Math.abs((((o.angle2 ?? 90) - o.angle) % 180 + 180) % 180);
            b.add(Math.abs(between - 90) < 1e-9 ? { kind: 'perpendicular', a: first1, b: first2 } : { kind: 'angle', a: first1, b: first2, value: between });
        } else if (o.fixDirection !== false) {
            holdDirection(b, first2, o.angle2 ?? 90);
        }
    }
    const placed: Placed[] = [];
    for (let j = 0; j < n2; j++) {
        for (let i = 0; i < n1; i++) {
            if ((i === 0 && j === 0) || skip.has(`${i},${j}`)) {
                continue;
            }
            const by: Pt = [d1[0] * i + d2[0] * j, d1[1] * i + d2[1] * j];
            const made = anchors[j][i];
            placed.push(instance(b, g, curves, [i, j], (p) => [p[0] + by[0], p[1] + by[1]], made ? [[anchor, made]] : []));
        }
    }
    const frame = { anchor, ...(n1 > 1 ? { next: anchors[0][1]! } : {}), ...(n2 > 1 ? { next2: anchors[1][0]! } : {}) };
    return { g: withRecord(g, b.g, 'linear', curveIds, o, frame, placed), created: placed.flatMap((c) => c.curves.map(([, copy]) => copy)) };
}

// ---- Circular -----------------------------------------------------------------------------------------

export interface CircularPatternOptions {
    count: number;
    /** Degrees, counter-clockwise (negative: reverse). With equal spacing the total angle, else the step. */
    angle: number;
    equal?: boolean;
    /** The centre: a point id, or a position (a new point is made there, dimensioned to the origin). */
    centre: string | Pt;
    /** Dimension radius: the distance from the centre to the original's anchor. */
    dimensionRadius?: boolean;
    /** Dimension angular spacing: an angle dimension between the first two instances (else free). */
    dimensionAngle?: boolean;
    /** Instances to skip (1 .. count-1; the original is 0). */
    skip?: number[];
    /** Display instance count. */
    showCount?: boolean;
}

/**
 * Circular sketch pattern about a centre. Construction spokes join the centre to the original's anchor and to the
 * next instance's, equal, with one angle dimension between them: the pattern's step. Every instance is placed from
 * the original by that step (placePatterns), not by relations.
 */
export function circularSketchPattern(g: SketchGeometry, curveIds: string[], o: CircularPatternOptions): EditResult & { created?: string[] } {
    const seed = seedOf(g, curveIds);
    if ('error' in seed) {
        return seed;
    }
    const n = Math.round(o.count);
    if (!(n >= 2)) {
        return { error: 'The number of instances must be 2 or more.' };
    }
    if (Math.abs(o.angle) < 1e-9) {
        return { error: 'The angle cannot be zero.' };
    }
    const full = Math.abs(Math.abs(o.angle) - 360) < 1e-9;
    const equal = o.equal !== false;
    const stepDeg = equal ? o.angle / (full ? n : n - 1) : o.angle;
    const step = (stepDeg * Math.PI) / 180;
    const b = new Builder(g);
    let centre: string;
    if (typeof o.centre === 'string') {
        centre = o.centre;
    } else {
        const at = o.centre;
        const known = g.points.find((p) => dist([p.u, p.v], at) < SAME)?.id ?? (dist(at, [0, 0]) < SAME ? ORIGIN : null);
        if (known) {
            centre = known;
        } else {
            // A new centre point, placed by its distances along the axes from the origin.
            centre = b.point(at);
            for (const [axis, value] of [['u', at[0]], ['v', at[1]]] as const) {
                b.add(Math.abs(value) < SAME
                    ? { kind: 'pointOnCurve', point: centre, curve: axis === 'u' ? 'axis-v' : 'axis-u' }
                    : { kind: 'distance', a: ORIGIN, b: centre, value: Math.abs(value), axis });
            }
        }
    }
    const c = P(b.g, centre);
    const { curves, anchor } = seed;
    if (dist(P(g, anchor), c) < SAME) {
        return { error: 'The centre cannot be on the first point of the pattern.' };
    }
    const turn = (k: number) => (p: Pt): Pt => {
        const a = step * k;
        const [x, y] = [p[0] - c[0], p[1] - c[1]];
        return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a)];
    };
    // Skeleton: spokes from the centre to the original's anchor and to the next instance's, as long as each other,
    // with the angle between them: the pattern's step.
    const next = b.point(turn(1)(P(g, anchor)));
    const spokes = [b.line(centre, anchor), b.line(centre, next)];
    b.add({ kind: 'equal', a: spokes[1], b: spokes[0] });
    if (o.dimensionRadius) {
        b.add({ kind: 'length', line: spokes[0], value: dist(c, P(g, anchor)) });
    }
    const angleValue = Math.abs(stepDeg) % 360;
    if (o.dimensionAngle !== false) {
        const a = angleValue > 180 ? 360 - angleValue : angleValue;
        b.add({ kind: 'angle', a: spokes[0], b: spokes[1], value: a });
    }
    const skip = new Set(o.skip ?? []);
    const placed: Placed[] = [];
    for (let k = 1; k < n; k++) {
        if (!skip.has(k)) {
            placed.push(instance(b, g, curves, [k, 0], turn(k), k === 1 ? [[anchor, next]] : []));
        }
    }
    const frame = { anchor, next, centre };
    return { g: withRecord(g, b.g, 'circular', curveIds, o, frame, placed), created: placed.flatMap((x) => x.curves.map(([, copy]) => copy)) };
}
