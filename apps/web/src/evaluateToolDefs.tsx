// Evaluate tools (measure, mass properties, ...), kept apart from toolDefs.tsx. The Inspect group of the part and
// assembly toolbars includes them after Check. Neither changes the model.

import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { instanceTransforms } from '@jarvis/core/geometry';
import type { Part } from '@jarvis/core';
import type { Ctx, ToolDef, Values } from './toolDefs';
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { analysePick, measureSections, placedMeshes, sectionsText, type ArcMode, type MeasureMesh, type MeasureOptions, type MeasureSection } from './measure';
import { useMeasureMode } from './measureMode';
import { optionsNow } from './options';
import { facesAndEdges, samePick, type P3, type PickedEntity } from './picking';
import { meshByKey, type KernelMesh } from './meshes';
import { clearPicked, runTool, useStudio } from './state';

// ---- Shared readout -------------------------------------------------------------------------------------------

/** Number with thin-space thousands and up to `decimals` decimals (trailing zeros dropped). */
function group(n: number, decimals = 2): string {
    const r = Number(n.toFixed(decimals));
    const [whole, fraction] = String(Object.is(r, -0) ? 0 : r).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return fraction ? `${grouped}.${fraction}` : grouped;
}

function copyText(text: string, done: () => void): void {
    void navigator.clipboard?.writeText(text).then(done, () => undefined);
}

function Readout({ sections }: { sections: MeasureSection[] }) {
    return (
        <>
            {sections.map((section, i) => (
                <div key={`${section.title}-${i}`} className="ev-block">
                    <div className="ev-title">{section.title}</div>
                    <dl className="ev-list">
                        {section.rows.map(([label, value], k) => (
                            <div key={`${label}-${k}`}>
                                <dt>{label}</dt>
                                <dd>{value}</dd>
                            </div>
                        ))}
                    </dl>
                </div>
            ))}
        </>
    );
}

function CopyButton({ text }: { text: string }) {
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) {
            return;
        }
        const timer = setTimeout(() => setCopied(false), 1500);
        return () => clearTimeout(timer);
    }, [copied]);
    return (
        <button type="button" disabled={!text} onClick={() => copyText(text, () => setCopied(true))}>
            {copied ? 'Copied' : 'Copy'}
        </button>
    );
}

// ---- Mass properties ------------------------------------------------------------------------------------------

/** Densities in g/cm³. */
export const DENSITIES: { value: string; label: string; density: number }[] = [
    { value: 'pla', label: 'PLA', density: 1.24 },
    { value: 'petg', label: 'PETG', density: 1.27 },
    { value: 'abs', label: 'ABS', density: 1.04 },
    { value: 'tpu', label: 'TPU', density: 1.21 },
    { value: 'nylon', label: 'Nylon', density: 1.15 },
    { value: 'aluminium', label: 'Aluminium', density: 2.7 },
    { value: 'steel', label: 'Steel', density: 7.85 },
    { value: 'brass', label: 'Brass', density: 8.5 },
];

// Parts carry no material name, only looks: these are the colours of the material presets (toolDefs.tsx).
const PRESET_COLOURS: Record<string, string> = {
    '#b8bcc4': 'pla', '#3a7bd5': 'petg', '#2b2e33': 'tpu', '#8d97a5': 'aluminium', '#c4c8cd': 'steel', '#c9a24a': 'brass',
};

function materialOf(part: Part): string | undefined {
    return PRESET_COLOURS[part.material.color.toLowerCase()];
}

/** The preset the part's look comes from; for several parts, the one they share; else PLA. */
function defaultDensity(ctx: Ctx): (typeof DENSITIES)[number] {
    const parts = ctx.part ? [ctx.part] : (ctx.project?.parts ?? []);
    const kinds = new Set(parts.map(materialOf));
    const only = kinds.size === 1 ? [...kinds][0] : undefined;
    return DENSITIES.find((d) => d.value === only) ?? DENSITIES[0];
}

interface PartNumbers {
    id: string;
    name: string;
    copies: number;
    note?: string;
    volume?: number;
    area?: number;
    mass?: number;
    centre?: number[];
    bounds?: { min: number[]; max: number[] };
    principalMoments?: number[];
}

interface MassNumbers {
    density: number;
    parts: PartNumbers[];
    total?: { bodies: number; volume: number; area: number; mass: number; centre: number[]; principalMoments: number[] };
}

