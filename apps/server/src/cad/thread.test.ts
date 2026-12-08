import { beforeAll, describe, expect, it } from 'vitest';
import { makeBox, measureVolume } from 'replicad';
import { DEFAULT_PRINT, type Feature } from '@jarvis/core';
import { buildPartial, initOC, isValid } from './build.js';
import { threadRidge, type RidgeSpec } from './thread.js';

const SLOW = 300_000;

beforeAll(async () => {
    await initOC();
}, SLOW);

/** Pappus: the profile's area times the path of its centroid, per turn. */
function pappus(spec: RidgeSpec): number {
    const { rBase, rCrest, wBase, wCrest } = spec;
    const area = ((wBase + wCrest) / 2) * Math.abs(rBase - rCrest);
    const centroid = (rBase * (2 * wBase + wCrest) + rCrest * (wBase + 2 * wCrest)) / (3 * (wBase + wCrest));
    return area * 2 * Math.PI * centroid * (spec.height / (spec.lead ?? spec.pitch));
}

describe('thread ridges', () => {
    it('sweeps a long ridge to its exact volume (one helix edge per turn)', () => {
        // 40.3 turns of an internal M5.87 x 0.8 ridge: one long helix edge came out 7% off; a turn each stays exact.
        const pitch = 0.8;
        const rMajor = 5.866 / 2;
        const rBase = rMajor + 0.02;
        const rCrest = rMajor - (1.0825 * pitch) / 2;
        const wCrest = pitch / 4;
        const spec: RidgeSpec = { pitch, rBase, rCrest, wBase: wCrest + 2 * (rBase - rCrest) * Math.tan(Math.PI / 6), wCrest, y0: 0, height: 40.3 * pitch };
        const volume = measureVolume(threadRidge(spec, true).shape);
        expect(Math.abs(volume - pappus(spec))).toBeLessThan(pappus(spec) * 1e-4);
    }, SLOW);
});

// A block 20 x 20 x 20 with an 8 mm hole along -X from x = 10.
const part = (thread: Partial<Extract<Feature, { op: 'thread' }>>) => ({
    shape: { kind: 'box' as const, size: [20, 20, 20] as [number, number, number], radius: 0 },
    features: [
        { id: 'h', op: 'hole', spec: { kind: 'plain', diameter: 8 }, position: [10, 0, 0], direction: [-1, 0, 0] },
        { id: 't', op: 'thread', kind: 'internal', at: [10, 4.1, 0], pitch: 1.5, length: 12, ...thread },
    ] as Feature[],
});

describe('thread steps', () => {
    const taken = (thread: Partial<Extract<Feature, { op: 'thread' }>>): number => {
        const drilled = buildPartial({ ...part({}), features: part({}).features.slice(0, 1) }, DEFAULT_PRINT);
        const built = buildPartial(part(thread), DEFAULT_PRINT);
        expect(built.error).toBeNull();
        return measureVolume(drilled.shape!) - measureVolume(built.shape!);
    };

    it('keeps every start of a multi-start thread that is trimmed to the hole', () => {
        // Two starts at the same pitch take what one start takes, trimmed (started 2 mm outside the hole) or not.
        for (const trimmed of [{}, { length2: 2 }]) {
            const one = taken(trimmed);
            const two = taken({ ...trimmed, starts: 2 });
            expect(Math.abs(two - one)).toBeLessThan(one * 0.02);
        }
    }, SLOW);
});

