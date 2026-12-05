// 2D drawings on the server (@jarvis/core/drawing): each view's projection from the CAD kernel (cached by what it
// shows), the assistant's drawing tools, and export of whole drawings to PDF, DXF and SVG from the same layout the
// browser draws (@jarvis/core/drawingCompose).

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DEFAULT_PRINT, effectivePart, type Part, type Project, type Vec3 } from '@jarvis/core';
import {
    ASSEMBLY, DEFAULT_DRAWING_OPTIONS, drawingIdMaker, fittingScale, makeView, newSheet, nextDrawingItemId, nextViewName, ratioOf,
    repairDrawing, standardLayout, viewProjection, type Drawing, type DrawingSheet, type SheetSizeId, type ViewProjection,
} from '@jarvis/core/drawing';
import { autoCenterMarks, composeSheet, dimensionShownText, type ComposedSheet, type ViewGeometry } from '@jarvis/core/drawingCompose';
import { sheetSvg } from '@jarvis/core/drawingSvg';
import { combineContext, type CadKernel } from './cad/kernel.js';
import { placementMatrix, placements, type Host } from './hostTools.js';
import { writeDrawingPdf } from './export/drawingPdf.js';
import { writeDrawingDxf } from './export/drawingDxf.js';
import { EXPORTS_DIR } from './paths.js';
import { slug, type ProjectStore } from './store.js';
import type { HostTool } from './tools.js';

const CACHE_SIZE = 200;

/** Projections of drawing views, cached by the solids they show and how they are seen. */
export class DrawingGeometry {
    private cache = new Map<string, Promise<ViewGeometry>>();

    constructor(private readonly kernel: CadKernel) {}

    /** The geometry of a projection in the project as it is now. */
    get(project: Project, projection: Pick<ViewProjection, 'source' | 'frame' | 'section' | 'quality'>): Promise<ViewGeometry> {
        const print = project.print ?? DEFAULT_PRINT;
        const sources = sourceParts(project, projection.source);
        if (!sources.length) {
            return Promise.resolve(empty(projection.source === ASSEMBLY ? 'The assembly shows no parts.' : `There is no part ${projection.source}.`));
        }
        const parts = sources.map(({ part }) => ({ part: effectivePart(part, project.parts), context: combineContext(part, project.parts) }));
        const items = sources.flatMap(({ matrices }, shape) => matrices.map((matrix) => ({ shape, matrix })));
        const view = { frame: projection.frame, ...(projection.section ? { section: projection.section } : {}), ...(projection.quality ? { quality: projection.quality } : {}) };
        const key = createHash('sha1').update(JSON.stringify({
            view, print, items,
            parts: parts.map(({ part, context }) => ({ shape: part.shape, features: part.features, context })),
        })).digest('hex');
        const known = this.cache.get(key);
        if (known) {
            this.cache.delete(key);
            this.cache.set(key, known);
            return known;
        }
        const job = this.kernel.drawingView(parts, print, items, view).catch((e: unknown) => empty(e instanceof Error ? e.message : String(e)));
        this.cache.set(key, job);
        while (this.cache.size > CACHE_SIZE) {
            this.cache.delete(this.cache.keys().next().value as string);
        }
        return job;
    }

    /** The geometry of every view of a sheet (detail views share their parent's). */
    async sheet(project: Project, sheet: DrawingSheet): Promise<Map<string, ViewGeometry>> {
        const out = new Map<string, ViewGeometry>();
        await Promise.all(sheet.views.map(async (view) => {
            const projection = viewProjection(sheet, view);
            out.set(view.id, projection ? await this.get(project, projection) : empty('The view\'s parent view is missing.'));
        }));
        return out;
    }
}

function empty(error: string): ViewGeometry {
    return { edges: [], points: [], circles: [], cut: [], box: null, error };
}

