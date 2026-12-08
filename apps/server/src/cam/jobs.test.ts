import type { MachiningSettings } from '@jarvis/core/settings';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
    newTool, num, TurnSimulation, turnCompare, turnToolpath, unitScale, type CamOperation, type MillOperation, type TurnOperation,
} from '@jarvis/core/cam';
import type { Part, Project } from '@jarvis/core';
import type { CadKernel } from '../cad/kernel.js';
import type { MeshService } from '../meshes.js';
import type { ProjectStore } from '../store.js';
import { CamJobs } from './jobs.js';
import { MachineStore } from './machineStore.js';
import { ToolStore } from './toolStore.js';

const dir = mkdtempSync(join(tmpdir(), 'cam-jobs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** One part at x = 100, a 40 x 10 x 20 mm block about its own origin (or the mesh given, as triangles). */
function setup(mesh?: Float32Array, protectedDir?: string) {
    const part = { id: 'p', name: 'Block', position: [100, 0, 0], rotation: [0, 0, 0], features: [] } as unknown as Part;
    let project = { name: 'Test', parts: [part], view: {} } as unknown as Project;
    const store = {
        get: () => project,
        mutate: (change: (draft: Project) => void) => {
            const draft = structuredClone(project);
            change(draft);
            project = draft;
        },
    } as unknown as ProjectStore;
    const meshes = {
        ready: async () => { },
        meshFor: () => ({ positions: mesh ?? new Float32Array([-20, 0, -10, 20, 10, 10]) }),
    } as unknown as MeshService;
    const tools = new ToolStore(join(dir, `${Math.random()}.json`));
    const library = tools.addLibrary('Mills');
    const tool = newTool('flat end mill', 't1', 1);
    tools.saveTool(library.id, tool);
    // Stands in for the kernel: a 6 mm hole through the block at x 5, z 2 of the part, and the block's top face.
    const kernel = {
        camGeometry: async (_part: unknown, _print: unknown, _frame: unknown, picks: { faces: { at: number[] }[] }) => picks.faces[0].at[1] === 99
            ? { regions: [], holes: [], problems: ['Face 1 was not found on the model (it may have changed)'] }
            : picks.faces[0].at[1] === 10
                ? { regions: [{ z: -1, outer: [[-20, -10], [20, -10], [20, 10], [-20, 10]], holes: [] }], holes: [], problems: [] }
                : { regions: [], holes: [{ x: 5, y: -2, diameter: 6, top: -1, bottom: -11, through: true }], problems: [] },
    } as unknown as CadKernel;
    const machines = new MachineStore(join(dir, `${Math.random()}-machines.json`));
    machines.save({ id: 'm1', name: 'Small', maker: '', kind: 'milling', travel: [30, 0, 0], maxRpm: 0, maxFeed: 0, post: 'grbl' });
    return new CamJobs(store, meshes, tools, kernel, machines, () => machining, protectedDir);
}

/** The same project and stores in a new CamJobs, as after a restart of the server. */
function restarted(jobs: CamJobs): CamJobs {
    const o = jobs as unknown as { store: ProjectStore; meshes: MeshService; tools: ToolStore; kernel: CadKernel; machines: MachineStore; protectedDir?: string };
    return new CamJobs(o.store, o.meshes, o.tools, o.kernel, o.machines, () => machining, o.protectedDir);
}

/** Options > Machining, as the tests set it. */
let machining: MachiningSettings = { tolerance3d: 0.001, modelAccuracy: 'standard' };

describe('CAM jobs', () => {
    it('starts a new 3D operation with the tolerance from the options, and leaves it alone afterwards', () => {
        const jobs = setup();
        machining = { tolerance3d: 0.0005, modelAccuracy: 'standard' };
        const { job, operation } = jobs.saveOperation(undefined, { toolId: 't1', type: 'parallel3d' });
        expect((operation as unknown as { parallel: { tolerance: number } }).parallel.tolerance).toBe(0.0005);
        machining = { tolerance3d: 0.001, modelAccuracy: 'standard' };
        const again = jobs.saveOperation(job.id, { id: operation.id, name: 'Finish' }).operation;
        expect((again as unknown as { parallel: { tolerance: number } }).parallel.tolerance).toBe(0.0005);
        // Roughing and 2D operations keep their own starting tolerance.
        const rough = jobs.saveOperation(job.id, { toolId: 't1', type: 'pocket3d' }).operation;
        expect((rough as unknown as { pocket3d: { tolerance: number } }).pocket3d.tolerance).toBe(0.02);
        const face = jobs.saveOperation(job.id, { toolId: 't1' }).operation;
        expect((face as unknown as { face: { tolerance: number } }).face.tolerance).toBe(0.01);
    });

    it('adds a project operation with the options tolerance, saved with its settings, and asks for edges', async () => {
        const jobs = setup();
        const { job, operation } = jobs.saveOperation(undefined, { type: 'project3d', toolId: 't1' });
        expect(operation).toMatchObject({ type: 'project3d', name: 'Project1', geometry: { faces: [] }, project: { tolerance: 0.001, axialOffset: 0, bothWays: true } });
        expect((await jobs.preview(job)).operations[0].error).toBe('Pick the edges or sketches to project');
        const cut = jobs.saveOperation(job.id, { id: operation.id, project: { axialOffset: -0.2, axialPasses: true, stepdowns: 2 } });
        expect(cut.operation).toMatchObject({ project: { axialOffset: -0.2, axialPasses: true, stepdowns: 2, tolerance: 0.001 } });
        expect(() => jobs.saveOperation(job.id, { id: operation.id, project: { stepdowns: 0 } })).toThrow();
        // The pass options and fillets start off and are kept when set.
        expect(operation).toMatchObject({ project: { upDownMilling: 'any', minimumFragmentLength: 0, fragmentExtension: 0, leadInRadius: 0, leadOutRadius: 0, fillets: false } });
        const shaped = jobs.saveOperation(job.id, { id: operation.id, project: { upDownMilling: 'up', upDownShallowAngle: 10, leadInRadius: 1, fillets: true, filletRadius: 4 } });
        expect(shaped.operation).toMatchObject({ project: { upDownMilling: 'up', upDownShallowAngle: 10, leadInRadius: 1, fillets: true, filletRadius: 4 } });
        expect(() => jobs.saveOperation(job.id, { id: operation.id, project: { upDownMilling: 'sideways' } })).toThrow();
    });

    it('adds a flow operation with the options tolerance, saved with its settings, and asks for faces', async () => {
        const jobs = setup();
        const { job, operation } = jobs.saveOperation(undefined, { type: 'flow3d', toolId: 't1' });
        expect(operation).toMatchObject({ type: 'flow3d', name: 'Flow1', geometry: { faces: [] }, flow: { tolerance: 0.001, isoDirection: 'u', numberOfStepovers: 5, bothWays: true, upDownMilling: 'any', fragmentExtension: 0 } });
        expect((await jobs.preview(job)).operations[0].error).toBe('Pick the faces to follow');
        const changed = jobs.saveOperation(job.id, { id: operation.id, flow: { isoDirection: 'v', numberOfStepovers: 12, leadInRadius: 1 } });
        expect(changed.operation).toMatchObject({ flow: { isoDirection: 'v', numberOfStepovers: 12, leadInRadius: 1, tolerance: 0.001 } });
        expect(() => jobs.saveOperation(job.id, { id: operation.id, flow: { isoDirection: 'w' } })).toThrow();
        expect(() => jobs.saveOperation(job.id, { id: operation.id, flow: { numberOfStepovers: 0 } })).toThrow();
        expect(() => jobs.saveOperation(job.id, { id: operation.id, flow: { numberOfStepovers: 2.5 } })).toThrow();
    });

    it('traces a whole sketch chosen without edges, read off the saved sketch without the kernel', async () => {
        const jobs = setup();
        const sketch = {
            id: 'sk', op: 'sketch', name: 'Engraving',
            sketch: { plane: 'top', offset: 10, profiles: [], geometry: { points: [{ id: 'a', u: -5, v: 0 }, { id: 'b', u: 5, v: 0 }], curves: [{ id: 'l', kind: 'line', a: 'a', b: 'b' }], constraints: [] } },
        };
        (jobs as unknown as { store: ProjectStore }).store.mutate((draft) => {
            draft.parts[0].features = [sketch] as unknown as Part['features'];
        });
        const { job } = jobs.saveOperation(undefined, { type: 'trace', toolId: 't1', geometry: { faces: [], sketches: ['sk'] } });
        const traced = (await jobs.preview(job)).operations[0];
        expect(traced.error).toBeNull();
        // The line lies on the block's top (part Y 10), 1 mm under the stock's top.
        expect(traced.path!.lowestZ).toBeCloseTo(-1);
        const gone = jobs.saveOperation(job.id, { id: job.operations[0].id, geometry: { faces: [], sketches: ['nothing'] } });
        expect((await jobs.preview(gone.job)).operations[0].error).toBe('Sketch 1 of the chosen sketches is no longer in the part');
    });

    it('saves a machining boundary and slope limits, and refuses an open sketch line as the boundary', async () => {
        const jobs = setup();
        const line = (id: string, a: string, b: string) => ({ id, kind: 'line', a, b });
        const sketches = [
            { id: 'open', op: 'sketch', name: 'Line', sketch: { plane: 'top', offset: 10, profiles: [], geometry: { points: [{ id: 'a', u: -5, v: 0 }, { id: 'b', u: 5, v: 0 }], curves: [line('l', 'a', 'b')], constraints: [] } } },
            {
                id: 'closed', op: 'sketch', name: 'Square', sketch: {
                    plane: 'top', offset: 10, profiles: [], geometry: {
                        points: [{ id: 'a', u: -5, v: -3 }, { id: 'b', u: 5, v: -3 }, { id: 'c', u: 5, v: 3 }, { id: 'd', u: -5, v: 3 }],
                        curves: [line('1', 'a', 'b'), line('2', 'b', 'c'), line('3', 'c', 'd'), line('4', 'd', 'a')], constraints: [],
                    },
                },
            },
        ];
        (jobs as unknown as { store: ProjectStore }).store.mutate((draft) => {
            draft.parts[0].features = sketches as unknown as Part['features'];
        });
        const { job, operation } = jobs.saveOperation(undefined, { type: 'parallel3d', toolId: 't1' });
        expect(operation).not.toHaveProperty('boundary');
        expect(operation).not.toHaveProperty('slope');
        const saved = jobs.saveOperation(job.id, { id: operation.id, boundary: { mode: 'selection', sketches: ['open'] }, slope: { on: true, to: 45 } });
        expect(saved.operation).toMatchObject({ boundary: { mode: 'selection', containment: 'center', offset: 0, sketches: ['open'] }, slope: { on: true, from: 0, to: 45 } });
        // Kept when something else changes.
        expect(jobs.saveOperation(job.id, { id: operation.id, name: 'Finish' }).operation).toMatchObject({ boundary: { mode: 'selection' }, slope: { to: 45 } });
        expect(() => jobs.saveOperation(job.id, { id: operation.id, boundary: { mode: 'faces' } })).toThrow('boundary mode');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, boundary: { containment: 'beside' } })).toThrow('boundary containment');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, slope: { to: 95 } })).toThrow('slope to');
        // Picked faces and edges for the boundary, the retraction policy and the shaft and holder check are kept.
        const picked = jobs.saveOperation(job.id, {
            id: operation.id, boundary: { faces: [{ at: [1, 2, 3], normal: [0, 0, 1] }], edges: [[4, 5, 6]] },
            linking: { retraction: 'minimum', safeDistance: 0.5 }, shaftHolder: { mode: 'detect' },
        }).operation;
        expect(picked).toMatchObject({ boundary: { faces: [{ at: [1, 2, 3], normal: [0, 0, 1] }], edges: [[4, 5, 6]], sketches: ['open'] }, linking: { retraction: 'minimum', safeDistance: 0.5 },
            shaftHolder: { mode: 'detect', useShaft: true, shaftClearance: 1, useHolder: true, holderClearance: 5 } });
        expect(jobs.saveOperation(job.id, { id: operation.id, shaftHolder: null }).operation).not.toHaveProperty('shaftHolder');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, linking: { retraction: 'sideways' } })).toThrow('retraction');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, shaftHolder: { mode: 'pull' } })).toThrow('mode');
        jobs.saveOperation(job.id, { id: operation.id, boundary: { faces: [], edges: [] }, linking: { retraction: 'full' } });
        expect((await jobs.preview(saved.job)).operations[0].error).toBe('The machining boundary has an open line: only closed outlines can bound the area (pick every edge of a loop)');
        const none = jobs.saveOperation(job.id, { id: operation.id, boundary: { sketches: [] } });
        expect((await jobs.preview(none.job)).operations[0].error).toBe('Pick faces or edges of the part, or tick sketches, for the machining boundary');
        const gone = jobs.saveOperation(job.id, { id: operation.id, boundary: { sketches: ['nothing'] } });
        expect((await jobs.preview(gone.job)).operations[0].error).toBe('Machining boundary: Sketch 1 of the chosen sketches is no longer in the part');
        // A closed outline gets past the boundary: what stops this path is the test's stand-in mesh.
        const closed = jobs.saveOperation(job.id, { id: operation.id, boundary: { sketches: ['closed'] } });
        expect((await jobs.preview(closed.job)).operations[0].error).not.toMatch(/boundary/);
    });

    it('saves rest machining, starting from twice the tool diameter, keeps it, and takes it off with null', () => {
        const jobs = setup();
        const { job, operation } = jobs.saveOperation(undefined, { type: 'parallel3d', toolId: 't1' });
        expect(operation).not.toHaveProperty('rest');
        const diameter = ((operation as unknown as { tool: { body: { diameter: number } } }).tool.body).diameter;
        const saved = jobs.saveOperation(job.id, { id: operation.id, rest: { stockToLeave: 0.1 } });
        expect(saved.operation).toMatchObject({ rest: { diameter: 2 * diameter, cornerRadius: 0, stockToLeave: 0.1 } });
        expect(jobs.saveOperation(job.id, { id: operation.id, rest: { diameter: 12.3456, cornerRadius: 1.0001 } }).operation)
            .toMatchObject({ rest: { diameter: 12.3456, cornerRadius: 1.0001, stockToLeave: 0.1 } });
        expect(jobs.saveOperation(job.id, { id: operation.id, name: 'Finish' }).operation).toMatchObject({ rest: { diameter: 12.3456 } });
        expect(() => jobs.saveOperation(job.id, { id: operation.id, rest: { cornerRadius: 7 } })).toThrow('corner radius must be from 0 to half');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, rest: { diameter: 0 } })).toThrow('rest diameter');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, rest: { stockToLeave: -1 } })).toThrow('rest stockToLeave');
        expect(jobs.saveOperation(job.id, { id: operation.id, rest: null }).operation).not.toHaveProperty('rest');
    });

    it('makes a job with the first operation and posts it', async () => {
        const jobs = setup();
        const { job, operation } = jobs.saveOperation(undefined, { toolId: 't1' });
        expect(jobs.list()).toHaveLength(1);
        const { geometry, operations } = await jobs.preview(job);
        // The part's own frame, wherever it sits in the assembly: top centre of the stock.
        expect(job.part).toBe('p');
        expect(geometry.frame.origin).toEqual([0, 11, 0]);
        expect(operations[0]).toMatchObject({ id: operation.id, error: null });
        const out = await jobs.post(job.id);
        expect(out.fileName).toBe('Test.nc');
        expect(out.code).toContain('M30');
    });

    it('changes only what is given, and reports what is wrong', async () => {
        const jobs = setup();
        const job = jobs.save({ name: 'Top side' });
        jobs.save({ id: job.id, stock: { top: 2 } });
        expect(jobs.job(job.id).stock).toMatchObject({ mode: 'sides', side: 1, top: 2 });
        expect(() => jobs.save({ id: job.id, wcs: { x: '+y' } })).toThrow('X axis');
        const { operation } = jobs.saveOperation(job.id, { toolId: 't1' });
        jobs.saveOperation(job.id, { id: operation.id, heights: { bottom: { mode: 'origin', offset: 3 } } });
        const { operations } = await jobs.preview(jobs.job(job.id));
        expect(operations[0].error).toContain('bottom height is above');
        await expect(jobs.post(job.id)).rejects.toThrow('Face1: The bottom height');
        jobs.removeOperation(job.id, operation.id);
        await expect(jobs.post(job.id)).rejects.toThrow('no operation');
    });

    it('keeps round stock and gives it back in the preview geometry', async () => {
        const jobs = setup();
        const job = jobs.save({ stock: { shape: 'cylinder', axis: 'z', diameter: 50 } });
        expect(jobs.job(job.id).stock).toMatchObject({ shape: 'cylinder', axis: 'z', diameter: 50, side: 1 });
        const { geometry } = await jobs.preview(jobs.job(job.id));
        expect(geometry.round).toMatchObject({ axis: 'z', radius: 25 });
        expect(geometry.stock.max[0] - geometry.stock.min[0]).toBeCloseTo(50);
        expect(() => jobs.save({ id: job.id, stock: { diameter: -1 } })).toThrow('diameter');
        expect(() => jobs.save({ id: job.id, stock: { axis: 'w' } })).toThrow('axis');
    });

    it('warns when the job does not fit its machine', async () => {
        const jobs = setup();
        const { job } = jobs.saveOperation(undefined, { toolId: 't1' });
        expect((await jobs.preview(job)).warnings).toEqual([]);
        const fitted = jobs.save({ id: job.id, machine: 'm1' });
        expect((await jobs.preview(fitted)).warnings[0]).toContain('more than the 30 mm Small travels');
        expect((await jobs.post(job.id)).warnings[0]).toContain('Small');
    });

    it('adds a drill and a contour on picked faces, and says what is wrong with a pick', async () => {
        const jobs = setup();
        const { job, operation } = jobs.saveOperation(undefined, { type: 'drill', toolId: 't1' });
        expect(operation).toMatchObject({ type: 'drill', name: 'Drill1', geometry: { faces: [] } });
        expect((await jobs.preview(job)).operations[0].error).toBe('Pick the holes to drill');
        const picked = jobs.saveOperation(job.id, { id: operation.id, geometry: { faces: [{ at: [5, 5, 2] }] } });
        const drilled = (await jobs.preview(picked.job)).operations[0];
        expect(drilled.error).toBeNull();
        // Down to the hole's bottom, in the machining frame.
        expect(drilled.path!.lowestZ).toBeCloseTo(-11);
        expect(drilled.path!.moves.some((m) => m.to[0] === 5 && m.to[1] === -2 && Math.abs(m.to[2] + 11) < 1e-9)).toBe(true);

        const lost = jobs.saveOperation(job.id, { id: operation.id, geometry: { faces: [{ at: [0, 99, 0] }] } });
        expect((await jobs.preview(lost.job)).operations[0].error).toContain('was not found');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, type: 'face' })).toThrow('cannot be changed');

        const contour = jobs.saveOperation(job.id, { type: 'contour2d', toolId: 't1', geometry: { faces: [{ at: [0, 10, 0], normal: [0, 1, 0] }] } });
        expect(contour.operation.name).toBe('2D Contour1');
        jobs.moveOperation(job.id, contour.operation.id, -1);
        expect(jobs.job(job.id).operations.map((o) => o.type)).toEqual(['contour2d', 'drill']);
        jobs.moveOperation(job.id, contour.operation.id, 5);
        const paths = (await jobs.preview(contour.job)).operations;
        expect(paths[1].error).toBeNull();
        expect(paths[1].path!.moves.some((m) => m.kind === 'cut')).toBe(true);
    });

    it('plans a contour and a pocket from ticked sketches, an open line as an open contour, and old operations as before', async () => {
        const jobs = setup();
        const line = (id: string, a: string, b: string) => ({ id, kind: 'line', a, b });
        const sketches = [
            {
                id: 'box', op: 'sketch', name: 'Box', sketch: {
                    plane: 'top', offset: 10, profiles: [], geometry: {
                        points: [{ id: 'a', u: -12, v: -6 }, { id: 'b', u: 12, v: -6 }, { id: 'c', u: 12, v: 6 }, { id: 'd', u: -12, v: 6 }],
                        curves: [line('1', 'a', 'b'), line('2', 'b', 'c'), line('3', 'c', 'd'), line('4', 'd', 'a')], constraints: [],
                    },
                },
            },
            { id: 'open', op: 'sketch', name: 'Line', sketch: { plane: 'top', offset: 10, profiles: [], geometry: { points: [{ id: 'a', u: -10, v: 0 }, { id: 'b', u: 10, v: 0 }], curves: [line('l', 'a', 'b')], constraints: [] } } },
        ];
        (jobs as unknown as { store: ProjectStore }).store.mutate((draft) => {
            draft.parts[0].features = sketches as unknown as Part['features'];
        });
        const { job, operation: contour } = jobs.saveOperation(undefined, { type: 'contour2d', toolId: 't1', geometry: { faces: [], sketches: ['box'] } });
        const pocket = jobs.saveOperation(job.id, { type: 'pocket2d', toolId: 't1', geometry: { faces: [], sketches: ['box'] } });
        const open = jobs.saveOperation(job.id, { type: 'contour2d', toolId: 't1', geometry: { faces: [], sketches: ['open'] } });
        const result = await jobs.preview(open.job);
        for (const planned of result.operations) {
            expect(planned.error).toBeNull();
            // The sketch lies on the block's top, 1 mm under the stock's top: the bottom is at its height.
            expect(planned.path!.lowestZ).toBeCloseTo(-1, 9);
        }
        const mill = (contour as MillOperation).tool;
        const r = num(mill.body, 'diameter') * unitScale(mill) / 2;
        const cutsOf = (i: number) => result.operations[i].path!.moves.filter((m) => m.kind === 'cut' && Math.abs(m.to[2] + 1) < 1e-9);
        // The sketch's rectangle, 24 x 12 mm, in machining X and Y: the contour runs round it a tool radius out.
        const xs = cutsOf(0).map((m) => m.to[0]);
        const ys = cutsOf(0).map((m) => m.to[1]);
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(24 + 2 * r, 6);
        expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(12 + 2 * r, 6);
        // The pocket stays a tool radius inside it.
        const px = cutsOf(1).map((m) => m.to[0]);
        expect(Math.min(...px) - Math.min(...xs)).toBeCloseTo(2 * r, 6);
        // The open line: one side of it only, a tool radius off, from end to end.
        const side = cutsOf(2);
        const lineY = (Math.max(...ys) + Math.min(...ys)) / 2;
        expect(side.every((m) => Math.abs(Math.abs(m.to[1] - lineY) - r) < 1e-6 && Math.sign(m.to[1] - lineY) === Math.sign(side[0].to[1] - lineY))).toBe(true);
        const moves = result.operations[2].path!.moves;
        const length = moves.reduce((sum, m, i) => m.kind === 'cut' && Math.abs(m.to[2] + 1) < 1e-9 ? sum + Math.hypot(m.to[0] - moves[i - 1].to[0], m.to[1] - moves[i - 1].to[1]) : sum, 0);
        expect(length).toBeCloseTo(20, 6);
        // A pocket cannot take an open line.
        const wrong = jobs.saveOperation(job.id, { id: pocket.operation.id, geometry: { faces: [], sketches: ['open'] } });
        expect((await jobs.preview(wrong.job)).operations[1].error).toBe('A ticked sketch has an open line: only closed outlines can bound a pocket');
        jobs.saveOperation(job.id, { id: pocket.operation.id, geometry: { faces: [], sketches: ['box'] } });

        // Operations saved before the new settings existed plan as before, and keep none of them when saved again.
        const steps = ['finishingStepdowns', 'finishingStepdown', 'evenStepdowns', 'feedOptimization', 'repeatFinishingPass', 'finishFeed', 'finishAtFinalDepth',
            'keepToolDown', 'stayDownDistance', 'liftHeight', 'entryPositions', 'entryPoints', 'predrilled', 'predrilledPoints'];
        const later = { contour: ['reverse', 'tangentialExtension', 'separateEndExtension', 'tangentialEndExtension', 'finishingOverlap', 'ramp', 'rampAngle', 'rampMaxStepdown', 'rampClearance',
            'tabPositioning', 'tabPoints', 'finishingPasses', 'finishingCount', 'finishingStepover', 'bothWays', 'orderByDepth', 'orderByStep', 'preserveOrder', 'taperAngle', 'cornerMode', ...steps],
        pocket: ['rampMaxStepdown', 'finishingOverlap', 'leadIn', 'leadOut', 'sameAsLeadIn', 'finishingCount', 'minRampDiameter', 'rampRadialClearance', 'allowCusps', ...steps] };
        const strip = (op: CamOperation) => {
            const copy = structuredClone(op) as unknown as Record<string, Record<string, unknown>>;
            const key = op.type === 'pocket2d' ? 'pocket' : 'contour';
            for (const name of later[key]) {
                delete copy[key][name];
            }
            // The leads' later keys (vertical radius, perpendicular) go too.
            for (const lead of ['leadIn', 'leadOut']) {
                const l = copy[key][lead] as Record<string, unknown> | undefined;
                delete l?.verticalRadius;
                delete l?.perpendicular;
            }
            return copy as unknown as CamOperation;
        };
        const now = jobs.job(job.id);
        const old = { ...now, operations: now.operations.map(strip) };
        // New operations start with some later settings on (staying down, upright leads, nearest outline next): with
        // those set to how operations cut before them, the fresh operations must cut as the stripped ones.
        const turnOff = (op: CamOperation) => {
            const copy = structuredClone(op) as unknown as Record<string, Record<string, unknown>>;
            const key = op.type === 'pocket2d' ? 'pocket' : 'contour';
            Object.assign(copy[key], { keepToolDown: false, preserveOrder: true });
            for (const lead of ['leadIn', 'leadOut']) {
                const l = copy[key][lead] as Record<string, unknown> | undefined;
                if (l) {
                    l.verticalRadius = 0;
                }
            }
            return copy as unknown as CamOperation;
        };
        const expected = await jobs.preview({ ...now, operations: now.operations.map(turnOff) });
        (jobs as unknown as { store: ProjectStore }).store.mutate((draft) => {
            draft.cam = { jobs: [old] };
        });
        const before = await jobs.preview(old);
        expect(before.operations.map((o) => o.path!.moves)).toEqual(expected.operations.map((o) => o.path!.moves));
        const resaved = jobs.saveOperation(job.id, { id: contour.id, name: 'Renamed' }).operation as unknown as { contour: Record<string, unknown> };
        expect(Object.keys(resaved.contour).filter((k) => later.contour.includes(k))).toEqual([]);
    });

    it('saves the later 2D settings: finishing, stepdowns, tabs at points, rest machining and feed optimization', () => {
        const jobs = setup();
        const { job, operation } = jobs.saveOperation(undefined, { type: 'contour2d', toolId: 't1', geometry: { faces: [{ at: [0, 10, 0], normal: [0, 1, 0] }] } });
        const fresh = operation as unknown as { contour: Record<string, unknown> };
        expect(fresh.contour).toMatchObject({ tabPositioning: 'distance', finishingPasses: false, finishingCount: 1, repeatFinishingPass: false, finishingStepdowns: 0, evenStepdowns: false });
        expect(fresh.contour.feedOptimization).toMatchObject({ on: false, maxChange: 25, radius: 0.25, distance: 1, innerOnly: true });
        const feedOptimization = { on: true, maxChange: 30, radius: 0.5, distance: 2, feed: 77.0001, innerOnly: false };
        const saved = jobs.saveOperation(job.id, {
            id: operation.id, rest: { diameter: 12.0001, cornerRadius: 0.5, stockToLeave: 0.0001 },
            contour: { tabs: true, tabPositioning: 'points', tabPoints: [{ kind: 'face', at: [1, 2, 3] }], finishingPasses: true, finishingCount: 3, finishingStepover: 0.1234,
                repeatFinishingPass: true, finishFeed: 99.5, finishAtFinalDepth: true, finishingStepdowns: 2, finishingStepdown: 0.0001, evenStepdowns: true, feedOptimization },
        }).operation as unknown as { contour: Record<string, unknown>; rest: unknown };
        expect(saved.contour).toMatchObject({ tabPositioning: 'points', tabPoints: [{ kind: 'face', at: [1, 2, 3] }], finishingCount: 3, finishingStepover: 0.1234, finishFeed: 99.5,
            finishAtFinalDepth: true, finishingStepdowns: 2, finishingStepdown: 0.0001, evenStepdowns: true, feedOptimization });
        expect(saved.rest).toEqual({ diameter: 12.0001, cornerRadius: 0.5, stockToLeave: 0.0001 });
        const pocket = jobs.saveOperation(job.id, { type: 'pocket2d', toolId: 't1', pocket: { finishingPass: true, finishingCount: 2, finishFeed: 55, repeatFinishingPass: true }, geometry: { faces: [] } });
        expect((pocket.operation as unknown as { pocket: Record<string, unknown> }).pocket).toMatchObject({ finishingCount: 2, finishFeed: 55, repeatFinishingPass: true });
        expect(() => jobs.saveOperation(job.id, { id: operation.id, contour: { finishingCount: 0 } })).toThrow('contour finishingCount');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, contour: { feedOptimization: { ...feedOptimization, feed: 0 } } })).toThrow('feedOptimization');
        const off = jobs.saveOperation(job.id, { id: operation.id, rest: null }).operation as unknown as { rest?: unknown };
        expect(off.rest).toBeUndefined();
    });

    it('saves linking, entry and pre-drilled positions, contour order and taper, and the later pocket, adaptive, slot and trace settings', () => {
        const jobs = setup();
        const at = [{ kind: 'vertex', at: [1.0001, 2, 3] }];
        const linking = { keepToolDown: true, stayDownDistance: 12.0001, liftHeight: 0.0001, entryPositions: true, entryPoints: at, predrilled: true, predrilledPoints: at };
        const lead = { on: true, radius: 1, sweep: 90, length: 1, perpendicular: true, verticalRadius: 0.0001 };
        const { job, operation } = jobs.saveOperation(undefined, { type: 'contour2d', toolId: 't1', geometry: { faces: [{ at: [0, 10, 0], normal: [0, 1, 0] }] } });
        const contour = { ...linking, leadIn: lead, bothWays: true, orderByDepth: true, orderByStep: true, preserveOrder: true, taperAngle: -2.5001, cornerMode: 'sharp' };
        const saved = jobs.saveOperation(job.id, { id: operation.id, contour }).operation as unknown as { contour: Record<string, unknown> };
        expect(saved.contour).toMatchObject(contour);
        expect(() => jobs.saveOperation(job.id, { id: operation.id, contour: { taperAngle: 90 } })).toThrow('taperAngle');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, contour: { cornerMode: 'chamfer' } })).toThrow('cornerMode');
        const pocket = { ...linking, rampType: 'predrill', leadOut: lead, minRampDiameter: 0.0001, rampRadialClearance: 0.5, allowCusps: true };
        const p = jobs.saveOperation(job.id, { type: 'pocket2d', toolId: 't1', pocket, geometry: { faces: [] } }).operation as unknown as { pocket: Record<string, unknown> };
        expect(p.pocket).toMatchObject(pocket);
        const adaptive = { stayDownDistance: 3, entryPositions: true, entryPoints: at, predrilled: false, predrilledPoints: [], orderByDepth: true, taperAngle: 1 };
        const a = jobs.saveOperation(job.id, { type: 'adaptive2d', toolId: 't1', adaptive, geometry: { faces: [] } }).operation as unknown as { adaptive: Record<string, unknown> };
        expect(a.adaptive).toMatchObject(adaptive);
        const s = jobs.saveOperation(job.id, { type: 'slot', toolId: 't1', slot: { backoffDistance: 1.0001 }, geometry: { faces: [] } }).operation as unknown as { slot: Record<string, unknown> };
        expect(s.slot.backoffDistance).toBe(1.0001);
        const t = jobs.saveOperation(job.id, { type: 'trace', toolId: 't1', trace: { compensation: 'left' }, geometry: { faces: [], sketches: ['sk'] } }).operation as unknown as { id: string; trace: Record<string, unknown> };
        expect(t.trace.compensation).toBe('left');
        expect(() => jobs.saveOperation(job.id, { id: t.id, trace: { compensation: 'middle' } })).toThrow('compensation');
    });

    it('saves and plans the later drilling cycles, and plans a drill saved before them as before', async () => {
        const jobs = setup();
        const asked: Record<string, unknown>[] = [];
        const kernel = (jobs as unknown as { kernel: { camGeometry: (...args: unknown[]) => Promise<unknown> } }).kernel;
        const read = kernel.camGeometry;
        kernel.camGeometry = (...args: unknown[]) => {
            asked.push(args[4] as Record<string, unknown>);
            return read(...args);
        };
        const { job, operation } = jobs.saveOperation(undefined, { type: 'drill', toolId: 't1', geometry: { faces: [{ at: [5, 5, 2] }] } });
        expect(operation).toMatchObject({ drill: { mergeSegments: false, insideOut: false, pitch: 1, breakThroughLength: 1 }, feeds: { retract: 60 } });
        const reamed = jobs.saveOperation(job.id, { id: operation.id, feeds: { retract: 25.0001 }, drill: { cycle: 'reaming', mergeSegments: true, insideOut: true } });
        const path = (await jobs.preview(reamed.job)).operations[0].path!;
        expect(asked[asked.length - 1]).toMatchObject({ mergeSegments: true, drill: true });
        expect(path.moves.filter((m) => m.kind === 'plunge').map((m) => [m.to[2], m.feed])).toEqual([[-11, 60], [4, 25.0001]]);
        expect(() => jobs.saveOperation(job.id, { id: operation.id, drill: { cycle: 'fine boring' } })).toThrow('drill cycle');
        expect(() => jobs.saveOperation(job.id, { id: operation.id, drill: { pitch: 0 } })).toThrow('drill pitch');

        const tapped = jobs.saveOperation(job.id, { id: operation.id, feeds: { rpm: 300 }, drill: { cycle: 'right tapping', pitch: 0.75 } });
        const tap = (await jobs.preview(tapped.job)).operations[0].path!;
        expect(tap.moves.filter((m) => m.spindle).map((m) => m.spindle)).toEqual(['ccw', 'cw']);
        expect(tap.warnings).toContain('The tool is not a tap');
        const out = await jobs.post(job.id);
        expect(out.code).toContain('Z4\nG1 Z-11 F225\nS300 M4\nG1 Z4\nS300 M3\nG0 Z5');
        expect(out.warnings.some((w) => w.includes('reverse on M4'))).toBe(true);

        // As stored before the later settings existed: the same path as with them at their starting values.
        const fresh = jobs.saveOperation(job.id, { id: operation.id, feeds: { rpm: 10000, retract: 60 }, drill: { cycle: 'chip breaking', mergeSegments: false, insideOut: false } });
        const now = (await jobs.preview(fresh.job)).operations[0].path!;
        const stored = structuredClone(fresh.job);
        const op = stored.operations[0] as unknown as { drill: Record<string, unknown>; feeds: Record<string, unknown> };
        for (const key of ['mergeSegments', 'insideOut', 'pitch', 'breakThroughLength', 'breakThroughFeed']) {
            delete op.drill[key];
        }
        delete op.feeds.retract;
        expect((await jobs.preview(stored)).operations[0].path).toEqual(now);
        expect(asked[asked.length - 1]).not.toHaveProperty('mergeSegments');
    });
});