/** Splits the tool's answer into its readable text and the JSON numbers. */
export function parseMassAnswer(text: string): { text: string; numbers: MassNumbers | null } {
    const match = /\n*```json\n([\s\S]*?)\n```\s*$/.exec(text);
    if (!match) {
        return { text, numbers: null };
    }
    try {
        return { text: text.slice(0, match.index).trimEnd(), numbers: JSON.parse(match[1]) as MassNumbers };
    } catch {
        return { text, numbers: null };
    }
}

const massLabel = (g: number) => (g >= 1000 ? `${group(g / 1000, 3)} kg` : `${group(g, g < 1 ? 4 : 2)} g`);
const xyz = (v: number[]) => v.map((x) => group(x)).join(', ');

function massSections(numbers: MassNumbers): MeasureSection[] {
    const sections: MeasureSection[] = numbers.parts.map((p) => {
        const rows: [string, string][] = [];
        if (p.note) {
            rows.push(['Note', p.note]);
        }
        if (p.volume !== undefined && p.mass !== undefined) {
            const size = p.bounds ? p.bounds.max.map((v, i) => v - p.bounds!.min[i]) : null;
            rows.push(
                ['Mass', massLabel(p.mass)],
                ['Volume', `${group(p.volume / 1000, 3)} cm³ (${group(p.volume)} mm³)`],
                ['Surface area', `${group(p.area ?? 0)} mm²`],
                ['Centre of mass', `${xyz(p.centre ?? [])} mm`],
                ...(size ? [['Bounding box', `${size.map((v) => group(v)).join(' × ')} mm`]] as [string, string][] : []),
                ['Principal moments', `${(p.principalMoments ?? []).map((m) => group(m, 1)).join(', ')} g·mm²`],
            );
        }
        return { title: p.copies > 1 ? `${p.name} (one of ${p.copies})` : p.name, rows };
    });
    const t = numbers.total;
    if (t) {
        sections.push({
            title: `Total, ${t.bodies} bodies`,
            rows: [
                ['Mass', massLabel(t.mass)],
                ['Volume', `${group(t.volume / 1000, 3)} cm³`],
                ['Surface area', `${group(t.area)} mm²`],
                ['Centre of mass', `${xyz(t.centre)} mm (world)`],
                ['Principal moments', `${t.principalMoments.map((m) => group(m, 1)).join(', ')} g·mm²`],
            ],
        });
    }
    return sections;
}

function MassResults({ values, ctx }: { values: Values; ctx: Ctx }) {
    const own = values.material === 'own';
    const density = Number(values.density);
    const valid = own || (Number.isFinite(density) && density > 0 && density <= 30);
    const partId = ctx.part?.id;
    // Rerun when any part is rebuilt (an edit, undo, another part combined into this one).
    const meshes = useStudio((s) => JSON.stringify(s.meshes.keys));
    const [answer, setAnswer] = useState<{ text: string; isError: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!valid) {
            return;
        }
        let live = true;
        const timer = setTimeout(() => {
            setBusy(true);
            void runTool('mass_properties', { ...(partId ? { partIds: [partId] } : {}), ...(own ? {} : { density }) }).then((r) => {
                if (live) {
                    setAnswer(r);
                    setBusy(false);
                }
            });
        }, 250);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [partId, density, own, valid, meshes]);
    const parsed = useMemo(() => (answer && !answer.isError ? parseMassAnswer(answer.text) : null), [answer]);
    return (
        <div className="ev">
            <p className="tb-note">
                {partId ? `${ctx.part!.name}, from its CAD solid.` : 'All parts, as placed in the assembly.'} Centres are in the
                part's own frame; the total is in world coordinates.
            </p>
            {!valid && <p className="tb-note ev-error">Enter a density above 0 g/cm³.</p>}
            {busy && !answer && <p className="tb-note">Calculating…</p>}
            {answer?.isError && <pre className="tb-result error">{answer.text}</pre>}
            {parsed?.numbers ? <Readout sections={massSections(parsed.numbers)} /> : parsed && <pre className="tb-result">{parsed.text}</pre>}
            <div className="ev-actions">
                <CopyButton text={parsed?.text ?? ''} />
                {busy && answer && <span className="ev-busy">Updating…</span>}
            </div>
        </div>
    );
}

