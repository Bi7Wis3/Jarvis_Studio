// Working out a milling job's toolpaths from what the main thread gathered (meshes, picked geometry, sketch outlines):
// pure work with no kernel, run in the CAM planning worker (planWorker.ts) so the server stays free meanwhile.

import { createHash, randomUUID } from 'node:crypto';
import {
    adaptive3dToolpath, adaptiveToolpath, boreToolpath, chamferToolpath, circularToolpath, contour3dToolpath, contourToolpath, drillFeed, drillToolpath,
    faceToolpath, fixtureWarnings, flowToolpath, horizontalToolpath, machineWarnings, morphedSpiralToolpath, morphToolpath, parallelToolpath, partIndex,
    linksNeedStock, partWarning, pencilToolpath, pocket3dToolpath, pocketToolpath, projectToolpath, radialToolpath, rampToolpath, restFromPrevious, restOperationIds, scallopToolpath,
    LENGTH_CHECKED, lengthStock, ownSettings, shaftHolderPath, Simulation, slotToolpath, spiralToolpath, surfaceFromMesh, takesRestSource, takesShaftHolder, threadToolpath, toolLengthCheck, traceToolpath,
    type CamOperation, type FixtureBody, type JobGeometry, type Machine, type MillOperation, type OperationGeometry, type P2, type PartIndex, type StandingStock,
    type StockState, type Surface3d, type Toolpath,
} from '@jarvis/core/cam';

