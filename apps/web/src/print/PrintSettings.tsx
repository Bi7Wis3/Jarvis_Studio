// Per-print settings beyond the four typed ones (PrintJob.overrides.more): the support choices people reach for
// first, shown under Supports, and any other print or filament setting added by name. Each row shows the profile's
// value until it is set here; × takes it away again. Every change is one step of Undo.

import { useState } from 'react';
import { TYPED_OVERRIDE_KEYS, type PrintJob, type PrintProfileKind } from '@jarvis/core/print';
import { findOptions, labelOf, profileValue, SUPPORT_QUICK } from './optionModel';
import { useOptions, valuesKey } from './optionsState';
import { OptionRow } from './ProfileEditor';
import type { PrintJobChange } from './printState';

type Change = (c: PrintJobChange) => void;

/** A per-print setting as a change: its value, or null to go back to the profile's. */
const moreChange = (key: string, value: string | null): PrintJobChange => ({ overrides: { more: { [key]: value } } });

function useProfileValue(job: PrintJob) {
    const answer = useOptions((s) => s.answer);
    const values = useOptions((s) => s.values);
    return (key: string): string | undefined => {
        const option = answer?.options.find((o) => o.key === key);
        const kind: PrintProfileKind = answer?.kindOf[key] === 'filament' ? 'filament' : 'process';
        const saved = values[valuesKey(kind, job[kind])];
        return option ? saved ? profileValue(option, saved) : option.default : undefined;
    };
}

function Rows({ job, keys, labels, change }: { job: PrintJob; keys: string[]; labels: (key: string) => string; change: Change }) {
    const byKey = useOptions((s) => s.byKey);
    const [focused, setFocused] = useState<string | null>(null);
    const profileOf = useProfileValue(job);
    const more = job.overrides.more ?? {};
    return (
        <>
            {keys.map((key) => {
                const option = byKey.get(key);
                if (!option) {
                    return null;
                }
                const own = more[key];
                const profile = profileOf(key);
                return (
                    <OptionRow key={key} option={option} label={labels(key)} value={own ?? profile ?? option.default} placeholder={profile} perPrint
                        focused={focused === key} onFocus={() => setFocused(key)} onBlur={() => setFocused((f) => (f === key ? null : f))}
                        onChange={(v) => change(moreChange(key, v))}
                        onRemove={own !== undefined ? () => change(moreChange(key, null)) : undefined} />
                );
            })}
        </>
    );
}

/** The support choices shown while supports are on. */
export function SupportChoices({ job, change }: { job: PrintJob; change: Change }) {
    const labels = new Map(SUPPORT_QUICK);
    return (
        <div className="po-sub" role="group" aria-label="Support choices">
            <Rows job={job} keys={SUPPORT_QUICK.map(([k]) => k)} labels={(k) => labels.get(k) ?? k} change={change} />
        </div>
    );
}

/** The other settings set for this print, and a search to add one. */
export function MoreSettings({ job, change, shownElsewhere }: { job: PrintJob; change: Change; shownElsewhere: string[] }) {
    const answer = useOptions((s) => s.answer);
    const error = useOptions((s) => s.error);
    const [query, setQuery] = useState('');
    const profileOf = useProfileValue(job);
    if (!answer) {
        return error ? <p className="tb-note">Other settings cannot be added: {error}</p> : null;
    }
    const more = job.overrides.more ?? {};
    const keys = Object.keys(more).filter((k) => !shownElsewhere.includes(k));
    const found = findOptions([...answer.layout.process, ...answer.layout.filament], query, 40)
        .filter((r) => !(r.key in more) && !TYPED_OVERRIDE_KEYS[r.key] && !shownElsewhere.includes(r.key));
    return (
        <>
            {keys.length > 0 && <Rows job={job} keys={keys} labels={(k) => labelOf(answer.layout, k)} change={change} />}
            <div className="po-add">
                <input type="search" placeholder="Add an option: type its name" aria-label="Add an option" value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                            e.stopPropagation();
                            setQuery('');
                        }
                    }} />
                {query.trim() && (
                    <ul className="po-found" aria-label="Settings found">
                        {found.length ? found.map((r) => (
                            <li key={r.key}>
                                <button type="button" title={r.key} onClick={() => {
                                    const value = profileOf(r.key);
                                    if (value !== undefined) {
                                        change(moreChange(r.key, value));
                                    }
                                    setQuery('');
                                }}>
                                    <span>{r.label}</span><em>{answer.kindOf[r.key] === 'filament' ? 'Filament' : 'Print'} › {r.page}</em>
                                </button>
                            </li>
                        )) : <li className="tb-note">No print or filament setting has that in its name.</li>}
                    </ul>
                )}
            </div>
        </>
    );
}
