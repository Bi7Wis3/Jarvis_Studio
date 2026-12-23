// The printer panel on the right in Print mode: connect to the Marlin printer, move it, heat it, feed filament, run
// the sliced file and watch it, level the bed and talk to it in a console. The server keeps the link and is the
// authority; controls it would refuse are disabled here with the reason.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { PrinterState } from '@jarvis/core/print';
import { Section } from '../../cam/camForm';
import { useOptions as useSettings } from '../../options';
import { useStudio } from '../../state';
import { chosenProfile, usePrint } from '../printState';
import {
    chartPoints, chartTop, CHART_WINDOW_MS, COLD_EXTRUDE, controlReasons, formatAxis, formatElapsed, formatOffset, formatTemperature, jogKey,
    jogRequest, JOG_STEPS, linkWords, stepHistory, typedValue, type JogButton, type TemperatureSample,
} from './printerModel';
import {
    babystep, cancelPrint, clearPrinterError, connectPrinter, coolDown, disconnectPrinter, emergencyStop, extrude, home, jog, level, motorsOff,
    pausePrint, removeConnection, resumePrint, saveConnection, sendCommand, setFan, setFlow, setPanelView, setPrefs, setSpeed, setTemperature,
    startPolling, startPrint, stopPolling, usePrinter,
} from './printerState';
import '../../cam/cam.css';
import './printer.css';

type Reasons = ReturnType<typeof controlReasons>;

/** The button in the Print panel's head that shows or hides the printer panel. */
export function PrinterToggle() {
    const view = usePrinter((s) => s.view);
    const shown = view !== 'closed';
    return (
        <button type="button" className={`sk-small printer-toggle ${shown ? 'on' : ''}`} aria-pressed={shown}
            title={shown ? 'Hide the printer panel' : 'Show the printer panel on the right'}
            onClick={() => setPanelView(shown ? 'closed' : 'open')}>Printer</button>
    );
}

export function PrinterPanel() {
    const active = usePrint((s) => s.active);
    const view = usePrinter((s) => s.view);
    const shown = active && view !== 'closed';
    useEffect(() => {
        if (!shown) {
            return;
        }
        startPolling();
        return stopPolling;
    }, [shown]);
    if (!shown) {
        return null;
    }
    return view === 'collapsed' ? <CollapsedTab /> : <OpenPanel />;
}

function LinkDot({ state }: { state: PrinterState | null }) {
    const tone = !state ? 'off' : state.needsReset || state.link === 'error' ? 'bad' : state.link === 'connected' ? 'up' : state.link === 'connecting' ? 'wait' : 'off';
    return <i className={`printer-dot ${tone}`} aria-hidden="true" />;
}

function CollapsedTab() {
    const state = usePrinter((s) => s.state);
    const connected = state?.link === 'connected';
    return (
        <aside className="printer-tab" aria-label="Printer">
            <button type="button" className="printer-tab-open" onClick={() => setPanelView('open')} title={`Printer: ${linkWords(state)}. Open the panel`}>
                <LinkDot state={state} />
                <span>Printer</span>
            </button>
            {connected && (
                <button type="button" className="printer-stop printer-tab-stop" onClick={() => void emergencyStop()}
                    title="Emergency stop: halts the printer at once (M112); it needs a reset after">Stop</button>
            )}
        </aside>
    );
}

