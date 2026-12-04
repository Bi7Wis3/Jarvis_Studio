// What a drawing tool makes from its picks and the pointer: a new view or annotation. The same item is drawn as a
// ghost while the pointer moves and saved on the click that places it.

import {
    findView, makeView, nextLabel, ratioOf, sectionSight, viewScale,
    type Annotation, type DimRef, type Drawing, type DrawingSheet, type DrawingView, type P2,
} from '@jarvis/core/drawing';
import type { ViewPlacement } from '@jarvis/core/drawingCompose';
import type { DrawingToolId } from './drawingState';
import type { DrawingPicks, DrawingToolOptions } from './drawingTool';
import { dimensionKind, dimensionReady, linearOrient, projectedSide, spanOf, toSheet, toView } from './drawingPicks';

export interface ToolContext {
    drawing: Drawing;
    sheet: DrawingSheet;
    placed: Map<string, ViewPlacement>;
    options: DrawingToolOptions;
    picks: DrawingPicks;
}

export interface ToolItem {
    view?: DrawingView;
    annotation?: Annotation;
    /** Sheet changes that go with the item (the next view or datum label). */
    sheet?: Partial<DrawingSheet>;
}

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];

/** A view's outline in its own coordinates. */
function viewBox(at: ViewPlacement): [P2, P2] | null {
    return at.box ? [toView(at, at.box[0]), toView(at, at.box[1])] : null;
}

/**
 * The cutting line of a section in the parent's coordinates: through the first point across the whole view for
 * horizontal and vertical lines, between the two points for an auxiliary one.
 */
export function sectionLine(ctx: ToolContext, pointer: P2 | null): [P2, P2] | null {
    const { picks, options } = ctx;
    const at = picks.view ? ctx.placed.get(picks.view) : undefined;
    if (!at || picks.points.length === 0) {
        return null;
    }
    const p = picks.points[0];
    if (options.sectionLine === 'auxiliary') {
        const q = picks.points[1] ?? (pointer ? toView(at, pointer) : null);
        return q && Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-6 ? [p, q] : null;
    }
    const box = viewBox(at);
    if (!box) {
        return null;
    }
    const margin = 5 / at.scale;
    return options.sectionLine === 'horizontal'
        ? [[box[0][0] - margin, p[1]], [box[1][0] + margin, p[1]]]
        : [[p[0], box[1][1] + margin], [p[0], box[0][1] - margin]];
}

/** Picks the tool still needs before the pointer places its item (none: ready to place). */
export function stillNeeds(tool: DrawingToolId, ctx: ToolContext): string | null {
    const { picks, options } = ctx;
    switch (tool) {
        case 'model': return options.source ? null : 'Choose the part or assembly to show.';
        case 'projected': return picks.view ? null : 'Click the view to project from.';
        case 'section':
            if (!picks.view) return options.sectionLine === 'auxiliary' ? 'Click the cutting line\'s first point in a view.' : 'Click in a view where the cutting line goes.';
            if (options.sectionLine === 'auxiliary' && picks.points.length < 2) return 'Click the cutting line\'s second point.';
            return null;
        case 'detail':
            if (!picks.view) return 'Click the detail circle\'s centre in a view.';
            if (picks.points.length < 2) return 'Click to set the circle\'s size.';
            return null;
        case 'dimension':
            if (picks.refs.length === 0) return 'Pick an edge, vertex or circle in a view.';
            return dimensionReady(picks.refs) ? null : 'Pick a second edge, vertex or circle.';
        case 'centerMark': return 'Click circles or arcs in a view.';
        case 'centerline': return picks.refs.length === 0 ? 'Pick the first of two edges.' : 'Pick the second edge.';
        case 'note': return options.noteLeader && !picks.attach ? 'Click where the leader points.' : null;
        case 'gtol': return options.gtolLeader && !picks.attach ? 'Click the edge or face the leader points to.' : null;
        case 'surfaceFinish': return options.finishLeader && !picks.attach ? 'Click the surface the leader points to.' : null;
        case 'datum': return picks.attach ? null : 'Click the edge or face the datum attaches to.';
        default: return null;
    }
}

/** Point of an annotation in its view's coordinates, or on the sheet when it belongs to none. */
function annotationPoint(ctx: ToolContext, pointer: P2): P2 {
    const at = ctx.picks.view ? ctx.placed.get(ctx.picks.view) : undefined;
    return at ? toView(at, pointer) : pointer;
}

