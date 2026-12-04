// The Drawing workspace's left panel: the drawing tree (FeatureManager style: sheets, their views and annotations)
// and, in its place while a tool or an item's properties are open, the tool's form (PropertyManager style).

import { useEffect, useState, type ReactElement } from 'react';
import {
    ASSEMBLY, GTOL_SYMBOLS, ORIENTATIONS, SHEET_SIZES, resizeSheet,
    type Annotation, type DetailStyle, type DisplayStyle, type Drawing, type DrawingOptions, type DrawingOrientation, type DrawingSheet,
    type DrawingView, type GtolSymbol, type HatchPattern, type MaterialCondition, type SheetSizeId, type SurfaceFinishSymbol,
    type TangentEdges, type TitleBlock, type ToleranceType,
} from '@jarvis/core/drawing';
import type { Project } from '@jarvis/core';
import { Icon } from '../icons';
import { runTool, useStudio } from '../state';
import {
    changeDrawing, currentSheet, saveDrawing, useCurrentDrawing, useDrawingUi, type DrawingToolId,
} from './drawingState';
import { setToolOptions, useDrawingTool, type DrawingToolOptions } from './drawingTool';
import { stillNeeds } from './drawingActions';
import { deleteSelection } from './DrawingWorkspace';
import { CheckField, Note, NumberField, PmFrame, RatioField, Section, SelectField, TextField } from './drawingForm';

// ---- Option lists ----------------------------------------------------------------------------------------------

const SIZE_OPTIONS: { value: SheetSizeId; label: string }[] = [
    ...(Object.keys(SHEET_SIZES) as Exclude<SheetSizeId, 'custom'>[]).map((k) => ({ value: k as SheetSizeId, label: SHEET_SIZES[k].label })),
    { value: 'custom', label: 'Custom size' },
];
const ORIENTATION_LABEL: Record<DrawingOrientation, string> = {
    front: 'Front', back: 'Back', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right', isometric: 'Isometric', dimetric: 'Dimetric', trimetric: 'Trimetric',
};
const STYLE_OPTIONS: { value: DisplayStyle; label: string }[] = [
    { value: 'wireframe', label: 'Wireframe' },
    { value: 'hiddenVisible', label: 'Hidden lines visible' },
    { value: 'hiddenRemoved', label: 'Hidden lines removed' },
];
const TANGENT_OPTIONS: { value: TangentEdges; label: string }[] = [
    { value: 'visible', label: 'Tangent edges visible' },
    { value: 'withFont', label: 'Tangent edges with font' },
    { value: 'removed', label: 'Tangent edges removed' },
];
const HATCH_OPTIONS: { value: HatchPattern; label: string }[] = [
    { value: 'ansi31', label: 'ANSI31 (iron, general use)' },
    { value: 'ansi32', label: 'ANSI32 (steel)' },
    { value: 'ansi37', label: 'ANSI37 (lead, rubber)' },
    { value: 'solid', label: 'Solid' },
];
const DETAIL_STYLES: { value: DetailStyle; label: string }[] = [
    { value: 'perStandard', label: 'Per standard' },
    { value: 'broken', label: 'Broken circle' },
    { value: 'withLeader', label: 'With leader' },
    { value: 'noLeader', label: 'No leader' },
    { value: 'connected', label: 'Connected' },
];
const GTOL_LABEL: Record<GtolSymbol, string> = {
    straightness: 'Straightness', flatness: 'Flatness', circularity: 'Circularity', cylindricity: 'Cylindricity',
    profileLine: 'Profile of a line', profileSurface: 'Profile of a surface', parallel: 'Parallelism', perpendicular: 'Perpendicularity',
    angularity: 'Angularity', position: 'Position', concentricity: 'Concentricity', symmetry: 'Symmetry',
    circularRunout: 'Circular runout', totalRunout: 'Total runout',
};
const MATERIAL_OPTIONS: { value: MaterialCondition; label: string }[] = [
    { value: 'none', label: 'None' }, { value: 'M', label: 'Maximum material (M)' }, { value: 'L', label: 'Least material (L)' },
    { value: 'S', label: 'Regardless of size (S)' }, { value: 'F', label: 'Free state (F)' }, { value: 'P', label: 'Projected zone (P)' },
    { value: 'T', label: 'Tangent plane (T)' }, { value: 'U', label: 'Unequal profile (U)' },
];
const FINISH_OPTIONS: { value: SurfaceFinishSymbol; label: string }[] = [
    { value: 'basic', label: 'Basic' }, { value: 'required', label: 'Machining required' }, { value: 'prohibited', label: 'Machining prohibited' },
];
const LAY_OPTIONS = (['none', '=', '⊥', 'X', 'M', 'C', 'R', 'P'] as const).map((v) => ({ value: v, label: v === 'none' ? 'None' : v }));
const TOLERANCE_OPTIONS: { value: ToleranceType; label: string }[] = [
    { value: 'none', label: 'None' }, { value: 'basic', label: 'Basic' }, { value: 'bilateral', label: 'Bilateral' },
    { value: 'symmetric', label: 'Symmetric' }, { value: 'limit', label: 'Limit' }, { value: 'min', label: 'Min' }, { value: 'max', label: 'Max' },
];

function sourceOptions(project: Project | null): { value: string; label: string }[] {
    const parts = project?.parts ?? [];
    return [{ value: ASSEMBLY, label: `Assembly (${parts.length} part${parts.length === 1 ? '' : 's'})` }, ...parts.map((p) => ({ value: p.id, label: p.name }))];
}

const TOOL_META: Record<DrawingToolId, { icon: string; title: string }> = {
    newDrawing: { icon: 'dw-new', title: 'New drawing' },
    standard3: { icon: 'dw-standard3', title: 'Standard 3 view' },
    model: { icon: 'dw-model', title: 'Model view' },
    projected: { icon: 'dw-projected', title: 'Projected view' },
    section: { icon: 'dw-section', title: 'Section view' },
    detail: { icon: 'dw-detail', title: 'Detail view' },
    dimension: { icon: 'dw-dimension', title: 'Smart dimension' },
    note: { icon: 'dw-note', title: 'Note' },
    centerMark: { icon: 'dw-centermark', title: 'Center mark' },
    centerline: { icon: 'dw-centerline', title: 'Centerline' },
    gtol: { icon: 'dw-gtol', title: 'Geometric tolerance' },
    datum: { icon: 'dw-datum', title: 'Datum feature' },
    surfaceFinish: { icon: 'dw-finish', title: 'Surface finish' },
    sheet: { icon: 'dw-sheet', title: 'Sheet properties' },
};

