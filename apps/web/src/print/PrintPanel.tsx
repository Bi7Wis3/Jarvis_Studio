// The left panel in Print mode: the slicer, the three profiles, the parts on the plate, the settings changed for this
// print, slicing, the result and the layer preview's controls.

import { useEffect, useState, type ReactNode } from 'react';
import type { Part } from '@jarvis/core';
import type { PrintJob, PrintProfileKind } from '@jarvis/core/print';
import { Section } from '../cam/camForm';
import { CheckField, SelectField } from '../cam/fields';
import { useStudio } from '../state';
import {
    allOnPlate, clampCopies, formatCost, formatLength, formatTime, formatWeight, legend, MAX_COPIES, overrideChange, shownPlate, typedNumber,
    withCopies, withPart, type OverrideKey,
} from './printModel';
import {
    cancelSlice, changeJob, chosenProfile, reloadPrint, setLayer, setPrintMode, showPrint, slice, usePrint, type PrintJobChange,
} from './printState';
import { SUPPORT_QUICK } from './optionModel';
import { loadOptions, loadProfileValues, openEditor, useOptions } from './optionsState';
import { ProfileEditor } from './ProfileEditor';
import { MoreSettings, SupportChoices } from './PrintSettings';
import '../cam/cam.css';
import './print.css';
import './options.css';

const mm = (v: number): string => (Number.isFinite(v) ? String(Number(v.toFixed(4))) : '?');

/** A number kept as typed until Enter or leaving the field: each change is one step of Undo. */
function NumberInput({ value, onCommit, disabled, label, unit }: {
    value: number;
    onCommit: (v: number) => void;
    disabled?: boolean;
    label: string;
    unit?: string;
}) {
    const [text, setText] = useState(mm(value));
    const [typing, setTyping] = useState(false);
    useEffect(() => {
        if (!typing) {
            setText(mm(value));
        }
    }, [value, typing]);
    const commit = () => {
        setTyping(false);
        const n = typedNumber(text);
        if (n === null || n === value) {
            setText(mm(value));
            return;
        }
        onCommit(n);
    };
    return (
        <span className="cam-input">
            <input inputMode="decimal" aria-label={label} value={text} disabled={disabled}
                onFocus={() => setTyping(true)}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                        setText(mm(value));
                        setTyping(false);
                    }
                }} />
            {unit && <em>{unit}</em>}
        </span>
    );
}

/** A profile's summary line, with the button opening it in the editor. */
function Summary({ kind, name, children }: { kind: PrintProfileKind; name: string; children: ReactNode }) {
    return (
        <div className="print-summary-row">
            <p className="print-summary">{children}</p>
            <button type="button" className="sk-small" disabled={!name} title={`Edit every setting of ${name}`} onClick={() => openEditor(kind, name)}>Edit</button>
        </div>
    );
}

/** A setting of this print: its own value, or (ticked) the profile's, shown greyed. */
function Override({ label, ownValue, profileValue, children }: { label: string; ownValue: boolean; profileValue: (use: boolean) => void; children: ReactNode }) {
    return (
        <div className={`print-override ${ownValue ? '' : 'print-from-profile'}`}>
            <span className="print-override-label">{label}</span>
            {children}
            <label className="cam-check print-use-profile" title="Use the value of the print settings profile">
                <input type="checkbox" checked={!ownValue} onChange={(e) => profileValue(e.target.checked)} />
                <span>Use profile value</span>
            </label>
        </div>
    );
}

