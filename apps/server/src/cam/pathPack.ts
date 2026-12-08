// A toolpath as typed arrays, to cross from the planning worker to the main thread: moved (transferred) rather than
// copied object by object, which would hold the main thread up for a long path. Unpacked it is equal to the original.

import type { Move, MoveKind, Toolpath } from '@jarvis/core/cam';

const KINDS: MoveKind[] = ['rapid', 'plunge', 'lead', 'cut', 'dwell'];
/** A move kept whole, in `odd`: one with more than a kind, a point and a feed. */
const ODD = 255;

export interface PackedPath {
    kinds: Uint8Array;
    to: Float64Array;
    /** NaN where the move has no feed. */
    feed: Float64Array;
    odd: [number, Move][];
    rest: Omit<Toolpath, 'moves'>;
}

const plain = (m: Move): boolean => {
    for (const key in m) {
        if (key !== 'kind' && key !== 'to' && key !== 'feed') {
            return false;
        }
    }
    return Array.isArray(m.to) && m.to.length === 3 && (!('feed' in m) || (typeof m.feed === 'number' && !Number.isNaN(m.feed)));
};

export function packPath(path: Toolpath): { packed: PackedPath; transfer: ArrayBuffer[] } {
    const { moves, ...rest } = path;
    const count = moves.length;
    const kinds = new Uint8Array(count);
    const to = new Float64Array(count * 3);
    const feed = new Float64Array(count);
    const odd: [number, Move][] = [];
    for (let i = 0; i < count; i++) {
        const m = moves[i];
        const kind = KINDS.indexOf(m.kind);
        if (kind < 0 || !plain(m)) {
            kinds[i] = ODD;
            odd.push([i, m]);
            continue;
        }
        kinds[i] = kind;
        to[i * 3] = m.to[0];
        to[i * 3 + 1] = m.to[1];
        to[i * 3 + 2] = m.to[2];
        feed[i] = m.feed ?? NaN;
    }
    return { packed: { kinds, to, feed, odd, rest }, transfer: [kinds.buffer, to.buffer, feed.buffer] };
}

export function unpackPath(packed: PackedPath): Toolpath {
    const { kinds, to, feed } = packed;
    const odd = new Map(packed.odd);
    const moves: Move[] = new Array(kinds.length);
    for (let i = 0; i < kinds.length; i++) {
        if (kinds[i] === ODD) {
            moves[i] = odd.get(i)!;
            continue;
        }
        const move: Move = { kind: KINDS[kinds[i]], to: [to[i * 3], to[i * 3 + 1], to[i * 3 + 2]] };
        if (!Number.isNaN(feed[i])) {
            move.feed = feed[i];
        }
        moves[i] = move;
    }
    return { moves, ...packed.rest };
}
