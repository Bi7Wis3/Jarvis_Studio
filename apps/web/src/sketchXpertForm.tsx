// The SketchXpert PropertyManager (SolidWorks: SketchXpert): for an over defined or unsolvable sketch, Diagnose lists
// the solutions (sets of relations and dimensions to delete), steps through them with the result shown as a ghost,
// and Accept applies one; Manual repair lists every item involved, each with Suppressed and Delete.

import { useEffect, useMemo, useState } from 'react';
import type { ToolDef } from './toolDefs';
import { commitGeometry, deleteConstraints, describe, setHighlight, setSuppressed, setTool, useSketcher } from './sketcher';
import { constraintRefs, geometryEntities } from './sketchGeometry';
import { diagnose, sketchProblems, type XpertSolution } from './sketchXpert';
import { freeParts, joinEnds, unjoinedEnds } from './sketchFreedom';
import { solveGeometry, solverReady } from './solver';
import { CURVE_NOUN } from './sketchCurves';
import { RELATION_NAMES, relationName } from './sketchRelationNames';
import { PmSection } from './sketchPm';
import type { NewEntity } from './sketchMath';
import { setSketchToggle, useSketchToggles } from './sketchToggles';
import { watchSketchErrors } from './sketchXpertAuto';

watchSketchErrors();

/** SketchXpert's own option: open by itself when a change over defines the sketch or it cannot be solved. */
function AlwaysOpen() {
    const on = useSketchToggles((t) => t.xpertAutoOpen);
    return (
        <label className="tb-check">
            <input type="checkbox" checked={on} onChange={(e) => setSketchToggle('xpertAutoOpen', e.target.checked)} />
            <span>Always open this dialog when sketch error occurs</span>
        </label>
    );
}

/** A short name of a relation or dimension, for the lists. */
function itemName(g: ReturnType<typeof useSketcher.getState>['geometry'], id: string): string {
    const c = g.constraints.find((k) => k.id === id);
    if (!c) {
        return id;
    }
    const value = describe(g, id);
    return 'value' in c ? `${RELATION_NAMES[c.kind]} ${value}` : relationName(c, useSketcher.getState().context);
}

/** Shows a solution: the sketch as it would solve, as a ghost, and lights up what the removed items held. */
function preview(g: ReturnType<typeof useSketcher.getState>['geometry'], solution: XpertSolution | null): void {
    if (!solution) {
        useSketcher.setState({ editPreview: [] });
        setHighlight([]);
        return;
    }
    useSketcher.setState({ editPreview: geometryEntities(solution.geometry) as NewEntity[] });
    setHighlight([...new Set(solution.remove.flatMap((id) => {
        const c = g.constraints.find((k) => k.id === id);
        return c ? constraintRefs(c) : [];
    }))]);
}

const dofText = (n: number) => `${n} degree${n === 1 ? '' : 's'} of freedom`;

/** What can still move: each free part of the sketch (point at it to light it up, click to select it), and loose ends. */
function StillFree() {
    const g = useSketcher((s) => s.geometry);
    const dof = useMemo(() => (solverReady() ? solveGeometry(g).dof : -1), [g]);
    const parts = useMemo(() => freeParts(g), [g]);
    const ends = useMemo(() => unjoinedEnds(g), [g]);
    useEffect(() => () => setHighlight([]), []);
    if (dof <= 0) {
        return <p className="tb-note">{dof === 0 ? 'The sketch is fully defined.' : 'The sketch could not be worked out.'}</p>;
    }
    const nameOf = (part: { curves: string[]; points: string[]; constraints: string[] }) => {
        const n = part.curves.length;
        const kind = n === 1 ? g.curves.find((c) => c.id === part.curves[0])?.kind : undefined;
        const what = kind ? CURVE_NOUN[kind] : n ? `${n} connected curves` : 'point';
        return `${what[0].toUpperCase()}${what.slice(1)}${part.constraints.length ? '' : ', nothing holds it'}`;
    };
    return (
        <PmSection title="Under defined">
            <p className="tb-note">
                {dofText(dof)} left: that many directions and sizes nothing fixes yet (a loose point has 2, a loose line 4). This is
                no error; the sketch can be used as it is.
            </p>
            {ends.length > 0 && (
                <>
                    <p className="tb-note">
                        {ends.length === 1 ? 'In 1 place two curve ends lie' : `In ${ends.length} places curve ends lie`} on each other without being joined.
                    </p>
                    <div className="sk-list-actions">
                        <button
                            type="button"
                            className="sk-small"
                            onMouseEnter={() => setHighlight(ends.flat())}
                            onMouseLeave={() => setHighlight([])}
                            onClick={() => {
                                const r = joinEnds(g);
                                setHighlight([]);
                                if (!r.joined) {
                                    useSketcher.setState({ message: 'Joining these ends would over define the sketch.' });
                                } else if (commitGeometry(r.g)) {
                                    useSketcher.setState({ message: `Joined the ends in ${r.joined} place${r.joined === 1 ? '' : 's'}.` });
                                }
                            }}
                        >
                            Join ends
                        </button>
                    </div>
                </>
            )}
            <div className="sk-list">
                {parts?.map((part) => {
                    const ids = part.curves.length ? part.curves : part.points;
                    return (
                        <button
                            key={ids[0]}
                            type="button"
                            className="sk-row"
                            title="Click to select it"
                            onMouseEnter={() => setHighlight(ids)}
                            onMouseLeave={() => setHighlight([])}
                            onClick={() => {
                                setTool('select');
                                useSketcher.setState({ selection: ids.map((id) => ({ type: part.curves.length ? 'curve' as const : 'point' as const, id })) });
                            }}
                        >
                            <span className="sk-row-text"><b>{nameOf(part)}</b><small>{part.dof} DOF</small></span>
                        </button>
                    );
                })}
            </div>
        </PmSection>
    );
}