function OpenPanel() {
    const state = usePrinter((s) => s.state);
    const error = usePrinter((s) => s.error);
    const file = usePrint((s) => s.server?.result?.file ?? null);
    const reasons = controlReasons(state, !!file);
    const [keyboard, setKeyboard] = useState(false);
    const step = usePrinter((s) => s.step);
    const onKeyDown = (event: ReactKeyboardEvent) => {
        if (!keyboard || reasons.move) {
            return;
        }
        const target = event.target as HTMLElement;
        const typing = target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
            || (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(target.type));
        const button = typing || event.altKey || event.ctrlKey || event.metaKey ? null : jogKey(event.key);
        if (button) {
            event.preventDefault();
            event.stopPropagation();
            const { feedXY, feedZ } = usePrinter.getState();
            void jog(jogRequest(button, step, { xy: feedXY, z: feedZ }));
        }
    };
    return (
        <aside className="printer-panel cam-form" aria-label="Printer" onKeyDown={onKeyDown}>
            <div className="printer-head">
                <div className="cam-pm-head">
                    <b>Printer</b>
                    <span className="printer-link"><LinkDot state={state} />{linkWords(state)}{state?.connection ? ` · ${state.connection.name}` : ''}</span>
                </div>
                <div className="printer-head-buttons">
                    <button type="button" className="sk-small" onClick={() => setPanelView('collapsed')} title="Fold the panel to a narrow tab">Fold</button>
                    <button type="button" className="sk-small" onClick={() => setPanelView('closed')} title="Hide the printer panel">Close</button>
                </div>
            </div>
            {state?.link === 'connected' && (
                <button type="button" className="printer-stop" onClick={() => void emergencyStop()}
                    title="Halts the printer at once (M112): heaters and motors off. It needs a reset after">Emergency stop</button>
            )}
            {error && (
                <p className="cam-error printer-error" role="alert">
                    <span>{error}</span>
                    <button type="button" className="sk-small" onClick={clearPrinterError} title="Hide this message">OK</button>
                </p>
            )}
            <div className="cam-form-body printer-body">
                <ConnectionSection state={state} reasons={reasons} />
                <PositionSection state={state} reasons={reasons} keyboard={keyboard} onKeyboard={setKeyboard} />
                <TemperatureSection state={state} reasons={reasons} />
                <ExtruderSection state={state} reasons={reasons} />
                <PrintSection state={state} reasons={reasons} file={file} />
                <MoreSection state={state} reasons={reasons} />
            </div>
        </aside>
    );
}

/** A short reason under a group of controls the state does not allow. */
const Why = ({ reason }: { reason: string | null }) => (reason ? <p className="tb-note printer-why">{reason}</p> : null);

/** A number field kept as typed; `onCommit` gets it on Enter or leaving the field. */
function NumberBox({ label, value, onCommit, unit, disabled, placeholder, width }: {
    label: string;
    value: number | null;
    onCommit: (v: number) => void;
    unit?: string;
    disabled?: boolean;
    placeholder?: string;
    width?: number;
}) {
    const shown = (v: number | null) => (v === null || !Number.isFinite(v) ? '' : String(Number(v.toFixed(4))));
    const [text, setText] = useState(shown(value));
    const [typing, setTyping] = useState(false);
    useEffect(() => {
        if (!typing) {
            setText(shown(value));
        }
    }, [value, typing]);
    const commit = () => {
        setTyping(false);
        const n = typedValue(text);
        if (n === null) {
            setText(shown(value));
            return;
        }
        onCommit(n);
    };
    return (
        <span className="cam-input printer-num" style={width ? { width } : undefined}>
            <input inputMode="decimal" aria-label={label} title={label} value={text} disabled={disabled} placeholder={placeholder}
                onFocus={() => setTyping(true)}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                        setText(shown(value));
                        e.currentTarget.blur();
                    }
                }} />
            {unit && <em>{unit}</em>}
        </span>
    );
}

/** A percent slider with its number: sent when let go or typed; shows what the printer reports otherwise. */
function PercentSlider({ label, value, min, max, onCommit, disabled, title }: {
    label: string;
    value: number;
    min: number;
    max: number;
    onCommit: (v: number) => void;
    disabled?: boolean;
    title?: string;
}) {
    const [draft, setDraft] = useState<number | null>(null);
    const shown = draft ?? value;
    const send = () => {
        if (draft !== null) {
            if (draft !== value) {
                onCommit(draft);
            }
            setDraft(null);
        }
    };
    return (
        <div className="printer-slider" title={title}>
            <span className="printer-slider-label">{label}</span>
            <input type="range" min={min} max={max} step={1} value={shown} disabled={disabled} aria-label={label}
                onChange={(e) => setDraft(Number(e.target.value))}
                onPointerUp={send} onKeyUp={send} onBlur={send} />
            <NumberBox label={`${label} in percent`} value={shown} unit="%" disabled={disabled} width={74}
                onCommit={(v) => onCommit(Math.round(Math.min(Math.max(v, min), max)))} />
        </div>
    );
}

