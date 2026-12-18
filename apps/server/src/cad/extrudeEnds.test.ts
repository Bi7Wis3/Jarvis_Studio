// Extrude end conditions that go up to something picked: vertex or edge, surface, offset from surface, body.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PRINT, type Feature, type Shape, type Sketch, type Vec3 } from '@jarvis/core';
import { CadKernel, type MeshData } from './kernel.js';

const SLOW = 120_000;
let kernel: CadKernel;
beforeAll(() => {
    kernel = CadKernel.start();
});
afterAll(async () => {
    await kernel.close();
});

/** `beyond`: only what lies past that x (a separate lump). */
function volume(m: MeshData, beyond = -Infinity): number {
    const p = m.positions;
    let v = 0;
    for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t] * 3, m.indices[t + 1] * 3, m.indices[t + 2] * 3];
        if (p[a] < beyond) continue;
        v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
            + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return v / 6;
}

const rect = (center: [number, number], width: number, height: number) => ({ kind: 'rect' as const, center, width, height });
const poly = (points: [number, number][]) => ({ kind: 'polygon' as const, points });
const step = (f: object): Feature => f as Feature;
const base = (sketch: Sketch, distance: number, direction = 'normal'): Feature =>
    step({ id: 'base', op: 'extrude', mode: 'add', sketch, distance, direction });
const none: Shape = { kind: 'empty' } as Shape;

async function grown(features: Feature[], last: object): Promise<number> {
    const [a, b] = await Promise.all([kernel.mesh({ shape: none, features }, DEFAULT_PRINT), kernel.mesh({ shape: none, features: [...features, step(last)] }, DEFAULT_PRINT)]);
    return volume(b) - volume(a);
}

// A block 40 x 20 x 10 high (x -20..20, z -10..10) and, beside it, a wedge whose top climbs from y 10 to y 20.
const block = base({ plane: 'top', profiles: [rect([0, 0], 40, 20)] }, 10);
const top = (profiles: Sketch['profiles']): Sketch => ({ plane: 'top', profiles });
/** A 4 x 4 boss beside the block, standing on the floor. */
const beside = { id: 'e', op: 'extrude', mode: 'add', sketch: top([rect([30, 0], 4, 4)]) };

