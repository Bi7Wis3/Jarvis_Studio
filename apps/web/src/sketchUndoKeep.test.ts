import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sketch, SketchGeometry } from '@jarvis/core';
import { loadSolver } from './solver';
import { addLine, EMPTY_GEOMETRY } from './sketchGeometry';
import { closeSketch, commitGeometry, currentSketch, redoSketch, startSketch, undoSketch, useSketcher } from './sketcher';
import { useStudio } from './state';
import {
    changedSinceOpen, keepSketchUndo, setUndoStore, sketchFingerprint, trimForStorage, type KeptUndo, type UndoStore,
} from './sketcher/undoKeep';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const state = () => useSketcher.getState();
const lines = () => state().geometry.curves.filter((c) => c.kind === 'line').length;
/** As the server hands the saved sketch back. */
const roundTrip = (s: Sketch): Sketch => JSON.parse(JSON.stringify(s)) as Sketch;

const EMPTY_SKETCH: Sketch = { plane: 'top', profiles: [], geometry: EMPTY_GEOMETRY };

function history(features: object[] = [{ id: 'sketch-1', op: 'sketch', sketch: EMPTY_SKETCH }, { id: 'sketch-2', op: 'sketch', sketch: EMPTY_SKETCH }]): void {
    useStudio.setState({ current: 'proj', history: { parts: [{ id: 'p1', features }] } as never });
}

function open(sketch: Sketch, featureId = 'sketch-1'): void {
    startSketch('p1', 'sketch', { partId: 'p1', featureId, sketch });
}

/** Draws `n` separate lines, one change each. */
function draw(n: number, at = 0): void {
    for (let i = 0; i < n; i++) {
        expect(commitGeometry(addLine(state().geometry, { at: [at + i * 10, 0] }, { at: [at + i * 10 + 5, 3] }).g)).toBe(true);
    }
}

/** Exit sketch: saved as `itemId`, its undo kept; the sketch as stored comes back. */
function exit(itemId = 'sketch-1'): Sketch {
    const sketch = currentSketch();
    keepSketchUndo('p1', itemId, sketch);
    closeSketch();
    return roundTrip(sketch);
}

describe('sketch undo kept across closing and reopening', () => {
    beforeEach(() => {
        setUndoStore(null);
        history();
        useSketcher.setState({ settings: { ...state().settings, solveLimitOn: false } });
    });

    it('undoes back through the earlier session and redoes forward', () => {
        open(EMPTY_SKETCH);
        draw(3);
        const saved = exit();
        open(saved);
        expect(state().undo).toHaveLength(3);
        expect(changedSinceOpen()).toBe(false);
        undoSketch();
        undoSketch();
        undoSketch();
        expect(lines()).toBe(0);
        expect(state().undo).toHaveLength(0);
        redoSketch();
        redoSketch();
        redoSketch();
        expect(lines()).toBe(3);
        expect(state().redo).toHaveLength(0);
        expect(state().geometry.curves.map((c) => c.id)).toEqual(saved.geometry!.curves.map((c) => c.id));
    });

    it('keeps going over several sessions, and a redo left at exit comes back', () => {
        open(EMPTY_SKETCH);
        draw(2);
        let saved = exit();
        open(saved);
        draw(1, 100);
        undoSketch();
        saved = exit();
        open(saved);
        expect(state().undo).toHaveLength(2);
        expect(state().redo).toHaveLength(1);
        redoSketch();
        expect(lines()).toBe(3);
        undoSketch();
        undoSketch();
        undoSketch();
        expect(lines()).toBe(0);
    });

    it('starts empty when the sketch was changed meanwhile', () => {
        open(EMPTY_SKETCH);
        draw(2);
        const saved = exit();
        const g = saved.geometry!;
        const moved: SketchGeometry = { ...g, points: g.points.map((p, i) => (i === g.points.length - 1 ? { ...p, u: p.u + 1 } : p)) };
        open({ ...saved, geometry: moved });
        expect(state().undo).toHaveLength(0);
        expect(state().redo).toHaveLength(0);
        // On another plane is a change too.
        closeSketch(true);
        open({ ...saved, plane: 'front' });
        expect(state().undo).toHaveLength(0);
    });

    it('discard leaves the stacks as they were when the sketch was opened', () => {
        open(EMPTY_SKETCH);
        draw(2);
        const saved = exit();
        open(saved);
        const before = state().undo;
        draw(2, 100);
        expect(changedSinceOpen()).toBe(true);
        closeSketch(true);
        open(saved);
        expect(state().undo).toEqual(before);
        expect(lines()).toBe(2);
    });

    it('keeps separate stacks for two sketches, and finds a sketch step opened through its feature', () => {
        history([
            { id: 'sketch-1', op: 'sketch', sketch: EMPTY_SKETCH }, { id: 'sketch-2', op: 'sketch', sketch: EMPTY_SKETCH },
            { id: 'extrude-1', op: 'extrude', sketchRef: 'sketch-2' },
        ]);
        open(EMPTY_SKETCH, 'sketch-1');
        draw(1);
        const one = exit('sketch-1');
        open(EMPTY_SKETCH, 'sketch-2');
        draw(3, 50);
        const two = exit('sketch-2');
        open(one, 'sketch-1');
        expect(state().undo).toHaveLength(1);
        closeSketch(true);
        open(two, 'extrude-1');
        expect(state().undo).toHaveLength(3);
        closeSketch(true);
        // Another project with the same ids has none.
        useStudio.setState({ current: 'other' });
        open(two, 'sketch-2');
        expect(state().undo).toHaveLength(0);
    });

    it('gives nothing back over the entity limit, where undo is off', () => {
        open(EMPTY_SKETCH);
        draw(3);
        const saved = exit();
        useSketcher.setState({ settings: { ...state().settings, solveLimitOn: true, solveLimit: 2 } });
        open(saved);
        expect(state().undo).toHaveLength(0);
        expect(state().redo).toHaveLength(0);
    });

    it('comes back from storage after a page reload', async () => {
        const kept = new Map<string, KeptUndo>();
        const store: UndoStore = {
            get: async (key) => structuredClone(kept.get(key)),
            put: async (key, entry) => {
                kept.set(key, structuredClone(entry));
            },
        };
        setUndoStore(store);
        open(EMPTY_SKETCH);
        draw(3);
        const saved = exit();
        await new Promise((r) => setTimeout(r, 5));
        expect(kept.size).toBe(1);
        // A reload: memory is empty, the store is not.
        setUndoStore(store);
        open(saved);
        expect(state().undo).toHaveLength(0);
        await new Promise((r) => setTimeout(r, 5));
        expect(state().undo).toHaveLength(3);
        expect(changedSinceOpen()).toBe(false);
        undoSketch();
        undoSketch();
        undoSketch();
        expect(lines()).toBe(0);
    });

    it('a failing store does not stop the sketch from closing', async () => {
        setUndoStore({ get: async () => { throw new Error('no'); }, put: async () => { throw new Error('full'); } });
        open(EMPTY_SKETCH);
        draw(1);
        const saved = exit();
        expect(state().active).toBe(false);
        await new Promise((r) => setTimeout(r, 5));
        open(saved);
        expect(state().undo).toHaveLength(1);
    });
});

