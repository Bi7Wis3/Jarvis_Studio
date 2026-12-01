// Tools that create parts (base shapes and fasteners) and edit them again.

import { THREAD_SIZES, type FastenerType, type Shape, type ThreadSize } from '@jarvis/core';
import { STANDARD_LENGTHS } from '@jarvis/core/fasteners';
import { runTool } from '../state';
import { BOX_DEFAULTS, boxShape, boxValues, CYLINDER_DEFAULTS, cylinderShape, cylinderValues } from '../primitiveForm';
import { fmt, num, opts, attempt, fullPart, PLA_GREY, STEEL, BRASS, addPart } from './helpers';
import type { Values, Field, ToolDef, Ctx } from './types';
import { ScriptCode } from '../ScriptCode';

// ---- Create (and edit base bodies) ---------------------------------------------------------------------

const placeFields: Field[] = [
    { key: 'x', label: 'Position X', kind: 'number', unit: 'mm' },
    { key: 'z', label: 'Position Z', kind: 'number', unit: 'mm' },
    { key: 'y', label: 'Bottom at Y', kind: 'number', unit: 'mm' },
];
const placeDefaults: Values = { x: '0', z: '0', y: '0' };

function createTool(id: Shape['kind'], label: string, fields: Field[], defaults: Values,
    fromShape: (shape: Shape) => Values | null, build: (v: Values) => { shape: Shape; halfHeight: number }): ToolDef {
    return {
        id,
        label,
        icon: id,
        hint: 'placed on the ground',
        shapes: [id],
        preview: true,
        fields: (ctx) => (ctx.edit ? fields : [{ key: 'name', label: 'Name', kind: 'text' }, ...fields, ...placeFields]),
        defaults: (ctx) => {
            const base = ctx.edit && !ctx.edit.feature ? fullPart(ctx.edit.partId)?.shape : null;
            return { name: label, ...defaults, ...placeDefaults, ...(base?.kind === id ? fromShape(base) ?? {} : {}) };
        },
        applyLabel: 'Create',
        apply: (v, ctx) => attempt(async () => {
            const { shape, halfHeight } = build(v);
            if (ctx.edit) {
                return runTool('parts_update', { updates: [{ id: ctx.edit.partId, shape }] });
            }
            const name = typeof v.name === 'string' && v.name.trim() ? v.name.trim() : label;
            return addPart({
                name,
                shape,
                position: [num(v, 'x', 'Position X'), num(v, 'y', 'Bottom Y') + halfHeight, num(v, 'z', 'Position Z')],
                rotation: [0, 0, 0],
                material: PLA_GREY,
            });
        }),
    };
}

const SCREWS: FastenerType[] = ['socketCap', 'buttonHead', 'countersunk', 'hexBolt'];
const FASTENER_TYPES = opts(
    ['socketCap', 'Socket cap screw (ISO 4762)'],
    ['buttonHead', 'Button head screw (ISO 7380)'],
    ['countersunk', 'Countersunk screw (ISO 10642)'],
    ['hexBolt', 'Hex bolt (ISO 4017)'],
    ['hexNut', 'Hex nut (ISO 4032)'],
    ['nylocNut', 'Nyloc nut (ISO 10511)'],
    ['squareNut', 'Square nut (DIN 562)'],
    ['washer', 'Washer (ISO 7089)'],
    ['heatsetInsert', 'Heat-set insert'],
);
const FASTENER_NAMES: Record<FastenerType, string> = {
    socketCap: 'socket cap screw',
    buttonHead: 'button head screw',
    countersunk: 'countersunk screw',
    hexBolt: 'hex bolt',
    hexNut: 'hex nut',
    nylocNut: 'nyloc nut',
    squareNut: 'square nut',
    washer: 'washer',
    heatsetInsert: 'heat-set insert',
};
export const SIZE_OPTIONS = THREAD_SIZES.map((s) => ({ value: s, label: s }));

function fastenerShape(v: Values): Shape {
    const type = v.type as FastenerType;
    const size = v.size as ThreadSize;
    return SCREWS.includes(type)
        ? { kind: 'fastener', type, size, length: Number(v.length), thread: v.thread as 'modelled' | 'plain' }
        : { kind: 'fastener', type, size };
}

