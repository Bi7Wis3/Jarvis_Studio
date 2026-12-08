// The tool dialogs: mill tool (General, Cutter, Holder, Holder geometry, Feed & speed) and turning tool (General,
// Insert, Holder, Setup, Feed & speed), with the preview on the right.

import { useState } from 'react';
import {
    feedPerTooth, isTurning, MILL_TYPES, num, rpmForSurfaceSpeed, str, surfaceSpeed, toolProblem, TURN_TYPES,
    type CamTool, type LibraryHolder, type Params, type ToolHolder,
} from '@jarvis/core/cam';
import { CheckField, Group, NumberField, SelectField, TextField } from './fields';
import { HolderPreview, ToolPreview } from './ToolPreview';
import { typeName, unitShort } from './labels';

type Group3 = 'nc' | 'body' | 'insert' | 'turningHolder' | 'turningSetup' | 'motion';

const COOLANTS: [string, string][] = ['disabled', 'flood', 'mist', 'through tool', 'air', 'air through tool', 'suction', 'flood and mist', 'flood and through tool']
    .map((v) => [v, v === 'disabled' ? 'Disabled' : v[0].toUpperCase() + v.slice(1)]);
const MATERIALS: [string, string][] = [['unspecified', 'Unspecified'], ['hss', 'HSS'], ['carbide', 'Carbide'], ['ti coated', 'Ti coated'], ['ceramics', 'Ceramics']];
const SHAPES: [string, string][] = [
    ['C', 'C: 80° diamond'], ['D', 'D: 55° diamond'], ['V', 'V: 35° diamond'], ['E', 'E: 75° diamond'], ['M', 'M: 86° diamond'],
    ['K', 'K: 55° parallelogram'], ['S', 'S: square'], ['T', 'T: triangle'], ['R', 'R: round'],
    ['groove square', 'Groove, square'], ['groove round', 'Groove, round'],
];

function SectionTable({ holder, onChange, unit }: { holder: ToolHolder; onChange: (h: ToolHolder) => void; unit: string }) {
    const set = (i: number, key: 'diameter' | 'length', v: number) =>
        onChange({ ...holder, sections: holder.sections.map((s, j) => j === i ? { ...s, [key]: Math.max(v, 0) } : s) });
    return (
        <div className="cam-sections">
            <p className="cam-note">Bottom first. Each row is the height up from the row before to its diameter.</p>
            {holder.sections.map((s, i) => (
                <div key={i} className="cam-row">
                    <NumberField label="Height" unit={unit} value={s.length} onChange={(v) => set(i, 'length', v)} />
                    <NumberField label="Diameter" unit={unit} value={s.diameter} onChange={(v) => set(i, 'diameter', v)} />
                    <button type="button" className="sk-small" title="Remove this row"
                        onClick={() => onChange({ ...holder, sections: holder.sections.filter((_, j) => j !== i) })}>Remove</button>
                </div>
            ))}
            <button type="button" className="sk-small"
                onClick={() => onChange({ ...holder, sections: [...holder.sections, { diameter: holder.sections.at(-1)?.diameter ?? 20, length: holder.sections.length ? 5 : 0 }] })}>
                Add row
            </button>
        </div>
    );
}

interface DialogProps {
    tool: CamTool;
    isNew: boolean;
    holders: LibraryHolder[];
    error: string | null;
    onSave: (tool: CamTool) => void;
    onCancel: () => void;
}