// --- Connection ---------------------------------------------------------------------------------------------------

const NEW = '';

function ConnectionSection({ state, reasons }: { state: PrinterState | null; reasons: Reasons }) {
    const connections = usePrinter((s) => s.connections);
    const chosenId = usePrinter((s) => s.chosen);
    const sending = usePrinter((s) => s.sending);
    const link = state?.link ?? 'disconnected';
    const live = link === 'connected' || link === 'connecting';
    // The connection set for the job's printer in Options > Printing is chosen when the printer (or that setting) changes.
    const savedPrinter = useStudio((s) => s.history?.printJob?.printer);
    const serverPrinter = usePrint((s) => s.server?.job.printer);
    const jobPrinter = savedPrinter ?? serverPrinter ?? '';
    const setFor = useSettings((s) => s.settings.printing.printers[jobPrinter]?.connection ?? '');
    const setKnown = connections.some((c) => c.id === setFor);
    useEffect(() => {
        if (setFor && setKnown && !live && usePrinter.getState().chosen !== setFor) {
            setPrefs({ chosen: setFor });
        }
    }, [jobPrinter, setFor, setKnown]);
    // While connected, the printer connected; else the one chosen last, or the first saved ('' is "New printer").
    const chosen = (live ? connections.find((c) => c.id === state?.connection?.id) : undefined)
        ?? (chosenId === NEW ? null : connections.find((c) => c.id === chosenId) ?? connections[0] ?? null);
    const [name, setName] = useState(chosen?.name ?? '');
    const [host, setHost] = useState(chosen?.host ?? '');
    const [port, setPort] = useState(chosen ? String(chosen.port) : '');
    const [confirmRemove, setConfirmRemove] = useState(false);
    // The fields follow the printer chosen (and its saved values once the list arrives).
    useEffect(() => {
        setName(chosen?.name ?? '');
        setHost(chosen?.host ?? '');
        setPort(chosen ? String(chosen.port) : '');
        setConfirmRemove(false);
    }, [chosen?.id, chosen?.name, chosen?.host, chosen?.port]);
    const edited = !chosen || chosen.name !== name.trim() || chosen.host !== host.trim() || String(chosen.port) !== port.trim();
    const portNumber = typedValue(port);
    const canSave = !!host.trim() && portNumber !== null && edited;
    const connectWhy = reasons.connect ?? (!chosen ? 'Save the printer first' : edited ? 'Save the changes first' : null);
    return (
        <Section title="Connection">
            <label className="cam-field">
                <span>Printer</span>
                <span className="cam-input">
                    <select value={chosen?.id ?? NEW} disabled={live} onChange={(e) => setPrefs({ chosen: e.target.value })} aria-label="Saved printer">
                        {connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        <option value={NEW}>New printer…</option>
                    </select>
                </span>
            </label>
            <fieldset className="printer-plain" disabled={live}>
                <label className="cam-field">
                    <span>Name</span>
                    <span className="cam-input"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Printer" aria-label="Printer name" /></span>
                </label>
                <div className="printer-address">
                    <label className="cam-field">
                        <span>Address</span>
                        <span className="cam-input"><input value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.50" aria-label="Address" spellCheck={false} /></span>
                    </label>
                    <label className="cam-field printer-port">
                        <span>Port</span>
                        <span className="cam-input"><input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} placeholder="8080" aria-label="Port" /></span>
                    </label>
                </div>
                <div className="cam-actions">
                    <button type="button" className="sk-small" disabled={!canSave}
                        title={chosen ? 'Save the changes to this printer' : 'Save this printer to connect to it'}
                        onClick={() => void saveConnection({ ...(chosen ? { id: chosen.id } : {}), name: name.trim() || 'Printer', host: host.trim(), port: portNumber ?? 0 })}>
                        Save
                    </button>
                    {chosen && !confirmRemove && (
                        <button type="button" className="sk-small" onClick={() => setConfirmRemove(true)} title="Forget this printer">Remove</button>
                    )}
                    {chosen && confirmRemove && (
                        <>
                            <button type="button" className="sk-small danger" onClick={() => void removeConnection(chosen.id)}>Remove {chosen.name}</button>
                            <button type="button" className="sk-small" onClick={() => setConfirmRemove(false)}>Keep</button>
                        </>
                    )}
                </div>
            </fieldset>
            <div className="cam-actions">
                {link === 'connected' ? (
                    <button type="button" className="sk-small printer-main" disabled={!!reasons.disconnect} title={reasons.disconnect ?? 'Close the link to the printer'}
                        onClick={() => void disconnectPrinter()}>Disconnect</button>
                ) : (
                    <button type="button" className="sk-small printer-main" disabled={!!connectWhy || sending} title={connectWhy ?? `Connect to ${chosen?.name}`}
                        onClick={() => chosen && void connectPrinter(chosen.id)}>{link === 'connecting' ? 'Connecting…' : 'Connect'}</button>
                )}
            </div>
            {link !== 'connected' && connectWhy && link !== 'connecting' && <Why reason={connectWhy} />}
            <LinkDetails state={state} />
        </Section>
    );
}