/** JSON with the keys of every object sorted, so equal settings give equal text. */
export function canonical(value: unknown): string {
    return JSON.stringify(value, (_key, v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : v);
}

/** What an operation is cut with: everything but its id, name and the operation manager's keys. */
export function settingsOf(op: CamOperation): string {
    const { id: _id, name: _name, suppressed: _suppressed, notes: _notes, protected: _protected, folder: _folder, ...settings } = op;
    return canonical(settings);
}

export const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');

export const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** The types whose geometry is the floor of a pocket. */
export const onFloors = (op: MillOperation): boolean => op.type === 'pocket2d' || op.type === 'adaptive2d' || op.type === 'slot';
/** The types whose geometry is round holes along the tool. */
export const onHoles = (op: MillOperation): boolean => op.type === 'drill' || op.type === 'bore' || op.type === 'circular' || op.type === 'thread';

/** One operation of the job as the main thread hands it over. */
export type GatheredOperation =
    /** Suppressed, manual or of the wrong kind: no toolpath, maybe an error. */
    | { id: string; kind: 'none'; error: string | null }
    /** A protected operation's kept toolpath. */
    | { id: string; kind: 'kept'; path: Toolpath; made: string }
    /** Its picks could not be read. */
    | { id: string; kind: 'failed'; error: string }
    /** `have`: the token of the toolpath the main thread holds for it, which then need not be sent back. */
    | { id: string; kind: 'plan'; op: MillOperation; picked: OperationGeometry | null; boundary?: P2[][]; have?: string };

export interface MillPlanInput {
    /** Whose toolpath cache is used (one per CamJobs). */
    owner: string;
    job: string;
    geometry: JobGeometry;
    mesh: { positions: ArrayLike<number>; indices?: ArrayLike<number> };
    /** The mesh's hash: a toolpath is used again only on the same mesh. */
    meshHash: string;
    operations: GatheredOperation[];
    /** The job's machine; `machineMissing` when the job names one no longer in the list. */
    machine: Machine | null;
    machineMissing: boolean;
    /** Every milling operation of the job that is not suppressed, for the warnings. */
    cutting: MillOperation[];
    fixtures: FixtureBody[];
}

export interface PlannedOperation {
    id: string;
    path: Toolpath | null;
    error: string | null;
    /** What later rest machining reads it as (planned operations only). */
    made?: string;
    /** Names this toolpath (planned operations only). */
    token?: string;
    /** The path is the one the main thread already holds (kept, or its `have`): left out, as null. */
    same?: boolean;
}

export interface MillPlanResult {
    operations: PlannedOperation[];
    warnings: string[];
}

/**
 * Each operation's last toolpath, with what it was made from. `checked`: the toolpath with the warnings of its tool
 * length against the stock the earlier operations left, and what that stock was made from (`key`).
 */
export type PlanCache = Map<string, { key: string; mesh: string; path: Toolpath; token: string; checked?: { key: string; path: Toolpath; token: string } }>;

function pathOf(op: MillOperation, geometry: JobGeometry, picked: OperationGeometry | null, surface: () => Surface3d, boundary?: P2[][], before?: StandingStock, standing?: StandingStock): Toolpath {
    if (op.type === 'face') {
        return faceToolpath(op, geometry);
    }
    switch (op.type) {
        case 'parallel3d': return parallelToolpath(op, geometry, surface(), boundary, before, standing);
        case 'contour3d': return contour3dToolpath(op, geometry, surface(), boundary, before, standing);
        case 'pocket3d': return pocket3dToolpath(op, geometry, surface(), boundary, before);
        case 'horizontal3d': return horizontalToolpath(op, geometry, surface(), boundary);
        case 'radial3d': return radialToolpath(op, geometry, surface(), boundary, before, standing);
        case 'spiral3d': return spiralToolpath(op, geometry, surface(), boundary, before, standing);
        case 'scallop3d': return scallopToolpath(op, geometry, surface(), boundary, before, standing);
        case 'pencil3d': return pencilToolpath(op, geometry, surface(), boundary, before, standing);
        case 'ramp3d': return rampToolpath(op, geometry, surface(), boundary, before, standing);
        case 'morphedSpiral3d': return morphedSpiralToolpath(op, geometry, surface(), boundary, before, standing);
        case 'adaptive3d': return adaptive3dToolpath(op, geometry, surface(), boundary, before);
        default:
    }
    if (!picked) {
        throw new Error(op.type === 'drill' ? 'Pick the holes to drill' : op.type === 'project3d' ? 'Pick the edges or sketches to project' : op.type === 'morph3d' ? 'Pick the edges or sketches of two lines for the passes to be spread between' : op.type === 'flow3d' ? 'Pick the faces to follow' : op.type === 'trace' ? 'Pick the edges or sketches to trace' : onHoles(op) ? 'Pick the holes to mill' : op.type === 'slot' ? 'Pick the floors or outlines of the slots' : onFloors(op) ? 'Pick the floors or outlines of the pockets' : 'Pick the outlines to cut');
    }
    // A pick that cannot be used stops the operation: cutting only some of what was picked would go unnoticed.
    if (picked.problems.length) {
        throw new Error(picked.problems.join('. '));
    }
    if (op.type === 'adaptive2d') {
        return adaptiveToolpath(op, geometry, picked);
    }
    if (op.type === 'chamfer2d') {
        return chamferToolpath(op, geometry, picked);
    }
    if (op.type === 'slot') {
        return slotToolpath(op, geometry, picked);
    }
    if (op.type === 'thread') {
        return threadToolpath(op, geometry, picked);
    }
    if (op.type === 'trace') {
        return traceToolpath(op, geometry, picked);
    }
    if (op.type === 'project3d') {
        return projectToolpath(op, geometry, picked, surface(), boundary, before, standing);
    }
    if (op.type === 'morph3d') {
        return morphToolpath(op, geometry, picked, surface(), boundary, before, standing);
    }
    if (op.type === 'flow3d') {
        return flowToolpath(op, geometry, picked, surface(), boundary, standing);
    }
    if (op.type === 'bore') {
        return boreToolpath(op, geometry, picked);
    }
    if (op.type === 'circular') {
        return circularToolpath(op, geometry, picked);
    }
    return op.type === 'drill' ? drillToolpath(op, geometry, picked) : op.type === 'contour2d' ? contourToolpath(op, geometry, picked) : pocketToolpath(op, geometry, picked);
}

let lastPart: { key: string; index: PartIndex } | null = null;

/** The part's triangles filed for partWarning, kept for the next plan of the same mesh and frame. */
function partIndexOf(mesh: MillPlanInput['mesh'], meshHash: string, frame: JobGeometry['frame']): PartIndex {
    const key = `${meshHash} ${JSON.stringify(frame)}`;
    if (lastPart?.key !== key) {
        lastPart = { key, index: partIndex(mesh.positions, mesh.indices, frame) };
    }
    return lastPart.index;
}

/**
 * The stock as the earlier milling operations leave it: their toolpaths run through the simulation on its grid.
 * An operation with no toolpath (an error) takes nothing away, so what it would have cut still counts as standing.
 */
function standingBefore(geometry: JobGeometry, earlier: { op: { id: string; name: string; tool: MillOperation['tool'] }; path: Toolpath | null }[]): StandingStock {
    const sim = new Simulation({ geometry, operations: earlier.filter((e) => e.path).map((e) => ({ id: e.op.id, name: e.op.name, tool: e.op.tool, path: e.path })), checkpointBytes: 0 });
    sim.advanceTo(sim.moves.length);
    return { grid: sim.grid, heights: sim.heights };
}

/**
 * The toolpaths of a milling job's operations in order, and the job's warnings. `cache` keeps each operation's last
 * toolpath: the same operation on the same part and stock gives the same path, and some take a long time.
 * `onOperation` hears of each operation before it is worked out (not when its toolpath is kept or used again).
 */
export function planMill(input: MillPlanInput, cache: PlanCache, onOperation?: (op: MillOperation, index: number) => void): MillPlanResult {
    const { geometry, mesh, cutting } = input;
    const byId = new Map(cutting.map((o) => [o.id, o]));
    const operations: PlannedOperation[] = [];
    // The part as a grid of heights, for the 3D operations: made once, when the first of them asks.
    let grid: Surface3d | null = null;
    const surface = () => grid ??= surfaceFromMesh(mesh.positions, mesh.indices, geometry.frame, geometry.stock);
    // The part's triangles, for the 2D toolpaths to be measured against.
    const part = () => partIndexOf(mesh, input.meshHash, geometry.frame);
    // The milling operations so far, in order, with what each path was made from: rest machining from the
    // earlier operations depends on all of them.
    const earlier: { op: { id: string; name: string; tool: MillOperation['tool'] }; path: Toolpath | null; made: string }[] = [];
    // The stock as the first `upTo` of them leave it on the tool length check's grid, worked out as far as asked and
    // carried on from there.
    let run: { upTo: number; stock: StockState } | undefined;
    const lengthStockAt = (n: number): StockState => {
        const from = run && run.upTo <= n ? run : undefined;
        const ops = earlier.slice(from?.upTo ?? 0, n).map((e) => ({ id: e.op.id, name: e.op.name, tool: e.op.tool, path: e.path }));
        run = { upTo: n, stock: from && from.upTo === n ? from.stock : lengthStock(geometry, ops, from?.stock) };
        return run.stock;
    };
    // Each operation's toolpath depends on the geometry: hashed once, as a stock top can be large.
    const geometryKey = geometry.stockTop ? sha1(JSON.stringify(geometry)) : geometry;
    input.operations.forEach((given, index) => {
        if (given.kind === 'none') {
            operations.push({ id: given.id, path: null, error: given.error });
            return;
        }
        const op = given.kind === 'plan' ? given.op : byId.get(given.id)!;
        if (given.kind === 'kept') {
            operations.push({ id: given.id, path: given.path, error: null, same: true });
            earlier.push({ op, path: given.path, made: given.made });
            return;
        }
        if (given.kind === 'failed') {
            operations.push({ id: given.id, path: null, error: given.error });
            earlier.push({ op, path: null, made: 'failed ' });
            return;
        }
        let made = '';
        try {
            // Rest machining from the earlier operations (all of them, or the chosen ones) also needs them unchanged.
            const fromEarlier = takesRestSource(op) && restFromPrevious(op);
            const sources = fromEarlier ? restOperationIds(op.rest!, earlier.map((e) => e.op.id)) : [];
            const used = earlier.filter((e) => sources.includes(e.op.id));
            // Links below the retract height keep clear of the stock all the earlier operations leave.
            const linksStock = linksNeedStock(op.linking);
            const key = JSON.stringify([settingsOf(op), geometryKey, given.picked, given.boundary ?? null, ...(fromEarlier ? [used.map((e) => e.made)] : []),
                ...(linksStock ? [earlier.map((e) => e.made)] : [])]);
            made = sha1(key);
            let last = cache.get(op.id);
            if (!last || last.key !== key || last.mesh !== input.meshHash) {
                onOperation?.(given.op, index);
                const before = fromEarlier ? standingBefore(geometry, used) : undefined;
                const standing = linksStock ? (before && used.length === earlier.length ? before : standingBefore(geometry, earlier)) : undefined;
                const made3d = pathOf(given.op, geometry, given.picked, surface, given.boundary, before, standing);
                // The tool's shaft and holder kept clear of the part, as the operation asks.
                const planned = takesShaftHolder(op) && op.shaftHolder
                    ? shaftHolderPath(made3d, op, geometry, surface(), Math.max(ownSettings(op).tolerance as number, 0.000001)) : made3d;
                // A 2D toolpath that cuts into the part itself (as asked, or past what the picks say) says so.
                const into = partWarning(given.op, planned, part);
                const path = into ? { ...planned, warnings: [...planned.warnings ?? [], into] } : planned;
                last = { key, mesh: input.meshHash, path, token: randomUUID() };
                cache.set(op.id, last);
            }
            let { path, token } = last;
            let after: StockState | null = null;
            if (LENGTH_CHECKED.includes(op.type)) {
                // The tool's length against the stock the earlier operations leave: worked out again when any of them changes.
                const checkKey = JSON.stringify([made, input.meshHash, earlier.map((e) => e.made)]);
                let checked = last.checked;
                if (!checked || checked.key !== checkKey) {
                    const check = toolLengthCheck(op, last.path, geometry, lengthStockAt(earlier.length));
                    after = check.after;
                    // A toolpath with new warnings is a new one for the main thread; the same warnings keep the one it holds.
                    const told = [...last.path.warnings ?? [], ...check.warnings];
                    const was = checked;
                    checked = was && (was.path.warnings ?? []).join('\n') === told.join('\n') ? { ...was, key: checkKey }
                        : check.warnings.length ? { key: checkKey, path: { ...last.path, warnings: told }, token: randomUUID() }
                        : { key: checkKey, path: last.path, token: last.token };
                    last.checked = checked;
                }
                ({ path, token } = checked);
            }
            operations.push({ id: op.id, path, error: null, made, token, ...(given.have === token ? { same: true } : {}) });
            earlier.push({ op, path, made });
            if (after) {
                // What the check ran through the simulation is the stock the next operation starts from.
                run = { upTo: earlier.length, stock: after };
            }
        } catch (error) {
            operations.push({ id: op.id, path: null, error: message(error) });
            earlier.push({ op, path: null, made: `failed ${made}` });
        }
    });
    const pathFor = (id: string) => operations.find((p) => p.id === id)?.path ?? null;
    // The job against its machine: travel and spindle speed.
    const warnings = input.machineMissing ? ['The machine of this job is no longer in the machine list']
        : input.machine ? machineWarnings(input.machine, geometry, cutting.map((o) => ({ name: o.name, rpm: o.feeds.rpm, feed: o.type === 'drill' ? drillFeed(o) : o.feeds.cutting, path: pathFor(o.id) }))) : [];
    // A cut below the stock goes into whatever the stock lies on.
    const floor = geometry.stock.min[2];
    for (const planned of operations) {
        const path = planned.path;
        const name = byId.get(planned.id)?.name ?? '';
        if (path && path.lowestZ < floor - 1e-6) {
            warnings.push(`${name} cuts ${Number((floor - path.lowestZ).toFixed(4))} mm below the stock, into what the stock lies on`);
        }
        for (const told of path?.warnings ?? []) {
            warnings.push(`${name}: ${told}`);
        }
    }
    if (input.fixtures.length) {
        warnings.push(...fixtureWarnings(geometry.frame, input.fixtures, cutting.map((o) => ({ name: o.name, tool: o.tool, path: pathFor(o.id) }))));
    }
    // What the main thread already holds is not sent back.
    return { operations: operations.map((p) => p.same ? { ...p, path: null } : p), warnings };
}
