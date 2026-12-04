import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { z } from 'zod';
import { DEFAULT_PRINT, effectivePart, type Part, type Vec3 } from '@jarvis/core';
import { instanceTransforms } from '@jarvis/core/geometry';
import { combineContext, type CadKernel, type MeshData } from './cad/kernel.js';
import { combineProps, type Mat3, type MassProps, type Placement } from './cad/props.js';
import type { MeasureExactResult, MeasureRef } from './cad/measureExact.js';
import { exportStl } from './exportStl.js';
import { exportThreeMF } from './export/threeMF.js';
import { sketchEntities, writeDxf, type DxfEntity } from './export/dxf.js';
import { freecadTool } from './export/freecadTool.js';
import { importFileTool } from './import/hostTool.js';
import type { MeshService } from './meshes.js';
import { EXPORTS_DIR } from './paths.js';
import { slug, type ProjectStore } from './store.js';
import type { HostTool } from './tools.js';

/** What the tools below need from the running server. */
export interface Host {
    /** Asks the open browser for a JPEG of the viewport once its animations have settled. */
    capture: () => Promise<Buffer>;
    /** Offers a file under /api/exports to the open browser as a download. */
    download: (filename: string) => void;
    meshes: MeshService;
    kernel: CadKernel;
}

/** Axis-aligned size of a mesh in the part's frame, rotated into the world, in mm. */
function meshSize(mesh: MeshData): Vec3 {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.positions.length; i += 3) {
        for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a], mesh.positions[i + a]);
            max[a] = Math.max(max[a], mesh.positions[i + a]);
        }
    }
    return [0, 1, 2].map((a) => Math.round((max[a] - min[a]) * 10) / 10) as Vec3;
}

/** Whether a part of this size fits the bed in some orientation (sorted sides against sorted bed). */
function fitsBed(size: Vec3, bed: Vec3): boolean {
    const s = [...size].sort((a, b) => a - b);
    const b = [...bed].sort((a, c) => a - c);
    return s.every((v, i) => v <= b[i]);
}

/** World placements of every copy of a part: its own position and rotation, then its repeat copies. */
export function placements(part: Part): Placement[] {
    const [rx, ry, rz] = part.rotation.map((d) => MathUtils.degToRad(d));
    const local = new Matrix4().compose(new Vector3(...part.position),
        new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ')), new Vector3(1, 1, 1));
    return instanceTransforms(part).map((instance) => {
        const e = instance.clone().multiply(local).elements; // column-major
        return {
            rotation: [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]],
            translation: [e[12], e[13], e[14]],
        };
    });
}

/** Two decimals, or three significant figures below 1 (small masses and moments). */
const n2 = (n: number): string => {
    const a = Math.abs(n);
    return a < 1e-9 ? '0' : a >= 1 ? String(Math.round(n * 100) / 100) : String(Number(n.toPrecision(3)));
};
const vec = (v: readonly number[]): string => v.map(n2).join(', ');
const scaleMat = (m: Mat3, k: number): Mat3 => m.map((row) => row.map((v) => v * k)) as Mat3;
const sig = (n: number): number => Number(n.toPrecision(6));
const sigVec = (v: readonly number[]): number[] => v.map((x) => (Math.abs(x) < 1e-9 ? 0 : sig(x)));
const massText = (grams: number): string => (grams >= 1000 ? `${n2(grams / 1000)} kg` : `${n2(grams)} g`);

interface MeasureItemArgs {
    partId: string;
    copy?: number;
    face?: { at: Vec3; normal?: Vec3 };
    edge?: Vec3;
    vertex?: Vec3;
    point?: Vec3;
}

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** A placement as 16 numbers, column by column (three.js order). */
export function placementMatrix(p: Placement): number[] {
    const r = p.rotation;
    return [r[0][0], r[1][0], r[2][0], 0, r[0][1], r[1][1], r[2][1], 0, r[0][2], r[1][2], r[2][2], 0, ...p.translation, 1];
}