const massTool: ToolDef = {
    id: 'mass',
    label: 'Mass properties',
    icon: 'mass',
    hint: 'mass, volume, centre of mass, inertia',
    noApply: true,
    width: 340,
    fields: () => [
        {
            key: 'material', label: 'Material', kind: 'select',
            options: [
                { value: 'own', label: 'Each part\'s own material' },
                ...DENSITIES.map((d) => ({ value: d.value, label: `${d.label} (${d.density} g/cm³)` })),
                { value: 'custom', label: 'Custom' },
            ],
        },
        { key: 'density', label: 'Density', kind: 'number', unit: 'g/cm³', step: 0.01, min: 0.01, show: (v) => v.material !== 'own' },
    ],
    defaults: (ctx) => {
        const d = defaultDensity(ctx);
        const parts = ctx.part ? [ctx.part] : (ctx.project?.parts ?? []);
        // Parts given a density in the Material form keep it, unless one is chosen here.
        return { material: parts.some((p) => p.material.density) ? 'own' : d.value, density: String(d.density) };
    },
    onChange: (key, v): Values | undefined => {
        if (key === 'material') {
            const preset = DENSITIES.find((d) => d.value === v.material);
            return preset ? { density: String(preset.density) } : undefined;
        }
        if (key === 'density') {
            return { material: DENSITIES.find((d) => d.density === Number(v.density))?.value ?? 'custom' };
        }
    },
    extra: (api, ctx) => <MassResults values={api.values} ctx={ctx} />,
};

// ---- Measure --------------------------------------------------------------------------------------------------

export function measureMesh(kernel: KernelMesh): MeasureMesh {
    return {
        positions: kernel.surface.getAttribute('position').array,
        indices: kernel.surface.getIndex()?.array ?? [],
        triFace: kernel.triFace,
        edges: kernel.edges.getAttribute('position').array,
        segEdge: kernel.segEdge,
    };
}

/** Where a part's own frame sits in the assembly: its position and rotation (copy 0 of a repeated part). */
export function partMatrix(part: Pick<Part, 'position' | 'rotation'>): number[] {
    const [x, y, z] = part.rotation.map(MathUtils.degToRad);
    return new Matrix4().compose(new Vector3(...part.position), new Quaternion().setFromEuler(new Euler(x, y, z)), new Vector3(1, 1, 1)).toArray();
}

/**
 * Where one copy of a part sits: in the assembly the copy's repeat step after the part's placement, as the view
 * draws it; in a part only the repeat step (the part's own frame). Null for the first copy in a part.
 */
export function copyMatrix(part: Pick<Part, 'position' | 'rotation' | 'repeat'>, copy: number, assembly: boolean): number[] | null {
    const instance = instanceTransforms(part)[copy] ?? new Matrix4();
    if (!assembly) {
        return copy ? instance.toArray() : null;
    }
    return instance.clone().multiply(new Matrix4().fromArray(partMatrix(part))).toArray();
}

/** The loaded meshes of the parts with these ids, by part id (a part still loading is left out). */
function useKernelMeshes(partIds: string[]): Record<string, KernelMesh> {
    const wanted = partIds.join('\n');
    // One text of the parts' mesh keys, in order (a selector must not make a new list on every call).
    const keys = useStudio((s) => partIds.reduce((text, id) => `${text}${s.meshes.keys[id] ?? ''}\n`, ''));
    const [loaded, setLoaded] = useState<Record<string, KernelMesh>>({});
    useEffect(() => {
        let live = true;
        const list = keys.split('\n').slice(0, partIds.length);
        void Promise.all(list.map((key) => (key ? meshByKey(key) : null))).then((meshes) => {
            if (live) {
                setLoaded(Object.fromEntries(partIds.flatMap((id, i) => (meshes[i] ? [[id, meshes[i]]] : []))));
            }
        });
        return () => {
            live = false;
        };
    }, [wanted, keys]);
    return loaded;
}

const PLANES: Record<string, { name: string; normal: P3 }> = {
    top: { name: 'Top plane', normal: [0, 1, 0] },
    front: { name: 'Front plane', normal: [0, 0, 1] },
    right: { name: 'Right plane', normal: [1, 0, 0] },
};

/** The form's values as measuring options (the projection face, when chosen, is found from the picks). */
export function measureOptions(v: Values): MeasureOptions {
    const mode = (x: unknown): ArcMode => (x === 'minimum' || x === 'maximum' ? x : 'centre');
    const arc = String(v.arc ?? 'centre');
    const decimals = Math.round(Number(v.decimals));
    return {
        arcs: arc === 'custom' ? [mode(v.arcFirst), mode(v.arcSecond)] : [mode(arc), mode(arc)],
        xyz: v.xyz !== false,
        unit: (['mm', 'cm', 'm', 'in'] as const).find((u) => u === v.unit) ?? 'mm',
        decimals: Number.isFinite(decimals) ? Math.min(8, Math.max(0, decimals)) : 3,
        projection: PLANES[String(v.project)] ?? null,
    };
}

/** Earlier readouts of this session, newest first (Measurement history). */
const useMeasureHistory = create<{ entries: { at: string; text: string }[] }>(() => ({ entries: [] }));
const HISTORY_SIZE = 20;