export function ToolDialog({ tool: start, isNew, holders, error, onSave, onCancel }: DialogProps) {
    const [tool, setTool] = useState(start);
    const turning = isTurning(tool.type);
    const tabs = turning ? ['General', 'Insert', 'Holder', 'Setup', 'Feed & speed'] : ['General', 'Cutter', 'Holder', 'Holder geometry', 'Feed & speed'];
    const [tab, setTab] = useState(isNew ? tabs[1] : tabs[0]);
    const [hot, setHot] = useState<string | null>(null);
    /** Only to work out the grayed values of a turning tool. */
    const [atDiameter, setAtDiameter] = useState(10);
    const unit = unitShort(tool.unit);
    const speedUnit = tool.unit === 'inches' ? 'ft/min' : 'm/min';
    const perMinute = `${unit}/min`;

    const patch = (p: Partial<CamTool>) => setTool((t) => ({ ...t, ...p }));
    const set = (group: Group3, values: Params) => setTool((t) => ({ ...t, [group]: { ...t[group], ...values } }));
    const number = (group: Group3, key: string, label: string, u?: string) => (
        <NumberField label={label} unit={u} value={num(tool[group], key)} onFocus={() => setHot(key)} onChange={(v) => set(group, { [key]: v })} />
    );
    const length = (key: string, label: string) => number('body', key, label, unit);

    const types = (turning ? TURN_TYPES : MILL_TYPES).map((v) => [v, typeName(v)] as [string, string]);
    const unitSelect = (
        <SelectField label="Unit" value={tool.unit} options={[['millimeters', 'Millimeters'], ['inches', 'Inches']]}
            onChange={(v) => patch({ unit: v as CamTool['unit'] })} />
    );
    const drill = ['drill', 'spot drill', 'center drill'].includes(tool.type);
    const tapered = tool.type === 'chamfer mill' || tool.type === 'counter sink';

    const general = (
        <Group title="General">
            <div className="cam-columns">
                <div>
                    {number('nc', 'number', 'Number')}
                    {turning ? number('nc', 'compensation-offset', 'Compensation offset') : (
                        <>
                            {number('nc', 'length-offset', 'Length offset')}
                            {number('nc', 'diameter-offset', 'Diameter offset')}
                        </>
                    )}
                    {number('nc', 'turret', 'Turret')}
                    <CheckField label="Manual tool change" value={tool.nc['manual-tool-change'] === true} onChange={(v) => set('nc', { 'manual-tool-change': v })} />
                    <CheckField label="Break control" value={tool.nc['break-control'] === true} onChange={(v) => set('nc', { 'break-control': v })} />
                </div>
                <div>
                    <SelectField label="Coolant" value={tool.coolant} options={COOLANTS} onChange={(v) => patch({ coolant: v })} />
                    <SelectField label="Material" value={tool.material} options={MATERIALS} onChange={(v) => patch({ material: v })} />
                </div>
                <div>
                    <TextField label="Description" value={tool.description} onChange={(v) => patch({ description: v })} />
                    <TextField label="Comment" value={tool.comment} onChange={(v) => patch({ comment: v })} />
                    <TextField label="Vendor" value={tool.vendor} onChange={(v) => patch({ vendor: v })} />
                    <TextField label="Product ID" value={tool.productId} onChange={(v) => patch({ productId: v })} />
                </div>
            </div>
        </Group>
    );

    const cutter = (
        <div className="cam-columns">
            <div>
                <SelectField label="Type" value={tool.type} options={types} onChange={(v) => patch({ type: v })} />
                {unitSelect}
                {length('diameter', 'Diameter')}
                {['bull nose end mill', 'radius mill', 'flat end mill', 'face mill'].includes(tool.type) && length('corner-radius', 'Corner radius')}
                {(drill || tapered) && number('body', 'taper-angle', drill ? 'Point angle' : 'Taper angle', '°')}
                {(drill || tapered || tool.type === 'radius mill') && length('tip-diameter', 'Tip diameter')}
                {(tool.type.startsWith('tap') || tool.type === 'thread mill') && length('thread-pitch', 'Thread pitch')}
            </div>
            <div>
                {length('flute-length', 'Flute length')}
                {length('shoulder-length', 'Shoulder length')}
                {length('body-length', 'Body length')}
                {length('overall-length', 'Overall length')}
                {length('shaft-diameter', 'Shaft diameter')}
            </div>
        </div>
    );

    const holderTab = (
        <>
            <SelectField label="Holder from a library"
                value={tool.holder ? holders.find((h) => h.description === tool.holder!.description)?.id ?? 'own' : 'none'}
                options={[['none', 'No holder'], ...(tool.holder && !holders.some((h) => h.description === tool.holder!.description)
                    ? [['own', tool.holder.description || 'This tool\'s holder'] as [string, string]] : []),
                ...holders.map((h) => [h.id, h.description] as [string, string])]}
                onChange={(v) => {
                    const found = holders.find((h) => h.id === v);
                    if (found) {
                        const { id: _id, unit: _unit, ...holder } = found;
                        patch({ holder });
                    } else if (v === 'none') {
                        patch({ holder: null });
                    }
                }} />
            {tool.holder && (['description', 'comment', 'vendor', 'productId'] as const).map((key) => (
                <TextField key={key} label={`Holder ${key === 'productId' ? 'product ID' : key}`} value={tool.holder![key] ?? ''}
                    onChange={(v) => patch({ holder: { ...tool.holder!, [key]: v } })} />
            ))}
        </>
    );

    const holderGeometry = (
        <SectionTable unit={unit} holder={tool.holder ?? { description: '', sections: [] }}
            onChange={(h) => patch({ holder: h.sections.length ? h : null })} />
    );

    // Mill feeds: each pair is two ways of saying the same thing; typing either one sets the other.
    const d = num(tool.body, 'diameter');
    const rpm = num(tool.motion, 'spindle-rpm');
    const teeth = num(tool.body, 'number-of-flutes');
    const millFeeds = (
        <div className="cam-columns">
            <div>
                <Group title="Speed">
                    {number('motion', 'spindle-rpm', 'Spindle speed', 'rpm')}
                    <NumberField label="Surface speed" unit={speedUnit} decimals={3} value={surfaceSpeed(d, rpm, tool.unit)}
                        onChange={(v) => set('motion', { 'spindle-rpm': rpmForSurfaceSpeed(d, v, tool.unit) })} />
                    {number('motion', 'ramp-spindle-rpm', 'Ramp spindle speed', 'rpm')}
                </Group>
                <Group title="Cutter">
                    {number('body', 'number-of-flutes', 'Number of flutes')}
                    {(tool.type.startsWith('tap') || tool.type === 'thread mill') && length('thread-pitch', 'Thread pitch')}
                </Group>
            </div>
            <div>
                <Group title="Feedrates">
                    {number('motion', 'cutting-feedrate', 'Cutting feedrate', perMinute)}
                    <NumberField label="Feed per tooth" unit={unit} decimals={5} value={feedPerTooth(num(tool.motion, 'cutting-feedrate'), rpm, teeth)}
                        disabled={!(rpm > 0 && teeth > 0)} onChange={(v) => set('motion', { 'cutting-feedrate': v * rpm * teeth })} />
                    {number('motion', 'entry-feedrate', 'Lead-in feedrate', perMinute)}
                    {number('motion', 'exit-feedrate', 'Lead-out feedrate', perMinute)}
                    {number('motion', 'ramp-feedrate', 'Ramp feedrate', perMinute)}
                </Group>
            </div>
            <div>
                <Group title="Vertical feedrates">
                    {number('motion', 'plunge-feedrate', 'Plunge feedrate', perMinute)}
                    <NumberField label="Feed per revolution" unit={unit} decimals={5} value={rpm > 0 ? num(tool.motion, 'plunge-feedrate') / rpm : 0}
                        disabled={!(rpm > 0)} onChange={(v) => set('motion', { 'plunge-feedrate': v * rpm })} />
                    {number('motion', 'retract-feedrate', 'Retract feedrate', perMinute)}
                </Group>
                <Group title="Spindle rotation">
                    <SelectField label="Direction" value={tool.motion.clockwise === false ? 'ccw' : 'cw'} options={[['cw', 'Clockwise'], ['ccw', 'Counter-clockwise']]}
                        onChange={(v) => set('motion', { clockwise: v === 'cw' })} />
                </Group>
            </div>
        </div>
    );

    const shape = str(tool.insert, 'shape');
    const groove = shape.startsWith('groove');
    const insert = (
        <div className="cam-columns">
            <div>
                <SelectField label="Type" value={tool.type} options={types} onChange={(v) => patch({ type: v })} />
                {unitSelect}
                {!groove && number('insert', 'diameter', 'Inscribed circle', unit)}
                {number('insert', 'corner-radius', 'Corner radius', unit)}
            </div>
            <div>
                <SelectField label="Shape" value={shape} options={SHAPES} onChange={(v) => set('insert', { shape: v })} />
                <TextField label="Name" value={tool.description} onChange={(v) => patch({ description: v })} />
                {groove && (
                    <>
                        {number('insert', 'insert-width', 'Insert width', unit)}
                        {number('insert', 'groove-width', 'Groove width', unit)}
                        {number('insert', 'head-length', 'Head length', unit)}
                        {number('insert', 'overall-length', 'Insert length', unit)}
                    </>
                )}
                {tool.type === 'turning threading' && (
                    <>
                        {number('insert', 'thread-pitch', 'Thread pitch', unit)}
                        <CheckField label="Internal thread" value={tool.insert['internal-thread'] === true} onChange={(v) => set('insert', { 'internal-thread': v })} />
                    </>
                )}
            </div>
            <div>
                <TextField label="Cross section" value={str(tool.insert, 'cross-section')} onChange={(v) => set('insert', { 'cross-section': v })} />
                <TextField label="Tolerance" value={str(tool.insert, 'tolerance')} onChange={(v) => set('insert', { tolerance: v })} />
                {number('insert', 'relief-angle', 'Relief angle', '°')}
                {number('insert', 'thickness', 'Thickness', unit)}
            </div>
        </div>
    );

    const turnHolder = (
        <div className="cam-columns">
            <div>
                {number('turningHolder', 'cutting-width', 'Cutting width', unit)}
                {number('turningHolder', 'head-length', 'Head length', unit)}
                {number('turningHolder', 'overall-length', 'Overall length', unit)}
            </div>
            <div>
                <TextField label="Style" value={str(tool.turningHolder, 'style')} onChange={(v) => set('turningHolder', { style: v })} />
                <SelectField label="Hand" value={str(tool.turningHolder, 'hand', 'R')} options={[['R', 'Right hand'], ['L', 'Left hand'], ['N', 'Neutral']]}
                    onChange={(v) => set('turningHolder', { hand: v })} />
                <TextField label="Clamping" value={str(tool.turningHolder, 'clamping')} onChange={(v) => set('turningHolder', { clamping: v })} />
            </div>
            <div>
                {number('turningHolder', 'shank-height', 'Shank height', unit)}
                {number('turningHolder', 'shank-width', 'Shank width', unit)}
                <CheckField label="Round shank" value={tool.turningHolder['round-shank'] === true} onChange={(v) => set('turningHolder', { 'round-shank': v })} />
            </div>
        </div>
    );

    const setup = (
        <>
            <Group title="Orientation in turret">
                {number('turningSetup', 'tool-angle', 'Orientation', '°')}
                <div className="cam-row">
                    {[0, 90, 180, 270].map((a) => <button key={a} type="button" className="sk-small" onClick={() => set('turningSetup', { 'tool-angle': a })}>{a}°</button>)}
                </div>
            </Group>
            <Group title="Compensation">
                <SelectField label="Compensation" value={str(tool.turningSetup, 'compensation', 'tip')}
                    options={[['tip', 'Tip'], ['tip tangent', 'Tip tangent'], ['insert center', 'Insert center']]} onChange={(v) => set('turningSetup', { compensation: v })} />
            </Group>
            <Group title="Spindle rotation">
                <SelectField label="Direction" value={tool.motion.clockwise === false ? 'ccw' : 'cw'} options={[['cw', 'Forward (M3)'], ['ccw', 'Reverse (M4)']]}
                    onChange={(v) => set('motion', { clockwise: v === 'cw' })} />
            </Group>
        </>
    );

    // A turning tool with no spindle speed of its own keeps constant surface speed.
    const css = !('spindle-rpm' in tool.motion);
    const perRev = tool.motion['feed-mode'] === 'per-revolution';
    const stored = num(tool.motion, 'surface-speed');
    const perUnit = tool.unit === 'inches' ? 12 : 1000;
    const turnRpm = css ? rpmForSurfaceSpeed(atDiameter, stored / perUnit, tool.unit) : num(tool.motion, 'spindle-rpm');
    const feed = (key: string, label: string) => (
        <div className="cam-row" key={key}>
            {number('motion', key, label, perRev ? `${unit}/rev` : perMinute)}
            <NumberField label={perRev ? 'Per minute' : 'Per revolution'} disabled unit={perRev ? perMinute : unit}
                value={perRev ? num(tool.motion, key) * turnRpm : turnRpm > 0 ? num(tool.motion, key) / turnRpm : 0} onChange={() => { }} />
        </div>
    );
    const turnFeeds = (
        <>
            <Group title="Speed">
                <CheckField label="Use constant surface speed" value={css} onChange={(v) => setTool((t) => {
                    const { 'spindle-rpm': _rpm, ...motion } = t.motion;
                    return { ...t, motion: v ? { ...motion, 'surface-speed': stored || 100 * perUnit } : { ...motion, 'spindle-rpm': Math.round(turnRpm) || 1000 } };
                })} />
                <div className="cam-row">
                    {css
                        ? <NumberField label="Surface speed" unit={speedUnit} value={stored / perUnit} onChange={(v) => set('motion', { 'surface-speed': v * perUnit })} />
                        : number('motion', 'spindle-rpm', 'Spindle speed', 'rpm')}
                    <NumberField label={css ? 'Spindle speed' : 'Surface speed'} disabled unit={css ? 'rpm' : speedUnit}
                        value={css ? turnRpm : surfaceSpeed(atDiameter, turnRpm, tool.unit)} onChange={() => { }} />
                    <NumberField label="At diameter" unit={unit} value={atDiameter} onChange={setAtDiameter} />
                </div>
                <p className="cam-note">The diameter only works out the grayed values.</p>
            </Group>
            <Group title="Feedrates">
                <CheckField label="Use feed per revolution" value={perRev} onChange={(v) => setTool((t) => {
                    const factor = v ? 1 / (turnRpm || 1) : turnRpm || 1;
                    const motion: Params = { ...t.motion, 'feed-mode': v ? 'per-revolution' : 'per-minute' };
                    for (const key of ['cutting-feedrate', 'entry-feedrate', 'exit-feedrate']) {
                        motion[key] = num(t.motion, key) * factor;
                    }
                    return { ...t, motion };
                })} />
                {feed('cutting-feedrate', 'Cutting feedrate')}
                {feed('entry-feedrate', 'Lead-in feedrate')}
                {feed('exit-feedrate', 'Lead-out feedrate')}
            </Group>
        </>
    );

    const body = tab === 'General' ? general : tab === 'Cutter' ? cutter : tab === 'Insert' ? insert
        : tab === 'Holder' ? (turning ? turnHolder : holderTab) : tab === 'Holder geometry' ? holderGeometry
            : tab === 'Setup' ? setup : turning ? turnFeeds : millFeeds;
    const problem = toolProblem(tool);

    return (
        <div className="cam-shade">
            <div className="cam-dialog" role="dialog" aria-modal="true" aria-label="Tool">
                <div className="cam-head">{isNew ? 'New' : 'Edit'} {turning ? 'turning tool' : 'mill tool'}: #{num(tool.nc, 'number')} {tool.description}</div>
                <div className="cam-tabs" role="tablist">
                    {tabs.map((t) => (
                        <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); setHot(null); }}>{t}</button>
                    ))}
                </div>
                <div className="cam-dialog-body">
                    <div className="cam-pane" key={`${tool.id}-${tab}`}>{body}</div>
                    <div className="cam-view"><ToolPreview tool={tool} highlight={hot} /></div>
                </div>
                <div className="cam-foot">
                    <span className="cam-error">{problem ?? error}</span>
                    <button type="button" className="sk-small primary" disabled={!!problem} onClick={() => onSave(tool)}>OK</button>
                    <button type="button" className="sk-small" onClick={onCancel}>Cancel</button>
                </div>
            </div>
        </div>
    );
}

