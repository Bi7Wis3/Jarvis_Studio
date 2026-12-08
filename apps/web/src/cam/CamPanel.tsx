// The left panel in CAM mode: the jobs and operations of the part, and their forms in the tree's place.

import { useEffect, useMemo, useState } from 'react';
import { effectivePart, type Part } from '@jarvis/core';
import {
    defaultTurning, DRILL_CYCLES, DRILL_LATER, isTapping, tapPitch, tapsRightHand, feedPerTooth, isTurnOperation, isTurnType, num, FILLET_TYPES, hasPassOptions, newPassShaping, onFaces, onLines, onSurface, OPERATION_KINDS, ownSettings, rpmForSurfaceSpeed, surfaceSpeed, unitScale,
    type MillOperation, type MillOperationType, newBoundary, newRest, newSlope, takesBoundary, takesRest, takesRestSource, takesSlope, type MachiningBoundary, type RestMachining, type SlopeLimit,
    newShaftHolder, takesShaftHolder, type ShaftHolder,
    type CamJob, type CamOperation, type ContourLead, type ContourOperation, type DrillOperation, type FaceOperation, type Height, type HeightName,
    type AdaptiveOperation, type BoreOperation, type CircularOperation, type ChamferOperation, type SlotOperation, type ThreadOperation, type TraceOperation, type ProjectOperation, type MorphOperation, type FlowOperation, type Machine, newMachine, type PocketOperation,
    newFeedOptimization, type FeedOptimization, type StepdownOptions, type Vec3, type PickedPoint, type StayDownOptions,
} from '@jarvis/core/cam';
import { PickList, usePickBoxes } from '../PickList';
import { edgePoints, faceRefs, itemsOf, type PickItem } from '../pickField';
import type { Ctx, Field, ToolDef, Values } from '../toolDefs';
import { useStudio } from '../state';
import { featureName } from '../historyText';
import {
    chooseTool, draftJob, jobsOfPart, machineRequest, newJob, useJobs, withJobType, type Editing,
} from './camJobs';
import { Busy, COOLANTS, Form, Section, TABS } from './camForm';
import { TurnOperationForm } from './TurnForm';
import { ManualForm } from './ManualForm';
import { CamTree } from './CamTree';
import { CheckField, NumberField, SelectField, TextField } from './fields';
import { ToolPreview } from './ToolPreview';
import { AXIS_NAMES, FixtureSection, OffsetFields, StockSection, WcsSection } from './JobSetup';
import './cam.css';

/** Keeps the toolpath preview in step with the job in the panel. */
function usePreview(job: CamJob | null) {
    const generation = useJobs((s) => s.generation);
    // The model's own changes count too: its mesh key moves when it is rebuilt.
    const mesh = useStudio((s) => job ? s.meshes.keys[job.part] : null);
    const body = job ? JSON.stringify({ job }) : null;
    useEffect(() => {
        if (!body) {
            useJobs.setState({ preview: null, problem: null, planning: false });
            return;
        }
        // Planning can take minutes; the browser does not give up on it, and the panel says it is working until the
        // last request is answered (one overtaken by a newer one keeps the mark on).
        useJobs.setState({ planning: true });
        const stop = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const response = await fetch('/api/cam/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: stop.signal });
                const data = await response.json();
                if (!stop.signal.aborted) {
                    useJobs.setState(response.ok
                        ? { preview: { ...data, part: JSON.parse(body).job.part }, problem: null, planning: false }
                        : { preview: null, problem: String(data.error ?? response.statusText), planning: false });
                }
            } catch (error) {
                if (!stop.signal.aborted) {
                    useJobs.setState({ preview: null, problem: String(error), planning: false });
                }
            }
        }, 200);
        return () => {
            clearTimeout(timer);
            stop.abort();
        };
    }, [body, generation, mesh]);
}