export const fastener: ToolDef = {
    id: 'fastener',
    label: 'Fastener',
    icon: 'fastener',
    hint: 'ISO screws, nuts, washers and inserts',
    width: 300,
    shapes: ['fastener'],
    preview: true,
    fields: (ctx) => [
        { key: 'type', label: 'Type', kind: 'select', options: FASTENER_TYPES },
        { key: 'size', label: 'Thread', kind: 'select', options: SIZE_OPTIONS },
        {
            key: 'length',
            label: 'Length',
            kind: 'select',
            unit: 'mm',
            options: STANDARD_LENGTHS.map((l) => ({ value: String(l), label: String(l) })),
            show: (v) => SCREWS.includes(v.type as FastenerType),
        },
        { key: 'thread', label: 'Thread model', kind: 'select', options: opts(['modelled', 'Modelled helix'], ['plain', 'Plain shank']),
            show: (v) => SCREWS.includes(v.type as FastenerType) },
        ...(ctx.edit ? [] : placeFields),
    ],
    defaults: (ctx) => {
        const base = ctx.edit && !ctx.edit.feature ? fullPart(ctx.edit.partId)?.shape : null;
        const values: Values = { type: 'socketCap', size: 'M3', length: '10', thread: 'modelled', ...placeDefaults };
        if (base?.kind === 'fastener') {
            Object.assign(values, { type: base.type, size: base.size, length: String(base.length ?? 10), thread: base.thread ?? 'modelled' });
        }
        return values;
    },
    applyLabel: 'Create',
    apply: (v, ctx) => attempt(async () => {
        const shape = fastenerShape(v);
        if (ctx.edit) {
            return runTool('parts_update', { updates: [{ id: ctx.edit.partId, shape }] });
        }
        const type = v.type as FastenerType;
        const screw = SCREWS.includes(type);
        const length = Number(v.length);
        // Screws hang from the underside of the head, so standing upright the head sits `length` up.
        const y = num(v, 'y', 'Bottom Y') + (screw ? length : 0);
        return addPart({
            name: screw ? `${v.size}×${length} ${FASTENER_NAMES[type]}` : `${v.size} ${FASTENER_NAMES[type]}`,
            shape,
            position: [num(v, 'x', 'Position X'), y, num(v, 'z', 'Position Z')],
            rotation: [0, 0, 0],
            material: type === 'heatsetInsert' ? BRASS : STEEL,
        });
    }),
};

const scriptOf = (ctx: Ctx) => {
    const shape = ctx.edit && !ctx.edit.feature ? fullPart(ctx.edit.partId)?.shape : null;
    return shape?.kind === 'script' ? shape : null;
};

/** The dimensions and code a script form holds, as the shape's params and code. */
export function scriptEdit(v: Values): { params: Record<string, number>; code: string } {
    const params: Record<string, number> = {};
    for (const key of Object.keys(v)) {
        if (key.startsWith('p.')) {
            params[key.slice(2)] = num(v, key, key.slice(2));
        }
    }
    const code = typeof v.code === 'string' ? v.code : '';
    if (!code.trim()) {
        throw new Error('The code is empty.');
    }
    return { params, code };
}

/** Edits a body Jarvis wrote as code: its named dimensions, and the code itself. */
export const scriptTool: ToolDef = {
    id: 'script',
    label: 'Coded body',
    icon: 'sketch',
    shapes: ['script'],
    preview: true,
    fields: (ctx) => Object.keys(scriptOf(ctx)?.params ?? {})
        .map((name): Field => ({ key: `p.${name}`, label: name, kind: 'number', section: 'Dimensions' })),
    defaults: (ctx) => {
        const shape = scriptOf(ctx);
        return {
            code: shape?.code ?? '',
            ...Object.fromEntries(Object.entries(shape?.params ?? {}).map(([name, value]) => [`p.${name}`, String(value)])),
        };
    },
    applyLabel: 'OK',
    apply: (v, ctx) => attempt(async () => {
        const shape = scriptOf(ctx);
        if (!shape || !ctx.edit) {
            throw new Error('Open this form by editing a coded body in the tree.');
        }
        return runTool('parts_update', { updates: [{ id: ctx.edit.partId, shape: { ...shape, ...scriptEdit(v) } }] });
    }),
    extra: (api) => ScriptCode({ code: typeof api.values.code === 'string' ? api.values.code : '', set: (code) => api.set({ code }) }),
};

