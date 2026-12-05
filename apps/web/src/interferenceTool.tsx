// Interference detection form for the assembly (SolidWorks Interference Detection): Calculate runs the server's
// interference_check (exact, on the solids as placed), the results list each pair with its volume, a row picks out its
// volume in red in the view, and results can be ignored one by one or below a volume. Ignored results last the session.

import { useEffect, useMemo, useState } from 'react';
import { BufferAttribute, BufferGeometry, DoubleSide } from 'three';
import { create } from 'zustand';
import { runTool, select, useStudio } from './state';
import type { ToolDef, Values } from './toolDefs';

interface Side {
    partId: string;
    copy: number;
    body: number;
    name: string;
}

export interface InterferenceResult {
    a: Side;
    b: Side;
    kind: 'interference' | 'coincident';
    volume: number;
    mesh?: { positions: number[]; indices: number[] };
}

interface InterferenceState {
    results: InterferenceResult[] | null;
    /** Result keys ignored this session. */
    ignored: string[];
    /** The result picked in the list, by key. */
    current: string | null;
    showIgnored: boolean;
    open: boolean;
}

export const useInterference = create<InterferenceState>(() => ({ results: null, ignored: [], current: null, showIgnored: false, open: false }));

export const resultKey = (r: InterferenceResult): string => `${r.a.partId}#${r.a.copy}#${r.a.body}|${r.b.partId}#${r.b.copy}#${r.b.body}`;

/** Splits interference_check's answer into its results. */
export function parseInterference(text: string): InterferenceResult[] | null {
    const match = /```json\n([\s\S]*?)\n```\s*$/.exec(text);
    if (!match) {
        return null;
    }
    try {
        return (JSON.parse(match[1]) as { results: InterferenceResult[] }).results;
    } catch {
        return null;
    }
}

const noRaycast = () => null;
const NO_PARTS: never[] = [];

function Region({ mesh, strong }: { mesh: NonNullable<InterferenceResult['mesh']>; strong: boolean }) {
    const geometry = useMemo(() => {
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(new Float32Array(mesh.positions), 3));
        g.setIndex(mesh.indices);
        g.computeVertexNormals();
        return g;
    }, [mesh]);
    useEffect(() => () => geometry.dispose(), [geometry]);
    return (
        <mesh geometry={geometry} raycast={noRaycast} renderOrder={6}>
            <meshBasicMaterial color={strong ? '#ff2a2a' : '#ff6b6b'} transparent opacity={strong ? 0.9 : 0.55} depthTest={!strong}
                side={DoubleSide} toneMapped={false} />
        </mesh>
    );
}

/** The interfering volumes, in red, while the form is open (the one picked in the list stronger, through the model). */
export function InterferenceRegions() {
    const { results, ignored, current, open, showIgnored } = useInterference();
    const assembly = useStudio((s) => s.workspace === 'assembly' && (s.history?.view.explode ?? 0) === 0);
    if (!open || !assembly || !results) {
        return null;
    }
    return (
        <>
            {results.filter((r) => r.mesh && (showIgnored || !ignored.includes(resultKey(r)))).map((r) => (
                <Region key={resultKey(r)} mesh={r.mesh!} strong={current === resultKey(r)} />
            ))}
        </>
    );
}

const fmt = (n: number) => (n >= 1 ? Number(n.toFixed(2)) : Number(n.toPrecision(3))).toLocaleString('en-GB').replace(/,/g, ' ');