export function HolderDialog({ holder: start, error, onSave, onCancel }: {
    holder: LibraryHolder;
    error: string | null;
    onSave: (h: LibraryHolder) => void;
    onCancel: () => void;
}) {
    const [holder, setHolder] = useState(start);
    const problem = !holder.description.trim() ? 'Give the holder a description' : !holder.sections.length ? 'Add at least one row' : null;
    return (
        <div className="cam-shade">
            <div className="cam-dialog" role="dialog" aria-modal="true" aria-label="Holder">
                <div className="cam-head">Mill holder</div>
                <div className="cam-dialog-body">
                    <div className="cam-pane">
                        {(['description', 'comment', 'vendor', 'productId'] as const).map((key) => (
                            <TextField key={key} label={key === 'productId' ? 'Product ID' : key[0].toUpperCase() + key.slice(1)} value={holder[key] ?? ''}
                                onChange={(v) => setHolder({ ...holder, [key]: v })} />
                        ))}
                        <SelectField label="Unit" value={holder.unit} options={[['millimeters', 'Millimeters'], ['inches', 'Inches']]}
                            onChange={(v) => setHolder({ ...holder, unit: v as LibraryHolder['unit'] })} />
                        <SectionTable unit={unitShort(holder.unit)} holder={holder} onChange={(h) => setHolder({ ...holder, sections: h.sections })} />
                    </div>
                    <div className="cam-view"><HolderPreview holder={holder} /></div>
                </div>
                <div className="cam-foot">
                    <span className="cam-error">{problem ?? error}</span>
                    <button type="button" className="sk-small primary" disabled={!!problem} onClick={() => onSave(holder)}>OK</button>
                    <button type="button" className="sk-small" onClick={onCancel}>Cancel</button>
                </div>
            </div>
        </div>
    );
}