function LinkDetails({ state }: { state: PrinterState | null }) {
    if (!state) {
        return null;
    }
    if (state.needsReset) {
        return (
            <div className="printer-state bad">
                <b>Needs a reset</b>
                <span>{state.message ?? 'The printer has halted. Reset it (its reset button, or turn it off and on), then connect again'}</span>
                <span>Heaters and motors stay off until it is reset; the studio does not connect again by itself.</span>
            </div>
        );
    }
    if (state.link === 'error') {
        return (
            <div className="printer-state bad">
                <b>Error</b>
                <span>{state.message ?? 'The link closed'}</span>
            </div>
        );
    }
    if (state.link === 'connected') {
        return (
            <dl className="printer-facts">
                <dt>Firmware</dt><dd>{state.firmware ?? 'not reported'}</dd>
                {state.machine && <><dt>Machine</dt><dd>{state.machine}</dd></>}
            </dl>
        );
    }
    return null;
}

// --- Position -----------------------------------------------------------------------------------------------------

function PositionSection({ state, reasons, keyboard, onKeyboard }: { state: PrinterState | null; reasons: Reasons; keyboard: boolean; onKeyboard: (on: boolean) => void }) {
    const step = usePrinter((s) => s.step);
    const feedXY = usePrinter((s) => s.feedXY);
    const feedZ = usePrinter((s) => s.feedZ);
    const why = reasons.move;
    const press = (button: JogButton) => void jog(jogRequest(button, step, { xy: feedXY, z: feedZ }));
    const arrow = (button: JogButton, label: string, area: string) => (
        <button type="button" className={`printer-jog ${area}`} disabled={!!why} onClick={() => press(button)}
            title={why ?? `Move ${button[0].toUpperCase()} ${button[1] === '-' ? '−' : '+'}${step} mm`}>{label}</button>
    );
    const p = state?.position;
    return (
        <Section title="Position">
            <div className="printer-pad-row">
                <div className="printer-pad" role="group" aria-label="Move X and Y (Y+ is away from the front)">
                    {arrow('y+', 'Y+', 'up')}
                    {arrow('x-', 'X−', 'left')}
                    <button type="button" className="printer-jog home" disabled={!!reasons.home} onClick={() => void home()}
                        title={reasons.home ?? 'Home all axes (G28)'}>Home</button>
                    {arrow('x+', 'X+', 'right')}
                    {arrow('y-', 'Y−', 'down')}
                </div>
                <div className="printer-zpad" role="group" aria-label="Move Z">
                    {arrow('z+', 'Z+', 'zup')}
                    {arrow('z-', 'Z−', 'zdown')}
                </div>
            </div>
            <div className="printer-steps" role="group" aria-label="Step">
                <span>Step</span>
                {JOG_STEPS.map((s) => (
                    <button key={s} type="button" className={`sk-small ${step === s ? 'on' : ''}`} aria-pressed={step === s} onClick={() => setPrefs({ step: s })}>{s}</button>
                ))}
                <em>mm</em>
            </div>
            <div className="printer-feeds">
                <label className="cam-field"><span>Feed XY</span>
                    <NumberBox label="Feed for X and Y" value={feedXY} unit="mm/min" onCommit={(v) => v > 0 && setPrefs({ feedXY: v })} />
                </label>
                <label className="cam-field"><span>Feed Z</span>
                    <NumberBox label="Feed for Z" value={feedZ} unit="mm/min" onCommit={(v) => v > 0 && setPrefs({ feedZ: v })} />
                </label>
            </div>
            <div className="cam-actions printer-wrap">
                <button type="button" className="sk-small" disabled={!!reasons.home} title={reasons.home ?? 'G28'} onClick={() => void home()}>Home all</button>
                <button type="button" className="sk-small" disabled={!!reasons.home} title={reasons.home ?? 'G28 X'} onClick={() => void home(['x'])}>X</button>
                <button type="button" className="sk-small" disabled={!!reasons.home} title={reasons.home ?? 'G28 Y'} onClick={() => void home(['y'])}>Y</button>
                <button type="button" className="sk-small" disabled={!!reasons.home} title={reasons.home ?? 'G28 Z'} onClick={() => void home(['z'])}>Z</button>
                <button type="button" className="sk-small" disabled={!!reasons.motorsOff} title={reasons.motorsOff ?? 'Turn the steppers off (M84); homing is then lost'}
                    onClick={() => void motorsOff()}>Motors off</button>
            </div>
            <div className={`printer-readout ${state?.homed ? '' : 'unsure'}`} aria-label="Position">
                <span>X <b>{formatAxis(p?.x)}</b></span>
                <span>Y <b>{formatAxis(p?.y)}</b></span>
                <span>Z <b>{formatAxis(p?.z)}</b></span>
                <em>mm</em>
            </div>
            {state?.link === 'connected' && !state.homed && <p className="tb-note">Not known until homed: the numbers count from where the printer started.</p>}
            <Why reason={why} />
            <label className="cam-check" title="Arrow keys move X and Y, Page Up and Page Down move Z, while the focus is in this panel">
                <input type="checkbox" checked={keyboard} onChange={(e) => onKeyboard(e.target.checked)} />
                <span>Keyboard jog (arrows, Page Up/Down)</span>
            </label>
        </Section>
    );
}

