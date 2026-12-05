// The tool library window: libraries and preview on the left, the filtered, sortable table on the right.

import { useEffect, useMemo, useRef, useState } from 'react';
import { duplicateNumbers, newTool, num, toolDiameter, type CamTool, type LibraryHolder } from '@jarvis/core/cam';
import { camRequest, closeToolLibrary, saveHolder, saveTool, useCam } from './camState';
import { toolName, typeName, unitShort } from './labels';
import { HolderDialog, ToolDialog } from './ToolDialog';
import { HolderPreview, ToolPreview } from './ToolPreview';
import './cam.css';

const ALL = 'all';

interface Row {
    library: string;
    libraryName: string;
    tool: CamTool;
}

const COLUMNS: { key: string; label: string; value: (r: Row) => number | string }[] = [
    { key: 'name', label: 'Name', value: (r) => toolName(r.tool) },
    { key: 'number', label: 'Number', value: (r) => num(r.tool.nc, 'number') },
    { key: 'diameter', label: 'Diameter', value: (r) => toolDiameter(r.tool) },
    { key: 'corner', label: 'Corner radius', value: (r) => num(r.tool.body.diameter !== undefined ? r.tool.body : r.tool.insert, 'corner-radius') },
    { key: 'angle', label: 'Angle', value: (r) => num(r.tool.body, 'taper-angle') },
    { key: 'type', label: 'Type', value: (r) => typeName(r.tool.type) },
    { key: 'vendor', label: 'Vendor', value: (r) => r.tool.vendor },
    { key: 'library', label: 'Library', value: (r) => r.libraryName },
];

type Editing = { kind: 'tool'; library: string; tool: CamTool; isNew: boolean } | { kind: 'holder'; library: string; holder: LibraryHolder };

export function ToolLibraryHost() {
    const open = useCam((s) => s.libraryOpen);
    return open ? <ToolLibraryWindow /> : null;
}

