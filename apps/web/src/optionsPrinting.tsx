// Options > Printing: the slicer program, the printers (each with its default print settings, filament and saved
// connection, and the default printer), new printers from a few facts, the print settings and filament profiles, and
// where g-code goes. The settings fields follow the page's OK / Cancel; profiles and connections change at once, as in
// the Print panel. A profile opens in the Print panel's editor, shown here in place of the page.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FIRMWARES, FIRMWARE_NAMES, type FilamentProfile, type PrintProfileKind, type ProcessProfile } from '@jarvis/core/print';
import {
    printingAfterDelete, printingAfterProfile, printingAfterRename, printingWithoutConnection, type PrintingSettings,
} from '@jarvis/core/settings';
import { FileBrowser } from './fileBrowser';
import { openFolder, useFileBrowser } from './fileBrowserState';
import { loadOptions as loadSettings } from './options';
import { Check, Choice, Note, Section, withCategory, type PageProps } from './optionsPages';
import type { Draft } from './optionsDraft';
import { ProfileEditor } from './print/ProfileEditor';
import { closeEditor, onProfileChange, openEditor, useOptions as usePrintOptions } from './print/optionsState';
import {
    bedText, fullPath, NEW_PRINTER_FORM, newPrinterOf, NO_DEFAULTS, slicerLine, typed, withPrinterDefaults, type NewPrinterForm,
} from './print/setupModel';
import {
    addPrinter, checkSlicer, deleteAny, duplicateAny, loadSetup, removeConnection, renameAny, saveConnection, useSetup,
} from './print/setupState';
import './cam/cam.css';
import './print/print.css';
import './print/options.css';

const mm = (v: number): string => (Number.isFinite(v) ? String(Number(v.toFixed(4))) : '?');
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A text field of the page. */
function TextRow({ label, value, onChange, placeholder, bad, title, path }: {
    label: string; value: string; onChange: (v: string) => void; placeholder?: string; bad?: boolean; title?: string; path?: boolean;
}) {
    return (
        <label className={`tb-field ${bad ? 'op-bad' : ''} ${path ? 'op-path' : ''}`} title={title}>
            <span>{label}</span>
            <span className="tb-input">
                <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false} aria-label={label} />
            </span>
        </label>
    );
}

/** A line asking before something that cannot be undone. */
function Confirm({ text, action, onYes, onNo, busy }: { text: string; action: string; onYes: () => void; onNo: () => void; busy?: boolean }) {
    return (
        <div className="op-confirm" role="group" aria-label={action}>
            <span>{text}</span>
            <button type="button" className="sk-small danger" disabled={busy} onClick={onYes}>{action}</button>
            <button type="button" className="sk-small" onClick={onNo}>Keep</button>
        </div>
    );
}

export function PrintingPage(props: PageProps) {
    const { draft, setDraft } = props;
    const editing = usePrintOptions((s) => s.editing);
    const setup = useSetup((s) => s.setup);
    const loadError = useSetup((s) => s.error);
    const savedPrinting = JSON.stringify(props.saved.printing);
    // The draft as it is now, for actions that answer later.
    const latest = useRef(draft);
    latest.current = draft;
    /** Changes the working copy's printing settings as they are now (an action may answer after other changes). */
    const update = (change: (p: PrintingSettings) => PrintingSettings) => {
        const now: Draft = latest.current;
        const next = withCategory(now, 'printing', change(now.settings.printing));
        latest.current = next;
        setDraft(next);
    };

    // Asked again whenever the saved settings change (Apply, or the server following a profile renamed).
    useEffect(() => {
        void loadSetup();
    }, [savedPrinting]);
    // A profile renamed or deleted (here, in the editor or the Print panel): the working copy follows it as the server did.
    useEffect(() => onProfileChange((kind, from, to) => update((p) => (kind === 'printer'
        ? (to === null ? printingAfterDelete(p, from) : printingAfterRename(p, from, to))
        : printingAfterProfile(p, kind, from, to ?? '')))), []);
    // The editor shown here closes with the page.
    useEffect(() => () => {
        if (usePrintOptions.getState().editing?.from === 'options') {
            closeEditor();
        }
    }, []);
    useEffect(() => {
        if (!editing) {
            void loadSetup();
        }
    }, [editing]);

    if (editing?.from === 'options') {
        return (
            <div className="op-print-editor">
                <ProfileEditor />
            </div>
        );
    }
    const printing = draft.settings.printing;
    return (
        <>
            {loadError && <p className="op-test error" role="alert">{loadError}</p>}
            <SlicerSection printing={printing} update={update} />
            <PrintersSection printing={printing} update={update} />
            <ProfilesSection />
            <OutputSection printing={printing} update={update} exportsFolder={setup?.output.exportsFolder ?? ''} />
            <Section title="Per project">
                <Note>Hole tolerance and the other print settings of a project stay with the project: set them under Print settings… in the File menu.</Note>
            </Section>
        </>
    );
}

