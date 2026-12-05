// The Section view form (SolidWorks Section View, planar method): up to three planes, each from the Front, Top or
// Right plane or a picked flat face, with offset, X and Y rotation and reverse; a cap in the part's colour or another.
// The section is drawn as the values change and stays on when the form closes; the toolbar button turns it off.

import { useEffect, useState } from 'react';
import { Matrix4, Vector3 } from 'three';
import { copyMatrix, measureMesh } from './evaluateToolDefs';
import { analyseFace } from './measure';
import { meshByKey } from './meshes';
import type { P3 } from './picking';
import { MAX_SECTION_PLANES, sectionOff, setSection, useSection, type SectionBase, type SectionPlaneSpec } from './section';
import { useStudio } from './state';
import type { Field, ToolDef, Values } from './toolDefs';

const BASES = [
    { value: 'front', label: 'Front plane' },
    { value: 'top', label: 'Top plane' },
    { value: 'right', label: 'Right plane' },
    { value: 'face', label: 'A picked flat face' },
];

/** The first flat face picked, as a world point and outward normal (the copy and placement it was picked on). */
export async function pickedFacePlane(): Promise<{ point: P3; normal: P3 } | null> {
    const s = useStudio.getState();
    const pick = s.picked.find((p) => p.kind === 'face');
    const part = pick && s.project?.parts.find((p) => p.id === pick.partId);
    const key = pick && s.meshes.keys[pick.partId];
    if (!pick || !part || !key) {
        return null;
    }
    const kernel = await meshByKey(key);
    if (!kernel) {
        return null;
    }
    const face = analyseFace(measureMesh(kernel), pick.index);
    if (!face.planar || !face.normal) {
        return null;
    }
    const m = copyMatrix(part, pick.copy ?? 0, s.workspace === 'assembly');
    if (!m) {
        return { point: face.centroid, normal: face.normal };
    }
    const matrix = new Matrix4().fromArray(m);
    const point = new Vector3(...face.centroid).applyMatrix4(matrix).toArray() as P3;
    const normal = new Vector3(...face.normal).transformDirection(matrix).toArray() as P3;
    return { point, normal };
}

const on = (v: Values, i: number): boolean => i === 0 || (v[`on${i}`] === true && on(v, i - 1));

/** The planes the values describe; `faces` holds the face captured for each plane set to a picked face. */
export function sectionPlanes(v: Values, faces: ({ point: P3; normal: P3 } | null)[]): SectionPlaneSpec[] {
    const out: SectionPlaneSpec[] = [];
    for (let i = 0; i < MAX_SECTION_PLANES && on(v, i); i++) {
        const base = (BASES.find((b) => b.value === v[`base${i}`])?.value ?? 'front') as SectionBase;
        const face = faces[i];
        if (base === 'face' && !face) {
            continue;
        }
        const n = (key: string) => (Number.isFinite(Number(v[`${key}${i}`])) ? Number(v[`${key}${i}`]) : 0);
        out.push({
            base, ...(base === 'face' && face ? { face } : {}), offset: n('offset'), rotateX: n('rotX'), rotateY: n('rotY'),
            reverse: v[`reverse${i}`] === true,
        });
    }
    return out;
}

function SectionSync({ values }: { values: Values }) {
    const [faces, setFaces] = useState<({ point: P3; normal: P3 } | null)[]>([null, null, null]);
    const picked = useStudio((s) => s.picked);
    const bases = [0, 1, 2].map((i) => String(values[`base${i}`] ?? 'front')).join(',');
    // A plane set to a picked face takes the face picked when it is chosen, and again when another is picked.
    useEffect(() => {
        let live = true;
        void pickedFacePlane().then((face) => {
            if (live && face) {
                setFaces((now) => now.map((old, i) => (values[`base${i}`] === 'face' && on(values, i) ? face : old)));
            }
        });
        return () => {
            live = false;
        };
    }, [bases, picked]);
    const planes = sectionPlanes(values, faces);
    const key = JSON.stringify([planes, values.cap, values.keepColor, values.capColor]);
    useEffect(() => {
        setSection({
            active: planes.length > 0, planes, cap: values.cap !== false,
            capColor: values.keepColor === false ? String(values.capColor ?? '#c94b4b') : null,
        });
    }, [key]);
    const waiting = [0, 1, 2].some((i) => on(values, i) && values[`base${i}`] === 'face' && !faces[i]);
    return (
        <p className="tb-note">
            {waiting
                ? 'Pick a flat face in the view for the plane set to a picked face.'
                : 'The model is cut in the view only. The section stays on when this closes; the toolbar button turns it off.'}
        </p>
    );
}

function planeFields(i: number): Field[] {
    const section = `Section ${i + 1}`;
    const shown = (v: Values) => on(v, i);
    return [
        ...(i > 0 ? [{ key: `on${i}`, label: `Section ${i + 1}`, kind: 'check', section, show: (v: Values) => on(v, i - 1) } as Field] : []),
        { key: `base${i}`, label: 'Plane', kind: 'select', section, options: BASES, show: shown },
        { key: `offset${i}`, label: 'Offset', kind: 'number', unit: 'mm', step: 1, section, show: shown },
        { key: `rotX${i}`, label: 'X rotation', kind: 'number', unit: '°', step: 5, min: -180, max: 180, section, show: shown },
        { key: `rotY${i}`, label: 'Y rotation', kind: 'number', unit: '°', step: 5, min: -180, max: 180, section, show: shown },
        { key: `reverse${i}`, label: 'Reverse section direction', kind: 'check', section, show: shown },
    ];
}

/** The form's values for the section now shown, so the form opens with what is on screen. */
function currentValues(): Values {
    const s = useSection.getState();
    const v: Values = { cap: s.cap, keepColor: s.capColor === null, capColor: s.capColor ?? '#c94b4b' };
    for (let i = 0; i < MAX_SECTION_PLANES; i++) {
        const p = s.planes[i];
        v[`base${i}`] = p?.base ?? (['front', 'top', 'right'][i]);
        v[`offset${i}`] = String(p?.offset ?? 0);
        v[`rotX${i}`] = String(p?.rotateX ?? 0);
        v[`rotY${i}`] = String(p?.rotateY ?? 0);
        v[`reverse${i}`] = p?.reverse ?? false;
        if (i > 0) {
            v[`on${i}`] = !!p;
        }
    }
    return v;
}

export const sectionTool: ToolDef = {
    id: 'section',
    label: 'Section view',
    icon: 'section',
    hint: 'cut the model open with up to three planes, in the view only; click again to turn it off',
    noApply: true,
    panel: true,
    keepOnSelect: true,
    width: 320,
    instant: () => sectionOff(),
    popupIf: () => !useSection.getState().active,
    active: () => useSection.getState().active,
    fields: () => [
        ...planeFields(0), ...planeFields(1), ...planeFields(2),
        { key: 'cap', label: 'Show section cap', kind: 'check', section: 'Section options' },
        { key: 'keepColor', label: 'Cap in the part\'s colour', kind: 'check', section: 'Section options', show: (v) => v.cap !== false },
        { key: 'capColor', label: 'Cap colour', kind: 'color', section: 'Section options', show: (v) => v.cap !== false && v.keepColor === false },
    ],
    defaults: currentValues,
    top: (api) => <SectionSync values={api.values} />,
};
