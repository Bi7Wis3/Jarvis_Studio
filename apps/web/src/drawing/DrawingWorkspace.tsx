// The drawing sheet in place of the 3D view: the composed sheet drawn as SVG on a dark desk, panned and zoomed;
// views and annotations are selected and dragged here, and the drawing tools pick and place on it.

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type WheelEvent as ReactWheelEvent } from 'react';
import {
    ASSEMBLY, nextViewName, nextDrawingItemId, removeViews, type Drawing, type DrawingSheet, type DrawingView, type P2,
} from '@jarvis/core/drawing';
import { composeSheet, type ComposedSheet, type Prim, type ViewGeometry, type ViewPlacement } from '@jarvis/core/drawingCompose';
import { primSvg } from '@jarvis/core/drawingSvg';
import { textWidth } from '@jarvis/core/drawingText';
import { useStudio } from '../state';
import {
    changeDrawing, currentSheet, saveDrawing, sheetGeometry, useCurrentDrawing, useDrawingUi, useViewGeometry, type DrawingToolId,
} from './drawingState';
import { clearPicks, setPicks, useDrawingTool } from './drawingTool';
import { moveItems, sectionLine, stillNeeds, toolItem, withItem, type ToolContext } from './drawingActions';
import { snapAt, toSheet, toView, viewAt } from './drawingPicks';
import './drawing.css';

const GHOST_VIEW = '__ghost_v';
const GHOST_NOTE = '__ghost_a';

interface Camera {
    /** Screen pixel of the sheet origin, and pixels per mm. */
    ox: number;
    oy: number;
    zoom: number;
}

type Box = [P2, P2];

/** The sheet-space box of one primitive (text from its font metrics, turned with it). */
function primBox(p: Prim): Box {
    const pts: P2[] = [];
    switch (p.t) {
        case 'line': pts.push(p.a, p.b); break;
        case 'poly': pts.push(...p.pts); break;
        case 'circle': case 'arc': pts.push([p.c[0] - p.r, p.c[1] - p.r], [p.c[0] + p.r, p.c[1] + p.r]); break;
        case 'fill': p.loops.forEach((l) => pts.push(...l)); break;
        case 'text': {
            const w = textWidth(p.text, p.h, p.bold);
            const x0 = p.anchor === 'start' ? 0 : p.anchor === 'middle' ? -w / 2 : -w;
            const a = ((p.angle ?? 0) * Math.PI) / 180;
            for (const [x, y] of [[x0, -0.25 * p.h], [x0 + w, -0.25 * p.h], [x0 + w, p.h], [x0, p.h]] as P2[]) {
                pts.push([p.at[0] + x * Math.cos(a) - y * Math.sin(a), p.at[1] + x * Math.sin(a) + y * Math.cos(a)]);
            }
            break;
        }
    }
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}

const inBox = (b: Box, p: P2, tol: number) => p[0] >= b[0][0] - tol && p[0] <= b[1][0] + tol && p[1] >= b[0][1] - tol && p[1] <= b[1][1] + tol;
const area = (b: Box) => Math.max(1e-6, b[1][0] - b[0][0]) * Math.max(1e-6, b[1][1] - b[0][1]);

/** What a click at sheet point p selects: an annotation, else a view (its body, cutting line or detail circle). */
function hitTest(composed: ComposedSheet, sheet: DrawingSheet, p: P2, tol: number): string | null {
    const annotationIds = new Set(sheet.annotations.map((a) => a.id));
    const viewIds = new Set(sheet.views.map((v) => v.id));
    const merged = new Map<string, Box>();
    for (const prim of composed.prims) {
        if (!prim.owner || !annotationIds.has(prim.owner)) continue;
        const b = primBox(prim);
        const m = merged.get(prim.owner);
        merged.set(prim.owner, m ? [[Math.min(m[0][0], b[0][0]), Math.min(m[0][1], b[0][1])], [Math.max(m[1][0], b[1][0]), Math.max(m[1][1], b[1][1])]] : b);
    }
    let best: { id: string; a: number } | null = null;
    for (const [id, b] of merged) {
        if (inBox(b, p, tol) && (!best || area(b) < best.a)) best = { id, a: area(b) };
    }
    if (best) return best.id;
    const view = viewAt(sheet, composed.views, p);
    if (view) return view.id;
    for (const prim of composed.prims) {
        if (prim.owner && viewIds.has(prim.owner) && prim.t !== 'text' && inBox(primBox(prim), p, tol)) {
            return prim.owner;
        }
    }
    return null;
}