/**
 * A plate 20 x 20 with two blocks 4 high on it and a slot 5 wide between them, as triangles in the model's frame
 * (Y up): machining X is model X, machining Y is -Z.
 */
function slotMesh(): Float32Array {
    const out: number[] = [];
    const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
        const p = (x: number, y: number, z: number) => [x, z, -y];
        const quad = (a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
        quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));
        quad(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0));
        quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));
        quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1));
        quad(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1));
        quad(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1));
    };
    box(-10, -10, -3, 10, 10, 0);
    box(-8, -6, -3, -2.5, 6, 4);
    box(2.5, -6, -3, 8, 6, 4);
    return new Float32Array(out);
}

describe('CAM rest roughing from the earlier operations', () => {
    it('clears only what the pocket before it left, and is planned again when that pocket changes', { timeout: 300000 }, async () => {
        const jobs = setup(slotMesh());
        const mill = (id: string, diameter: number) => {
            const t = newTool('flat end mill', id, 2);
            t.body = { ...t.body, diameter, 'corner-radius': 0 };
            return t;
        };
        const settings = { stockToLeave: false, flatAreaDetection: true, maxStepdown: 2 };
        const first = jobs.saveOperation(undefined, { type: 'pocket3d', tool: mill('t8', 8), pocket3d: settings });
        const second = jobs.saveOperation(first.job.id, { type: 'pocket3d', tool: mill('t4', 4), pocket3d: settings, rest: { source: 'previous' } });
        expect(second.operation).toMatchObject({ rest: { source: 'previous', diameter: 8, cornerRadius: 0, stockToLeave: 0 } });
        expect(() => jobs.saveOperation(first.job.id, { id: second.operation.id, rest: { source: 'stock' } })).toThrow('rest source');
        let t = performance.now();
        const planned = await jobs.preview(second.job);
        console.log(`pocket 8 mm then rest pocket 4 mm planned in ${(performance.now() - t).toFixed(0)} ms`);
        expect(planned.operations.map((o) => o.error)).toEqual([null, null]);
        const rest = planned.operations[1].path!;
        const cuts = rest.moves.filter((m) => m.kind === 'cut');
        expect(cuts.length).toBeGreaterThan(10);
        // The stock's top is the origin: the plate's top at -5, the slot |x| < 2.5 and |y| < 6.
        cuts.forEach((m) => expect(Math.abs(m.to[0]) < 2.5 && Math.abs(m.to[1]) < 9, `${m.to}`).toBe(true));
        expect(cuts.some((m) => Math.abs(m.to[2] + 5) < 1e-6 && Math.abs(Math.abs(m.to[0]) - 0.5) < 0.03)).toBe(true);
        // Nothing changed: the kept path.
        t = performance.now();
        expect((await jobs.preview(jobs.job(first.job.id))).operations[1].path).toBe(rest);
        console.log(`planned again with nothing changed in ${(performance.now() - t).toFixed(0)} ms`);
        // The first pocket with a smaller tool reaches further into the slot's mouths: less is left.
        const smaller = jobs.saveOperation(first.job.id, { id: first.operation.id, tool: mill('t6', 6) });
        expect((smaller.operation as unknown as { pocket3d: { stockToLeave: boolean } }).pocket3d.stockToLeave).toBe(false);
        const again = (await jobs.preview(smaller.job)).operations[1].path!;
        expect(again).not.toEqual(rest);
        const length = (path: typeof rest) => path.moves.reduce((sum, m, i) => sum + (i && m.kind === 'cut' ? Math.hypot(m.to[0] - path.moves[i - 1].to[0], m.to[1] - path.moves[i - 1].to[1]) : 0), 0);
        expect(length(again)).toBeLessThan(length(rest));
        // Suppressed, the first pocket takes nothing away: everything is cleared.
        const off = jobs.saveOperation(first.job.id, { id: first.operation.id, suppressed: true });
        const all = (await jobs.preview(off.job)).operations[1].path!;
        expect(all.moves.some((m) => m.kind === 'cut' && Math.abs(m.to[0]) > 9)).toBe(true);
        // Posted on its own, it is still planned after the first pocket.
        const on = jobs.saveOperation(first.job.id, { id: first.operation.id, suppressed: false });
        expect((await jobs.preview(on.job)).operations[1].path).toEqual(again);
        expect((await jobs.post(on.job.id, [second.operation.id])).code).toContain('M30');
    });
});

