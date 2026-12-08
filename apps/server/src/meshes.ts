import { createHash } from 'node:crypto';
import { DEFAULT_PRINT, effectivePart, partsAtTimeline, type MeshStatus, type Part, type Project } from '@jarvis/core';
import { viewPart } from '@jarvis/core/visibility';
import { CadBuildError, CadJobDropped, combineContext, meshKey, type CadKernel, type CombineContext, type MeshData, type MeshOptions } from './cad/kernel.js';
import { qualityKey, type MeshQuality } from './cad/meshQuality.js';
import type { ChangeRange } from './cad/change.js';
import { builtSpec, draftPart, MeshStages, RANK, type BuiltSpec } from './meshStages.js';

const MAX_ENCODED = 500;

/**
 * Wire format of /api/mesh2/:key, read by apps/web/src/meshes.ts: uint32 counts [positions, indices, edges], then
 * positions, normals, indices, edges, triFace (indices / 3 entries), segEdge (edges / 6 entries).
 */
function encode(mesh: MeshData): Buffer {
    const counts = new Uint32Array([mesh.positions.length, mesh.indices.length, mesh.edges.length]);
    return Buffer.concat([
        Buffer.from(counts.buffer),
        Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength),
        Buffer.from(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength),
        Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength),
        Buffer.from(mesh.edges.buffer, mesh.edges.byteOffset, mesh.edges.byteLength),
        Buffer.from(mesh.triFace.buffer, mesh.triFace.byteOffset, mesh.triFace.byteLength),
        Buffer.from(mesh.segEdge.buffer, mesh.segEdge.byteOffset, mesh.segEdge.byteLength),
    ]);
}

/**
 * Wire format of /api/mesh3/:key: uint32 counts [positions, indices, edges, faces, edge ordinals, cosmetic, json bytes],
 * then positions, normals, indices, edges, triFace (indices / 3), segEdge (edges / 6), faceBody (faces), edgeBody (edge
 * ordinals), cosmetic (line segment pairs), cosmeticBody (cosmetic / 6), and UTF-8 JSON { bodies } padded to 4 bytes.
 */