function remember(text: string): void {
    if (!text) {
        return;
    }
    const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    useMeasureHistory.setState((s) => (s.entries[0]?.text === text ? s : { entries: [{ at, text }, ...s.entries].slice(0, HISTORY_SIZE) }));
}

function MeasureHistory() {
    const entries = useMeasureHistory((s) => s.entries);
    if (entries.length === 0) {
        return null;
    }
    return (
        <details className="ev-history">
            <summary>Measurement history ({entries.length})</summary>
            {entries.map((entry, i) => (
                <div key={`${entry.at}-${i}`} className="ev-block">
                    <div className="ev-title">{entry.at}</div>
                    <pre className="tb-result">{entry.text}</pre>
                    <div className="ev-actions"><CopyButton text={entry.text} /></div>
                </div>
            ))}
            <div className="ev-actions">
                <button type="button" onClick={() => useMeasureHistory.setState({ entries: [] })}>Clear history</button>
            </div>
        </details>
    );
}

function MeasurePanel({ values }: { values: Values }) {
    const workspace = useStudio((s) => s.workspace);
    const picked = useStudio((s) => s.picked);
    const parts = useStudio((s) => s.project?.parts);
    const assembly = workspace === 'assembly';
    const pointToPoint = values.pointToPoint === true;
    // Clicks near edge ends pick vertices while the form is open (measureMode.ts); vertices and points go with it.
    useEffect(() => {
        useMeasureMode.setState({ open: true, pointToPoint });
    }, [pointToPoint]);
    useEffect(() => () => {
        useMeasureMode.setState({ open: false, pointToPoint: false });
        const { picked: now } = useStudio.getState();
        if (now.some((p) => p.kind === 'vertex' || p.kind === 'point')) {
            useStudio.setState({ picked: facesAndEdges(now) });
        }
    }, []);
    // In a part: the items of one part, in its own frame. In the assembly: of any components, as they are placed.
    const partIds = useMemo(() => [...new Set((assembly ? picked : picked.filter((p) => p.partId === picked[0]?.partId)).map((p) => p.partId))],
        [assembly, picked]);
    const meshes = useKernelMeshes(partIds);
    const ready = partIds.length > 0 && partIds.every((id) => meshes[id]);
    const options = measureOptions(values);
    const optionsKey = JSON.stringify(values);
    const sections = useMemo(() => {
        if (!ready) {
            return [];
        }
        // One mesh per picked copy of each part, each where that copy is.
        const mine = picked.filter((p) => partIds.includes(p.partId));
        const keyOf = (p: PickedEntity) => `${p.partId}#${p.copy ?? 0}`;
        const placed = [...new Set(mine.map(keyOf))];
        const joined = placedMeshes(placed.map((key) => {
            const [id, copy] = key.split('#');
            const part = parts?.find((p) => p.id === id);
            return { mesh: measureMesh(meshes[id]), matrix: part ? copyMatrix(part, Number(copy), assembly) : null };
        }));
        const transform = (p: PickedEntity, point: P3): P3 => {
            const part = parts?.find((x) => x.id === p.partId);
            const m = part && copyMatrix(part, p.copy ?? 0, assembly);
            return m ? new Vector3(...point).applyMatrix4(new Matrix4().fromArray(m)).toArray() as P3 : point;
        };
        // Projected on a face: the last planar face picked is the plane, and is not measured itself.
        let items = mine;
        let projection = options.projection;
        if (values.project === 'face') {
            const last = [...mine].reverse().find((p) => p.kind === 'face');
            if (last) {
                const offset = joined.offsets[placed.indexOf(keyOf(last))];
                const face = analysePick(joined.mesh, { kind: 'face', index: last.index + offset.face });
                if (face?.kind === 'face' && face.face.normal) {
                    projection = { name: 'the face', normal: face.face.normal };
                    items = mine.filter((p) => p !== last);
                }
            }
        }
        const found = measureSections(joined.mesh, items.map((p) => {
            if (p.point) {
                return { kind: p.kind, index: -1, point: transform(p, p.point) };
            }
            const offset = joined.offsets[placed.indexOf(keyOf(p))];
            return { kind: p.kind, index: p.index + (p.kind === 'face' ? offset.face : offset.edge) };
        }), undefined, { ...options, projection });
        // In the assembly each item says which component (and copy) it is of, numbered as in that component.
        return found.map((section, i) => {
            const pick = i < items.length && assembly ? items[i] : null;
            const part = pick && parts?.find((p) => p.id === pick.partId);
            if (!pick || !part) {
                return section;
            }
            const copies = instanceTransforms(part).length;
            const name = copies > 1 ? `${part.name} (copy ${(pick.copy ?? 0) + 1} of ${copies})` : part.name;
            return { ...section, title: `${name}: ${pick.point ? section.title : section.title.replace(/\d+/, String(pick.index + 1))}` };
        });
    }, [ready, meshes, picked, partIds, assembly, parts, optionsKey]);
    const text = sectionsText(sections);
    // A readout goes into the history when the picks move on to another measurement (not when one is added to them).
    const shown = useRef({ text: '', picked });
    useEffect(() => {
        const before = shown.current;
        const extended = before.picked.every((p, i) => picked[i] && samePick(p, picked[i]));
        if (!extended) {
            remember(before.text);
        }
        shown.current = { text, picked };
    }, [text, picked]);
    useEffect(() => () => remember(shown.current.text), []);
    const help = pointToPoint
        ? 'Click two spots on the model for the distance between them.'
        : assembly
            ? 'Click a face, edge or corner of a component, then one of another component, for the distance and angle between them. Shift+click adds more of the same component.'
            : 'Click a face, edge or corner of the part. Shift+click adds a second one, for the distance and angle between them.';
    return (
        <div className="ev">
            {workspace !== 'part' && !assembly ? (
                <p className="tb-note">Open a part or the assembly to measure: faces, edges and corners are picked there.</p>
            ) : picked.length === 0 ? (
                <p className="tb-note">{help}</p>
            ) : (
                <>
                    {!ready && <p className="tb-note">Loading the mesh…</p>}
                    <Readout sections={sections} />
                    <p className="tb-note ev-small">
                        Coordinates in {assembly ? 'the assembly\'s frame, with the components where they are placed' : 'the part\'s frame'}, {options.unit}.
                        ≈ marks values read from the tessellated surface.
                        {values.project === 'face' && !sections.some((s) => s.rows.some(([k]) => k.includes('the face'))) && ' Pick a flat face last to project on it.'}
                    </p>
                </>
            )}
            <div className="ev-actions">
                <button type="button" disabled={picked.length === 0} onClick={clearPicked}>Clear selection</button>
                <CopyButton text={text} />
            </div>
            <MeasureHistory />
        </div>
    );
}

