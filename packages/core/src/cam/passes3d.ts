// What the passes that ride on the surface share: up or down milling, short pieces left out, ends carried on, and
// the arcs the tool comes onto and leaves a pass by.

import type { Vec3 } from './job';
import { arcPieces } from './moves';

export const UP_DOWN = ['any', 'up', 'down'] as const;

export interface PassShaping {
    /** 'up' cuts every slope uphill and 'down' downhill, splitting passes where the slope turns; 'any' as they come. */
    upDownMilling: typeof UP_DOWN[number];
    /** Degrees: slopes shallower than this are cut either way. */
    upDownShallowAngle: number;
    /** Pieces of a pass shorter than this are left out. */
    minimumFragmentLength: number;
    /** Open pieces of a pass are carried on straight at both ends by this much. */
    fragmentExtension: number;
    /** Radius of the upright arc onto a pass (0: straight down). */
    leadInRadius: number;
    leadOutRadius: number;
}

export const newPassShaping = (): PassShaping => ({
    upDownMilling: 'any', upDownShallowAngle: 0, minimumFragmentLength: 0, fragmentExtension: 0, leadInRadius: 0, leadOutRadius: 0,
});

export function checkPassShaping(p: PassShaping): void {
    if (!UP_DOWN.includes(p.upDownMilling)) {
        throw new Error('Up/down milling must be either way, up or down');
    }
    if (!(p.upDownShallowAngle >= 0) || p.upDownShallowAngle >= 90) {
        throw new Error('The up/down shallow angle must be from 0 to less than 90 degrees');
    }
    if (!(p.minimumFragmentLength >= 0) || !(p.fragmentExtension >= 0)) {
        throw new Error('The minimum fragment length and the fragment extension cannot be less than 0');
    }
    if (!(p.leadInRadius >= 0) || !(p.leadOutRadius >= 0)) {
        throw new Error('The lead radius cannot be less than 0');
    }
}

/** A pass turns from up to down (or back) only once it has gone back by more than this: less is the ripple of a level face. */
const RIPPLE = 0.002;

const lengthOf = (pts: Vec3[]): number => pts.reduce((sum, q, i) => i ? sum + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1], q[2] - pts[i - 1][2]) : 0, 0);
const closed = (pts: Vec3[]): boolean => pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9;

/**
 * Puts into `into` the points the straight way from a to b needs to stay within `fine` of the part where the part
 * stands above it: the way lifted onto `tip`. The part's own shape under the way is followed while looking, so a
 * wall anywhere along it is found. Returns how far the part stands above the straight way at most.
 */
function lifted(a: Vec3, b: Vec3, tip: (x: number, y: number) => number, fine: number, into: Vec3[]): number {
    let above = 0;
    // A point of the lifted way, with the part's height there.
    const at = (t: number): [Vec3, number] => {
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        const line = a[2] + (b[2] - a[2]) * t;
        const part = tip(x, y);
        above = Math.max(above, part - line);
        return [[x, y, Math.max(line, part)], part];
    };
    const piece = (t0: number, p0: Vec3, h0: number, t1: number, p1: Vec3, h1: number, depth: number): void => {
        if (depth >= 18) {
            return;
        }
        const tm = (t0 + t1) / 2;
        const [mid, hm] = at(tm);
        const off = ([p, h]: [Vec3, number], share: number) => Math.abs(p[2] - p0[2] - (p1[2] - p0[2]) * share) > fine || Math.abs(h - h0 - (h1 - h0) * share) > fine;
        if (!off([mid, hm], 0.5) && !off(at((t0 + tm) / 2), 0.25) && !off(at((tm + t1) / 2), 0.75)) {
            return;
        }
        piece(t0, p0, h0, tm, mid, hm, depth + 1);
        into.push(mid);
        piece(tm, mid, hm, t1, p1, h1, depth + 1);
    };
    piece(0, a, tip(a[0], a[1]), 1, b, tip(b[0], b[1]), 0);
    return above;
}