type Editing = { printing: PrintingSettings; update: (change: (p: PrintingSettings) => PrintingSettings) => void };

// --- Slicer --------------------------------------------------------------------------------------------------------

function SlicerSection({ printing, update }: Editing) {
    const setup = useSetup((s) => s.setup);
    const [checking, setChecking] = useState(false);
    const [checked, setChecked] = useState<{ text: string; ok: boolean } | null>(null);
    const path = printing.slicerPath;
    const line = setup ? slicerLine(setup) : null;
    const savedPath = setup?.printing.slicerPath ?? '';
    const check = async () => {
        setChecking(true);
        const answer = await checkSlicer(path.trim());
        setChecking(false);
        setChecked(answer.found ? { text: `PrusaSlicer ${answer.found.version} answered at ${answer.found.path}.`, ok: true } : { text: answer.error ?? 'It is not the slicer.', ok: false });
    };
    return (
        <Section title="Slicer">
            {!setup ? <Note>Asking the server…</Note> : (
                <p className={`op-test ${line?.ok ? 'ok' : 'error'}`} role="status" title={setup.slicer?.path}>{line?.text}</p>
            )}
            {setup && !setup.slicer && !setup.slicerProblem && (
                <Note>Install it with <code className="op-key">{setup.install}</code>, or set the path of the program below.</Note>
            )}
            <TextRow label="Program" path value={path} placeholder="Found automatically" bad={!fullPath(path.trim())}
                title={!fullPath(path.trim()) ? 'A full path, starting with /' : undefined}
                onChange={(slicerPath) => {
                    setChecked(null);
                    update((p) => ({ ...p, slicerPath }));
                }} />
            <div className="op-row">
                <button type="button" className="sk-small" disabled={checking || !path.trim()} onClick={() => void check()}
                    title="Run the program once to ask what it is (it is not saved until OK or Apply)">{checking ? 'Checking…' : 'Check'}</button>
                <button type="button" className="sk-small" disabled={!path} onClick={() => {
                    setChecked(null);
                    update((p) => ({ ...p, slicerPath: '' }));
                }} title="Look for it on PATH, then the unpacked copy">Find automatically</button>
            </div>
            {checked && <p className={`op-test ${checked.ok ? 'ok' : 'error'}`} role="status">{checked.text}</p>}
            {path.trim() !== savedPath && <Note>The program above is used once the page is saved with OK or Apply.</Note>}
            <Note>
                Left empty, the studio looks for PrusaSlicer in JARVIS_PRUSA_SLICER, then on PATH, then {setup ? <code className="op-key">{setup.unpacked}</code> : 'its unpacked copy'}.
                A path set here is the only one tried.
            </Note>
        </Section>
    );
}

// --- Printers ------------------------------------------------------------------------------------------------------

