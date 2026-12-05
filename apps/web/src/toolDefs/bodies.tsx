// Part tools: component pattern, move, rotate, duplicate, mirror copy and delete, and the material form.

import type { Feature, Material, Part, Vec3 } from '@jarvis/core';
import { runTool, select, useStudio } from '../state';
import { designCopy } from '../partCopy';
import { HeldNote } from '../mates/HeldNote';
import { placeMated } from '../mates/mateAnalysis';
import { repeatFields, repeatValues, readRepeat } from './features';
import { fmt, num, vec, vecValues, opts, attempt, half, fullPart, PLA_GREY, addPart } from './helpers';
import type { ToolDef } from './types';

// ---- Pattern, transform, material ---------------------------------------------------------------------

/** Assembly: copies of the whole part (SolidWorks component pattern). Feature patterns are in patternToolDefs.tsx. */
export const patternTool: ToolDef = {
    id: 'pattern',
    preview: true,
    label: 'Component pattern',
    icon: 'pattern',
    hint: 'copies of the whole part in the assembly',
    needsPart: true,
    width: 300,
    panel: true,
    fields: () => repeatFields('rep').map((f) => (f.key === 'repkind'
        ? { ...f, options: f.options!.filter((o) => o.value !== 'none') } : f)),
    defaults: ({ part }) => {
        const r = part?.repeat;
        return repeatValues('rep', r ?? { kind: 'linear', count: 3, step: [2 * half(part)[0] + 5, 0, 0] }, [2 * half(part)[0] + 5, 0, 0]);
    },
    apply: (v, { part }) => attempt(async () => {
        if (!part) {
            throw new Error('Select a part first.');
        }
        return runTool('parts_update', { updates: [{ id: part.id, repeat: readRepeat(v, 'rep') }] });
    }),
};

function copyOf(part: Part, patch: Partial<Part>): Record<string, unknown> {
    return designCopy(part, patch, useStudio.getState().history?.parts ?? []);
}