/** The measure tool's answer as text, mm and degrees. */
export function measureReport(result: MeasureExactResult, names: string[]): string {
    const mm = (n: number) => `${n2(n)} mm`;
    const lines = result.items.map((item, i) => {
        const head = `${i + 1}. ${names[i]}`;
        switch (item.kind) {
            case 'error':
                return `${head}: not found (${item.error})`;
            case 'vertex':
            case 'point':
                return `${head}, ${item.kind}: ${vec(item.point)}`;
            case 'edge': {
                const extra = item.curve === 'line' ? `, from ${vec(item.start!)} to ${vec(item.end!)}`
                    : item.curve === 'circle' ? `, radius ${mm(item.radius!)} (diameter ${mm(item.radius! * 2)}), centre ${vec(item.centre!)}, axis ${vec(item.normal!)}` : '';
                return `${head}, ${item.curve === 'other' ? 'curved' : item.curve} edge: length ${mm(item.length)}${extra}`;
            }
            case 'face': {
                const extra = item.surface === 'plane' ? `, normal ${vec(item.normal!)}`
                    : item.surface === 'cylinder' ? `, radius ${mm(item.radius!)} (diameter ${mm(item.radius! * 2)}), axis through ${vec(item.axis!.point)} along ${vec(item.axis!.direction)}`
                        : item.surface === 'sphere' ? `, radius ${mm(item.radius!)}, centre ${vec(item.centre!)}`
                            : item.surface === 'cone' ? `, apex ${vec(item.axis!.point)}, axis ${vec(item.axis!.direction)}` : '';
                return `${head}, ${item.surface === 'other' ? 'curved' : item.surface} face: area ${n2(item.area)} mm²${extra}`;
            }
        }
    });
    const pair = result.pair;
    if (pair) {
        if (pair.minimum) {
            lines.push(`Minimum distance: ${mm(pair.minimum.distance)} (dX, dY, dZ ${vec(pair.minimum.delta)}), from ${vec(pair.minimum.from)} to ${vec(pair.minimum.to)}`);
        }
        if (pair.centres) {
            lines.push(`Centre to centre: ${mm(pair.centres.distance)} (dX, dY, dZ ${vec(pair.centres.delta)})`);
        }
        if (pair.planeDistance !== undefined) {
            lines.push(`Parallel planes, apart: ${mm(pair.planeDistance)}`);
        }
        if (pair.angle) {
            lines.push(`Angle between ${pair.angle.between}: ${n2(pair.angle.degrees)}°`);
        }
    }
    if (result.totals?.length !== undefined) {
        lines.push(`Total length: ${mm(result.totals.length)}`);
    }
    if (result.totals?.area !== undefined) {
        lines.push(`Total area: ${n2(result.totals.area)} mm²`);
    }
    return `${lines.join('\n')}\nCoordinates in the assembly's frame, mm.`;
}

/** Default density (PLA), g/cm³. */
export const DEFAULT_DENSITY = 1.24;

interface PartReport {
    id: string;
    name: string;
    copies: number;
    note?: string;
    props?: MassProps;
}

/** Readable table and JSON numbers for mass_properties; density in g/cm³. */
/**
 * The mass_properties answer: text and a JSON block. `density` (g/cm³) is one for all parts, or each part's (from its
 * material) when a function is given.
 */