/** The item the tool would make with the pointer at `pointer` (sheet mm), or null if it is not ready. */
export function toolItem(tool: DrawingToolId, ctx: ToolContext, pointer: P2, ids: { view: string; annotation: string; name: string }): ToolItem | null {
    if (stillNeeds(tool, ctx)) {
        return null;
    }
    const { sheet, picks, options } = ctx;
    const parent = picks.view ? findView(sheet, picks.view) : undefined;
    const parentAt = picks.view ? ctx.placed.get(picks.view) : undefined;
    switch (tool) {
        case 'model': {
            const view = makeView('model', { id: ids.view, name: ids.name, source: options.source, orientation: options.orientation, at: pointer });
            view.display = { style: options.style, tangent: 'visible' };
            return { view };
        }
        case 'projected': {
            if (!parent || !parentAt?.box) return null;
            const direction = projectedSide(parentAt.box, pointer);
            return { view: makeView('projected', { id: ids.view, name: ids.name, parent: parent.id, direction, at: pointer }) };
        }
        case 'section': {
            const line = sectionLine(ctx, pointer);
            if (!parent || !parentAt || !line) return null;
            const mid: P2 = [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2];
            // The section looks away from the side it is placed on.
            const toward = sub(toView(parentAt, pointer), mid);
            const flip = dot(sectionSight({ line, flip: false }), toward) > 0;
            const label = sheet.nextViewLabel || 'A';
            const view = makeView('section', {
                id: ids.view, name: `Section View ${label}-${label}`, parent: parent.id, label, line, flip,
                partial: options.partial, slice: options.slice, depth: options.depthOn ? options.depth : null,
                hatch: { pattern: options.hatchPattern, scale: options.hatchScale, angle: options.hatchAngle },
                emphasize: options.emphasize, at: pointer,
            });
            return { view, sheet: { nextViewLabel: nextLabel(label) } };
        }
        case 'detail': {
            if (!parent || !parentAt) return null;
            const [centre, rim] = picks.points;
            const radius = Math.hypot(rim[0] - centre[0], rim[1] - centre[1]);
            if (radius < 1e-6) return null;
            const label = sheet.nextViewLabel || 'A';
            const scale = ratioOf(viewScale(sheet, parent) * Math.max(0.01, options.detailFactor));
            const view = makeView('detail', {
                id: ids.view, name: `Detail View ${label} (${scale.join(' : ')})`, parent: parent.id, label, centre, radius,
                style: options.detailStyle, outline: options.detailOutline, at: pointer, scale: { mode: 'custom', custom: scale },
            });
            return { view, sheet: { nextViewLabel: nextLabel(label) } };
        }
        case 'dimension': {
            if (!parentAt || !picks.view) return null;
            const kind = dimensionKind(picks.refs);
            if (!kind) return null;
            const at = toView(parentAt, pointer);
            const span = spanOf(picks.refs);
            const orient = kind === 'linear' && span ? linearOrient(toSheet(parentAt, span[0]), toSheet(parentAt, span[1]), pointer) : undefined;
            const refs: DimRef[] = picks.refs.map((r) => ({ ...r }));
            return { annotation: { id: ids.annotation, type: 'dimension', view: picks.view, kind, refs, at, ...(orient ? { orient } : {}) } };
        }
        case 'note': {
            const at = annotationPoint(ctx, pointer);
            return {
                annotation: {
                    id: ids.annotation, type: 'note', ...(picks.view ? { view: picks.view } : {}), at, text: options.noteText || 'Note',
                    height: options.noteHeight, border: options.noteBorder, leader: options.noteLeader ? picks.attach : null,
                },
            };
        }
        case 'gtol': {
            const datums = options.gtolDatums.split(/[\s,|]+/).filter(Boolean).slice(0, 3).map((label) => ({ label, material: 'none' as const }));
            return {
                annotation: {
                    id: ids.annotation, type: 'gtol', ...(picks.view ? { view: picks.view } : {}), at: annotationPoint(ctx, pointer),
                    leader: options.gtolLeader ? picks.attach : null, symbol: options.gtolSymbol, diameter: options.gtolDiameter,
                    tolerance: options.gtolTolerance, material: options.gtolMaterial, datums,
                },
            };
        }
        case 'datum': {
            if (!picks.attach) return null;
            const label = options.datumLabel || sheet.nextDatumLabel || 'A';
            return {
                annotation: {
                    id: ids.annotation, type: 'datum', ...(picks.view ? { view: picks.view } : {}), at: annotationPoint(ctx, pointer),
                    attach: picks.attach, label, filled: options.datumFilled,
                },
                sheet: { nextDatumLabel: nextLabel(label) },
            };
        }
        case 'surfaceFinish': {
            return {
                annotation: {
                    id: ids.annotation, type: 'surfaceFinish', ...(picks.view ? { view: picks.view } : {}), at: annotationPoint(ctx, pointer),
                    leader: options.finishLeader ? picks.attach : null, symbol: options.finishSymbol, roughness: options.finishRoughness,
                    ...(options.finishMethod ? { method: options.finishMethod } : {}), lay: options.finishLay, allAround: options.finishAllAround,
                },
            };
        }
        default:
            return null;
    }
}

/** The sheet with an item added (and its label counters advanced). */
export function withItem(sheet: DrawingSheet, item: ToolItem): DrawingSheet {
    return {
        ...sheet,
        ...item.sheet,
        views: item.view ? [...sheet.views, item.view] : sheet.views,
        annotations: item.annotation ? [...sheet.annotations, item.annotation] : sheet.annotations,
    };
}

/** Moves views and annotations by a sheet offset (dragging); views that are locked or aligned keep their fixed axis. */
export function moveItems(sheet: DrawingSheet, placed: Map<string, ViewPlacement>, ids: string[], d: P2): DrawingSheet {
    const ids2 = new Set(ids);
    return {
        ...sheet,
        views: sheet.views.map((v) => (ids2.has(v.id) && !v.locked ? { ...v, at: [v.at[0] + d[0], v.at[1] + d[1]] as P2 } : v)),
        annotations: sheet.annotations.map((a) => {
            if (!ids2.has(a.id) || !('at' in a)) return a;
            const viewId = 'view' in a ? a.view : undefined;
            const s = viewId ? placed.get(viewId)?.scale ?? 1 : 1;
            return { ...a, at: [a.at[0] + d[0] / s, a.at[1] + d[1] / s] as P2 };
        }),
    };
}