const close = () => useDrawingUi.setState({ tool: null });

// ---- Panel -----------------------------------------------------------------------------------------------------

export function DrawingPanel() {
    const tool = useDrawingUi((s) => s.tool);
    const selected = useDrawingUi((s) => s.selected);
    const drawing = useCurrentDrawing();
    const project = useStudio((s) => s.project);
    const [open, setOpen] = useState(true);
    const options = useDrawingTool((s) => s.options);

    // Tools that show a model start from the assembly, or the only part.
    useEffect(() => {
        const parts = project?.parts ?? [];
        if (!options.source || (options.source !== ASSEMBLY && !parts.some((p) => p.id === options.source))) {
            setToolOptions({ source: parts.length === 1 ? parts[0].id : ASSEMBLY });
        }
    }, [project?.parts.length]);

    const form = tool === 'props' ? <ItemProperties key={selected.join(',')} /> : tool ? <ToolForm key={tool} tool={tool} /> : null;
    if (!open && !form) {
        return (
            <button type="button" className="br-toggle" onClick={() => setOpen(true)} title="Show the drawing tree">
                <span className="br-toggle-icon">☰</span>
                {drawing?.name ?? 'Drawings'}
            </button>
        );
    }
    return (
        <nav className={`br ${form ? 'pm-on' : ''}`} aria-label={form ? 'Property manager' : 'Drawing tree'}>
            {form ?? <DrawingTree drawing={drawing} onMinimise={() => setOpen(false)} />}
        </nav>
    );
}

// ---- Tree ------------------------------------------------------------------------------------------------------

const VIEW_ICON: Record<DrawingView['kind'], string> = { model: 'dw-model', projected: 'dw-projected', section: 'dw-section', detail: 'dw-detail' };

function annotationIcon(a: Annotation): string {
    switch (a.type) {
        case 'dimension': return 'dw-dimension';
        case 'note': return 'dw-note';
        case 'centerMark': return 'dw-centermark';
        case 'centerline': return 'dw-centerline';
        case 'gtol': return 'dw-gtol';
        case 'datum': return 'dw-datum';
        case 'surfaceFinish': return 'dw-finish';
    }
}

function annotationName(a: Annotation): string {
    switch (a.type) {
        case 'dimension': return { linear: 'Linear dimension', diameter: 'Diameter dimension', radius: 'Radius dimension', angle: 'Angle dimension' }[a.kind];
        case 'note': return `Note: ${a.text.split('\n')[0].slice(0, 28)}`;
        case 'centerMark': return 'Center mark';
        case 'centerline': return 'Centerline';
        case 'gtol': return `Geometric tolerance (${GTOL_LABEL[a.symbol].toLowerCase()})`;
        case 'datum': return `Datum feature ${a.label}`;
        case 'surfaceFinish': return `Surface finish${a.roughness ? ` ${a.roughness}` : ''}`;
    }
}