/** The parts a model view shows, with the placement of each copy (a single part is drawn in its own frame). */
function sourceParts(project: Project, source: string): { part: Part; matrices: (number[] | null)[] }[] {
    if (source === ASSEMBLY) {
        const hidden = new Set(project.view.hidden ?? []);
        return project.parts.filter((p) => !hidden.has(p.id)).map((part) => ({ part, matrices: placements(part).map(placementMatrix) }));
    }
    const part = project.parts.find((p) => p.id === source);
    return part ? [{ part, matrices: [null] }] : [];
}

/** A source given by the assistant: "assembly", a part id or a part name. */
function resolveSource(project: Project, source: string): string {
    if (source === 'assembly' || source === ASSEMBLY) {
        return ASSEMBLY;
    }
    const part = project.parts.find((p) => p.id === source) ?? project.parts.find((p) => p.name.toLowerCase() === source.toLowerCase());
    if (!part) {
        throw new Error(`No part ${source}; give a part id or name, or "assembly"`);
    }
    return part.instanceOf ?? part.id;
}

function sourceName(project: Project, source: string): string {
    return source === ASSEMBLY ? project.name : project.parts.find((p) => p.id === source)?.name ?? source;
}

function sourceMaterial(project: Project, source: string): string {
    if (source === ASSEMBLY) {
        return '';
    }
    const part = project.parts.find((p) => p.id === source);
    return part ? effectivePart(part, project.parts).material.name ?? '' : '';
}

/** Lays out every sheet of a drawing with the kernel's geometry. */
export async function composeDrawing(project: Project, drawing: Drawing, geometry: DrawingGeometry): Promise<ComposedSheet[]> {
    const out: ComposedSheet[] = [];
    for (const [i, sheet] of drawing.sheets.entries()) {
        const known = await geometry.sheet(project, sheet);
        out.push(composeSheet(drawing, sheet, {
            geometry: (view) => known.get(view.id) ?? null,
            sourceName: (s) => sourceName(project, s),
            material: (s) => sourceMaterial(project, s),
            sheetIndex: i,
        }));
    }
    return out;
}

function nextDrawingName(project: Project): string {
    let n = 0;
    for (const d of project.drawings ?? []) {
        const m = /^Draw(\d+)$/.exec(d.name);
        if (m) n = Math.max(n, Number(m[1]));
    }
    return `Draw${n + 1}`;
}

function findDrawing(project: Project, id: string | undefined): Drawing {
    const list = project.drawings ?? [];
    const drawing = id ? list.find((d) => d.id === id || d.name.toLowerCase() === id.toLowerCase()) : list[list.length - 1];
    if (!drawing) {
        throw new Error(id ? `No drawing ${id}` : 'The project has no drawings yet; make one with drawing_create');
    }
    return drawing;
}

/** Size of a model from its front and top projections: width, height, depth. */
function modelSize(front: ViewGeometry, top: ViewGeometry): Vec3 {
    const extent = (g: ViewGeometry, axis: 0 | 1) => (g.box ? g.box[1][axis] - g.box[0][axis] : 0);
    return [extent(front, 0), extent(front, 1), extent(top, 1)];
}

export interface StandardViewsOptions {
    views: 'standard3' | 'standard3iso' | 'front' | 'none';
    style: 'wireframe' | 'hiddenVisible' | 'hiddenRemoved';
    centerMarks: boolean;
    /** Sheet scale; null: the largest preferred scale that fits. */
    scale: [number, number] | null;
}

