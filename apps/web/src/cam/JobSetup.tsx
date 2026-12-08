// The milling job's own sections: stock (box, cylinder, a solid or an extruded sketch), work coordinates picked on the
// part or from model axes, fixtures, and the work offsets of the post processing.

import { useMemo, useRef } from 'react';
import { effectivePart, type Part } from '@jarvis/core';
import {
    AXES, jobWorkOffsets, workOffsetCode, workOffsetProblem, type CamJob, type MultipleOffsets, type Side, type Stock, type Vec3, type Wcs, type WcsPick,
} from '@jarvis/core/cam';
import { PickList, usePickBoxes } from '../PickList';
import type { PickItem } from '../pickField';
import type { Ctx, Field, ToolDef, Values } from '../toolDefs';
import { useStudio } from '../state';
import { featureName } from '../historyText';
import { useJobs } from './camJobs';
import { Section } from './camForm';
import { CheckField, NumberField, SelectField } from './fields';

type Set = (change: Partial<CamJob>) => void;

export const AXIS_NAMES: [string, string][] = AXES.map((a) => [a, `Model ${a.toUpperCase()}`]);
const SIDES: [string, string][] = [['min', 'Lowest'], ['center', 'Middle'], ['max', 'Highest']];
const shown = (v: number) => Number(v.toFixed(4));
const vectorText = (v: readonly number[]) => `(${v.map((c) => shown(c) + 0).join(', ')})`;

/** The other parts of the project: what a stock solid or a fixture can be. */
function useOtherParts(job: CamJob): Part[] {
    const parts = useStudio((s) => s.history?.parts);
    return useMemo(() => (parts ?? []).filter((p) => p.id !== job.part), [parts, job.part]);
}

export function StockSection({ job, set }: { job: CamJob; set: Set }) {
    const preview = useJobs((s) => s.preview);
    const parts = useStudio((s) => s.history?.parts);
    const others = useOtherParts(job);
    const raw = parts?.find((p) => p.id === job.part);
    const sketches = (raw ? effectivePart(raw, parts ?? []).features ?? [] : []).filter((f) => f.op === 'sketch');
    const s = job.stock;
    const stock = (change: Partial<Stock>) => set({ stock: { ...s, ...change } });
    const number = (label: string, value: number, change: (v: number) => void) => <NumberField label={label} unit="mm" value={value} onChange={change} />;
    const size = preview ? [0, 1, 2].map((k) => shown(preview.geometry.stock.max[k] - preview.geometry.stock.min[k])) : null;
    const shape = s.shape ?? 'box';
    const choose = (next: string) => {
        if (next === 'cylinder') {
            stock({ shape: 'cylinder', axis: s.axis ?? 'z', diameter: s.diameter ?? 0 });
        } else if (next === 'solid') {
            stock({ shape: 'solid', solid: s.solid ?? others[0]?.id });
        } else if (next === 'sketch') {
            stock({ shape: 'sketch', sketch: s.sketch ?? sketches[sketches.length - 1]?.id, sketchOffset: s.sketchOffset ?? 1, thickness: s.thickness ?? 0 });
        } else {
            stock({ shape: 'box' });
        }
    };
    const axis = s.axis ?? 'z';
    const k = 'xyz'.indexOf(axis);
    const end = (i: number) => (v: number) => stock({ all: s.all.map((old, n) => n === i ? v : old) as Stock['all'] });
    return (
        <Section title="Stock">
            <SelectField label="Stock definition" value={shape} onChange={choose}
                options={[['box', 'Automatic (box)'], ['cylinder', 'Cylindrical'], ['solid', 'From solid'], ['sketch', 'From extruded sketch']]} />
            {shape === 'cylinder' && (
                <>
                    <SelectField label="Cylinder axis" value={axis} options={[['x', 'X (work coordinates)'], ['y', 'Y (work coordinates)'], ['z', 'Z (work coordinates, along the tool)']]}
                        onChange={(v) => stock({ axis: v as 'x' | 'y' | 'z' })} />
                    {number('Diameter (0: from the part)', s.diameter ?? 0, (diameter) => stock({ diameter }))}
                    {number('Radial stock', s.side, (side) => stock({ side }))}
                    {axis === 'z' ? (
                        <>
                            {number('Stock at the top end', s.top, (top) => stock({ top }))}
                            {number('Stock at the bottom end', s.bottom, (bottom) => stock({ bottom }))}
                        </>
                    ) : (
                        <>
                            {number(`Stock at the -${axis.toUpperCase()} end`, s.all[2 * k], end(2 * k))}
                            {number(`Stock at the +${axis.toUpperCase()} end`, s.all[2 * k + 1], end(2 * k + 1))}
                        </>
                    )}
                    {preview?.geometry.round && <p className="tb-note">Cylinder {shown(2 * preview.geometry.round.radius)} mm across, through the middle of the part.</p>}
                </>
            )}
            {shape === 'box' && (
                <>
                    <SelectField label="Stock offset mode" value={s.mode} onChange={(mode) => stock({ mode: mode as Stock['mode'] })}
                        options={[['none', 'No additional stock'], ['sides', 'Add stock to sides and top-bottom'], ['all', 'Add stock to all sides']]} />
                    {s.mode === 'sides' && (
                        <>
                            {number('Stock side offset', s.side, (side) => stock({ side }))}
                            {number('Stock top offset', s.top, (top) => stock({ top }))}
                            {number('Stock bottom offset', s.bottom, (bottom) => stock({ bottom }))}
                        </>
                    )}
                    {s.mode === 'all' && ['-X', '+X', '-Y', '+Y', '-Z', '+Z'].map((name, i) => (
                        <NumberField key={name} label={`Stock ${name} offset`} unit="mm" value={s.all[i]}
                            onChange={(v) => stock({ all: s.all.map((old, n) => n === i ? v : old) as Stock['all'] })} />
                    ))}
                </>
            )}
            {shape === 'solid' && (
                <>
                    <SelectField label="Stock part" value={s.solid ?? ''} onChange={(solid) => stock({ solid })}
                        options={[['', 'Choose a part'], ...others.map((p): [string, string] => [p.id, p.name])]} />
                    <p className="tb-note">Another part of the project is the stock, where it is placed against this part. Make it as the blank you start from, around this part.</p>
                </>
            )}
            {shape === 'sketch' && (
                <>
                    <SelectField label="Sketch" value={s.sketch ?? ''} onChange={(sketch) => stock({ sketch })}
                        options={[['', 'Choose a sketch'], ...sketches.map((f): [string, string] => [f.id, featureName(f)])]} />
                    <CheckField label="Reverse direction" value={!!s.reverse} onChange={(reverse) => stock({ reverse })} />
                    {number('Stock offset', s.sketchOffset ?? 0, (sketchOffset) => stock({ sketchOffset }))}
                    {number('Stock thickness (0: through the part)', s.thickness ?? 0, (thickness) => stock({ thickness: Math.max(0, thickness) }))}
                    <p className="tb-note">The closed outlines of the sketch are extruded into the part, from the stock offset out from the sketch's plane, as thick as the stock thickness. Reverse direction extrudes the other way.</p>
                </>
            )}
            {size && <p className="tb-note">Stock {size.join(' × ')} mm{shape === 'solid' || shape === 'sketch' ? ' (its box)' : ''}</p>}
        </Section>
    );
}