describe('CAM 3D links over the stock the earlier operations leave', () => {
    it('keeps rapids clear of uncut stock, and lower where a pocket before cleared it', { timeout: 600000 }, async () => {
        const jobs = setup(slotMesh());
        const mill = newTool('flat end mill', 't8', 2);
        mill.body = { ...mill.body, diameter: 8, 'corner-radius': 0 };
        const ball = newTool('ball end mill', 'b4', 3);
        ball.body = { ...ball.body, diameter: 4 };
        const first = jobs.saveOperation(undefined, { type: 'pocket3d', tool: mill, pocket3d: { stockToLeave: false, flatAreaDetection: true, maxStepdown: 2 } });
        const second = jobs.saveOperation(first.job.id, { type: 'parallel3d', tool: ball, linking: { keepDown: false, retraction: 'minimum', safeDistance: 1 } });
        expect((second.operation as MillOperation).linking).toMatchObject({ retraction: 'minimum', safeDistance: 1 });
        const air = (path: { moves: { kind: string; to: number[] }[] }) => path.moves.reduce((sum, m, i) => sum + (i && m.kind === 'rapid'
            ? Math.hypot(m.to[0] - path.moves[i - 1].to[0], m.to[1] - path.moves[i - 1].to[1], m.to[2] - path.moves[i - 1].to[2]) : 0), 0);
        const cleared = await jobs.preview(second.job);
        expect(cleared.operations.map((o) => o.error)).toEqual([null, null]);
        const after = cleared.operations[1].path!;
        // With the pocket suppressed the stock is uncut: every rapid keeps the ball 1 clear of the stock box.
        const off = jobs.saveOperation(first.job.id, { id: first.operation.id, suppressed: true });
        const uncut = await jobs.preview(off.job);
        const alone = uncut.operations[1].path!;
        const { min, max } = uncut.geometry.stock;
        let least = Infinity;
        alone.moves.forEach((m, i) => {
            const a = i ? alone.moves[i - 1].to : null;
            if (!a || m.kind !== 'rapid' || (Math.hypot(m.to[0] - a[0], m.to[1] - a[1]) <= 1e-9 && m.to[2] >= a[2])) {
                return;
            }
            const n = Math.max(1, Math.ceil(Math.hypot(m.to[0] - a[0], m.to[1] - a[1], m.to[2] - a[2]) / 0.05));
            for (let k = 0; k <= n; k++) {
                const q = [0, 1, 2].map((c) => a[c] + (m.to[c] - a[c]) * k / n);
                const d = Math.hypot(Math.max(min[0] - q[0], 0, q[0] - max[0]), Math.max(min[1] - q[1], 0, q[1] - max[1]));
                if (d < 2) {
                    least = Math.min(least, q[2] + 2 - Math.sqrt(4 - d * d) - max[2]);
                }
            }
        });
        expect(least).toBeGreaterThanOrEqual(1 - 1e-6);
        // Over the cleared stock the links go lower: less way through the air.
        expect(air(after)).toBeLessThan(air(alone) - 1);
        expect(after.moves.filter((m) => m.kind === 'cut')).toEqual(alone.moves.filter((m) => m.kind === 'cut'));
        // The pocket back on: planned again over what it leaves.
        const on = jobs.saveOperation(first.job.id, { id: first.operation.id, suppressed: false });
        expect((await jobs.preview(on.job)).operations[1].path).toEqual(after);
    });
});

