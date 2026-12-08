// The open sketch's undo and redo outlive closing it: kept per sketch (project, part, history item) when the sketch is
// saved, and given back when the same sketch is opened again unchanged. Kept in memory for the page's life and, capped
// in size, in IndexedDB so a page reload keeps them too. Nothing here may stop a sketch from being saved or opened.

import type { Sketch, SketchGeometry, SketchPlane } from '@jarvis/core';
import { useStudio } from '../state';
import { overEntityLimit } from '../sketchSettings';
import { frameOf, get, recordFrame, set } from './state';

type Frame = { plane: SketchPlane; offset: number };

export interface KeptUndo {
    /** The saved sketch the stacks belong to (see sketchFingerprint). */
    fingerprint: string;
    undo: SketchGeometry[];
    redo: SketchGeometry[];
    /** The plane each entry was made on, where a step moved the plane. */
    undoFrames: (Frame | null)[];
    redoFrames: (Frame | null)[];
    at: number;
}

/** Where kept stacks go beyond memory; null where there is none (tests, a browser without IndexedDB). */
export interface UndoStore {
    get(key: string): Promise<KeptUndo | undefined>;
    put(key: string, entry: KeptUndo, size: number): Promise<void>;
}

/** Stored size per sketch (characters of JSON, about bytes) and across all sketches. */
export const SKETCH_CAP = 4_000_000;
const TOTAL_CAP = 40_000_000;
const MAX_STORED = 30;
const MAX_IN_MEMORY = 30;

const memory = new Map<string, KeptUndo>();

export function undoKey(project: string, partId: string, itemId: string | null): string {
    return `${project}\u0000${partId}\u0000${itemId ?? 'base'}`;
}

/** The history item that holds the sketch of `featureId`: the sketch step a feature refers to, else the feature. */
export function sketchItemId(features: readonly { id: string }[], featureId: string | null): string | null {
    const f = featureId ? features.find((x) => x.id === featureId) : undefined;
    const ref = f && 'sketchRef' in f ? (f as { sketchRef?: string }).sketchRef : undefined;
    return ref ?? featureId;
}

/** JSON with sorted keys, so the same content gives the same text whatever order its fields came in. */
function canonical(v: unknown): string {
    if (Array.isArray(v)) {
        return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
    }
    if (v && typeof v === 'object') {
        const keys = Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort();
        return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
    }
    return JSON.stringify(v) ?? 'null';
}

function hash(text: string, seed: number): number {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 2654435761);
        h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** The saved sketch's content (plane, offset and geometry) as a short text, and the length of its JSON. */
export function sketchFingerprint(sketch: Pick<Sketch, 'plane' | 'offset' | 'geometry'>): { fingerprint: string; size: number } {
    const text = canonical({ plane: sketch.plane, offset: sketch.offset ?? 0, geometry: sketch.geometry ?? null });
    return { fingerprint: `${text.length}:${hash(text, 1).toString(36)}:${hash(text, 7).toString(36)}`, size: text.length };
}

const weight = (g: SketchGeometry) => g.points.length + g.curves.length + g.constraints.length + 1;

/**
 * The entry cut to fit `cap` for storage: the oldest undo entries go first, then the redo entries furthest away.
 * Sizes are estimated from the saved sketch's size (`size` for `weight(saved)` entities).
 */
export function trimForStorage(entry: KeptUndo, saved: SketchGeometry, size: number, cap = SKETCH_CAP): { entry: KeptUndo; size: number } {
    const per = size / weight(saved);
    const est = (g: SketchGeometry) => weight(g) * per;
    let total = [...entry.undo, ...entry.redo].reduce((sum, g) => sum + est(g), 0);
    let u = 0;
    let r = 0;
    while (total > cap && u < entry.undo.length) {
        total -= est(entry.undo[u++]);
    }
    while (total > cap && r < entry.redo.length) {
        total -= est(entry.redo[r++]);
    }
    return {
        entry: { ...entry, undo: entry.undo.slice(u), undoFrames: entry.undoFrames.slice(u), redo: entry.redo.slice(r), redoFrames: entry.redoFrames.slice(r) },
        size: Math.round(total),
    };
}

// ---- Storage -----------------------------------------------------------------------------------------------

const DB = 'jarvis-sketch-undo';

function request<T>(r: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

function indexedStore(): UndoStore | null {
    if (typeof indexedDB === 'undefined') {
        return null;
    }
    let db: Promise<IDBDatabase> | null = null;
    const open = () => (db ??= new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => {
            r.result.createObjectStore('stacks');
            r.result.createObjectStore('meta');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    }));
    return {
        async get(key) {
            const tx = (await open()).transaction('stacks', 'readonly');
            return await request(tx.objectStore('stacks').get(key)) as KeptUndo | undefined;
        },
        async put(key, entry, size) {
            const tx = (await open()).transaction(['stacks', 'meta'], 'readwrite');
            const stacks = tx.objectStore('stacks');
            const meta = tx.objectStore('meta');
            stacks.put(entry, key);
            meta.put({ at: entry.at, size }, key);
            // The oldest sketches go when there are too many or they take too much room together.
            const keys = await request(meta.getAllKeys()) as string[];
            const metas = await request(meta.getAll()) as { at: number; size: number }[];
            const all = keys.map((k, i) => ({ k, ...metas[i] })).sort((a, b) => b.at - a.at);
            let total = 0;
            all.forEach((m, i) => {
                total += m.size;
                if (i >= MAX_STORED || total > TOTAL_CAP) {
                    stacks.delete(m.k);
                    meta.delete(m.k);
                }
            });
            await new Promise<void>((resolve, reject) => {
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error);
            });
        },
    };
}