/** Accept: deletes what the solution names, and says what the sketch is then. */
function accept(g: ReturnType<typeof useSketcher.getState>['geometry'], solution: XpertSolution): void {
    const names = solution.remove.map((id) => itemName(g, id)).join(', ');
    preview(g, null);
    deleteConstraints(solution.remove);
    const s = useSketcher.getState();
    if (sketchProblems(s.geometry).ok) {
        useSketcher.setState({
            message: `Deleted ${names}. No longer over defined; ${s.dof > 0 ? `${dofText(s.dof)} left, listed in SketchXpert` : 'fully defined'}.`,
        });
    }
}

function SketchXpert() {
    const g = useSketcher((s) => s.geometry);
    const tool = useSketcher((s) => s.tool);
    const [mode, setMode] = useState<'message' | 'diagnose' | 'manual'>('message');
    const [results, setResults] = useState<XpertSolution[]>([]);
    const [at, setAt] = useState(0);
    const problems = useMemo(() => sketchProblems(g), [g]);
    useEffect(() => () => preview(g, null), []);
    useEffect(() => {
        // The sketch changed (a solution accepted, an item deleted): start over from the message.
        setResults([]);
        setMode((m) => (m === 'diagnose' ? 'message' : m));
        preview(g, null);
    }, [g]);
    const shown = results[at] ?? null;
    useEffect(() => {
        if (mode === 'diagnose') {
            preview(g, shown);
        }
    }, [mode, shown, tool]);
    if (problems.ok) {
        return (
            <>
                <p className="tb-note">The sketch solves and is not over defined.</p>
                <StillFree />
                <AlwaysOpen />
            </>
        );
    }
    return (
        <>
            <PmSection title="Message">
                <p className="tb-note">
                    {problems.involved.length
                        ? 'Part of the sketch is held more than once, or by relations that cannot all be true. Other parts can be under defined at the same time.'
                        : 'The sketch cannot be solved as it is.'}
                </p>
                <div className="sk-list-actions">
                    <button
                        type="button"
                        className="sk-small"
                        onClick={() => {
                            setTool('select');
                            setResults(diagnose(g));
                            setAt(0);
                            setMode('diagnose');
                        }}
                    >
                        Diagnose
                    </button>
                    <button type="button" className="sk-small" onClick={() => setMode('manual')}>Manual repair</button>
                </div>
                <AlwaysOpen />
            </PmSection>
            {mode === 'diagnose' && (
                <PmSection title="Results">
                    {!results.length && <p className="tb-note">No solution found; use Manual repair.</p>}
                    {shown && (
                        <>
                            <div className="sk-list-actions">
                                <button type="button" className="sk-small" disabled={at === 0} onClick={() => setAt(at - 1)} aria-label="Previous solution">‹</button>
                                <span className="tb-note">Solution {at + 1} of {results.length}</span>
                                <button type="button" className="sk-small" disabled={at >= results.length - 1} onClick={() => setAt(at + 1)} aria-label="Next solution">›</button>
                            </div>
                            <p className="tb-note">Deletes: <b>{shown.remove.map((id) => itemName(g, id)).join(', ')}</b>. The dashed curves show the sketch as it then solves.</p>
                            <div className="sk-list-actions">
                                <button
                                    type="button"
                                    className="sk-small"
                                    onClick={() => accept(g, shown)}
                                >
                                    Accept
                                </button>
                            </div>
                        </>
                    )}
                </PmSection>
            )}
            {mode === 'manual' && (
                <PmSection title="Conflicting relations and dimensions">
                    <div className="sk-list">
                        {problems.involved.map((id) => {
                            const c = g.constraints.find((k) => k.id === id);
                            return c && (
                                <div key={id} className="sk-row" onMouseEnter={() => setHighlight(constraintRefs(c))} onMouseLeave={() => setHighlight([])}>
                                    <span className="sk-row-text"><b>{itemName(g, id)}</b></span>
                                    <label className="sk-row-check" title="Suppressed: kept, but not solved">
                                        <input type="checkbox" checked={!!c.suppressed} onChange={(e) => setSuppressed([id], e.target.checked)} aria-label="Suppressed" />
                                        <span>Supp.</span>
                                    </label>
                                    <button type="button" className="sk-row-x" title="Delete" aria-label={`Delete ${itemName(g, id)}`} onClick={() => deleteConstraints([id])}>×</button>
                                </div>
                            );
                        })}
                    </div>
                    <div className="sk-list-actions">
                        <button type="button" className="sk-small danger" onClick={() => deleteConstraints(problems.involved)}>Delete all</button>
                    </div>
                </PmSection>
            )}
        </>
    );
}

export const sketchXpertTool: ToolDef = {
    id: 'sk-sketchxpert',
    label: 'SketchXpert',
    icon: 'sketchxpert',
    hint: 'find what over defines the sketch and repair it, or see what is still free',
    noApply: true,
    panel: true,
    width: 320,
    top: () => <SketchXpert />,
};
