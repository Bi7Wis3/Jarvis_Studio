// Check, export, history and picture tools, a new part, and the form for items that have no editor.

import { runTool, useStudio } from '../state';
import { newPart } from '../newPart';
import { addPicture, PicturePicker } from '../DecalPanel';
import { freecadExportTool } from '../freecadExportTool';
import { redoSketch, undoSketch } from '../sketcher';
import { meshByKey } from '../meshes';
import { facePick } from '../pickRefs';
import type { ToolDef } from './types';

// ---- Export and inspect -------------------------------------------------------------------------------

export const checkTool: ToolDef = {
    id: 'check',
    label: 'Check',
    icon: 'check',
    hint: 'build errors, sizes, bed fit',
    keepOpen: true,
    width: 340,
    top: () => <p className="tb-note">Builds every part and reports errors, real sizes and whether printed parts fit the bed.</p>,
    applyLabel: 'Run check',
    apply: () => runTool('cad_check', {}),
};

export const exportTools: ToolDef[] = [
    {
        id: 'stl',
        label: 'Export STL',
        icon: 'stl',
        hint: 'part or parts shown',
        keepOpen: true,
        width: 300,
        fields: ({ part }) => [
            ...(part ? [{ key: 'only', label: `Only ${part.name}`, kind: 'check' as const }] : []),
            { key: 'own', label: 'In its own coordinates', kind: 'check', show: (v) => !!v.only },
            { key: 'combined', label: 'One combined file', kind: 'check', show: (v) => !v.only },
        ],
        // The part open or selected by default, in its own coordinates when it is open in the part workspace.
        defaults: (ctx) => ({ only: !!ctx.part, own: useStudio.getState().workspace === 'part', combined: false }),
        applyLabel: 'Export',
        apply: (v, { part }) => runTool('export_stl', {
            ...(v.only && part ? { partIds: [part.id], ...(v.own ? { ownFrame: true } : {}) } : {}),
            ...(v.combined && !v.only ? { combined: true } : {}),
        }),
    },
    {
        id: 'step',
        label: 'Export STEP',
        icon: 'step',
        hint: 'whole assembly',
        keepOpen: true,
        width: 300,
        top: () => <p className="tb-note">Real solids with names and colours, for Fusion, FreeCAD, SolidWorks or Onshape.</p>,
        applyLabel: 'Export',
        apply: () => runTool('export_step', {}),
    },
    {
        id: '3mf',
        label: 'Export 3MF',
        icon: 'stl',
        hint: 'parts as one 3MF file, named and coloured',
        keepOpen: true,
        width: 300,
        fields: ({ part }) => [
            ...(part ? [{ key: 'only', label: `Only ${part.name}`, kind: 'check' as const }] : []),
            { key: 'own', label: 'In their own coordinates', kind: 'check' },
        ],
        defaults: (ctx) => ({ only: !!ctx.part && useStudio.getState().workspace === 'part', own: false }),
        top: () => <p className="tb-note">One file with every part shown as a named, coloured object, for slicers that read 3MF.</p>,
        applyLabel: 'Export',
        apply: (v, { part }) => runTool('export_3mf', { ...(v.only && part ? { partIds: [part.id] } : {}), ...(v.own ? { ownFrame: true } : {}) }),
    },
    {
        id: 'dxf',
        label: 'Export DXF',
        icon: 'stl',
        hint: 'a sketch, or a flat face laid flat, as a 2D DXF',
        needsPart: true,
        keepOpen: true,
        width: 300,
        fields: ({ part }) => [
            { key: 'source', label: 'From', kind: 'select', options: [{ value: 'face', label: 'A picked flat face' }, { value: 'sketch', label: 'A sketch' }] },
            {
                key: 'sketch', label: 'Sketch', kind: 'select', show: (v) => v.source === 'sketch',
                options: (part?.features ?? []).filter((f) => f.op === 'sketch').map((f) => ({ value: f.id, label: f.name ?? f.id })),
            },
        ],
        defaults: ({ part }) => ({ source: 'face', sketch: part?.features?.find((f) => f.op === 'sketch')?.id ?? '' }),
        top: () => <p className="tb-note">Lines, arcs and circles stay exact, for laser or water-jet cutting. A face keeps the part's axes.</p>,
        applyLabel: 'Export',
        apply: async (v, { part }) => {
            if (!part) {
                return { text: 'Select a part first.', isError: true };
            }
            if (v.source === 'sketch') {
                return v.sketch ? runTool('export_dxf', { partId: part.id, sketch: String(v.sketch) }) : { text: 'The part has no sketch.', isError: true };
            }
            const face = await pickedFaceRef(part.id);
            return face ? runTool('export_dxf', { partId: part.id, face }) : { text: 'Pick a flat face of the part in the view first.', isError: true };
        },
    },
    freecadExportTool,
    checkTool,
];

/** The first face picked on this part, as a point on it and its normal in the part's frame. */
async function pickedFaceRef(partId: string): Promise<{ at: [number, number, number]; normal: [number, number, number] } | null> {
    const s = useStudio.getState();
    const pick = s.picked.find((p) => p.kind === 'face' && p.partId === partId);
    const key = s.meshes.keys[partId];
    const kernel = pick && key ? await meshByKey(key) : null;
    if (!pick || !kernel) {
        return null;
    }
    const surface = kernel.surface;
    const ref = facePick(surface.getAttribute('position').array, surface.getAttribute('normal').array, surface.getIndex()!.array, kernel.triFace, pick.index);
    return ref?.normal ? { at: ref.at as [number, number, number], normal: ref.normal as [number, number, number] } : null;
}

export const historyTools: ToolDef[] = [
    { id: 'undo', label: 'Undo', icon: 'undo', shortcut: 'Ctrl+Z', instant: () => void runTool('undo') },
    { id: 'redo', label: 'Redo', icon: 'redo', shortcut: 'Ctrl+Shift+Z', instant: () => void runTool('redo') },
];

export const sketchHistoryTools: ToolDef[] = [
    { id: 'sk-undo', label: 'Undo', icon: 'undo', shortcut: 'Ctrl+Z', instant: () => undoSketch() },
    { id: 'sk-redo', label: 'Redo', icon: 'redo', shortcut: 'Ctrl+Shift+Z', instant: () => redoSketch() },
];

/** Puts a picture on the part's surface: choose, drop or paste it, then click where it goes. */
export const pictureTool: ToolDef = {
    id: 'picture',
    label: 'Add picture',
    icon: 'picture',
    hint: 'put a picture on the surface of the part',
    needsPart: true,
    noApply: true,
    width: 280,
    top: (api, ctx) => (
        <PicturePicker
            busy={false}
            onPicture={(blob) => api.run(() => addPicture(ctx.part!, blob), false)}
            onDone={() => api.run(async () => ({ text: '', isError: false }))}
        />
    ),
};

// ---- Workspaces ---------------------------------------------------------------------------------------

export const newPartTool: ToolDef = {
    id: 'new-part',
    label: 'New part',
    icon: 'sketch',
    hint: 'an empty part: sketch on a plane, add planes, then build features from them',
    instant: () => void newPart(),
};

/** Shown in the editing popup for history items the toolbar cannot edit. */
export const noEditTool: ToolDef = {
    id: 'no-edit',
    label: 'Edit',
    icon: 'sketch',
    noApply: true,
    panel: true,
    top: () => <p className="tb-note">This step has no editor here yet. Ask Jarvis to change it, e.g. “make the boss 2 mm taller”.</p>,
};