/** Adds Standard 3 View (and an isometric view) of `source` to a sheet, choosing the scale if asked. */
export async function addStandardViews(
    project: Project, drawing: Drawing, sheetIndex: number, source: string, options: StandardViewsOptions, geometry: DrawingGeometry,
): Promise<Drawing> {
    const d: Drawing = JSON.parse(JSON.stringify(drawing));
    const sheet = d.sheets[sheetIndex];
    if (options.views === 'none') {
        return d;
    }
    const frontView = makeView('model', { id: nextDrawingItemId(d, 'v'), name: nextViewName(d), source, orientation: 'front', at: [0, 0] });
    frontView.display = { style: options.style, tangent: 'visible' };
    const topDir: [number, number] = sheet.projection === 'third' ? [0, 1] : [0, -1];
    const front = await geometry.get(project, { source, frame: viewProjection({ ...sheet, views: [frontView] }, frontView)!.frame });
    if (front.error) {
        throw new Error(front.error);
    }
    const probeTop = { ...sheet, views: [frontView, makeView('projected', { id: 'probe', name: 'probe', parent: frontView.id, direction: topDir, at: [0, 0] })] };
    const top = await geometry.get(project, viewProjection(probeTop, probeTop.views[1])!);
    const size = modelSize(front, top);
    if (options.scale) {
        sheet.scale = options.scale;
    } else {
        sheet.scale = ratioOf(fittingScale(size, sheet.width, sheet.height));
    }
    const scale = sheet.scale[0] / sheet.scale[1];
    const layout = standardLayout(sheet, size, scale, options.views === 'standard3iso');
    frontView.at = layout.front;
    sheet.views.push(frontView);
    if (options.views !== 'front') {
        sheet.views.push(makeView('projected', { id: nextDrawingItemId(d, 'v'), name: nextViewName(d), parent: frontView.id, direction: topDir, at: layout.top }));
        sheet.views.push(makeView('projected', { id: nextDrawingItemId(d, 'v'), name: nextViewName(d), parent: frontView.id, direction: [1, 0], at: layout.side }));
    }
    if (options.views === 'standard3iso') {
        const iso = makeView('model', { id: nextDrawingItemId(d, 'v'), name: nextViewName(d), source, orientation: 'isometric', at: layout.iso });
        iso.display = { style: 'hiddenRemoved', tangent: 'visible' };
        sheet.views.push(iso);
    }
    if (options.centerMarks) {
        const makeId = drawingIdMaker(d, 'a');
        for (const view of sheet.views) {
            if (view.kind === 'model' && view.orientation !== 'front') {
                continue;
            }
            const projection = viewProjection(sheet, view);
            if (!projection) continue;
            const g = await geometry.get(project, projection);
            sheet.annotations.push(...autoCenterMarks(g, view.id, makeId));
        }
    }
    return d;
}

const p2 = z.tuple([z.number(), z.number()]);
const sizeEnum = z.enum(['A0', 'A1', 'A2', 'A3', 'A4', 'A', 'B', 'C', 'D', 'E', 'custom']);

