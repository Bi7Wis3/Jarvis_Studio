import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sketch, SketchCurve, SketchGeometry, SketchPatternRecord } from '@jarvis/core';
import { loadSolver, pointOf } from './solver';
import { closeSketch, startSketch, undoSketch, useSketcher } from './sketcher';
import { useStudio } from './state';
import { setUndoStore } from './sketcher/undoKeep';
import { rebuildOldPatterns } from './sketchPatternUpgrade';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

beforeAll(async () => {
    await loadSolver();
});

const state = () => useSketcher.getState();

/**
 * A circular pattern as the old code made it: the seed line and three instances, each with a construction spoke from
 * the centre to its anchor, the spokes equal and each copy equal to the seed, and a record without frame or places.
 */
function oldPattern(): SketchGeometry {
    const turn = (k: number, [u, v]: [number, number]): [number, number] => {
        const a = (k * Math.PI) / 2;
        return [u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a)];
    };
    const points: SketchGeometry['points'] = [{ id: 'origin', u: 0, v: 0, fixed: true } as never, { id: 'a', u: 10, v: 0 }, { id: 'b', u: 20, v: 5 }];
    const curves: SketchCurve[] = [{ id: 'seed', kind: 'line', a: 'a', b: 'b' }, { id: 's0', kind: 'line', a: 'origin', b: 'a', construction: true }];
    const constraints: SketchGeometry['constraints'] = [];
    const record: SketchPatternRecord = {
        id: 'pat1', kind: 'circular', seed: ['seed'], curves: ['s0'], points: [], constraints: [],
        options: { count: 4, angle: 360, equal: true, centre: [0, 0], dimensionRadius: false, dimensionAngle: true, skip: [] },
    };
    for (let k = 1; k < 4; k++) {
        const [a, b] = [turn(k, [10, 0]), turn(k, [20, 5])];
        points.push({ id: `a${k}`, u: a[0], v: a[1] }, { id: `b${k}`, u: b[0], v: b[1] });
        curves.push({ id: `copy${k}`, kind: 'line', a: `a${k}`, b: `b${k}` }, { id: `s${k}`, kind: 'line', a: 'origin', b: `a${k}`, construction: true });
        constraints.push({ id: `eq${k}`, kind: 'equal', a: `copy${k}`, b: 'seed' }, { id: `sp${k}`, kind: 'equal', a: `s${k}`, b: 's0' });
        record.curves.push(`copy${k}`, `s${k}`);
        record.points.push(`a${k}`, `b${k}`);
        record.constraints.push(`eq${k}`, `sp${k}`);
    }
    return { points: points.filter((p) => p.id !== 'origin'), curves, constraints, patterns: [record] };
}

const sketchOf = (geometry: SketchGeometry): Sketch => ({ plane: 'top', profiles: [], geometry });

function open(sketch: Sketch): void {
    useStudio.setState({ current: 'proj', history: { parts: [{ id: 'p1', features: [{ id: 'sketch-1', op: 'sketch', sketch }] }] } as never });
    startSketch('p1', 'sketch', { partId: 'p1', featureId: 'sketch-1', sketch });
}

/** The real lines as point pairs. */
function realLines(g: SketchGeometry): [number, number, number, number][] {
    return g.curves.filter((c): c is SketchCurve & { kind: 'line' } => c.kind === 'line' && !c.construction).map((c) => {
        const a = pointOf(g, c.a)!;
        const b = pointOf(g, c.b)!;
        return [a.u, a.v, b.u, b.v];
    });
}

/** Every line of `was` has a twin in `now` within 1e-6. */
function sameLines(was: [number, number, number, number][], now: [number, number, number, number][]): boolean {
    if (was.length !== now.length) {
        return false;
    }
    const taken = new Set<number>();
    return was.every((w) => {
        const i = now.findIndex((n, k) => !taken.has(k) && n.every((x, j) => Math.abs(x - w[j]) <= 1e-6));
        taken.add(i);
        return i >= 0;
    });
}

