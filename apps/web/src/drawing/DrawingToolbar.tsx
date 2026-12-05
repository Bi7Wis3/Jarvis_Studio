// The Drawing workspace's toolbar: the workspace switch, then View layout, Annotation, Sheet and Export tools in the
// app's compact icon style. Tools with options open their form in the left panel (DrawingPanel).

import { newSheet } from '@jarvis/core/drawing';
import { Icon } from '../icons';
import { showError } from '../menus';
import { runTool, useStudio } from '../state';
import { WorkspaceSwitch } from '../Toolbar';
import { changeDrawing, useCurrentDrawing, useDrawingUi, type DrawingToolId } from './drawingState';

interface Button {
    id: string;
    icon: string;
    label: string;
    tip: string;
    tool?: DrawingToolId;
    run?: () => void;
    needsDrawing?: boolean;
    needsView?: boolean;
}

function exportDrawing(format: 'pdf' | 'dxf' | 'svg'): void {
    const ui = useDrawingUi.getState();
    const drawings = useStudio.getState().project?.drawings ?? [];
    const drawing = drawings.find((d) => d.id === ui.drawingId) ?? drawings[0];
    if (!drawing) {
        return;
    }
    void runTool('drawing_export', { drawingId: drawing.id, format, sheet: ui.sheetIndex + 1 }).then((r) => {
        if (r.isError) showError(r.text);
    });
}

const GROUPS: { id: string; label: string; tint: string; buttons: Button[] }[] = [
    {
        id: 'layout', label: 'View layout', tint: '#8fd6ec', buttons: [
            { id: 'new', icon: 'dw-new', label: 'New drawing', tip: 'New drawing: a sheet of a part or the assembly', tool: 'newDrawing' },
            { id: 'standard3', icon: 'dw-standard3', label: 'Standard 3 view', tip: 'Standard 3 view: front, top and side views of a model, aligned', tool: 'standard3', needsDrawing: true },
            { id: 'model', icon: 'dw-model', label: 'Model view', tip: 'Model view: a view of a part or the assembly in a chosen orientation', tool: 'model', needsDrawing: true },
            { id: 'projected', icon: 'dw-projected', label: 'Projected view', tip: 'Projected view: pick a view, then place the view of the side the pointer is on', tool: 'projected', needsView: true },
            { id: 'section', icon: 'dw-section', label: 'Section view', tip: 'Section view: click a cutting line through a view, then place the section', tool: 'section', needsView: true },
            { id: 'detail', icon: 'dw-detail', label: 'Detail view', tip: 'Detail view: draw a circle on a view, then place it enlarged', tool: 'detail', needsView: true },
        ],
    },
    {
        id: 'annotation', label: 'Annotation', tint: '#ffd58a', buttons: [
            { id: 'dimension', icon: 'dw-dimension', label: 'Smart dimension', tip: 'Smart dimension: pick edges, vertices or circles in a view, then place the dimension', tool: 'dimension', needsView: true },
            { id: 'note', icon: 'dw-note', label: 'Note', tip: 'Note: text on the sheet, with or without a leader', tool: 'note', needsDrawing: true },
            { id: 'centerMark', icon: 'dw-centermark', label: 'Center mark', tip: 'Center mark: click circles and arcs in a view', tool: 'centerMark', needsView: true },
            { id: 'centerline', icon: 'dw-centerline', label: 'Centerline', tip: 'Centerline: pick two edges; it runs midway between them', tool: 'centerline', needsView: true },
            { id: 'gtol', icon: 'dw-gtol', label: 'Geometric tolerance', tip: 'Geometric tolerance: a feature control frame with its leader', tool: 'gtol', needsDrawing: true },
            { id: 'datum', icon: 'dw-datum', label: 'Datum feature', tip: 'Datum feature: a datum label on an edge or face', tool: 'datum', needsDrawing: true },
            { id: 'finish', icon: 'dw-finish', label: 'Surface finish', tip: 'Surface finish: a surface texture symbol with its roughness', tool: 'surfaceFinish', needsDrawing: true },
        ],
    },
    {
        id: 'sheet', label: 'Sheet', tint: '#b9a6ff', buttons: [
            { id: 'sheet', icon: 'dw-sheet', label: 'Sheet properties', tip: 'Sheet properties: size, scale, projection, title block and drawing options', tool: 'sheet', needsDrawing: true },
            {
                id: 'addSheet', icon: 'dw-addsheet', label: 'Add sheet', tip: 'Add sheet: a new sheet like the current one', needsDrawing: true,
                run: () => changeDrawing((d) => {
                    const ui = useDrawingUi.getState();
                    const like = d.sheets[Math.min(ui.sheetIndex, d.sheets.length - 1)];
                    let n = d.sheets.length + 1;
                    while (d.sheets.some((s) => s.name === `Sheet${n}`)) n++;
                    let id = n;
                    while (d.sheets.some((s) => s.id === `sheet${id}`)) id++;
                    d.sheets.push(newSheet(n, like.size, {
                        id: `sheet${id}`, name: `Sheet${n}`, portrait: like.portrait, scale: like.scale, projection: like.projection,
                        ...(like.size === 'custom' ? { width: like.width, height: like.height } : {}),
                    }));
                    useDrawingUi.setState({ sheetIndex: d.sheets.length - 1, selected: [] });
                }),
            },
        ],
    },
    {
        id: 'export', label: 'Export', tint: '#9ff0b5', buttons: [
            { id: 'pdf', icon: 'dw-pdf', label: 'Save as PDF', tip: 'Save as PDF: every sheet at full size', run: () => exportDrawing('pdf'), needsDrawing: true },
            { id: 'dxf', icon: 'dw-dxf', label: 'Save as DXF', tip: 'Save as DXF: this sheet at 1:1, a layer per line type', run: () => exportDrawing('dxf'), needsDrawing: true },
            { id: 'svg', icon: 'dw-svg', label: 'Save as SVG', tip: 'Save as SVG: this sheet at 1:1', run: () => exportDrawing('svg'), needsDrawing: true },
        ],
    },
];

export function DrawingToolbar() {
    const drawing = useCurrentDrawing();
    const tool = useDrawingUi((s) => s.tool);
    const sheetIndex = useDrawingUi((s) => s.sheetIndex);
    const hasView = !!drawing?.sheets[Math.min(sheetIndex, (drawing?.sheets.length ?? 1) - 1)]?.views.length;
    return (
        <div className="toolbar dw-toolbar" role="toolbar" aria-label="Drawing tools">
            <WorkspaceSwitch />
            {GROUPS.map((group) => (
                <div key={group.id} className="tb-group" role="group" aria-label={group.label} style={{ ['--tb-tint' as string]: group.tint }}>
                    {group.buttons.map((b) => {
                        const disabled = (b.needsDrawing && !drawing) || (b.needsView && !hasView);
                        const on = !!b.tool && tool === b.tool;
                        return (
                            <button
                                key={b.id}
                                type="button"
                                className={`tb-btn ${on ? 'open' : ''}`}
                                data-tip={disabled ? `${b.tip} (${b.needsView ? 'the sheet needs a view first' : 'make a drawing first'})` : b.tip}
                                aria-label={b.label}
                                aria-disabled={disabled}
                                onClick={() => {
                                    if (disabled) return;
                                    if (b.run) {
                                        b.run();
                                    } else if (b.tool) {
                                        useDrawingUi.setState({ tool: on ? null : b.tool });
                                    }
                                }}
                            >
                                <Icon name={b.icon} size={18} />
                            </button>
                        );
                    })}
                </div>
            ))}
        </div>
    );
}
