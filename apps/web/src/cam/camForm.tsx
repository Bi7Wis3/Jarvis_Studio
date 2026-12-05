// The pieces every CAM form is made of: the PropertyManager-style form, its collapsible sections and its icon tabs.

import { useState, type ReactNode } from 'react';
import { cancelEditing, saveEditing, useJobs } from './camJobs';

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

export function Form({ name, kind, children, tabs }: { name: string; kind: string; children: ReactNode; tabs?: ReactNode }) {
    const message = useJobs((s) => s.message);
    const problem = useJobs((s) => s.problem);
    return (
        <form className="cam-form" onSubmit={(e) => { e.preventDefault(); void saveEditing(); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancelEditing(); } }}>
            <div className="cam-pm-head"><b>{name}</b><span>{kind}</span></div>
            <div className="cam-ok-row">
                <button type="submit" className="cam-ok" title="OK (Enter)" aria-label="OK">✓</button>
                <button type="button" className="cam-cancel" title="Cancel (Esc)" aria-label="Cancel" onClick={cancelEditing}>✗</button>
            </div>
            {tabs}
            <div className="cam-form-body">
                {message?.error && <p className="cam-error">{message.text}</p>}
                {problem && <p className="cam-error">{problem}</p>}
                {children}
            </div>
        </form>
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
