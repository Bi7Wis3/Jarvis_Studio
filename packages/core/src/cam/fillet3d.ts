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
    const lowest = (x: number, y: number): number => {
        // The lowest the tool's centre may be: under some free fillet ball's centre within rho of it.
        const g = (dx: number, dy: number) => centre(x + dx, y + dy) - Math.sqrt(Math.max(0, rho * rho - dx * dx - dy * dy));
        let bx = 0;
        let by = 0;
        let best = g(0, 0);
        for (const share of [0.4, 0.75, 1]) {
            for (let k = 0; k < 8; k++) {
                const a = 2 * Math.PI * (k + (share > 0.6 ? 0.5 : 0)) / 8;
                const dx = share * rho * Math.cos(a);
                const dy = share * rho * Math.sin(a);
                const v = g(dx, dy);
                if (v < best) {
                    best = v;
                    bx = dx;
                    by = dy;
                }
            }
        }
        for (let step = rho / 5; step > 1e-4; step /= 2) {
            let moved = true;
            for (let turns = 0; moved && turns < 8; turns++) {
                moved = false;
                for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const dx = bx + ux * step;
                    const dy = by + uy * step;
                    if (dx * dx + dy * dy > rho * rho) {
                        continue;
                    }
                    const v = g(dx, dy);
                    if (v < best - 1e-12) {
                        best = v;
                        bx = dx;
                        by = dy;
                        moved = true;
                    }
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
        return Math.max(h, lowest(x, y));
    };
    return { at, plainStands };
}