// --- Temperatures -------------------------------------------------------------------------------------------------

function TemperatureSection({ state, reasons }: { state: PrinterState | null; reasons: Reasons }) {
    const samples = usePrinter((s) => s.samples);
    const server = usePrint((s) => s.server);
    const saved = useStudio((s) => s.history?.printJob);
    const filament = chosenProfile(server, saved ?? server?.job ?? null, 'filament');
    const why = reasons.temperature;
    return (
        <Section title="Temperatures">
            <Heater name="Nozzle" which="nozzle" state={state} why={why} max={300} samples={samples} />
            <Heater name="Bed" which="bed" state={state} why={why} max={120} samples={samples} />
            <div className="cam-actions printer-wrap">
                <button type="button" className="sk-small" disabled={!!why || !filament}
                    title={why ?? (filament ? `Heat the nozzle to ${filament.nozzleTemperature} °C and the bed to ${filament.bedTemperature} °C` : 'Choose a filament in the print job')}
                    onClick={() => filament && void setTemperature({ nozzle: filament.nozzleTemperature, bed: filament.bedTemperature })}>
                    {filament ? `Preheat ${filament.type} ${filament.nozzleTemperature} / ${filament.bedTemperature} °C` : 'Preheat'}
                </button>
                <button type="button" className="sk-small" disabled={!!reasons.coolDown} title={reasons.coolDown ?? 'Heaters and fan off'}
                    onClick={() => void coolDown()}>Cool down</button>
            </div>
            <Why reason={why} />
        </Section>
    );
}

