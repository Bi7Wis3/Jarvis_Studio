// Fillets: the tool treats every inside corner of the part as rounded to a radius, so it never turns sharper there.
// A ball end mill only: its centre may be wherever it lies within (fillet radius - tool radius) of a place where a
// ball of the fillet radius touches nothing.

import { exactDrop, type TriangleIndex } from './dropExact';
import type { ToolProfile } from './simulate';

export interface FilletParams {
    fillets: boolean;
    filletRadius: number;
}

/** A new operation's fillets: off, at a radius a little more than the tool's. */
export const newFillets = (diameter: number): FilletParams => ({ fillets: false, filletRadius: Number((0.55 * diameter).toFixed(4)) });

/** The fillet radius in use (0: none), checked. */
export function filletRadius(p: Partial<FilletParams>): number {
    if (!p.fillets) {
        return 0;
    }
    if (!(p.filletRadius! > 0)) {
        throw new Error('The fillet radius must be more than 0');
    }
    return p.filletRadius!;
}

export const isBall = (p: ToolProfile): boolean => p.kind === 'bull' && p.flat < 1e-9 && Math.abs(p.corner - p.radius) < 1e-9;

export interface FilletedDrop {
    /** The tip height at a point. */
    at: (x: number, y: number) => number;
    /**
     * Whether the plain tip height stands at a point, given it and a slope there (a rough one will do: a yes is
     * always right, a no means `at` has to look).
     */
    plainStands: (x: number, y: number, plain: number, slopeX: number, slopeY: number) => boolean;
}

/**
 * The tip height of a ball end mill over the part with its inside corners filleted to `fillet`. Where the corner is
 * not sharper than the fillet this is the plain height exactly; it is never lower. A fillet no larger than the tool
 * changes nothing.
 */
export function filletedDrop(index: TriangleIndex, profile: ToolProfile, opts: { radial?: number; axial?: number; floor: number }, fillet: number): FilletedDrop {
    if (!isBall(profile)) {
        throw new Error('Fillets are built for ball end mills only: choose a ball end mill, or untick Fillets');
    }
    const plain = exactDrop(index, profile, opts);
    const r = profile.radius;
    const rho = fillet - r;
    if (!(rho > 1e-9)) {
        return { at: plain, plainStands: () => true };
    }
    const big: ToolProfile = { ...profile, radius: fillet, corner: fillet, tipLength: fillet };
    // Centre height of the fillet ball; far down where nothing is under it, so the part's outer foot is not filleted.
    const drop = exactDrop(index, big, { ...opts, floor: -1e9 });
    const centre = (x: number, y: number) => drop(x, y) + fillet;
    // A corner that would lift the fillet ball by less than this counts as not sharper than the fillet: the facets
    // of a meshed hollow face are such corners, and each would otherwise be searched.
    const SLACK = 2e-3;
    // The fillet ball's centre height is looked up on a fine lattice and kept, so the points along a pass share
    // nearly all of the looking. A lattice point is a true free place for the fillet ball, so the height found is
    // never lower than the rounded corner's own: the lattice only leaves a little more on it.
    const q = rho / 6;
    // Lattice points are counted in the finest lattice's steps (about 0.003 mm): the coarse lattice is every
    // FINE-th of them, the finer ones lie between.
    const FINE = 2 ** Math.max(0, Math.ceil(Math.log2(q / 0.004)));
    const u = q / FINE;
    const kept = new Map<number, number>();
    const onLattice = (i: number, j: number): number => {
        const key = (i + 33554432) * 67108864 + (j + 33554432);
        let v = kept.get(key);
        if (v === undefined) {
            v = centre(i * u, j * u);
            kept.set(key, v);
        }
        return v;
    };
    const lowest = (x: number, y: number): number => {
        // The lowest the tool's centre may be: under some free fillet ball's centre within rho of it.
        let best = Infinity;
        let bi = 0;
        let bj = 0;
        const look = (i: number, j: number): void => {
            const dx = i * u - x;
            const dy = j * u - y;
            const d2 = dx * dx + dy * dy;
            if (d2 > rho * rho) {
                return;
            }
            const v = onLattice(i, j) - Math.sqrt(rho * rho - d2);
            if (v < best) {
                best = v;
                bi = i;
                bj = j;
            }
        };
        const j1 = Math.floor((y + rho) / q);
        const i1 = Math.floor((x + rho) / q);
        for (let j = Math.ceil((y - rho) / q); j <= j1; j++) {
            for (let i = Math.ceil((x - rho) / q); i <= i1; i++) {
                look(i * FINE, j * FINE);
            }
        }
        // Closer in about the best place, on ever finer lattices.
        for (let step = FINE / 2; step >= 1; step /= 2) {
            // Walking on while a neighbour is lower: the low place may run along a groove.
            for (let turns = 0; turns < 12; turns++) {
                const ci = bi;
                const cj = bj;
                for (let b = -1; b <= 1; b++) {
                    for (let a = -1; a <= 1; a++) {
                        if (a || b) {
                            look(ci + a * step, cj + b * step);
                        }
                    }
                }
                if (bi === ci && bj === cj) {
                    break;
                }
            }
        }
        // The fillet ball's centre height can fall off a cliff (beside an upright wall), and the lowest place is
        // then right at the cliff's foot, between lattice points: closed in on along the line towards the tool.
        const px = bi * u;
        const py = bj * u;
        const reach = Math.hypot(x - px, y - py);
        if (reach > 1e-9) {
            let lo = 0;
            let hi = Math.min(1, 1.5 * u / reach);
            for (let k = 0; k < 7; k++) {
                const t = (lo + hi) / 2;
                const dx = (px - x) * (1 - t);
                const dy = (py - y) * (1 - t);
                const v = centre(x + dx, y + dy) - Math.sqrt(Math.max(0, rho * rho - dx * dx - dy * dy));
                if (v < best) {
                    best = v;
                    lo = t;
                } else {
                    hi = t;
                }
            }
        }
        return best - r;
    };
    const plainStands = (x: number, y: number, h: number, sx: number, sy: number): boolean => {
        // Clear of the part, at the stock's bottom: that is not a face, so there is no corner with it to round.
        if (h <= opts.floor + 1e-9) {
            return true;
        }
        // A fillet ball touching where the tool touches, on the same side: free there, the corner is not too sharp.
        const l = Math.hypot(sx, sy, 1);
        return centre(x - rho * sx / l, y - rho * sy / l) <= h + r + rho / l + SLACK;
    };
    const E = 1e-3;
    const at = (x: number, y: number): number => {
        const h = plain(x, y);
        if (h <= opts.floor + 1e-9 || centre(x, y) <= h + fillet + SLACK) {
            return h;
        }
        if (plainStands(x, y, h, (plain(x + E, y) - plain(x - E, y)) / (2 * E), (plain(x, y + E) - plain(x, y - E)) / (2 * E))) {
            return h;
        }
        // Less the slack, so the height does not jump where the test above starts to say yes.
        return Math.max(h, lowest(x, y) - SLACK);
    };
    return { at, plainStands };
}