export function CamPanel({ part }: { part: Part }) {
    const all = useStudio((s) => s.history?.cam?.jobs);
    const { jobId, operationId, editing, preview, problem, message } = useJobs();
    const jobs = jobsOfPart(all, part.id);
    // A form of another part is left behind.
    const open = editing && editing.job.part === part.id ? editing : null;
    usePreview(draftJob(jobs, { jobId, editing: open }));
    useEffect(() => () => useJobs.setState({ editing: null, preview: null, message: null, planning: false }), []);

    if (open) {
        return open.kind === 'job' ? <JobForm editing={open} part={part} />
            : open.type === 'manualNc' ? <ManualForm editing={open} /> : isTurnType(open.type) ? <TurnOperationForm editing={open} /> : <OperationForm editing={open} />;
    }
    const shown = jobs.find((j) => j.id === jobId) ?? jobs[0];
    return (
        <div className="cam-tree-panel">
            <div className="cam-pm-head"><b>CAM</b><span>{part.name}</span></div>
            <div className="cam-actions">
                <button type="button" className="sk-small" onClick={newJob}>New job</button>
            </div>
            <Busy />
            {message && <p className={`cam-message ${message.error ? 'cam-error' : 'cam-told'}`}>{message.text}</p>}
            {!jobs.length && <p className="tb-note">No jobs yet. A job sets the stock and where the machine's zero is.</p>}
            {jobs.length > 0 && <CamTree jobs={jobs} />}
            {shown && preview?.operations.filter((o) => o.error).map((o) => (
                <p key={o.id} className="cam-error">{shown.operations.find((op) => op.id === o.id)?.name}: {o.error}</p>
            ))}
            {problem && <p className="cam-error">{problem}</p>}
            {preview?.warnings.map((w) => <p key={w} className="cam-warning">{w}</p>)}
        </div>
    );
}


function JobForm({ editing, part }: { editing: Editing; part: Part }) {
    const job = editing.job;
    const preview = useJobs((s) => s.preview);
    // Read the latest form state: pick boxes call this from the view, after the form last rendered.
    const set = (change: Partial<CamJob>) => {
        const now = useJobs.getState().editing;
        const base = now && now.kind === 'job' && now.job.id === job.id ? now : editing;
        useJobs.setState({ editing: { ...base, job: { ...base.job, ...change } } });
    };
    const turning = job.type === 'turning';
    return (
        <Form name={job.name} kind={`${turning ? 'Turning' : 'Milling'} job · ${part.name}`}>
            <Section title="Job">
                <TextField label="Name" value={job.name} onChange={(name) => set({ name })} />
                <TextField label="Comment" value={job.comment} onChange={(comment) => set({ comment })} />
                <fieldset disabled={!editing.isNew} title={editing.isNew ? undefined : 'The type is set when the job is made'}>
                    <SelectField label="Type" value={job.type} options={[['milling', 'Milling'], ['turning', 'Turning']]}
                        onChange={(type) => useJobs.setState({ editing: { ...editing, job: withJobType(job, type as CamJob['type']) } })} />
                </fieldset>
            </Section>
            {turning && <TurnJobSections job={job} set={set} />}
            {!turning && <StockSection job={job} set={set} />}
            {!turning && <FixtureSection job={job} set={set} />}
            {!turning && <WcsSection job={job} set={set} />}
            {!turning && <MachineSection job={job} set={set} />}
            {preview?.warnings.map((w) => <p key={w} className="cam-warning">{w}</p>)}
            <Section title="Post processing">
                <TextField label="Program name" value={job.program} onChange={(program) => set({ program })} />
                <TextField label="Program comment" value={job.programComment} onChange={(programComment) => set({ programComment })} />
                <OffsetFields job={job} set={set} />
            </Section>
        </Form>
    );
}

/** A turning job's bar and spindle, in place of the milling stock and work coordinates. */
function TurnJobSections({ job, set }: { job: CamJob; set: (change: Partial<CamJob>) => void }) {
    const preview = useJobs((s) => s.preview);
    const t = job.turning ?? defaultTurning();
    const put = (change: Partial<typeof t>) => set({ turning: { ...t, ...change } });
    const mm = (label: string, value: number, change: (v: number) => void, unit = 'mm') => <NumberField label={label} unit={unit} value={value} onChange={change} />;
    const bar = preview?.turning?.stock;
    return (
        <>
            <Section title="Stock">
                {mm('Stock diameter (0: from the part)', t.stockDiameter, (stockDiameter) => put({ stockDiameter }))}
                {mm('Side stock', t.sideStock, (sideStock) => put({ sideStock }))}
                {mm('Front stock', t.frontStock, (frontStock) => put({ frontStock }))}
                {mm('Back stock', t.backStock, (backStock) => put({ backStock }))}
                {mm('Inner diameter (0: solid)', t.innerDiameter ?? 0, (innerDiameter) => put({ innerDiameter: Math.max(0, innerDiameter) }))}
                {(t.innerDiameter ?? 0) > 0 && mm('Hole depth (0: through)', t.holeDepth ?? 0, (holeDepth) => put({ holeDepth: Math.max(0, holeDepth) }))}
                {bar && <p className="tb-note">Bar {Number(bar.diameter.toFixed(4))} mm across, {Number(bar.length.toFixed(4))} mm long
                    {bar.innerDiameter ? `, a ${Number(bar.innerDiameter.toFixed(4))} mm hole ${bar.holeDepth ? `${Number(bar.holeDepth.toFixed(4))} mm deep from its front` : 'right through'}` : ''}</p>}
                <p className="tb-note">A tube, or a bar drilled before turning, has an inner diameter: boring and inside grooves start from that hole. The hole depth is measured from the bar's front end. Used by turning only.</p>
            </Section>
            <Section title="Spindle">
                <SelectField label="Spindle axis" value={t.axis} options={AXIS_NAMES} onChange={(axis) => put({ axis: axis as typeof t.axis })} />
                {mm('Highest spindle speed', t.maxRpm, (maxRpm) => put({ maxRpm }), 'rpm')}
                {mm('Lowest spindle speed', t.minRpm, (minRpm) => put({ minRpm }), 'rpm')}
                {mm('Highest speed for threading', t.maxThreadingRpm, (maxThreadingRpm) => put({ maxThreadingRpm }), 'rpm')}
                <p className="tb-note">The spindle axis points from the chuck to the free front end of the part, through the middle of its box. X0 is the spindle centre line and X a radius; Z0 is the part's front face.</p>
            </Section>
        </>
    );
}

/** The job's machine: chosen from the profiles of this computer, which are made and changed here too. */
function MachineSection({ job, set }: { job: CamJob; set: (change: Partial<CamJob>) => void }) {
    const machines = useJobs((s) => s.machines);
    useEffect(() => { void machineRequest('GET'); }, []);
    const saved = machines?.find((m) => m.id === job.machine) ?? null;
    // Typed changes are kept here until saved.
    const [draft, setDraft] = useState<Machine | null>(null);
    const machine = draft && draft.id === saved?.id ? draft : saved;
    const change = (part: Partial<Machine>) => machine && setDraft({ ...machine, ...part });
    const add = async () => {
        const fresh = newMachine(crypto.randomUUID(), `Machine ${(machines?.length ?? 0) + 1}`);
        if (await machineRequest('PUT', fresh)) {
            set({ machine: fresh.id });
        }
    };
    return (
        <Section title="Machine">
            <SelectField label="Machine" value={saved ? saved.id : ''} onChange={(id) => { setDraft(null); set({ machine: id }); }}
                options={[['', 'None: no checks'], ...(machines ?? []).map((m): [string, string] => [m.id, m.name])]} />
            {machine && (
                <>
                    <TextField label="Name" value={machine.name} onChange={(name) => change({ name })} />
                    <TextField label="Maker" value={machine.maker} onChange={(maker) => change({ maker })} />
                    {['X', 'Y', 'Z'].map((axis, i) => (
                        <NumberField key={axis} label={`${axis} travel`} unit="mm" value={machine.travel[i]}
                            onChange={(v) => change({ travel: machine.travel.map((old, k) => k === i ? Math.max(0, v) : old) as Machine['travel'] })} />
                    ))}
                    <NumberField label="Highest spindle speed" unit="rpm" value={machine.maxRpm} onChange={(v) => change({ maxRpm: Math.max(0, v) })} />
                    <NumberField label="Highest feedrate" unit="mm/min" value={machine.maxFeed ?? 0} onChange={(v) => change({ maxFeed: Math.max(0, v) })} />
                    <SelectField label="Output" value={machine.post} options={[['grbl', 'GRBL milling']]} onChange={() => { }} />
                    <p className="tb-note">3-axis milling. New operations start within the highest speed and feedrate, whatever the tool's library entry says. A value of 0 is not checked. Machines are kept on this computer, for all projects.</p>
                </>
            )}
            <div className="cam-actions">
                <button type="button" className="sk-small" onClick={() => void add()}>New machine</button>
                {machine && <button type="button" className="sk-small" disabled={!draft || draft.id !== saved?.id}
                    onClick={() => void machineRequest('PUT', machine).then((ok) => ok && setDraft(null))}>Save machine</button>}
                {saved && <button type="button" className="sk-small"
                    onClick={() => void machineRequest('DELETE', saved).then((ok) => ok && set({ machine: '' }))}>Remove machine</button>}
            </div>
        </Section>
    );
}

const HEIGHT_LABELS: [Height['mode'], string][] = [
    ['retract', 'From retract height'], ['feed', 'From feed height'], ['top', 'From top'], ['bottom', 'From bottom'],
    ['hole top', 'From hole top'], ['hole bottom', 'From hole bottom'], ['contour', 'From selected contours'], ['selection', 'From a face, edge or point'], ['model top', 'From model top'],
    ['model bottom', 'From model bottom'], ['stock top', 'From stock top'], ['stock bottom', 'From stock bottom'], ['origin', 'Absolute (from origin)'],
];
// A height cannot refer to itself or to one above it in the chain.
// References to picked geometry that an operation type does not have.
const SURFACE_ONLY: Height['mode'][] = ['hole top', 'hole bottom', 'contour'];
const NOT_PICKED: Record<MillOperationType, Height['mode'][]> = {
    face: ['hole top', 'hole bottom', 'contour'], drill: ['contour'], contour2d: ['hole top', 'hole bottom'], pocket2d: ['hole top', 'hole bottom'],
    bore: ['contour'], circular: ['contour'], adaptive2d: ['hole top', 'hole bottom'],
    chamfer2d: ['hole top', 'hole bottom'], slot: ['hole top', 'hole bottom'], thread: ['contour'], trace: ['hole top', 'hole bottom'],
    pocket3d: SURFACE_ONLY, parallel3d: SURFACE_ONLY, contour3d: SURFACE_ONLY, horizontal3d: SURFACE_ONLY, radial3d: SURFACE_ONLY, spiral3d: SURFACE_ONLY, scallop3d: SURFACE_ONLY, pencil3d: SURFACE_ONLY, ramp3d: SURFACE_ONLY, adaptive3d: SURFACE_ONLY, morphedSpiral3d: SURFACE_ONLY, project3d: ['hole top', 'hole bottom'], morph3d: ['hole top', 'hole bottom'], flow3d: ['hole top', 'hole bottom'],
};
const BARRED: Record<HeightName, Height['mode'][]> = {
    clearance: [], retract: ['retract'], feed: ['retract', 'feed'], top: ['retract', 'feed', 'top'], bottom: ['retract', 'feed', 'bottom'],
};

const WHAT: Record<MillOperationType, { tool: string; box: string; note: string }> = {
    face: { tool: 'Choose a milling tool with a flat end.', box: '', note: '' },
    drill: {
        tool: 'Choose a drill, or another tool that cuts straight down.', box: 'Holes',
        note: 'Click the walls or the round edges of holes that run along the tool, or points to drill at. A point has no depth of its own: set the bottom height for it.',
    },
    contour2d: {
        tool: 'Choose a milling tool.', box: 'Contour faces',
        note: 'Click an edge or an upright wall to cut along the closed outline it belongs to, or a flat face square to the tool to go around the outside of it and inside its openings. Or tick whole sketches below: the tool goes around the outside of each closed outline and inside one within another, and beside an open line on its left, looking from its first point to its last.',
    },
    adaptive2d: {
        tool: 'Choose a milling tool with a flat end.', box: 'Pocket floors',
        note: 'Click the floor of each pocket, one of its walls, or an edge of its outline. The pocket is cleared from the middle outwards in light cuts, around any islands standing on the floor.',
    },
    chamfer2d: {
        tool: 'Choose a chamfer mill, or another tool with a tapered end.', box: 'Contour faces',
        note: 'Click the sharp edges to break, an upright wall above them, or a flat face to take all its outlines. The chamfer is cut at the height of the edge.',
    },
    slot: {
        tool: 'Choose a milling tool as wide as the slot.', box: 'Slot floors',
        note: 'Click the floor of each slot, one of its walls, or an edge of its outline. The tool runs along the middle of the slot only.',
    },
    thread: {
        tool: 'Choose a thread mill smaller than the holes.', box: 'Holes',
        note: 'Click the walls or the round edges of holes that run along the tool. The hole\'s diameter is taken as the thread\'s largest diameter.',
    },
    trace: {
        tool: 'Choose a milling tool.', box: 'Contours',
        note: 'Click the edges to follow, or tick whole sketches below. The tip of the tool runs along them at their own height plus the axial offset; lines that meet are followed in one run.',
    },
    pocket3d: { tool: 'Choose a milling tool for roughing.', box: '', note: 'Roughing: the stock around and above the part is cleared level by level, leaving the stock to leave on every surface.' },
    parallel3d: { tool: 'Choose a ball end mill, or another milling tool.', box: '', note: 'Finishing: parallel passes over the whole part, each following its surface.' },
    contour3d: { tool: 'Choose a milling tool.', box: '', note: 'Finishing for steep walls: passes around the part at fixed heights, from the top down.' },
    horizontal3d: { tool: 'Choose a milling tool with a flat end.', box: '', note: 'Finishing for flat areas: every level face of the part is cleared at its own height.' },
    radial3d: { tool: 'Choose a ball end mill, or another milling tool.', box: '', note: 'Finishing: passes out from a centre like spokes, each following the surface.' },
    scallop3d: { tool: 'Choose a ball end mill, or another milling tool.', box: '', note: 'Finishing: passes inwards from the part\'s edge, an even distance apart measured along the surface. Walls steeper than about 80 degrees are left to Contour.' },
    adaptive3d: { tool: 'Choose a flat or bull nose end mill.', box: '', note: 'Roughing: the stock around and above the part is cleared level by level with an even load on the tool, leaving the stock to leave on every surface. Places too small for the entry helix are left.' },
    morphedSpiral3d: { tool: 'Choose a ball end mill, or another milling tool.', box: '', note: 'Finishing: one spiral that starts as the part\'s outline and winds inwards along the surface. Where the outline splits around a boss or a hole, further spirals start.' },
    ramp3d: { tool: 'Choose a milling tool.', box: '', note: 'Finishing for steep walls: the tool ramps down along the wall without stopping, in place of stepping from level to level. Shallow areas and floors are left to Scallop, Parallel or Horizontal.' },
    project3d: {
        tool: 'Choose a ball end mill, or another milling tool.', box: 'Contours',
        note: 'Click edges of the part, or tick whole sketches below. The tool follows them as seen from above, its tip riding on the part below: an axial offset below 0 cuts into the part by that much.',
    },
    morph3d: {
        tool: 'Choose a ball end mill, or another milling tool.', box: 'Contours',
        note: 'Click edges of the part, or tick whole sketches below, that make two lines, both open or both closed. The passes are spread between the two, each a blend of them, with the tool riding on the part.',
    },
    flow3d: {
        tool: 'Choose a ball end mill, or another milling tool.', box: 'Faces',
        note: 'Click faces of the part. The passes follow each face\'s own directions, along U or along V, spread evenly across it from one edge to the other, with the tool riding on the part. Where the face is trimmed, only the part of the pass on it is cut.',
    },
    pencil3d: { tool: 'Choose a ball end mill.', box: '', note: 'Finishing: one pass along the inside corners the tool cannot reach into, where two surfaces meet.' },
    spiral3d: { tool: 'Choose a ball end mill, or another milling tool.', box: '', note: 'Finishing: one spiral pass, or circles, around a centre, following the surface.' },
    bore: {
        tool: 'Choose a milling tool smaller than the holes.', box: 'Holes',
        note: 'Click the walls or the round edges of holes that run along the tool. Each is made from solid by helixes, out to its wall.',
    },
    circular: {
        tool: 'Choose a milling tool smaller than the holes.', box: 'Holes',
        note: 'Click the walls or the round edges of holes that run along the tool. The holes must already be open: the tool goes straight down the middle.',
    },
    pocket2d: {
        tool: 'Choose a milling tool with a flat end.', box: 'Pocket floors',
        note: 'Click the floor of each pocket, one of its walls, or an edge of its outline, or tick whole sketches below whose closed outlines bound pockets (one inside another is an island). The pocket is cleared inside the outline, around any islands standing on the floor.',
    },
};

/** Publishes the heights' selection boxes to the view while the Heights tab is open. */
function HeightBoxes({ editing, fields, values, put }: { editing: Editing; fields: Field[]; values: Values; put: (name: HeightName, items: PickItem[]) => void }) {
    const part = useStudio((s) => s.history?.parts.find((p) => p.id === editing.job.part) ?? null);
    const tool = useMemo(() => ({ id: 'cam-heights', label: 'Heights', icon: '' }) as ToolDef, []);
    const ctx = useMemo((): Ctx => ({ part, project: null, edit: null }), [part]);
    usePickBoxes(tool, ctx, fields, values, (next) => {
        for (const field of fields) {
            if (next[field.key] !== values[field.key]) {
                put(field.key as HeightName, next[field.key] as PickItem[]);
            }
        }
    });
    return null;
}

/** The selection box of a contour's tabs placed at picked points (shown in its Tabs section). */
const TAB_FIELD: Field = { key: 'tabPoints', label: 'Tab positions', kind: 'pick', entities: ['vertex', 'edge', 'face'], multi: true, spot: 'point', pickWhat: 'edges or spots on faces' };
const tabItems = (op: ContourOperation): PickItem[] => (op.contour.tabPoints ?? []).map((t) => ({ kind: t.kind, at: [...t.at] }) as PickItem);
const tabPicks = (items: PickItem[]) => items.flatMap((i) => i.kind === 'ref' ? [] : [{ kind: i.kind, at: [...i.at] as Vec3 }]);

/** The selection boxes of the Linking tab's Entry positions and Pre-drilled positions sections. */
const ENTRY_FIELD: Field = { key: 'entryPoints', label: 'Entry positions', kind: 'pick', entities: ['vertex', 'edge', 'face'], multi: true, spot: 'point', pickWhat: 'edges or spots on faces' };
const DRILLED_FIELD: Field = { key: 'predrilledPoints', label: 'Pre-drilled positions', kind: 'pick', entities: ['vertex', 'edge', 'face'], multi: true, spot: 'centre', pickWhat: 'the edges or walls of the holes' };
const pointItems = (points: PickedPoint[] | undefined): PickItem[] => (points ?? []).map((t) => ({ kind: t.kind, at: [...t.at] }) as PickItem);

/** Entry positions and pre-drilled holes clicked on the part, each in its own ticked section; clicks go into the ticked boxes. */
function EntrySections({ editing, p, put, notes }: { editing: Editing; p: StayDownOptions; put: (change: StayDownOptions) => void; notes: { entry: string; drilled: string } }) {
    const part = useStudio((s) => s.history?.parts.find((x) => x.id === editing.job.part) ?? null);
    const tool = useMemo(() => ({ id: 'cam-entries', label: 'Entry positions', icon: '' }) as ToolDef, []);
    const ctx = useMemo((): Ctx => ({ part, project: null, edit: null }), [part]);
    const fields = useMemo(() => [...(p.entryPositions ? [ENTRY_FIELD] : []), ...(p.predrilled ? [DRILLED_FIELD] : [])], [p.entryPositions, p.predrilled]);
    const values = useMemo((): Values => ({ entryPoints: pointItems(p.entryPoints), predrilledPoints: pointItems(p.predrilledPoints) }), [p.entryPoints, p.predrilledPoints]);
    usePickBoxes(tool, ctx, fields, values, (next) => {
        if (next.entryPoints !== values.entryPoints) {
            put({ entryPoints: tabPicks(next.entryPoints as PickItem[]) });
        } else if (next.predrilledPoints !== values.predrilledPoints) {
            put({ predrilledPoints: tabPicks(next.predrilledPoints as PickItem[]) });
        }
    });
    return (
        <>
            <Section title="Entry positions" tick={!!p.entryPositions} onTick={(entryPositions) => put({ entryPositions, entryPoints: p.entryPoints ?? [] })}>
                <div className="cam-model-box">
                    <PickList field={ENTRY_FIELD} values={values} change={(_key, items) => put({ entryPoints: tabPicks(items as PickItem[]) })} />
                </div>
                <p className="tb-note">{notes.entry}</p>
            </Section>
            <Section title="Pre-drilled positions" tick={!!p.predrilled} onTick={(predrilled) => put({ predrilled, predrilledPoints: p.predrilledPoints ?? [] })}>
                <div className="cam-model-box">
                    <PickList field={DRILLED_FIELD} values={values} change={(_key, items) => put({ predrilledPoints: tabPicks(items as PickItem[]) })} />
                </div>
                <p className="tb-note">{notes.drilled}</p>
            </Section>
        </>
    );
}

/** The selection box of an operation: clicks on the part's faces go into it while this tab is open. */
function GeometryPicks({ editing, op, set }: { editing: Editing; op: DrillOperation | ContourOperation | PocketOperation | BoreOperation | CircularOperation | AdaptiveOperation | ChamferOperation | SlotOperation | ThreadOperation | TraceOperation | ProjectOperation | MorphOperation | FlowOperation; set: (change: Partial<CamOperation>) => void }) {
    const part = useStudio((s) => s.history?.parts.find((p) => p.id === editing.job.part) ?? null);
    const field = useMemo((): Field => ({ key: 'faces', label: WHAT[op.type].box, kind: 'pick', entities: op.type === 'drill' ? ['edge', 'face', 'vertex'] : op.type === 'trace' || onLines(op) ? ['edge'] : onFaces(op) ? ['face'] : ['edge', 'face'], multi: true }), [op.type]);
    const tool = useMemo(() => ({ id: `cam-${op.type}-geometry`, label: field.label, icon: '' }) as ToolDef, [op.type]);
    const ctx = useMemo((): Ctx => ({ part, project: null, edit: null }), [part]);
    // A contour's tab positions are a second box, filled while its Tabs section asks for points; a selection
    // machining boundary another, in the Machining boundary section.
    const tabsAtPoints = op.type === 'contour2d' && !!op.contour.tabs && op.contour.tabPositioning === 'points';
    const bounded = takesBoundary(op) && op.boundary?.mode === 'selection';
    const fields = useMemo(() => [field, ...(tabsAtPoints ? [TAB_FIELD] : []), ...(bounded ? [BOUNDARY_FIELD] : [])], [field, tabsAtPoints, bounded]);
    const values = useMemo((): Values => ({
        faces: [...itemsOf(op.geometry.edges, op.geometry.faces), ...(op.geometry.points ?? []).map((at): PickItem => ({ kind: 'vertex', at: [...at] }))],
        tabPoints: op.type === 'contour2d' ? tabItems(op) : [],
        boundaryPicks: boundaryItems(op.boundary),
    }), [op.geometry, op.type === 'contour2d' ? op.contour.tabPoints : null, op.boundary]);
    const put = (items: Values[string]) => set({
        geometry: {
            ...op.geometry,
            faces: faceRefs(items as PickItem[]), edges: edgePoints(items as PickItem[]),
            points: (items as PickItem[]).flatMap((i) => i.kind === 'vertex' ? [[...i.at]] : []),
        },
    } as Partial<CamOperation>);
    usePickBoxes(tool, ctx, fields, values, (next) => {
        if (next.faces !== values.faces) {
            put(next.faces);
        } else if (op.type === 'contour2d' && next.tabPoints !== values.tabPoints) {
            set({ contour: { ...op.contour, tabPoints: tabPicks(next.tabPoints as PickItem[]) } });
        } else if (bounded && next.boundaryPicks !== values.boundaryPicks) {
            set({ boundary: { ...newBoundary(), ...op.boundary, ...boundaryPicks(next.boundaryPicks as PickItem[]) } });
        }
    });
    return (
        <>
            <div className="cam-model-box">
                <PickList field={field} values={values} change={(_key, items) => put(items)} />
            </div>
            {op.type !== 'drill' && op.type !== 'bore' && op.type !== 'circular' && op.type !== 'thread' && op.type !== 'trace' && !onLines(op) && !onFaces(op) && (
                <>
                    <button type="button" className="sk-small cam-library" disabled title="Not built yet">Reverse</button>
                    <fieldset disabled title="An edge or wall always brings the whole closed outline it belongs to">
                        <CheckField label="Tangent propagation" value onChange={() => { }} />
                    </fieldset>
                    <fieldset disabled title="Not built yet">
                        <CheckField label="Propagate along Z" value={false} onChange={() => { }} />
                    </fieldset>
                </>
            )}
            <p className="tb-note">{WHAT[op.type].note}</p>
        </>
    );
}

/** Whole sketches of the part chosen as lines to follow, a tick each. */
function SketchPicks({ editing, op, set }: { editing: Editing; op: TraceOperation | ProjectOperation | MorphOperation | ContourOperation | PocketOperation; set: (change: Partial<CamOperation>) => void }) {
    const parts = useStudio((s) => s.history?.parts);
    const raw = parts?.find((p) => p.id === editing.job.part);
    const sketches = (raw ? effectivePart(raw, parts ?? []).features ?? [] : []).filter((f) => f.op === 'sketch');
    const chosen = op.geometry.sketches ?? [];
    const gone = chosen.filter((id) => !sketches.some((f) => f.id === id));
    const choose = (id: string, on: boolean) => {
        const next = on ? [...chosen.filter((x) => x !== id), id] : chosen.filter((x) => x !== id);
        const { sketches: _old, ...rest } = op.geometry;
        set({ geometry: next.length ? { ...rest, sketches: next } : rest } as Partial<CamOperation>);
    };
    return (
        <Section title="Sketches">
            {sketches.map((f) => <CheckField key={f.id} label={featureName(f)} value={chosen.includes(f.id)} onChange={(on) => choose(f.id, on)} />)}
            {gone.map((id) => <CheckField key={id} label="A sketch no longer in the part (untick to drop it)" value onChange={() => choose(id, false)} />)}
            {!sketches.length && <p className="tb-note">This part has no sketches.</p>}
            {op.type === 'contour2d' && (
                <CheckField label="Reverse (tool on the other side of the sketch lines)" value={!!op.contour.reverse} onChange={(reverse) => set({ contour: { ...op.contour, reverse } })} />
            )}
        </Section>
    );
}

/** The selection box of a selection machining boundary: faces (their shadow seen along the tool) and edges (closed loops). */
const BOUNDARY_FIELD: Field = { key: 'boundaryPicks', label: 'Boundary faces and edges', kind: 'pick', entities: ['edge', 'face'], multi: true, pickWhat: 'faces or the edges of closed loops' };
const boundaryItems = (b: MachiningBoundary | undefined): PickItem[] => itemsOf(b?.edges, b?.faces);
const boundaryPicks = (items: PickItem[]): Pick<MachiningBoundary, 'faces' | 'edges'> => ({ faces: faceRefs(items), edges: edgePoints(items) });

/** Publishes the boundary's selection box to the view, for a strategy with nothing else to pick. */
function BoundaryBox({ editing, op, put }: { editing: Editing; op: MillOperation; put: (change: Partial<MachiningBoundary>) => void }) {
    const part = useStudio((s) => s.history?.parts.find((p) => p.id === editing.job.part) ?? null);
    const tool = useMemo(() => ({ id: `cam-${op.type}-boundary`, label: 'Machining boundary', icon: '' }) as ToolDef, [op.type]);
    const ctx = useMemo((): Ctx => ({ part, project: null, edit: null }), [part]);
    const fields = useMemo(() => [BOUNDARY_FIELD], []);
    const values = useMemo((): Values => ({ boundaryPicks: boundaryItems(op.boundary) }), [op.boundary]);
    usePickBoxes(tool, ctx, fields, values, (next) => {
        if (next.boundaryPicks !== values.boundaryPicks) {
            put(boundaryPicks(next.boundaryPicks as PickItem[]));
        }
    });
    return null;
}

/** The operations above this one in the job that cut (milling operations), for rest material from chosen ones. */
function operationsAbove(editing: Editing): { id: string; name: string }[] {
    const all = editing.job.operations;
    const at = editing.operation ? all.findIndex((o) => o.id === editing.operation!.id) : -1;
    return (at >= 0 ? all.slice(0, at) : all).filter((o) => !isTurnOperation(o) && o.type !== 'manualNc')
        .map((o) => ({ id: o.id, name: o.suppressed ? `${o.name} (suppressed, not counted)` : o.name }));
}

/** The machining boundary and slope limits of a 3D strategy: where it may cut, seen along the tool. */
/** Passes options added after operations were first saved: shown with these (off) values until changed. */
const LATER_PASSES: Partial<Record<string, Record<string, number | boolean | string>>> = {
    parallel3d: { perpendicularPasses: false },
    contour3d: { orderBottomUp: false, flatAreaDetection: false },
    horizontal3d: { axialPasses: false, maxStepdown: 1, stepdowns: 1, orderByDepth: false },
    spiral3d: { spiralMode: 'spiral' },
    pencil3d: { overthickness: 0 },
};

/** The 3D strategies that link their passes by the retraction policy (link3d.ts linkTo). */
const RETRACTING: readonly string[] = ['parallel3d', 'radial3d', 'scallop3d', 'pencil3d', 'spiral3d', 'morphedSpiral3d', 'morph3d', 'flow3d', 'project3d', 'contour3d', 'ramp3d'];

/** The roughing strategies: rest material from earlier operations is cleared level by level. */
const REST_SOURCE_ROUGH: readonly string[] = ['pocket3d', 'adaptive3d'];

function Limits({ editing, op, set }: { editing: Editing; op: MillOperation; set: (change: Partial<CamOperation>) => void }) {
    const parts = useStudio((s) => s.history?.parts);
    const raw = parts?.find((p) => p.id === editing.job.part);
    const sketches = (raw ? effectivePart(raw, parts ?? []).features ?? [] : []).filter((f) => f.op === 'sketch');
    const b = { ...newBoundary(), ...op.boundary };
    const s = { ...newSlope(), ...op.slope };
    const putBoundary = (change: Partial<MachiningBoundary>) => set({ boundary: { ...b, ...change } });
    const putSlope = (change: Partial<SlopeLimit>) => set({ slope: { ...s, ...change } });
    // Off is saved as null, so the server takes it off; first ticked it starts from twice the tool's diameter.
    const r = op.rest ?? newRest(num(op.tool.body, 'diameter') * unitScale(op.tool));
    const putRest = (change: Partial<RestMachining>) => set({ rest: { ...r, ...change } });
    const fromTool = !takesRestSource(op) || (r.source ?? 'tool') === 'tool';
    const above = operationsAbove(editing);
    const restOps = r.operations ?? [];
    const chooseOp = (id: string, on: boolean) => putRest({ operations: on ? [...restOps.filter((x) => x !== id), id] : restOps.filter((x) => x !== id) });
    const chosen = b.sketches ?? [];
    const gone = chosen.filter((id) => !sketches.some((f) => f.id === id));
    const choose = (id: string, on: boolean) => putBoundary({ sketches: on ? [...chosen.filter((x) => x !== id), id] : chosen.filter((x) => x !== id) });
    return (
        <>
            <Section title="Machining boundary">
                <SelectField label="Boundary" value={b.mode} onChange={(mode) => putBoundary({ mode: mode as MachiningBoundary['mode'] })}
                    options={[['none', 'None'], ['box', 'Bounding box'], ['silhouette', 'Silhouette'], ['selection', 'Selection']]} />
                {b.mode === 'box' && <p className="tb-note">The rectangle of the model's box, seen along the tool.</p>}
                {b.mode === 'silhouette' && <p className="tb-note">The outline of the part seen along the tool. Holes through the part are not part of it.</p>}
                {b.mode === 'selection' && (
                    <>
                        {!('geometry' in op) && <BoundaryBox editing={editing} op={op} put={putBoundary} />}
                        <div className="cam-model-box">
                            <PickList field={BOUNDARY_FIELD} values={{ boundaryPicks: boundaryItems(op.boundary) }} change={(_key, items) => putBoundary(boundaryPicks(items as PickItem[]))} />
                        </div>
                        {sketches.map((f) => <CheckField key={f.id} label={featureName(f)} value={chosen.includes(f.id)} onChange={(on) => choose(f.id, on)} />)}
                        {gone.map((id) => <CheckField key={id} label="A sketch no longer in the part (untick to drop it)" value onChange={() => choose(id, false)} />)}
                        <p className="tb-note">Click faces of the part: the area is what they cover seen along the tool. Click edges that close into loops, or tick sketches with closed outlines: an outline inside another is a hole.</p>
                    </>
                )}
                {b.mode !== 'none' && (
                    <>
                        <SelectField label="Tool containment" value={b.containment} onChange={(containment) => putBoundary({ containment: containment as MachiningBoundary['containment'] })}
                            options={[['inside', 'Tool inside the boundary'], ['center', 'Tool centre on the boundary'], ['outside', 'Tool outside the boundary']]} />
                        <NumberField label="Additional offset" unit="mm" value={b.offset} onChange={(offset) => putBoundary({ offset })} />
                    </>
                )}
            </Section>
            {takesSlope(op) && (
                <Section title="Slope" tick={s.on} onTick={(on) => putSlope({ on })}>
                    <NumberField label="From slope angle" unit="deg" value={s.from} onChange={(from) => putSlope({ from })} />
                    <NumberField label="To slope angle" unit="deg" value={s.to} onChange={(to) => putSlope({ to })} />
                    <p className="tb-note">Only where the surface under the tool slopes within these angles is cut: 0 is level, 90 upright.</p>
                </Section>
            )}
            {takesRest(op) && (
                <Section title="Rest machining" tick={!!op.rest} onTick={(on) => set({ rest: on ? r : null })}>
                    {takesRestSource(op) && (
                        <SelectField label="Rest material source" value={r.source ?? 'tool'} onChange={(source) => putRest({ source: source as RestMachining['source'] })}
                            options={[['operations', 'From operations'], ['previous', 'From previous operations'], ['tool', 'From a rest material tool']]} />
                    )}
                    {r.source === 'operations' && above.map((o) => <CheckField key={o.id} label={o.name} value={restOps.includes(o.id)} onChange={(on) => chooseOp(o.id, on)} />)}
                    {r.source === 'operations' && !above.length && <p className="tb-note">There is no operation above this one in the job.</p>}
                    {fromTool && (
                        <>
                            <NumberField label="Rest material tool diameter" unit="mm" value={r.diameter} onChange={(diameter) => putRest({ diameter })} />
                            <NumberField label="Rest material tool corner radius" unit="mm" value={r.cornerRadius} onChange={(cornerRadius) => putRest({ cornerRadius })} />
                            <NumberField label="Rest material stock to leave" unit="mm" value={r.stockToLeave} onChange={(stockToLeave) => putRest({ stockToLeave })} />
                        </>
                    )}
                    {fromTool
                        ? <p className="tb-note">Only where an earlier, larger tool could not reach and left material is cut. Corner radius 0 is a flat end mill, half the diameter a ball. The stock to leave is what that tool left on walls and floors.</p>
                        : <p className="tb-note">Only the stock still standing after {r.source === 'operations' ? 'the ticked operations' : 'the operations above this one in the job'} (those not suppressed) is {REST_SOURCE_ROUGH.includes(op.type) ? 'cleared' : 'cut where this tool would take more than the tolerance of it'}, as the simulation works it out on its grid.{REST_SOURCE_ROUGH.includes(op.type) ? '' : ' Cusps an earlier finishing pass left count too.'}</p>}
                    <p className="tb-note">A rest material file, the tool's taper angle and shoulder length, and the rest material adjustment are not built yet.</p>
                </Section>
            )}
        </>
    );
}

function OperationForm({ editing }: { editing: Editing }) {
    const [tab, setTab] = useState<typeof TABS[number][0]>('tool');
    const preview = useJobs((s) => s.preview);
    const type = editing.type;
    const raw = editing.operation;
    // Turning operations have a form of their own (TurnForm.tsx).
    if (type === 'manualNc' || isTurnType(type) || (raw && (isTurnOperation(raw) || raw.type === 'manualNc'))) {
        return null;
    }
    const op = raw;
    const kind = OPERATION_KINDS[type].label;
    const set = (change: Partial<CamOperation>) => useJobs.setState({ editing: { ...editing, operation: { ...op!, ...change } as CamOperation } });
    const feeds = (change: Partial<MillOperation['feeds']>) => set({ feeds: { ...op!.feeds, ...change } });
    const linking = (change: Partial<MillOperation['linking']>) => set({ linking: { ...op!.linking, ...change } });
    const mm = (label: string, value: number, change: (v: number) => void, unit = 'mm') => <NumberField label={label} unit={unit} value={value} onChange={change} />;
    const rate = (label: string, value: number, change: (v: number) => void) => mm(label, value, change, 'mm/min');
    const library = (
        <button type="button" className="sk-small cam-library" onClick={chooseTool}>Library...</button>
    );
    if (!op) {
        return (
            <Form name={editing.operationName} kind={kind}>
                <Section title="Tool: none">{library}<p className="tb-note">{WHAT[type].tool}</p></Section>
            </Form>
        );
    }
    // Why this operation has no toolpath in the view, if it has none.
    const error = preview?.operations.find((o) => o.id === op.id)?.error;
    const d = num(op.tool.body, 'diameter') * unitScale(op.tool);
    const flutes = num(op.tool.body, 'number-of-flutes');
    const { feeds: f, linking: l } = op;
    // Drilling has a cycle in place of passes, and no linking of its own.
    const holes = op.type === 'drill' || op.type === 'bore' || op.type === 'circular' || op.type === 'thread';
    const shown = TABS.filter(([id]) => op.type !== 'drill' || id !== 'linking');
    const tabs = (
        <div className="cam-icon-tabs" role="tablist">
            {shown.map(([id, label, icon]) => {
                const title = id === 'passes' && op.type === 'drill' ? 'Cycle' : label;
                return (
                    <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} title={title} aria-label={title} onClick={() => setTab(id)}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">{icon}</svg>
                    </button>
                );
            })}
        </div>
    );
    const milling = op.type !== 'drill';
    // A height set from a face, an edge or a point clicked on the part: one selection box each.
    const heightField = (name: HeightName): Field => ({ key: name, label: `${name[0].toUpperCase()}${name.slice(1)} height from`, kind: 'pick', entities: ['face', 'edge', 'vertex'] });
    const heightFields = (Object.keys(BARRED) as HeightName[]).filter((name) => op.heights[name].mode === 'selection').map(heightField);
    const heightValues: Values = Object.fromEntries((Object.keys(BARRED) as HeightName[]).map((name) => {
        const pick = op.heights[name].pick;
        return [name, pick ? [{ kind: pick.kind, at: [...pick.at], ...(pick.normal ? { normal: [...pick.normal] } : {}) } as PickItem] : []];
    }));
    const putHeightPick = (name: HeightName, items: PickItem[]) => {
        const item = items[items.length - 1];
        const pick = item && item.kind !== 'ref' ? { kind: item.kind, at: [...item.at] as [number, number, number], ...(item.kind === 'face' && item.normal ? { normal: [...item.normal] as [number, number, number] } : {}) } : undefined;
        const { pick: _old, ...rest } = op.heights[name];
        set({ heights: { ...op.heights, [name]: pick ? { ...rest, pick } : rest } });
    };
    // A pocket is entered by its ramp and left straight up, so it has no lead feedrates.
    const leads = op.type === 'face' || op.type === 'contour2d' || op.type === 'bore' || op.type === 'circular' || op.type === 'adaptive2d' || op.type === 'chamfer2d' || op.type === 'thread'
        || (op.type === 'pocket2d' && op.pocket.finishingPass && !!op.pocket.leadIn?.on);
    const depths = (p: { multipleDepths: boolean; maxStepdown: number }, put: (change: { multipleDepths?: boolean; maxStepdown?: number }) => void) => (
        <>
            <CheckField label="Multiple depths" value={p.multipleDepths} onChange={(multipleDepths) => put({ multipleDepths })} />
            {p.multipleDepths && mm('Maximum roughing stepdown', p.maxStepdown, (maxStepdown) => put({ maxStepdown }))}
        </>
    );
    // Multiple depths of 2D contour and pocket, with the finishing stepdowns.
    const depths2d = (p: { multipleDepths: boolean; maxStepdown: number; finishAtFinalDepth?: boolean } & StepdownOptions,
        put: (change: { multipleDepths?: boolean; maxStepdown?: number; finishAtFinalDepth?: boolean } & StepdownOptions) => void, finishing: boolean) => (
        <>
            <CheckField label="Multiple depths" value={p.multipleDepths} onChange={(multipleDepths) => put({ multipleDepths })} />
            {p.multipleDepths && (
                <>
                    {mm('Maximum roughing stepdown', p.maxStepdown, (maxStepdown) => put({ maxStepdown }))}
                    <NumberField label="Finishing stepdowns" unit="" decimals={0} value={p.finishingStepdowns ?? 0}
                        onChange={(v) => put({ finishingStepdowns: Math.max(0, Math.round(v)), finishingStepdown: p.finishingStepdown ?? 0.2 })} />
                    {(p.finishingStepdowns ?? 0) > 0 && mm('Finishing stepdown', p.finishingStepdown ?? 0.2, (finishingStepdown) => put({ finishingStepdown }))}
                    {finishing && <CheckField label="Finish only at final depth" value={!!p.finishAtFinalDepth} onChange={(finishAtFinalDepth) => put({ finishAtFinalDepth })} />}
                    <CheckField label="Use even stepdowns" value={!!p.evenStepdowns} onChange={(evenStepdowns) => put({ evenStepdowns })} />
                </>
            )}
        </>
    );
    // Feed optimization: `sided` when the material's side is known, so inner corners can be told apart.
    const feedOptimization = (o: FeedOptimization | undefined, put: (o: FeedOptimization) => void, sided: boolean) => {
        const v = o ?? newFeedOptimization(f.cutting);
        const change = (c: Partial<FeedOptimization>) => put({ ...v, ...c });
        return (
            <Section title="Feed optimization" tick={v.on} onTick={(on) => change({ on })}>
                {mm('Maximum directional change', v.maxChange, (maxChange) => change({ maxChange }), 'deg')}
                {mm('Reduced feed radius', v.radius, (radius) => change({ radius }))}
                {mm('Reduced feed distance', v.distance, (distance) => change({ distance }))}
                {rate('Reduced feedrate', v.feed, (feed) => change({ feed }))}
                {sided && <CheckField label="Only inner corners" value={v.innerOnly} onChange={(innerOnly) => change({ innerOnly })} />}
                <p className="tb-note">
                    Where the path turns by more than the directional change, or round a curve tighter than the radius, cuts within the distance before and after
                    run at the reduced feedrate.{sided ? ' Inner corners are those with the material round the outside of the turn.' : ' Every corner counts here.'} Only level cuts are slowed.
                </p>
            </Section>
        );
    };
    const stockToLeave = (p: { stockToLeave: boolean; radialStock: number; axialStock: number }, put: (change: { stockToLeave?: boolean; radialStock?: number; axialStock?: number }) => void) => (
        <Section title="Stock to leave" tick={p.stockToLeave} onTick={(on) => put({ stockToLeave: on })}>
            {mm('Radial (wall) stock to leave', p.radialStock, (radialStock) => put({ radialStock }))}
            {mm('Axial (floor) stock to leave', p.axialStock, (axialStock) => put({ axialStock }))}
        </Section>
    );
    const directions: [string, string][] = [['climb', 'Climb'], ['conventional', 'Conventional']];
    // The 3D finishing strategies' retraction policy, safe distance and stay-down distance (link3d.ts linkTo).
    const retracting = RETRACTING.includes(op.type);
    const policy = l.retraction ?? 'full';
    const rapids = (
        <Section title="Linking">
            {retracting && <SelectField label="Retraction policy" value={policy} onChange={(v) => linking({ retraction: v as typeof policy, safeDistance: l.safeDistance ?? 2 })}
                options={[['full', 'Full retraction'], ['minimum', 'Minimum retraction'], ['shortest', 'Shortest path']]} />}
            {retracting && policy !== 'full' && mm('Safe distance', l.safeDistance ?? 2, (safeDistance) => linking({ safeDistance: Math.max(0, safeDistance) }))}
            <SelectField label="High feedrate mode" value={l.rapidMode} onChange={(v) => linking({ rapidMode: v as typeof l.rapidMode })}
                options={[['preserve', 'Preserve rapid movement'], ['axial-radial', 'Preserve axial and radial rapid movement'], ['axial', 'Preserve axial rapid movement'],
                    ['radial', 'Preserve radial rapid movement'], ['single', 'Preserve single axis rapid movement'], ['always', 'Always use high feed']]} />
            {l.rapidMode !== 'preserve' && rate('High feedrate', l.highFeed, (highFeed) => linking({ highFeed }))}
            <CheckField label="Allow rapid retract" value={l.rapidRetract} onChange={(rapidRetract) => linking({ rapidRetract })} />
            {retracting && op.type !== 'project3d' && mm('Maximum stay-down distance', l.keepDown ? l.stayDown : 0, (v) => linking({ keepDown: v > 0, stayDown: Math.max(0, v) }))}
            {retracting && (
                <p className="tb-note">
                    {op.type !== 'project3d' && l.keepDown && l.stayDown > 0
                        ? 'Between passes no farther apart than the stay-down distance the tool stays down, following the part; otherwise, ' : 'Between passes '}
                    {policy === 'full' ? 'it goes up to the retract height, across and down again.'
                        : policy === 'minimum' ? 'it goes straight up only as high as the way across needs to clear the part and the stock left by the operations before by the safe distance, across, and down.'
                            : 'it goes up by the safe distance and straight across to the next pass where that line keeps the safe distance from the part and the stock left by the operations before, otherwise as minimum retraction.'}
                    {policy === 'full' ? '' : ' Never above the retract height.'}
                </p>
            )}
            {op.type === 'face' && <CheckField label="Keep tool down" value={l.keepDown} onChange={(keepDown) => linking({ keepDown })} />}
            {op.type === 'face' && l.keepDown && mm('Maximum stay-down distance', l.stayDown, (stayDown) => linking({ stayDown }))}
            {(op.type === 'contour2d' || op.type === 'pocket2d') && (() => {
                const p = op.type === 'contour2d' ? op.contour : op.pocket;
                const put = (change: StayDownOptions) => set((op.type === 'contour2d' ? { contour: { ...op.contour, ...change } } : { pocket: { ...op.pocket, ...change } }) as Partial<CamOperation>);
                return (
                    <>
                        <CheckField label="Keep tool down" value={!!p.keepToolDown} onChange={(keepToolDown) => put({ keepToolDown, stayDownDistance: p.stayDownDistance ?? 50, liftHeight: p.liftHeight ?? 0 })} />
                        {p.keepToolDown && mm('Maximum stay-down distance', p.stayDownDistance ?? 50, (stayDownDistance) => put({ stayDownDistance }))}
                        {p.keepToolDown && mm('Lift height', p.liftHeight ?? 0, (liftHeight) => put({ liftHeight }))}
                        {p.keepToolDown && <p className="tb-note">Between passes the tool stays at the level, or the lift height above it, where the straight way across has already been cut; otherwise it retracts.</p>}
                    </>
                );
            })()}
            {op.type === 'adaptive2d' && (() => {
                const p = op.adaptive;
                const put = (change: Partial<typeof p>) => set({ adaptive: { ...p, ...change } });
                return (
                    <>
                        {mm('Maximum stay-down distance', p.stayDownDistance ?? 0, (stayDownDistance) => put({ stayDownDistance }))}
                        {p.stayDownDistance === undefined && <p className="tb-note">Saved before this setting: no limit until a value is set.</p>}
                        {mm('Lift height', p.liftHeight, (liftHeight) => put({ liftHeight }))}
                        {rate('No-engagement feedrate', p.noEngagementFeed, (noEngagementFeed) => put({ noEngagementFeed }))}
                    </>
                );
            })()}
        </Section>
    );
    return (
        <Form name={editing.operationName} kind={kind} tabs={tabs}>
            {error && <p className="cam-error">No toolpath: {error}</p>}
            {tab === 'tool' && (
                <>
                    <Section title={`Tool: T${num(op.tool.nc, 'number')} ${op.tool.description || op.tool.type}`}>
                        {library}
                        <div className="cam-op-tool"><ToolPreview tool={op.tool} /></div>
                        <SelectField label="Coolant" value={f.coolant || 'disabled'} options={COOLANTS} onChange={(coolant) => feeds({ coolant })} />
                    </Section>
                    {takesShaftHolder(op) && (() => {
                        // The mode alone turns the check on and off: absent or null is Disabled, as before the check existed.
                        const sh = op.shaftHolder ?? { ...newShaftHolder(), mode: 'disabled' as const };
                        const put = (change: Partial<ShaftHolder>) => set({ shaftHolder: { ...sh, ...change } });
                        const k = unitScale(op.tool);
                        const shaft = num(op.tool.body, 'body-length') > Math.max(num(op.tool.body, 'shoulder-length'), num(op.tool.body, 'flute-length'));
                        const holder = !!op.tool.holder?.sections.length;
                        return (
                            <Section title="Shaft & holder">
                                <SelectField label="Shaft and holder mode" value={sh.mode} onChange={(v) => put({ mode: v as ShaftHolder['mode'] })}
                                    options={[['disabled', 'Disabled'], ['trim', 'Trimmed'], ['detect', 'Detect tool length'], ['fail', 'Fail on collision']]} />
                                {sh.mode !== 'disabled' && (
                                    <>
                                        <CheckField label="Use shaft" value={sh.useShaft} onChange={(useShaft) => put({ useShaft })} />
                                        {sh.useShaft && mm('Shaft clearance', sh.shaftClearance, (shaftClearance) => put({ shaftClearance: Math.max(0, shaftClearance) }))}
                                        <CheckField label="Use holder" value={sh.useHolder} onChange={(useHolder) => put({ useHolder })} />
                                        {sh.useHolder && mm('Holder clearance', sh.holderClearance, (holderClearance) => put({ holderClearance: Math.max(0, holderClearance) }))}
                                        <p className="tb-note">
                                            {sh.mode === 'trim' ? 'Cuts where the shaft or holder would come nearer the part than its clearance are left out; the tool goes up and across around them.'
                                                : sh.mode === 'detect' ? 'The toolpath is kept; its warnings say how much further out of the holder the tool must stand for the holder to keep its clearance.'
                                                    : 'Planning stops where the shaft or holder would come nearer the part than its clearance.'}
                                            {' '}The shaft runs from the shoulder up to the holder ({Number((num(op.tool.body, 'body-length') * k).toFixed(4))} mm above the tip).
                                            {!shaft && sh.useShaft ? ' This tool has no length below the holder above its shoulder, so there is no shaft to check.' : ''}
                                            {!holder && sh.useHolder ? ' This tool has no holder in the library, so there is no holder to check.' : ''}
                                        </p>
                                    </>
                                )}
                            </Section>
                        );
                    })()}
                    <Section title="Feed & speed">
                        {mm('Spindle speed', f.rpm, (rpm) => feeds({ rpm }), 'rpm')}
                        <NumberField label="Surface speed" unit="m/min" decimals={4} value={surfaceSpeed(d, f.rpm, 'millimeters')} onChange={(v) => feeds({ rpm: rpmForSurfaceSpeed(d, v, 'millimeters') })} />
                        {milling && rate('Cutting feedrate', f.cutting, (cutting) => feeds(leads ? { cutting } : { cutting, leadIn: cutting, leadOut: cutting }))}
                        {milling && flutes > 0 && <NumberField label="Feed per tooth" unit="mm" decimals={7} value={feedPerTooth(f.cutting, f.rpm, flutes)} onChange={(v) => feeds({ cutting: v * f.rpm * flutes })} />}
                        {leads && rate('Lead-in feedrate', f.leadIn, (leadIn) => feeds({ leadIn }))}
                        {leads && rate('Lead-out feedrate', f.leadOut, (leadOut) => feeds({ leadOut }))}
                        {rate(op.type === 'pocket2d' || op.type === 'adaptive2d' || (op.type === 'contour2d' && op.contour.ramp) ? 'Ramp and plunge feedrate' : 'Plunge feedrate', f.plunge, (plunge) => feeds({ plunge }))}
                        {op.type === 'drill' && rate('Retract feedrate', f.retract ?? f.plunge, (retract) => feeds({ retract }))}
                        <NumberField label="Feed per revolution" unit="mm" decimals={7} value={f.rpm > 0 ? f.plunge / f.rpm : 0} onChange={(v) => feeds({ plunge: v * f.rpm })} />
                    </Section>
                </>
            )}
            {tab === 'geometry' && onSurface(op) && (
                <>
                    <p className="tb-note">{WHAT[op.type].note}{takesBoundary(op) && op.boundary?.mode === 'selection' ? '' : ' There is nothing to pick on the part.'}{takesBoundary(op) ? '' : ' A machining boundary and slope limits are not built for it yet.'}</p>
                    {takesBoundary(op) && <Limits editing={editing} op={op} set={set} />}
                </>
            )}
            {tab === 'geometry' && op.type === 'face'
                && <p className="tb-note">Facing covers the outline of the job's stock. Choosing stock contours and a tool orientation of the operation's own are not built yet.</p>}
            {tab === 'geometry' && 'geometry' in op && (
                <>
                    <Section title={holes ? 'Holes' : op.type === 'trace' || onLines(op) ? 'Contours' : onFaces(op) ? 'Faces' : 'Model'}>
                        <GeometryPicks editing={editing} op={op} set={set} />
                        {op.type === 'drill' && (
                            <>
                                <CheckField label="Select same diameter" value={op.drill.sameDiameter} onChange={(sameDiameter) => set({ drill: { ...op.drill, sameDiameter } })} />
                                <CheckField label="Auto-merge hole segments" value={op.drill.mergeSegments ?? DRILL_LATER.mergeSegments} onChange={(mergeSegments) => set({ drill: { ...op.drill, mergeSegments } })} />
                            </>
                        )}
                    </Section>
                    {(op.type === 'trace' || op.type === 'project3d' || op.type === 'morph3d' || op.type === 'contour2d' || op.type === 'pocket2d') && <SketchPicks editing={editing} op={op} set={set} />}
                    {op.type === 'contour2d' && (() => {
                        const p = op.contour;
                        const put = (change: Partial<typeof p>) => set({ contour: { ...p, ...change } });
                        return (
                            <Section title="Open lines">
                                {mm('Tangential extension distance', p.tangentialExtension ?? 0, (tangentialExtension) => put({ tangentialExtension }))}
                                <CheckField label="Separate tangential end extension" value={!!p.separateEndExtension} onChange={(separateEndExtension) => put({ separateEndExtension, tangentialEndExtension: p.tangentialEndExtension ?? p.tangentialExtension ?? 0 })} />
                                {p.separateEndExtension && mm('Tangential end extension distance', p.tangentialEndExtension ?? 0, (tangentialEndExtension) => put({ tangentialEndExtension }))}
                                <p className="tb-note">Open sketch lines are carried on straight past their ends by these distances before the tool runs beside them.</p>
                            </Section>
                        );
                    })()}
                    {takesBoundary(op) && <Limits editing={editing} op={op} set={set} />}
                    {!holes && !onLines(op) && !onFaces(op) && <Section title="Stock contours" soon />}
                    {op.type === 'contour2d' && (() => {
                        const p = op.contour;
                        const put = (change: Partial<typeof p>) => set({ contour: { ...p, ...change } });
                        const mm = (label: string, value: number, change: (v: number) => void) => <NumberField label={label} unit="mm" value={value} onChange={change} />;
                        return (
                            <Section title="Tabs" tick={!!p.tabs} onTick={(tabs) => put({ tabs, tabShape: p.tabShape ?? 'rectangular', tabWidth: p.tabWidth ?? 6, tabHeight: p.tabHeight ?? 2, tabDistance: p.tabDistance ?? 50 })}>
                                <SelectField label="Tab shape" value={p.tabShape ?? 'rectangular'} options={[['rectangular', 'Rectangular'], ['triangular', 'Triangular']]}
                                    onChange={(tabShape) => put({ tabShape: tabShape as 'rectangular' | 'triangular' })} />
                                {mm('Tab width', p.tabWidth ?? 6, (tabWidth) => put({ tabWidth }))}
                                {mm('Tab height', p.tabHeight ?? 2, (tabHeight) => put({ tabHeight }))}
                                <SelectField label="Tab positioning" value={p.tabPositioning ?? 'distance'} options={[['distance', 'By distance'], ['points', 'At points']]}
                                    onChange={(tabPositioning) => put({ tabPositioning: tabPositioning as 'distance' | 'points', tabPoints: p.tabPoints ?? [] })} />
                                {p.tabPositioning !== 'points' && mm('Tab distance', p.tabDistance ?? 50, (tabDistance) => put({ tabDistance }))}
                                {p.tabPositioning === 'points' && (
                                    <div className="cam-model-box">
                                        <PickList field={TAB_FIELD} values={{ tabPoints: tabItems(op) }} change={(_key, items) => put({ tabPoints: tabPicks(items as PickItem[]) })} />
                                    </div>
                                )}
                                <p className="tb-note">{p.tabPositioning === 'points'
                                    ? 'Click an edge or a spot on a face for each tab (near the end of an edge: that corner): it goes where the last pass comes nearest, on the outline nearest the click.'
                                    : 'Tabs are spread evenly along the outline.'}</p>
                            </Section>
                        );
                    })()}
                    {op.type === 'drill' && (
                        <Section title="Order">
                            <CheckField label="Order by depth" value={op.drill.orderByDepth} onChange={(orderByDepth) => set({ drill: { ...op.drill, orderByDepth } })} />
                            <CheckField label="Optimize order" value={op.drill.optimizeOrder} onChange={(optimizeOrder) => set({ drill: { ...op.drill, optimizeOrder } })} />
                            <CheckField label="Order inside-out" value={op.drill.insideOut ?? DRILL_LATER.insideOut} onChange={(insideOut) => set({ drill: { ...op.drill, insideOut } })} />
                        </Section>
                    )}
                    <Section title="Tool orientation" soon />
                    {(op.type === 'contour2d' || op.type === 'pocket2d') && (() => {
                        // Off is saved as null, so the server takes it off; first ticked it starts from twice the tool's diameter.
                        const r = op.rest ?? newRest(d);
                        const putRest = (change: Partial<RestMachining>) => set({ rest: { ...r, ...change } });
                        return (
                            <Section title="Rest machining" tick={!!op.rest} onTick={(on) => set({ rest: on ? r : null })}>
                                {mm('Rest material tool diameter', r.diameter, (diameter) => putRest({ diameter }))}
                                {mm('Rest material tool corner radius', r.cornerRadius, (cornerRadius) => putRest({ cornerRadius }))}
                                {mm('Rest material stock to leave', r.stockToLeave, (stockToLeave) => putRest({ stockToLeave }))}
                                <p className="tb-note">
                                    {op.type === 'pocket2d'
                                        ? 'Only what an earlier pocket with that tool could not reach is cleared: corners, narrow places, and with a corner radius the rounded foot of the walls. The tool comes straight down where the earlier tool has cleared.'
                                        : 'Only the stretches of each pass where the tool meets what an earlier contour with that tool left are cut, each straight down and up where the earlier tool has cleared, without leads or ramps. Closed outlines only; not with tabs.'}
                                    {' '}Corner radius 0 is a flat end mill. Its stock to leave is what it left on walls and floors.
                                </p>
                            </Section>
                        );
                    })()}
                    {!holes && !onFaces(op) && !takesRest(op) && op.type !== 'contour2d' && op.type !== 'pocket2d' && <Section title="Rest machining" soon />}
                </>
            )}
            {tab === 'heights' && (
                <Section title="Heights">
                    <HeightBoxes editing={editing} fields={heightFields} values={heightValues} put={putHeightPick} />
                    {(Object.keys(BARRED) as HeightName[]).map((name) => {
                        const h = op.heights[name];
                        const put = (change: Partial<Height>) => set({ heights: { ...op.heights, [name]: { ...h, ...change } } });
                        const title = `${name[0].toUpperCase()}${name.slice(1)} height`;
                        return (
                            <div key={name} className="cam-height">
                                <SelectField label={title} value={h.mode} onChange={(mode) => put({ mode: mode as Height['mode'] })}
                                    options={HEIGHT_LABELS.filter(([m]) => !BARRED[name].includes(m) && !NOT_PICKED[op.type].includes(m))} />
                                {h.mode === 'selection' && (
                                    <div className="cam-height-pick">
                                        <PickList field={heightField(name)} values={heightValues} change={(_key, items) => putHeightPick(name, items as PickItem[])} />
                                    </div>
                                )}
                                {mm(`${title} offset`, h.offset, (offset) => put({ offset }))}
                            </div>
                        );
                    })}
                    {op.type === 'drill' && (
                        <>
                            <CheckField label="Drill tip through bottom" value={op.drill.tipThroughBottom} onChange={(tipThroughBottom) => set({ drill: { ...op.drill, tipThroughBottom } })} />
                            {op.drill.tipThroughBottom && mm('Break-through depth', op.drill.breakThrough, (breakThrough) => set({ drill: { ...op.drill, breakThrough } }))}
                        </>
                    )}
                </Section>
            )}
            {tab === 'passes' && op.type === 'face' && <FacePasses op={op} set={set} />}
            {tab === 'passes' && op.type === 'drill' && <DrillCycle op={op} set={set} />}
            {tab === 'passes' && (onSurface(op) || onLines(op) || onFaces(op)) && (() => {
                // An operation saved before the pass options existed shows them as new.
                const p = { ...(hasPassOptions(op) ? newPassShaping() : {}), ...LATER_PASSES[op.type], ...ownSettings(op) } as Record<string, number | boolean | string>;
                const key = OPERATION_KINDS[op.type].key;
                const put = (change: Record<string, number | boolean | string>) => set({ [key]: { ...p, ...change } } as Partial<CamOperation>);
                const has = (name: string) => name in p;
                const number = (name: string, label: string, unit = 'mm') => has(name) && mm(label, p[name] as number, (v) => put({ [name]: v }), unit);
                const tick = (name: string, label: string) => has(name) && <CheckField label={label} value={p[name] as boolean} onChange={(v) => put({ [name]: v })} />;
                return (
                    <>
                        <Section title={OPERATION_KINDS[op.type].label}>
                            {number('tolerance', 'Tolerance')}
                            {number('optimalLoad', 'Optimal load')}
                            {number('minCuttingRadius', 'Minimum cutting radius')}
                            {tick('useStepover', 'Use stepover')}
                            {(!has('useStepover') || p.useStepover) && number('stepover', op.type === 'pocket3d' || op.type === 'horizontal3d' || op.type === 'morph3d' ? 'Maximum stepover' : 'Stepover')}
                            {has('useStepover') && !p.useStepover && <NumberField label="Number of stepovers" unit="" decimals={0} value={p.numberOfStepovers as number} onChange={(v) => put({ numberOfStepovers: Math.max(1, Math.round(v)) })} />}
                            {has('isoDirection') && <SelectField label="Isometric direction" value={p.isoDirection as string} onChange={(v) => put({ isoDirection: v })}
                                options={[['u', 'Along U'], ['v', 'Along V']]} />}
                            {has('isoDirection') && <NumberField label="Number of stepovers" unit="" decimals={0} value={p.numberOfStepovers as number} onChange={(v) => put({ numberOfStepovers: Math.max(1, Math.round(v)) })} />}
                            {number('passExtension', 'Pass extension')}
                            {number('passAngle', 'Pass direction', 'deg')}
                            {tick('perpendicularPasses', 'Add perpendicular passes')}
                            {has('spiralMode') && <SelectField label="Spiral mode" value={p.spiralMode as string} onChange={(v) => put({ spiralMode: v })}
                                options={[['spiral', 'Spiral'], ['circles', 'Circles']]} />}
                            {number('angularStep', 'Angular step', 'deg')}
                            {number('angleFrom', 'Angle from', 'deg')}
                            {number('angleTo', 'Angle to', 'deg')}
                            {tick('useModelCenter', 'Centre on the part')}
                            {has('centerX') && !p.useModelCenter && number('centerX', 'Centre X')}
                            {has('centerY') && !p.useModelCenter && number('centerY', 'Centre Y')}
                            {number('innerRadius', 'Inner radius')}
                            {number('outerRadius', 'Outer radius (0: the whole part)')}
                            {tick('clockwise', 'Clockwise')}
                            {has('direction') && <SelectField label="Direction" value={p.direction as string} onChange={(v) => put({ direction: v })}
                                options={op.type === 'parallel3d' || op.type === 'radial3d' || op.type === 'scallop3d' ? [...directions, ['both', 'Both ways']] : directions} />}
                            {tick('linkFromInsideToOutside', 'From the inside outwards')}
                            {tick('orderBottomUp', 'Order bottom-up')}
                            {tick('multipleDepths', 'Multiple depths')}
                            {number('axialOffset', 'Axial offset')}
                            {tick('axialPasses', 'Axial offset passes')}
                            {(has('axialPasses') ? p.axialPasses : !has('multipleDepths') || p.multipleDepths) && number('maxStepdown', has('multipleDepths') || has('axialPasses') ? 'Maximum roughing stepdown' : 'Maximum stepdown')}
                            {has('stepdowns') && p.axialPasses && <NumberField label="Number of stepdowns" unit="" decimals={0} value={p.stepdowns as number} onChange={(v) => put({ stepdowns: Math.max(1, Math.round(v)) })} />}
                            {has('orderByDepth') && p.axialPasses && tick('orderByDepth', 'Order by depth')}
                            {has('upDownMilling') && <SelectField label="Up/down milling" value={p.upDownMilling as string} onChange={(v) => put({ upDownMilling: v })}
                                options={[['any', 'Don\'t care'], ['up', 'Up milling'], ['down', 'Down milling']]} />}
                            {has('upDownMilling') && p.upDownMilling !== 'any' && number('upDownShallowAngle', 'Up/down shallow angle', 'deg')}
                            {(!has('upDownMilling') || p.upDownMilling === 'any') && tick('bothWays', 'Both ways')}
                            {number('minimumFragmentLength', 'Minimum fragment length')}
                            {number('fragmentExtension', op.type === 'flow3d' ? 'Tangential fragment extension distance' : 'Fragment extension distance')}
                            {tick('limitStepovers', 'Limit the number of stepovers')}
                            {has('numberOfStepovers') && p.limitStepovers && number('numberOfStepovers', 'Number of stepovers', '')}
                            {number('bitangencyAngle', 'Bitangency angle', 'deg')}
                            {number('minimumLength', 'Shortest pass kept')}
                            {number('overthickness', 'Overthickness')}
                            {tick('flatAreaDetection', 'Flat area detection')}
                            {tick('machineOutside', 'Also machine beside the part')}
                        </Section>
                        {FILLET_TYPES.includes(op.type) && op.tool.type === 'ball end mill' && (
                            <Section title="Fillets" tick={!!p.fillets} onTick={(fillets) => put({ fillets, filletRadius: (p.filletRadius as number) > 0 ? p.filletRadius : Number((0.55 * num(op.tool.body, 'diameter') * unitScale(op.tool)).toFixed(4)) })}>
                                {mm('Fillet radius', (p.filletRadius as number) ?? 0, (filletRadius) => put({ filletRadius }))}
                                <p className="tb-note">Inside corners of the part sharper than this are cut as if rounded to it, so the tool never turns sharper there and leaves the rest. A radius no larger than the tool's changes nothing. Ball end mills only; planning takes longer.</p>
                            </Section>
                        )}
                        <Section title="Stock to leave" tick={p.stockToLeave as boolean} onTick={(stockToLeave) => put({ stockToLeave })}>
                            {number('radialStock', 'Radial (wall) stock to leave')}
                            {number('axialStock', 'Axial (floor) stock to leave')}
                        </Section>
                    </>
                );
            })()}
            {tab === 'linking' && (onSurface(op) || onLines(op) || onFaces(op)) && (
                <>
                    {rapids}
                    {hasPassOptions(op) && (() => {
                        const p = ownSettings(op) as Record<string, number>;
                        const put = (change: Record<string, number>) => set({ [OPERATION_KINDS[op.type].key]: { ...p, ...change } } as Partial<CamOperation>);
                        return (
                            <Section title="Leads & transitions">
                                {mm('Vertical lead-in radius', p.leadInRadius ?? 0, (leadInRadius) => put({ leadInRadius }))}
                                {mm('Vertical lead-out radius', p.leadOutRadius ?? 0, (leadOutRadius) => put({ leadOutRadius }))}
                                <p className="tb-note">An upright arc onto and off each pass, at the lead-in and lead-out feedrates. Where the arc would cut into the part its radius is halved, and left out where that does not help. 0: straight down and up.</p>
                            </Section>
                        );
                    })()}
                    {op.type === 'adaptive3d' && (
                        <>
                            <Section title="Leads & transitions">
                                <CheckField label="Keep tool down" value={l.keepDown} onChange={(keepDown) => linking({ keepDown })} />
                                {l.keepDown && mm('Maximum stay-down distance', l.stayDown, (stayDown) => linking({ stayDown }))}
                                {mm('Lift height', op.adaptive3d.liftHeight, (liftHeight) => set({ adaptive3d: { ...op.adaptive3d, liftHeight } }))}
                                {rate('No-engagement feedrate', op.adaptive3d.noEngagementFeed, (noEngagementFeed) => set({ adaptive3d: { ...op.adaptive3d, noEngagementFeed } }))}
                            </Section>
                            <Section title="Ramp">
                                {mm('Ramping angle', op.adaptive3d.rampAngle, (rampAngle) => set({ adaptive3d: { ...op.adaptive3d, rampAngle } }), 'deg')}
                                {mm('Ramp clearance height', op.adaptive3d.rampClearance, (rampClearance) => set({ adaptive3d: { ...op.adaptive3d, rampClearance } }))}
                                {mm('Helical ramp diameter', op.adaptive3d.helixDiameter, (helixDiameter) => set({ adaptive3d: { ...op.adaptive3d, helixDiameter } }))}
                            </Section>
                        </>
                    )}
                    {op.type === 'pocket3d' && (
                        <Section title="Ramp">
                            {mm('Ramping angle', op.pocket3d.rampAngle, (rampAngle) => set({ pocket3d: { ...op.pocket3d, rampAngle } }), 'deg')}
                            {mm('Ramp clearance height', op.pocket3d.rampClearance, (rampClearance) => set({ pocket3d: { ...op.pocket3d, rampClearance } }))}
                            {mm('Helical ramp diameter', op.pocket3d.helixDiameter, (helixDiameter) => set({ pocket3d: { ...op.pocket3d, helixDiameter } }))}
                        </Section>
                    )}
                </>
            )}
            {tab === 'passes' && op.type === 'chamfer2d' && (() => {
                const p = op.chamfer;
                const put = (change: Partial<typeof p>) => set({ chamfer: { ...p, ...change } });
                return (
                    <Section title="2D chamfer">
                        {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                        <SelectField label="Sideways compensation" value={p.direction} options={directions} onChange={(v) => put({ direction: v as typeof p.direction })} />
                        {mm('Chamfer width', p.chamferWidth, (chamferWidth) => put({ chamferWidth }))}
                        {mm('Chamfer tip offset', p.tipOffset, (tipOffset) => put({ tipOffset }))}
                        <p className="tb-note">The tip goes below the chamfer by the tip offset. A floor or wall close under the edge is not checked: look at the simulation.</p>
                    </Section>
                );
            })()}
            {tab === 'passes' && op.type === 'slot' && (() => {
                const p = op.slot;
                const put = (change: Partial<typeof p>) => set({ slot: { ...p, ...change } });
                return (
                    <>
                        <Section title="Slot">
                            {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                            {depths(p, put)}
                            {mm('Backoff distance', p.backoffDistance ?? 0, (backoffDistance) => put({ backoffDistance }))}
                            {mm('Ramping angle', p.rampAngle, (rampAngle) => put({ rampAngle }), 'deg')}
                            <CheckField label="Repeat finishing pass" value={p.repeatFinishingPass} onChange={(repeatFinishingPass) => put({ repeatFinishingPass })} />
                            {(p.backoffDistance ?? 0) > 0 && <p className="tb-note">At the end the tool moves back along the slot by the backoff distance before it goes up.</p>}
                        </Section>
                        <Section title="Stock to leave" tick={p.stockToLeave} onTick={(stockToLeave) => put({ stockToLeave })}>
                            {mm('Axial (floor) stock to leave', p.axialStock, (axialStock) => put({ axialStock }))}
                        </Section>
                        {feedOptimization(p.feedOptimization, (feedOptimization) => put({ feedOptimization }), false)}
                    </>
                );
            })()}
            {tab === 'passes' && op.type === 'thread' && (() => {
                const p = op.thread;
                const put = (change: Partial<typeof p>) => set({ thread: { ...p, ...change } });
                return (
                    <>
                        <Section title="Thread">
                            {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                            {mm('Pitch diameter offset', p.pitchDiameterOffset, (pitchDiameterOffset) => put({ pitchDiameterOffset }))}
                            <SelectField label="Threading hand" value={p.hand} options={[['right', 'Right handed'], ['left', 'Left handed']]} onChange={(v) => put({ hand: v as typeof p.hand })} />
                            {mm('Thread pitch', p.pitch, (pitch) => put({ pitch }))}
                            <CheckField label="Multiple passes" value={p.multiplePasses} onChange={(multiplePasses) => put({ multiplePasses })} />
                            {p.multiplePasses && <NumberField label="Number of stepovers" unit="" decimals={0} value={p.stepovers} onChange={(v) => put({ stepovers: Math.max(1, Math.round(v)) })} />}
                            {p.multiplePasses && mm('Stepover', p.stepover, (stepover) => put({ stepover }))}
                            <SelectField label="Direction" value={p.direction} options={directions} onChange={(v) => put({ direction: v as typeof p.direction })} />
                            <CheckField label="Repeat finishing pass" value={p.repeatFinishingPass} onChange={(repeatFinishingPass) => put({ repeatFinishingPass })} />
                            <p className="tb-note">The hole must already be open. Hand and direction together decide whether the tool climbs or descends.</p>
                        </Section>
                        <Section title="Stock to leave" tick={p.stockToLeave} onTick={(stockToLeave) => put({ stockToLeave })}>
                            {mm('Radial (wall) stock to leave', p.radialStock, (radialStock) => put({ radialStock }))}
                        </Section>
                    </>
                );
            })()}
            {tab === 'passes' && op.type === 'trace' && (() => {
                const p = op.trace;
                const put = (change: Partial<typeof p>) => set({ trace: { ...p, ...change } });
                return (
                    <>
                        <Section title="Trace">
                            <SelectField label="Compensation direction" value={p.compensation ?? 'center'} options={[['center', 'Center'], ['left', 'Left'], ['right', 'Right']]}
                                onChange={(v) => put({ compensation: v as 'center' | 'left' | 'right' })} />
                            {mm('Axial offset', p.axialOffset, (axialOffset) => put({ axialOffset }))}
                            <CheckField label="Repeat finishing pass" value={p.repeatFinishingPass} onChange={(repeatFinishingPass) => put({ repeatFinishingPass })} />
                            {mm('Pass extension', p.passExtension, (passExtension) => put({ passExtension }))}
                            <CheckField label="Axial offset passes" value={p.axialPasses} onChange={(axialPasses) => put({ axialPasses })} />
                            {p.axialPasses && mm('Maximum roughing stepdown', p.maxStepdown, (maxStepdown) => put({ maxStepdown }))}
                            {p.axialPasses && <NumberField label="Number of stepdowns" unit="" decimals={0} value={p.stepdowns} onChange={(v) => put({ stepdowns: Math.max(1, Math.round(v)) })} />}
                            <CheckField label="Both ways" value={p.bothWays} onChange={(bothWays) => put({ bothWays })} />
                            <p className="tb-note">The tip follows the edges themselves{(p.compensation ?? 'center') === 'center' ? '' : `, its centre a tool radius to their ${p.compensation} seen from above, looking the way they were picked`}: an axial offset below 0 cuts into the part by that much.</p>
                        </Section>
                        {feedOptimization(p.feedOptimization, (feedOptimization) => put({ feedOptimization }), false)}
                    </>
                );
            })()}
            {tab === 'linking' && (op.type === 'slot' || op.type === 'trace' || op.type === 'thread') && (
                <>
                    {rapids}
                    {op.type === 'thread' && (
                        <Section title="Leads & transitions">
                            {mm('Horizontal lead-in/out radius', op.thread.leadRadius, (leadRadius) => set({ thread: { ...op.thread, leadRadius } }))}
                            <CheckField label="Lead to center" value={op.thread.leadToCenter} onChange={(leadToCenter) => set({ thread: { ...op.thread, leadToCenter } })} />
                        </Section>
                    )}
                </>
            )}
            {tab === 'passes' && op.type === 'adaptive2d' && (() => {
                const p = op.adaptive;
                const put = (change: Partial<typeof p>) => set({ adaptive: { ...p, ...change } });
                return (
                    <>
                        <Section title="2D adaptive clearing">
                            {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                            {mm('Optimal load', p.optimalLoad, (optimalLoad) => put({ optimalLoad }))}
                            {mm('Minimum cutting radius', p.minCuttingRadius, (minCuttingRadius) => put({ minCuttingRadius }))}
                            {depths(p, put)}
                            {p.multipleDepths && mm('Wall taper angle', p.taperAngle ?? 0, (taperAngle) => put({ taperAngle }), 'deg')}
                            {p.multipleDepths && <CheckField label="Order by depth" value={!!p.orderByDepth} onChange={(orderByDepth) => put({ orderByDepth })} />}
                            <SelectField label="Direction" value={p.direction} options={directions} onChange={(v) => put({ direction: v as typeof p.direction })} />
                            <p className="tb-note">The width of cut stays near the optimal load; in tight places between a wall and an island it can reach about two and a half times that.{(p.taperAngle ?? 0) !== 0 && p.multipleDepths ? ' With a wall taper each level above the bottom reaches further into the walls by its height times the tangent of the angle.' : ''}</p>
                        </Section>
                        {stockToLeave(p, put)}
                        {feedOptimization(p.feedOptimization, (feedOptimization) => put({ feedOptimization }), true)}
                    </>
                );
            })()}
            {tab === 'linking' && op.type === 'adaptive2d' && (() => {
                const p = op.adaptive;
                const put = (change: Partial<typeof p>) => set({ adaptive: { ...p, ...change } });
                return (
                    <>
                        {rapids}
                        <Section title="Ramp">
                            {mm('Ramping angle', p.rampAngle, (rampAngle) => put({ rampAngle }), 'deg')}
                            {mm('Ramp clearance height', p.rampClearance, (rampClearance) => put({ rampClearance }))}
                            {mm('Helical ramp diameter', p.helixDiameter, (helixDiameter) => put({ helixDiameter }))}
                        </Section>
                        <EntrySections editing={editing} p={p} put={put} notes={{
                            entry: 'Click where the entry helix should go: it is used in the pocket it lies in when the helix has room there.',
                            drilled: 'Click the edge or wall of each hole drilled already, at least as wide as the tool (its centre is taken): the tool goes straight down there in place of the helix, in the pocket each lies in.',
                        }} />
                    </>
                );
            })()}
            {tab === 'passes' && (op.type === 'bore' || op.type === 'circular') && (() => {
                const p = op.type === 'bore' ? op.bore : op.circular;
                const put = (change: Partial<BoreOperation['bore']> & Partial<CircularOperation['circular']>) => set(
                    (op.type === 'bore' ? { bore: { ...op.bore, ...change } } : { circular: { ...op.circular, ...change } }) as Partial<CamOperation>);
                return (
                    <>
                        <Section title={op.type === 'bore' ? 'Bore' : 'Circular'}>
                            {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                            {op.type === 'bore' && mm('Pitch', op.bore.pitch, (pitch) => put({ pitch }))}
                            <CheckField label="Multiple passes" value={p.multiplePasses} onChange={(multiplePasses) => put({ multiplePasses })} />
                            {p.multiplePasses && <NumberField label="Number of stepovers" unit="" decimals={0} value={p.stepovers} onChange={(v) => put({ stepovers: Math.max(1, Math.round(v)) })} />}
                            {p.multiplePasses && mm('Stepover', p.stepover, (stepover) => put({ stepover }))}
                            {op.type === 'bore' && <CheckField label="Finishing passes" value={op.bore.finishingPass} onChange={(finishingPass) => put({ finishingPass })} />}
                            {op.type === 'bore' && op.bore.finishingPass && mm('Finishing stepover', op.bore.finishingStepover, (finishingStepover) => put({ finishingStepover }))}
                            {op.type === 'circular' && depths(op.circular, put)}
                            {op.type === 'circular' && op.circular.multipleDepths
                                && <CheckField label="Use even stepdowns" value={op.circular.evenStepdowns} onChange={(evenStepdowns) => put({ evenStepdowns })} />}
                            <SelectField label="Direction" value={p.direction} options={directions} onChange={(v) => put({ direction: v as typeof p.direction })} />
                            <CheckField label="Repeat finishing pass" value={p.repeatFinishingPass} onChange={(repeatFinishingPass) => put({ repeatFinishingPass })} />
                            {op.type === 'bore' && <p className="tb-note">The hole is made from solid: helixes further in are added by themselves, so nothing is left standing in the middle.</p>}
                        </Section>
                        <Section title="Stock to leave" tick={p.stockToLeave} onTick={(stockToLeave) => put({ stockToLeave })}>
                            {mm('Radial (wall) stock to leave', p.radialStock, (radialStock) => put({ radialStock }))}
                        </Section>
                    </>
                );
            })()}
            {tab === 'linking' && (op.type === 'bore' || op.type === 'circular') && (
                <>
                    {rapids}
                    {op.type === 'circular' && (
                        <Section title="Leads & transitions">
                            {mm('Horizontal lead-in/out radius', op.circular.leadRadius, (leadRadius) => set({ circular: { ...op.circular, leadRadius } }))}
                            <CheckField label="Lead to center" value={op.circular.leadToCenter} onChange={(leadToCenter) => set({ circular: { ...op.circular, leadToCenter } })} />
                        </Section>
                    )}
                </>
            )}
            {tab === 'passes' && op.type === 'contour2d' && (() => {
                const p = op.contour;
                const put = (change: Partial<typeof p>) => set({ contour: { ...p, ...change } });
                return (
                    <>
                        <Section title="Passes">
                            {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                            <SelectField label="Sideways compensation" value={p.direction} options={directions} onChange={(v) => put({ direction: v as typeof p.direction })} />
                            <CheckField label="Multiple finishing passes" value={!!p.finishingPasses}
                                onChange={(finishingPasses) => put({ finishingPasses, finishingCount: p.finishingCount ?? 1, finishingStepover: p.finishingStepover ?? Number(Math.max(0.05, d / 20).toFixed(4)) })} />
                            {p.finishingPasses && <NumberField label="Number of finishing passes" unit="" decimals={0} value={p.finishingCount ?? 1} onChange={(v) => put({ finishingCount: Math.min(100, Math.max(1, Math.round(v))) })} />}
                            {p.finishingPasses && mm('Finishing stepover', p.finishingStepover ?? 0, (finishingStepover) => put({ finishingStepover }))}
                            {mm('Finishing overlap', p.finishingOverlap ?? 0, (finishingOverlap) => put({ finishingOverlap }))}
                            <CheckField label="Repeat finishing pass" value={!!p.repeatFinishingPass} onChange={(repeatFinishingPass) => put({ repeatFinishingPass })} />
                            {rate('Finish feedrate', p.finishFeed ?? f.cutting, (finishFeed) => put({ finishFeed }))}
                            <SelectField label="Outer corner mode" value={p.cornerMode ?? 'roll'} options={[['roll', 'Roll around corner'], ['sharp', 'Extend to a sharp corner']]}
                                onChange={(v) => put({ cornerMode: v as 'roll' | 'sharp' })} />
                            <CheckField label="Roughing passes" value={p.roughingPasses} onChange={(roughingPasses) => put({ roughingPasses })} />
                            {p.roughingPasses && <NumberField label="Number of roughing passes" unit="" decimals={0} value={p.roughingCount} onChange={(v) => put({ roughingCount: Math.max(1, Math.round(v)) })} />}
                            {p.roughingPasses && mm('Roughing stepover', p.roughingStepover, (roughingStepover) => put({ roughingStepover }))}
                            {depths2d(p, put, !!p.finishingPasses)}
                            {p.multipleDepths && mm('Wall taper angle', p.taperAngle ?? 0, (taperAngle) => put({ taperAngle }), 'deg')}
                            {p.multipleDepths && <CheckField label="Order by depth" value={!!p.orderByDepth} onChange={(orderByDepth) => put({ orderByDepth })} />}
                            {p.multipleDepths && !p.orderByDepth && <CheckField label="Order by step" value={!!p.orderByStep} onChange={(orderByStep) => put({ orderByStep })} />}
                            <CheckField label="Preserve order" value={p.preserveOrder ?? true} onChange={(preserveOrder) => put({ preserveOrder })} />
                            <CheckField label="Both ways" value={!!p.bothWays} onChange={(bothWays) => put({ bothWays })} />
                            <p className="tb-note">The finish feedrate is for the finishing passes, or the last pass when there are none. Every pass has its own leads.</p>
                            {p.cornerMode === 'sharp' && <p className="tb-note">A sharp corner carries the sides of the pass on until they meet, squared off where the point would stand out more than two tool radii.</p>}
                            {p.multipleDepths && (p.taperAngle ?? 0) !== 0 && <p className="tb-note">With a wall taper each level above the bottom moves towards the material by its height times the tangent of the angle; the outline holds at the bottom.</p>}
                            <p className="tb-note">{p.multipleDepths ? (p.orderByDepth ? 'Order by depth cuts every outline at a level before the next level down. ' : 'Order by step cuts each pass to full depth before the next one in. ') : ''}Without Preserve order the nearest outline comes next. Both ways runs every other pass the other way round.</p>
                        </Section>
                        {stockToLeave(p, put)}
                        {feedOptimization(p.feedOptimization, (feedOptimization) => put({ feedOptimization }), true)}
                    </>
                );
            })()}
            {tab === 'passes' && op.type === 'pocket2d' && (() => {
                const p = op.pocket;
                const put = (change: Partial<typeof p>) => set({ pocket: { ...p, ...change } });
                return (
                    <>
                        <Section title="Passes">
                            {mm('Tolerance', p.tolerance, (tolerance) => put({ tolerance }))}
                            <SelectField label="Sideways compensation" value={p.direction} options={directions} onChange={(v) => put({ direction: v as typeof p.direction })} />
                            {mm('Maximum stepover', p.stepover, (stepover) => put({ stepover }))}
                            <CheckField label="Allow stepover cusps" value={!!p.allowCusps} onChange={(allowCusps) => put({ allowCusps })} />
                            {p.allowCusps && <p className="tb-note">No extra passes for the ridges the stepover leaves in corners and in the middle.</p>}
                            <CheckField label="Finishing passes" value={p.finishingPass} onChange={(finishingPass) => put({ finishingPass })} />
                            {p.finishingPass && <NumberField label="Number of finishing passes" unit="" decimals={0} value={p.finishingCount ?? 1} onChange={(v) => put({ finishingCount: Math.min(100, Math.max(1, Math.round(v))) })} />}
                            {p.finishingPass && mm('Finishing stepover', p.finishingStepover, (finishingStepover) => put({ finishingStepover }))}
                            {p.finishingPass && mm('Finishing overlap', p.finishingOverlap ?? 0, (finishingOverlap) => put({ finishingOverlap }))}
                            {p.finishingPass && <CheckField label="Repeat finishing pass" value={!!p.repeatFinishingPass} onChange={(repeatFinishingPass) => put({ repeatFinishingPass })} />}
                            {p.finishingPass && rate('Finish feedrate', p.finishFeed ?? f.cutting, (finishFeed) => put({ finishFeed }))}
                            {depths2d(p, put, p.finishingPass)}
                        </Section>
                        {stockToLeave(p, put)}
                        {feedOptimization(p.feedOptimization, (feedOptimization) => put({ feedOptimization }), true)}
                    </>
                );
            })()}
            {tab === 'linking' && op.type === 'face' && (
                <>
                    {rapids}
                    <Section title="Leads & transitions">
                        <CheckField label="Lead-in (entry)" value={l.leadIn} onChange={(leadIn) => linking({ leadIn })} />
                        {l.leadIn && mm('Vertical lead-in radius', l.leadRadius, (leadRadius) => linking({ leadRadius }))}
                        <CheckField label="Lead-out (exit)" value={l.leadOut} onChange={(leadOut) => linking({ leadOut })} />
                        {l.leadOut && <CheckField label="Same as lead-in" value={l.sameAsLeadIn} onChange={(sameAsLeadIn) => linking({ sameAsLeadIn })} />}
                        {l.leadOut && !l.sameAsLeadIn && mm('Vertical lead-out radius', l.leadOutRadius, (leadOutRadius) => linking({ leadOutRadius }))}
                        <SelectField label="Transition method" value={l.transition} onChange={(v) => linking({ transition: v as typeof l.transition })}
                            options={[['none', 'No contact'], ['straight', 'Straight line'], ['smooth', 'Smooth']]} />
                    </Section>
                </>
            )}
            {tab === 'linking' && (op.type === 'contour2d' || op.type === 'chamfer2d') && (() => {
                const p: { leadIn: ContourLead; leadOut: ContourLead; sameAsLeadIn: boolean } = op.type === 'contour2d' ? op.contour : op.chamfer;
                const put = (change: Partial<typeof p>) => set((op.type === 'contour2d' ? { contour: { ...op.contour, ...change } } : { chamfer: { ...op.chamfer, ...change } }) as Partial<CamOperation>);
                const lead = (name: string, value: ContourLead, change: (v: ContourLead) => void) => (
                    <>
                        {mm(`Horizontal ${name} radius`, value.radius, (radius) => change({ ...value, radius }))}
                        {mm(`${name[0].toUpperCase()}${name.slice(1)} sweep angle`, value.sweep, (sweep) => change({ ...value, sweep }), 'deg')}
                        {mm(`Linear ${name} distance`, value.length, (length) => change({ ...value, length }))}
                        {op.type === 'contour2d' && <CheckField label="Perpendicular" value={!!value.perpendicular} onChange={(perpendicular) => change({ ...value, perpendicular })} />}
                        {op.type === 'contour2d' && mm(`Vertical ${name} radius`, value.verticalRadius ?? 0, (verticalRadius) => change({ ...value, verticalRadius }))}
                    </>
                );
                return (
                    <>
                        {rapids}
                        <Section title="Leads & transitions">
                            <CheckField label="Lead-in (entry)" value={p.leadIn.on} onChange={(on) => put({ leadIn: { ...p.leadIn, on } })} />
                            {p.leadIn.on && lead('lead-in', p.leadIn, (leadIn) => put({ leadIn }))}
                            <CheckField label="Lead-out (exit)" value={p.leadOut.on} onChange={(on) => put({ leadOut: { ...p.leadOut, on } })} />
                            {p.leadOut.on && <CheckField label="Same as lead-in" value={p.sameAsLeadIn} onChange={(sameAsLeadIn) => put({ sameAsLeadIn })} />}
                            {p.leadOut.on && !p.sameAsLeadIn && lead('lead-out', p.leadOut, (leadOut) => put({ leadOut }))}
                        </Section>
                        {op.type === 'contour2d' && (() => {
                            const c = op.contour;
                            const putC = (change: Partial<typeof c>) => set({ contour: { ...c, ...change } });
                            const fill = { rampAngle: c.rampAngle ?? 2, rampMaxStepdown: c.rampMaxStepdown ?? c.maxStepdown, rampClearance: c.rampClearance ?? 2.5 };
                            return (
                                <Section title="Ramp" tick={!!c.ramp} onTick={(ramp) => putC({ ramp, ...fill })}>
                                    {mm('Ramping angle', fill.rampAngle, (rampAngle) => putC({ rampAngle }), 'deg')}
                                    {mm('Maximum ramp stepdown', fill.rampMaxStepdown, (rampMaxStepdown) => putC({ rampMaxStepdown }))}
                                    {mm('Ramp clearance height', fill.rampClearance, (rampClearance) => putC({ rampClearance }))}
                                    <p className="tb-note">Down to each level along the pass, from the ramp clearance height above the level before. Beside an open line it ramps back and forth along the start of the pass.</p>
                                </Section>
                            );
                        })()}
                        {op.type === 'contour2d' && (
                            <EntrySections editing={editing} p={op.contour} put={(change) => set({ contour: { ...op.contour, ...change } })} notes={{
                                entry: 'Click where the cut should start: each pass starts at its point nearest one of these.',
                                drilled: 'Click the edge or wall of each hole drilled already, at least as wide as the tool (its centre is taken): a pass that comes within the tool\'s diameter of one goes straight down the hole and across to the pass, without ramp or lead-in.',
                            }} />
                        )}
                    </>
                );
            })()}
            {tab === 'linking' && op.type === 'pocket2d' && (() => {
                const p = op.pocket;
                const put = (change: Partial<typeof p>) => set({ pocket: { ...p, ...change } });
                return (
                    <>
                        {rapids}
                        <Section title="Leads & transitions">
                            {(() => {
                                const off: ContourLead = { on: false, radius: Number((d / 10).toFixed(4)), sweep: 90, length: Number((d / 10).toFixed(4)) };
                                const lin = p.leadIn ?? off;
                                const lout = p.leadOut ?? lin;
                                const same = p.sameAsLeadIn ?? true;
                                // Saved before the lead-out had its own switch: it leads out as it leads in.
                                const outOn = p.leadOut ? p.leadOut.on : lin.on;
                                const lead = (name: string, value: ContourLead, change: (v: ContourLead) => void) => (
                                    <>
                                        {mm(`Horizontal ${name} radius`, value.radius, (radius) => change({ ...value, radius }))}
                                        {mm(`${name[0].toUpperCase()}${name.slice(1)} sweep angle`, value.sweep, (sweep) => change({ ...value, sweep }), 'deg')}
                                        {mm(`Linear ${name} distance`, value.length, (length) => change({ ...value, length }))}
                                        <CheckField label="Perpendicular" value={!!value.perpendicular} onChange={(perpendicular) => change({ ...value, perpendicular })} />
                                        {mm(`Vertical ${name} radius`, value.verticalRadius ?? 0, (verticalRadius) => change({ ...value, verticalRadius }))}
                                    </>
                                );
                                return (
                                    <>
                                        <CheckField label="Lead-in (entry)" value={lin.on} onChange={(on) => put({ leadIn: { ...lin, on }, leadOut: { ...lout, on: outOn }, sameAsLeadIn: same })} />
                                        {lin.on && lead('lead-in', lin, (leadIn) => put({ leadIn }))}
                                        <CheckField label="Lead-out (exit)" value={outOn} onChange={(on) => put({ leadIn: lin, leadOut: { ...lout, on }, sameAsLeadIn: same })} />
                                        {outOn && <CheckField label="Same as lead-in" value={same} onChange={(sameAsLeadIn) => put({ sameAsLeadIn, leadOut: { ...lout, on: outOn } })} />}
                                        {outOn && !same && lead('lead-out', lout, (leadOut) => put({ leadOut }))}
                                        <p className="tb-note">Arcs onto and off the finishing pass along the walls, inside the pocket. Without a finishing pass there are none.</p>
                                    </>
                                );
                            })()}
                        </Section>
                        <Section title="Ramp">
                            <SelectField label="Ramp type" value={p.rampType} options={[['predrill', 'Predrill'], ['plunge', 'Plunge'], ['zigzag', 'Zig-zag'], ['profile', 'Profile'], ['helix', 'Helix']]}
                                onChange={(v) => put({ rampType: v as typeof p.rampType, ...(v === 'predrill' ? { predrilled: true, predrilledPoints: p.predrilledPoints ?? [] } : {}) })} />
                            {p.rampType !== 'plunge' && p.rampType !== 'predrill' && mm('Ramping angle', p.rampAngle, (rampAngle) => put({ rampAngle }), 'deg')}
                            {p.rampType !== 'plunge' && p.rampType !== 'predrill' && mm('Maximum ramp stepdown', p.rampMaxStepdown ?? p.maxStepdown, (rampMaxStepdown) => put({ rampMaxStepdown }))}
                            {p.rampType !== 'plunge' && p.rampType !== 'predrill' && mm('Ramp clearance height', p.rampClearance, (rampClearance) => put({ rampClearance }))}
                            {(p.rampType === 'helix' || p.rampType === 'zigzag') && mm('Ramp radial clearance', p.rampRadialClearance ?? 0, (rampRadialClearance) => put({ rampRadialClearance }))}
                            {(p.rampType === 'helix' || p.rampType === 'zigzag') && mm('Helical ramp diameter', p.helixDiameter, (helixDiameter) => put({ helixDiameter }))}
                            {(p.rampType === 'helix' || p.rampType === 'zigzag' || p.rampType === 'profile') && mm('Minimum ramp diameter', p.minRampDiameter ?? Number((d / 10).toFixed(4)), (minRampDiameter) => put({ minRampDiameter }))}
                            {p.rampType === 'zigzag' && <p className="tb-note">The zig-zag runs back and forth along a straight line as long as the helical ramp diameter, shorter down to the minimum ramp diameter where that does not fit.</p>}
                            {p.rampType === 'profile' && <p className="tb-note">Down along the first pass the tool cuts, lap after lap; a pass smaller round than a circle of the minimum ramp diameter is entered straight down.</p>}
                            {p.rampType === 'helix' && <p className="tb-note">The helix is made narrower, down to the minimum ramp diameter, where it does not fit; it keeps the radial clearance from the walls.</p>}
                            {p.rampType === 'predrill' && <p className="tb-note">Straight down at the pre-drilled positions below. The pocket is cleared from its middle outwards, so each area needs a hole near its middle.</p>}
                        </Section>
                        <EntrySections editing={editing} p={p} put={put} notes={{
                            entry: 'Click where the ramp should go: the helix or zig-zag is centred there, the profile ramp arrives at the pass point nearest it, a plunge goes down there, when it lies where the pocket starts (the middle of each area).',
                            drilled: 'Click the edge or wall of each hole drilled already, at least as wide as the tool (its centre is taken): where one lies where an area starts, the tool goes straight down it in place of the ramp.',
                        }} />
                    </>
                );
            })()}
        </Form>
    );
}

const CYCLES: Record<typeof DRILL_CYCLES[number], string> = {
    drilling: 'Drilling - rapid out', counterboring: 'Counterboring - dwell and rapid out', 'chip breaking': 'Chip breaking - partial retract',
    'deep drilling': 'Deep drilling - full retract', 'break through': 'Break through drilling', tapping: 'Tapping', 'left tapping': 'Left tapping',
    'right tapping': 'Right tapping', 'tapping chip breaking': 'Tapping with chip breaking', reaming: 'Reaming - feed out',
    boring: 'Boring - dwell and feed out', 'stop boring': 'Stop boring - stop and rapid out',
};

function DrillCycle({ op, set }: { op: DrillOperation; set: (change: Partial<CamOperation>) => void }) {
    const p = op.drill;
    const put = (change: Partial<typeof p>) => set({ drill: { ...p, ...change } });
    const mm = (label: string, value: number, change: (v: number) => void, unit = 'mm') => <NumberField label={label} unit={unit} value={value} onChange={change} />;
    const tapping = isTapping(p.cycle);
    const pecks = p.cycle === 'chip breaking' || p.cycle === 'deep drilling' || p.cycle === 'tapping chip breaking';
    const dwells = p.cycle === 'counterboring' || p.cycle === 'boring';
    const toolPitch = num(op.tool.body, 'thread-pitch') * unitScale(op.tool);
    const show = (v: number) => Number(v.toFixed(4));
    return (
        <Section title="Cycle">
            <SelectField label="Cycle type" value={p.cycle} options={DRILL_CYCLES.map((c) => [c, CYCLES[c]])} onChange={(v) => put({ cycle: v as typeof p.cycle })} />
            {tapping && (toolPitch > 0
                ? <p className="tb-note">Pitch {show(toolPitch)} mm, from the tool.</p>
                : mm('Pitch', p.pitch ?? DRILL_LATER.pitch, (pitch) => put({ pitch })))}
            {pecks && mm('Pecking depth', p.peckDepth, (peckDepth) => put({ peckDepth }))}
            {pecks && mm('Pecking depth reduction', p.peckReduction, (peckReduction) => put({ peckReduction }))}
            {pecks && mm('Minimum pecking depth', p.minPeck, (minPeck) => put({ minPeck }))}
            {(p.cycle === 'chip breaking' || p.cycle === 'tapping chip breaking') && mm('Accumulated pecking depth', p.accumulatedPeck, (accumulatedPeck) => put({ accumulatedPeck }))}
            {pecks && mm('Chip break distance', p.chipBreak, (chipBreak) => put({ chipBreak }))}
            {p.cycle === 'break through' && mm('Break-through distance', p.breakThroughLength ?? DRILL_LATER.breakThroughLength, (breakThroughLength) => put({ breakThroughLength }))}
            {p.cycle === 'break through' && mm('Break-through feedrate', p.breakThroughFeed ?? DRILL_LATER.breakThroughFeed, (breakThroughFeed) => put({ breakThroughFeed }), 'mm/min')}
            {!dwells && <CheckField label="Dwell before retract" value={p.dwell} onChange={(dwell) => put({ dwell })} />}
            {(p.dwell || dwells) && mm('Dwelling period', p.dwellSeconds, (dwellSeconds) => put({ dwellSeconds }), 's')}
            {tapping && (
                <p className="tb-note">
                    Taps a {tapsRightHand(op) ? 'right' : 'left'} hand thread at {show(tapPitch(op) * op.feeds.rpm)} mm/min (pitch times spindle speed), reversing the spindle
                    to come out. The feed is not tied to the spindle: use a floating tap holder.
                </p>
            )}
            {p.cycle === 'break through' && <p className="tb-note">The drill slows to the break-through feedrate this far above the hole's bottom.</p>}
            {(p.cycle === 'reaming' || p.cycle === 'boring') && <p className="tb-note">Feeds out at the retract feedrate (Tool tab).</p>}
            <p className="tb-note">The cycle is written out as plain moves, so it runs the same on any controller.</p>
        </Section>
    );
}

function FacePasses({ op, set }: { op: FaceOperation; set: (change: Partial<CamOperation>) => void }) {
    const p = op.face;
    const face = (change: Partial<typeof p>) => set({ face: { ...p, ...change } });
    const mm = (label: string, value: number, change: (v: number) => void, unit = 'mm') => <NumberField label={label} unit={unit} value={value} onChange={change} />;
    return (
        <>
            <Section title="Face">
                {mm('Tolerance', p.tolerance, (tolerance) => face({ tolerance }))}
                {mm('Stepover', p.stepover, (stepover) => face({ stepover }))}
                {mm('Pass direction', p.passAngle, (passAngle) => face({ passAngle }), 'deg')}
                {mm('Pass extension', p.passExtension, (passExtension) => face({ passExtension }))}
                {mm('Stock offset', p.stockOffset, (stockOffset) => face({ stockOffset }))}
                <CheckField label="Multiple depths" value={p.multipleDepths} onChange={(multipleDepths) => face({ multipleDepths })} />
                {p.multipleDepths && (
                    <>
                        {mm('Maximum roughing stepdown', p.maxStepdown, (maxStepdown) => face({ maxStepdown }))}
                        <CheckField label="Finishing step" value={p.finishingStep} onChange={(finishingStep) => face({ finishingStep })} />
                        {p.finishingStep && mm('Finishing stepdown', p.finishStepdown, (finishStepdown) => face({ finishStepdown }))}
                        {p.finishingStep && mm('Finish feedrate', p.finishFeed, (finishFeed) => face({ finishFeed }), 'mm/min')}
                    </>
                )}
                <SelectField label="Direction" value={p.direction} onChange={(v) => face({ direction: v as typeof p.direction })}
                    options={[['climb', 'Climb'], ['conventional', 'Conventional'], ['both', 'Both ways']]} />
                <CheckField label="From other side" value={p.fromOtherSide} onChange={(fromOtherSide) => face({ fromOtherSide })} />
            </Section>
            <Section title="Stock to leave" tick={p.stockToLeave} onTick={(stockToLeave) => face({ stockToLeave })}>
                {mm('Axial (floor) stock to leave', p.axialStock, (axialStock) => face({ axialStock }))}
            </Section>
        </>
    );
}
