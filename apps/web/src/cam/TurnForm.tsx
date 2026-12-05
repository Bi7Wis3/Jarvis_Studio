// The form of a turning operation: the same PropertyManager layout as milling, built from a short table per type.

import { useState, type ReactNode } from 'react';
import {
    num, OPERATION_KINDS, ownSettings, turnCorners, TURN_INFEED_MODES,
    type TurnOperation, type TurnOperationType, type TurnSpeed,
} from '@jarvis/core/cam';
import { chooseTool, useJobs, type Editing } from './camJobs';
import { COOLANTS, Form, Section, TABS } from './camForm';
import { CheckField, NumberField, SelectField } from './fields';
import { ToolPreview } from './ToolPreview';

type Values = Record<string, unknown>;
/** 'feed': a feedrate kept per revolution and per minute; the one in use (Use feed per revolution) is shown. */
type Kind = 'mm' | 'deg' | 'rpm' | 'm/min' | 'count' | 'check' | 'feed' | 'select';
/** [setting, label, kind, shown only when this holds]. */
type Row = [string, string, Kind, ((s: Values) => boolean)?];
type Block = { title: string; rows: Row[]; tick?: string; note?: string };

const on = (key: string) => (s: Values) => !!s[key];

const SELECTS: Record<string, [string, string][]> = {
    infeedMode: TURN_INFEED_MODES.map((m) => [m, m === 'constant area' ? 'Constant area' : 'Constant infeed']),
    // Left-handed threads are not made yet: the list offers what is built.
    threadingHand: [['right', 'Right handed']],
};

const STOCK: Block = { title: 'Stock to leave', rows: [['radialStockToLeave', 'Radial stock to leave', 'mm'], ['axialStockToLeave', 'Axial stock to leave', 'mm']] };
const GROOVING: Row[] = [
    ['tolerance', 'Tolerance', 'mm'],
    ['roughingPasses', 'Roughing passes', 'check'],
    ['maximumGroovingStepover', 'Maximum grooving stepover', 'mm', on('roughingPasses')],
    ['usePecking', 'Use pecking', 'check'],
    ['peckingDepth', 'Pecking depth', 'mm', on('usePecking')],
    ['peckingRetract', 'Pecking retract', 'mm', on('usePecking')],
    ['finishingPasses', 'Finishing passes', 'check'],
    ['maximumStepover', 'Maximum stepover', 'mm', on('finishingPasses')],
    ['finishingFeedrate', 'Finishing feedrate', 'feed', on('finishingPasses')],
];

interface TurnForm {
    /** What the tool must be. */
    tool: string;
    /** Settings on the Tool tab besides the feeds and speeds. */
    toolRows?: Row[];
    /** Which feeds the operation uses. */
    leadIn?: boolean;
    leadOut?: boolean;
    /** Threading keeps one spindle speed and has no feeds of its own. */
    threading?: boolean;
    geometry: Block[];
    geometryNote: string;
    passes: Block[];
    linking: Block[];
}