/** Groups primitives by owner, in drawing order, as SVG markup. */
function ownerGroups(prims: Prim[]): { owner: string; svg: string }[] {
    const out: { owner: string; svg: string }[] = [];
    for (const p of prims) {
        const owner = p.owner ?? '';
        const last = out[out.length - 1];
        if (last && last.owner === owner) {
            last.svg += primSvg(p);
        } else {
            out.push({ owner, svg: primSvg(p) });
        }
    }
    return out;
}

const TOOLS_THAT_PLACE: DrawingToolId[] = ['model', 'projected', 'section', 'detail', 'dimension', 'note', 'gtol', 'datum', 'surfaceFinish', 'centerMark', 'centerline'];

export function DrawingWorkspace() {
    const project = useStudio((s) => s.project);
    const meshKeys = useStudio((s) => s.meshes.keys);
    const drawing = useCurrentDrawing();
    const sheetIndex = useDrawingUi((s) => s.sheetIndex);
    const selected = useDrawingUi((s) => s.selected);
    const tool = useDrawingUi((s) => s.tool);
    const known = useViewGeometry((s) => s.known);
    const options = useDrawingTool((s) => s.options);
    const picks = useDrawingTool((s) => s.picks);
    const host = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState<[number, number]>([0, 0]);
    const [camera, setCamera] = useState<Camera | null>(null);
    const [pointer, setPointer] = useState<P2 | null>(null);
    const [drag, setDrag] = useState<{ ids: string[]; from: P2; d: P2; moved: boolean } | null>(null);
    const pan = useRef<{ x: number; y: number; cam: Camera } | null>(null);
    const sheet = currentSheet(drawing, sheetIndex);
    const placingTool = tool && tool !== 'props' && TOOLS_THAT_PLACE.includes(tool) ? tool : null;

    useEffect(() => {
        const el = host.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
        ro.observe(el);
        setSize([el.clientWidth, el.clientHeight]);
        return () => ro.disconnect();
    }, []);

    const fit = useCallback(() => {
        if (!sheet || !size[0]) return;
        // Leave room for the left panel and the toolbar.
        const left = 290;
        const top = 64;
        const w = Math.max(100, size[0] - left - 24);
        // and the prompt bar along the bottom.
        const h = Math.max(100, size[1] - top - 96);
        const zoom = Math.min(w / sheet.width, h / sheet.height);
        setCamera({ zoom, ox: left + (w - sheet.width * zoom) / 2, oy: top + (h + sheet.height * zoom) / 2 });
    }, [sheet?.width, sheet?.height, size[0], size[1]]);

    // Fit when the sheet changes size or another sheet is shown.
    useEffect(() => { fit(); }, [fit, sheet?.id]);

    const geometry = useMemo(() => {
        if (!sheet || !project) return new Map<string, ViewGeometry | null>();
        return sheetGeometry(sheet, project, meshKeys, known);
    }, [sheet, project, meshKeys, known]);

    const ctxFor = (s: DrawingSheet, g: Map<string, ViewGeometry | null>) => ({
        geometry: (view: DrawingView) => g.get(view.id) ?? null,
        sourceName: (source: string) => (source === ASSEMBLY ? project?.name ?? 'Assembly' : project?.parts.find((p) => p.id === source)?.name ?? source),
        material: (source: string) => (source === ASSEMBLY ? '' : project?.parts.find((p) => p.id === source)?.material?.name ?? ''),
        sheetIndex: drawing ? drawing.sheets.findIndex((x) => x.id === s.id) : 0,
    });

    // The sheet as stored, for picking and as the base of ghosts.
    const base = useMemo(() => (drawing && sheet ? composeSheet(drawing, sheet, ctxFor(sheet, geometry)) : null), [drawing, sheet, geometry]);
    const placed = useMemo(() => new Map((base?.views ?? []).map((v) => [v.id, v])), [base]);

    const toolCtx: ToolContext | null = drawing && sheet ? { drawing, sheet, placed, options, picks } : null;

    // The sheet as shown: with a drag applied or the tool's ghost added.
    const shown = useMemo(() => {
        if (!drawing || !sheet || !project) return null;
        let s = sheet;
        let ghost = false;
        if (drag?.moved) {
            s = moveItems(sheet, placed, drag.ids, drag.d);
        } else if (placingTool && toolCtx && pointer) {
            const item = toolItem(placingTool, toolCtx, pointer, { view: GHOST_VIEW, annotation: GHOST_NOTE, name: nextViewName(drawing) });
            if (item) {
                s = withItem(sheet, item);
                ghost = true;
            }
        }
        if (s === sheet) return base;
        const g = ghost ? sheetGeometry(s, project, meshKeys, known) : geometry;
        return composeSheet(drawing, s, ctxFor(s, g));
    }, [base, drag, placingTool, pointer, options, picks, known]);

    const toSheetPoint = (event: { clientX: number; clientY: number }): P2 | null => {
        const el = host.current;
        if (!el || !camera) return null;
        const r = el.getBoundingClientRect();
        return [(event.clientX - r.left - camera.ox) / camera.zoom, -(event.clientY - r.top - camera.oy) / camera.zoom];
    };
    const tol = camera ? 6 / camera.zoom : 2;

    /** The view under the pointer and what it snaps to there. */
    const snapUnder = (p: P2, want?: Parameters<typeof snapAt>[3]) => {
        if (!sheet || !base) return null;
        const view = viewAt(sheet, base.views, p);
        const at = view ? placed.get(view.id) : undefined;
        if (!view || !at) return null;
        const g = geometry.get(view.id) ?? null;
        const ref = snapAt(g, toView(at, p), tol / at.scale, want);
        return { view, at, ref };
    };

    const commit = (t: DrawingToolId, p: P2) => {
        if (!drawing || !sheet || !toolCtx) return;
        const ids = { view: nextDrawingItemId(drawing, 'v'), annotation: nextDrawingItemId(drawing, 'a'), name: nextViewName(drawing) };
        const item = toolItem(t, toolCtx, p, ids);
        if (!item) return;
        changeDrawing((d) => {
            const i = d.sheets.findIndex((x) => x.id === sheet.id);
            d.sheets[i] = withItem(d.sheets[i], item);
        });
        const made = item.view?.id ?? item.annotation?.id;
        useDrawingUi.setState({ selected: made ? [made] : [] });
        // Views are placed one at a time (Projected view keeps its parent for the next one); annotations go on.
        if (t === 'section' || t === 'detail' || t === 'model') {
            clearPicks();
            useDrawingUi.setState({ tool: null });
        } else if (t === 'projected') {
            // keep the parent
        } else {
            clearPicks();
        }
    };

    const onToolClick = (t: DrawingToolId, p: P2) => {
        if (!sheet || !base || !toolCtx) return;
        const under = viewAt(sheet, base.views, p);
        const underAt = under ? placed.get(under.id) : undefined;
        switch (t) {
            case 'projected':
                if (!picks.view) {
                    if (under) setPicks({ view: under.id });
                    return;
                }
                break;
            case 'section':
                if (!picks.view) {
                    if (under && underAt) setPicks({ view: under.id, points: [toView(underAt, p)] });
                    return;
                }
                if (stillNeeds(t, toolCtx)) {
                    const at = placed.get(picks.view);
                    if (at) setPicks({ points: [...picks.points, toView(at, p)] });
                    return;
                }
                break;
            case 'detail':
                if (!picks.view) {
                    if (under && underAt && under.kind !== 'detail') setPicks({ view: under.id, points: [toView(underAt, p)] });
                    return;
                }
                if (picks.points.length < 2) {
                    const at = placed.get(picks.view);
                    if (at) setPicks({ points: [...picks.points, toView(at, p)] });
                    return;
                }
                break;
            case 'dimension': {
                const hit = snapUnder(p);
                const sameView = hit && (!picks.view || hit.view.id === picks.view);
                if (hit?.ref && sameView && picks.refs.length < 2 && !(picks.refs.length === 1 && JSON.stringify(picks.refs[0]) === JSON.stringify(hit.ref))) {
                    // A vertex after a line or circle, or a second line/circle: one more reference.
                    setPicks({ view: hit.view.id, refs: [...picks.refs, hit.ref] });
                    return;
                }
                if (stillNeeds(t, toolCtx)) return;
                break;
            }
            case 'centerMark': {
                const hit = snapUnder(p, { points: false, lines: false, circles: true });
                if (hit?.ref?.kind === 'circle' && drawing) {
                    const ref = hit.ref;
                    changeDrawing((d) => {
                        const s = d.sheets.find((x) => x.id === sheet.id)!;
                        s.annotations.push({ id: nextDrawingItemId(d, 'a'), type: 'centerMark', view: hit.view.id, centre: ref.c, radius: ref.r, extended: options.markExtended });
                    });
                }
                return;
            }
            case 'centerline': {
                const hit = snapUnder(p, { points: false, circles: false, lines: true });
                if (hit?.ref?.kind !== 'line') return;
                if (picks.refs.length === 0 || picks.view !== hit.view.id) {
                    setPicks({ view: hit.view.id, refs: [hit.ref] });
                    return;
                }
                const a = picks.refs[0];
                const b = hit.ref;
                if (a.kind === 'line') {
                    changeDrawing((d) => {
                        const s = d.sheets.find((x) => x.id === sheet.id)!;
                        s.annotations.push({ id: nextDrawingItemId(d, 'a'), type: 'centerline', view: hit.view.id, a: [a.a, a.b], b: [b.a, b.b] });
                    });
                }
                clearPicks();
                return;
            }
            case 'note': case 'gtol': case 'surfaceFinish': case 'datum':
                if (stillNeeds(t, toolCtx)) {
                    // The leader end: on a vertex or edge of the view clicked, in its coordinates.
                    const hit = snapUnder(p);
                    if (hit) {
                        const ref = hit.ref;
                        const q = ref?.kind === 'point' ? ref.p : toView(hit.at, p);
                        setPicks({ view: hit.view.id, attach: q });
                    } else {
                        setPicks({ view: null, attach: p });
                    }
                    return;
                }
                if (!picks.view && under && t !== 'datum') {
                    // An annotation placed inside a view moves with it.
                    setPicks({ view: under.id });
                    const ctx2 = { ...toolCtx, picks: { ...picks, view: under.id } };
                    const ids = { view: '', annotation: nextDrawingItemId(drawing!, 'a'), name: '' };
                    const item = toolItem(t, ctx2, p, ids);
                    if (item) {
                        changeDrawing((d) => {
                            const i = d.sheets.findIndex((x) => x.id === sheet.id);
                            d.sheets[i] = withItem(d.sheets[i], item);
                        });
                        useDrawingUi.setState({ selected: [ids.annotation] });
                    }
                    clearPicks();
                    return;
                }
                break;
            default:
                break;
        }
        commit(t, p);
    };

    const onPointerDown = (event: ReactPointerEvent) => {
        const p = toSheetPoint(event);
        if (!p || !camera || !sheet || !base) return;
        if (event.button === 1 || event.button === 2) {
            pan.current = { x: event.clientX, y: event.clientY, cam: camera };
            (event.target as Element).setPointerCapture?.(event.pointerId);
            return;
        }
        if (event.button !== 0) return;
        if (placingTool) {
            onToolClick(placingTool, p);
            return;
        }
        const hit = hitTest(base, sheet, p, tol);
        if (!hit) {
            useDrawingUi.setState({ selected: [], ...(tool === 'props' ? { tool: null } : {}) });
            pan.current = { x: event.clientX, y: event.clientY, cam: camera };
            (event.target as Element).setPointerCapture?.(event.pointerId);
            return;
        }
        let ids = selected;
        if (event.ctrlKey || event.shiftKey) {
            ids = selected.includes(hit) ? selected.filter((x) => x !== hit) : [...selected, hit];
        } else if (!selected.includes(hit)) {
            ids = [hit];
        }
        useDrawingUi.setState({ selected: ids });
        if (tool === 'props' && ids.length !== 1) useDrawingUi.setState({ tool: null });
        setDrag({ ids, from: p, d: [0, 0], moved: false });
        (event.target as Element).setPointerCapture?.(event.pointerId);
    };

    const onPointerMove = (event: ReactPointerEvent) => {
        if (pan.current) {
            const { x, y, cam } = pan.current;
            setCamera({ ...cam, ox: cam.ox + event.clientX - x, oy: cam.oy + event.clientY - y });
            return;
        }
        const p = toSheetPoint(event);
        setPointer(p);
        if (drag && p) {
            const d: P2 = [p[0] - drag.from[0], p[1] - drag.from[1]];
            const moved = drag.moved || Math.hypot(d[0], d[1]) * (camera?.zoom ?? 1) > 3;
            setDrag({ ...drag, d, moved });
        }
    };

    const onPointerUp = () => {
        if (pan.current) {
            pan.current = null;
            return;
        }
        if (drag?.moved && drawing && sheet) {
            const moved = moveItems(sheet, placed, drag.ids, drag.d);
            const copy: Drawing = { ...drawing, sheets: drawing.sheets.map((s) => (s.id === sheet.id ? moved : s)) };
            void saveDrawing(copy);
        }
        setDrag(null);
    };

    const onWheel = (event: ReactWheelEvent) => {
        if (!camera || !host.current) return;
        const r = host.current.getBoundingClientRect();
        const mx = event.clientX - r.left;
        const my = event.clientY - r.top;
        const k = Math.exp(-event.deltaY * 0.0015);
        const zoom = Math.max(0.2, Math.min(80, camera.zoom * k));
        const f = zoom / camera.zoom;
        setCamera({ zoom, ox: mx - (mx - camera.ox) * f, oy: my - (my - camera.oy) * f });
    };

    // Keys: Esc steps back out of the tool, Delete removes the selection, F fits the sheet.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.closest('input, textarea, select, [contenteditable="true"]'))) return;
            const ui = useDrawingUi.getState();
            const p = useDrawingTool.getState().picks;
            if (event.key === 'Escape') {
                if (p.view || p.refs.length || p.points.length || p.attach) clearPicks();
                else if (ui.tool) useDrawingUi.setState({ tool: null });
                else useDrawingUi.setState({ selected: [] });
            } else if ((event.key === 'Delete' || event.key === 'Backspace') && ui.selected.length) {
                deleteSelection();
            } else if (event.key === 'f' && !event.ctrlKey && !event.metaKey) {
                fit();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [fit]);

    // A different tool starts with no picks; Projected view starts from the selected view.
    useEffect(() => {
        clearPicks();
        const ui = useDrawingUi.getState();
        const one = ui.selected.length === 1 ? sheet?.views.find((v) => v.id === ui.selected[0]) : undefined;
        if (one && tool === 'projected') setPicks({ view: one.id });
    }, [tool]);

    if (!project) return null;
    if (!drawing || !sheet) {
        return (
            <div className="dw-desk" ref={host}>
                <div className="dw-empty">
                    <p>No drawings in this project yet.</p>
                    <button type="button" onClick={() => useDrawingUi.setState({ tool: 'newDrawing' })}>New drawing</button>
                </div>
            </div>
        );
    }

    const shownSheet = shown ?? base;
    const groups = shownSheet ? ownerGroups(shownSheet.prims) : [];
    const hint = placingTool && toolCtx ? stillNeeds(placingTool, toolCtx) : null;
    const hover = placingTool && pointer && (placingTool === 'dimension' || placingTool === 'centerMark' || placingTool === 'centerline' || hint?.startsWith('Click the edge') || hint?.startsWith('Click where') || hint?.startsWith('Click the surface'))
        ? snapUnder(pointer, placingTool === 'centerMark' ? { points: false, lines: false, circles: true } : placingTool === 'centerline' ? { points: false, circles: false, lines: true } : undefined)
        : null;
    const z = camera?.zoom ?? 1;
    const px = (n: number) => n / z;

    return (
        <div
            className={`dw-desk ${placingTool ? 'placing' : ''}`}
            ref={host}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setPointer(null)}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
            onDoubleClick={(event) => {
                const p = toSheetPoint(event);
                if (!p || !base || placingTool) return;
                const hit = hitTest(base, sheet, p, tol);
                if (hit) useDrawingUi.setState({ selected: [hit], tool: 'props' });
            }}
        >
            {camera && (
                <svg className="dw-svg" width={size[0]} height={size[1]}>
                    <g transform={`translate(${camera.ox} ${camera.oy}) scale(${z} ${-z})`}>
                        <rect className="dw-shadow" x={px(4)} y={-px(4)} width={sheet.width} height={sheet.height} />
                        <rect className="dw-paper" x={0} y={0} width={sheet.width} height={sheet.height} />
                        {groups.map((g, i) => (
                            <g
                                key={`${g.owner}-${i}`}
                                className={[
                                    g.owner.startsWith('__ghost') ? 'dw-ghost' : '',
                                    selected.includes(g.owner) ? 'dw-sel' : '',
                                    shownSheet?.dangling.includes(g.owner) ? 'dw-dangling' : '',
                                    drag?.moved && drag.ids.includes(g.owner) ? 'dw-dragging' : '',
                                ].join(' ')}
                                dangerouslySetInnerHTML={{ __html: g.svg }}
                            />
                        ))}
                        {/* Outlines of selected views, and of views still being projected. */}
                        {(shownSheet?.views ?? []).map((at) => {
                            const view = sheet.views.find((v) => v.id === at.id) ?? (at.id === GHOST_VIEW ? ({} as DrawingView) : undefined);
                            const sel = selected.includes(at.id);
                            const waiting = !at.box;
                            if (!view || (!sel && !waiting && at.id !== GHOST_VIEW)) return null;
                            const box: Box = at.box ?? [[at.origin[0] - 20, at.origin[1] - 15], [at.origin[0] + 20, at.origin[1] + 15]];
                            return (
                                <g key={`box-${at.id}`}>
                                    <rect
                                        className={`dw-viewbox ${sel ? 'sel' : ''} ${waiting ? 'waiting' : ''} ${at.id === GHOST_VIEW ? 'ghost' : ''}`}
                                        x={box[0][0]} y={box[0][1]} width={box[1][0] - box[0][0]} height={box[1][1] - box[0][1]}
                                        strokeWidth={px(1.2)} strokeDasharray={`${px(5)} ${px(4)}`}
                                    />
                                    {waiting && (
                                        <text className="dw-wait" transform={`translate(${(box[0][0] + box[1][0]) / 2} ${(box[0][1] + box[1][1]) / 2}) scale(1 -1)`} fontSize={px(12)} textAnchor="middle">
                                            Projecting…
                                        </text>
                                    )}
                                </g>
                            );
                        })}
                        <ToolMarks tool={placingTool} ctx={toolCtx} pointer={pointer} px={px} />
                        {hover?.ref && <SnapMark ref_={hover.ref} at={hover.at} px={px} />}
                        {(shownSheet?.views ?? []).map((at) => {
                            const g = geometry.get(at.id);
                            if (!g?.error) return null;
                            return (
                                <text key={`err-${at.id}`} className="dw-error" transform={`translate(${at.origin[0]} ${at.origin[1]}) scale(1 -1)`} fontSize={px(12)} textAnchor="middle">
                                    {g.error}
                                </text>
                            );
                        })}
                    </g>
                </svg>
            )}
            {hint && <div className="dw-hint">{hint}</div>}
            <SheetTabs drawing={drawing} index={Math.min(sheetIndex, drawing.sheets.length - 1)} onFit={fit} />
        </div>
    );
}