function Heater({ name, which, state, why, max, samples }: { name: string; which: 'nozzle' | 'bed'; state: PrinterState | null; why: string | null; max: number; samples: TemperatureSample[] }) {
    const t = state?.[which] ?? { current: null, target: null };
    const [typed, setTyped] = useState<number | null>(null);
    const target = typed ?? (t.target && t.target > 0 ? t.target : null);
    // A typed target stays in the field until the printer reports it.
    useEffect(() => {
        if (typed !== null && t.target === typed) {
            setTyped(null);
        }
    }, [typed, t.target]);
    const set = (v: number) => void setTemperature({ [which]: v }).then((ok) => ok && v === 0 && setTyped(null));
    return (
        <div className="printer-heater">
            <div className="printer-heater-head">
                <b>{name}</b>
                <span>{formatTemperature(t)}</span>
            </div>
            <div className="printer-heater-row">
                <NumberBox label={`${name} target`} value={target} unit="°C" placeholder={which === 'nozzle' ? '210' : '60'} disabled={!!why}
                    onCommit={(v) => setTyped(Math.min(Math.max(v, 0), max))} />
                <button type="button" className="sk-small" disabled={!!why || target === null} title={why ?? `Heat the ${which} (0 to ${max} °C)`}
                    onClick={() => target !== null && set(target)}>Set</button>
                <button type="button" className="sk-small" disabled={!!why} title={why ?? `Turn the ${which} heater off`} onClick={() => set(0)}>Off</button>
            </div>
            <TemperatureChart samples={samples} which={which} label={`${name} temperature, last ${CHART_WINDOW_MS / 60_000} minutes`} />
        </div>
    );
}

const CHART_W = 240;
const CHART_H = 46;

function TemperatureChart({ samples, which, label }: { samples: TemperatureSample[]; which: 'nozzle' | 'bed'; label: string }) {
    const now = samples.length ? samples[samples.length - 1].at : Date.now();
    const top = chartTop(samples, which);
    const current = chartPoints(samples, (s) => s[which], now, top, CHART_W, CHART_H);
    const target = chartPoints(samples, (s) => s[`${which}Target`], now, top, CHART_W, CHART_H);
    return (
        <figure className="printer-chart" aria-label={label} title={label}>
            <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" role="img" aria-label={label}>
                {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={0} x2={CHART_W} y1={CHART_H * f} y2={CHART_H * f} className="grid" />)}
                {target && <polyline points={target} className={`target ${which}`} />}
                {current && <polyline points={current} className={`current ${which}`} />}
            </svg>
            <figcaption><span>0 to {top} °C</span><span>last {CHART_WINDOW_MS / 60_000} min</span></figcaption>
        </figure>
    );
}

// --- Extruder and fan ---------------------------------------------------------------------------------------------

function ExtruderSection({ state, reasons }: { state: PrinterState | null; reasons: Reasons }) {
    const length = usePrinter((s) => s.extrudeLength);
    const feed = usePrinter((s) => s.extrudeFeed);
    const why = reasons.extrude;
    return (
        <Section title="Extruder and fan">
            <div className="printer-feeds">
                <label className="cam-field"><span>Length</span>
                    <NumberBox label="Length to extrude or retract" value={length} unit="mm" onCommit={(v) => v > 0 && setPrefs({ extrudeLength: Math.min(v, 200) })} />
                </label>
                <label className="cam-field"><span>Feed</span>
                    <NumberBox label="Extruder feed" value={feed} unit="mm/min" onCommit={(v) => v > 0 && setPrefs({ extrudeFeed: Math.min(v, 6000) })} />
                </label>
            </div>
            <div className="cam-actions">
                <button type="button" className="sk-small" disabled={!!why} title={why ?? `Push ${length} mm of filament`} onClick={() => void extrude(length, feed)}>Extrude</button>
                <button type="button" className="sk-small" disabled={!!why} title={why ?? `Pull ${length} mm of filament back`} onClick={() => void extrude(-length, feed)}>Retract</button>
            </div>
            {why && <p className="tb-note printer-why">{why === reasons.move ? why : `${why}: the firmware refuses to extrude below ${COLD_EXTRUDE} °C.`}</p>}
            <PercentSlider label="Fan" value={state?.fan ?? 0} min={0} max={100} disabled={!!reasons.fan} title={reasons.fan ?? 'Part cooling fan'}
                onCommit={(v) => void setFan(v)} />
            <div className="cam-actions">
                <button type="button" className="sk-small" disabled={!!reasons.fan} title={reasons.fan ?? 'Fan off (M107)'} onClick={() => void setFan(0)}>Fan off</button>
                {state?.link === 'connected' && state.fan === null && <span className="tb-note">Fan not set since connecting</span>}
            </div>
        </Section>
    );
}