// ---- Work coordinates ----

const refused = (item: PickItem): string | null => item.kind === 'ref' ? 'Pick a face, an edge or a vertex of the part' : null;

/** A pick for an axis: a flat face (its outward normal), a cylinder (its axis), a straight edge or a round edge (its axis). */
function axisPick(item: PickItem): WcsPick | string {
    if (item.kind === 'ref') {
        return 'Pick a face, an edge or a vertex of the part';
    }
    const at = [...item.at] as Vec3;
    const g = item.model?.geom;
    if (item.kind === 'vertex') {
        return 'A vertex has no direction: pick a flat face or an edge';
    }
    if (item.kind === 'face') {
        if (g?.type === 'plane') {
            return { kind: 'face', at, dir: [...g.normal] as Vec3 };
        }
        if (g?.type === 'cylinder' || g?.type === 'cone') {
            return { kind: 'face', at, dir: [...g.direction] as Vec3 };
        }
        return 'Pick a flat face, or a cylinder for its axis';
    }
    if (g?.type === 'line') {
        return { kind: 'edge', at, dir: [g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]] };
    }
    if (g?.type === 'circle') {
        return { kind: 'edge', at, dir: [...g.normal] as Vec3 };
    }
    return 'Pick a straight edge, or a round edge for its axis';
}

/** A pick for the origin: a vertex, or a round edge's centre. */
function originPick(item: PickItem): WcsPick | string {
    if (item.kind === 'ref') {
        return 'Pick a vertex or a round edge of the part';
    }
    const g = item.model?.geom;
    if (item.kind === 'vertex') {
        return { kind: 'vertex', at: [...item.at] as Vec3, point: [...item.at] as Vec3 };
    }
    if (item.kind === 'edge' && g?.type === 'circle') {
        return { kind: 'edge', at: [...item.at] as Vec3, point: [...g.centre] as Vec3 };
    }
    return 'Pick a vertex, or a round edge for its centre';
}

