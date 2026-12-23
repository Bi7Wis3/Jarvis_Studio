// The profile editor, in the left panel in place of the Print panel: every setting the slicer offers for a printer,
// print settings or filament profile, on our pages and groups, with a search across them. OK saves the changed keys
// only; Cancel (or Esc) drops the changes. Save as new, Duplicate and Delete work on the profile files.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { optionValueProblem, type PrintOption, type PrintProfileKind } from '@jarvis/core/print';
import { Section } from '../cam/camForm';
import { OptionField, wideControl } from './OptionField';
import { changedValues, extruderCount, findOptions, profileValue, sameValue, type FoundRow } from './optionModel';
import {
    closeEditor, deleteProfile, duplicateProfile, loadOptions, loadProfileValues, openEditor, profilesChanged, renameProfile, saveProfile, useOptions,
    valuesKey,
} from './optionsState';
import { changeJob, reloadPrint, usePrint } from './printState';

const KIND_NAMES: Record<PrintProfileKind, string> = { printer: 'Printer profile', process: 'Print settings profile', filament: 'Filament profile' };

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * One setting: label, control, its help while focused, and a mark with a reset when it is not the slicer's default
 * (or, for a per-print setting, a mark with a remove button while it is set for this print).
 */
export function OptionRow({ option, label, value, onChange, focused, onFocus, onBlur, nilValue, placeholder, perPrint, onRemove }: {
    option: PrintOption;
    label: string;
    value: string;
    onChange: (v: string) => void;
    focused: boolean;
    onFocus: () => void;
    /** Focus left the row. */
    onBlur?: () => void;
    nilValue?: string;
    placeholder?: string;
    /** A per-print setting: marked while set for this print, `onRemove` taking it away again. */
    perPrint?: boolean;
    onRemove?: () => void;
}) {
    const changed = perPrint ? !!onRemove : !sameValue(option, value, option.default);
    const problem = optionValueProblem(option, value, label);
    const wide = wideControl(option);
    return (
        <div className={`po-row${wide ? ' po-wide' : ''}${changed ? ' po-changed' : ''}${problem ? ' po-bad' : ''}`} title={option.help || option.key}
            onFocus={onFocus} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && onBlur?.()}>
            <span className="po-label">
                {changed && <i className="po-mark" aria-label={perPrint ? 'Set for this print' : 'Not the default'} />}
                <span>{label}</span>
            </span>
            <span className="po-control">
                <OptionField option={option} label={label} value={value} onChange={onChange} nilValue={nilValue} placeholder={placeholder} />
            </span>
            {perPrint ? onRemove ? (
                <button type="button" className="po-reset" title={`Use the profile's value again${placeholder !== undefined ? ` (${placeholder})` : ''}`}
                    aria-label={`Remove ${label}`} onClick={onRemove}>×</button>
            ) : <span /> : changed ? (
                <button type="button" className="po-reset" title={`Reset to the default: ${option.default || '(empty)'}`} aria-label={`Reset ${label} to the default`}
                    onClick={() => onChange(option.default)}>↺</button>
            ) : <span />}
            {problem && <p className="po-problem">{problem}</p>}
            {focused && <p className="po-help">{option.help ? `${option.help} ` : ''}<code>{option.key}</code></p>}
        </div>
    );
}