/** Each turning operation's form, in the reference's order and names where the setting exists. */
const FORMS: Record<TurnOperationType, TurnForm> = {
    turnFace: {
        tool: 'Choose a general turning tool (right hand or neutral).',
        geometry: [
            { title: 'Model', rows: [['faceZ', 'Face Z', 'mm'], ['frontsideStockOffset', 'Frontside stock offset', 'mm']] },
            { title: 'Radii', rows: [['outerRadius', 'Outer radius', 'mm'], ['innerRadius', 'Inner radius', 'mm']] },
        ],
        geometryNote: 'Facing runs from the outer radius in to the inner radius, from the bar\'s front down to the face Z. An inner radius below 0 (at most the nose radius) takes the nose over the centre.',
        passes: [
            {
                title: 'Turning face', rows: [
                    ['multiplePasses', 'Multiple passes', 'check'],
                    ['numberOfStepovers', 'Number of stepovers', 'count', on('multiplePasses')],
                    ['stepover', 'Stepover', 'mm', on('multiplePasses')],
                ], note: 'Number of stepovers 0: as many as the stepover needs.',
            },
            {
                title: 'Finishing passes', tick: 'finishingPasses', rows: [
                    ['finishingStepover', 'Stepover', 'mm'],
                    ['multipleFinishingPasses', 'Multiple finishing passes', 'check'],
                    ['numberOfFinishingPasses', 'Number of finishing passes', 'count', on('multipleFinishingPasses')],
                    ['finishingFeedrate', 'Finishing feedrate', 'feed'],
                ],
            },
            { title: 'Stock to leave', rows: [['axialStockToLeave', 'Axial stock to leave', 'mm']] },
        ],
        linking: [{ title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm'], ['retractDistance', 'Retract distance', 'mm']] }],
    },
    turnProfile: {
        tool: 'Choose a general turning tool (right hand or neutral).',
        toolRows: [['toolClearanceAngleBack', 'Tool clearance angle back', 'deg']],
        leadIn: true,
        leadOut: true,
        geometry: [],
        geometryNote: 'Turning Profile works on the whole outside outline of the part, read from the model about the spindle line. Boring (machine inside) is not built yet: the bore is not read from the model and the stock has no hole.',
        passes: [
            {
                title: 'Turning profile', rows: [
                    ['tolerance', 'Tolerance', 'mm'],
                    ['roughingPasses', 'Roughing passes', 'check'],
                    ['maximumRoughingStepdown', 'Maximum roughing stepdown', 'mm', on('roughingPasses')],
                    ['finishingPasses', 'Finishing passes', 'check'],
                    ['numberOfStepovers', 'Number of stepovers', 'count', on('finishingPasses')],
                    ['maximumStepover', 'Maximum stepover', 'mm', on('finishingPasses')],
                    ['repeatFinishingPass', 'Repeat finishing pass', 'check', on('finishingPasses')],
                    ['finishingFeedrate', 'Finishing feedrate', 'feed', on('finishingPasses')],
                ],
            },
            STOCK,
        ],
        linking: [
            { title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm'], ['retractDistance', 'Retract distance', 'mm']], note: 'Roughing passes pull out at 45 degrees by the retract distance.' },
            {
                title: 'Leads & transitions', rows: [
                    ['leadIn', 'Lead-in (entry)', 'check'],
                    ['linearLeadInAngle', 'Linear lead-in angle', 'deg', on('leadIn')],
                    ['linearLeadInLength', 'Linear lead-in length', 'mm', on('leadIn')],
                    ['leadOut', 'Lead-out (exit)', 'check'],
                    ['sameAsLeadIn', 'Same as lead-in', 'check', on('leadOut')],
                    ['linearLeadOutAngle', 'Linear lead-out angle', 'deg', (s) => !!s.leadOut && !s.sameAsLeadIn],
                    ['linearLeadOutDistance', 'Linear lead-out distance', 'mm', (s) => !!s.leadOut && !s.sameAsLeadIn],
                ],
            },
        ],
    },
    turnProfileGroove: {
        tool: 'Choose a grooving tool.',
        toolRows: [['toolClearanceAngleBack', 'Tool clearance angle back', 'deg']],
        geometry: [{ title: 'Model', rows: [['startRadius', 'Start radius', 'mm']] }],
        geometryNote: 'Turning Profile Groove works on the whole outline: it cuts what the tool of the last outside Turning Profile before it cannot reach, at that tool\'s clearance angle back. Without such a Turning Profile there is nothing to compare with, and it says so. Plunges feed from the start radius.',
        passes: [{ title: 'Turning profile groove', rows: GROOVING }, STOCK],
        linking: [{ title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm']] }],
    },
    turnGroove: {
        tool: 'Choose a grooving tool no wider than the groove.',
        geometry: [{
            title: 'Grooves', rows: [
                ['grooveFront', 'Groove front Z', 'mm'], ['grooveBack', 'Groove back Z', 'mm'], ['grooveBottomRadius', 'Groove bottom radius', 'mm'],
                ['startRadius', 'Start radius', 'mm'],
            ],
        }],
        geometryNote: 'An outside groove between its front and back walls, down to the bottom radius. It starts at the first dip of the part\'s outline; plunges feed from the start radius.',
        passes: [{ title: 'Turning single groove', rows: GROOVING }, STOCK],
        linking: [{ title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm']] }],
    },
    turnChamfer: {
        tool: 'Choose a general turning tool (right hand or neutral).',
        toolRows: [['toolClearanceAngleBack', 'Tool clearance angle back', 'deg']],
        leadIn: true,
        geometry: [],
        geometryNote: 'Choose the outside corner of the part\'s outline to break. Z and X are the corner\'s place in the job (X a radius).',
        passes: [{
            title: 'Turning chamfer', rows: [
                ['chamferWidth', 'Chamfer width', 'mm'], ['chamferAngle', 'Chamfer angle', 'deg'], ['chamferExtension', 'Chamfer extension', 'mm'],
                ['radialStockToLeave', 'Radial stock to leave', 'mm'], ['axialStockToLeave', 'Axial stock to leave', 'mm'],
            ],
        }],
        linking: [{ title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm']] }],
    },
    turnPart: {
        tool: 'Choose a grooving (parting) tool.',
        geometry: [{ title: 'Model', rows: [['partZ', 'Part Z (back face)', 'mm']] }],
        geometryNote: 'The insert\'s front side ends at the part\'s back face, which starts at the back of the part\'s outline.',
        passes: [
            {
                title: 'Turning part', rows: [
                    ['usePecking', 'Use pecking', 'check'],
                    ['peckingDepth', 'Pecking depth', 'mm', on('usePecking')],
                    ['peckingRetract', 'Pecking retract', 'mm'],
                    ['passOver', 'Pass over the centre', 'mm'],
                    ['reducedFeedRadius', 'Reduced feed radius', 'mm'],
                    ['reducedFeedrate', 'Reduced feedrate', 'feed', (s) => Number(s.reducedFeedRadius) > 0],
                    ['reducedSpindleSpeed', 'Reduced spindle speed', 'rpm', (s) => Number(s.reducedFeedRadius) > 0],
                ], note: 'Below the reduced feed radius the reduced feed is used. A reduced spindle speed of 0 keeps the speed; otherwise the tool backs out by the pecking retract to change it.',
            },
            { title: 'Stock to leave', rows: [['axialStockToLeave', 'Axial stock to leave', 'mm']] },
        ],
        linking: [{ title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm']] }],
    },
    turnThread: {
        tool: 'Choose a threading tool: an inside one for an inside thread.',
        toolRows: [['machineInside', 'Machine inside (boring)', 'check']],
        threading: true,
        geometry: [{ title: 'Threads', rows: [['threadDiameter', 'Thread diameter', 'mm'], ['threadStart', 'Thread start Z', 'mm'], ['threadEnd', 'Thread end Z', 'mm']] }],
        geometryNote: 'The crest diameter: the major diameter outside, the minor (bore) diameter inside. The thread runs from its start towards the chuck.',
        passes: [{
            title: 'Turning thread', rows: [
                ['threadingHand', 'Threading hand', 'select'],
                ['threadDepth', 'Thread depth', 'mm'],
                ['numberOfStepdowns', 'Number of stepdowns', 'count'],
                ['firstCutDepth', 'First cut depth', 'mm', (s) => !(Number(s.numberOfStepdowns) >= 1)],
                ['threadPitch', 'Thread pitch', 'mm'],
                ['numberOfThreads', 'Number of threads', 'count'],
                ['infeedMode', 'Infeed mode', 'select'],
                ['infeedAngle', 'Infeed angle', 'deg'],
                ['repeatFinishingPass', 'Repeat finishing pass', 'check'],
                ['springPasses', 'Spring passes', 'count', on('repeatFinishingPass')],
            ], note: 'Number of stepdowns 0: as many as the first cut depth needs. Each pass is one G33 line at one spindle speed; left-handed threads are not made yet.',
        }],
        linking: [{ title: 'Linking', rows: [['safeDistance', 'Safe distance', 'mm'], ['leadIn', 'Lead-in (air before the thread)', 'mm']] }],
    },
};

const UNITS: Partial<Record<Kind, string>> = { mm: 'mm', deg: 'deg', rpm: 'rpm', 'm/min': 'm/min', count: '' };

const fixed = (v: number) => Number(v.toFixed(4));

/** The rows of a block whose condition holds, as fields of `s`. */
function Rows({ rows, s, put, speed }: { rows: Row[]; s: Values; put: (change: Values) => void; speed: TurnSpeed }) {
    const perRev = speed.useFeedPerRevolution;
    return (
        <>
            {rows.filter(([, , , when]) => !when || when(s)).map(([key, label, kind]): ReactNode => {
                if (kind === 'check') {
                    return <CheckField key={key} label={label} value={!!s[key]} onChange={(v) => put({ [key]: v })} />;
                }
                if (kind === 'select') {
                    return <SelectField key={key} label={label} value={String(s[key])} options={SELECTS[key]} onChange={(v) => put({ [key]: v })} />;
                }
                if (kind === 'feed') {
                    const name = perRev ? `${key}PerRevolution` : key;
                    const value = Number(s[name]);
                    return (
                        <div key={key} className="cam-feed-pair">
                            <NumberField label={label} unit={perRev ? 'mm/rev' : 'mm/min'} value={value} onChange={(v) => put({ [name]: v })} />
                            <span className="cam-beside">
                                {perRev ? `${fixed(value * speed.spindleSpeed)} mm/min at ${speed.spindleSpeed} rpm`
                                    : speed.spindleSpeed > 0 ? `${fixed(value / speed.spindleSpeed)} mm/rev at ${speed.spindleSpeed} rpm` : ''}
                            </span>
                        </div>
                    );
                }
                if (kind === 'count') {
                    return <NumberField key={key} label={label} unit="" decimals={0} value={Number(s[key])} onChange={(v) => put({ [key]: Math.max(0, Math.round(v)) })} />;
                }
                return <NumberField key={key} label={label} unit={UNITS[kind]} value={Number(s[key])} onChange={(v) => put({ [key]: v })} />;
            })}
        </>
    );
}

function Blocks({ blocks, s, put, speed }: { blocks: Block[]; s: Values; put: (change: Values) => void; speed: TurnSpeed }) {
    return (
        <>
            {blocks.map((b) => (
                <Section key={b.title} title={b.title} tick={b.tick ? !!s[b.tick] : undefined} onTick={b.tick ? (v) => put({ [b.tick!]: v }) : undefined}>
                    <Rows rows={b.rows} s={s} put={put} speed={speed} />
                    {b.note && <p className="tb-note">{b.note}</p>}
                </Section>
            ))}
        </>
    );
}

const where = (z: number, x: number) => `Z ${fixed(z)} X ${fixed(x)}`;

/** The corner a chamfer breaks: one of the outside corners of the part's outline. */
function CornerList({ op, put }: { op: Extract<TurnOperation, { type: 'turnChamfer' }>; put: (change: Values) => void }) {
    const profile = useJobs((s) => s.preview?.turning?.profile);
    const corners = profile ? turnCorners(profile) : [];
    const key = (z: number, x: number) => `${z} ${x}`;
    const c = op.turn.corner;
    const options: [string, string][] = corners.map((p) => [key(p.z, p.x), where(p.z, p.x)]);
    if (!corners.some((p) => key(p.z, p.x) === key(c.z, c.x))) {
        options.unshift([key(c.z, c.x), `${where(c.z, c.x)} (not a corner of the outline now)`]);
    }
    return (
        <SelectField label="Corner" value={key(c.z, c.x)} options={options}
            onChange={(v) => {
                const [z, x] = v.split(' ').map(Number);
                put({ corner: { z, x } });
            }} />
    );
}

export function TurnOperationForm({ editing }: { editing: Editing }) {
    const [tab, setTab] = useState<typeof TABS[number][0]>('tool');
    const preview = useJobs((s) => s.preview);
    const type = editing.type as TurnOperationType;
    const form = FORMS[type];
    const kind = OPERATION_KINDS[type].label;
    const raw = editing.operation;
    const library = <button type="button" className="sk-small cam-library" onClick={chooseTool}>Library...</button>;
    if (!raw || !('turn' in raw)) {
        return (
            <Form name={editing.operationName} kind={kind}>
                <Section title="Tool: none">{library}<p className="tb-note">{form.tool}</p></Section>
            </Form>
        );
    }
    const op = raw;
    const s = ownSettings(op);
    const speed = op.turn.speed;
    const put = (change: Values) => useJobs.setState({ editing: { ...editing, operation: Object.assign({}, op, { turn: { ...s, ...change } }) } });
    const putSpeed = (change: Partial<TurnSpeed>) => put({ speed: { ...speed, ...change } });
    const error = preview?.operations.find((o) => o.id === op.id)?.error;
    const shown = TABS.filter(([id]) => id !== 'heights');
    const tabs = (
        <div className="cam-icon-tabs" role="tablist">
            {shown.map(([id, label, icon]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} title={label} aria-label={label} onClick={() => setTab(id)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">{icon}</svg>
                </button>
            ))}
        </div>
    );
    // The reference's order: constant surface speed, speeds, then the feeds.
    const speedRows: Row[] = [
        ...(form.threading ? [] : [['useConstantSurfaceSpeed', 'Use constant surface speed', 'check']] as Row[]),
        ['spindleSpeed', 'Spindle speed', 'rpm'],
        ...(form.threading ? [] : [['surfaceSpeed', 'Surface speed', 'm/min', on('useConstantSurfaceSpeed')]] as Row[]),
        ['maximumSpindleSpeed', 'Maximum spindle speed', 'rpm'],
        ...(form.threading ? [] : [['minimumSpindleSpeed', 'Minimum spindle speed', 'rpm', on('useConstantSurfaceSpeed')]] as Row[]),
        ['clockwise', 'Spindle clockwise (M3)', 'check'],
        ...(form.threading ? [] : [
            ['useFeedPerRevolution', 'Use feed per revolution', 'check'],
            ['cuttingFeedrate', 'Cutting feedrate', 'feed'],
            ...(form.leadIn ? [['leadInFeedrate', 'Lead-in feedrate', 'feed']] : []),
            ...(form.leadOut ? [['leadOutFeedrate', 'Lead-out feedrate', 'feed']] : []),
        ] as Row[]),
    ];
    return (
        <Form name={editing.operationName} kind={kind} tabs={tabs}>
            {error && <p className="cam-error">No toolpath: {error}</p>}
            {tab === 'tool' && (
                <>
                    <Section title={`Tool: T${num(op.tool.nc, 'number')} ${op.tool.description || op.tool.type}`}>
                        {library}
                        <div className="cam-op-tool"><ToolPreview tool={op.tool} /></div>
                        <SelectField label="Coolant" value={speed.coolant || 'disabled'} options={COOLANTS} onChange={(coolant) => putSpeed({ coolant })} />
                        {form.toolRows && <Rows rows={form.toolRows} s={s} put={put} speed={speed} />}
                    </Section>
                    <Section title="Feed & speed">
                        <Rows rows={speedRows} s={speed as unknown as Values} put={(change) => putSpeed(change as Partial<TurnSpeed>)} speed={speed} />
                        <p className="tb-note">
                            {form.threading ? 'Threading runs at one spindle speed throughout, so the passes stay in step; the feed follows the pitch.'
                                : 'The lathe has no feed per revolution or constant surface speed of its own: feeds are written in mm/min at the speed in force, and a constant surface speed is approximated by changing the speed between passes, never inside a cut.'}
                        </p>
                    </Section>
                </>
            )}
            {tab === 'geometry' && (
                <>
                    {op.type === 'turnChamfer' && <Section title="Chamfers"><CornerList op={op} put={put} /></Section>}
                    <Blocks blocks={form.geometry} s={s} put={put} speed={speed} />
                    <p className="tb-note">{form.geometryNote} Picking on the model is not built yet for turning: the values are typed.</p>
                </>
            )}
            {tab === 'passes' && <Blocks blocks={form.passes} s={s} put={put} speed={speed} />}
            {tab === 'linking' && <Blocks blocks={form.linking} s={s} put={put} speed={speed} />}
        </Form>
    );
}
