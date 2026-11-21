// Solid features of the part workspace: fillet, chamfer, shell, draft, hole, pocket and thread.

import { THREAD_SIZES, type Part, type ThreadSize, type Vec3 } from '@jarvis/core';
import { heatsetData, threadData } from '@jarvis/core/fasteners';
import { combineTool, mirrorTool, splitTool } from '../patternToolDefs';
import { itemsOf, pickItems } from '../pickField';
import { chamferFeature, draftFeature, filletFeature, shellFeature } from '../pickFeatures';
import { SIZE_OPTIONS } from './create';
import { sketchOpTool, loftTool, sweepTool } from './fromSketch';
import { fmt, num, vec, vecValues, opts, attempt, half, partBox, saveFeature, edited } from './helpers';
import type { Values, Field, ToolDef } from './types';

// ---- Solid features (part workspace) ------------------------------------------------------------------

const EDGES = opts(['all', 'All edges'], ['top', 'Top edges'], ['bottom', 'Bottom edges'], ['vertical', 'Vertical edges'],
    ['horizontal', 'Horizontal edges']);
const CHAMFER_TYPES = opts(['angle', 'Angle distance'], ['distance', 'Distance distance'], ['equal', 'Equal distance']);
const FACES = opts(['top', 'Top'], ['bottom', 'Bottom'], ['front', 'Front'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right']);
const FACE_NORMALS: Record<string, Vec3> = {
    top: [0, 1, 0], bottom: [0, -1, 0], front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0],
};

export const repeatFields = (prefix: string): Field[] => [
    { key: `${prefix}kind`, label: 'Pattern', kind: 'select', options: opts(['none', 'None'], ['linear', 'Linear'], ['radial', 'Radial']) },
    { key: `${prefix}count`, label: 'Count', kind: 'number', unit: '×', min: 2, step: 1, show: (v) => v[`${prefix}kind`] !== 'none' },
    { key: `${prefix}step`, label: 'Step', kind: 'vec', unit: 'mm', show: (v) => v[`${prefix}kind`] === 'linear' },
    { key: `${prefix}centre`, label: 'Axis X / Z', kind: 'vec', unit: 'mm', axes: ['X', '', 'Z'],
        show: (v) => v[`${prefix}kind`] === 'radial' },
    { key: `${prefix}angle`, label: 'Sweep', kind: 'number', unit: 'deg', show: (v) => v[`${prefix}kind`] === 'radial' },
];

function repeatDefaults(prefix: string, step: Vec3, kind = 'none'): Values {
    return {
        [`${prefix}kind`]: kind,
        [`${prefix}count`]: kind === 'radial' ? '6' : '3',
        ...vecValues(`${prefix}step`, step),
        ...vecValues(`${prefix}centre`, [0, 0, 0]),
        [`${prefix}angle`]: '360',
    };
}

export function repeatValues(prefix: string, r: Part['repeat'], fallbackStep: Vec3): Values {
    const base = repeatDefaults(prefix, fallbackStep, r?.kind ?? 'none');
    if (r?.kind === 'linear') {
        return { ...base, [`${prefix}count`]: String(r.count), ...vecValues(`${prefix}step`, r.step) };
    }
    if (r?.kind === 'radial') {
        return { ...base, [`${prefix}count`]: String(r.count), ...vecValues(`${prefix}centre`, [r.centre?.[0] ?? 0, 0, r.centre?.[1] ?? 0]),
            [`${prefix}angle`]: String(r.angle ?? 360) };
    }
    return base;
}

export function readRepeat(v: Values, prefix: string): Record<string, unknown> | undefined {
    const kind = v[`${prefix}kind`];
    if (kind === 'none') {
        return undefined;
    }
    const count = Math.round(num(v, `${prefix}count`, 'Count', { min: 2 }));
    if (kind === 'linear') {
        return { kind: 'linear', count, step: vec(v, `${prefix}step`, 'Step') };
    }
    const angle = num(v, `${prefix}angle`, 'Sweep');
    return {
        kind: 'radial',
        count,
        centre: [num(v, `${prefix}centre0`, 'Axis X'), num(v, `${prefix}centre2`, 'Axis Z')],
        ...(angle !== 360 ? { angle } : {}),
    };
}

const HOLE_KINDS = opts(['clearance', 'Clearance'], ['tap', 'Tap drill'], ['heatset', 'Heat-set insert'],
    ['counterbore', 'Counterbore'], ['countersink', 'Countersink'], ['nutTrap', 'Nut trap'], ['plain', 'Plain (diameter)']);

/** The face a drilling direction comes in from, or 'other' for a direction that is not along an axis. */
function faceOf(direction: Vec3 | undefined): string {
    const d = direction ?? [0, -1, 0];
    const l = Math.hypot(...d) || 1;
    return Object.entries(FACE_NORMALS).find(([, n]) => n.every((c, i) => Math.abs(c + d[i] / l) < 1e-6))?.[0] ?? 'other';
}

/** Vector form values without rounding (a direction must come back exactly as it was stored). */
const exactVec = (key: string, value: Vec3): Values => ({ [`${key}0`]: String(value[0]), [`${key}1`]: String(value[1]), [`${key}2`]: String(value[2]) });

/** Depth of a heat-set insert's hole (the kernel's default for it). */
const insertDepth = (size: string): number => Math.round((heatsetData(size as ThreadSize).length + 0.5) * 1000) / 1000;

export const featureTools: Record<string, ToolDef> = {
    fillet: {
        id: 'fillet',
        preview: true,
        label: 'Fillet',
        icon: 'fillet',
        op: 'fillet',
        needsPart: true,
        fields: () => [
            { key: 'items', label: 'Items to fillet', kind: 'pick', entities: ['edge', 'face'], multi: true, section: 'Items to fillet' },
            { key: 'tangent', label: 'Tangent propagation', kind: 'check', section: 'Items to fillet' },
            { key: 'edges', label: 'Edge group (when none picked)', kind: 'select', options: EDGES, section: 'Items to fillet',
                show: (v) => pickItems(v.items).length === 0 },
            { key: 'r', label: 'Radius', kind: 'number', unit: 'mm', min: 0, step: 0.5, section: 'Fillet parameters' },
        ],
        defaults: (ctx) => {
            const f = edited(ctx, 'fillet');
            return f
                ? { r: fmt(f.radius), edges: f.edges ?? 'all', items: itemsOf(f.at, f.faces), tangent: !!f.tangent }
                : { r: '2', edges: 'vertical', items: [], tangent: true };
        },
        // A variable radius (radius2, set by Jarvis) is kept: which end of each edge gets which radius is not stored.
        top: (_, ctx) => {
            const f = edited(ctx, 'fillet');
            return f?.radius2 !== undefined
                ? <p className="tb-note">The variable radius to {fmt(f.radius2)} mm is kept. Ask Jarvis to change it.</p> : null;
        },
        apply: (v, ctx) => attempt(() => saveFeature(ctx, filletFeature(v))),
    },
    chamfer: {
        id: 'chamfer',
        preview: true,
        label: 'Chamfer',
        icon: 'chamfer',
        op: 'chamfer',
        needsPart: true,
        fields: () => [
            { key: 'type', label: 'Chamfer type', kind: 'select', options: CHAMFER_TYPES, section: 'Chamfer type' },
            { key: 'items', label: 'Items to chamfer', kind: 'pick', entities: ['edge', 'face'], multi: true, section: 'Items to chamfer' },
            { key: 'tangent', label: 'Tangent propagation', kind: 'check', section: 'Items to chamfer' },
            { key: 'edges', label: 'Edge group (when none picked)', kind: 'select', options: EDGES, section: 'Items to chamfer',
                show: (v) => pickItems(v.items).length === 0 },
            { key: 's', label: 'Distance', kind: 'number', unit: 'mm', min: 0, step: 0.5, section: 'Chamfer parameters',
                show: (v) => v.type !== 'distance' },
            { key: 's', label: 'Distance 1', kind: 'number', unit: 'mm', min: 0, step: 0.5, section: 'Chamfer parameters',
                show: (v) => v.type === 'distance' },
            { key: 'd2', label: 'Distance 2', kind: 'number', unit: 'mm', min: 0, step: 0.5, section: 'Chamfer parameters',
                show: (v) => v.type === 'distance' },
            { key: 'angle', label: 'Angle', kind: 'number', unit: 'deg', min: 0, max: 90, step: 1, section: 'Chamfer parameters',
                show: (v) => v.type === 'angle' },
            { key: 'flip', label: 'Flip direction', kind: 'check', section: 'Chamfer parameters', show: (v) => v.type !== 'equal' },
        ],
        defaults: (ctx) => {
            const f = edited(ctx, 'chamfer');
            if (!f) {
                return { type: 'equal', s: '1', d2: '2', angle: '45', flip: false, edges: 'top', items: [], tangent: true, side: '' };
            }
            return {
                type: f.angle !== undefined ? 'angle' : f.distance2 !== undefined ? 'distance' : 'equal',
                s: fmt(f.size),
                d2: fmt(f.distance2 ?? f.size),
                angle: fmt(f.angle ?? 45),
                flip: false,
                edges: f.edges ?? 'all',
                items: itemsOf(f.at, f.faces),
                tangent: !!f.tangent,
                side: f.side ? JSON.stringify(f.side) : '',
            };
        },
        apply: (v, ctx) => attempt(() => saveFeature(ctx, chamferFeature(v, !!ctx.edit))),
    },
    shell: {
        id: 'shell',
        preview: true,
        label: 'Shell',
        icon: 'shell',
        op: 'shell',
        needsPart: true,
        fields: () => [
            { key: 't', label: 'Thickness', kind: 'number', unit: 'mm', min: 0, step: 0.4, section: 'Parameters' },
            { key: 'remove', label: 'Faces to remove', kind: 'pick', entities: ['face'], multi: true, section: 'Parameters' },
            { key: 'outward', label: 'Shell outward', kind: 'check', section: 'Parameters' },
            { key: 'open', label: 'Open sides (when no face picked)', kind: 'multi', options: FACES, section: 'Parameters',
                show: (v) => pickItems(v.remove).length === 0 },
        ],
        defaults: (ctx) => {
            const f = edited(ctx, 'shell');
            return f
                ? { t: fmt(f.thickness), open: [...(f.open ?? [])], remove: itemsOf(undefined, f.remove), outward: !!f.outward }
                : { t: '2', open: ['top'], remove: [], outward: false };
        },
        apply: (v, ctx) => attempt(() => saveFeature(ctx, shellFeature(v))),
    },
    draft: {
        id: 'draft',
        preview: true,
        label: 'Draft',
        icon: 'draft',
        hint: 'tilt faces about a neutral plane',
        op: 'draft',
        needsPart: true,
        fields: () => [
            { key: 'angle', label: 'Draft angle', kind: 'number', unit: 'deg', min: 0, max: 45, step: 1, section: 'Draft angle' },
            { key: 'neutral', label: 'Neutral plane', kind: 'pick', entities: ['face'], multi: false, flat: true, section: 'Neutral plane' },
            { key: 'flip', label: 'Reverse direction', kind: 'check', section: 'Neutral plane' },
            { key: 'faces', label: 'Faces to draft', kind: 'pick', entities: ['face'], multi: true, section: 'Faces to draft' },
            { key: 'propagation', label: 'Face propagation', kind: 'select', options: opts(['none', 'None'], ['tangent', 'Along tangent']),
                section: 'Faces to draft' },
        ],
        defaults: (ctx) => {
            const f = edited(ctx, 'draft');
            return f
                ? {
                    angle: fmt(f.angle), neutral: itemsOf(undefined, f.neutralFace ? [f.neutralFace] : []), flip: !!f.flip,
                    faces: itemsOf(undefined, f.picked), propagation: f.tangent ? 'tangent' : 'none',
                }
                : { angle: '3', neutral: [], flip: false, faces: [], propagation: 'none' };
        },
        top: (_, ctx) => {
            const f = edited(ctx, 'draft');
            const kept = [
                ...(f?.neutral && !f.neutralFace ? ['the neutral plane'] : []),
                ...(f?.faces?.length ? [`the ${f.faces.join(', ')} faces`] : []),
            ];
            return kept.length ? <p className="tb-note">Jarvis set {kept.join(' and ')}; picks made here are used with them.</p> : null;
        },
        apply: (v, ctx) => attempt(() => saveFeature(ctx, draftFeature(v, edited(ctx, 'draft')))),
    },
    hole: {
        id: 'hole',
        preview: true,
        label: 'Hole',
        icon: 'hole',
        op: 'hole',
        needsPart: true,
        width: 320,
        fields: (ctx) => [
            { key: 'kind', label: 'Type', kind: 'select', options: HOLE_KINDS },
            { key: 'size', label: 'Size', kind: 'select', options: SIZE_OPTIONS, show: (v) => v.kind !== 'plain' },
            { key: 'diameter', label: 'Diameter', kind: 'number', unit: 'mm', min: 0, step: 0.1, show: (v) => v.kind === 'plain' },
            { key: 'fit', label: 'Fit', kind: 'select', options: opts(['normal', 'Normal'], ['close', 'Close']),
                show: (v) => ['clearance', 'counterbore', 'countersink', 'nutTrap'].includes(v.kind as string) },
            { key: 'face', label: 'Drill from', kind: 'select',
                options: (ctx.edit?.feature?.op === 'hole' && faceOf(ctx.edit.feature.direction) === 'other')
                    ? [...FACES, { value: 'other', label: 'Its own direction' }] : FACES },
            { key: 'dir', label: 'Direction', kind: 'vec', show: (v) => v.face === 'other' },
            { key: 'pos', label: 'Entry point', kind: 'vec', unit: 'mm', pickable: true },
            // A heat-set hole is as deep as its insert unless a depth is given: it has no Through all.
            { key: 'through', label: 'Through all', kind: 'check', show: (v) => v.kind !== 'heatset' },
            { key: 'depth', label: 'Depth', kind: 'number', unit: 'mm', min: 0, show: (v) => v.kind === 'heatset' || !v.through },
            ...repeatFields('rep'),
        ],
        defaults: (ctx) => {
            const { centre: c, half: [, hy] } = partBox(ctx.part);
            const values: Values = {
                kind: 'clearance', size: 'M3', diameter: '5', fit: 'normal', face: 'top', ...vecValues('dir', [0, -1, 0]),
                ...vecValues('pos', [c[0], c[1] + hy, c[2]]), through: true, depth: '10', ...repeatDefaults('rep', [10, 0, 0]),
            };
            const f = edited(ctx, 'hole');
            if (f) {
                const size = f.spec.size ?? 'M3';
                Object.assign(values, {
                    kind: f.spec.kind, size, diameter: fmt(f.spec.diameter ?? 5), fit: f.spec.fit ?? 'normal',
                    face: faceOf(f.direction), ...exactVec('dir', f.direction ?? [0, -1, 0]), ...vecValues('pos', f.position),
                    through: f.depth === undefined,
                    depth: fmt(f.depth ?? (f.spec.kind === 'heatset' ? insertDepth(size) : 10)), ...repeatValues('rep', f.repeat, [10, 0, 0]),
                });
            }
            return values;
        },
        onChange: (key, v, { part }) => {
            const { centre: c, half: h } = partBox(part);
            if (key === 'face' && v.face !== 'other') {
                const n = FACE_NORMALS[v.face as string];
                return vecValues('pos', [c[0] + n[0] * h[0], c[1] + n[1] * h[1], c[2] + n[2] * h[2]]);
            }
            if ((key === 'kind' || key === 'size') && v.kind === 'heatset') {
                return { depth: fmt(insertDepth(v.size as string)) };
            }
            if (key === 'repkind' && v.repkind === 'radial') {
                return { repcount: '6', pos0: fmt(Math.round(c[0] + h[0] * 0.6)) };
            }
        },
        apply: (v, ctx) => attempt(() => {
            const kind = v.kind as string;
            const spec: Record<string, unknown> = { kind };
            if (kind === 'plain') {
                spec.diameter = num(v, 'diameter', 'Diameter', { positive: true });
            } else {
                spec.size = v.size;
            }
            if (['clearance', 'counterbore', 'countersink', 'nutTrap'].includes(kind)) {
                spec.fit = v.fit;
            }
            // A direction that is along no axis (a hole Jarvis drilled at an angle) is kept as it is.
            const direction = v.face === 'other' ? vec(v, 'dir', 'Direction') : FACE_NORMALS[v.face as string].map((c) => -c);
            if (!(Math.hypot(...direction) > 1e-9)) {
                throw new Error('Direction must not be zero.');
            }
            const repeat = readRepeat(v, 'rep');
            const label = kind === 'plain' ? `Ø${fmt(spec.diameter as number)} hole` : `${v.size} ${HOLE_KINDS.find((o) => o.value === kind)!.label.toLowerCase()} hole`;
            return saveFeature(ctx, {
                op: 'hole',
                name: `${label[0].toUpperCase()}${label.slice(1)}${repeat ? ` ×${repeat.count}` : ''}`,
                spec,
                position: vec(v, 'pos', 'Entry'),
                direction,
                ...(v.through && kind !== 'heatset' ? {} : { depth: num(v, 'depth', 'Depth', { positive: true }) }),
                ...(repeat ? { repeat } : {}),
            });
        }),
    },
    pocket: {
        id: 'pocket',
        preview: true,
        label: 'Cut pocket',
        icon: 'pocket',
        op: 'cut',
        hint: 'box or cylinder cut from the top',
        needsPart: true,
        width: 300,
        fields: () => [
            { key: 'shape', label: 'Shape', kind: 'select', options: opts(['box', 'Rectangular'], ['cylinder', 'Round']) },
            { key: 'sx', label: 'Width X', kind: 'number', unit: 'mm', min: 0, show: (v) => v.shape === 'box' },
            { key: 'sz', label: 'Length Z', kind: 'number', unit: 'mm', min: 0, show: (v) => v.shape === 'box' },
            { key: 'dia', label: 'Diameter', kind: 'number', unit: 'mm', min: 0, show: (v) => v.shape === 'cylinder' },
            { key: 'depth', label: 'Depth', kind: 'number', unit: 'mm', min: 0 },
            { key: 'r', label: 'Corner round', kind: 'number', unit: 'mm', min: 0, show: (v) => v.shape === 'box' },
            { key: 'pos', label: 'Top centre', kind: 'vec', unit: 'mm', pickable: true },
        ],
        defaults: (ctx) => {
            const [hx, hy, hz] = half(ctx.part);
            const values: Values = {
                shape: 'box', sx: fmt(Math.max(1, Math.round(hx))), sz: fmt(Math.max(1, Math.round(hz))),
                dia: fmt(Math.max(1, Math.round(Math.min(hx, hz)))), depth: fmt(Math.max(1, Math.round(hy / 2))), r: '0',
                ...vecValues('pos', [0, hy, 0]),
            };
            const f = edited(ctx, 'cut');
            if (f && (f.shape.kind === 'box' || f.shape.kind === 'cylinder')) {
                const height = f.shape.kind === 'box' ? f.shape.size[1] : f.shape.height;
                const depth = height - 0.5;
                const [x, y, z] = f.position ?? [0, 0, 0];
                Object.assign(values, { shape: f.shape.kind, depth: fmt(depth), ...vecValues('pos', [x, y + depth / 2 - 0.25, z]) });
                if (f.shape.kind === 'box') {
                    Object.assign(values, { sx: fmt(f.shape.size[0]), sz: fmt(f.shape.size[2]), r: fmt(f.shape.radius ?? 0) });
                } else {
                    values.dia = fmt(f.shape.radius * 2);
                }
            }
            return values;
        },
        apply: (v, ctx) => attempt(() => {
            const depth = num(v, 'depth', 'Depth', { positive: true });
            const [x, top, z] = vec(v, 'pos', 'Top centre');
            // 0.5 mm above the surface so the cut leaves no skin.
            const height = depth + 0.5;
            const position: Vec3 = [x, top - depth / 2 + 0.25, z];
            if (v.shape === 'box') {
                const sx = num(v, 'sx', 'Width', { positive: true });
                const sz = num(v, 'sz', 'Length', { positive: true });
                return saveFeature(ctx, {
                    op: 'cut',
                    name: `Pocket ${fmt(sx)}×${fmt(sz)}×${fmt(depth)} mm`,
                    shape: { kind: 'box', size: [sx, height, sz], radius: num(v, 'r', 'Corner round', { min: 0 }) },
                    position,
                });
            }
            const d = num(v, 'dia', 'Diameter', { positive: true });
            return saveFeature(ctx, {
                op: 'cut',
                name: `Round pocket Ø${fmt(d)}×${fmt(depth)} mm`,
                shape: { kind: 'cylinder', radius: d / 2, height, bevel: 0 },
                position,
            });
        }),
    },
    mirror: mirrorTool,
    thread: {
        id: 'thread',
        preview: true,
        label: 'Thread',
        icon: 'thread',
        op: 'thread',
        hint: 'a modelled thread on a shaft or in a hole: cut or extruded',
        needsPart: true,
        width: 310,
        fields: (ctx) => [
            { key: 'start', label: 'Start at', kind: 'select', section: 'Thread location',
                options: opts(['edge', 'Circular edges (picked)'], ['point', 'Point on a +Y axis']) },
            // Several holes or shafts get the same thread in one step, each from its own edge.
            { key: 'edges', label: 'Circular edges', kind: 'pick', entities: ['edge'], multi: true, section: 'Thread location',
                show: (v) => v.start === 'edge' },
            { key: 'pos', label: 'Start point', kind: 'vec', unit: 'mm', section: 'Thread location', show: (v) => v.start === 'point' },
            { key: 'offset', label: 'Offset', kind: 'number', unit: 'mm', section: 'Thread location', show: (v) => v.start === 'edge' },
            { key: 'startAngle', label: 'Start angle', kind: 'number', unit: 'deg', section: 'Thread location' },
            { key: 'end', label: 'End condition', kind: 'select', options: opts(['blind', 'Blind'], ['revolutions', 'Revolutions']), section: 'End condition' },
            { key: 'length', label: 'Depth', kind: 'number', unit: 'mm', min: 0, section: 'End condition', show: (v) => v.end !== 'revolutions' },
            { key: 'revolutions', label: 'Revolutions', kind: 'number', min: 0, section: 'End condition', show: (v) => v.end === 'revolutions' },
            { key: 'second', label: 'Second direction', kind: 'check', section: 'Direction 2', show: (v) => v.start === 'edge' },
            { key: 'length2', label: 'Depth', kind: 'number', unit: 'mm', min: 0, section: 'Direction 2',
                show: (v) => v.start === 'edge' && !!v.second },
            { key: 'kind', label: 'Type', kind: 'select', options: opts(['external', 'External (shaft)'], ['internal', 'Internal (hole)']), section: 'Specification' },
            { key: 'size', label: 'Size', kind: 'select', options: [{ value: 'custom', label: 'Custom' }, ...SIZE_OPTIONS], section: 'Specification' },
            { key: 'override', label: 'Override diameter', kind: 'check', section: 'Specification', show: (v) => v.start === 'edge' },
            { key: 'diameter', label: 'Diameter', kind: 'number', unit: 'mm', min: 0, step: 0.1, section: 'Specification',
                show: (v) => v.start !== 'edge' || !!v.override },
            { key: 'pitch', label: 'Pitch', kind: 'number', unit: 'mm', min: 0, step: 0.05, section: 'Specification' },
            // Cut thread only removes material (hole at tap size, shaft at the major diameter); Extrude thread adds
            // the ridges (hole at the major diameter, shaft at the root). Automatic picks one per edge by its size, so a
            // full-size hole gets ridges instead of an error.
            { key: 'method', label: 'Thread method', kind: 'select', section: 'Specification', show: (v) => v.start === 'edge',
                options: opts(['auto', 'Automatic (by the size of each hole or shaft)'], ['cut', 'Cut thread'], ['extrude', 'Extrude thread']) },
            { key: 'hand', label: 'Hand', kind: 'select', options: opts(['right', 'Right-hand'], ['left', 'Left-hand']), section: 'Thread options' },
            { key: 'starts', label: 'Starts', kind: 'number', min: 1, max: 8, step: 1, section: 'Thread options' },
            { key: 'trimStart', label: 'Trim with start face', kind: 'check', section: 'Thread options' },
            { key: 'trimEnd', label: 'Trim with end face', kind: 'check', section: 'Thread options' },
        ],
        defaults: (ctx) => {
            const f = edited(ctx, 'thread');
            if (f) {
                const preset = THREAD_SIZES.find((s) => {
                    const t = threadData(s);
                    return f.diameter !== undefined && Math.abs(t.major - f.diameter) < 1e-6 && Math.abs(t.pitch - f.pitch) < 1e-6;
                });
                return {
                    start: f.at ? 'edge' : 'point', edges: itemsOf(f.at ? [f.at, ...(f.alsoAt ?? [])] : [], undefined),
                    ...vecValues('pos', f.position ?? [0, 0, 0]), offset: fmt(f.offset ?? 0), startAngle: fmt(f.startAngle ?? 0),
                    end: f.revolutions !== undefined ? 'revolutions' : 'blind', length: fmt(f.length ?? 10), revolutions: fmt(f.revolutions ?? 8),
                    kind: f.kind, size: preset ?? 'custom', override: !!f.at && f.diameter !== undefined, diameter: fmt(f.diameter ?? 8),
                    pitch: fmt(f.pitch), hand: f.leftHanded ? 'left' : 'right', starts: String(f.starts ?? 1),
                    second: f.length2 !== undefined, length2: fmt(f.length2 ?? 5),
                    method: f.method ?? 'auto', trimStart: f.trimStart ?? true, trimEnd: f.trimEnd ?? true,
                };
            }
            const { centre: c, half: [, hy] } = partBox(ctx.part);
            return {
                start: 'edge', edges: [], ...vecValues('pos', [c[0], c[1] - hy, c[2]]), offset: '0',
                startAngle: '0', end: 'blind', length: '10', revolutions: '8', kind: 'external', size: 'M8', override: false,
                diameter: '8', pitch: '1.25', hand: 'right', starts: '1', second: false, length2: '5',
                method: 'auto', trimStart: true, trimEnd: true,
            };
        },
        onChange: (key, v) => {
            if (key === 'size' && v.size !== 'custom') {
                const t = threadData(v.size as ThreadSize);
                return { diameter: fmt(t.major), pitch: fmt(t.pitch) };
            }
        },
        top: (api) => (
            <p className="tb-note">
                {api.values.start !== 'edge' ? 'The thread runs up +Y from the start point, as a rod or bore of its own.'
                    : 'Click the circular edge at the end of each shaft or hole to thread: each gets the same thread, from its own edge.'}
            </p>
        ),
        apply: (v, ctx) => attempt(() => {
            const pitch = num(v, 'pitch', 'Pitch', { positive: true });
            const onEdge = v.start === 'edge';
            const edges = pickItems(v.edges).filter((i) => i.kind === 'edge').map((i) => [...i.at] as Vec3);
            if (onEdge && edges.length === 0) {
                throw new Error('Click the circular edge where the thread starts.');
            }
            const diameter = !onEdge || v.override ? num(v, 'diameter', 'Diameter', { positive: true }) : undefined;
            const revolutions = v.end === 'revolutions' ? num(v, 'revolutions', 'Revolutions', { positive: true }) : undefined;
            const length = revolutions === undefined ? num(v, 'length', 'Depth', { positive: true }) : undefined;
            const starts = Math.round(num(v, 'starts', 'Starts', { min: 1 }));
            const startAngle = num(v, 'startAngle', 'Start angle');
            const offset = onEdge ? num(v, 'offset', 'Offset') : 0;
            const length2 = onEdge && v.second ? num(v, 'length2', 'Direction 2 depth', { positive: true }) : undefined;
            const size = v.size !== 'custom' ? String(v.size) : diameter !== undefined ? `Ø${fmt(diameter)}` : '';
            const feature: Record<string, unknown> = {
                op: 'thread',
                name: `${v.kind === 'external' ? 'External' : 'Internal'} thread ${size}${size ? '×' : 'P'}${fmt(pitch)}`,
                kind: v.kind,
                pitch,
                ...(diameter !== undefined ? { diameter } : {}),
                ...(onEdge ? { at: edges[0], ...(edges.length > 1 ? { alsoAt: edges.slice(1) } : {}) } : { position: vec(v, 'pos', 'Start') }),
                ...(revolutions !== undefined ? { revolutions } : { length }),
                ...(offset ? { offset } : {}),
                ...(length2 !== undefined ? { length2 } : {}),
                ...(startAngle ? { startAngle } : {}),
                ...(v.hand === 'left' ? { leftHanded: true } : {}),
                ...(starts > 1 ? { starts } : {}),
                ...(onEdge && (v.method === 'cut' || v.method === 'extrude') ? { method: v.method } : {}),
                ...(v.trimStart ? {} : { trimStart: false }),
                ...(v.trimEnd ? {} : { trimEnd: false }),
            };
            if (ctx.edit?.feature) {
                // An update merges fields: what the form left out is cleared explicitly.
                Object.assign(feature, {
                    diameter: diameter ?? null, at: onEdge ? feature.at : null, alsoAt: feature.alsoAt ?? null,
                    position: onEdge ? null : feature.position,
                    revolutions: revolutions ?? null, length: length ?? null, offset, startAngle, leftHanded: v.hand === 'left', starts,
                    length2: length2 ?? null, method: feature.method ?? null, trimStart: v.trimStart ? null : false,
                    trimEnd: v.trimEnd ? null : false,
                });
            }
            return saveFeature(ctx, feature);
        }),
    },
};

export const solidTools: ToolDef[] = [
    sketchOpTool('extrude'),
    sketchOpTool('cut'),
    sketchOpTool('revolve'),
    sweepTool,
    loftTool,
    featureTools.mirror,
    featureTools.shell,
    featureTools.fillet,
    featureTools.chamfer,
    featureTools.draft,
    featureTools.hole,
    featureTools.pocket,
    featureTools.thread,
    combineTool,
    splitTool,
];