// --- Print --------------------------------------------------------------------------------------------------------

function PrintSection({ state, reasons, file }: { state: PrinterState | null; reasons: Reasons; file: string | null }) {
    const [confirm, setConfirm] = useState<'start' | 'cancel' | null>(null);
    const print = state?.link === 'connected' ? state.print : null;
    useEffect(() => {
        // A print that started or ended elsewhere closes the question asked.
        setConfirm(null);
    }, [!!print]);
    return (
        <Section title="Print">
            {!print && (
                <>
                    {file ? <p className="printer-file" title={file}>{file}</p> : <p className="tb-note">Slice the plate first: the file to print is the last slice.</p>}
                    {confirm === 'start' ? (
                        <div className="printer-confirm">
                            <span>Bed clear and ready?</span>
                            <button type="button" className="sk-small printer-main" disabled={!!reasons.print}
                                onClick={() => { setConfirm(null); if (file) { void startPrint(file); } }}>Start</button>
                            <button type="button" className="sk-small" onClick={() => setConfirm(null)}>Back</button>
                        </div>
                    ) : (
                        <button type="button" className="sk-small printer-main" disabled={!!reasons.print} title={reasons.print ?? 'Send the file to the printer, line by line'}
                            onClick={() => setConfirm('start')}>Print</button>
                    )}
                    {file && <Why reason={reasons.print} />}
                </>
            )}
            {print && (
                <>
                    <p className="printer-file" title={print.file}>{print.file}</p>
                    <div className="print-bar printer-bar"><i style={{ width: `${Math.max(1, Math.min(100, print.percent))}%` }} /></div>
                    <dl className="printer-facts">
                        <dt>State</dt><dd>{print.state === 'paused' ? 'Paused' : print.state === 'finishing' ? 'Finishing the last moves' : 'Printing'}</dd>
                        <dt>Progress</dt><dd>{print.percent.toFixed(1)} %, line {print.line} of {print.lines}</dd>
                        <dt>Time</dt><dd>{formatElapsed(print.elapsed)}</dd>
                    </dl>
                    {confirm === 'cancel' ? (
                        <div className="printer-confirm">
                            <span>Cancel the print?</span>
                            <button type="button" className="sk-small danger" onClick={() => { setConfirm(null); void cancelPrint(); }}>Cancel print</button>
                            <button type="button" className="sk-small" onClick={() => setConfirm(null)}>Keep printing</button>
                        </div>
                    ) : (
                        <div className="cam-actions">
                            {print.state === 'paused' ? (
                                <button type="button" className="sk-small" disabled={!!reasons.resume} title={reasons.resume ?? 'Go on printing'} onClick={() => void resumePrint()}>Resume</button>
                            ) : (
                                <button type="button" className="sk-small" disabled={!!reasons.pause} title={reasons.pause ?? 'Stop after the line under way and lift the nozzle'}
                                    onClick={() => void pausePrint()}>Pause</button>
                            )}
                            <button type="button" className="sk-small" disabled={!!reasons.cancel} title={reasons.cancel ?? 'Stop the print, heaters off'} onClick={() => setConfirm('cancel')}>Cancel</button>
                        </div>
                    )}
                    <PercentSlider label="Speed" value={state?.speed ?? 100} min={10} max={500} disabled={!!reasons.speed} title={reasons.speed ?? 'Feed rate (M220)'}
                        onCommit={(v) => void setSpeed(v)} />
                    <PercentSlider label="Flow" value={state?.flow ?? 100} min={50} max={200} disabled={!!reasons.flow} title={reasons.flow ?? 'Extrusion flow (M221)'}
                        onCommit={(v) => void setFlow(v)} />
                    <div className="printer-babystep" role="group" aria-label="Baby-step Z">
                        <span>Baby-step Z</span>
                        <b>{formatOffset(state?.babystep ?? 0)}</b>
                        {[-0.05, -0.01, 0.01, 0.05].map((z) => (
                            <button key={z} type="button" className="sk-small" disabled={!!reasons.babystep}
                                title={reasons.babystep ?? `Move the nozzle ${z > 0 ? 'up' : 'down'} ${Math.abs(z)} mm while printing (M290)`}
                                onClick={() => void babystep(z)}>{z > 0 ? `+${z}` : `−${Math.abs(z)}`}</button>
                        ))}
                    </div>
                </>
            )}
        </Section>
    );
}

