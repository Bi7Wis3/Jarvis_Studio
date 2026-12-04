// Small form pieces for the drawing forms in the left panel, in the property manager's look (PropertyManager.tsx).

import { useState, type ReactNode } from 'react';
import { Icon } from '../icons';

export function PmFrame(props: {
    icon: string; title: string; subtitle: string; onOk?: () => void; onCancel: () => void; okLabel?: string; busy?: boolean;
    okDisabled?: boolean; result?: { text: string; isError: boolean } | null; children: ReactNode;
}) {
    const { icon, title, subtitle, onOk, onCancel, busy, okDisabled, result, children } = props;
    return (
        <div className="pm tb-popup" role="dialog" aria-label={`${subtitle}: ${title}`}>
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    if (onOk && !busy && !okDisabled) onOk();
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        event.stopPropagation();
                        onCancel();
                    }
                }}
            >
                <div className="pm-head">
                    <Icon name={icon} size={18} />
                    <span className="pm-title">
                        <b title={title}>{title}</b>
                        <span>{subtitle}</span>
                    </span>
                </div>
                <div className="pm-actions">
                    {onOk && (
                        <button type="submit" className={`pm-ok ${busy ? 'busy' : ''}`} disabled={busy || okDisabled} title={busy ? 'Working…' : props.okLabel ?? 'OK (Enter)'} aria-label="OK">
                            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                        </button>
                    )}
                    <button type="button" className="pm-cancel" onClick={onCancel} title={onOk ? 'Cancel (Esc)' : 'Close (Esc)'} aria-label="Cancel">
                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                </div>
                {result && <pre className={`tb-result ${result.isError ? 'error' : ''}`}>{result.text}</pre>}
                <div className="pm-body">{children}</div>
            </form>
        </div>
    );
}

export function Section({ title, children, defaultOpen = true }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <section className={`pm-section ${open ? 'open' : ''}`}>
            <button type="button" className="pm-section-head" onClick={() => setOpen(!open)} aria-expanded={open}>
                <span>{title}</span>
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" /></svg>
            </button>
            {open && <div className="pm-section-body">{children}</div>}
        </section>
    );
}

export function Note({ children }: { children: ReactNode }) {
    return <p className="tb-note">{children}</p>;
}

export function TextField({ label, value, onChange, placeholder, multiline }: {
    label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean;
}) {
    return (
        <label className="tb-field">
            <span>{label}</span>
            <span className="tb-input">
                {multiline
                    ? <textarea className="dw-textarea" value={value} placeholder={placeholder} rows={3} onChange={(e) => onChange(e.target.value)} />
                    : <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
            </span>
        </label>
    );
}

export function NumberField({ label, value, onChange, unit, min, max, step }: {
    label: string; value: number; onChange: (v: number) => void; unit?: string; min?: number; max?: number; step?: number;
}) {
    const [text, setText] = useState<string | null>(null);
    return (
        <label className="tb-field">
            <span>{label}</span>
            <span className="tb-input">
                <input
                    type="number"
                    value={text ?? String(value)}
                    min={min}
                    max={max}
                    step={step ?? 'any'}
                    onChange={(e) => {
                        setText(e.target.value);
                        const v = Number(e.target.value);
                        if (e.target.value !== '' && Number.isFinite(v)) onChange(min !== undefined ? Math.max(min, max !== undefined ? Math.min(max, v) : v) : v);
                    }}
                    onBlur={() => setText(null)}
                />
                {unit && <em>{unit}</em>}
            </span>
        </label>
    );
}

export function SelectField<T extends string>({ label, value, options, onChange }: {
    label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
    return (
        <label className="tb-field">
            <span>{label}</span>
            <span className="tb-input">
                <select value={value} onChange={(e) => onChange(e.target.value as T)}>
                    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
            </span>
        </label>
    );
}

export function CheckField({ label, value, onChange, title }: { label: string; value: boolean; onChange: (v: boolean) => void; title?: string }) {
    return (
        <label className="tb-check" title={title}>
            <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
            {label}
        </label>
    );
}

/** A scale a:b as two numbers. */
export function RatioField({ label, value, onChange }: { label: string; value: [number, number]; onChange: (v: [number, number]) => void }) {
    return (
        <label className="tb-field">
            <span>{label}</span>
            <span className="dw-ratio">
                <span className="tb-input"><input type="number" min={0.001} step="any" value={value[0]} onChange={(e) => Number(e.target.value) > 0 && onChange([Number(e.target.value), value[1]])} /></span>
                <b>:</b>
                <span className="tb-input"><input type="number" min={0.001} step="any" value={value[1]} onChange={(e) => Number(e.target.value) > 0 && onChange([value[0], Number(e.target.value)])} /></span>
            </span>
        </label>
    );
}