describe('extrude up to something picked', () => {
    it('stops level with a vertex, a straight edge and a round edge', async () => {
        expect(await grown([block], { ...beside, end: 'upToVertex', to: { vertex: [20, 10, 10] } })).toBeCloseTo(160, 3);
        expect(await grown([block], { ...beside, end: 'upToVertex', to: { edge: [0, 10, 10] } })).toBeCloseTo(160, 3);
        const disc = base(top([{ kind: 'circle', center: [0, 0], radius: 8 }]), 7);
        expect(await grown([disc], { ...beside, end: 'upToVertex', to: { edge: [8, 7, 0] } })).toBeCloseTo(112, 3);
        await expect(grown([block], { ...beside, end: 'upToVertex', to: { edge: [20, 5, 10] } })).rejects.toThrow(/not parallel/);
        await expect(grown([block], { ...beside, direction: 'reverse', end: 'upToVertex', to: { vertex: [20, 10, 10] } })).rejects.toThrow(/behind/);
    }, SLOW);

    it('follows the vertex when the part before it changes', async () => {
        const corner = { vertex: [20, 10, 10], faces: [{ at: [0, 10, 0], normal: [0, 1, 0] }, { at: [20, 5, 0], normal: [1, 0, 0] }, { at: [0, 5, 10], normal: [0, 0, 1] }] };
        const taller = { ...block, distance: 15 } as Feature;
        expect(await grown([taller], { ...beside, end: 'upToVertex', to: corner })).toBeCloseTo(240, 3);
    }, SLOW);

    // The wedge: drawn on front, x -20..20, its top from (−20, 10) to (20, 20); 20 deep (z 0..20).
    const wedge = base({ plane: 'front', profiles: [poly([[-20, 0], [20, 0], [20, 20], [-20, 10]])] }, 20);
    const slope: { face: { at: Vec3; normal: Vec3 } } = { face: { at: [0, 15, 10], normal: [-0.25 / Math.hypot(0.25, 1), 1 / Math.hypot(0.25, 1), 0] } };

    it('goes up to a flat face, extended past its own edges, and short of or past it by an offset', async () => {
        // Over x 28..32 the extended slope is at y 22.5 on average.
        expect(await grown([wedge], { ...beside, end: 'upToSurface', to: slope })).toBeCloseTo(16 * 22.5, 2);
        const up = Math.hypot(0.25, 1);
        const offset = { ...beside, end: 'offsetFromSurface', to: slope, offset: 2 };
        expect(await grown([wedge], offset)).toBeCloseTo(16 * (22.5 - 2 * up), 2);
        expect(await grown([wedge], { ...offset, offsetReverse: true })).toBeCloseTo(16 * (22.5 + 2 * up), 2);
        expect(await grown([wedge], { ...offset, translateSurface: true })).toBeCloseTo(16 * 20.5, 2);
        // Up to a side face that runs along the extrusion: never reached.
        await expect(grown([wedge], { ...beside, end: 'upToSurface', to: { face: { at: [20, 5, 10], normal: [1, 0, 0] } } })).rejects.toThrow(/never reaches/);
        // The slope meets the floor at x = -60: a profile across that line starts on both sides of it.
        await expect(grown([wedge], { ...beside, sketch: top([rect([-60, 0], 4, 4)]), end: 'upToSurface', to: slope })).rejects.toThrow(/crosses/);
    }, SLOW);

    it('goes up to a base plane and a plane step, in a second direction too, and with a draft', async () => {
        const plane = step({ id: 'p', op: 'plane', definition: { kind: 'offset', base: 'top', distance: 12 } });
        expect(await grown([block, plane], { ...beside, end: 'upToSurface', to: { plane: { planeRef: 'p' } } })).toBeCloseTo(16 * 12, 3);
        expect(await grown([block, plane], { ...beside, sketch: { ...top([rect([30, 0], 4, 4)]), offset: 5 }, end: 'upToSurface', to: { plane: { planeRef: 'p' } },
            second: { end: 'upToSurface', to: { plane: 'top' } } })).toBeCloseTo(16 * 12, 3);
        const a = await grown([wedge], { ...beside, end: 'upToSurface', to: slope, draft: 5, draftOutward: true });
        expect(a).toBeGreaterThan(16 * 22.5 * 1.5);
    }, SLOW);

    it('cuts up to a face: a pocket from the top down to a level below', async () => {
        const cut = { id: 'c', op: 'extrude', mode: 'cut', direction: 'reverse', sketch: { ...top([rect([-10, -10], 4, 4)]), offset: 30 },
            end: 'offsetFromSurface', to: { face: { at: [0, 0, 10], normal: [0, -1, 0] } }, offset: 3 };
        // Over x -12..-8 the slope is at 12.5; the floor of the pocket is 3 above the underside.
        expect(await grown([wedge], cut)).toBeCloseTo(-16 * 9.5, 2);
    }, SLOW);

    it('goes up to a cylinder from outside and from inside its hole', async () => {
        // A cylinder of radius 10 along x, axis at y 30: a 4 x 4 post from the floor meets it from below.
        const rod = base({ plane: 'right', profiles: [{ kind: 'circle', center: [0, 30], radius: 10 }] }, 20);
        const post = { id: 'e', op: 'extrude', mode: 'add', sketch: top([rect([30, 0], 4, 4)]), end: 'upToSurface', to: { face: { at: [10, 20, 0], normal: [0, -1, 0] } } };
        // Height over |z| <= 2: 30 - sqrt(100 - z²), outside the rod's own length (extended).
        const mean = (r: number): number => (2 * Math.sqrt(r * r - 4) + r * r * Math.asin(2 / r)) / 4;
        const lump = async (last: object) => volume(await kernel.mesh({ shape: none, features: [rod, step(last)] }, DEFAULT_PRINT), 25);
        expect(await lump(post)).toBeCloseTo(16 * (30 - mean(10)), 0);
        expect(await lump({ ...post, end: 'offsetFromSurface', offset: 2 })).toBeCloseTo(16 * (30 - mean(12)), 0);
        // A tube: from its axis out to the wall of the hole.
        const tube = base({ plane: 'right', profiles: [{ kind: 'circle', center: [0, 30], radius: 10 }, { kind: 'circle', center: [0, 30], radius: 6 }] }, 20);
        const spoke = { id: 'e', op: 'extrude', mode: 'add', sketch: { ...top([rect([10, 0], 4, 4)]), offset: 30 }, end: 'upToSurface', to: { face: { at: [10, 36, 0], normal: [0, -1, 0] } } };
        expect(await grown([tube], spoke)).toBeCloseTo(16 * mean(6), 0);
        // Wider than the cylinder: part of the profile would go past.
        await expect(grown([rod], { ...post, sketch: top([rect([30, 0], 4, 30)]) })).rejects.toThrow(/does not meet it everywhere/);
    }, SLOW);

    it('goes up to a sphere and to a body', async () => {
        const ball = step({ id: 'b', op: 'add', shape: { kind: 'sphere', radius: 8 }, position: [30, 20, 0], rotation: [0, 0, 0] });
        const to = { face: { at: [30, 12, 0], normal: [0, -1, 0] } };
        const bySurface = await grown([block, ball], { ...beside, end: 'upToSurface', to });
        expect(bySurface).toBeGreaterThan(16 * 12);
        expect(bySurface).toBeLessThan(16 * 12.4);
        expect(await grown([block, ball], { ...beside, end: 'upToBody', to })).toBeCloseTo(bySurface, 1);
        await expect(grown([block, ball], { ...beside, sketch: top([rect([30, 0], 4, 40)]), end: 'upToBody', to })).rejects.toThrow(/does not meet it everywhere/);
    }, SLOW);

    it('up to next: stops level with the edge the profile runs along, when no face is ahead', async () => {
        // A triangle standing against the side of a block 20 x 16 x 20.5, drawn level with the block's underside.
        const plate = base({ plane: 'front', profiles: [rect([0, 0], 20, 16)] }, 20.5);
        const tri = { id: 'e', op: 'extrude', mode: 'add', end: 'upToNext',
            sketch: { plane: 'top', offset: -8, profiles: [poly([[10, 0], [12, 0], [23.835680518387306, -20.5], [10, -20.5]])] } };
        const area = ((2 + 13.835680518387306) / 2) * 20.5;
        expect(await grown([plate], tri)).toBeCloseTo(area * 16, 1);
        // A step in the side: the nearest edge, not the top one.
        const stepped = base({ plane: 'front', profiles: [poly([[-10, -8], [10, -8], [10, -2], [5, -2], [5, 8], [-10, 8]])] }, 20.5);
        expect(await grown([stepped], tri)).toBeCloseTo(area * 6, 1);
        // With a draft, and a profile partly under a ledge: level with the ledge's edge.
        const drafted = await grown([plate], { ...tri, draft: 2 });
        expect(drafted).toBeLessThan(area * 16);
        expect(drafted).toBeGreaterThan(area * 16 * 0.8);
        const ledge = base({ plane: 'front', profiles: [poly([[0, 0], [5, 0], [5, 10], [20, 10], [20, 15], [0, 15]])] }, 20);
        const under = { id: 'e', op: 'extrude', mode: 'add', end: 'upToNext', sketch: { plane: 'top', profiles: [rect([20, -10], 6, 4)] } };
        expect(await grown([ledge], under)).toBeCloseTo(24 * 10, 2);
        // Standing free of the block there is still nothing to stop at.
        await expect(grown([plate], { ...tri, sketch: { plane: 'top', offset: -8, profiles: [rect([30, -10], 4, 4)] } })).rejects.toThrow(/nothing ahead/);
    }, SLOW);

    it('says what is missing', async () => {
        await expect(grown([block], { ...beside, end: 'upToSurface' })).rejects.toThrow(/pick what it goes up to/);
        await expect(grown([block], { ...beside, end: 'upToSurface', to: { face: { at: [0, 50, 0], normal: [1, 0, 0] } } })).rejects.toThrow(/no longer on the part/);
        await expect(kernel.mesh({ shape: none, features: [step({ ...beside, end: 'upToBody', to: { face: { at: [0, 0, 0] } } })] }, DEFAULT_PRINT)).rejects.toThrow(/no body yet/);
    }, SLOW);
});