export const transformTools: ToolDef[] = [
    {
        id: 'move',
        preview: true,
        label: 'Move',
        icon: 'move',
        hint: 'absolute position of the part centre',
        needsPart: true,
        width: 300,
        fields: () => [
            { key: 'pos', label: 'Position', kind: 'vec', unit: 'mm' },
            { key: 'step', label: 'Nudge step', kind: 'number', unit: 'mm', min: 0 },
        ],
        defaults: ({ part }) => ({ ...vecValues('pos', part?.position ?? [0, 0, 0]), step: '10' }),
        // With mates the part goes as far as they let it, the parts mated to it following (mates/mateAnalysis.ts).
        apply: (v, { part }) => attempt(async () => placeMated(part!.id, { position: vec(v, 'pos', 'Position') })),
        extra: (api, { part }) => (
            <>
                {part && <HeldNote partId={part.id} />}
                <div className="tb-nudges">
                    {[0, 1, 2].map((axis) => (
                        <span key={axis} className={`tb-nudge axis-${'xyz'[axis]}`}>
                            {[-1, 1].map((sign) => (
                                <button
                                    key={sign}
                                    type="button"
                                    onClick={() => api.run(() => attempt(async () => {
                                        const position = vec(api.values, 'pos', 'Position');
                                        position[axis] += sign * num(api.values, 'step', 'Nudge step', { positive: true });
                                        api.set(vecValues('pos', position));
                                        return placeMated(part!.id, { position });
                                    }), false)}
                                >
                                    {sign < 0 ? '−' : '+'}{'XYZ'[axis]}
                                </button>
                            ))}
                        </span>
                    ))}
                </div>
            </>
        ),
    },
    {
        id: 'rotate',
        preview: true,
        label: 'Rotate',
        icon: 'rotate',
        hint: 'Euler XYZ',
        needsPart: true,
        width: 300,
        fields: () => [{ key: 'rot', label: 'Rotation', kind: 'vec', unit: 'deg' }],
        defaults: ({ part }) => vecValues('rot', part?.rotation ?? [0, 0, 0]),
        apply: (v, { part }) => attempt(async () => placeMated(part!.id, { rotation: vec(v, 'rot', 'Rotation') })),
        extra: (api, { part }) => (
            <>
                {part && <HeldNote partId={part.id} />}
                <div className="tb-nudges">
                    {[0, 1, 2].map((axis) => (
                        <span key={axis} className={`tb-nudge axis-${'xyz'[axis]}`}>
                            {[-90, 90].map((d) => (
                                <button
                                    key={d}
                                    type="button"
                                    onClick={() => {
                                        const key = `rot${axis}`;
                                        const current = Number(api.values[key]) || 0;
                                        api.set({ [key]: fmt((((current + d) % 360) + 540) % 360 - 180) });
                                    }}
                                >
                                    {d < 0 ? '−' : '+'}90° {'XYZ'[axis]}
                                </button>
                            ))}
                        </span>
                    ))}
                </div>
            </>
        ),
    },
    {
        id: 'duplicate',
        preview: true,
        label: 'Duplicate',
        icon: 'duplicate',
        needsPart: true,
        width: 300,
        fields: () => [{ key: 'off', label: 'Offset', kind: 'vec', unit: 'mm' }],
        defaults: ({ part }) => vecValues('off', [2 * half(part)[0] + 10, 0, 0]),
        applyLabel: 'Duplicate',
        apply: (v, { part }) => attempt(async () => {
            const full = fullPart(part!.id) ?? part!;
            const off = vec(v, 'off', 'Offset');
            return addPart(copyOf(full, {
                name: `${full.name} copy`,
                position: full.position.map((c, i) => c + off[i]) as Vec3,
            }));
        }),
    },
    {
        id: 'mirror-copy',
        preview: true,
        label: 'Mirror copy',
        icon: 'mirror',
        hint: 'a mirrored copy across a world plane',
        needsPart: true,
        fields: () => [
            { key: 'plane', label: 'Plane', kind: 'select', options: opts(['YZ', 'YZ (flip X)'], ['XY', 'XY (flip Z)']) },
            { key: 'copy', label: 'Keep original', kind: 'check' },
        ],
        defaults: () => ({ plane: 'YZ', copy: true }),
        applyLabel: 'Mirror',
        apply: (v, { part }) => attempt(async () => {
            const full = fullPart(part!.id) ?? part!;
            const [x, y, z] = full.position;
            const [rx, ry, rz] = full.rotation;
            // The placement is reflected (M·R·M); the solid itself gets a mirror feature so its shape flips too.
            const patch = v.plane === 'YZ'
                ? { position: [-x, y, z] as Vec3, rotation: [rx, -ry, -rz] as Vec3 }
                : { position: [x, y, -z] as Vec3, rotation: [-rx, -ry, rz] as Vec3 };
            const flip = { id: 'mirror-image', op: 'mirror', name: `Mirror image (${v.plane})`, plane: v.plane, keepOriginal: false };
            if (v.copy) {
                const design = copyOf(full, {});
                const features = [...((design.features as Feature[] | undefined) ?? []), flip];
                return addPart({ ...design, ...patch, name: `${full.name} mirrored`, features });
            }
            if (full.instanceOf) {
                // An instance shares its source's design, so its own shape cannot be flipped on its own.
                throw new Error(`${full.name} is an instance of another part: turn on Keep original to make a mirrored copy.`);
            }
            return runTool('parts_update', { updates: [{ id: full.id, ...patch, features: [...(full.features ?? []), flip] }] });
        }),
    },
    {
        id: 'delete',
        label: 'Delete',
        icon: 'delete',
        shortcut: 'Del',
        needsPart: true,
        danger: true,
        applyLabel: 'Delete',
        top: (_, { part }) => <p className="tb-note">Delete <b>{part?.name}</b>? Undo brings it back.</p>,
        apply: (_, { part }) => attempt(async () => {
            const result = await runTool('parts_remove', { ids: [part!.id] });
            if (!result.isError) {
                select(null);
            }
            return result;
        }),
    },
];