/** What a tool has picked so far: the cutting line, the detail circle, the leader start. */
function ToolMarks({ tool, ctx, pointer, px }: { tool: DrawingToolId | null; ctx: ToolContext | null; pointer: P2 | null; px: (n: number) => number }) {
    if (!tool || !ctx) return null;
    const { picks } = ctx;
    const at = picks.view ? ctx.placed.get(picks.view) : undefined;
    const marks: ReactElement[] = [];
    if (tool === 'section' && at) {
        const line = sectionLine(ctx, pointer);
        if (line) {
            const a = toSheet(at, line[0]);
            const b = toSheet(at, line[1]);
            marks.push(<line key="cut" className="dw-mark" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={px(1.5)} />);
        }
    }
    if (tool === 'detail' && at && picks.points.length) {
        const c = toSheet(at, picks.points[0]);
        const rim = picks.points[1] ? toSheet(at, picks.points[1]) : pointer;
        if (rim) {
            marks.push(<circle key="det" className="dw-mark" cx={c[0]} cy={c[1]} r={Math.hypot(rim[0] - c[0], rim[1] - c[1])} strokeWidth={px(1.5)} />);
        }
    }
    if (picks.attach) {
        const q = at ? toSheet(at, picks.attach) : picks.attach;
        marks.push(<circle key="att" className="dw-mark fill" cx={q[0]} cy={q[1]} r={px(3)} />);
        if (pointer) marks.push(<line key="lead" className="dw-mark" x1={q[0]} y1={q[1]} x2={pointer[0]} y2={pointer[1]} strokeWidth={px(1)} />);
    }
    if (at && (tool === 'projected' || tool === 'section' || tool === 'detail' || tool === 'dimension' || tool === 'centerline') && at.box) {
        marks.push(
            <rect key="parent" className="dw-viewbox picked" x={at.box[0][0]} y={at.box[0][1]} width={at.box[1][0] - at.box[0][0]} height={at.box[1][1] - at.box[0][1]} strokeWidth={px(1.2)} strokeDasharray={`${px(5)} ${px(4)}`} />,
        );
    }
    if (at) {
        picks.refs.forEach((r, i) => marks.push(<SnapMark key={`ref${i}`} ref_={r} at={at} px={px} picked />));
    }
    return <g>{marks}</g>;
}