function DrawingTree({ drawing, onMinimise }: { drawing: Drawing | null; onMinimise: () => void }) {
    const project = useStudio((s) => s.project);
    const sheetIndex = useDrawingUi((s) => s.sheetIndex);
    const selected = useDrawingUi((s) => s.selected);
    const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set());
    const drawings = project?.drawings ?? [];
    const index = drawing ? Math.min(sheetIndex, drawing.sheets.length - 1) : 0;

    const select = (id: string, event?: { ctrlKey: boolean; shiftKey: boolean }) => {
        const cur = useDrawingUi.getState().selected;
        const ids = event && (event.ctrlKey || event.shiftKey) ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id];
        useDrawingUi.setState({ selected: ids });
    };
    const row = (id: string, icon: string, name: string, depth: number, extra?: string) => (
        <li
            key={id}
            className={`br-row ${selected.includes(id) ? 'current' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            onClick={(e) => select(id, e)}
            onDoubleClick={() => useDrawingUi.setState({ selected: [id], tool: 'props' })}
            title="Double-click for its properties"
        >
            <Icon name={icon} size={15} />
            <span className="br-text one-line"><span className="br-name">{name}</span>{extra && <span className="br-sum">&nbsp;{extra}</span>}</span>
            <span className="br-actions">
                <button
                    type="button"
                    title="Delete"
                    aria-label={`Delete ${name}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        useDrawingUi.setState({ selected: [id] });
                        deleteSelection();
                    }}
                >
                    ×
                </button>
            </span>
        </li>
    );

    return (
        <>
            <div className="br-head">
                <span className="br-title">Drawings</span>
                <span className="br-count">{drawings.length}</span>
                <button type="button" className="br-min" onClick={onMinimise} title="Minimise" aria-label="Minimise panel">–</button>
            </div>
            {drawings.length > 0 && drawing && (
                <label className="br-part">
                    <Icon name="dw-sheet" size={14} />
                    <select
                        value={drawing.id}
                        onChange={(e) => useDrawingUi.setState({ drawingId: e.target.value, sheetIndex: 0, selected: [], pending: null })}
                        aria-label="Drawing shown"
                    >
                        {drawings.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                </label>
            )}
            {!drawing ? (
                <div className="dw-tree-empty">
                    <Note>No drawings yet. A drawing shows a part or the assembly in standard views on a sheet with a title block.</Note>
                    <button type="button" className="dw-wide" onClick={() => useDrawingUi.setState({ tool: 'newDrawing' })}>New drawing</button>
                </div>
            ) : (
                <ul className="br-list">
                    {drawing.sheets.map((sheet, i) => {
                        const folder = `${sheet.id}:annotations`;
                        const folderOpen = openFolders.has(folder);
                        return (
                            <li key={sheet.id}>
                                <div
                                    className={`br-row dw-sheet-row ${i === index ? 'current' : ''}`}
                                    onClick={() => useDrawingUi.setState({ sheetIndex: i, selected: [] })}
                                    onDoubleClick={() => useDrawingUi.setState({ sheetIndex: i, tool: 'sheet' })}
                                    title="Double-click for the sheet's properties"
                                >
                                    <Icon name="dw-sheet" size={15} />
                                    <span className="br-text one-line">
                                        <span className="br-name">{sheet.name}</span>
                                        <span className="br-sum">&nbsp;{sheet.size === 'custom' ? 'Custom' : sheet.size} · {sheet.scale.join(':')}</span>
                                    </span>
                                </div>
                                {i === index && (
                                    <ul>
                                        {sheet.views.map((v) => row(v.id, VIEW_ICON[v.kind], v.name, 1, v.kind === 'model' ? sourceLabel(project, v.source) : undefined))}
                                        {sheet.annotations.length > 0 && (
                                            <li key={folder}>
                                                <div
                                                    className="br-row"
                                                    style={{ paddingLeft: 20 }}
                                                    onClick={() => setOpenFolders((s) => {
                                                        const n = new Set(s);
                                                        if (!n.delete(folder)) n.add(folder);
                                                        return n;
                                                    })}
                                                >
                                                    <span className="dw-caret">{folderOpen ? '▾' : '▸'}</span>
                                                    <span className="br-text one-line"><span className="br-name">Annotations</span><span className="br-sum">&nbsp;{sheet.annotations.length}</span></span>
                                                </div>
                                                {folderOpen && <ul>{sheet.annotations.map((a) => row(a.id, annotationIcon(a), annotationName(a), 2))}</ul>}
                                            </li>
                                        )}
                                    </ul>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {drawing && (
                <div className="br-foot">
                    <button type="button" onClick={() => useDrawingUi.setState({ tool: 'sheet' })} title="Sheet size, scale, projection, title block and drawing options">Sheet properties</button>
                    <button
                        type="button"
                        className="danger"
                        title="Delete this drawing (Undo brings it back)"
                        onClick={() => {
                            void runTool('drawing_remove', { drawingId: drawing.id });
                            useDrawingUi.setState({ drawingId: null, sheetIndex: 0, selected: [], pending: null });
                        }}
                    >
                        Delete drawing
                    </button>
                </div>
            )}
        </>
    );
}

function sourceLabel(project: Project | null, source: string): string {
    return source === ASSEMBLY ? 'Assembly' : project?.parts.find((p) => p.id === source)?.name ?? '(missing part)';
}

// ---- Tool forms ------------------------------------------------------------------------------------------------

function ToolForm({ tool }: { tool: DrawingToolId }) {
    const meta = TOOL_META[tool];
    const drawing = useCurrentDrawing();
    const options = useDrawingTool((s) => s.options);
    const picks = useDrawingTool((s) => s.picks);
    const sheetIndex = useDrawingUi((s) => s.sheetIndex);
    const project = useStudio((s) => s.project);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ text: string; isError: boolean } | null>(null);
    const o = options;
    const set = (change: Partial<DrawingToolOptions>) => setToolOptions(change);
    const sheet = currentSheet(drawing, sheetIndex);
    // After a datum is placed the next free label is offered.
    useEffect(() => {
        if (tool === 'datum' && sheet) setToolOptions({ datumLabel: sheet.nextDatumLabel || 'A' });
    }, [tool, sheet?.nextDatumLabel]);

    if (tool === 'sheet') {
        return drawing && sheet ? <SheetForm drawing={drawing} sheet={sheet} index={Math.min(sheetIndex, drawing.sheets.length - 1)} /> : null;
    }

    const run = async (name: string, args: Record<string, unknown>, after?: (text: string) => void) => {
        setBusy(true);
        const r = await runTool(name, args);
        setBusy(false);
        if (r.isError) {
            setResult(r);
            return;
        }
        after?.(r.text);
        close();
    };

    const hint = sheet && drawing && ['projected', 'section', 'detail', 'dimension', 'note', 'centerMark', 'centerline', 'gtol', 'datum', 'surfaceFinish', 'model'].includes(tool)
        ? stillNeeds(tool, { drawing, sheet, placed: new Map(), options, picks }) ?? 'Click on the sheet to place it.'
        : null;

    const sourceField = <SelectField label="Model" value={o.source} options={sourceOptions(project)} onChange={(v) => set({ source: v })} />;
    const styleField = <SelectField label="Display" value={o.style} options={STYLE_OPTIONS} onChange={(v) => set({ style: v })} />;

    let body: ReactElement | null = null;
    let onOk: (() => void) | undefined = close;
    switch (tool) {
        case 'newDrawing':
            onOk = () => void run('drawing_create', {
                source: o.source === ASSEMBLY ? 'assembly' : o.source,
                ...(o.name.trim() ? { name: o.name.trim() } : {}),
                size: o.size, portrait: o.portrait, ...(o.size === 'custom' ? { width: o.customWidth, height: o.customHeight } : {}),
                projection: o.projection, views: o.views, style: o.style, centerMarks: o.centerMarks, ...(o.autoScale ? {} : { scale: o.scale }),
            }, (text) => {
                const id = /\((drw[a-z0-9]+)\)/.exec(text)?.[1];
                useDrawingUi.setState({ drawingId: id ?? null, sheetIndex: 0, selected: [], pending: null });
            });
            body = (
                <>
                    <div className="pm-fields">
                        <TextField label="Name" value={o.name} placeholder="Draw1, Draw2…" onChange={(v) => set({ name: v })} />
                        {sourceField}
                    </div>
                    <Section title="Sheet format and size">
                        <SelectField label="Size" value={o.size} options={SIZE_OPTIONS} onChange={(v) => set({ size: v })} />
                        {o.size === 'custom'
                            ? <><NumberField label="Width" unit="mm" min={10} value={o.customWidth} onChange={(v) => set({ customWidth: v })} /><NumberField label="Height" unit="mm" min={10} value={o.customHeight} onChange={(v) => set({ customHeight: v })} /></>
                            : <CheckField label="Portrait" value={o.portrait} onChange={(v) => set({ portrait: v })} />}
                        <SelectField label="Projection" value={o.projection} options={[{ value: 'first', label: 'First angle (ISO)' }, { value: 'third', label: 'Third angle (ANSI)' }]} onChange={(v) => set({ projection: v })} />
                        <CheckField label="Choose the scale that fits" value={o.autoScale} onChange={(v) => set({ autoScale: v })} />
                        {!o.autoScale && <RatioField label="Scale" value={o.scale} onChange={(v) => set({ scale: v })} />}
                    </Section>
                    <Section title="Views">
                        <SelectField label="Views" value={o.views} options={[
                            { value: 'standard3iso', label: 'Standard 3 view and isometric' }, { value: 'standard3', label: 'Standard 3 view' },
                            { value: 'front', label: 'Front view only' }, { value: 'none', label: 'Empty sheet' },
                        ]} onChange={(v) => set({ views: v })} />
                        {styleField}
                        <CheckField label="Center marks on holes" value={o.centerMarks} onChange={(v) => set({ centerMarks: v })} />
                    </Section>
                </>
            );
            break;
        case 'standard3':
            onOk = () => drawing && void run('drawing_add_views', {
                drawingId: drawing.id, sheet: Math.min(sheetIndex, drawing.sheets.length - 1) + 1, source: o.source === ASSEMBLY ? 'assembly' : o.source,
                views: o.views === 'none' ? 'standard3' : o.views, style: o.style, centerMarks: o.centerMarks, rescale: o.autoScale,
            });
            body = (
                <>
                    <div className="pm-fields">{sourceField}</div>
                    <Section title="Options">
                        <SelectField label="Views" value={o.views === 'none' ? 'standard3' : o.views} options={[
                            { value: 'standard3', label: 'Front, top and side' }, { value: 'standard3iso', label: 'Front, top, side and isometric' }, { value: 'front', label: 'Front only' },
                        ]} onChange={(v) => set({ views: v })} />
                        {styleField}
                        <CheckField label="Center marks on holes" value={o.centerMarks} onChange={(v) => set({ centerMarks: v })} />
                        <CheckField label="Set the sheet scale to fit" value={o.autoScale} onChange={(v) => set({ autoScale: v })} />
                    </Section>
                    <Note>The views are laid out in {sheet?.projection === 'third' ? 'third' : 'first'}-angle projection, as set in the sheet properties.</Note>
                </>
            );
            break;
        case 'model':
            body = (
                <>
                    <div className="pm-fields">{sourceField}</div>
                    <Section title="Orientation">
                        <div className="dw-chips">
                            {ORIENTATIONS.map((k) => (
                                <button key={k} type="button" className={o.orientation === k ? 'on' : ''} onClick={() => set({ orientation: k })}>{ORIENTATION_LABEL[k]}</button>
                            ))}
                        </div>
                    </Section>
                    <Section title="Display style">{styleField}</Section>
                </>
            );
            break;
        case 'projected':
            body = <Note>Projected views take their parent&apos;s scale and display style and stay aligned with it. Move the pointer to the side to project and click; place more, then OK.</Note>;
            break;
        case 'section':
            body = (
                <>
                    <Section title="Cutting line">
                        <div className="dw-chips">
                            {(['horizontal', 'vertical', 'auxiliary'] as const).map((k) => (
                                <button key={k} type="button" className={o.sectionLine === k ? 'on' : ''} onClick={() => set({ sectionLine: k })}>
                                    {k === 'horizontal' ? 'Horizontal' : k === 'vertical' ? 'Vertical' : 'Auxiliary'}
                                </button>
                            ))}
                        </div>
                        <Note>The section is looked at from the side it is placed on; flip it afterwards in its properties.</Note>
                    </Section>
                    <Section title="Section view">
                        <CheckField label="Partial section" title="Only as far as the cutting line goes" value={o.partial} onChange={(v) => set({ partial: v })} />
                        <CheckField label="Slice section" title="Only the cut faces" value={o.slice} onChange={(v) => set({ slice: v })} />
                        <CheckField label="Section depth" value={o.depthOn} onChange={(v) => set({ depthOn: v })} />
                        {o.depthOn && <NumberField label="Depth" unit="mm" min={0.01} value={o.depth} onChange={(v) => set({ depth: v })} />}
                    </Section>
                    <HatchFields pattern={o.hatchPattern} scale={o.hatchScale} angle={o.hatchAngle} emphasize={o.emphasize} onChange={(c) => set({
                        ...(c.pattern ? { hatchPattern: c.pattern } : {}), ...(c.scale !== undefined ? { hatchScale: c.scale } : {}),
                        ...(c.angle !== undefined ? { hatchAngle: c.angle } : {}), ...(c.emphasize !== undefined ? { emphasize: c.emphasize } : {}),
                    })} />
                </>
            );
            break;
        case 'detail':
            body = (
                <Section title="Detail circle">
                    <SelectField label="Style" value={o.detailStyle} options={DETAIL_STYLES} onChange={(v) => set({ detailStyle: v })} />
                    <SelectField label="Outline" value={o.detailOutline} options={[{ value: 'full', label: 'Full outline' }, { value: 'none', label: 'No outline' }]} onChange={(v) => set({ detailOutline: v })} />
                    <NumberField label="Scale" unit="× parent" min={0.01} value={o.detailFactor} onChange={(v) => set({ detailFactor: v })} />
                </Section>
            );
            break;
        case 'dimension':
            body = <Note>Pick an edge for its length, a circle for its diameter, two edges or vertices for the distance or the angle between them, then click where the dimension goes. Change tolerance and precision in its properties (double-click it).</Note>;
            break;
        case 'note':
            body = (
                <>
                    <div className="pm-fields"><TextField label="Text" value={o.noteText} multiline onChange={(v) => set({ noteText: v })} /></div>
                    <Section title="Format">
                        <NumberField label="Height" unit="mm" min={0.5} value={o.noteHeight} onChange={(v) => set({ noteHeight: v })} />
                        <SelectField label="Border" value={o.noteBorder} options={[{ value: 'none', label: 'None' }, { value: 'box', label: 'Box' }, { value: 'circle', label: 'Circle' }]} onChange={(v) => set({ noteBorder: v })} />
                        <CheckField label="Leader" value={o.noteLeader} onChange={(v) => set({ noteLeader: v })} />
                    </Section>
                </>
            );
            break;
        case 'centerMark':
            body = (
                <>
                    <Section title="Display">
                        <CheckField label="Extended lines" value={o.markExtended} onChange={(v) => set({ markExtended: v })} />
                    </Section>
                    <Note>Click circles and arcs seen face on.</Note>
                </>
            );
            break;
        case 'centerline':
            body = <Note>Pick two edges (the sides of a hole or shaft seen from the side); the centerline runs midway between them.</Note>;
            break;
        case 'gtol':
            body = (
                <>
                    <GtolFields
                        symbol={o.gtolSymbol} diameter={o.gtolDiameter} tolerance={o.gtolTolerance} material={o.gtolMaterial} datums={o.gtolDatums}
                        onChange={(c) => set({
                            ...(c.symbol ? { gtolSymbol: c.symbol } : {}), ...(c.diameter !== undefined ? { gtolDiameter: c.diameter } : {}),
                            ...(c.tolerance !== undefined ? { gtolTolerance: c.tolerance } : {}), ...(c.material ? { gtolMaterial: c.material } : {}),
                            ...(c.datums !== undefined ? { gtolDatums: c.datums } : {}),
                        })}
                    />
                    <Section title="Leader"><CheckField label="Leader" value={o.gtolLeader} onChange={(v) => set({ gtolLeader: v })} /></Section>
                </>
            );
            break;
        case 'datum':
            body = (
                <Section title="Label settings">
                    <TextField label="Label" value={o.datumLabel || sheet?.nextDatumLabel || 'A'} onChange={(v) => set({ datumLabel: v.toUpperCase() })} />
                    <CheckField label="Filled triangle" value={o.datumFilled} onChange={(v) => set({ datumFilled: v })} />
                </Section>
            );
            break;
        case 'surfaceFinish':
            body = (
                <>
                    <FinishFields
                        symbol={o.finishSymbol} roughness={o.finishRoughness} method={o.finishMethod} lay={o.finishLay} allAround={o.finishAllAround}
                        onChange={(c) => set({
                            ...(c.symbol ? { finishSymbol: c.symbol } : {}), ...(c.roughness !== undefined ? { finishRoughness: c.roughness } : {}),
                            ...(c.method !== undefined ? { finishMethod: c.method } : {}), ...(c.lay ? { finishLay: c.lay } : {}),
                            ...(c.allAround !== undefined ? { finishAllAround: c.allAround } : {}),
                        })}
                    />
                    <Section title="Leader"><CheckField label="Leader" value={o.finishLeader} onChange={(v) => set({ finishLeader: v })} /></Section>
                </>
            );
            break;
    }
    return (
        <PmFrame icon={meta.icon} title={meta.title} subtitle={drawing ? `${drawing.name} · ${sheet?.name ?? ''}` : 'Drawing'} onOk={onOk} onCancel={close} busy={busy} result={result}>
            {hint && <p className="dw-step">{hint}</p>}
            {body}
        </PmFrame>
    );
}

function HatchFields({ pattern, scale, angle, emphasize, onChange }: {
    pattern: HatchPattern; scale: number; angle: number; emphasize: boolean;
    onChange: (c: { pattern?: HatchPattern; scale?: number; angle?: number; emphasize?: boolean }) => void;
}) {
    return (
        <Section title="Hatch">
            <SelectField label="Pattern" value={pattern} options={HATCH_OPTIONS} onChange={(v) => onChange({ pattern: v })} />
            {pattern !== 'solid' && <NumberField label="Scale" min={0.05} value={scale} onChange={(v) => onChange({ scale: v })} />}
            {pattern !== 'solid' && <NumberField label="Angle" unit="°" value={angle} onChange={(v) => onChange({ angle: v })} />}
            <CheckField label="Emphasize outline" value={emphasize} onChange={(v) => onChange({ emphasize: v })} />
        </Section>
    );
}

function GtolFields({ symbol, diameter, tolerance, material, datums, onChange }: {
    symbol: GtolSymbol; diameter: boolean; tolerance: string; material: MaterialCondition; datums: string;
    onChange: (c: { symbol?: GtolSymbol; diameter?: boolean; tolerance?: string; material?: MaterialCondition; datums?: string }) => void;
}) {
    return (
        <Section title="Feature control frame">
            <SelectField label="Symbol" value={symbol} options={GTOL_SYMBOLS.map((s) => ({ value: s, label: GTOL_LABEL[s] }))} onChange={(v) => onChange({ symbol: v })} />
            <CheckField label="Diameter zone (Ø)" value={diameter} onChange={(v) => onChange({ diameter: v })} />
            <TextField label="Tolerance" value={tolerance} onChange={(v) => onChange({ tolerance: v })} />
            <SelectField label="Modifier" value={material} options={MATERIAL_OPTIONS} onChange={(v) => onChange({ material: v })} />
            <TextField label="Datums" value={datums} placeholder="A B C" onChange={(v) => onChange({ datums: v.toUpperCase() })} />
        </Section>
    );
}

function FinishFields({ symbol, roughness, method, lay, allAround, onChange }: {
    symbol: SurfaceFinishSymbol; roughness: string; method: string; lay: DrawingToolOptions['finishLay']; allAround: boolean;
    onChange: (c: { symbol?: SurfaceFinishSymbol; roughness?: string; method?: string; lay?: DrawingToolOptions['finishLay']; allAround?: boolean }) => void;
}) {
    return (
        <Section title="Symbol">
            <SelectField label="Symbol" value={symbol} options={FINISH_OPTIONS} onChange={(v) => onChange({ symbol: v })} />
            <TextField label="Roughness" value={roughness} placeholder="Ra 1.6" onChange={(v) => onChange({ roughness: v })} />
            <TextField label="Method" value={method} placeholder="Ground, milled…" onChange={(v) => onChange({ method: v })} />
            <SelectField label="Lay" value={lay} options={LAY_OPTIONS} onChange={(v) => onChange({ lay: v })} />
            <CheckField label="All around" value={allAround} onChange={(v) => onChange({ allAround: v })} />
        </Section>
    );
}

// ---- Sheet properties ------------------------------------------------------------------------------------------

const TITLE_FIELDS: { key: keyof TitleBlock; label: string; placeholder?: string }[] = [
    { key: 'title', label: 'Title', placeholder: 'The model\'s name' },
    { key: 'number', label: 'Number', placeholder: 'The drawing\'s name' },
    { key: 'company', label: 'Company' },
    { key: 'material', label: 'Material', placeholder: 'From the part' },
    { key: 'weight', label: 'Weight' },
    { key: 'finish', label: 'Finish' },
    { key: 'tolerance', label: 'Tolerances', placeholder: 'ISO 2768-m' },
    { key: 'drawnBy', label: 'Drawn' },
    { key: 'checkedBy', label: 'Checked' },
    { key: 'approvedBy', label: 'Approved' },
    { key: 'date', label: 'Date', placeholder: 'Made on' },
    { key: 'revision', label: 'Revision' },
];

function SheetForm({ drawing, sheet, index }: { drawing: Drawing; sheet: DrawingSheet; index: number }) {
    const [s, setS] = useState<DrawingSheet>(sheet);
    const [title, setTitle] = useState<TitleBlock>(drawing.titleBlock);
    const [opts, setOpts] = useState<DrawingOptions>(drawing.options);
    const [name, setName] = useState(drawing.name);
    const ok = () => {
        const copy: Drawing = JSON.parse(JSON.stringify(drawing));
        copy.sheets[index] = s;
        copy.titleBlock = Object.fromEntries(Object.entries(title).filter(([, v]) => v !== '' && v !== undefined));
        copy.options = opts;
        copy.name = name.trim() || drawing.name;
        void saveDrawing(copy);
        close();
    };
    return (
        <PmFrame icon="dw-sheet" title={s.name} subtitle={`Sheet properties · ${drawing.name}`} onOk={ok} onCancel={close}>
            <div className="pm-fields">
                <TextField label="Sheet" value={s.name} onChange={(v) => setS({ ...s, name: v })} />
            </div>
            <Section title="Sheet format and size">
                <SelectField label="Size" value={s.size} options={SIZE_OPTIONS} onChange={(v) => setS(resizeSheet(s, v, !!s.portrait))} />
                {s.size === 'custom' ? (
                    <>
                        <NumberField label="Width" unit="mm" min={10} value={s.width} onChange={(v) => setS({ ...s, width: v })} />
                        <NumberField label="Height" unit="mm" min={10} value={s.height} onChange={(v) => setS({ ...s, height: v })} />
                    </>
                ) : <CheckField label="Portrait" value={!!s.portrait} onChange={(v) => setS(resizeSheet(s, s.size, v))} />}
                <CheckField label="Show sheet format" title="Border, zones and title block" value={s.showFormat} onChange={(v) => setS({ ...s, showFormat: v })} />
                <CheckField label="Zones" value={s.zones} onChange={(v) => setS({ ...s, zones: v })} />
            </Section>
            <Section title="Scale and projection">
                <RatioField label="Scale" value={s.scale} onChange={(v) => setS({ ...s, scale: v })} />
                <SelectField label="Projection" value={s.projection} options={[{ value: 'first', label: 'First angle' }, { value: 'third', label: 'Third angle' }]} onChange={(v) => setS({ ...s, projection: v })} />
                <TextField label="Next view" value={s.nextViewLabel} onChange={(v) => setS({ ...s, nextViewLabel: v.toUpperCase() })} />
                <TextField label="Next datum" value={s.nextDatumLabel} onChange={(v) => setS({ ...s, nextDatumLabel: v.toUpperCase() })} />
            </Section>
            <Section title="Title block" defaultOpen={false}>
                <TextField label="Drawing" value={name} onChange={setName} />
                {TITLE_FIELDS.map((f) => (
                    <TextField key={f.key} label={f.label} value={title[f.key] ?? ''} placeholder={f.placeholder} onChange={(v) => setTitle({ ...title, [f.key]: v })} />
                ))}
            </Section>
            <Section title="Drawing options" defaultOpen={false}>
                <NumberField label="Decimals" min={0} max={6} step={1} value={opts.precision} onChange={(v) => setOpts({ ...opts, precision: Math.round(v) })} />
                <NumberField label="Angle decimals" min={0} max={4} step={1} value={opts.anglePrecision} onChange={(v) => setOpts({ ...opts, anglePrecision: Math.round(v) })} />
                <NumberField label="Text height" unit="mm" min={1} value={opts.textHeight} onChange={(v) => setOpts({ ...opts, textHeight: v })} />
                <NumberField label="Arrow size" unit="mm" min={0.5} value={opts.arrowSize} onChange={(v) => setOpts({ ...opts, arrowSize: v })} />
                <CheckField label="Remove trailing zeros" value={opts.trimZeros} onChange={(v) => setOpts({ ...opts, trimZeros: v })} />
                <CheckField label="Dimensions in parentheses" title="Reference dimensions" value={opts.parentheses} onChange={(v) => setOpts({ ...opts, parentheses: v })} />
                <CheckField label="Center marks on new views" value={opts.autoCenterMarks} onChange={(v) => setOpts({ ...opts, autoCenterMarks: v })} />
            </Section>
            {drawing.sheets.length > 1 && (
                <button
                    type="button"
                    className="dw-wide danger"
                    onClick={() => {
                        changeDrawing((d) => {
                            d.sheets.splice(index, 1);
                        });
                        useDrawingUi.setState({ sheetIndex: Math.max(0, index - 1), selected: [], tool: null });
                    }}
                >
                    Delete this sheet
                </button>
            )}
        </PmFrame>
    );
}

// ---- Properties of a selected view or annotation ---------------------------------------------------------------

function ItemProperties() {
    const drawing = useCurrentDrawing();
    const sheetIndex = useDrawingUi((s) => s.sheetIndex);
    const selected = useDrawingUi((s) => s.selected);
    const sheet = currentSheet(drawing, sheetIndex);
    const id = selected.length === 1 ? selected[0] : null;
    const view = sheet?.views.find((v) => v.id === id);
    const annotation = sheet?.annotations.find((a) => a.id === id);
    if (!drawing || !sheet || (!view && !annotation)) {
        return (
            <PmFrame icon="dw-sheet" title="Properties" subtitle="Nothing selected" onCancel={close}>
                <Note>Select one view or annotation on the sheet or in the tree.</Note>
            </PmFrame>
        );
    }
    return view ? <ViewProperties drawing={drawing} sheet={sheet} view={view} /> : <AnnotationProperties drawing={drawing} sheet={sheet} annotation={annotation!} />;
}

function replaceIn(drawing: Drawing, sheetId: string, change: (s: DrawingSheet) => DrawingSheet): void {
    const copy: Drawing = JSON.parse(JSON.stringify(drawing));
    const i = copy.sheets.findIndex((s) => s.id === sheetId);
    copy.sheets[i] = change(copy.sheets[i]);
    void saveDrawing(copy);
}

function ViewProperties({ drawing, sheet, view }: { drawing: Drawing; sheet: DrawingSheet; view: DrawingView }) {
    const project = useStudio((s) => s.project);
    const [v, setV] = useState<DrawingView>(view);
    const derived = v.kind !== 'model';
    const ok = () => {
        replaceIn(drawing, sheet.id, (s) => ({ ...s, views: s.views.map((x) => (x.id === v.id ? v : x)) }));
        close();
    };
    const set = (change: Partial<DrawingView>) => setV({ ...v, ...change } as DrawingView);
    const scaleOptions = [
        { value: 'sheet', label: `Use sheet scale (${sheet.scale.join(':')})` },
        ...(derived ? [{ value: 'parent', label: 'Use parent scale' }] : []),
        { value: 'custom', label: 'Use custom scale' },
    ] as { value: 'sheet' | 'parent' | 'custom'; label: string }[];
    return (
        <PmFrame icon={VIEW_ICON[v.kind]} title={v.name} subtitle={`${{ model: 'Model view', projected: 'Projected view', section: 'Section view', detail: 'Detail view' }[v.kind]} · ${sheet.name}`} onOk={ok} onCancel={close}>
            <div className="pm-fields">
                <TextField label="Name" value={v.name} onChange={(name) => set({ name })} />
            </div>
            {v.kind === 'model' && (
                <Section title="Model and orientation">
                    <SelectField label="Model" value={v.source} options={sourceOptions(project)} onChange={(source) => set({ source } as Partial<DrawingView>)} />
                    <SelectField label="Orientation" value={v.orientation} options={ORIENTATIONS.map((k) => ({ value: k, label: ORIENTATION_LABEL[k] }))} onChange={(orientation) => set({ orientation } as Partial<DrawingView>)} />
                </Section>
            )}
            {v.kind === 'section' && (
                <>
                    <Section title="Section line">
                        <TextField label="Label" value={v.label} onChange={(label) => set({ label: label.toUpperCase(), name: `Section View ${label.toUpperCase()}-${label.toUpperCase()}` } as Partial<DrawingView>)} />
                        <CheckField label="Flip direction" value={v.flip} onChange={(flip) => set({ flip } as Partial<DrawingView>)} />
                        <CheckField label="Partial section" value={v.partial} onChange={(partial) => set({ partial } as Partial<DrawingView>)} />
                        <CheckField label="Slice section" value={v.slice} onChange={(slice) => set({ slice } as Partial<DrawingView>)} />
                        <CheckField label="Section depth" value={v.depth !== null} onChange={(on) => set({ depth: on ? 10 : null } as Partial<DrawingView>)} />
                        {v.depth !== null && <NumberField label="Depth" unit="mm" min={0.01} value={v.depth} onChange={(depth) => set({ depth } as Partial<DrawingView>)} />}
                    </Section>
                    <HatchFields
                        pattern={v.hatch.pattern} scale={v.hatch.scale} angle={v.hatch.angle} emphasize={v.emphasize}
                        onChange={(c) => set({ hatch: { pattern: c.pattern ?? v.hatch.pattern, scale: c.scale ?? v.hatch.scale, angle: c.angle ?? v.hatch.angle }, emphasize: c.emphasize ?? v.emphasize } as Partial<DrawingView>)}
                    />
                </>
            )}
            {v.kind === 'detail' && (
                <Section title="Detail circle">
                    <TextField label="Label" value={v.label} onChange={(label) => set({ label: label.toUpperCase() } as Partial<DrawingView>)} />
                    <NumberField label="Radius" unit="mm" min={0.01} value={v.radius} onChange={(radius) => set({ radius } as Partial<DrawingView>)} />
                    <SelectField label="Style" value={v.style} options={DETAIL_STYLES} onChange={(style) => set({ style } as Partial<DrawingView>)} />
                    <SelectField label="Outline" value={v.outline} options={[{ value: 'full', label: 'Full outline' }, { value: 'none', label: 'No outline' }]} onChange={(outline) => set({ outline } as Partial<DrawingView>)} />
                </Section>
            )}
            <Section title="Scale">
                <SelectField label="Scale" value={v.scale.mode} options={scaleOptions} onChange={(mode) => set({ scale: { mode, custom: v.scale.custom ?? sheet.scale } })} />
                {v.scale.mode === 'custom' && <RatioField label="Custom" value={v.scale.custom ?? sheet.scale} onChange={(custom) => set({ scale: { mode: 'custom', custom } })} />}
            </Section>
            <Section title="Display style">
                {derived && <CheckField label="Use parent style" value={!!v.display.useParent} onChange={(useParent) => set({ display: { ...v.display, useParent } })} />}
                {!(derived && v.display.useParent) && (
                    <>
                        <SelectField label="Lines" value={v.display.style} options={STYLE_OPTIONS} onChange={(style) => set({ display: { ...v.display, style } })} />
                        <SelectField label="Tangent" value={v.display.tangent} options={TANGENT_OPTIONS} onChange={(tangent) => set({ display: { ...v.display, tangent } })} />
                        <SelectField
                            label="Quality"
                            value={v.display.quality ?? 'auto'}
                            options={[
                                { value: 'auto', label: 'Automatic' },
                                { value: 'high', label: 'High quality (exact)' },
                                { value: 'draft', label: 'Draft quality (fast)' },
                            ]}
                            onChange={(quality) => set({ display: { ...v.display, quality } })}
                        />
                    </>
                )}
            </Section>
            <Section title="Options">
                <SelectField label="Dimensions" value={v.dimensionType} options={[{ value: 'projected', label: 'Projected' }, { value: 'true', label: 'True' }]} onChange={(dimensionType) => set({ dimensionType })} />
                <CheckField label="Show the view label" value={v.showLabel} onChange={(showLabel) => set({ showLabel })} />
                {derived && v.kind !== 'detail' && <CheckField label="Aligned with its parent" value={v.aligned !== false} onChange={(aligned) => set({ aligned })} />}
                <CheckField label="Lock view position" value={!!v.locked} onChange={(locked) => set({ locked })} />
            </Section>
            <button type="button" className="dw-wide danger" onClick={() => { useDrawingUi.setState({ selected: [v.id] }); deleteSelection(); }}>Delete view</button>
        </PmFrame>
    );
}

function AnnotationProperties({ drawing, sheet, annotation }: { drawing: Drawing; sheet: DrawingSheet; annotation: Annotation }) {
    const [a, setA] = useState<Annotation>(annotation);
    const set = (change: Record<string, unknown>) => setA({ ...a, ...change } as Annotation);
    const ok = () => {
        replaceIn(drawing, sheet.id, (s) => ({ ...s, annotations: s.annotations.map((x) => (x.id === a.id ? a : x)) }));
        close();
    };
    let body: ReactElement | null = null;
    switch (a.type) {
        case 'dimension': {
            const tol = a.tolerance ?? { type: 'none' as ToleranceType, plus: 0, minus: 0 };
            body = (
                <>
                    <Section title="Tolerance and precision">
                        <SelectField label="Tolerance" value={tol.type} options={TOLERANCE_OPTIONS} onChange={(type) => set({ tolerance: { ...tol, type } })} />
                        {['bilateral', 'limit', 'max', 'symmetric'].includes(tol.type) && (
                            <NumberField label={tol.type === 'symmetric' ? '±' : 'Upper'} unit="mm" value={tol.plus} onChange={(plus) => set({ tolerance: { ...tol, plus } })} />
                        )}
                        {['bilateral', 'limit', 'min'].includes(tol.type) && (
                            <NumberField label="Lower" unit="mm" value={tol.minus} onChange={(minus) => set({ tolerance: { ...tol, minus } })} />
                        )}
                        <SelectField
                            label="Decimals"
                            value={a.precision === null || a.precision === undefined ? 'doc' : String(a.precision)}
                            options={[{ value: 'doc', label: `Document (${drawing.options.precision})` }, ...[0, 1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: String(n) }))]}
                            onChange={(v) => set({ precision: v === 'doc' ? null : Number(v) })}
                        />
                    </Section>
                    <Section title="Dimension text">
                        <TextField label="Prefix" value={a.prefix ?? ''} placeholder="2×" onChange={(prefix) => set({ prefix })} />
                        <TextField label="Suffix" value={a.suffix ?? ''} placeholder="THRU" onChange={(suffix) => set({ suffix })} />
                        <TextField label="Override" value={a.override ?? ''} placeholder="The measured value" onChange={(v) => set({ override: v || null })} />
                        <SelectField
                            label="Parentheses"
                            value={a.parentheses === null || a.parentheses === undefined ? 'doc' : a.parentheses ? 'yes' : 'no'}
                            options={[{ value: 'doc', label: 'Document setting' }, { value: 'yes', label: 'Show (reference)' }, { value: 'no', label: 'Hide' }]}
                            onChange={(v) => set({ parentheses: v === 'doc' ? null : v === 'yes' })}
                        />
                    </Section>
                    {a.kind === 'linear' && (
                        <Section title="Orientation">
                            <SelectField label="Measure" value={a.orient ?? 'aligned'} options={[{ value: 'horizontal', label: 'Horizontal' }, { value: 'vertical', label: 'Vertical' }, { value: 'aligned', label: 'Aligned' }]} onChange={(orient) => set({ orient })} />
                        </Section>
                    )}
                    {(a.kind === 'diameter' || a.kind === 'radius') && (
                        <Section title="Display">
                            <SelectField label="Show as" value={a.kind} options={[{ value: 'diameter', label: 'Diameter' }, { value: 'radius', label: 'Radius' }]} onChange={(kind) => set({ kind })} />
                        </Section>
                    )}
                </>
            );
            break;
        }
        case 'note':
            body = (
                <>
                    <div className="pm-fields"><TextField label="Text" value={a.text} multiline onChange={(text) => set({ text })} /></div>
                    <Section title="Format">
                        <NumberField label="Height" unit="mm" min={0.5} value={a.height ?? drawing.options.textHeight} onChange={(height) => set({ height })} />
                        <SelectField label="Align" value={a.align ?? 'left'} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} onChange={(align) => set({ align })} />
                        <NumberField label="Angle" unit="°" value={a.angle ?? 0} onChange={(angle) => set({ angle })} />
                        <SelectField label="Border" value={a.border ?? 'none'} options={[{ value: 'none', label: 'None' }, { value: 'box', label: 'Box' }, { value: 'circle', label: 'Circle' }]} onChange={(border) => set({ border })} />
                        <CheckField label="Bold" value={!!a.bold} onChange={(bold) => set({ bold })} />
                        <CheckField label="All uppercase" value={!!a.uppercase} onChange={(uppercase) => set({ uppercase })} />
                        {a.leader && <CheckField label="Leader" value onChange={() => set({ leader: null })} />}
                    </Section>
                </>
            );
            break;
        case 'centerMark':
            body = (
                <Section title="Display">
                    <CheckField label="Extended lines" value={a.extended} onChange={(extended) => set({ extended })} />
                    <NumberField label="Mark size" unit="mm" min={0.5} value={a.size ?? 2.5} onChange={(size) => set({ size })} />
                </Section>
            );
            break;
        case 'centerline':
            body = <Note>A centerline follows the two edges it was made from.</Note>;
            break;
        case 'gtol':
            body = (
                <GtolFields
                    symbol={a.symbol} diameter={a.diameter} tolerance={a.tolerance} material={a.material} datums={a.datums.map((d) => d.label).join(' ')}
                    onChange={(c) => set({
                        ...(c.symbol ? { symbol: c.symbol } : {}), ...(c.diameter !== undefined ? { diameter: c.diameter } : {}),
                        ...(c.tolerance !== undefined ? { tolerance: c.tolerance } : {}), ...(c.material ? { material: c.material } : {}),
                        ...(c.datums !== undefined ? {
                            datums: c.datums.split(/[\s,|]+/).filter(Boolean).slice(0, 3).map((label, i) => ({ label, material: a.datums[i]?.material ?? 'none' })),
                        } : {}),
                    })}
                />
            );
            break;
        case 'datum':
            body = (
                <Section title="Label settings">
                    <TextField label="Label" value={a.label} onChange={(label) => set({ label: label.toUpperCase() })} />
                    <CheckField label="Filled triangle" value={a.filled !== false} onChange={(filled) => set({ filled })} />
                </Section>
            );
            break;
        case 'surfaceFinish':
            body = (
                <>
                    <FinishFields
                        symbol={a.symbol} roughness={a.roughness} method={a.method ?? ''} lay={a.lay ?? 'none'} allAround={!!a.allAround}
                        onChange={(c) => set({
                            ...(c.symbol ? { symbol: c.symbol } : {}), ...(c.roughness !== undefined ? { roughness: c.roughness } : {}),
                            ...(c.method !== undefined ? { method: c.method } : {}), ...(c.lay ? { lay: c.lay } : {}),
                            ...(c.allAround !== undefined ? { allAround: c.allAround } : {}),
                        })}
                    />
                    <Section title="Angle"><NumberField label="Angle" unit="°" value={a.angle ?? 0} onChange={(angle) => set({ angle })} /></Section>
                </>
            );
            break;
    }
    return (
        <PmFrame icon={annotationIcon(a)} title={annotationName(a)} subtitle={`Annotation · ${sheet.name}`} onOk={ok} onCancel={close}>
            {body}
            <button type="button" className="dw-wide danger" onClick={() => { useDrawingUi.setState({ selected: [a.id] }); deleteSelection(); }}>Delete</button>
        </PmFrame>
    );
}