export function massReport(reports: PartReport[], parts: Part[], density: number | ((partId: string) => number)): string {
    const densityOf = (id: string) => (typeof density === 'number' ? density : density(id));
    const densities = [...new Set(reports.map((r) => densityOf(r.id)))];
    const uniform = densities.length <= 1;
    const lines: string[] = [uniform
        ? `Mass properties, density ${n2(densities[0] ?? DEFAULT_DENSITY)} g/cm³ (inertia in g·mm²).`
        : 'Mass properties, each part with the density of its material (inertia in g·mm²).'];
    const json: Record<string, unknown> = { density: uniform ? densities[0] ?? DEFAULT_DENSITY : null, units: { length: 'mm', mass: 'g', inertia: 'g·mm²' }, parts: [] };
    for (const r of reports) {
        const k = densityOf(r.id) / 1000; // g/mm³
        lines.push('', `${r.name} (${r.id})${r.copies > 1 ? `, ${r.copies} copies (figures for one)` : ''}${uniform ? '' : `, density ${n2(densityOf(r.id))} g/cm³`}`);
        const entry: Record<string, unknown> = { id: r.id, name: r.name, copies: r.copies, density: densityOf(r.id) };
        if (r.note) {
            lines.push(`  Note: ${r.note}`);
            entry.note = r.note;
        }
        const p = r.props;
        if (p) {
            const size = [0, 1, 2].map((a) => p.bounds.max[a] - p.bounds.min[a]);
            const inertia = scaleMat(p.inertia, k);
            lines.push(
                `  Mass: ${massText(p.volume * k)}`,
                `  Volume: ${n2(p.volume / 1000)} cm³ (${n2(p.volume)} mm³)`,
                `  Surface area: ${n2(p.area)} mm²`,
                `  Centre of mass (part frame): ${vec(p.centre)} mm`,
                `  Bounding box (part frame): ${size.map(n2).join(' x ')} mm, from ${vec(p.bounds.min)} to ${vec(p.bounds.max)}`,
                `  Principal moments at the centre of mass: ${p.principal.moments.map((m) => n2(m * k)).join(', ')} g·mm²`,
                ...p.principal.axes.map((a, i) => `    axis ${i + 1}: ${a.map((x) => n2(x)).join(', ')}`),
                `  Inertia tensor at the centre of mass (part axes): ${inertia.map((row) => `[${row.map(n2).join(', ')}]`).join(' ')} g·mm²`,
            );
            Object.assign(entry, {
                volume: sig(p.volume), area: sig(p.area), mass: sig(p.volume * k),
                centre: sigVec(p.centre), bounds: { min: sigVec(p.bounds.min), max: sigVec(p.bounds.max) },
                inertia: inertia.map(sigVec), principalMoments: sigVec(p.principal.moments.map((m) => m * k)),
                principalAxes: p.principal.axes.map(sigVec),
            });
        }
        (json.parts as unknown[]).push(entry);
    }
    const built = reports.filter((r) => r.props);
    const copies = built.reduce((s, r) => s + r.copies, 0);
    if (copies > 1) {
        // Each part's figures weighted by its density, so the combined "volume" is the mass and the inertia is in g·mm².
        const weighted = built.map((r) => {
            const k = densityOf(r.id) / 1000;
            return { props: { ...r.props!, volume: r.props!.volume * k, inertia: scaleMat(r.props!.inertia, k) }, placements: placements(parts.find((p) => p.id === r.id)!) };
        });
        const total = combineProps(weighted)!;
        const volume = built.reduce((s, r) => s + r.props!.volume * r.copies, 0);
        lines.push(
            '', `Total (${copies} bodies${built.length < reports.length ? `; ${reports.length - built.length} part(s) without a body left out` : ''})`,
            `  Mass: ${massText(total.volume)}`,
            `  Volume: ${n2(volume / 1000)} cm³ (${n2(volume)} mm³)`,
            `  Surface area: ${n2(total.area)} mm² (sum of the bodies)`,
            `  Centre of mass (world): ${vec(total.centre)} mm`,
            `  Principal moments at the centre of mass: ${total.principal.moments.map((m) => n2(m)).join(', ')} g·mm²`,
            `  Inertia tensor at the centre of mass (world axes): ${total.inertia.map((row) => `[${row.map(n2).join(', ')}]`).join(' ')} g·mm²`,
        );
        json.total = {
            bodies: copies, volume: sig(volume), area: sig(total.area), mass: sig(total.volume),
            centre: sigVec(total.centre), inertia: total.inertia.map(sigVec),
            principalMoments: sigVec(total.principal.moments), principalAxes: total.principal.axes.map(sigVec),
        };
    }
    return `${lines.join('\n')}\n\n\`\`\`json\n${JSON.stringify(json)}\n\`\`\``;
}