let store: UndoStore | null = (() => {
    try {
        return indexedStore();
    } catch {
        return null;
    }
})();

/** Tests: another store, or none. Also forgets what is in memory. */
export function setUndoStore(next: UndoStore | null): void {
    store = next;
    memory.clear();
}

// ---- Keeping and giving back -------------------------------------------------------------------------------

/**
 * The sketch was saved as `sketch` under item `itemId` of part `partId`: its undo and redo are kept for the next time
 * it is opened. Over the entity limit (undo is off) nothing is kept.
 */
export function keepSketchUndo(partId: string, itemId: string | null, sketch: Sketch): void {
    try {
        const s = get();
        const key = undoKey(useStudio.getState().current, partId, itemId);
        const saved = sketch.geometry;
        if (!saved || overEntityLimit(s.settings, saved.curves.length) || (!s.undo.length && !s.redo.length)) {
            memory.delete(key);
            void store?.put(key, { fingerprint: '', undo: [], redo: [], undoFrames: [], redoFrames: [], at: Date.now() }, 0).catch(() => undefined);
            return;
        }
        const { fingerprint, size } = sketchFingerprint(sketch);
        const was = memory.get(key);
        const same = !!was && was.fingerprint === fingerprint && was.undo.length === s.undo.length && was.redo.length === s.redo.length
            && was.undo.every((g, i) => g === s.undo[i]) && was.redo.every((g, i) => g === s.redo[i]);
        const entry: KeptUndo = {
            fingerprint,
            undo: s.undo,
            redo: s.redo,
            undoFrames: s.undo.map((g) => frameOf(g) ?? null),
            redoFrames: s.redo.map((g) => frameOf(g) ?? null),
            at: Date.now(),
        };
        memory.delete(key);
        memory.set(key, entry);
        while (memory.size > MAX_IN_MEMORY) {
            memory.delete(memory.keys().next().value!);
        }
        if (same || !store) {
            return;
        }
        // Written once the sketch is closed, so leaving it is not slowed.
        const target = store;
        setTimeout(() => {
            try {
                const trimmed = trimForStorage(entry, saved, size);
                void target.put(key, trimmed.entry, trimmed.size).catch(() => undefined);
            } catch {
                // Not kept past a reload; the stacks in memory still are.
            }
        }, 0);
    } catch {
        // Undo is not kept; the sketch is saved all the same.
    }
}

/** The kept stacks of `key` if they belong to the sketch as it is now (`fingerprint`). */
function usable(entry: KeptUndo | undefined, fingerprint: string): KeptUndo | null {
    return entry && entry.fingerprint === fingerprint && (entry.undo.length || entry.redo.length) ? entry : null;
}

/** What the open sketch had when it was opened, for telling whether it was changed since (Discard asks then). */
let opened: { token: object; undoLen: number; undoTop: SketchGeometry | undefined; redoLen: number } | null = null;

function markOpened(token: object): void {
    const s = get();
    opened = { token, undoLen: s.undo.length, undoTop: s.undo[s.undo.length - 1], redoLen: s.redo.length };
}

/** The sketch was changed since it was opened (or since its kept undo came back, or its old patterns were rebuilt). */
export function changedSinceOpen(): boolean {
    const s = get();
    if (!opened || opened.token !== s.edit) {
        return s.undo.length > 0;
    }
    return s.undo.length !== opened.undoLen || s.undo[s.undo.length - 1] !== opened.undoTop || s.redo.length !== opened.redoLen;
}

/** Notes the open sketch as it stands as the state it was opened in. */
export function markUnchanged(): void {
    const token = get().edit;
    if (token) {
        markOpened(token);
    }
}

function withFrames(entry: KeptUndo): void {
    entry.undo.forEach((g, i) => entry.undoFrames[i] && recordFrame(g, entry.undoFrames[i]!));
    entry.redo.forEach((g, i) => entry.redoFrames[i] && recordFrame(g, entry.redoFrames[i]!));
}

/**
 * The sketch `opened` (an item of a part) was just opened for editing: its kept undo and redo come back when the sketch
 * is as it was saved. From memory at once; from storage a moment later, if nothing was changed meanwhile.
 */
export function restoreSketchUndo(partId: string, itemId: string | null, sketch: Sketch): void {
    const token = get().edit;
    if (!token) {
        return;
    }
    try {
        if (overEntityLimit(get().settings, get().geometry.curves.length)) {
            markOpened(token);
            return;
        }
        const key = undoKey(useStudio.getState().current, partId, itemId);
        const { fingerprint } = sketchFingerprint(sketch);
        const kept = usable(memory.get(key), fingerprint);
        if (kept) {
            withFrames(kept);
            set({ undo: kept.undo, redo: kept.redo });
            markOpened(token);
            return;
        }
        markOpened(token);
        if (memory.has(key) || !store) {
            return;
        }
        void store.get(key).then((found) => {
            const entry = usable(found, fingerprint);
            const s = get();
            if (!entry || !s.active || s.edit !== token || changedSinceOpen()) {
                return;
            }
            withFrames(entry);
            // Steps made on opening (old patterns rebuilt) stay on top; a new step leaves nothing to redo.
            set({ undo: [...entry.undo, ...s.undo].slice(-81), redo: s.undo.length ? s.redo : entry.redo });
            markOpened(token);
            memory.set(key, entry);
        }).catch(() => undefined);
    } catch {
        markOpened(token);
    }
}