describe('stored size', () => {
    it('drops the oldest undo entries first, then the furthest redo entries', () => {
        let g = EMPTY_GEOMETRY;
        const all: SketchGeometry[] = [];
        for (let i = 0; i < 6; i++) {
            g = addLine(g, { at: [i * 10, 0] }, { at: [i * 10 + 5, 3] }).g;
            all.push(g);
        }
        const entry: KeptUndo = { fingerprint: 'x', undo: all.slice(0, 4), redo: all.slice(4), undoFrames: [null, null, null, null], redoFrames: [null, null], at: 0 };
        const { size } = sketchFingerprint({ plane: 'top', geometry: all[5] });
        // Sizes are estimated in proportion to the number of entities.
        const w = (x: SketchGeometry) => x.points.length + x.curves.length + x.constraints.length + 1;
        const room = (list: SketchGeometry[]) => (list.reduce((sum, x) => sum + w(x), 0) * size) / w(all[5]) + 1;
        const fits = trimForStorage(entry, all[5], size, room(all));
        expect(fits.entry.undo).toHaveLength(4);
        const cut = trimForStorage(entry, all[5], size, room(all.slice(2)));
        expect(cut.entry.undo).toEqual(all.slice(2, 4));
        expect(cut.entry.undoFrames).toHaveLength(2);
        expect(cut.entry.redo).toEqual(all.slice(4));
        expect(cut.size).toBeLessThanOrEqual(room(all.slice(2)));
        const tiny = trimForStorage(entry, all[5], size, room(all.slice(5)));
        expect(tiny.entry.undo).toHaveLength(0);
        expect(tiny.entry.redo).toEqual(all.slice(5));
    });

    it('gives the same fingerprint whatever order the fields come in', () => {
        const a = sketchFingerprint({ plane: 'top', geometry: { points: [{ id: 'a', u: 1, v: 2 }], curves: [], constraints: [] } });
        const b = sketchFingerprint({ plane: 'top', offset: 0, geometry: { constraints: [], curves: [], points: [{ v: 2, u: 1, id: 'a' }] } });
        const c = sketchFingerprint({ plane: 'top', geometry: { points: [{ id: 'a', u: 1, v: 2.0001 }], curves: [], constraints: [] } });
        expect(a.fingerprint).toBe(b.fingerprint);
        expect(a.fingerprint).not.toBe(c.fingerprint);
    });
});
