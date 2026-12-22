// The Plate section of the Print panel: the parts to print with their copies, the copies on the plate (selected in
// step with the view), the selected copy's place and turn, and arranging the plate. Every change is one step of Undo.

import { useEffect, useState } from 'react';
import type { Part } from '@jarvis/core';
import { IDENTITY, quatFromAngles, quatToAngles, turnOnBed, type PlateItem } from '@jarvis/core/print';
import {
    bedCentre, copyStates, instanceOf, plateBlocker, plateStatus, withCopiesPlaced, withCopy, withInstance, withoutInstance,
} from './plateModel';
import { arrangeOnServer, commitPlate, selectInstance, usePlate, type useShownPlate } from './plateState';
import { allOnPlate, clampCopies, MAX_COPIES, typedNumber, withPart } from './printModel';
import { NumberInput } from './PrintPanel';
import './plate.css';

type Shown = ReturnType<typeof useShownPlate>;

export function PlateSection({ shown, supports }: { shown: Shown; supports: boolean }) {
    const selected = usePlate((s) => s.selected);
    const layingFace = usePlate((s) => s.layingFace);
    const drag = usePlate((s) => s.drag);
    const gap = usePlate((s) => s.gap);
    const { plate, parts, copies, check, list } = shown;
    const ids = parts.map((p) => p.id);
    const states = copyStates(copies, check);
    const save = (next: PlateItem[]) => void commitPlate(next);
    const ref = list.find((r) => r.key === selected) ?? null;
    // While a copy is dragged its fields follow the ghost.
    const instance = ref ? (drag?.key === ref.key ? drag.instance : instanceOf(plate, ref.key)) : null;
    const change = (patch: Parameters<typeof withInstance>[2]) => ref && save(withInstance(plate, ref.key, patch));
    const angles = instance ? quatToAngles(instance.rotation) : [0, 0, 0];
    const setAngle = (axis: 0 | 1 | 2, value: number) => {
        const next = [...angles];
        next[axis] = value;
        change({ rotation: quatFromAngles(next) });
    };
    const turn = (axis: 0 | 1 | 2) => instance && change({ rotation: turnOnBed(instance.rotation, axis, 90) });
    const status = plateStatus(copies, check);
    const blocker = plateBlocker(copies, check);
    return (
        <>
            <div className="cam-actions">
                <button type="button" className="sk-small" onClick={() => save(allOnPlate(plate, ids))}>All</button>
                <button type="button" className="sk-small" onClick={() => save([])}>None</button>
            </div>
            <PartList parts={parts} plate={plate} onPlate={save} />
            {list.length > 0 && (
                <>
                    <p className="plate-heading">On the plate</p>
                    <ul className="plate-copies" aria-label="Copies on the plate">
                        {list.map((r) => (
                            <li key={r.key}>
                                <button type="button" className={`plate-copy ${r.key === selected ? 'on' : ''}`} aria-pressed={r.key === selected}
                                    onClick={() => selectInstance(r.key)}>
                                    <i className={`plate-dot plate-${states[r.key] ?? 'ok'}`} aria-hidden="true" />{r.name}
                                </button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {ref && instance && (
                <div className="plate-selected" aria-label={`Place of ${ref.name}`}>
                    <p className="plate-heading">{ref.name}</p>
                    <div className="plate-grid">
                        <span>X</span><NumberInput label={`${ref.name} X`} unit="mm" value={instance.x} onCommit={(x) => change({ x })} />
                        <span>Y</span><NumberInput label={`${ref.name} Y`} unit="mm" value={instance.y} onCommit={(y) => change({ y })} />
                        <span>Lift</span><NumberInput label={`${ref.name} lift`} unit="mm" value={instance.lift ?? 0} onCommit={(lift) => change({ lift: Math.max(0, lift) })} />
                    </div>
                    {(instance.lift ?? 0) > 0 && !supports && <p className="cam-warning print-flush">A lifted copy prints only on supports: turn supports on under This print.</p>}
                    <p className="plate-heading">Rotation about the bed's axes</p>
                    <div className="plate-grid">
                        <span>X</span><NumberInput label={`${ref.name} rotation X`} unit="°" value={angles[0]} onCommit={(v) => setAngle(0, v)} />
                        <span>Y</span><NumberInput label={`${ref.name} rotation Y`} unit="°" value={angles[1]} onCommit={(v) => setAngle(1, v)} />
                        <span>Z</span><NumberInput label={`${ref.name} rotation Z`} unit="°" value={angles[2]} onCommit={(v) => setAngle(2, v)} />
                    </div>
                    <div className="cam-actions plate-turns" role="group" aria-label="Turn 90°">
                        <span>Turn 90° about</span>
                        <button type="button" className="sk-small" onClick={() => turn(0)} title="Turn 90° about the bed's X axis">X</button>
                        <button type="button" className="sk-small" onClick={() => turn(1)} title="Turn 90° about the bed's Y axis">Y</button>
                        <button type="button" className="sk-small" onClick={() => turn(2)} title="Turn 90° about the vertical">Z</button>
                    </div>
                    <div className="cam-actions">
                        <button type="button" className={`sk-small ${layingFace ? 'on' : ''}`} aria-pressed={layingFace}
                            title="Then click a face of this copy in the view: it turns to lie on that face"
                            onClick={() => usePlate.setState({ layingFace: !layingFace })}>Lay on face</button>
                        <button type="button" className="sk-small" onClick={() => change({ rotation: [...IDENTITY] })}>Reset rotation</button>
                    </div>
                    {layingFace && <p className="tb-note plate-hint" role="status">Click the face of {ref.name} to lay on the bed. Esc cancels.</p>}
                    <div className="cam-actions">
                        <button type="button" className="sk-small" onClick={() => {
                            const [x, y] = bedCentre(shown.bed);
                            change({ x, y });
                        }}>Centre on bed</button>
                        <button type="button" className="sk-small" onClick={() => {
                            const next = withoutInstance(plate, ref.key);
                            selectInstance(next.selected);
                            save(next.plate);
                        }}>Remove from plate</button>
                    </div>
                </div>
            )}
            {list.length > 0 && (
                <div className="plate-arrange">
                    <button type="button" className="sk-small" title="Place every copy afresh, side by side around the bed's middle"
                        onClick={() => void arrangeOnServer(plate, shown.saved, gap)}>Arrange</button>
                    <span className="plate-gap" title="Space left between copies by Arrange and new copies">
                        <span>Gap</span>
                        <NumberInput label="Gap between copies" unit="mm" value={gap} onCommit={(v) => usePlate.setState({ gap: Math.max(0, v) })} />
                    </span>
                    <button type="button" className="sk-small" disabled={!ref} title={ref ? `One more ${ref.name.replace(/ \d+$/, '')}` : 'Select a copy to add another of it'}
                        onClick={() => {
                            const more = ref && withCopy(plate, ref.key);
                            if (more) {
                                void commitPlate(more.plate).then((ok) => ok && selectInstance(more.added));
                            }
                        }}>Add copy</button>
                </div>
            )}
            {list.length > 0 && (
                <p className={`plate-status ${blocker ? 'plate-status-bad' : check.overlaps.length ? 'plate-status-warn' : ''}`} role="status">{status}</p>
            )}
        </>
    );
}

function PartList({ parts, plate, onPlate }: { parts: Part[]; plate: PlateItem[]; onPlate: (plate: PlateItem[]) => void }) {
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
                            <CopiesInput value={item.copies} onCommit={(copies) => onPlate(withCopiesPlaced(plate, part.id, copies))} name={part.name} />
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