function ToolLibraryWindow() {
    const libraries = useCam((s) => s.libraries);
    const error = useCam((s) => s.error);
    const pick = useCam((s) => s.pick);
    const [where, setWhere] = useState(ALL);
    const [show, setShow] = useState<'tools' | 'holders'>('tools');
    const [field, setField] = useState('name');
    const [filter, setFilter] = useState('');
    const [sort, setSort] = useState<{ key: string; up: boolean }>({ key: 'number', up: true });
    const [picked, setPicked] = useState<string | null>(null);
    const [editing, setEditing] = useState<Editing | null>(null);
    const [naming, setNaming] = useState<{ rename: boolean; name: string } | null>(null);
    const [sure, setSure] = useState<'tool' | 'library' | null>(null);
    const [note, setNote] = useState('');
    const file = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                if (editing) {
                    setEditing(null);
                } else if (naming || sure) {
                    setNaming(null);
                    setSure(null);
                } else {
                    closeToolLibrary();
                }
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [editing, naming, sure]);

    const all = libraries ?? [];
    const current = all.find((l) => l.id === where) ?? null;
    const inView = current ? [current] : all;
    const doubled = useMemo(() => new Set(all.flatMap((l) => [...duplicateNumbers(l.tools)].map((id) => `${l.id}/${id}`))), [libraries]);
    const rows = useMemo(() => {
        const wanted = filter.trim().toLowerCase();
        const column = COLUMNS.find((c) => c.key === sort.key)!;
        const matches = (r: Row) => {
            if (!wanted) {
                return true;
            }
            const v = COLUMNS.find((c) => c.key === field)!.value(r);
            // Sizes and numbers are matched exactly, text anywhere.
            return typeof v === 'number' ? v === Number(wanted.replace(',', '.')) : v.toLowerCase().includes(wanted);
        };
        return inView.flatMap((l) => l.tools.map((tool) => ({ library: l.id, libraryName: l.name, tool }))).filter(matches)
            .sort((a, b) => {
                const x = column.value(a);
                const y = column.value(b);
                const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
                return sort.up ? order : -order;
            });
    }, [libraries, where, filter, field, sort]);
    const holders = inView.flatMap((l) => l.holders.map((holder) => ({ library: l.id, libraryName: l.name, holder })));
    const row = show === 'tools' ? rows.find((r) => `${r.library}/${r.tool.id}` === picked) ?? null : null;
    const held = show === 'holders' ? holders.find((h) => `${h.library}/${h.holder.id}` === picked) ?? null : null;

    /** Where a new tool or holder goes: the open library, else the only one. */
    const target = current ?? (all.length === 1 ? all[0] : null);
    const targetHint = target ? `Into ${target.name}` : 'Choose a library on the left first';
    const startNew = (type: string) => {
        const number = target!.tools.reduce((n, t) => Math.max(n, num(t.nc, 'number')), 0) + 1;
        setEditing({ kind: 'tool', library: target!.id, tool: newTool(type, crypto.randomUUID(), number), isNew: true });
    };
    const edit = (r: Row) => setEditing({ kind: 'tool', library: r.library, tool: r.tool, isNew: false });
    const choose = (r: Row) => {
        const refused = pick!(r.tool);
        if (refused) {
            useCam.setState({ error: refused });
            return;
        }
        closeToolLibrary();
    };

    const importFiles = async (files: FileList) => {
        const told: string[] = [];
        for (const f of files) {
            const answer = await camRequest('POST', 'import', { name: f.name.replace(/\.hsmlib$/i, ''), xml: await f.text() });
            if (!answer) {
                return;
            }
            const r = answer.imported as { added: number; holders: number; skipped: number; library: string };
            told.push(`${f.name}: ${r.added} tools, ${r.holders} holders added${r.skipped ? `, ${r.skipped} already there` : ''}`);
            setWhere(r.library);
        }
        setNote(told.join('. '));
    };

    const libraryName = async () => {
        const answer = naming!.rename
            ? await camRequest('PUT', `libraries/${current!.id}`, { name: naming!.name })
            : await camRequest('POST', 'libraries', { name: naming!.name });
        if (answer) {
            if (typeof answer.library === 'string') {
                setWhere(answer.library);
            }
            setNaming(null);
        }
    };

    const remove = async () => {
        if (sure === 'library' && current) {
            await camRequest('DELETE', `libraries/${current.id}`);
            setWhere(ALL);
        } else if (row) {
            await camRequest('DELETE', `libraries/${row.library}/tools/${row.tool.id}`);
        } else if (held) {
            await camRequest('DELETE', `libraries/${held.library}/holders/${held.holder.id}`);
        }
        setSure(null);
        setPicked(null);
    };

    return (
        <div className="cam-page" role="dialog" aria-modal="true" aria-label="Tool library">
            <div className="cam-window">
                <div className="cam-head">Tool library</div>
                <div className="cam-body">
                    <div className="cam-left">
                        <div className="cam-tree">
                            <button type="button" className={where === ALL ? 'on' : ''} onClick={() => setWhere(ALL)}>All tools</button>
                            {all.map((l) => (
                                <button key={l.id} type="button" className={`cam-child${where === l.id ? ' on' : ''}`} onClick={() => setWhere(l.id)}>
                                    {l.name} <em>{l.tools.length}</em>
                                </button>
                            ))}
                            {naming ? (
                                <form className="cam-row" onSubmit={(e) => { e.preventDefault(); void libraryName(); }}>
                                    <input autoFocus value={naming.name} aria-label="Library name" onChange={(e) => setNaming({ ...naming, name: e.target.value })} />
                                    <button type="submit" className="sk-small primary">OK</button>
                                </form>
                            ) : current && (
                                <div className="cam-row">
                                    <button type="button" className="sk-small" onClick={() => setNaming({ rename: true, name: current.name })}>Rename</button>
                                    <button type="button" className="sk-small" onClick={() => (sure === 'library' ? void remove() : setSure('library'))}>
                                        {sure === 'library' ? `Delete ${current.tools.length} tools: sure?` : 'Delete library'}
                                    </button>
                                </div>
                            )}
                        </div>
                        <div className="cam-view">
                            {row ? <ToolPreview tool={row.tool} /> : held ? <HolderPreview holder={held.holder} /> : <p className="cam-note">Pick a tool to see it.</p>}
                        </div>
                    </div>
                    <div className="cam-right">
                        <div className="cam-filter">
                            <div className="cam-tabs" role="tablist">
                                {(['tools', 'holders'] as const).map((s) => (
                                    <button key={s} type="button" role="tab" aria-selected={show === s} className={show === s ? 'on' : ''}
                                        onClick={() => { setShow(s); setPicked(null); }}>{s === 'tools' ? 'Tools' : 'Holders'}</button>
                                ))}
                            </div>
                            {show === 'tools' && (
                                <>
                                    <select value={field} aria-label="Filter by" onChange={(e) => setField(e.target.value)}>
                                        {COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label} {['number', 'diameter', 'corner', 'angle'].includes(c.key) ? 'is' : 'contains'}</option>)}
                                    </select>
                                    <input value={filter} placeholder="Filter" aria-label="Filter" onChange={(e) => setFilter(e.target.value)} />
                                    <button type="button" className="sk-small" disabled={!filter} onClick={() => setFilter('')}>Clear</button>
                                </>
                            )}
                        </div>
                        <div className="cam-table">
                            {libraries && !all.length && <p className="cam-note">No tools yet. Import your .hsmlib files, or make a new library.</p>}
                            {show === 'tools' ? (
                                <table>
                                    <thead>
                                        <tr>
                                            {COLUMNS.map((c) => (
                                                <th key={c.key} aria-sort={sort.key === c.key ? (sort.up ? 'ascending' : 'descending') : 'none'}>
                                                    <button type="button" onClick={() => setSort({ key: c.key, up: sort.key === c.key ? !sort.up : true })}>
                                                        {c.label}{sort.key === c.key ? (sort.up ? ' ▲' : ' ▼') : ''}
                                                    </button>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {/* Large stock libraries: the filter narrows them; drawing every row would stall the page. */}
                                        {rows.slice(0, 500).map((r) => {
                                            const key = `${r.library}/${r.tool.id}`;
                                            return (
                                                <tr key={key} tabIndex={0} className={picked === key ? 'on' : ''} onClick={() => setPicked(key)} onDoubleClick={() => (pick ? choose(r) : edit(r))}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { if (pick) { choose(r); } else { edit(r); } } else if (e.key === ' ') { e.preventDefault(); setPicked(key); } }}>
                                                    {COLUMNS.map((c) => {
                                                        const v = c.value(r);
                                                        const size = c.key === 'diameter' || c.key === 'corner';
                                                        const clash = c.key === 'number' && doubled.has(key);
                                                        return (
                                                            <td key={c.key} className={clash ? 'cam-clash' : ''} title={clash ? 'Another tool of this library has this number' : undefined}>
                                                                {size ? `${v} ${unitShort(r.tool.unit)}` : c.key === 'angle' ? (v ? `${v}°` : '') : v}
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            ) : (
                                <table>
                                    <thead><tr><th>Description</th><th>Vendor</th><th>Product ID</th><th>Library</th></tr></thead>
                                    <tbody>
                                        {holders.slice(0, 500).map((h) => {
                                            const key = `${h.library}/${h.holder.id}`;
                                            const open = () => setEditing({ kind: 'holder', library: h.library, holder: h.holder });
                                            return (
                                                <tr key={key} tabIndex={0} className={picked === key ? 'on' : ''} onClick={() => setPicked(key)} onDoubleClick={open}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { open(); } }}>
                                                    <td>{h.holder.description}</td><td>{h.holder.vendor}</td><td>{h.holder.productId}</td><td>{h.libraryName}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            )}
                            {show === 'tools' && rows.length > 500 && <p className="cam-note">Showing 500 of {rows.length}: filter to narrow them.</p>}
                        </div>
                    </div>
                </div>
                <div className="cam-foot">
                    <button type="button" className="sk-small" disabled={!target} title={targetHint} onClick={() => startNew('flat end mill')}>New mill tool</button>
                    <button type="button" className="sk-small" disabled={!target} title={targetHint}
                        onClick={() => setEditing({ kind: 'holder', library: target!.id, holder: { id: crypto.randomUUID(), unit: 'millimeters', description: '', sections: [{ diameter: 20, length: 0 }, { diameter: 20, length: 20 }] } })}>
                        New mill holder
                    </button>
                    <button type="button" className="sk-small" disabled={!target} title={targetHint} onClick={() => startNew('turning general')}>New turn tool</button>
                    <button type="button" className="sk-small" onClick={() => setNaming({ rename: false, name: '' })}>New library</button>
                    <button type="button" className="sk-small" onClick={() => file.current?.click()}>Import</button>
                    <input ref={file} type="file" accept=".hsmlib" multiple hidden onChange={(e) => {
                        if (e.target.files?.length) {
                            void importFiles(e.target.files).finally(() => { if (file.current) { file.current.value = ''; } });
                        }
                    }} />
                    <button type="button" className="sk-small" disabled={!row && !held} onClick={() => row ? edit(row) : setEditing({ kind: 'holder', library: held!.library, holder: held!.holder })}>Edit</button>
                    <button type="button" className="sk-small" disabled={!row} title="A copy in the same library, with the next free number"
                        onClick={() => {
                            const library = all.find((l) => l.id === row!.library)!;
                            const number = library.tools.reduce((n, t) => Math.max(n, num(t.nc, 'number')), 0) + 1;
                            void saveTool(library.id, { ...row!.tool, id: crypto.randomUUID(), nc: { ...row!.tool.nc, number } });
                        }}>
                        Duplicate
                    </button>
                    {row && all.length > 1 && (
                        <select value="" aria-label="Copy to library" onChange={(e) => { void saveTool(e.target.value, row.tool).then((ok) => ok && setNote('Copied.')); }}>
                            <option value="" disabled>Copy to...</option>
                            {all.filter((l) => l.id !== row.library).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    )}
                    <button type="button" className="sk-small" disabled={!row && !held} onClick={() => (sure === 'tool' ? void remove() : setSure('tool'))}>
                        {sure === 'tool' ? 'Delete: sure?' : 'Delete'}
                    </button>
                    <span className={error && !editing ? 'cam-error' : 'cam-told'}>{editing ? '' : error ?? note}</span>
                    {pick && (
                        <button type="button" className="sk-small primary" disabled={!row} onClick={() => choose(row!)}>
                            Select tool
                        </button>
                    )}
                    <button type="button" className="sk-small primary" onClick={closeToolLibrary}>Close</button>
                </div>
            </div>
            {editing?.kind === 'tool' && (
                <ToolDialog key={editing.tool.id} tool={editing.tool} isNew={editing.isNew} holders={all.flatMap((l) => l.holders)} error={error}
                    onCancel={() => { useCam.setState({ error: null }); setEditing(null); }}
                    onSave={(tool) => void saveTool(editing.library, tool).then((ok) => {
                        if (ok) {
                            setPicked(`${editing.library}/${tool.id}`);
                            setEditing(null);
                        }
                    })} />
            )}
            {editing?.kind === 'holder' && (
                <HolderDialog holder={editing.holder} error={error}
                    onCancel={() => { useCam.setState({ error: null }); setEditing(null); }}
                    onSave={(holder) => void saveHolder(editing.library, holder).then((ok) => ok && setEditing(null))} />
            )}
        </div>
    );
}