function PrintersSection({ printing, update }: Editing) {
    const setup = useSetup((s) => s.setup);
    const [selected, setSelected] = useState<string>('');
    const [adding, setAdding] = useState(false);
    const printers = setup?.profiles.printer ?? [];
    const shownDefault = printers.some((p) => p.name === printing.defaultPrinter) ? printing.defaultPrinter : printers[0]?.name ?? '';
    const current = printers.find((p) => p.name === selected) ?? printers.find((p) => p.name === shownDefault) ?? printers[0] ?? null;
    return (
        <Section title="Printers">
            {!setup ? <Note>Asking the server…</Note> : (
                <ul className="op-printers" role="listbox" aria-label="Printers">
                    {printers.map((p) => (
                        <li key={p.name} role="option" aria-selected={p.name === current?.name}>
                            <button type="button" className={p.name === current?.name ? 'on' : ''} onClick={() => setSelected(p.name)}>
                                <span className="op-printer-name">{p.name}</span>
                                <span className="op-printer-facts">{bedText(p)}, nozzle {mm(p.nozzle)} mm</span>
                                {p.name === shownDefault && <span className="op-tag">Default</span>}
                            </button>
                        </li>
                    ))}
                    {!printers.length && <li className="op-note">There are no printer profiles: add one below.</li>}
                </ul>
            )}
            {current && setup && !adding && (
                <PrinterDetails key={current.name} name={current.name} isDefault={current.name === shownDefault} printing={printing}
                    update={update} onSelect={setSelected} />
            )}
            {adding ? (
                <AddPrinter onDone={(name) => {
                    setAdding(false);
                    if (name) {
                        setSelected(name);
                    }
                }} />
            ) : (
                <div className="op-row"><button type="button" className="sk-small" onClick={() => setAdding(true)}>Add a printer…</button></div>
            )}
            <Note>Adding, renaming, duplicating and deleting printers, and saving connections, take effect at once. The defaults chosen here are saved with OK or Apply.</Note>
        </Section>
    );
}

function PrinterDetails({ name, isDefault, printing, update, onSelect }: Editing & {
    name: string; isDefault: boolean; onSelect: (name: string) => void;
}) {
    const setup = useSetup((s) => s.setup)!;
    const [asking, setAsking] = useState<null | 'rename' | 'delete'>(null);
    const [newName, setNewName] = useState(name);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const defaults = printing.printers[name] ?? NO_DEFAULTS;
    const set = (change: Partial<typeof defaults>) => update((p) => withPrinterDefaults(p, name, change));
    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        setProblem(null);
        try {
            await work();
            setAsking(null);
        } catch (error) {
            setProblem(message(error));
        } finally {
            setBusy(false);
        }
    };
    const choices = (list: (ProcessProfile | FilamentProfile)[], value: string): [string, string][] => [
        ['', 'The everyday one'],
        ...(value && !list.some((p) => p.name === value) ? [[value, `${value} (missing)`] as [string, string]] : []),
        ...list.map((p): [string, string] => [p.name, p.name]),
    ];
    return (
        <div className="op-printer-detail" aria-label={`Printer ${name}`}>
            <div className="op-subhead">{name}</div>
            <label className="tb-check">
                {/* A click sets it by name even when it is already the default as the first printer. */}
                <input type="radio" name="op-default-printer" checked={isDefault} onChange={() => { }}
                    onClick={() => update((p) => ({ ...p, defaultPrinter: name }))} />
                <span>Default printer: a new print starts on it{isDefault && printing.defaultPrinter !== name ? ' (as the first printer, while none is chosen)' : ''}</span>
            </label>
            <Choice label="Default print settings" value={defaults.process} options={choices(setup.profiles.process, defaults.process)}
                onChange={(process) => set({ process })} />
            <Choice label="Default filament" value={defaults.filament} options={choices(setup.profiles.filament, defaults.filament)}
                onChange={(filament) => set({ filament })} />
            <Note>A new print on this printer starts with these. "The everyday one" is a Standard print settings profile and a PLA filament where there are such, else the first.</Note>
            <ConnectionFields printer={name} connection={defaults.connection} onConnection={(connection) => set({ connection })}
                onRemoved={(id) => update((p) => printingWithoutConnection(p, id))} />
            {problem && <p className="op-test error" role="alert">{problem}</p>}
            {asking === 'rename' ? (
                <div className="op-row" role="group" aria-label="Rename the printer">
                    <span className="tb-input op-grow"><input value={newName} autoFocus aria-label="New name" onChange={(e) => setNewName(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && newName.trim()) {
                                void run(async () => onSelect(await renameAny('printer', name, newName.trim())));
                            }
                        }} /></span>
                    <button type="button" className="sk-small" disabled={busy || !newName.trim() || newName.trim() === name}
                        onClick={() => void run(async () => onSelect(await renameAny('printer', name, newName.trim())))}>Rename</button>
                    <button type="button" className="sk-small" onClick={() => setAsking(null)}>Back</button>
                </div>
            ) : asking === 'delete' ? (
                <Confirm text={`Delete the printer profile "${name}"? This cannot be undone.`} action="Delete" busy={busy}
                    onYes={() => void run(async () => {
                        await deleteAny('printer', name);
                        onSelect('');
                    })} onNo={() => setAsking(null)} />
            ) : (
                <div className="op-row">
                    <button type="button" className="sk-small" title="Every setting of this printer, in the profile editor" onClick={() => openEditor('printer', name, 'options')}>Settings…</button>
                    <button type="button" className="sk-small" disabled={busy} onClick={() => void run(async () => onSelect(await duplicateAny('printer', name)))}>Duplicate</button>
                    <button type="button" className="sk-small" onClick={() => { setNewName(name); setAsking('rename'); }}>Rename</button>
                    <button type="button" className="sk-small" onClick={() => setAsking('delete')}>Delete</button>
                </div>
            )}
        </div>
    );
}