function InterferencePanel({ values }: { values: Values }) {
    const { results, ignored, current, showIgnored } = useInterference();
    const selected = useStudio((s) => s.selected);
    const parts = useStudio((s) => s.project?.parts) ?? NO_PARTS;
    const workspace = useStudio((s) => s.workspace);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [below, setBelow] = useState('1');
    useEffect(() => {
        useInterference.setState({ open: true });
        return () => useInterference.setState({ open: false, current: null });
    }, []);
    useEffect(() => {
        useInterference.setState({ showIgnored: values.showIgnored === true });
    }, [values.showIgnored]);
    const chosen = values.selectedOnly === true && selected && parts.some((p) => p.id === selected) ? [selected] : undefined;
    const calculate = () => {
        setBusy(true);
        setError(null);
        void runTool('interference_check', {
            ...(chosen ? { partIds: chosen } : {}), coincidence: values.coincidence === true, multibody: values.multibody === true,
            includeHidden: values.includeHidden === true,
        }).then((answer) => {
            setBusy(false);
            if (answer.isError) {
                setError(answer.text);
                return;
            }
            useInterference.setState({ results: parseInterference(answer.text) ?? [], current: null });
        });
    };
    if (workspace !== 'assembly') {
        return <p className="tb-note">Open the assembly to check its components for interference.</p>;
    }
    const shown = (results ?? []).filter((r) => showIgnored || !ignored.includes(resultKey(r)));
    const toggleIgnore = (r: InterferenceResult) => {
        const key = resultKey(r);
        useInterference.setState((s) => ({ ignored: s.ignored.includes(key) ? s.ignored.filter((k) => k !== key) : [...s.ignored, key] }));
    };
    return (
        <div className="ev">
            <p className="tb-note">
                {chosen ? `Checks ${parts.find((p) => p.id === chosen[0])?.name} against the other components.` : 'Checks every shown component against the others, as placed.'}
            </p>
            <div className="ev-actions">
                <button type="button" disabled={busy} onClick={calculate}>{busy ? 'Calculating…' : 'Calculate'}</button>
            </div>
            {error && <pre className="tb-result error">{error}</pre>}
            {results && (
                <>
                    <div className="ev-title">{shown.filter((r) => r.kind === 'interference').length ? 'Results' : 'No interferences'}</div>
                    <ul className="if-list">
                        {shown.map((r) => {
                            const key = resultKey(r);
                            const off = ignored.includes(key);
                            return (
                                <li key={key} className={`${current === key ? 'on' : ''} ${off ? 'ignored' : ''}`}>
                                    <button type="button" className="if-row" onClick={() => {
                                        useInterference.setState({ current: current === key ? null : key });
                                        select(r.a.partId);
                                    }}>
                                        <span>{r.a.name} and {r.b.name}</span>
                                        <span>{r.kind === 'coincident' ? 'touching' : `${fmt(r.volume)} mm³`}</span>
                                    </button>
                                    <button type="button" className="if-ignore" onClick={() => toggleIgnore(r)}>{off ? 'Un-ignore' : 'Ignore'}</button>
                                </li>
                            );
                        })}
                    </ul>
                    <div className="ev-actions">
                        <span className="ev-small">Ignore all smaller than</span>
                        <input className="if-below" type="number" min={0} step={0.1} value={below} onChange={(e) => setBelow(e.target.value)} />
                        <span className="ev-small">mm³</span>
                        <button type="button" onClick={() => {
                            const limit = Number(below) || 0;
                            useInterference.setState((s) => ({
                                ignored: [...new Set([...s.ignored, ...(s.results ?? []).filter((r) => r.kind === 'interference' && r.volume < limit).map(resultKey)])],
                            }));
                        }}>Ignore</button>
                    </div>
                </>
            )}
        </div>
    );
}

export const interferenceTool: ToolDef = {
    id: 'interference',
    label: 'Interference detection',
    icon: 'interference',
    hint: 'find components that overlap, with the volume of each overlap',
    noApply: true,
    panel: true,
    keepOnSelect: true,
    width: 340,
    fields: () => [
        { key: 'selectedOnly', label: 'Only the selected component', kind: 'check', section: 'Selected components' },
        { key: 'coincidence', label: 'Treat coincidence as interference', kind: 'check', section: 'Options' },
        { key: 'multibody', label: 'Include multibody part interferences', kind: 'check', section: 'Options' },
        { key: 'includeHidden', label: 'Include hidden components', kind: 'check', section: 'Options' },
        { key: 'showIgnored', label: 'Show ignored interferences', kind: 'check', section: 'Options' },
    ],
    defaults: () => ({ selectedOnly: false, coincidence: false, multibody: false, includeHidden: false, showIgnored: false }),
    top: (api) => <InterferencePanel values={api.values} />,
};