// --- More ---------------------------------------------------------------------------------------------------------

function MoreSection({ state, reasons }: { state: PrinterState | null; reasons: Reasons }) {
    return (
        <Section title="More">
            <div className="cam-actions">
                <button type="button" className="sk-small" disabled={!!reasons.level} title={reasons.level ?? 'Probe the bed (G29); homes first when not homed'}
                    onClick={() => void level()}>Level the bed</button>
            </div>
            <Why reason={reasons.level} />
            <Console state={state} why={reasons.command} />
        </Section>
    );
}

function Console({ state, why }: { state: PrinterState | null; why: string | null }) {
    const lines = state?.console ?? [];
    const history = usePrinter((s) => s.history);
    const [text, setText] = useState('');
    const [place, setPlace] = useState<{ index: number; draft: string } | null>(null);
    const box = useRef<HTMLDivElement>(null);
    const [stuck, setStuck] = useState(true);
    const last = lines.length ? `${lines.length}:${lines[lines.length - 1].at}:${lines[lines.length - 1].text}` : '';
    useLayoutEffect(() => {
        if (stuck && box.current) {
            box.current.scrollTop = box.current.scrollHeight;
        }
    }, [last, stuck]);
    const send = async () => {
        const line = text.trim();
        if (!line) {
            return;
        }
        setPlace(null);
        if (await sendCommand(line)) {
            setText('');
        }
        setStuck(true);
    };
    return (
        <div className="printer-console">
            <div className="printer-console-lines" ref={box} role="log" aria-label="Console"
                onScroll={(e) => {
                    const el = e.currentTarget;
                    setStuck(el.scrollHeight - el.scrollTop - el.clientHeight < 8);
                }}>
                {lines.length ? lines.map((l, i) => (
                    <div key={`${i}-${l.at}`} className={l.direction}>{l.direction === 'sent' ? '> ' : l.direction === 'note' ? '· ' : ''}{l.text}</div>
                )) : <div className="note">Nothing yet</div>}
            </div>
            {!stuck && (
                <button type="button" className="sk-small printer-latest" onClick={() => setStuck(true)}>Show the latest lines</button>
            )}
            <form className="printer-console-input" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <span className="cam-input">
                    <input value={text} disabled={!!why} placeholder={why ?? 'G-code, e.g. M503'} aria-label="Command to send" spellCheck={false}
                        onChange={(e) => { setText(e.target.value); setPlace(null); }}
                        onKeyDown={(e) => {
                            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') {
                                return;
                            }
                            e.preventDefault();
                            const now = place ?? { index: history.length, draft: text };
                            const next = stepHistory(history, now.index, e.key === 'ArrowUp' ? -1 : 1, now.draft);
                            setPlace({ index: next.index, draft: now.draft });
                            setText(next.text);
                        }} />
                </span>
                <button type="submit" className="sk-small" disabled={!!why || !text.trim()} title={why ?? 'Send the line to the printer'}>Send</button>
            </form>
        </div>
    );
}