/** The end carried on along its own direction by `distance`, a point every `step` and wherever the part asks, never below `tip`. */
function carriedOn(end: Vec3, before: Vec3, distance: number, step: number, tip: (x: number, y: number) => number, fine: number): Vec3[] {
    const d = [end[0] - before[0], end[1] - before[1], end[2] - before[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    if (!(l > 1e-12)) {
        return [];
    }
    const n = Math.max(1, Math.ceil(distance / step - 1e-9));
    const out: Vec3[] = [];
    let last = end;
    for (let i = 0; i < n; i++) {
        const s = distance * (i + 1) / n;
        const x = end[0] + d[0] / l * s;
        const y = end[1] + d[1] / l * s;
        const q: Vec3 = [x, y, Math.max(end[2] + d[2] / l * s, tip(x, y))];
        lifted(last, q, tip, fine, out);
        out.push(q);
        last = q;
    }
    return out;
}

/**
 * The pieces of passes as they are cut: short ones left out, open ones carried on at their ends, and for up or down
 * milling split where the slope turns, each piece turned to run the wanted way.
 */
export function shapePasses(lines: Vec3[][], p: PassShaping, step: number, tip: (x: number, y: number) => number, tolerance = 0.001): Vec3[][] {
    let out = lines.filter((pts) => pts.length >= 2 && lengthOf(pts) >= p.minimumFragmentLength - 1e-9);
    if (p.fragmentExtension > 0) {
        out = out.map((pts) => closed(pts) ? pts : [
            ...carriedOn(pts[0], pts[1], p.fragmentExtension, step, tip, tolerance / 4).reverse(), ...pts,
            ...carriedOn(pts[pts.length - 1], pts[pts.length - 2], p.fragmentExtension, step, tip, tolerance / 4),
        ]);
    }
    if (p.upDownMilling === 'any') {
        return out;
    }
    const steep = Math.tan(p.upDownShallowAngle * Math.PI / 180);
    const want = p.upDownMilling === 'up' ? 1 : -1;
    const pieces: Vec3[][] = [];
    for (const pts of out) {
        let from = 0;
        let sense = 0;
        // The last point reached going the current way, and how far the pass has gone back since.
        let turn = 0;
        let back = 0;
        const close = (to: number) => {
            const piece = pts.slice(from, to + 1);
            if (piece.length >= 2) {
                pieces.push(sense === -want ? piece.reverse() : piece);
            }
        };
        for (let i = 1; i < pts.length; i++) {
            const run = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
            const rise = pts[i][2] - pts[i - 1][2];
            const s = Math.abs(rise) > steep * run + 1e-9 ? Math.sign(rise) : 0;
            if (!s) {
                continue;
            }
            if (!sense) {
                // No way yet: the first rise or fall past the ripple sets it.
                back += rise;
                if (Math.abs(back) > RIPPLE) {
                    sense = Math.sign(back);
                    turn = i;
                    back = 0;
                }
            } else if (s === sense) {
                turn = i;
                back = 0;
            } else {
                back += Math.abs(rise);
                if (back > RIPPLE) {
                    close(turn);
                    from = turn;
                    sense = -sense;
                    turn = i;
                    back = 0;
                }
            }
        }
        close(pts.length - 1);
    }
    return pieces;
}

/**
 * The upright arc that brings the tool onto a pass: its points in the order they are cut, the pass's first point
 * left out. It starts going straight down and meets the pass along its direction. The radius is halved (twice at
 * most) where the arc would cut below `tip` or start above `top`; nothing where that does not help.
 */
export function leadArc(pts: Vec3[], radius: number, tolerance: number, top: number, tip: (x: number, y: number) => number): Vec3[] {
    const s = pts[0];
    const next = pts.find((q) => Math.hypot(q[0] - s[0], q[1] - s[1], q[2] - s[2]) > 1e-9);
    if (!next || !(radius > 0)) {
        return [];
    }
    const flat = Math.hypot(next[0] - s[0], next[1] - s[1]);
    if (!(flat > 1e-9)) {
        return [];
    }
    const u = [(next[0] - s[0]) / flat, (next[1] - s[1]) / flat];
    const alpha = Math.atan2(next[2] - s[2], flat);
    const sweep = alpha + Math.PI / 2;
    for (let r = radius, tries = 0; tries < 3; r /= 2, tries++) {
        // Centre a radius off the start, square to the pass in the upright plane through it.
        const cu = -Math.sin(alpha) * r;
        const cz = Math.cos(alpha) * r;
        const n = arcPieces(r, sweep, tolerance);
        const arc: Vec3[] = [];
        for (let j = 0; j < n; j++) {
            const phi = sweep * (1 - j / n);
            // From the centre: back along the pass by sin(phi), towards the pass by cos(phi).
            const along = cu - r * (-Math.sin(alpha) * Math.cos(phi) + Math.cos(alpha) * Math.sin(phi));
            const up = cz - r * (Math.cos(alpha) * Math.cos(phi) + Math.sin(alpha) * Math.sin(phi));
            arc.push([s[0] + u[0] * along, s[1] + u[1] * along, s[2] + up]);
        }
        if (arc[0][2] <= top + 1e-9 && arc.every((q) => q[2] >= tip(q[0], q[1]) - 1e-6)) {
            // Between the arc's points too: the part may stand up there.
            const all = [...arc, s];
            if (!all.some((q, j) => j > 0 && lifted(all[j - 1], q, tip, tolerance / 4, []) > tolerance / 4)) {
                return arc;
            }
        }
    }
    return [];
}

/** The arc that takes the tool off a pass at its end, its points after the pass's last. */
export function leadOutArc(pts: Vec3[], radius: number, tolerance: number, top: number, tip: (x: number, y: number) => number): Vec3[] {
    return leadArc([...pts].reverse(), radius, tolerance, top, tip).reverse();
}
