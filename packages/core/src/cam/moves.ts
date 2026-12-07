// Writing a toolpath move by move: rapids that honour the linking's rapid mode, feeds, dwells and the totals.

import type { Linking, Vec3 } from './job';
import type { Move, Toolpath } from './toolpath';

export interface PathWriter {
    moves: Move[];
    /** Where the tool is, or null before the first move. */
    at(): Vec3 | null;
    rapid(to: Vec3): void;
    feed(kind: 'plunge' | 'lead' | 'cut', to: Vec3, feed: number): void;
    dwell(seconds: number): void;
    /** Sets the spindle turning (or stopped) where the tool is, then waits the seconds. */
    spindle(state: 'cw' | 'ccw' | 'off', seconds?: number): void;
    /** Straight up (or wherever `to` is) as a rapid, or at the feed when rapid retract is off. */
    retract(to: Vec3, feed: number): void;
    done(): Toolpath;
}

const same = (a: Vec3, b: Vec3): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9;

export function pathWriter(link: Linking): PathWriter {
    const moves: Move[] = [];
    const at = (): Vec3 | null => moves.length ? moves[moves.length - 1].to : null;
    // A rapid, or a move at the high feedrate where the rapid mode does not keep it (as facing does it).
    const rapid = (to: Vec3) => {
        const from = at();
        if (from && same(from, to)) {
            return;
        }
        let keep = true;
        if (from && link.rapidMode !== 'preserve') {
            const changed = [0, 1, 2].map((i) => Math.abs(to[i] - from[i]) > 1e-9);
            const axial = changed[2] && !changed[0] && !changed[1];
            const radial = !changed[2];
            keep = link.rapidMode === 'axial' ? axial : link.rapidMode === 'radial' ? radial
                : link.rapidMode === 'axial-radial' ? axial || radial
                    : link.rapidMode === 'single' ? changed.filter(Boolean).length <= 1 : false;
        }
        moves.push(keep ? { kind: 'rapid', to } : { kind: 'rapid', to, feed: link.highFeed });
    };
    const feed = (kind: 'plunge' | 'lead' | 'cut', to: Vec3, f: number) => {
        const from = at();
        if (from && same(from, to)) {
            return;
        }
        moves.push({ kind, to, feed: f });
    };
    return {
        moves,
        at,
        rapid,
        feed,
        dwell: (seconds: number) => {
            const from = at();
            if (from && seconds > 0) {
                moves.push({ kind: 'dwell', to: from, seconds });
            }
        },
        spindle: (state: 'cw' | 'ccw' | 'off', seconds = 0) => {
            const from = at();
            if (from) {
                moves.push({ kind: 'dwell', to: from, seconds: Math.max(0, seconds), spindle: state });
            }
        },
        retract: (to: Vec3, f: number) => link.rapidRetract ? rapid(to) : feed('lead', to, f),
        done: (): Toolpath => {
            let cuttingMinutes = 0;
            let lowestZ = Infinity;
            moves.forEach((m, i) => {
                lowestZ = Math.min(lowestZ, m.to[2]);
                if (m.kind === 'dwell') {
                    cuttingMinutes += (m.seconds ?? 0) / 60;
                } else if (m.feed && i > 0) {
                    const q = moves[i - 1].to;
                    cuttingMinutes += Math.hypot(m.to[0] - q[0], m.to[1] - q[1], m.to[2] - q[2]) / m.feed;
                }
            });
            return { moves, cuttingMinutes, lowestZ: Number.isFinite(lowestZ) ? lowestZ : 0 };
        },
    };
}

/** "X1.5 Y-2" for messages. */
export const where = (x: number, y: number): string => `X${Number(x.toFixed(3))} Y${Number(y.toFixed(3))}`;

/** Straight pieces of an arc of radius r through `angle` radians that stay within the tolerance. */
export const arcPieces = (r: number, angle: number, tolerance: number): number =>
    r <= 0 ? 1 : Math.min(2000, Math.max(1, Math.ceil(Math.abs(angle) / (2 * Math.acos(Math.max(0, 1 - Math.max(tolerance, 1e-4) / r))))));
