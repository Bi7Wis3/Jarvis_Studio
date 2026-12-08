import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEW, type Feature, type Part, type Project } from '@jarvis/core';
import type { CadKernel, MeshData, MeshWithChange } from './cad/kernel.js';
import { MeshService } from './meshes.js';

const mesh = (): MeshData => ({
    positions: new Float32Array(9), normals: new Float32Array(9), indices: Uint32Array.from([0, 1, 2]), edges: new Float32Array(0),
    triFace: new Uint32Array(1), segEdge: new Uint32Array(0),
});

/** A kernel whose mesh jobs the test finishes by hand; previews answer at once and are counted. */
class FakeKernel {
    jobs: { resolve: (m: MeshData) => void }[] = [];
    previews = 0;

    /** Set by a test: the job running is one nobody wants, held up in a slow step. */
    stuck = false;

    get busy(): boolean {
        return this.jobs.length > 0;
    }

    mesh(): Promise<MeshData> {
        return new Promise((resolve) => this.jobs.push({ resolve }));
    }

    meshWithChange(): Promise<MeshWithChange> {
        this.previews++;
        return Promise.resolve({ mesh: mesh(), change: null } as MeshWithChange);
    }
}

const fillet = (radius: number): Feature => ({ id: 'f', op: 'fillet', radius, edges: 'vertical' });
const part = (id: string, radius: number): Part => ({
    id, name: id, shape: { kind: 'box', size: [20, 20, 20], radius: 0 }, position: [0, 0, 0], rotation: [0, 0, 0],
    material: { color: '#cccccc', metalness: 0, roughness: 0.5 }, features: [fillet(radius)],
});
const project = (a: number, b: number): Project => ({ name: 'Two', parts: [part('a', a), part('b', b)], view: { ...DEFAULT_VIEW } });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the kernel a tool preview is built by', () => {
    it('is the main one while it is free or rebuilding that part, and the spare one while it builds other parts', async () => {
        const main = new FakeKernel();
        const spare = new FakeKernel();
        let started = 0;
        const service = new MeshService(main as unknown as CadKernel, () => undefined, () => {
            started++;
            return spare as unknown as CadKernel;
        });
        const range = { from: 0, to: 0 };
        // Both parts wait to be built: a preview of either stays with the main kernel.
        service.update(project(1, 6));
        await tick();
        await service.preview(part('a', 2), project(2, 6), range);
        expect([main.previews, spare.previews, started]).toEqual([1, 0, 0]);
        // Part a is built, b still is not: a preview of a goes to the spare kernel, one of b stays.
        main.jobs.shift()!.resolve(mesh());
        await tick();
        expect(main.busy).toBe(true);
        await service.preview(part('a', 3), project(3, 6), range);
        expect([main.previews, spare.previews, started]).toEqual([1, 1, 1]);
        await service.preview(part('b', 5), project(1, 5), range);
        expect([main.previews, spare.previews]).toEqual([2, 1]);
        // Nothing left to build: the main kernel again.
        main.jobs.shift()!.resolve(mesh());
        await tick();
        expect(main.busy).toBe(false);
        await service.preview(part('a', 4), project(4, 6), range);
        expect([main.previews, spare.previews]).toEqual([3, 1]);
    });
});

describe('a build for the view that waits behind a slow step nobody wants', () => {
    it('is built by the spare kernel meanwhile, and the main kernel then drops its own', async () => {
        const main = new FakeKernel();
        const spare = new FakeKernel();
        const shown: (string | null)[] = [];
        const stale: (() => boolean)[] = [];
        main.mesh = (...args: unknown[]) => {
            stale.push((args[4] as { stale: () => boolean }).stale);
            return new Promise((resolve) => main.jobs.push({ resolve }));
        };
        const service = new MeshService(main as unknown as CadKernel, (status) => shown.push(status.keys.a ?? null), () => spare as unknown as CadKernel);
        const one: Project = { name: 'One', parts: [part('a', 1)], view: { ...DEFAULT_VIEW } };
        // The full part: asked of the main kernel, which is long at it.
        service.update(one);
        await tick();
        expect(spare.jobs).toHaveLength(0);
        // Rolled back to before the fillet: the main kernel is stuck in the step it was on.
        main.stuck = true;
        service.update({ ...one, view: { ...DEFAULT_VIEW, rollback: { partId: 'a', count: 0 } } });
        await new Promise((resolve) => setTimeout(resolve, 1000));
        expect(spare.jobs).toHaveLength(1);
        spare.jobs.shift()!.resolve(mesh());
        await tick();
        await tick();
        // The rolled-back part is shown, and the main kernel's copy of that build is no longer wanted.
        expect(shown[shown.length - 1]).toBeTruthy();
        expect(stale[stale.length - 1]()).toBe(true);
    });
});