const NEW = '+new';

/** The saved connection offered for a printer: chosen from the saved ones, or typed and saved here. */
function ConnectionFields({ printer, connection, onConnection, onRemoved }: {
    printer: string; connection: string; onConnection: (id: string) => void; onRemoved: (id: string) => void;
}) {
    const saved = useSetup((s) => s.setup?.connections);
    const connections = saved ?? [];
    const chosen = connections.find((c) => c.id === connection) ?? null;
    const [mode, setMode] = useState<string>(chosen?.id ?? '');
    const editing = mode === NEW ? null : connections.find((c) => c.id === mode) ?? null;
    const [name, setName] = useState(editing?.name ?? printer);
    const [host, setHost] = useState(editing?.host ?? '');
    const [port, setPort] = useState(editing ? String(editing.port) : '');
    const [confirm, setConfirm] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        setMode(chosen?.id ?? (mode === NEW ? NEW : ''));
    }, [chosen?.id]);
    useEffect(() => {
        setName(editing?.name ?? printer);
        setHost(editing?.host ?? '');
        setPort(editing ? String(editing.port) : '');
        setConfirm(false);
        setProblem(null);
    }, [editing?.id, editing?.name, editing?.host, editing?.port]);
    const portNumber = typed(port);
    const edited = !editing || editing.name !== name.trim() || editing.host !== host.trim() || String(editing.port) !== port.trim();
    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        setProblem(null);
        try {
            await work();
        } catch (error) {
            setProblem(message(error));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <Choice label="Connection" value={mode} options={[['', 'None'], ...connections.map((c): [string, string] => [c.id, `${c.name} (${c.host}:${c.port})`]), [NEW, 'New connection…']]}
                onChange={(v) => {
                    setMode(v);
                    if (v !== NEW) {
                        onConnection(v);
                    }
                }} />
            {mode !== '' && (
                <div className="op-connection">
                    <TextRow label="Name" value={name} onChange={setName} placeholder="Printer" />
                    <TextRow label="Address" value={host} onChange={setHost} placeholder="192.168.1.50" />
                    <TextRow label="Port" value={port} onChange={setPort} placeholder="8080" bad={port.trim() !== '' && (portNumber === null || !Number.isInteger(portNumber))} />
                    <div className="op-row">
                        <button type="button" className="sk-small" disabled={busy || !host.trim() || portNumber === null || !edited}
                            onClick={() => void run(async () => {
                                const saved = await saveConnection({ ...(editing ? { id: editing.id } : {}), name: name.trim() || 'Printer', host: host.trim(), port: portNumber ?? 0 });
                                setMode(saved.id);
                                onConnection(saved.id);
                            })}>{editing ? 'Save changes' : 'Save connection'}</button>
                        {editing && !confirm && <button type="button" className="sk-small" onClick={() => setConfirm(true)}>Remove</button>}
                    </div>
                    {editing && confirm && (
                        <Confirm text={`Forget the connection "${editing.name}"? Printers that offered it then offer none.`} action="Remove" busy={busy}
                            onYes={() => void run(async () => {
                                await removeConnection(editing.id);
                                // The server clears it from the saved settings; the working copy follows.
                                await loadSettings();
                                setMode('');
                                onRemoved(editing.id);
                            })} onNo={() => setConfirm(false)} />
                    )}
                    {problem && <p className="op-test error" role="alert">{problem}</p>}
                </div>
            )}
            <Note>The printer panel offers this connection when a print is on this printer. Addresses are kept on this computer only, apart from the settings.</Note>
        </>
    );
}