const messageOf = (r: WcsPick | string): string | null => typeof r === 'string' ? r : null;
const itemsOfPick = (p?: WcsPick): PickItem[] => p ? [{ kind: p.kind, at: [...p.at] as Vec3 }] : [];
const ENTITIES: Field['entities'] = ['face', 'edge', 'vertex', 'ref'];
const AXIS_WHAT = 'a flat face, an edge or a cylinder';

export function WcsSection({ job, set }: { job: CamJob; set: Set }) {
    const preview = useJobs((s) => s.preview);
    const part = useStudio((s) => s.history?.parts.find((p) => p.id === job.part) ?? null);
    const w = job.wcs;
    const wcs = (change: Partial<Wcs>) => {
        // Clicks in the view arrive through a callback made at an earlier render: build on the latest WCS.
        const now = useJobs.getState().editing;
        set({ wcs: { ...(now?.kind === 'job' && now.job.id === job.id ? now.job.wcs : w), ...change } });
    };
    const selection = w.orientation === 'selection';
    const fields = useMemo((): Field[] => [
        ...(selection ? [
            { key: 'zPick', label: 'Tool axis (Z)', kind: 'pick', entities: ENTITIES, pickWhat: AXIS_WHAT, accept: (i: PickItem) => refused(i) ?? messageOf(axisPick(i)) },
            { key: 'xPick', label: 'X axis (optional)', kind: 'pick', entities: ENTITIES, pickWhat: AXIS_WHAT, accept: (i: PickItem) => refused(i) ?? messageOf(axisPick(i)) },
        ] as Field[] : []),
        ...(w.from === 'selection' ? [
            { key: 'originPick', label: 'Origin point', kind: 'pick', entities: ['edge', 'vertex', 'ref'], pickWhat: 'a vertex or a round edge', accept: (i: PickItem) => refused(i) ?? messageOf(originPick(i)) },
        ] as Field[] : []),
    ], [selection, w.from]);
    const values = useMemo((): Values => ({ zPick: itemsOfPick(w.zPick), xPick: itemsOfPick(w.xPick), originPick: itemsOfPick(w.originPick) }), [w.zPick, w.xPick, w.originPick]);
    const tool = useMemo(() => ({ id: 'cam-job-wcs', label: 'Work coordinate system', icon: '' }) as ToolDef, []);
    const ctx = useMemo((): Ctx => ({ part, project: null, edit: null }), [part]);
    // A box keeps one pick: the last one clicked. Taking it away clears the key (null, so the saved job loses it too).
    const put = (key: string, items: PickItem[]) => {
        const item = items[items.length - 1];
        const made = item ? (key === 'originPick' ? originPick(item) : axisPick(item)) : null;
        wcs({ [key]: made && typeof made !== 'string' ? made : null } as unknown as Partial<Wcs>);
    };
    // The view calls back with the values it was given at the last render: compare with those, not with the values
    // of the render that made the callback (a box filled since would be read again from its stored pick and lost).
    const shownValues = useRef(values);
    shownValues.current = values;
    usePickBoxes(tool, ctx, fields, values, (next) => {
        for (const field of fields) {
            if (next[field.key] !== shownValues.current[field.key]) {
                put(field.key, next[field.key] as PickItem[]);
            }
        }
    });
    const frame = preview?.geometry.frame;
    const box = (key: string) => {
        const field = fields.find((f) => f.key === key);
        return field ? <PickList field={field} values={values} change={(k, items) => put(k, items as PickItem[])} /> : null;
    };
    return (
        <Section title="Work coordinate system (WCS)">
            <SelectField label="Orientation" value={selection ? 'selection' : 'axes'} options={[['axes', 'Model axes'], ['selection', 'Selected face or edge']]}
                onChange={(v) => wcs({ orientation: v === 'selection' ? 'selection' : null } as unknown as Partial<Wcs>)} />
            {!selection && (
                <>
                    <SelectField label="Z axis (tool)" value={w.z} options={AXIS_NAMES} onChange={(z) => wcs({ z: z as Wcs['z'] })} />
                    <SelectField label="X axis" value={w.x} options={AXIS_NAMES} onChange={(x) => wcs({ x: x as Wcs['x'] })} />
                </>
            )}
            {selection && (
                <div className="cam-model-box cam-wcs-pick">
                    {box('zPick')}
                    <CheckField label="Flip Z" value={!!w.flipZ} onChange={(flipZ) => wcs({ flipZ })} />
                    {box('xPick')}
                    <SelectField label="X axis when none is picked" value={w.x} options={AXIS_NAMES} onChange={(x) => wcs({ x: x as Wcs['x'] })} />
                    <CheckField label="Flip X" value={!!w.flipX} onChange={(flipX) => wcs({ flipX })} />
                    <p className="tb-note">Click a flat face (Z points out of it, towards the tool), a straight edge, or a round edge or cylinder (Z along its axis); Flip Z turns it round. X follows a picked edge or face laid square to Z, else the model axis chosen.</p>
                    {frame && <p className="tb-note">Z {vectorText(frame.z)}, X {vectorText(frame.x)} in the part's own axes.</p>}
                </div>
            )}
            <SelectField label="Origin" value={w.from} onChange={(from) => wcs({ from: from as Wcs['from'] })}
                options={[['stock', 'A point of the stock box'], ['model', 'A point of the model box'], ['origin', 'The part\'s origin'], ['selection', 'Selected point']]} />
            {(w.from === 'stock' || w.from === 'model') && ['X', 'Y', 'Z'].map((name, i) => (
                <SelectField key={name} label={`Origin ${name}`} value={w.point[i]} options={SIDES}
                    onChange={(v) => wcs({ point: w.point.map((old, n) => n === i ? v as Side : old) as Wcs['point'] })} />
            ))}
            {w.from === 'selection' && (
                <div className="cam-model-box cam-wcs-pick">
                    {box('originPick')}
                    <p className="tb-note">Click a vertex, or a round edge for its centre.</p>
                </div>
            )}
            <p className="tb-note">Picks are kept where they were clicked: after a change to the model, pick again if the face or edge has moved.</p>
        </Section>
    );
}

export function FixtureSection({ job, set }: { job: CamJob; set: Set }) {
    const others = useOtherParts(job).filter((p) => p.id !== job.stock.solid || job.stock.shape !== 'solid');
    const chosen = job.fixtures ?? [];
    const gone = chosen.filter((id) => !others.some((p) => p.id === id));
    const choose = (id: string, on: boolean) => {
        const next = on ? [...chosen.filter((x) => x !== id), id] : chosen.filter((x) => x !== id);
        set({ fixtures: next.length ? next : null } as unknown as Partial<CamJob>);
    };
    return (
        <Section title="Fixture">
            {others.map((p) => <CheckField key={p.id} label={p.name} value={chosen.includes(p.id)} onChange={(on) => choose(p.id, on)} />)}
            {!others.length && <p className="tb-note">There are no other parts in the project to hold this one.</p>}
            {gone.length > 0 && <p className="cam-error">{gone.length === 1 ? 'A fixture is' : `${gone.length} fixtures are`} no longer in the project: untick or remove {gone.length === 1 ? 'it' : 'them'}.
                <button type="button" className="sk-small" onClick={() => set({ fixtures: chosen.filter((id) => !gone.includes(id)) })}>Remove</button></p>}
            <p className="tb-note">Tick the parts that hold this one (vice, clamps), placed against it in the project. They are drawn see-through, and a toolpath whose tool reaches into one, seen from above, is warned of. The simulation does not check them.</p>
        </Section>
    );
}

export function OffsetFields({ job, set }: { job: CamJob; set: Set }) {
    const m = job.multipleOffsets;
    const milling = job.type !== 'turning';
    const put = (change: Partial<MultipleOffsets>) => set({ multipleOffsets: { count: 2, increment: 1, order: 'preserve', ...m, ...change } });
    const problem = workOffsetProblem(job);
    return (
        <>
            <SelectField label="WCS offset" value={String(job.workOffset)} onChange={(v) => set({ workOffset: Number(v) })}
                options={[['0', '0 (none written: the control\'s own)'], ...[1, 2, 3, 4, 5, 6].map((n): [string, string] => [String(n), `${n} (G${53 + n})`])]} />
            {milling && <CheckField label="Multiple WCS offsets" value={!!m}
                onChange={(on) => set({ multipleOffsets: on ? { count: 2, increment: 1, order: 'preserve' } : null } as unknown as Partial<CamJob>)} />}
            {milling && m && (
                <>
                    <NumberField label="Work duplicates" value={m.count} onChange={(v) => put({ count: Math.max(1, Math.round(v)) })} />
                    <NumberField label="WCS offset increment" value={m.increment} onChange={(v) => put({ increment: Math.max(1, Math.round(v)) })} />
                    <SelectField label="Operation order" value={m.order} onChange={(order) => put({ order: order as MultipleOffsets['order'] })}
                        options={[['preserve', 'Preserve order'], ['operation', 'Order by operation'], ['tool', 'Order by tool']]} />
                    {!problem && <p className="tb-note">Cut at {jobWorkOffsets(job).map(workOffsetCode).join(', ')}. Preserve order cuts the whole job at each offset in turn; by operation, each operation at every offset; by tool, each tool&apos;s operations at every offset before the tool is changed. Not simulated: only the first piece is shown.</p>}
                </>
            )}
            {problem && <p className="cam-error">{problem}</p>}
        </>
    );
}
