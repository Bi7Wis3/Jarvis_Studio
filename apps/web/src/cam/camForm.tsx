// The pieces every CAM form is made of: the PropertyManager-style form, its collapsible sections and its icon tabs.

import { useEffect, useState, type ReactNode } from 'react';
import { workOffsetProblem, type CamOperation } from '@jarvis/core/cam';
import { cancelEditing, saveEditing, useJobs, type Editing } from './camJobs';

/** `soon`: a section of the reference form that is not built yet: shown in its place, greyed, and it cannot be turned on. */
export function Section({ title, tick, onTick, soon, children }: { title: string; tick?: boolean; onTick?: (on: boolean) => void; soon?: boolean; children?: ReactNode }) {
    const [open, setOpen] = useState(!soon);
    if (soon) {
        return (
            <section className="cam-section cam-soon" title="Not built yet">
                <div className="cam-sec-head">
                    <input type="checkbox" aria-label={title} checked={false} disabled readOnly />
                    <button type="button" disabled>{title}<i>▾</i></button>
                </div>
            </section>
        );
    }
    return (
        <section className="cam-section">
            <div className="cam-sec-head">
                {onTick && <input type="checkbox" aria-label={title} checked={tick} onChange={(e) => onTick(e.target.checked)} />}
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{title}<i>{open ? '▴' : '▾'}</i></button>
            </div>
            {open && <fieldset disabled={onTick ? !tick : false}>{children}</fieldset>}
        </section>
    );
}

/** The operation the server is working out the toolpath of, asked for every second while `on`. */
function usePlanningStep(on: boolean): string | null {
    const [step, setStep] = useState<string | null>(null);
    useEffect(() => {
        setStep(null);
        if (!on) {
            return;
        }
        let live = true;
        const ask = async () => {
            try {
                const now = await (await fetch('/api/cam/planning')).json() as { name?: string; index?: number; count?: number };
                if (live) {
                    setStep(now.name ? now.count && now.count > 1 && now.index !== undefined ? `${now.name} (${now.index + 1} of ${now.count})` : now.name : null);
                }
            } catch {
                // The line stays as it is.
            }
        };
        const timer = setInterval(() => void ask(), 1000);
        return () => {
            live = false;
            clearInterval(timer);
        };
    }, [on]);
    return step;
}

/** A quiet line for as long as the server is working for the panel: planning toolpaths, saving, posting. */
export function Busy() {
    const planning = useJobs((s) => s.planning);
    const saving = useJobs((s) => s.saving);
    const posting = useJobs((s) => s.posting);
    const step = usePlanningStep(planning && !posting && !saving);
    const text = posting ? 'Making the NC program…' : saving ? planning ? 'Saving once the toolpaths being worked out are done…' : 'Saving…'
        : planning ? step ? `Working out toolpaths: ${step}…` : 'Working out toolpaths…' : null;
    return text ? <p className="cam-busy" role="status"><i aria-hidden="true" />{text}</p> : null;
}

export function Form({ name, kind, children, tabs }: { name: string; kind: string; children: ReactNode; tabs?: ReactNode }) {
    const message = useJobs((s) => s.message);
    const problem = useJobs((s) => s.problem);
    const editing = useJobs((s) => s.editing);
    const saving = useJobs((s) => s.saving);
    // What the toolpath of the operation in the form warns of (the job's own warnings are in the tree's place).
    const warnings = useJobs((s) => editing?.kind === 'operation' ? s.preview?.operations.find((o) => o.id === editing.operationId)?.path?.warnings : undefined);
    // Why OK or the preview was refused, each once: a work offset's problem stands beside its field instead.
    const beside = editing?.kind === 'job' ? workOffsetProblem(editing.job) : null;
    const errors = [...new Set([message?.error ? message.text : null, problem])].filter((t): t is string => !!t && t !== beside);
    // A protected operation's settings stay as they are; its name and notes can still change.
    const locked = editing?.kind === 'operation' && !!editing.operation?.protected;
    const notes = editing && (editing.kind === 'job' || editing.operation) ? <NotesSection editing={editing} /> : null;
    return (
        <form className="cam-form" onSubmit={(e) => { e.preventDefault(); void saveEditing(); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancelEditing(); } }}>
            <div className="cam-pm-head"><b>{name}</b><span>{kind}</span></div>
            <div className="cam-ok-row">
                <button type="submit" className="cam-ok" title="OK (Enter)" aria-label="OK" disabled={saving}>✓</button>
                <button type="button" className="cam-cancel" title="Cancel (Esc)" aria-label="Cancel" onClick={cancelEditing}>✗</button>
            </div>
            {tabs}
            <div className="cam-form-body">
                <Busy />
                {errors.map((text) => <p key={text} className="cam-error">{text}</p>)}
                {warnings?.map((w) => <p key={w} className="cam-warning">{w}</p>)}
                {locked && <p className="tb-note">Protected: the toolpath is kept as it is. Unprotect it (right-click it in the tree) to change its settings.</p>}
                {editing?.notes && notes}
                {locked ? <fieldset className="cam-locked" disabled>{children}</fieldset> : children}
                {!editing?.notes && notes}
            </div>
        </form>
    );
}

/** The notes of the job or operation in the form: kept with it and written as comments in the program. */
function NotesSection({ editing }: { editing: Editing }) {
    const text = editing.kind === 'job' ? editing.job.notes ?? '' : editing.operation?.notes ?? '';
    const put = (notes: string) => useJobs.setState({
        editing: editing.kind === 'job' ? { ...editing, job: { ...editing.job, notes } } : { ...editing, operation: { ...editing.operation!, notes } as CamOperation },
    });
    return (
        <Section title="Notes">
            <label className="cam-field cam-notes">
                <textarea value={text} rows={4} maxLength={4000} autoFocus={editing.notes} aria-label="Notes"
                    onChange={(e) => put(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); } }} />
            </label>
            <p className="tb-note">Written as comments {editing.kind === 'job' ? 'at the top of the program' : 'under the operation\'s name in the program'}.</p>
        </Section>
    );
}

export const TABS = [
    ['tool', 'Tool', <path d="M9 3h6v10l-2 4h-2l-2-4zM9 7l6 3" />],
    ['geometry', 'Geometry', <path d="M4 9l8-4 8 4-8 4zM4 9v6l8 4 8-4V9M12 13v6" />],
    ['heights', 'Heights', <path d="M4 8l8-4 8 4-8 4zM4 13l8 4 8-4M4 17l8 4 8-4" />],
    ['passes', 'Passes', <path d="M4 7h16M4 12h10M4 17h13" />],
    ['linking', 'Linking', <path d="M4 4v9q0 5 5 5h11M16 14l4 4-4 4" />],
] as const;


export const COOLANTS: [string, string][] = ['disabled', 'flood', 'mist', 'through tool', 'air', 'air through tool', 'suction', 'flood and mist', 'flood and through tool']
    .map((c) => [c, c[0].toUpperCase() + c.slice(1)]);