function AddPrinter({ onDone }: { onDone: (name: string | null) => void }) {
    const printers = useSetup((s) => s.setup?.profiles.printer);
    const taken = (printers ?? []).map((p) => p.name);
    const [form, setForm] = useState<NewPrinterForm>(NEW_PRINTER_FORM);
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const set = (change: Partial<NewPrinterForm>) => {
        setProblem(null);
        setForm((f) => ({ ...f, ...change }));
    };
    const create = async () => {
        const made = newPrinterOf(form, taken);
        if ('problem' in made) {
            setProblem(made.problem);
            return;
        }
        setBusy(true);
        try {
            onDone(await addPrinter(made.printer));
        } catch (error) {
            setProblem(message(error));
        } finally {
            setBusy(false);
        }
    };
    const num = (key: 'x' | 'y' | 'z' | 'nozzle', label: string): ReactNode => (
        <label className={`tb-field ${typed(form[key]) === null ? 'op-bad' : ''}`}>
            <span>{label}</span>
            <span className="tb-input"><input inputMode="decimal" value={form[key]} aria-label={label} onChange={(e) => set({ [key]: e.target.value })} /><em>mm</em></span>
        </label>
    );
    return (
        <div className="op-printer-detail" role="group" aria-label="Add a printer">
            <div className="op-subhead">Add a printer</div>
            <TextRow label="Name" value={form.name} onChange={(name) => set({ name })} placeholder="My printer" />
            {num('x', 'Bed width (X)')}
            {num('y', 'Bed depth (Y)')}
            {num('z', 'Print height (Z)')}
            <Choice label="Bed origin" value={form.origin} options={[['front-left', 'Front left corner'], ['centre', 'Centre of the bed']]} onChange={(origin) => set({ origin })} />
            {num('nozzle', 'Nozzle diameter')}
            <Choice label="Firmware" value={form.firmware} options={FIRMWARES.map((f): [typeof f, string] => [f, FIRMWARE_NAMES[f]])} onChange={(firmware) => set({ firmware })} />
            <Choice label="Extruder" value={form.bowden ? 'bowden' : 'direct'} options={[['direct', 'Direct drive'], ['bowden', 'Bowden']]} onChange={(v) => set({ bowden: v === 'bowden' })} />
            <Check label="Heated bed" value={form.heatedBed} onChange={(heatedBed) => set({ heatedBed })} />
            {problem && <p className="op-test error" role="alert">{problem}</p>}
            <div className="op-row">
                <button type="button" className="sk-small" disabled={busy} onClick={() => void create()}>{busy ? 'Adding…' : 'Add printer'}</button>
                <button type="button" className="sk-small" onClick={() => onDone(null)}>Back</button>
            </div>
            <Note>
                The profile gets start and end g-code for the firmware, retraction for the extruder and layer height limits for the nozzle. Check the start
                g-code under Settings… before the first print.
            </Note>
        </div>
    );
}

// --- Print settings and filaments --------------------------------------------------------------------------------

function ProfilesSection() {
    const setup = useSetup((s) => s.setup);
    if (!setup) {
        return null;
    }
    return (
        <Section title="Print settings and filaments">
            <div className="op-subhead">Print settings</div>
            <ProfileList kind="process" rows={setup.profiles.process.map((p) => [p.name, `Layer height ${mm(p.layerHeight)} mm, infill ${mm(p.infill)}\u00a0%`])} />
            <div className="op-subhead">Filaments</div>
            <ProfileList kind="filament" rows={setup.profiles.filament.map((p) => [p.name, `${p.type}, nozzle ${mm(p.nozzleTemperature)} °C, bed ${mm(p.bedTemperature)} °C`])} />
            <Note>Changes to profiles take effect at once.</Note>
        </Section>
    );
}