describe('a thread through a hole that comes out through a slanted face', () => {
    it('taps on out through the slope, past where the hole itself ends', () => {
        // The block's 8 mm hole along -X from x = 10 comes out through a 45° face (x = y - 4): its wall ends at x = -8
        // (y = -4) at the deepest, but between the hole and the thread's major diameter the slope runs on further.
        const wedge: Feature = { id: 'w', op: 'extrude', mode: 'cut', distance: 30, direction: 'symmetric',
            sketch: { plane: 'front', profiles: [{ kind: 'polygon', points: [[-11, -7], [-11, 11], [7, 11]] }] } };
        const base = part({ length: 30 });
        const drilled = buildPartial({ ...base, features: [base.features[0], wedge] }, DEFAULT_PRINT);
        const threaded = buildPartial({ ...base, features: [base.features[0], wedge, base.features[1]] }, DEFAULT_PRINT);
        expect(threaded.error).toBeNull();
        expect(isValid(threaded.shape!)).toBe(true);
        // Material taken past the hole's deepest end: the grooves run out through the slope instead of stopping square.
        const past = drilled.shape!.cut(threaded.shape!).intersect(makeBox([-9.5, -7, -7], [-8.05, 7, 7]));
        expect(past.solids.length ? measureVolume(past) : 0).toBeGreaterThan(0.05);
    }, SLOW);

    it('leaves a valid part when the mouth was rounded before threading, so later fillets still work', () => {
        // The same hole with its mouth rounded first (0.5 mm), then threaded, then a corner of the block rounded.
        const wedge: Feature = { id: 'w', op: 'extrude', mode: 'cut', distance: 30, direction: 'symmetric',
            sketch: { plane: 'front', profiles: [{ kind: 'polygon', points: [[-11, -7], [-11, 11], [7, 11]] }] } };
        const mouth: Feature = { id: 'm', op: 'fillet', radius: 0.5, edges: 'vertical', at: [[0, 4, 0]], faces: [], tangent: true } as Feature;
        const corner: Feature = { id: 'c', op: 'fillet', radius: 2, edges: 'vertical', at: [[10, -10, 0]], faces: [], tangent: true } as Feature;
        const base = part({ length: 30 });
        const built = buildPartial({ ...base, features: [base.features[0], wedge, mouth, base.features[1], corner] }, DEFAULT_PRINT);
        expect(built.error).toBeNull();
        expect(isValid(built.shape!)).toBe(true);
    }, SLOW);
});

describe('a thread in a hole drilled into a round wall', () => {
    // A hub 20 mm across (its axis along Y) with two 4 mm holes drilled in from its side, one along -X and one along +Z.
    // Their mouths on the hub are saddle-shaped, not circles; each borders the hole and the hub.
    const edgeX: [number, number, number] = [Math.sqrt(100 - 4), 0, 2];
    const edgeZ: [number, number, number] = [2, 0, -Math.sqrt(100 - 4)];
    const hub = (thread: Partial<Extract<Feature, { op: 'thread' }>> | null) => ({
        shape: { kind: 'cylinder' as const, radius: 10, height: 20 },
        features: [
            { id: 'h1', op: 'hole', spec: { kind: 'plain', diameter: 4 }, position: [10, 0, 0], direction: [-1, 0, 0], depth: 8 },
            { id: 'h2', op: 'hole', spec: { kind: 'plain', diameter: 4 }, position: [0, 0, -10], direction: [0, 0, 1], depth: 8 },
            ...(thread ? [{ id: 't', op: 'thread', kind: 'internal', at: edgeX, pitch: 0.7, length: 5, ...thread }] : []),
        ] as Feature[],
    });

    it('threads the hole from its mouth, and each of several picked mouths', () => {
        const drilled = buildPartial(hub(null), DEFAULT_PRINT);
        expect(drilled.error).toBeNull();
        const one = buildPartial(hub({}), DEFAULT_PRINT);
        expect(one.error).toBeNull();
        expect(isValid(one.shape!)).toBe(true);
        const cut = drilled.shape!.cut(one.shape!);
        const taken = measureVolume(cut);
        expect(taken).toBeGreaterThan(0.5);
        // All of it round the first hole, from the mouth's outermost point inward.
        const near = cut.intersect(makeBox([4, -3.5, -3.5], [10.5, 3.5, 3.5]));
        expect(Math.abs(measureVolume(near) - taken)).toBeLessThan(taken * 0.01);
        const both = buildPartial(hub({ alsoAt: [edgeZ] }), DEFAULT_PRINT);
        expect(both.error).toBeNull();
        expect(isValid(both.shape!)).toBe(true);
        expect(Math.abs(measureVolume(drilled.shape!.cut(both.shape!)) - 2 * taken)).toBeLessThan(taken * 0.05);
    }, SLOW);

    it('says the edge is on a hole when an external thread is asked on it', () => {
        const built = buildPartial(hub({ kind: 'external' }), DEFAULT_PRINT);
        expect(built.error).toMatch(/on a hole: use an internal thread/);
    }, SLOW);
});