/** A stepped shaft along model X, front (free end) at x = 30: radius 5 for 10 mm, then 8, then 9.5 to x = 0. */
function shaftMesh(segments = 48) {
    const profile: [number, number][] = [[30, 5], [20, 5], [20, 8], [10, 8], [10, 9.5], [0, 9.5]];
    const positions: number[] = [];
    const indices: number[] = [];
    const ring = (x: number, r: number) => {
        const start = positions.length / 3;
        for (let i = 0; i < segments; i++) {
            const a = 2 * Math.PI * i / segments;
            positions.push(x, r * Math.cos(a), r * Math.sin(a));
        }
        return start;
    };
    const rings = profile.map(([x, r]) => ring(x, r));
    for (let k = 0; k + 1 < rings.length; k++) {
        for (let i = 0; i < segments; i++) {
            const j = (i + 1) % segments;
            const [a, b, c, d] = [rings[k] + i, rings[k] + j, rings[k + 1] + i, rings[k + 1] + j];
            indices.push(a, c, b, b, c, d);
        }
    }
    for (const [k, x] of [[0, 30], [rings.length - 1, 0]]) {
        const centre = positions.length / 3;
        positions.push(x, 0, 0);
        for (let i = 0; i < segments; i++) {
            indices.push(centre, rings[k] + i, rings[k] + (i + 1) % segments);
        }
    }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/**
 * The stepped shaft of shaftMesh with a blind stepped bore from its front: radius 4 to x = 22, then 3 to a flat
 * floor at x = 15. Built from its closed half section (x, radius); points on the axis are single vertices.
 */
function boredShaftMesh(segments = 96) {
    const section: [number, number][] = [[30, 4], [30, 5], [20, 5], [20, 8], [10, 8], [10, 9.5], [0, 9.5], [0, 0], [15, 0], [15, 3], [22, 3], [22, 4]];
    const positions: number[] = [];
    const indices: number[] = [];
    const starts = section.map(([x, r]) => {
        const start = positions.length / 3;
        if (r <= 0) {
            positions.push(x, 0, 0);
            return start;
        }
        for (let i = 0; i < segments; i++) {
            const a = 2 * Math.PI * i / segments;
            positions.push(x, r * Math.cos(a), r * Math.sin(a));
        }
        return start;
    });
    for (let k = 0; k < section.length; k++) {
        const q = (k + 1) % section.length;
        const [ra, rb] = [section[k][1], section[q][1]];
        for (let i = 0; i < segments; i++) {
            const j = (i + 1) % segments;
            if (ra > 0 && rb > 0) {
                indices.push(starts[k] + i, starts[q] + i, starts[q] + j, starts[k] + i, starts[q] + j, starts[k] + j);
            } else if (ra > 0) {
                indices.push(starts[k] + i, starts[q], starts[k] + j);
            } else if (rb > 0) {
                indices.push(starts[k], starts[q] + i, starts[q] + j);
            }
        }
    }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function turnSetup(mesh: { positions: Float32Array; indices: Uint32Array } = shaftMesh()) {
    const part = { id: 'p', name: 'Shaft', position: [0, 0, 0], rotation: [0, 0, 0], features: [] } as unknown as Part;
    let project = { name: 'Shaft', parts: [part], view: {} } as unknown as Project;
    const store = {
        get: () => project,
        mutate: (change: (draft: Project) => void) => {
            const draft = structuredClone(project);
            change(draft);
            project = draft;
        },
    } as unknown as ProjectStore;
    const meshes = { ready: async () => { }, meshFor: () => mesh } as unknown as MeshService;
    const tools = new ToolStore(join(dir, `${Math.random()}.json`));
    const library = tools.addLibrary('Lathe');
    tools.saveTool(library.id, newTool('turning general', 'g', 1));
    // A small boring bar: a 1.5 mm inscribed-circle insert (reaching 2.63 mm across with its far corner) on a bar
    // 2.5 mm across from its tip.
    const bar = newTool('turning boring', 'b', 5);
    bar.insert = { ...bar.insert, shape: 'D', diameter: 1.5, 'corner-radius': 0.2 };
    bar.turningHolder = { ...bar.turningHolder, 'cutting-width': 2.5, 'shank-width': 2 };
    tools.saveTool(library.id, bar);
    tools.saveTool(library.id, newTool('turning grooving', 'r', 2));
    tools.saveTool(library.id, newTool('turning threading', 'th', 3));
    tools.saveTool(library.id, newTool('flat end mill', 'm', 4));
    const machines = new MachineStore(join(dir, `${Math.random()}-machines.json`));
    return new CamJobs(store, meshes, tools, {} as CadKernel, machines);
}

describe('CAM turning jobs', () => {
    it('reads the profile, makes the bar and the paths of face, profile and part, in the spindle frame', async () => {
        const jobs = turnSetup();
        const job = jobs.save({ type: 'turning', turning: { axis: '+x', backStock: 5 } });
        expect(job.turning).toMatchObject({ axis: '+x', sideStock: 1, frontStock: 1, backStock: 5, maxRpm: 3000 });
        for (const [type, toolId] of [['turnFace', 'g'], ['turnProfile', 'g'], ['turnPart', 'r']]) {
            jobs.saveOperation(job.id, { type, toolId });
        }
        const saved = jobs.job(job.id);
        expect(saved.operations.map((o) => o.name)).toEqual(['Turning Face1', 'Turning Profile1', 'Turning Part1']);
        const preview = await jobs.preview(saved);
        expect(preview.geometry.frame.z).toEqual([1, 0, 0]);
        expect(preview.geometry.frame.origin).toEqual([30, 0, 0]);
        const { profile, stock } = preview.turning!;
        expect(profile.outer[0].z).toBeCloseTo(0);
        expect(profile.outer[0].x).toBeCloseTo(5, 3);
        expect(profile.outer[profile.outer.length - 1].z).toBeCloseTo(-30);
        expect(stock.diameter).toBeCloseTo(21, 3);
        expect(stock.zFront).toBeCloseTo(1);
        expect(stock.zBack).toBeCloseTo(-35);
        for (const op of preview.operations) {
            expect(op.error).toBeNull();
            expect(op.path!.moves.some((m) => m.kind === 'cut' || m.kind === 'plunge')).toBe(true);
            // Every point lies in the half-plane through the spindle line: [radius, 0, z].
            expect(op.path!.moves.every((m) => m.to[1] === 0)).toBe(true);
        }
        // The part's default parting Z is the back of the outline.
        const part = saved.operations[2];
        expect(part.type === 'turnPart' && part.turn.partZ).toBeCloseTo(-30);
    });

    it('keeps milling and turning operations apart', () => {
        const jobs = turnSetup();
        const turning = jobs.save({ type: 'turning' });
        expect(() => jobs.saveOperation(turning.id, { type: 'face', toolId: 'm' })).toThrow('A turning job takes only turning operations');
        expect(() => jobs.saveOperation(turning.id, { type: 'turnFace', toolId: 'r' })).toThrow('Facing needs a general turning tool');
        const milling = jobs.save({ name: 'Mill' });
        expect(() => jobs.saveOperation(milling.id, { type: 'turnFace', toolId: 'g' })).toThrow('A milling job takes only milling operations');
        expect(() => jobs.saveOperation(milling.id, { type: 'face', toolId: 'g' })).toThrow('needs a milling tool');
        expect(() => jobs.save({ id: turning.id, type: 'milling' })).toThrow('cannot be changed');
    });

    it('posts lathe code, with G33 only when there is a thread', async () => {
        const jobs = turnSetup();
        const job = jobs.save({ type: 'turning', turning: { backStock: 5 } });
        jobs.saveOperation(job.id, { type: 'turnFace', toolId: 'g' });
        jobs.saveOperation(job.id, { type: 'turnProfile', toolId: 'g' });
        const plain = await jobs.post(job.id);
        expect(plain.fileName).toBe('Shaft.nc');
        expect(plain.code).toContain('M30');
        expect(plain.code).not.toMatch(/G33|G95|G96|M6\b/);
        const { operation } = jobs.saveOperation(job.id, { type: 'turnThread', toolId: 'th' });
        // From the first cylinder of the outline (a step shows within one 0.05 mm slice of its place).
        const thread = operation.type === 'turnThread' ? operation.turn : null;
        expect(thread!.threadDiameter).toBeCloseTo(10, 4);
        expect(thread!.threadEnd).toBeCloseTo(-10, 1);
        const threaded = await jobs.post(job.id);
        expect(threaded.code).toMatch(/G33 .*K1/);
        expect(threaded.code).not.toMatch(/G95|G96|M6\b/);
        expect(threaded.code.split('\n').filter((l) => l.startsWith('G33')).every((l) => !/F/.test(l))).toBe(true);
        expect(threaded.warnings.some((w) => w.includes('G33'))).toBe(true);
    });
});

describe('CAM turning jobs inside', () => {
    it('reads the bore, gives the bar its hole, bores it, simulates and posts the job', async () => {
        const jobs = turnSetup(boredShaftMesh());
        // A bar drilled 4 mm to 16 mm deep from its front (Z 1): the hole's bottom at Z -15, the bore's floor.
        const job = jobs.save({ type: 'turning', turning: { axis: '+x', backStock: 5, innerDiameter: 4, holeDepth: 16 } });
        jobs.saveOperation(job.id, { type: 'turnFace', toolId: 'g' });
        jobs.saveOperation(job.id, { type: 'turnProfile', toolId: 'g' });
        const { operation: boring } = jobs.saveOperation(job.id, { type: 'turnProfile', toolId: 'b' });
        expect(boring.type === 'turnProfile' && boring.turn.machineInside).toBe(true);
        const saved = jobs.job(job.id);
        const preview = await jobs.preview(saved);
        const { profile, stock } = preview.turning!;
        expect(stock).toMatchObject({ innerDiameter: 4, holeDepth: 16 });
        const bore = profile.inner!;
        expect(bore[0].z).toBeCloseTo(0, 6);
        expect(bore[bore.length - 1].z).toBeGreaterThanOrEqual(-15 - 1e-6);
        expect(bore[bore.length - 1].z).toBeLessThanOrEqual(-15 + 0.05 + 1e-6);
        expect(preview.operations.map((o) => o.error)).toEqual([null, null, null]);
        const inside = preview.operations[2].path!;
        expect(Math.min(...inside.moves.map((m) => m.to[0]))).toBeGreaterThanOrEqual(0);
        expect(Math.max(...inside.moves.map((m) => m.to[0]))).toBeLessThanOrEqual(4 + 0.2 + 1e-6);

        // Simulated from the preview: no rapid into the stock, the bar turned and bored to the part.
        const ops = saved.operations as TurnOperation[];
        const sim = new TurnSimulation({
            stock, operations: preview.operations.map((o, i) => ({
                id: o.id, name: ops[i].name, tool: ops[i].tool, path: o.path, inside: !!(ops[i].turn as { machineInside?: boolean }).machineInside,
            })),
        });
        sim.seek(sim.totalTime);
        expect(sim.collisions.filter((c) => c.kind === 'rapid into stock')).toEqual([]);
        expect(sim.totalTime).toBeGreaterThan(0);
        const compare = turnCompare(sim, profile, 0.01);
        expect(compare.gougeCells).toBe(0);
        const at = (z: number) => sim.columnAt(z);
        expect(sim.inner[at(-4)]).toBeCloseTo(4, 2);
        expect(sim.inner[at(-12)]).toBeCloseTo(3, 2);
        expect(sim.inner[at(-16)]).toBe(0);
        expect(sim.outer[at(-5)]).toBeCloseTo(5, 2);

        const post = await jobs.post(job.id);
        expect(post.code).toContain('turning boring');
        const xs = post.code.split('\n').flatMap((l) => [...l.matchAll(/X(-?[\d.]+)/g)].map((m) => Number(m[1])));
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(-0.5);
    });

    it('refuses boring a solid bar in plain words, and plans saved jobs without the new fields as before', async () => {
        const jobs = turnSetup(boredShaftMesh());
        const job = jobs.save({ type: 'turning', turning: { axis: '+x', backStock: 5 } });
        jobs.saveOperation(job.id, { type: 'turnProfile', toolId: 'g' });
        jobs.saveOperation(job.id, { type: 'turnProfile', toolId: 'b' });
        jobs.saveOperation(job.id, { type: 'turnGroove', toolId: 'r' });
        const saved = jobs.job(job.id);
        const preview = await jobs.preview(saved);
        expect(preview.operations[0].error).toBeNull();
        expect(preview.operations[1].error).toMatch(/needs a hole in the stock/);
        expect(preview.turning!.stock.innerDiameter).toBeUndefined();
        // As saved before inside grooves and tubes: no machineInside on the groove, no hole fields on the job.
        const old = structuredClone(saved);
        delete (old.operations[2] as { turn: { machineInside?: boolean } }).turn.machineInside;
        expect(old.turning).not.toHaveProperty('innerDiameter');
        const again = await jobs.preview(old);
        expect(again.operations).toEqual(preview.operations);
        expect(again.turning).toEqual(preview.turning);
    });
});

describe('manual NC steps', () => {
    it('puts a stop before the next operation and a comment at the end of the program', async () => {
        const jobs = setup();
        const job = jobs.save({});
        jobs.saveOperation(job.id, { type: 'manualNc', manual: { command: 'stop', text: 'Check the clamps' } });
        jobs.saveOperation(job.id, { type: 'face', toolId: 't1' });
        jobs.saveOperation(job.id, { type: 'manualNc', manual: { command: 'dwell', seconds: 2.5 } });
        expect(() => jobs.saveOperation(job.id, { type: 'manualNc', manual: { command: 'comment', text: '' } })).toThrow('type the comment');
        const preview = await jobs.preview(jobs.job(job.id));
        expect(preview.operations.map((o) => o.error)).toEqual([null, null, null]);
        const code = (await jobs.post(job.id)).code.split('\n');
        const stop = code.indexOf('M0');
        expect(code[stop - 1]).toBe('(Check the clamps)');
        expect(stop).toBeLessThan(code.findIndex((l) => l.startsWith('S')));
        expect(code.slice(-6)).toEqual(['G4 P2.5', 'M5', 'M9', 'M30', '%', '']);
    });
});

describe('operation manager', () => {
    /** A job of two faces, the second with a wider stepover so their paths differ. */
    function twoFaces(jobs: CamJobs) {
        const job = jobs.save({});
        const a = jobs.saveOperation(job.id, { toolId: 't1', name: 'First' }).operation;
        const b = jobs.saveOperation(job.id, { toolId: 't1', name: 'Second', face: { stepover: 3 } }).operation;
        return { id: job.id, a: a.id, b: b.id };
    }
    const named = (code: string) => code.split('\n').filter((l) => l === '(First)' || l === '(Second)');

    it('plans and posts in the order set, folders keeping their operations together', async () => {
        const jobs = setup();
        const { id, a, b } = twoFaces(jobs);
        expect(named((await jobs.post(id)).code)).toEqual(['(First)', '(Second)']);
        jobs.arrange(id, { operations: [{ id: b }, { id: a }] });
        expect((await jobs.preview(jobs.job(id))).operations.map((o) => o.id)).toEqual([b, a]);
        expect(named((await jobs.post(id)).code)).toEqual(['(Second)', '(First)']);
        jobs.moveOperation(id, a, -1);
        expect(named((await jobs.post(id)).code)).toEqual(['(First)', '(Second)']);
        // A folder's operations stand together; every operation must be given once.
        const c = jobs.saveOperation(id, { toolId: 't1', name: 'Third' }).operation.id;
        const foldered = jobs.arrange(id, { folders: [{ id: 'f', name: 'Finishing' }], operations: [{ id: a, folder: 'f' }, { id: b }, { id: c, folder: 'f' }] });
        expect(foldered.operations.map((o) => o.id)).toEqual([a, c, b]);
        expect(jobs.job(id).operations.map((o) => o.folder ?? null)).toEqual(['f', 'f', null]);
        expect(() => jobs.arrange(id, { operations: [{ id: a }] })).toThrow('every operation');
        expect(() => jobs.arrange(id, { operations: [{ id: a, folder: 'x' }, { id: b }, { id: c }] })).toThrow('no folder x');
        // A new operation goes into a folder given; taking the folder away keeps its operations.
        const d = jobs.saveOperation(id, { toolId: 't1', name: 'Fourth', folder: 'f' }).operation.id;
        expect(jobs.job(id).operations.map((o) => o.id)).toEqual([a, c, d, b]);
        expect(() => jobs.saveOperation(id, { id: d, folder: 'nope' })).toThrow('no folder nope');
        jobs.arrange(id, { folders: [] });
        expect(jobs.job(id).operations.map((o) => o.folder ?? null)).toEqual([null, null, null, null]);
        expect(jobs.job(id).folders).toBeUndefined();
    });

    it('writes the notes of the job and its operations as comments in the program', async () => {
        const jobs = setup();
        const { id, a } = twoFaces(jobs);
        jobs.save({ id, notes: 'Vice jaws at Y0\nSoft jaws' });
        jobs.saveOperation(id, { id: a, notes: 'Watch the (left) clamp' });
        jobs.saveOperation(id, { type: 'manualNc', manual: { command: 'stop' }, notes: 'Turn the part over' });
        const code = (await jobs.post(id)).code.split('\n');
        expect(code.slice(1, 4)).toEqual(['(Test)', '(Vice jaws at Y0)', '(Soft jaws)']);
        expect(code[code.indexOf('(First)') + 1]).toBe('(Watch the  left  clamp)');
        expect(code[code.indexOf('M0') - 1]).toBe('(Turn the part over)');
        // Notes taken away are gone from the program.
        jobs.saveOperation(id, { id: a, notes: '' });
        expect(jobs.job(id).operations[0].notes).toBeUndefined();
    });

    it('keeps a protected toolpath through a change that would make another, refuses its settings, and keeps it after a restart', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'cam-protected-'));
        try {
            const jobs = setup(undefined, dir);
            const { id, a, b } = twoFaces(jobs);
            const before = (await jobs.preview(jobs.job(id))).operations;
            jobs.flag(id, [a], { protected: true });
            expect(jobs.job(id).operations[0].protected).toBe(true);
            // More stock on top makes new paths for what is not protected.
            jobs.save({ id, stock: { top: 4 } });
            const after = await jobs.preview(jobs.job(id));
            expect(after.operations[1].path).not.toEqual(before[1].path);
            expect(after.operations[0].path).toEqual(before[0].path);
            expect(after.warnings.some((w) => w.startsWith('First is protected'))).toBe(true);
            // Its settings stay; its name and notes may change, and it can be suppressed.
            expect(() => jobs.saveOperation(id, { id: a, face: { stepover: 1 } })).toThrow('First is protected');
            jobs.saveOperation(id, { ...jobs.job(id).operations[0], name: 'Kept', notes: 'Do not touch' });
            // After a restart the kept path is read back.
            const again = restarted(jobs);
            expect((await again.preview(again.job(id))).operations[0].path).toEqual(before[0].path);
            // Unprotected, it is planned again on the stock as it is now.
            again.saveOperation(id, { id: a, protected: false, face: { stepover: 1 } });
            expect((await again.preview(again.job(id))).operations[0].path).not.toEqual(before[0].path);
            expect(() => again.flag(id, [b], { protected: true })).not.toThrow();
            const step = again.saveOperation(id, { type: 'manualNc', manual: { command: 'stop' } }).operation.id;
            expect(() => again.flag(id, [step], { protected: true })).toThrow('no toolpath to protect');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('pastes copies with new ids and names into this job or another, and suppresses several at once', async () => {
        const jobs = setup();
        const { id, a, b } = twoFaces(jobs);
        jobs.flag(id, [a], { protected: true });
        const pasted = jobs.paste(id, [jobs.job(id).operations[0]], { after: a });
        expect(pasted.ids).toHaveLength(1);
        const copy = jobs.job(id).operations[1];
        expect(copy).toMatchObject({ id: pasted.ids[0], name: 'First copy' });
        expect(copy.protected).toBeUndefined();
        const other = jobs.save({ name: 'Other side' });
        jobs.paste(other.id, jobs.job(id).operations, { keepNames: true });
        expect(jobs.job(other.id).operations.map((o) => o.name)).toEqual(['First', 'First copy', 'Second']);
        expect(new Set([...jobs.job(id).operations, ...jobs.job(other.id).operations].map((o) => o.id)).size).toBe(6);
        // A folder duplicated: its copies in a new folder.
        jobs.paste(id, [jobs.job(id).operations[2]], { newFolder: { id: 'nf', name: 'Second copy' } });
        expect(jobs.job(id).folders).toEqual([{ id: 'nf', name: 'Second copy' }]);
        jobs.flag(id, [a, b], { suppressed: true });
        expect(named((await jobs.post(id)).code)).toEqual([]);
        const turning = jobs.save({ type: 'turning' });
        expect(() => jobs.paste(turning.id, [jobs.job(id).operations[0]])).toThrow('turning');
    });

    it('loads and plans a job saved before the operation manager as it was', async () => {
        const jobs = setup();
        const { id } = twoFaces(jobs);
        const old = structuredClone(jobs.job(id));
        expect(Object.keys(old)).not.toContain('folders');
        expect(old.operations.every((o) => !('notes' in o) && !('folder' in o) && !('protected' in o))).toBe(true);
        const planned = await jobs.preview(old);
        // Arranged in the same order, nothing is added to it, and it plans and posts the same.
        jobs.arrange(id, { operations: old.operations.map((o) => ({ id: o.id })) });
        expect(jobs.job(id)).toEqual(old);
        expect(await jobs.preview(jobs.job(id))).toEqual(planned);
        expect(await restarted(jobs).preview(old)).toEqual(planned);
    });
});