export function createHostTools(store: ProjectStore, host: Host): HostTool[] {
    return [
        {
            name: 'view_screenshot',
            description: 'Returns an image of the 3D viewport as the user sees it now (callout labels are not included). '
                + 'Use it to check your own modelling work. Set the camera with view_set first for another angle.',
            schema: {},
            run: async () => {
                const image = await host.capture();
                return { text: 'Current viewport:', image: { data: image.toString('base64'), mimeType: 'image/jpeg' } };
            },
        },
        {
            name: 'cad_check',
            description: 'Waits for the CAD kernel to build every part, then reports build errors (a feature that '
                + 'failed, by name), each part\'s real size, and whether printed parts fit the printer bed. '
                + 'Call it after building or editing features, before the screenshot.',
            schema: {},
            run: async () => {
                const project = store.get();
                await host.meshes.ready(project);
                const status = host.meshes.current();
                const bed = (project.print ?? DEFAULT_PRINT).bed;
                const lines = project.parts.map((part) => {
                    const mesh = host.meshes.meshFor(part, project);
                    const size = mesh ? meshSize(mesh) : null;
                    const notes = [
                        status.errors[part.id] ? `ERROR ${status.errors[part.id]}` : null,
                        size ? `${size.join(' x ')} mm` : 'not built',
                        size && !fitsBed(size, bed) ? `TOO BIG for the ${bed.join('x')} bed` : null,
                    ].filter(Boolean);
                    return `${part.id}: ${notes.join('; ')}`;
                });
                const errors = Object.keys(status.errors).length;
                return { text: `${errors ? `${errors} part(s) failed to build.` : 'All parts built.'}\n${lines.join('\n')}` };
            },
        },
        {
            name: 'mass_properties',
            description: 'Mass properties of parts from the real CAD solid: mass, volume, surface area, centre of mass, '
                + 'bounding box and moments of inertia, per part and for all together (world frame, repeat copies '
                + 'included). density in g/cm³ for all parts (PETG 1.27, ABS 1.04, aluminium 2.70, steel 7.85); without it each '
                + 'part takes its material\'s density, else PLA 1.24. Changes nothing.',
            schema: {
                partIds: z.array(z.string()).min(1).optional().describe('Only these parts (default: all)'),
                density: z.number().positive().max(30).optional().describe('g/cm³'),
            },
            run: async ({ partIds, density }: { partIds?: string[]; density?: number }) => {
                const project = store.get();
                const print = project.print ?? DEFAULT_PRINT;
                const ids = partIds ?? project.parts.map((p) => p.id);
                const unknown = ids.filter((id) => !project.parts.some((p) => p.id === id));
                if (unknown.length) {
                    throw new Error(`No part with id ${unknown.join(', ')}`);
                }
                if (ids.length === 0) {
                    throw new Error('The project has no parts');
                }
                const reports: PartReport[] = [];
                for (const id of ids) {
                    const part = project.parts.find((p) => p.id === id)!;
                    const copies = placements(part).length;
                    const { props, error } = await host.kernel.properties(effectivePart(part, project.parts), print,
                        combineContext(part, project.parts));
                    const note = !props
                        ? (error ? `it failed to build (${error}), so there is no body to measure` : 'it has no solid body yet (only sketches or references)')
                        : error ? `its history failed part way (${error}); figures are for the solid before that step` : undefined;
                    reports.push({ id, name: part.name, copies, props: props ?? undefined, ...(note ? { note } : {}) });
                }
                const own = (id: string) => project.parts.find((p) => p.id === id)?.material.density ?? DEFAULT_DENSITY;
                return { text: massReport(reports, project.parts, density ?? own) };
            },
        },
        {
            name: 'measure',
            description: 'Measures picked items exactly on the CAD solids: sizes of faces, edges, vertices or free points '
                + '(area, surface type, radius, length, coordinates), and for two items the minimum distance with dX dY dZ, '
                + 'the distance between centres of circles and spheres, the angle between lines and planes and the gap '
                + 'between parallel planes; for more, total length and area. Each item names a part, optionally which copy '
                + 'of a repeated part (0 = first), and one of face (a point on it, optionally its normal), edge, vertex '
                + 'or point, in that part\'s own frame (mm). Results are in the assembly\'s frame, with each part where it '
                + 'is placed. Changes nothing.',
            schema: {
                items: z.array(z.object({
                    partId: z.string(),
                    copy: z.number().int().min(0).optional(),
                    face: z.object({ at: vec3, normal: vec3.optional() }).optional(),
                    edge: vec3.optional().describe('A point on the edge'),
                    vertex: vec3.optional(),
                    point: vec3.optional().describe('A free point'),
                })).min(1).max(6),
            },
            run: async ({ items }: { items: MeasureItemArgs[] }) => {
                const project = store.get();
                const print = project.print ?? DEFAULT_PRINT;
                const ids = [...new Set(items.map((i) => i.partId))];
                const parts = ids.map((id) => {
                    const part = project.parts.find((p) => p.id === id);
                    if (!part) {
                        throw new Error(`No part with id ${id}`);
                    }
                    return part;
                });
                const refs = items.map((item, i): { shape: number; matrix: number[]; ref: MeasureRef } => {
                    const given = (['face', 'edge', 'vertex', 'point'] as const).filter((k) => item[k] !== undefined);
                    if (given.length !== 1) {
                        throw new Error(`Item ${i + 1}: give exactly one of face, edge, vertex or point`);
                    }
                    const part = parts[ids.indexOf(item.partId)];
                    const copies = placements(part);
                    const copy = item.copy ?? 0;
                    if (copy >= copies.length) {
                        throw new Error(`Item ${i + 1}: ${part.name} has ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'}`);
                    }
                    const kind = given[0];
                    const ref: MeasureRef = kind === 'face' ? { kind, at: item.face!.at, ...(item.face!.normal ? { normal: item.face!.normal } : {}) }
                        : { kind, at: item[kind]! };
                    return { shape: ids.indexOf(item.partId), matrix: placementMatrix(copies[copy]), ref };
                });
                const measured = await host.kernel.measure(parts.map((part) => ({ part: effectivePart(part, project.parts),
                    context: combineContext(part, project.parts) })), print, refs);
                const names = items.map((item) => {
                    const part = parts[ids.indexOf(item.partId)];
                    const copies = placements(part).length;
                    return copies > 1 ? `${part.name} copy ${(item.copy ?? 0) + 1}` : part.name;
                });
                return { text: measureReport(measured, names) };
            },
        },
        {
            name: 'interference_check',
            description: 'Interference detection on the assembly, exactly on the CAD solids as placed: every pair of '
                + 'components (and copies of repeated parts) that share volume, with the volume, largest first. partIds: '
                + 'check only these against each other and the rest (one part: only what it touches; default all shown '
                + 'parts). coincidence: also list pairs that only touch. multibody: also check the bodies within each '
                + 'part. includeHidden: also hidden parts. Changes nothing.',
            schema: {
                partIds: z.array(z.string()).min(1).optional(),
                coincidence: z.boolean().optional(),
                multibody: z.boolean().optional(),
                includeHidden: z.boolean().optional(),
            },
            run: async ({ partIds, coincidence, multibody, includeHidden }: { partIds?: string[]; coincidence?: boolean; multibody?: boolean; includeHidden?: boolean }) => {
                const project = store.get();
                const unknown = (partIds ?? []).filter((id) => !project.parts.some((p) => p.id === id));
                if (unknown.length) {
                    throw new Error(`No part with id ${unknown.join(', ')}`);
                }
                const hidden = new Set(includeHidden ? [] : project.view.hidden ?? []);
                const parts = project.parts.filter((p) => !hidden.has(p.id) || partIds?.includes(p.id));
                const components = parts.flatMap((part, shape) => placements(part).map((placement, copy) => ({ part, copy, shape, matrix: placementMatrix(placement) })));
                const print = project.print ?? DEFAULT_PRINT;
                const found = await host.kernel.interference(parts.map((part) => ({ part: effectivePart(part, project.parts),
                    context: combineContext(part, project.parts) })), print, components.map(({ shape, matrix }) => ({ shape, matrix })),
                { coincidence: !!coincidence, multibody: !!multibody });
                // Selected components: only pairs with one of them (one picked: what it touches; several: among them).
                const chosen = partIds?.length ? new Set(partIds) : null;
                const keep = found.filter((f) => {
                    if (!chosen) return true;
                    const [a, b] = [components[f.a.component].part.id, components[f.b.component].part.id];
                    return chosen.size === 1 ? chosen.has(a) || chosen.has(b) : chosen.has(a) && chosen.has(b);
                });
                const name = (c: { component: number; body: number }) => {
                    const { part, copy } = components[c.component];
                    const copies = placements(part).length;
                    return `${part.name}${copies > 1 ? ` copy ${copy + 1}` : ''}${multibody ? ` body ${c.body + 1}` : ''}`;
                };
                const results = keep.map((f) => ({
                    a: { partId: components[f.a.component].part.id, copy: components[f.a.component].copy, body: f.a.body, name: name(f.a) },
                    b: { partId: components[f.b.component].part.id, copy: components[f.b.component].copy, body: f.b.body, name: name(f.b) },
                    kind: f.kind, volume: Number(f.volume.toPrecision(6)), ...(f.mesh ? { mesh: f.mesh } : {}),
                }));
                const lines = results.map((r, i) => `${i + 1}. ${r.a.name} and ${r.b.name}: ${r.kind === 'coincident' ? 'touching' : `${n2(r.volume)} mm³`}`);
                const interfering = results.filter((r) => r.kind === 'interference').length;
                const head = interfering ? `${interfering} interference${interfering === 1 ? '' : 's'} found.` : 'No interferences.';
                return { text: `${head}${lines.length ? `\n${lines.join('\n')}` : ''}\n\n\`\`\`json\n${JSON.stringify({ results })}\n\`\`\`` };
            },
        },
        {
            name: 'export_stl',
            description: 'Exports parts as binary STL (mm, Z up) and offers them to the user as downloads. '
                + 'By default every part shown (hidden parts are left out), one file per part, each as placed in the '
                + 'assembly (the user orients them in the slicer). ownFrame: each part in its own coordinates, as a part '
                + 'file is saved. combined: one file with all of them.',
            schema: {
                partIds: z.array(z.string()).min(1).optional().describe('Only these parts'),
                combined: z.boolean().optional(),
                ownFrame: z.boolean().optional().describe('Each part in its own coordinates instead of as placed'),
            },
            run: async ({ partIds, combined, ownFrame }) => {
                const project = store.get();
                const hidden = new Set(project.view.hidden ?? []);
                const ids: string[] = partIds ?? project.parts.filter((p) => !hidden.has(p.id)).map((p) => p.id);
                if (ids.length === 0) {
                    throw new Error('Nothing to export: no part is shown');
                }
                // Exports are always meshed at fine, whatever display quality the view uses; only the parts exported.
                await host.meshes.ready(project, 'fine', ids);
                const meshFor = (part: (typeof project.parts)[number]) => host.meshes.meshFor(part, project, 'fine');
                // Files named after the parts (their ids where two share a name).
                const names = ids.map((id) => slug(project.parts.find((p) => p.id === id)?.name ?? '') || id);
                const fileOf = (i: number): string => (names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : ids[i]);
                const options = { ownFrame: !!ownFrame };
                const files: [string, Buffer][] = combined || ids.length === 1
                    ? [[`${slug(project.name)}${ids.length === 1 && !combined ? `-${fileOf(0)}` : ''}.stl`, exportStl(project, meshFor, ids, options)]]
                    : ids.map((id, i) => [`${slug(project.name)}-${fileOf(i)}.stl`, exportStl(project, meshFor, [id], options)]);
                mkdirSync(EXPORTS_DIR, { recursive: true });
                for (const [filename, stl] of files) {
                    writeFileSync(join(EXPORTS_DIR, filename), stl);
                    host.download(filename);
                }
                const missing = ids.filter((id) => {
                    const part = project.parts.find((p) => p.id === id);
                    return part && !host.meshes.meshFor(part, project, 'fine');
                });
                return {
                    text: `Saved ${files.map(([f]) => f).join(', ')} to ${EXPORTS_DIR} and sent to the browser.`
                        + (missing.length ? ` These had no CAD solid and used the preview shape: ${missing.join(', ')}.` : ''),
                };
            },
        },
        {
            name: 'export_3mf',
            description: 'Exports parts as one 3MF file (mm, Z up), each part a named, coloured object placed as in the '
                + 'assembly, every copy of a repeated part included, and offers it as a download. By default every part '
                + 'shown. ownFrame: each part once in its own coordinates.',
            schema: {
                partIds: z.array(z.string()).min(1).optional().describe('Only these parts'),
                ownFrame: z.boolean().optional(),
            },
            run: async ({ partIds, ownFrame }: { partIds?: string[]; ownFrame?: boolean }) => {
                const project = store.get();
                const hidden = new Set(project.view.hidden ?? []);
                const ids: string[] = partIds ?? project.parts.filter((p) => !hidden.has(p.id)).map((p) => p.id);
                if (ids.length === 0) {
                    throw new Error('Nothing to export: no part is shown');
                }
                await host.meshes.ready(project, 'fine', ids);
                const bytes = exportThreeMF(project, (part) => host.meshes.meshFor(part, project, 'fine'), ids, { ownFrame: !!ownFrame });
                const one = ids.length === 1 ? project.parts.find((p) => p.id === ids[0]) : null;
                const filename = `${slug(project.name)}${one ? `-${slug(one.name) || one.id}` : ''}.3mf`;
                mkdirSync(EXPORTS_DIR, { recursive: true });
                writeFileSync(join(EXPORTS_DIR, filename), bytes);
                host.download(filename);
                return { text: `Saved ${filename} (${ids.length} part${ids.length === 1 ? '' : 's'}) to ${EXPORTS_DIR} and sent to the browser.` };
            },
        },
        {
            name: 'export_dxf',
            description: 'Exports a 2D DXF (R12, mm) of a sketch\'s profiles in the sketch\'s own coordinates, or of a flat '
                + 'face of a part laid flat (its outline and holes, for laser or water-jet cutting), and offers it as a '
                + 'download. Give partId and either sketch (a sketch step\'s id or name) or face (a point on the face in the '
                + 'part\'s frame, optionally its normal). Lines, arcs and circles stay exact; other curves become polylines.',
            schema: {
                partId: z.string(),
                sketch: z.string().optional(),
                face: z.object({ at: vec3, normal: vec3.optional() }).optional(),
            },
            run: async ({ partId, sketch, face }: { partId: string; sketch?: string; face?: { at: Vec3; normal?: Vec3 } }) => {
                const project = store.get();
                const part = project.parts.find((p) => p.id === partId);
                if (!part) {
                    throw new Error(`No part with id ${partId}`);
                }
                if (!sketch === !face) {
                    throw new Error('Give either sketch or face');
                }
                let entities: DxfEntity[];
                let name: string;
                if (sketch) {
                    const step = effectivePart(part, project.parts).features?.find((f) => f.op === 'sketch' && (f.id === sketch || f.name === sketch));
                    if (!step || step.op !== 'sketch') {
                        throw new Error(`${part.name} has no sketch step ${sketch}`);
                    }
                    entities = sketchEntities(step.sketch.profiles);
                    name = step.name ?? step.id;
                } else {
                    entities = await host.kernel.faceOutline(effectivePart(part, project.parts), project.print ?? DEFAULT_PRINT, face!,
                        combineContext(part, project.parts));
                    name = 'face';
                }
                if (entities.length === 0) {
                    throw new Error('There is nothing to export: the outline is empty');
                }
                const filename = `${slug(project.name)}-${slug(part.name) || part.id}-${slug(name) || 'outline'}.dxf`;
                mkdirSync(EXPORTS_DIR, { recursive: true });
                writeFileSync(join(EXPORTS_DIR, filename), writeDxf(entities));
                host.download(filename);
                return { text: `Saved ${filename} (${entities.length} entities) to ${EXPORTS_DIR} and sent to the browser.` };
            },
        },
        {
            name: 'export_step',
            description: 'Exports the whole assembly as a STEP file (real solids with names and colours, for Fusion, '
                + 'FreeCAD, SolidWorks or Onshape) and offers it as a download.',
            schema: {},
            run: async () => {
                const project = store.get();
                const step = await host.kernel.step(project);
                const filename = `${slug(project.name)}.step`;
                mkdirSync(EXPORTS_DIR, { recursive: true });
                writeFileSync(join(EXPORTS_DIR, filename), step);
                host.download(filename);
                return { text: `Saved ${filename} (${Math.round(step.length / 1024)} KB) to ${EXPORTS_DIR} and sent it to the browser.` };
            },
        },
        freecadTool(store, host),
        importFileTool(store, host),
    ];
}