function SnapMark({ ref_, at, px, picked }: { ref_: import('@jarvis/core/drawing').DimRef; at: ViewPlacement; px: (n: number) => number; picked?: boolean }) {
    const cls = `dw-snap ${picked ? 'picked' : ''}`;
    if (ref_.kind === 'point') {
        const q = toSheet(at, ref_.p);
        return <circle className={`${cls} fill`} cx={q[0]} cy={q[1]} r={px(4)} />;
    }
    if (ref_.kind === 'line') {
        const a = toSheet(at, ref_.a);
        const b = toSheet(at, ref_.b);
        return <line className={cls} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={px(3)} />;
    }
    const c = toSheet(at, ref_.c);
    return <circle className={cls} cx={c[0]} cy={c[1]} r={ref_.r * at.scale} strokeWidth={px(3)} />;
}

/** Sheet tabs along the bottom (as SolidWorks shows them), with fit and add sheet. */
function SheetTabs({ drawing, index, onFit }: { drawing: Drawing; index: number; onFit: () => void }) {
    return (
        <div className="dw-tabs" onPointerDown={(e) => e.stopPropagation()}>
            {drawing.sheets.map((s, i) => (
                <button
                    key={s.id}
                    type="button"
                    className={i === index ? 'on' : ''}
                    onClick={() => useDrawingUi.setState({ sheetIndex: i, selected: [] })}
                    onDoubleClick={() => useDrawingUi.setState({ sheetIndex: i, tool: 'sheet' })}
                    title={`${s.name}: ${s.size === 'custom' ? `${s.width} × ${s.height} mm` : s.size}, scale ${s.scale.join(':')} (double-click for its properties)`}
                >
                    {s.name}
                </button>
            ))}
            <button type="button" className="dw-tab-tool" title="Fit the sheet (F)" onClick={onFit}>Fit</button>
        </div>
    );
}

/** Deletes the selected views (with their derived views and annotations) and annotations. */
export function deleteSelection(): void {
    const ids = useDrawingUi.getState().selected;
    if (!ids.length) return;
    changeDrawing((d) => {
        const i = Math.min(useDrawingUi.getState().sheetIndex, d.sheets.length - 1);
        let s = d.sheets[i];
        s = removeViews(s, ids.filter((id) => s.views.some((v) => v.id === id)));
        s = { ...s, annotations: s.annotations.filter((a) => !ids.includes(a.id)) };
        d.sheets[i] = s;
    });
    useDrawingUi.setState({ selected: [], ...(useDrawingUi.getState().tool === 'props' ? { tool: null } : {}) });
}