export function PrintPanel() {
    const history = useStudio((s) => s.history);
    const workspace = useStudio((s) => s.workspace);
    const activePart = useStudio((s) => s.activePart);
    const saved = history?.printJob;
    const savedKey = JSON.stringify(saved ?? null);
    const projectName = history?.name;
    const server = usePrint((s) => s.server);
    const busy = usePrint((s) => s.busy);
    const slicing = usePrint((s) => s.slicing);
    const progress = usePrint((s) => s.progress);
    const error = usePrint((s) => s.error);
    const editing = useOptions((s) => s.editing);
    const chosen = saved ?? server?.job;
    // After Undo, Redo or opening another project, show what the server has now.
    useEffect(() => {
        usePrint.setState({ error: null });
        void reloadPrint();
    }, [projectName, savedKey]);
    useEffect(() => {
        void loadOptions();
    }, [!!server?.slicer]);
    // The chosen profiles' values, for the placeholders of per-print settings.
    useEffect(() => {
        if (!editing) {
            for (const kind of ['printer', 'process', 'filament'] as const) {
                void loadProfileValues(kind, chosen?.[kind] ?? '');
            }
        }
    }, [chosen?.printer, chosen?.process, chosen?.filament, editing]);
    if (!history) {
        return null;
    }
    if (editing) {
        return <ProfileEditor />;
    }
    const parts = history.parts.filter((p) => !p.instanceOf);
    const ids = parts.map((p) => p.id);
    const job: PrintJob | null = saved ?? server?.job ?? null;
    const plate = job ? shownPlate(saved, job, workspace, activePart, ids) : [];
    // Until the project has a job of its own, the plate as shown goes with the first change.
    const change = (c: PrintJobChange) => changeJob(saved ? c : { plate, ...c });
    const running = slicing || !!progress;
    const printer = chosenProfile(server, job, 'printer');
    const process = chosenProfile(server, job, 'process');
    const filament = chosenProfile(server, job, 'filament');
    const o = job?.overrides ?? {};
    const supportsOn = o.supports ?? process?.supports ?? false;
    const setOverride = <K extends OverrideKey>(key: K, value: PrintJob['overrides'][K] | null) => void change(overrideChange(key, value));
    const slicer = server?.slicer;
    const canSlice = !!slicer && !!job && plate.length > 0 && !busy && !running;
    const sliceTitle = !slicer ? 'The slicer is not installed' : !plate.length ? 'Tick the parts to print' : 'Slice the plate into layers and write the g-code';
    return (
        <div className="cam-form print-panel">
            <div className="print-head">
                <div className="cam-pm-head"><b>Print</b><span>{history.name}</span></div>
                <button type="button" className="sk-small" onClick={() => setPrintMode(false)} title="Leave Print and go back to the tree">Close</button>
            </div>
            <div className="cam-form-body">
                {error && <p className="cam-error" role="alert">{error}</p>}
                {busy && !running && <p className="cam-busy" role="status"><i aria-hidden="true" />Saving…</p>}
                <Section title="Slicer">
                    {!server ? <p className="tb-note">Asking the server…</p> : slicer ? (
                        <p className="print-line" title={slicer.path}>{slicer.name} {slicer.version}</p>
                    ) : (
                        <>
                            <p className="cam-warning print-flush">PrusaSlicer was not found on this computer, so nothing can be sliced yet.</p>
                            <p className="tb-note">Install it with:</p>
                            <code className="print-code">{server.install}</code>
                        </>
                    )}
                </Section>
                {server && job && (
                    <>
                        <Section title="Profiles">
                            <fieldset className="print-plain" disabled={running}>
                                <SelectField label="Printer" value={job.printer} options={server.profiles.printer.map((p) => [p.name, p.name])}
                                    onChange={(printer) => void change({ printer })} />
                                <Summary kind="printer" name={job.printer}>{printer ? `Bed ${mm(printer.bed[0])} x ${mm(printer.bed[1])} x ${mm(printer.bed[2])} mm, nozzle ${mm(printer.nozzle)} mm` : ''}</Summary>
                                <SelectField label="Print settings" value={job.process} options={server.profiles.process.map((p) => [p.name, p.name])}
                                    onChange={(process) => void change({ process })} />
                                <Summary kind="process" name={job.process}>{process ? `Layer height ${mm(process.layerHeight)} mm, infill ${mm(process.infill)}\u00a0%` : ''}</Summary>
                                <SelectField label="Filament" value={job.filament} options={server.profiles.filament.map((p) => [p.name, p.name])}
                                    onChange={(filament) => void change({ filament })} />
                                <Summary kind="filament" name={job.filament}>{filament ? `${filament.type}, nozzle ${mm(filament.nozzleTemperature)} °C, bed ${mm(filament.bedTemperature)} °C` : ''}</Summary>
                            </fieldset>
                        </Section>
                        <Section title="Plate">
                            <fieldset className="print-plain" disabled={running}>
                                <div className="cam-actions">
                                    <button type="button" className="sk-small" onClick={() => void change({ plate: allOnPlate(plate, ids) })}>All</button>
                                    <button type="button" className="sk-small" onClick={() => void change({ plate: [] })}>None</button>
                                </div>
                                <PlateList parts={parts} plate={plate} onPlate={(next) => void change({ plate: next })} />
                            </fieldset>
                        </Section>
                        <Section title="This print">
                            <fieldset className="print-plain" disabled={running}>
                                <Override label="Layer height" ownValue={o.layerHeight !== undefined}
                                    profileValue={(use) => setOverride('layerHeight', use ? null : process?.layerHeight ?? 0.2)}>
                                    <NumberInput label="Layer height" unit="mm" value={o.layerHeight ?? process?.layerHeight ?? NaN}
                                        disabled={o.layerHeight === undefined} onCommit={(v) => setOverride('layerHeight', v)} />
                                </Override>
                                <Override label="Infill" ownValue={o.infill !== undefined}
                                    profileValue={(use) => setOverride('infill', use ? null : process?.infill ?? 20)}>
                                    <NumberInput label="Infill" unit="%" value={o.infill ?? process?.infill ?? NaN}
                                        disabled={o.infill === undefined} onCommit={(v) => setOverride('infill', v)} />
                                </Override>
                                <Override label="Supports" ownValue={o.supports !== undefined}
                                    profileValue={(use) => setOverride('supports', use ? null : process?.supports ?? false)}>
                                    <fieldset className="print-plain" disabled={o.supports === undefined}>
                                        <CheckField label="Where overhangs need them" value={o.supports ?? process?.supports ?? false}
                                            onChange={(v) => setOverride('supports', v)} />
                                    </fieldset>
                                </Override>
                                {supportsOn && <SupportChoices job={job} change={(c) => void change(c)} />}
                                <Override label="Brim" ownValue={o.brim !== undefined}
                                    profileValue={(use) => setOverride('brim', use ? null : process?.brim ?? 0)}>
                                    <NumberInput label="Brim width" unit="mm" value={o.brim ?? process?.brim ?? NaN}
                                        disabled={o.brim === undefined} onCommit={(v) => setOverride('brim', v)} />
                                </Override>
                                <p className="tb-note">Brim width 0 is no brim.</p>
                                <MoreSettings job={job} change={(c) => void change(c)} shownElsewhere={supportsOn ? SUPPORT_QUICK.map(([k]) => k) : []} />
                            </fieldset>
                        </Section>
                    </>
                )}
                {running ? (
                    <div className="print-running" role="status">
                        <div className="print-bar"><i style={{ width: `${Math.max(2, Math.min(100, progress?.percent ?? 0))}%` }} /></div>
                        <div className="print-running-row">
                            <span>{progress?.text ?? 'Slicing'}…</span>
                            <button type="button" className="sk-small" onClick={() => void cancelSlice()}>Cancel</button>
                        </div>
                    </div>
                ) : (
                    <button type="button" className="sk-small print-slice" disabled={!canSlice} title={sliceTitle}
                        onClick={() => void slice(saved ? undefined : plate)}>Slice</button>
                )}
                {server?.result && <ResultSection />}
                <LayersSection />
            </div>
        </div>
    );
}