/** Rounds view-coordinate numbers for the assistant. */
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function drawingTools(store: ProjectStore, host: Host, geometry: DrawingGeometry): HostTool[] {
    const save = (drawing: Drawing) => store.mutate((draft) => {
        const list = draft.drawings ?? [];
        const i = list.findIndex((d) => d.id === drawing.id);
        if (i >= 0) list[i] = drawing;
        else list.push(drawing);
        draft.drawings = list;
    });
    return [
        {
            name: 'drawing_create',
            description: 'Makes a 2D drawing (SolidWorks-style drawing sheet with border, zones and title block) of a part or of the '
                + 'assembly, by default with Standard 3 View (front, top and side views, aligned, in first- or third-angle '
                + 'projection) plus an isometric view, at the largest preferred scale that fits, hidden lines removed and center '
                + 'marks on holes. source: a part id or name, or "assembly". Returns the drawing\'s id and its views. Add '
                + 'dimensions and notes afterwards with drawing_view_geometry and drawings_set; export with drawing_export.',
            schema: {
                source: z.string(),
                name: z.string().optional(),
                size: sizeEnum.optional().describe('Sheet size; default A3'),
                portrait: z.boolean().optional(),
                width: z.number().optional().describe('Custom size width in mm'),
                height: z.number().optional().describe('Custom size height in mm'),
                scale: p2.optional().describe('Sheet scale [a, b] for a:b; default: the largest preferred scale that fits'),
                projection: z.enum(['first', 'third']).optional().describe('Default first angle (ISO)'),
                views: z.enum(['standard3', 'standard3iso', 'front', 'none']).optional().describe('Default standard3iso'),
                style: z.enum(['wireframe', 'hiddenVisible', 'hiddenRemoved']).optional(),
                centerMarks: z.boolean().optional().describe('Center marks on circles seen face on; default true'),
            },
            run: async (args: {
                source: string; name?: string; size?: SheetSizeId; portrait?: boolean; width?: number; height?: number; scale?: [number, number];
                projection?: 'first' | 'third'; views?: StandardViewsOptions['views']; style?: StandardViewsOptions['style']; centerMarks?: boolean;
            }) => {
                const project = store.get();
                const source = resolveSource(project, args.source);
                const id = `drw${Date.now().toString(36)}`;
                const size = args.size ?? 'A3';
                let drawing: Drawing = {
                    id,
                    name: args.name ?? nextDrawingName(project),
                    sheets: [newSheet(1, size, {
                        portrait: args.portrait, projection: args.projection ?? 'first',
                        ...(size === 'custom' ? { width: args.width ?? 420, height: args.height ?? 297 } : {}),
                    })],
                    titleBlock: {},
                    options: { ...DEFAULT_DRAWING_OPTIONS },
                    created: new Date().toISOString().slice(0, 10),
                };
                drawing = await addStandardViews(project, drawing, 0, source, {
                    views: args.views ?? 'standard3iso', style: args.style ?? 'hiddenRemoved', centerMarks: args.centerMarks ?? true, scale: args.scale ?? null,
                }, geometry);
                save(drawing);
                const sheet = drawing.sheets[0];
                return {
                    text: `Made ${drawing.name} (${drawing.id}) of ${sourceName(project, source)} on a ${sheet.size} sheet at ${sheet.scale.join(':')}, `
                        + `${sheet.projection} angle: ${sheet.views.map((v) => `${v.name} (${v.id}, ${v.kind}${v.kind === 'model' ? ` ${v.orientation}` : ''})`).join(', ')}.`,
                };
            },
        },
        {
            name: 'drawing_add_views',
            description: 'Adds Standard 3 View (front, top and side, aligned) of a part or the assembly to a sheet of an existing drawing, '
                + 'optionally with an isometric view or only the front view. rescale: choose the largest preferred scale that fits '
                + 'and set it as the sheet scale (default false: keep the sheet scale).',
            schema: {
                drawingId: z.string(),
                sheet: z.number().int().min(1).optional().describe('Sheet number from 1; default 1'),
                source: z.string(),
                views: z.enum(['standard3', 'standard3iso', 'front']).optional().describe('Default standard3'),
                style: z.enum(['wireframe', 'hiddenVisible', 'hiddenRemoved']).optional(),
                centerMarks: z.boolean().optional(),
                rescale: z.boolean().optional(),
            },
            run: async (args: {
                drawingId: string; sheet?: number; source: string; views?: 'standard3' | 'standard3iso' | 'front';
                style?: StandardViewsOptions['style']; centerMarks?: boolean; rescale?: boolean;
            }) => {
                const project = store.get();
                const drawing = findDrawing(project, args.drawingId);
                const index = (args.sheet ?? 1) - 1;
                if (!drawing.sheets[index]) {
                    throw new Error(`${drawing.name} has no sheet ${index + 1}`);
                }
                const source = resolveSource(project, args.source);
                const out = await addStandardViews(project, drawing, index, source, {
                    views: args.views ?? 'standard3', style: args.style ?? 'hiddenRemoved', centerMarks: args.centerMarks ?? drawing.options.autoCenterMarks,
                    scale: args.rescale ? null : drawing.sheets[index].scale,
                }, geometry);
                save(out);
                const added = out.sheets[index].views.filter((v) => !drawing.sheets[index].views.some((w) => w.id === v.id));
                return { text: `Added ${added.map((v) => `${v.name} (${v.id})`).join(', ')} to ${drawing.name} sheet ${index + 1} at ${out.sheets[index].scale.join(':')}.` };
            },
        },
        {
            name: 'drawing_get',
            description: 'Reads the project\'s drawings: without drawingId a list (id, name, sheets, views); with drawingId (id or '
                + 'name) the whole drawing as JSON (sheets, views, annotations, title block, options) and each dimension\'s '
                + 'shown text. View coordinates are model mm in the view\'s plane; sheet coordinates are mm from the lower left.',
            schema: { drawingId: z.string().optional() },
            run: async ({ drawingId }: { drawingId?: string }) => {
                const project = store.get();
                if (!drawingId) {
                    const list = (project.drawings ?? []).map((d) => ({
                        id: d.id, name: d.name, sheets: d.sheets.map((s) => ({ id: s.id, name: s.name, size: s.size, scale: s.scale, views: s.views.map((v) => `${v.name} (${v.id})`) })),
                    }));
                    return { text: list.length ? JSON.stringify(list) : 'The project has no drawings.' };
                }
                const drawing = findDrawing(project, drawingId);
                const texts: Record<string, string> = {};
                for (const sheet of drawing.sheets) {
                    const known = await geometry.sheet(project, sheet);
                    for (const a of sheet.annotations) {
                        if (a.type === 'dimension') {
                            texts[a.id] = dimensionShownText(drawing, sheet, a, (v) => known.get(v.id) ?? null);
                        }
                    }
                }
                return { text: JSON.stringify({ drawing, dimensionTexts: texts }) };
            },
        },
        {
            name: 'drawing_view_geometry',
            description: 'What a drawing view shows, to place dimensions and annotations: its box, vertices (with model positions), '
                + 'circles seen face on and straight edges, all in the view\'s coordinates (model mm), and where the view sits on '
                + 'the sheet (sheet = origin + scale × view point). Dimension references use these points, lines and circles.',
            schema: { drawingId: z.string(), viewId: z.string() },
            run: async ({ drawingId, viewId }: { drawingId: string; viewId: string }) => {
                const project = store.get();
                const drawing = findDrawing(project, drawingId);
                const sheet = drawing.sheets.find((s) => s.views.some((v) => v.id === viewId || v.name === viewId));
                const view = sheet?.views.find((v) => v.id === viewId || v.name === viewId);
                if (!sheet || !view) {
                    throw new Error(`${drawing.name} has no view ${viewId}`);
                }
                const projection = viewProjection(sheet, view);
                const g = projection ? await geometry.get(project, projection) : empty('no projection');
                const placed = composeSheet(drawing, sheet, {
                    geometry: (v) => (v.id === view.id ? g : null), sourceName: () => '', material: () => '', sheetIndex: 0,
                }).views.find((v) => v.id === view.id);
                const lines = g.edges.flatMap((e) => (e.s.t === 'line' ? [{ a: e.s.a.map(r3), b: e.s.b.map(r3), visible: e.vis }] : [])).slice(0, 300);
                return {
                    text: JSON.stringify({
                        view: view.id, error: g.error, box: g.box, placement: placed && { origin: placed.origin.map(r3), scale: placed.scale },
                        points: g.points.slice(0, 300).map((p) => ({ p: p.p.map(r3), m: p.m.map(r3) })),
                        circles: g.circles.slice(0, 200).map((c) => ({ c: c.c.map(r3), r: r3(c.r), full: c.full })),
                        lines,
                    }),
                };
            },
        },
        {
            name: 'drawings_set',
            description: 'Writes a whole drawing (as drawing_get returns it): adds it, or replaces the drawing with the same id. Use it '
                + 'to add or change views, dimensions (type dimension: view, kind linear|diameter|radius|angle, refs of '
                + '{kind:"point",p} / {kind:"line",a,b} / {kind:"circle",c,r} in view coordinates, orient, at), notes, center '
                + 'marks, centerlines, geometric tolerances, datum features, surface finish symbols, sheets, the title block '
                + 'and options. Missing fields get their defaults. Undoable.',
            schema: { drawing: z.record(z.string(), z.unknown()) },
            run: async ({ drawing }: { drawing: Record<string, unknown> }) => {
                if (typeof drawing.id !== 'string' || !drawing.id) {
                    throw new Error('The drawing needs an id');
                }
                const fixed = repairDrawing(drawing as unknown as Drawing);
                save(fixed);
                return { text: `Saved ${fixed.name} (${fixed.id}): ${fixed.sheets.length} sheet(s), ${fixed.sheets.reduce((n, s) => n + s.views.length, 0)} view(s), `
                    + `${fixed.sheets.reduce((n, s) => n + s.annotations.length, 0)} annotation(s).` };
            },
        },
        {
            name: 'drawing_remove',
            description: 'Deletes a drawing from the project (undoable).',
            schema: { drawingId: z.string() },
            run: async ({ drawingId }: { drawingId: string }) => {
                const drawing = findDrawing(store.get(), drawingId);
                store.mutate((draft) => {
                    draft.drawings = (draft.drawings ?? []).filter((d) => d.id !== drawing.id);
                });
                return { text: `Deleted ${drawing.name}.` };
            },
        },
        {
            name: 'drawing_export',
            description: 'Exports a drawing at full size (1:1 in mm) and offers it as a download: pdf (every sheet, one page each), '
                + 'dxf (one sheet, R12, a layer per line type) or svg (one sheet). sheet: the sheet number for DXF and SVG '
                + '(default the first).',
            schema: { drawingId: z.string(), format: z.enum(['pdf', 'dxf', 'svg']), sheet: z.number().int().min(1).optional() },
            run: async ({ drawingId, format, sheet }: { drawingId: string; format: 'pdf' | 'dxf' | 'svg'; sheet?: number }) => {
                const project = store.get();
                const drawing = findDrawing(project, drawingId);
                const composed = await composeDrawing(project, drawing, geometry);
                mkdirSync(EXPORTS_DIR, { recursive: true });
                const base = `${slug(project.name)}-${slug(drawing.name)}`;
                let filename: string;
                if (format === 'pdf') {
                    filename = `${base}.pdf`;
                    writeFileSync(join(EXPORTS_DIR, filename), writeDrawingPdf(composed, `${project.name} ${drawing.name}`));
                } else {
                    const index = Math.min(composed.length, Math.max(1, sheet ?? 1)) - 1;
                    const suffix = composed.length > 1 ? `-${slug(drawing.sheets[index].name)}` : '';
                    filename = `${base}${suffix}.${format}`;
                    writeFileSync(join(EXPORTS_DIR, filename), format === 'dxf' ? writeDrawingDxf(composed[index]) : sheetSvg(composed[index]));
                }
                host.download(filename);
                return { text: `Saved ${filename} to ${EXPORTS_DIR} and sent it to the browser.` };
            },
        },
    ];
}

/** Body of POST /api/drawing-view: a view's projection as the browser works it out. */
export const drawingViewRequest = z.object({
    source: z.string(),
    frame: z.object({ d: z.tuple([z.number(), z.number(), z.number()]), x: z.tuple([z.number(), z.number(), z.number()]), y: z.tuple([z.number(), z.number(), z.number()]) }),
    section: z.object({
        origin: z.tuple([z.number(), z.number(), z.number()]),
        sight: z.tuple([z.number(), z.number(), z.number()]),
        along: z.object({ dir: z.tuple([z.number(), z.number(), z.number()]), from: z.number(), to: z.number() }).optional(),
        depth: z.number().nullable(),
        slice: z.boolean(),
    }).optional(),
    quality: z.enum(['auto', 'high', 'draft']).optional(),
});