export function encodeMesh3(mesh: MeshData): Buffer {
    const faceBody = mesh.faceBody ?? new Uint32Array(0);
    const edgeBody = mesh.edgeBody ?? new Uint32Array(0);
    const cosmetic = mesh.cosmetic ?? new Float32Array(0);
    const cosmeticBody = mesh.cosmeticBody ?? new Uint32Array(cosmetic.length / 6);
    const json = Buffer.from(JSON.stringify({ bodies: mesh.bodies ?? [] }), 'utf8');
    const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
    const counts = new Uint32Array([mesh.positions.length, mesh.indices.length, mesh.edges.length, faceBody.length, edgeBody.length,
        cosmetic.length, padded.length]);
    const view = (a: Float32Array | Uint32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
    return Buffer.concat([
        view(counts), view(mesh.positions), view(mesh.normals), view(mesh.indices), view(mesh.edges), view(mesh.triFace), view(mesh.segEdge),
        view(faceBody), view(edgeBody), view(cosmetic), view(cosmeticBody), padded,
    ]);
}

/** The part as the view builds it: thread steps hidden in the view stay plain (visibility.ts). */
function shownPart(original: Part, parts: Part[], project: Project): Part {
    return viewPart(effectivePart(original, parts), original.instanceOf ?? original.id, project.view);
}

/**
 * Keeps real kernel meshes in step with the project: every time the model changes, parts whose geometry
 * changed are rebuilt, and browsers are told which mesh key each part now has.
 */
/** Steps that build nothing themselves: a history that goes on with only these is as good as ended. */
const REFERENCE_OPS: ReadonlySet<string> = new Set(['sketch', 'plane', 'axis', 'point', 'helix']);

/** Whether the part has a step after `index` that changes its body. */
export function buildsAfter(part: Pick<Part, 'features'>, index: number): boolean {
    return (part.features ?? []).some((f, i) => i > index && !f.suppressed && !REFERENCE_OPS.has(f.op));
}

/** A view build still waiting this long behind a job nobody wants is given to the spare kernel too. */
const SPARE_AFTER_MS = 700;

export class MeshService {
    private meshes = new Map<string, MeshData>();
    private encoded = new Map<string, Buffer>();
    private encoded3 = new Map<string, Buffer>();
    private status: MeshStatus = { keys: {}, errors: {} };
    private generation = 0;
    /** Keys whose mesh is only the partial solid up to a failed feature, with the error. */
    private failed = new Map<string, string>();
    /** Display quality of the meshes the view gets (Options > Display); exports always use fine. */
    private quality: MeshQuality = 'normal';
    /** Highlight-only previews asked for (buildHighlight), by the key of their mesh. */
    private highlights = new Map<string, { change: string | null; notes?: string[] }>();
    /** The mesh key each part shown wants since the last update, and those keys (builds for others are dropped). */
    private wanted = new Map<string, string>();
    private wantedKeys = new Set<string>();
    /** Drafts and coarse meshes shown while the real ones build (meshStages.ts). */
    private stages = new MeshStages();
    /** What each part was last built from, to know which of its steps the kernel still has. */
    private built = new Map<string, BuiltSpec>();

    /**
     * `spare`: a second kernel (started when first asked for) for tool previews while the first is busy building other
     * parts, so that a form's preview does not wait behind them.
     */
    constructor(private kernel: CadKernel, private changed: (status: MeshStatus) => void, private spare?: () => CadKernel) {}

    /**
     * The kernel that builds a preview of a part: the main one while it is free (it has the part's steps built already),
     * and while the part itself is waiting to be rebuilt there (that rebuild leaves the steps a preview starts from;
     * the spare kernel would build them a second time). Otherwise the spare one.
     */
    private previewKernel(partId: string): CadKernel {
        if (!this.spare || !this.kernel.busy) {
            return this.kernel;
        }
        const wanted = this.wanted.get(partId);
        return wanted && !this.meshes.has(wanted) ? this.kernel : this.spare();
    }

    getQuality(): MeshQuality {
        return this.quality;
    }

    /** Changes the display quality: every part shown is meshed again at it, and browsers get the new keys. */
    setQuality(quality: MeshQuality, project: Project): void {
        if (quality !== this.quality) {
            this.quality = quality;
            this.update(project);
        }
    }

    /** The key of a part's mesh at a quality (the view's when not given). */
    private key(part: Pick<Part, 'shape' | 'features'>, print: NonNullable<Project['print']>, context?: CombineContext,
        quality: MeshQuality = this.quality): string {
        return qualityKey(meshKey(part, print, context), quality);
    }

    current(): MeshStatus {
        return this.status;
    }

    /** Encoded mesh for the HTTP route, or null if unknown. */
    get(key: string): Buffer | null {
        let buffer = this.encoded.get(key) ?? null;
        const mesh = this.meshes.get(key);
        if (!buffer && mesh) {
            buffer = encode(mesh);
            this.encoded.set(key, buffer);
            if (this.encoded.size > MAX_ENCODED) {
                this.encoded.delete(this.encoded.keys().next().value!);
            }
        }
        return buffer;
    }

    /** Encoded mesh in the /api/mesh3 format (with its bodies and cosmetic thread marks), or null if unknown. */
    get3(key: string): Buffer | null {
        let buffer = this.encoded3.get(key) ?? null;
        const mesh = this.meshes.get(key);
        if (!buffer && mesh) {
            buffer = encodeMesh3(mesh);
            this.encoded3.set(key, buffer);
            if (this.encoded3.size > MAX_ENCODED) {
                this.encoded3.delete(this.encoded3.keys().next().value!);
            }
        }
        return buffer;
    }

    /** Kernel mesh of a part as it is now, with every thread modelled (at the view's quality unless given; exports ask for
     * fine); null if it is not built (yet). */
    meshFor(part: Part, project: Project, quality: MeshQuality = this.quality): MeshData | null {
        const context = combineContext(part, project.parts);
        return this.meshes.get(this.key(effectivePart(part, project.parts), project.print ?? DEFAULT_PRINT, context, quality)) ?? null;
    }

    /** Waits until the parts of the project (those in `ids`, else all) have a mesh (or an error) at a quality, for
     * exports and checks. */
    async ready(project: Project, quality: MeshQuality = this.quality, ids?: readonly string[]): Promise<void> {
        const print = project.print ?? DEFAULT_PRINT;
        const parts = ids ? project.parts.filter((p) => ids.includes(p.id)) : project.parts;
        const built = await Promise.all(parts.map((part) => this.build(effectivePart(part, project.parts), print,
            combineContext(part, project.parts), quality).catch(() => null)));
        // A hidden part built here that has no mesh to show (a CAM fixture, say) gets this one, so a browser can draw
        // it where it is wanted see-through; the part stays hidden in the views.
        const hidden = new Set(project.view.hidden ?? []);
        const given = Object.fromEntries(parts.flatMap((part, i) => hidden.has(part.id) && built[i] && !this.status.keys[part.id] ? [[part.id, built[i]]] : []));
        if (Object.keys(given).length) {
            this.publish({ keys: { ...this.status.keys, ...given }, errors: this.status.errors });
        }
    }

    update(project: Project): void {
        const generation = ++this.generation;
        const print = project.print ?? DEFAULT_PRINT;
        const keys: MeshStatus['keys'] = {};
        const errors: MeshStatus['errors'] = {};
        const pending: { part: Part; context?: CombineContext; key: string; solid: string }[] = [];
        const shown = partsAtTimeline(project);
        const hidden = new Set(project.view.hidden ?? []);
        this.wanted = new Map();
        // Instances build their source's design, so identical parts share one mesh. Combine steps key on the parts
        // they use (design and relative placement), so a change to those rebuilds the dependants too.
        for (const original of shown) {
            const part = shownPart(original, shown, project);
            const context = combineContext(original, shown);
            const solid = meshKey(part, print, context);
            const key = qualityKey(solid, this.quality);
            if (hidden.has(original.id)) {
                // A hidden part is built once it is shown again (checks and exports build it themselves: ready()).
                // Until then it keeps the mesh it has, and a queued build of it is dropped.
                const has = this.meshes.has(key);
                keys[part.id] = has ? key : this.status.keys[part.id] ?? null;
                const failure = has ? this.failed.get(key) : this.status.errors[part.id];
                if (failure) {
                    errors[part.id] = failure;
                }
                continue;
            }
            this.wanted.set(part.id, key);
            if (this.meshes.has(key)) {
                keys[part.id] = key;
                this.stages.show(part.id, key, RANK.final, solid);
                const failure = this.failed.get(key);
                if (failure) {
                    errors[part.id] = failure;
                }
            } else {
                // Meanwhile the best picture of it so far (a draft, a coarse mesh), or else what the part showed.
                const best = this.stages.bestFor(key);
                if (best && this.meshes.has(best.key) && this.stages.better(part.id, key, best.rank, best.solid)) {
                    keys[part.id] = best.key;
                    this.stages.show(part.id, key, best.rank, best.solid);
                } else {
                    keys[part.id] = this.status.keys[part.id] ?? null;
                }
                pending.push({ part, context, key, solid });
            }
        }
        this.wantedKeys = new Set(this.wanted.values());
        this.publish({ keys, errors });
        // Drafts first, for every part, then the real meshes. A build still queued when the model is edited again is
        // dropped (see CadKernel.mesh).
        const drafts = pending.map(({ part, context, key }) => {
            // The threads as the tool form previewed them when that mesh is there (shown at once), else drawn as hidden
            // threads are (quick, and clean: quick ridges stand buried in a hole's uncut wall).
            const settings = [print, context ?? null];
            const previewed = draftPart(part, settings, this.built.get(part.id), 'ridges');
            const draft = previewed && this.meshes.has(this.key(previewed, print, context)) ? previewed
                : draftPart(part, settings, this.built.get(part.id));
            if (draft) {
                void this.draft(key, draft, print, context);
            }
            return !!draft;
        });
        pending.forEach(({ part, context, key, solid }, i) => {
            const options: MeshOptions = {
                stale: () => !this.wantedKeys.has(key),
                // With a draft shown already, a coarse mesh would only hold up the real one.
                ...(drafts[i] ? {} : { interim: (mesh: MeshData) => this.interim(key, solid, mesh, RANK.coarse) }),
            };
            const spec = builtSpec(part, [print, context ?? null]);
            this.build(part, print, context, this.quality, options).then(
                (key) => {
                    this.built.set(part.id, spec);
                    this.stages.done(key);
                    if (generation === this.generation) {
                        this.stages.show(part.id, key, RANK.final, solid);
                        this.publish({ keys: { ...this.status.keys, [part.id]: key }, errors: this.status.errors });
                    }
                },
                (error: unknown) => {
                    if (error instanceof CadJobDropped) {
                        return;
                    }
                    if (error instanceof CadBuildError) {
                        this.built.set(part.id, spec);
                    }
                    this.stages.done(key);
                    if (generation === this.generation) {
                        const reason = error instanceof Error ? error.message : String(error);
                        console.warn(`[cad] ${part.id}: ${reason}`);
                        const has = this.meshes.has(key);
                        if (has) {
                            this.stages.show(part.id, key, RANK.final, solid);
                        }
                        const keys = has ? { ...this.status.keys, [part.id]: key } : this.status.keys;
                        this.publish({ keys, errors: { ...this.status.errors, [part.id]: reason } });
                    }
                },
            );
        });
    }

    /** Builds a part's draft (see meshStages.ts) and shows it until the real mesh `final` is there. */
    private async draft(final: string, draft: Part, print: NonNullable<Project['print']>, context?: CombineContext): Promise<void> {
        const solid = meshKey(draft, print, context);
        let key: string;
        try {
            key = await this.build(draft, print, context, this.quality, {
                stale: () => !this.wantedKeys.has(final),
                interim: (mesh) => this.interim(final, solid, mesh, RANK.coarseDraft),
            });
        } catch {
            return; // a draft that fails or is dropped shows nothing: the real build says what is wrong
        }
        if (!this.failed.has(key)) {
            this.offer(final, key, RANK.draft, solid);
        }
    }

    /** A coarse mesh of `solid` sent ahead of its real mesh (CadKernel.mesh's interim), shown while `final` builds. */
    private interim(final: string, solid: string, mesh: MeshData, rank: number): void {
        const key = qualityKey(solid, 'coarse');
        if (!this.meshes.has(key)) {
            this.remember(key, mesh);
        }
        this.offer(final, key, rank, solid);
    }

    /** Shows `key`, a picture of the real mesh `final`, on the parts waiting for that, unless they show better already. */
    private offer(final: string, key: string, rank: number, solid: string): void {
        if (this.meshes.has(final) || !this.meshes.has(key) || !this.stages.offer(final, key, rank, solid)) {
            return;
        }
        const keys = { ...this.status.keys };
        let changed = false;
        for (const [partId, wanted] of this.wanted) {
            if (wanted === final && keys[partId] !== key && this.stages.better(partId, final, rank, solid)) {
                keys[partId] = key;
                this.stages.show(partId, final, rank, solid);
                changed = true;
            }
        }
        if (changed) {
            this.publish({ keys, errors: this.status.errors });
        }
    }

    /** Mesh key a part of `project` builds to (instances share their source's design), without building it. */
    keyFor(part: Part, project: Project): string {
        const shown = partsAtTimeline(project);
        return this.key(shownPart(part, shown, project), project.print ?? DEFAULT_PRINT, combineContext(part, shown));
    }

    /**
     * Builds a part of a project that is not (yet) the real one, for tool previews. The mesh is served by key like
     * any other, but the published status is left alone. `key` is null when nothing could be built; a failed
     * feature still gives the partial solid with `error`. With `range`, `change` is the key of a mesh of what those
     * steps do (null when they make nothing), for the view to highlight only that.
     */
    async preview(part: Part, project: Project, range?: ChangeRange): Promise<{ key: string | null; change?: string | null; error?: string; notes?: string[] }> {
        const shown = partsAtTimeline(project);
        const effective = shownPart(part, shown, project);
        const print = project.print ?? DEFAULT_PRINT;
        const context = combineContext(part, shown);
        try {
            if (range) {
                // The view shows only what the form's steps do, over the model as it is: the part itself is not meshed
                // for a preview (seconds on a part of many faces); that happens on OK. Later steps would be built only
                // to be thrown away, so the build stops after the form's; what they make of it shows on OK too.
                const upTo = buildsAfter(effective, range.to) ? { ...effective, features: (effective.features ?? []).slice(0, range.to + 1) } : effective;
                return { key: null, ...(await this.buildHighlight(upTo, print, range, context, this.previewKernel(part.id))) };
            }
            const key = await this.build(effective, print, context);
            const failure = this.failed.get(key);
            const notes = this.meshes.get(key)?.notes;
            return { key, ...(failure ? { error: failure } : {}), ...(notes?.length ? { notes } : {}) };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (range) {
                // Steps that fail highlight nothing; the form says why.
                return { key: null, change: null, error: message };
            }
            const key = this.key(effective, print, context);
            return { key: this.meshes.has(key) ? key : null, error: message };
        }
    }

    /**
     * Only the mesh of what the steps of `range` do to `part` (whose steps end there), under a key of its own, with
     * what the build says about them. The part itself is not meshed, and nothing is kept under its own key.
     */
    private async buildHighlight(part: Part, print: NonNullable<Project['print']>, range: ChangeRange, context: CombineContext | undefined,
        kernel: CadKernel): Promise<{ change: string | null; notes?: string[] }> {
        const quality = this.quality;
        const changeKey = createHash('sha1').update(`${this.key(part, print, context, quality)} only ${range.steps?.join(',') ?? `${range.from}-${range.to}`}`)
            .digest('hex').slice(0, 24);
        const known = this.highlights.get(changeKey);
        if (known && (!known.change || this.meshes.has(changeKey))) {
            return known;
        }
        const { mesh, change } = await kernel.meshWithChange(part, print, range, context, quality, true);
        if (change) {
            this.remember(changeKey, change);
        }
        const answer = { change: change ? changeKey : null, ...(mesh.notes?.length ? { notes: mesh.notes } : {}) };
        this.highlights.set(changeKey, answer);
        if (this.highlights.size > MAX_ENCODED) {
            this.highlights.delete(this.highlights.keys().next().value!);
        }
        return answer;
    }

    /**
     * The mesh from the kernel. A build for the view (one with `stale`) that waits behind a job nobody wants any more,
     * held up in a slow step, is also given to the spare kernel: the model rolled back, say, is then shown without
     * waiting for a fillet of the full part to end. The first answer is taken.
     */
    private meshOf(key: string, part: Part, print: NonNullable<Project['print']>, context: CombineContext | undefined,
        quality: MeshQuality, options?: MeshOptions): Promise<MeshData> {
        if (!this.spare || !options?.stale) {
            return this.kernel.mesh(part, print, context, quality, options);
        }
        const spare = this.spare;
        // Whichever kernel is second finds the mesh there and drops its own build.
        const racing: MeshOptions = { ...options, stale: () => options.stale!() || this.meshes.has(key) };
        return new Promise((resolve, reject) => {
            let open = 1;
            let done = false;
            const timer = setInterval(() => {
                if (!done && this.kernel.stuck && !racing.stale!()) {
                    clearInterval(timer);
                    open += 1;
                    spare().mesh(part, print, context, quality, racing).then(win, lose);
                }
            }, SPARE_AFTER_MS);
            const win = (mesh: MeshData): void => {
                if (!done) {
                    done = true;
                    clearInterval(timer);
                    resolve(mesh);
                }
            };
            const lose = (error: unknown): void => {
                open -= 1;
                // One kernel dropping its build while the other still works on it is no answer yet.
                if (done || (open > 0 && error instanceof CadJobDropped)) {
                    return;
                }
                done = true;
                clearInterval(timer);
                reject(error);
            };
            this.kernel.mesh(part, print, context, quality, racing).then(win, lose);
        });
    }

    private async build(part: Part, print: NonNullable<Project['print']>, context?: CombineContext,
        quality: MeshQuality = this.quality, options?: MeshOptions): Promise<string> {
        const key = this.key(part, print, context, quality);
        if (!this.meshes.has(key)) {
            try {
                this.remember(key, await this.meshOf(key, part, print, context, quality, options));
            } catch (error) {
                // Show the solid up to the failing step, so a broken feature does not make the part vanish.
                if (error instanceof CadBuildError && error.partial) {
                    this.remember(key, error.partial);
                    this.failed.set(key, error.message);
                }
                throw error;
            }
        }
        return key;
    }

    private remember(key: string, mesh: MeshData): void {
        this.meshes.set(key, mesh);
        if (this.meshes.size > MAX_ENCODED) {
            this.meshes.delete(this.meshes.keys().next().value!);
        }
    }

    private publish(status: MeshStatus): void {
        // Where each part's reference steps found the model, from the mesh it shows now.
        const followed = Object.fromEntries(Object.entries(status.keys).flatMap(([id, key]) => {
            const found = key ? this.meshes.get(key)?.followed : undefined;
            return found ? [[id, found]] : [];
        }));
        this.status = Object.keys(followed).length ? { ...status, followed } : { keys: status.keys, errors: status.errors };
        this.changed(this.status);
    }
}