const construction = (g: SketchGeometry) => g.curves.filter((c) => c.construction).length;

describe('patterns of the old form rebuilt on opening', () => {
    beforeEach(() => {
        setUndoStore(null);
        closeSketch(true);
    });

    it('makes an old circular pattern again with a two-spoke skeleton, as one undoable step', () => {
        const g = oldPattern();
        open(sketchOf(g));
        const now = state().geometry;
        expect(construction(g)).toBe(4);
        expect(construction(now)).toBe(2);
        expect(now.constraints).toHaveLength(2);
        expect(now.patterns?.[0].frame).toBeTruthy();
        expect(now.patterns?.[0].id).toBe('pat1');
        expect(sameLines(realLines(g), realLines(now))).toBe(true);
        expect(state().message).toMatch(/1 pattern was rebuilt in the current form/);
        expect(state().undo).toHaveLength(1);
        undoSketch();
        expect(construction(state().geometry)).toBe(4);
        expect(state().geometry.patterns?.[0].frame).toBeUndefined();
    });

    it('leaves a pattern whose instances a relation of the user refers to', () => {
        const g = oldPattern();
        g.constraints.push({ id: 'mine', kind: 'horizontal', line: 'copy2' });
        open(sketchOf(g));
        expect(construction(state().geometry)).toBe(4);
        expect(state().undo).toHaveLength(0);
        expect(state().message).toMatch(/1 pattern in the old form was left as it is \(relations or dimensions refer/);
    });

    it('leaves a pattern whose rebuild would move its instances, and one a feature uses a line of', () => {
        const g = oldPattern();
        g.patterns![0] = { ...g.patterns![0], options: { ...g.patterns![0].options, angle: 180 } };
        open(sketchOf(g));
        expect(construction(state().geometry)).toBe(4);
        expect(state().message).toMatch(/would move its instances/);
        closeSketch(true);
        expect(rebuildOldPatterns(oldPattern(), new Set(['copy1'])).left).toEqual([{ id: 'pat1', reason: 'referred' }]);
    });

    it('leaves patterns of the current form alone', () => {
        const g = oldPattern();
        const first = rebuildOldPatterns(g).g;
        const again = rebuildOldPatterns(first);
        expect(again.rebuilt).toBe(0);
        expect(again.left).toHaveLength(0);
        expect(again.g).toBe(first);
    });

    it('rebuilds the old circular pattern of the owner\'s sketch (read only; skipped without the file)', async (ctx) => {
        // Node's fs, named so the web build's types need not know it.
        const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':')) as {
            existsSync(p: URL): boolean; readFileSync(p: URL, encoding: 'utf8'): string;
        };
        const file = new URL('../../../projects/johnybot.json', import.meta.url);
        if (!fs.existsSync(file)) {
            ctx.skip();
            return;
        }
        const project = JSON.parse(fs.readFileSync(file, 'utf8')) as { parts: { id: string; name: string; features: { id: string; op: string; sketch?: Sketch }[] }[] };
        const part = project.parts.find((p) => p.name === 'Part 1')!;
        const sketch = part.features.find((f) => f.id === 'sketch-1')!.sketch!;
        const before = sketch.geometry!;
        expect(construction(before)).toBe(591);
        expect(before.constraints).toHaveLength(866);
        useStudio.setState({ current: 'johnybot-test', history: { parts: [part] } as never });
        startSketch(part.id, 'sketch', { partId: part.id, featureId: 'sketch-1', sketch });
        const now = state().geometry;
        expect(state().message).toMatch(/1 pattern was rebuilt/);
        expect(construction(now)).toBe(5);
        expect(now.constraints).toHaveLength(14);
        expect(realLines(now)).toHaveLength(352);
        expect(sameLines(realLines(before), realLines(now))).toBe(true);
    }, 300_000);
});