function ProfileList({ kind, rows }: { kind: PrintProfileKind; rows: [string, string][] }) {
    const [asking, setAsking] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const run = async (work: () => Promise<unknown>) => {
        setBusy(true);
        setProblem(null);
        try {
            await work();
            setAsking(null);
        } catch (error) {
            setProblem(message(error));
        } finally {
            setBusy(false);
        }
    };
    return (
        <ul className="op-profiles" aria-label={kind === 'process' ? 'Print settings profiles' : 'Filament profiles'}>
            {rows.map(([name, facts]) => (
                <li key={name}>
                    {asking === name ? (
                        <Confirm text={`Delete "${name}"? This cannot be undone.`} action="Delete" busy={busy}
                            onYes={() => void run(() => deleteAny(kind, name))} onNo={() => setAsking(null)} />
                    ) : (
                        <>
                            <span className="op-printer-name">{name}</span>
                            <span className="op-printer-facts">{facts}</span>
                            <button type="button" className="sk-small" onClick={() => openEditor(kind, name, 'options')}>Edit</button>
                            <button type="button" className="sk-small" disabled={busy} onClick={() => void run(() => duplicateAny(kind, name))}>Duplicate</button>
                            <button type="button" className="sk-small" onClick={() => setAsking(name)}>Delete</button>
                        </>
                    )}
                </li>
            ))}
            {!rows.length && <li className="op-note">None.</li>}
            {problem && <li><p className="op-test error" role="alert">{problem}</p></li>}
        </ul>
    );
}

// --- Output --------------------------------------------------------------------------------------------------------

function OutputSection({ printing, update, exportsFolder }: Editing & { exportsFolder: string }) {
    const output = useSetup((s) => s.setup?.output);
    const savedFolder = useSetup((s) => s.setup?.printing.outputFolder ?? '');
    const listing = useFileBrowser((s) => s.listing);
    const [browsing, setBrowsing] = useState(false);
    const folder = printing.outputFolder;
    // The browser opens at the folder typed (after its own start at the last folder), else stays where it was.
    useEffect(() => {
        if (browsing && fullPath(folder.trim()) && folder.trim()) {
            void openFolder(folder.trim()).then((ok) => ok || openFolder('', { last: true }));
        }
    }, [browsing]);
    return (
        <Section title="Output">
            <TextRow label="G-code folder" path value={folder} placeholder={exportsFolder || 'The studio\'s exports folder'} bad={!fullPath(folder.trim())}
                title={!fullPath(folder.trim()) ? 'A full path, starting with /' : undefined}
                onChange={(outputFolder) => update((p) => ({ ...p, outputFolder }))} />
            <div className="op-row">
                <button type="button" className="sk-small" onClick={() => setBrowsing(!browsing)}>{browsing ? 'Close the browser' : 'Browse…'}</button>
                <button type="button" className="sk-small" disabled={!folder} onClick={() => update((p) => ({ ...p, outputFolder: '' }))}>Use the studio's exports folder</button>
            </div>
            {browsing && (
                <div className="op-browser">
                    <FileBrowser filters={[]} onSelect={() => { }} onPick={() => { }} />
                    <div className="op-row">
                        <button type="button" className="sk-small" disabled={!listing} onClick={() => {
                            if (listing) {
                                update((p) => ({ ...p, outputFolder: listing.path }));
                                setBrowsing(false);
                            }
                        }}>Use this folder{listing ? `: ${listing.path}` : ''}</button>
                    </div>
                </div>
            )}
            {output && folder.trim() === savedFolder && <Note>G-code is written to <code className="op-key">{output.folder}</code>{output.problem ? '' : ', made at the next slice if it is not there yet'}.</Note>}
            {output?.problem && folder.trim() === savedFolder && <p className="op-test error" role="alert">{output.problem}</p>}
            {folder.trim() !== savedFolder && <Note>The folder above is used once the page is saved with OK or Apply.</Note>}
        </Section>
    );
}