export const primitiveTools: ToolDef[] = [
    createTool('box', 'Box', [
        { key: 'w', label: 'Width X', kind: 'number', unit: 'mm', min: 0 },
        { key: 'h', label: 'Height Y', kind: 'number', unit: 'mm', min: 0 },
        { key: 'd', label: 'Depth Z', kind: 'number', unit: 'mm', min: 0 },
        { key: 'autoR', label: 'Automatic edge round', kind: 'check' },
        { key: 'r', label: 'Edge round', kind: 'number', unit: 'mm', min: 0, step: 0.5, show: (v) => !v.autoR },
    ], BOX_DEFAULTS,
    (s) => (s.kind === 'box' ? boxValues(s) : null),
    (v) => {
        const shape = boxShape(v);
        return { shape, halfHeight: shape.size[1] / 2 };
    }),
    createTool('cylinder', 'Cylinder', [
        { key: 'r', label: 'Radius', kind: 'number', unit: 'mm', min: 0 },
        { key: 'taper', label: 'Taper', kind: 'check' },
        { key: 'rt', label: 'Top radius', kind: 'number', unit: 'mm', min: 0, show: (v) => !!v.taper },
        { key: 'h', label: 'Height', kind: 'number', unit: 'mm', min: 0 },
        { key: 'autoBevel', label: 'Automatic edge bevel', kind: 'check' },
        { key: 'bevel', label: 'Edge bevel', kind: 'number', unit: 'mm', min: 0, step: 0.5, show: (v) => !v.autoBevel },
    ], CYLINDER_DEFAULTS,
    (s) => (s.kind === 'cylinder' ? cylinderValues(s) : null),
    (v) => {
        const shape = cylinderShape(v);
        return { shape, halfHeight: shape.height / 2 };
    }),
    createTool('sphere', 'Sphere', [
        { key: 'r', label: 'Radius', kind: 'number', unit: 'mm', min: 0 },
    ], { r: '15' },
    (s) => (s.kind === 'sphere' ? { r: fmt(s.radius) } : null),
    (v) => {
        const r = num(v, 'r', 'Radius', { positive: true });
        return { shape: { kind: 'sphere', radius: r }, halfHeight: r };
    }),
    createTool('cone', 'Cone', [
        { key: 'r', label: 'Base radius', kind: 'number', unit: 'mm', min: 0 },
        { key: 'h', label: 'Height', kind: 'number', unit: 'mm', min: 0 },
    ], { r: '15', h: '30' },
    (s) => (s.kind === 'cone' ? { r: fmt(s.radius), h: fmt(s.height) } : null),
    (v) => {
        const h = num(v, 'h', 'Height', { positive: true });
        return { shape: { kind: 'cone', radius: num(v, 'r', 'Radius', { positive: true }), height: h }, halfHeight: h / 2 };
    }),
    createTool('torus', 'Torus', [
        { key: 'r', label: 'Ring radius', kind: 'number', unit: 'mm', min: 0 },
        { key: 't', label: 'Tube radius', kind: 'number', unit: 'mm', min: 0 },
    ], { r: '20', t: '5' },
    (s) => (s.kind === 'torus' ? { r: fmt(s.radius), t: fmt(s.tube) } : null),
    (v) => {
        const t = num(v, 't', 'Tube radius', { positive: true });
        return { shape: { kind: 'torus', radius: num(v, 'r', 'Ring radius', { positive: true }), tube: t }, halfHeight: t };
    }),
    createTool('tube', 'Tube', [
        { key: 'ro', label: 'Outer radius', kind: 'number', unit: 'mm', min: 0 },
        { key: 'ri', label: 'Inner radius', kind: 'number', unit: 'mm', min: 0 },
        { key: 'h', label: 'Height', kind: 'number', unit: 'mm', min: 0 },
    ], { ro: '15', ri: '12', h: '30' },
    (s) => (s.kind === 'tube' ? { ro: fmt(s.outerRadius), ri: fmt(s.innerRadius), h: fmt(s.height) } : null),
    (v) => {
        const ro = num(v, 'ro', 'Outer radius', { positive: true });
        const ri = num(v, 'ri', 'Inner radius', { positive: true });
        if (ri >= ro) {
            throw new Error('The inner radius must be smaller than the outer radius.');
        }
        const h = num(v, 'h', 'Height', { positive: true });
        return { shape: { kind: 'tube', outerRadius: ro, innerRadius: ri, height: h }, halfHeight: h / 2 };
    }),
];