export function ProfileEditor() {
    const editing = useOptions((s) => s.editing);
    const answer = useOptions((s) => s.answer);
    const byKey = useOptions((s) => s.byKey);
    const loadError = useOptions((s) => s.error);
    const allValues = useOptions((s) => s.values);
    const job = usePrint((s) => s.server?.job);
    const lists = usePrint((s) => s.server?.profiles);
    const kind = editing?.kind ?? 'process';
    const [saved, setSaved] = useState<Record<string, string> | null>(null);
    const [draft, setDraft] = useState<Record<string, string>>({});
    const [name, setName] = useState(editing?.name ?? '');
    const [page, setPage] = useState(0);
    const [query, setQuery] = useState('');
    const [focused, setFocused] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState<null | 'delete' | 'saveAs'>(null);
    const [newName, setNewName] = useState('');

    useEffect(() => {
        if (!editing) {
            return;
        }
        void loadOptions();
        setSaved(null);
        setDraft({});
        setName(editing.name);
        setProblem(null);
        setAsking(null);
        void loadProfileValues(editing.kind, editing.name).then((values) => {
            if (values) {
                setSaved(values);
            } else {
                setProblem(`The ${editing.kind} profile "${editing.name}" could not be read`);
            }
        });
        // Filament overrides start from the printer's values.
        if (editing.kind === 'filament' && job?.printer) {
            void loadProfileValues('printer', job.printer);
        }
    }, [editing?.kind, editing?.name]);

    const pages = answer?.layout[kind] ?? [];
    const found = useMemo(() => findOptions(pages, query), [pages, query]);
    if (!editing) {
        return null;
    }
    const printerValues = kind === 'printer' ? { ...saved, ...draft } : job?.printer ? allValues[valuesKey('printer', job.printer)] : undefined;
    const shown = (option: PrintOption) => draft[option.key] ?? (saved ? profileValue(option, saved) : option.default);
    const put = (key: string, value: string) => {
        setProblem(null);
        setDraft((d) => ({ ...d, [key]: value }));
    };
    const changes = saved ? changedValues(byKey, saved, draft) : {};
    const changeCount = Object.keys(changes).length;
    const checkChanges = (): boolean => {
        for (const [key, value] of Object.entries(changes)) {
            const option = byKey.get(key);
            const why = option ? optionValueProblem(option, value, key) : null;
            if (why) {
                setProblem(`${why}. Fix it or reset it before saving.`);
                return false;
            }
        }
        return true;
    };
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
    const ok = () => run(async () => {
        if (!saved || !checkChanges()) {
            return;
        }
        let target = editing.name;
        if (changeCount) {
            await saveProfile(kind, target, changes);
        }
        if (name.trim() && name.trim() !== editing.name) {
            target = await renameProfile(kind, editing.name, name.trim());
        }
        await profilesChanged(kind, target);
        closeEditor();
    });
    const saveAs = () => run(async () => {
        if (!saved || !checkChanges()) {
            return;
        }
        const to = await duplicateProfile(kind, editing.name, newName.trim());
        if (changeCount) {
            await saveProfile(kind, to, changes);
        }
        await changeJob({ [kind]: to });
        await profilesChanged(kind, to);
        closeEditor();
    });
    const duplicate = () => run(async () => {
        if (!saved || !checkChanges()) {
            return;
        }
        const to = await duplicateProfile(kind, editing.name);
        if (changeCount) {
            await saveProfile(kind, to, changes);
        }
        await reloadPrint();
        openEditor(kind, to, editing.from);
    });
    const remove = () => run(async () => {
        await deleteProfile(kind, editing.name);
        if (job && job[kind] === editing.name) {
            const next = (lists?.[kind] ?? []).map((p) => p.name).find((n) => n !== editing.name);
            if (next) {
                await changeJob({ [kind]: next });
            }
        }
        await reloadPrint();
        closeEditor();
    });

    const row = (key: string, label: string) => {
        const option = byKey.get(key);
        if (!option) {
            return null;
        }
        const base = key.replace(/^filament_/, '');
        const printerOption = byKey.get(base);
        const nilValue = option.nullable && base !== key && printerOption ? (printerValues?.[base] ?? printerOption.default).split(',')[0] : undefined;
        return (
            <OptionRow key={key} option={option} label={label} value={shown(option)} onChange={(v) => put(key, v)} nilValue={nilValue}
                focused={focused === key} onFocus={() => setFocused(key)} onBlur={() => setFocused((f) => (f === key ? null : f))} />
        );
    };
    const current = pages[Math.min(page, pages.length - 1)];
    const extruders = kind === 'printer' && saved ? extruderCount({ ...saved, ...draft }) : null;

    return (
        <form className="cam-form print-panel po-editor" onSubmit={(e) => { e.preventDefault(); void ok(); }}
            onKeyDown={(e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    closeEditor();
                }
            }}>
            <div className="cam-pm-head po-head">
                <input className="po-name" aria-label="Profile name" value={name} onChange={(e) => setName(e.target.value)} title="The profile's name: change it to rename the profile" />
                <span>{KIND_NAMES[kind]}{answer ? `, PrusaSlicer ${answer.version}` : ''}</span>
            </div>
            <div className="cam-ok-row">
                <button type="submit" className="cam-ok" title="OK: save the changes (Enter)" aria-label="OK" disabled={busy || !saved}>✓</button>
                <button type="button" className="cam-cancel" title="Cancel: drop the changes (Esc)" aria-label="Cancel" onClick={closeEditor}>✗</button>
                <span className="po-count">{changeCount ? `${changeCount} changed` : ''}</span>
            </div>
            <div className="po-tools">
                <input type="search" className="po-search" placeholder="Find a setting" aria-label="Find a setting" value={query}
                    onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); } }} />
                {!query && pages.length > 0 && (
                    <span className="cam-input">
                        <select aria-label="Page" value={Math.min(page, pages.length - 1)} onChange={(e) => setPage(Number(e.target.value))}>
                            {pages.map((p, i) => <option key={p.title} value={i}>{p.title}</option>)}
                        </select>
                    </span>
                )}
            </div>
            <div className="cam-form-body">
                {problem && <p className="cam-error" role="alert">{problem}</p>}
                {loadError && <p className="cam-error" role="alert">{loadError}</p>}
                {(!answer || !saved) && !loadError && !problem && <p className="cam-busy" role="status"><i aria-hidden="true" />Reading the settings…</p>}
                {busy && <p className="cam-busy" role="status"><i aria-hidden="true" />Saving…</p>}
                {answer && saved && (query ? <Found rows={found} row={row} /> : current && (
                    <>
                        {extruders !== null && current.title === 'General' && (
                            <p className="tb-note">Extruders: {extruders} (one per nozzle diameter; settings of each extruder are lists, the first is edited here)</p>
                        )}
                        {current.groups.map((g) => (
                            <Section key={`${current.title}/${g.title}`} title={g.title}>
                                {g.rows.map((r) => row(r.key, r.label))}
                            </Section>
                        ))}
                    </>
                ))}
                <Section title="Profile">
                    {asking === 'delete' ? (
                        <div className="po-confirm" role="group" aria-label="Confirm delete">
                            <span>Delete the {kind} profile "{editing.name}"? This cannot be undone.</span>
                            <div className="cam-actions">
                                <button type="button" className="sk-small danger" disabled={busy} onClick={() => void remove()}>Delete</button>
                                <button type="button" className="sk-small" onClick={() => setAsking(null)}>Keep</button>
                            </div>
                        </div>
                    ) : asking === 'saveAs' ? (
                        <div className="po-confirm" role="group" aria-label="Save as new">
                            <label className="cam-field">
                                <span>Name of the new profile</span>
                                <span className="cam-input">
                                    <input value={newName} autoFocus onChange={(e) => setNewName(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                void saveAs();
                                            }
                                        }} />
                                </span>
                            </label>
                            <div className="cam-actions">
                                <button type="button" className="sk-small" disabled={busy || !newName.trim()} onClick={() => void saveAs()}>Save</button>
                                <button type="button" className="sk-small" onClick={() => setAsking(null)}>Back</button>
                            </div>
                            <p className="tb-note">The new profile gets this profile's settings with the changes made here, and this print uses it. This profile stays as it was.</p>
                        </div>
                    ) : (
                        <div className="cam-actions">
                            <button type="button" className="sk-small" disabled={busy || !saved} title="Save the settings as shown under a new name"
                                onClick={() => { setNewName(`${editing.name} copy`); setAsking('saveAs'); }}>Save as new</button>
                            <button type="button" className="sk-small" disabled={busy || !saved} title="Copy this profile (with the changes made here) and edit the copy"
                                onClick={() => void duplicate()}>Duplicate</button>
                            <button type="button" className="sk-small" disabled={busy} title="Delete this profile" onClick={() => setAsking('delete')}>Delete</button>
                        </div>
                    )}
                </Section>
            </div>
        </form>
    );
}

/** Search results, under their page and group. */
function Found({ rows, row }: { rows: FoundRow[]; row: (key: string, label: string) => ReactNode }) {
    if (!rows.length) {
        return <p className="tb-note">No setting has that in its name.</p>;
    }
    const groups: { title: string; rows: FoundRow[] }[] = [];
    for (const r of rows) {
        const title = `${r.page} › ${r.group}`;
        const last = groups[groups.length - 1];
        if (last?.title === title) {
            last.rows.push(r);
        } else {
            groups.push({ title, rows: [r] });
        }
    }
    return (
        <>
            {groups.map((g) => (
                <Section key={g.title} title={g.title}>
                    {g.rows.map((r) => row(r.key, r.label))}
                </Section>
            ))}
        </>
    );
}