export const MATERIAL_PRESETS: { name: string; material: Required<Pick<Material, 'name' | 'density' | 'color' | 'metalness' | 'roughness'>> & { clearcoat: number; transmission: number } }[] = [
    { name: 'PLA matte', material: { name: 'PLA', density: 1.24, color: '#b8bcc4', metalness: 0, roughness: 0.7, clearcoat: 0, transmission: 0 } },
    { name: 'PETG gloss', material: { name: 'PETG', density: 1.27, color: '#3a7bd5', metalness: 0, roughness: 0.22, clearcoat: 0.6, transmission: 0 } },
    { name: 'TPU rubber', material: { name: 'TPU', density: 1.21, color: '#2b2e33', metalness: 0, roughness: 0.92, clearcoat: 0, transmission: 0 } },
    { name: 'Aluminium anodised', material: { name: 'Aluminium', density: 2.7, color: '#8d97a5', metalness: 0.85, roughness: 0.38, clearcoat: 0.2, transmission: 0 } },
    { name: 'Stainless steel', material: { name: 'Stainless steel', density: 7.9, color: '#c4c8cd', metalness: 1, roughness: 0.26, clearcoat: 0, transmission: 0 } },
    { name: 'Brass', material: { name: 'Brass', density: 8.5, color: '#c9a24a', metalness: 1, roughness: 0.3, clearcoat: 0, transmission: 0 } },
    { name: 'Clear acrylic', material: { name: 'Acrylic', density: 1.18, color: '#e9f3ff', metalness: 0, roughness: 0.04, clearcoat: 0.8, transmission: 0.92 } },
];

export const materialTool: ToolDef = {
    id: 'material',
    preview: true,
    label: 'Material',
    icon: 'material',
    needsPart: true,
    width: 300,
    fields: () => [
        { key: 'name', label: 'Material', kind: 'text' },
        { key: 'density', label: 'Density (g/cm³)', kind: 'number', min: 0.01, step: 0.01 },
        { key: 'color', label: 'Colour', kind: 'color' },
        { key: 'metalness', label: 'Metalness', kind: 'range', min: 0, max: 1, step: 0.01 },
        { key: 'roughness', label: 'Roughness', kind: 'range', min: 0, max: 1, step: 0.01 },
        { key: 'clearcoat', label: 'Clear coat', kind: 'range', min: 0, max: 1, step: 0.01 },
        { key: 'transmission', label: 'Transmission', kind: 'range', min: 0, max: 1, step: 0.01 },
    ],
    defaults: ({ part }) => {
        const m = part?.material ?? PLA_GREY;
        return {
            name: m.name ?? '',
            density: fmt(m.density ?? 1.24),
            color: m.color.length === 7 ? m.color : '#b8bcc4',
            metalness: fmt(m.metalness),
            roughness: fmt(m.roughness),
            clearcoat: fmt(m.clearcoat ?? (m.metalness > 0.5 ? 0.3 : 0)),
            transmission: fmt(m.transmission ?? 0),
        };
    },
    top: (api) => (
        <div className="tb-presets">
            {MATERIAL_PRESETS.map(({ name, material }) => (
                <button
                    key={name}
                    type="button"
                    title={name}
                    onClick={() => api.set({
                        name: material.name, density: fmt(material.density),
                        color: material.color, metalness: fmt(material.metalness), roughness: fmt(material.roughness),
                        clearcoat: fmt(material.clearcoat), transmission: fmt(material.transmission),
                    })}
                >
                    <span className="swatch" style={{ background: material.color }} />
                    {name}
                </button>
            ))}
        </div>
    ),
    apply: (v, { part }) => attempt(async () => {
        const transmission = num(v, 'transmission', 'Transmission');
        return runTool('parts_update', {
            updates: [{
                id: part!.id,
                material: {
                    ...(String(v.name ?? '').trim() ? { name: String(v.name).trim() } : {}),
                    density: num(v, 'density', 'Density'),
                    color: v.color,
                    metalness: num(v, 'metalness', 'Metalness'),
                    roughness: num(v, 'roughness', 'Roughness'),
                    clearcoat: num(v, 'clearcoat', 'Clear coat'),
                    transmission,
                    // Clear parts keep their full opacity; transmission does the see-through.
                    ...(transmission > 0 ? { opacity: 1 } : {}),
                },
            }],
        });
    }),
};