function PlateList({ parts, plate, onPlate }: { parts: Part[]; plate: PrintJob['plate']; onPlate: (plate: PrintJob['plate']) => void }) {
    const order = parts.map((p) => p.id);
    if (!parts.length) {
        return <p className="tb-note">The project has no parts yet.</p>;
    }
    return (
        <ul className="print-plate" aria-label="Parts on the plate">
            {parts.map((part) => {
                const item = plate.find((p) => p.partId === part.id);
                return (
                    <li key={part.id}>
                        <label className="cam-check" title={part.name}>
                            <input type="checkbox" checked={!!item} onChange={(e) => onPlate(withPart(plate, part.id, e.target.checked, order))} />
                            <span>{part.name}</span>
                        </label>
                        {item && (
                            <CopiesInput value={item.copies} onCommit={(copies) => onPlate(withCopies(plate, part.id, copies))} name={part.name} />
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

function CopiesInput({ value, onCommit, name }: { value: number; onCommit: (v: number) => void; name: string }) {
    const [text, setText] = useState(String(value));
    useEffect(() => setText(String(value)), [value]);
    const commit = () => {
        const n = typedNumber(text);
        const copies = n === null ? value : clampCopies(n);
        setText(String(copies));
        if (copies !== value) {
            onCommit(copies);
        }
    };
    return (
        <span className="cam-input print-copies" title="Copies">
            <input type="number" min={1} max={MAX_COPIES} step={1} aria-label={`Copies of ${name}`} value={text}
                onChange={(e) => setText(e.target.value)} onBlur={commit}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }} />
            <em>x</em>
        </span>
    );
}

function ResultSection() {
    const result = usePrint((s) => s.server?.result);
    if (!result) {
        return null;
    }
    const href = `/api/print/gcode/${encodeURIComponent(result.file)}`;
    return (
        <Section title="Result">
            <dl className="print-result">
                <dt>Print time</dt><dd>{formatTime(result.printTime)}</dd>
                <dt>Filament</dt><dd>{formatLength(result.filamentMm)}, {formatWeight(result.filamentG)}</dd>
                <dt>Cost</dt><dd>{formatCost(result.filamentCost)}</dd>
                <dt>Layers</dt><dd>{result.layerCount}</dd>
            </dl>
            {result.warnings.map((w) => <p key={w} className="cam-warning print-flush">{w}</p>)}
            <a className="sk-small print-save" href={href} download={result.file}>Save g-code</a>
            <p className="tb-note print-file" title={result.file}>{result.file}</p>
        </Section>
    );
}

function LayersSection() {
    const layers = usePrint((s) => s.layers);
    const layer = usePrint((s) => s.layer);
    const show = usePrint((s) => s.show);
    if (!layers || !layers.z.length) {
        return null;
    }
    const count = layers.z.length;
    const shown = Math.min(Math.max(1, layer), count);
    return (
        <Section title="Layers">
            <div className="cam-actions print-toggle" role="group" aria-label="What the view shows">
                <button type="button" className={`sk-small ${show === 'layers' ? 'on' : ''}`} aria-pressed={show === 'layers'} onClick={() => showPrint('layers')}>Show layers</button>
                <button type="button" className={`sk-small ${show === 'model' ? 'on' : ''}`} aria-pressed={show === 'model'} onClick={() => showPrint('model')}>Show model</button>
            </div>
            <fieldset className="print-plain" disabled={show !== 'layers'}>
                <input type="range" className="print-slider" min={1} max={count} step={1} value={shown} aria-label="Layer shown"
                    onChange={(e) => setLayer(Number(e.target.value))} />
                <p className="print-line">Layer {shown} of {count}, Z {mm(layers.z[shown - 1])} mm</p>
            </fieldset>
            <ul className="print-legend" aria-label="Feature types">
                {legend(layers.types).map(({ type, colour }) => (
                    <li key={type}><i style={{ background: colour }} />{type}</li>
                ))}
            </ul>
        </Section>
    );
}