const ARC_MODES = [
    { value: 'centre', label: 'Centre to centre' },
    { value: 'minimum', label: 'Minimum distance' },
    { value: 'maximum', label: 'Maximum distance' },
];

const measureTool: ToolDef = {
    id: 'measure',
    label: 'Measure',
    icon: 'measure',
    hint: 'sizes, distances and angles of picked faces, edges and corners, in a part or between components',
    noApply: true,
    width: 340,
    keepOnSelect: true,
    fields: () => [
        { key: 'arc', label: 'Circles and arcs', kind: 'select', section: 'Arc/circle measurements', options: [...ARC_MODES, { value: 'custom', label: 'Custom' }] },
        { key: 'arcFirst', label: 'First item', kind: 'select', section: 'Arc/circle measurements', options: ARC_MODES, show: (v) => v.arc === 'custom' },
        { key: 'arcSecond', label: 'Second item', kind: 'select', section: 'Arc/circle measurements', options: ARC_MODES, show: (v) => v.arc === 'custom' },
        { key: 'xyz', label: 'Show dX, dY, dZ', kind: 'check', section: 'Options' },
        { key: 'pointToPoint', label: 'Point to point', kind: 'check', section: 'Options' },
        {
            key: 'project', label: 'Projected on', kind: 'select', section: 'Options',
            options: [{ value: 'none', label: 'None' }, { value: 'top', label: 'Top plane' }, { value: 'front', label: 'Front plane' },
                { value: 'right', label: 'Right plane' }, { value: 'face', label: 'A picked flat face' }],
        },
        {
            key: 'unit', label: 'Units', kind: 'select', section: 'Units and precision',
            options: [{ value: 'mm', label: 'Millimetres' }, { value: 'cm', label: 'Centimetres' }, { value: 'm', label: 'Metres' }, { value: 'in', label: 'Inches' }],
        },
        { key: 'decimals', label: 'Decimals', kind: 'number', section: 'Units and precision', step: 1, min: 0, max: 8 },
    ],
    defaults: () => ({
        arc: 'centre', arcFirst: 'centre', arcSecond: 'centre', xyz: true, pointToPoint: false, project: 'none', unit: 'mm',
        decimals: String(Math.min(8, Math.max(0, optionsNow().units?.lengthDecimals ?? 3))),
    }),
    top: (api) => <MeasurePanel values={api.values} />,
};

export const evaluateTools: ToolDef[] = [measureTool, massTool];
