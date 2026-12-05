// The inputs of the tool dialogs. Numbers keep every digit typed.

import { useEffect, useState, type ReactNode } from 'react';

const shown = (v: number, decimals = 7): string => Number.isFinite(v) ? String(Number(v.toFixed(decimals))) : '';

export function NumberField({ label, value, onChange, unit, disabled, onFocus, decimals }: {
    label: string;
    value: number;
    onChange: (v: number) => void;
    unit?: string;
    disabled?: boolean;
    onFocus?: () => void;
    /** Fewer for worked-out values; typed ones keep all their digits. */
    decimals?: number;
}) {
    const places = decimals ?? (disabled ? 3 : 7);
    const [text, setText] = useState(shown(value, places));
    const [typing, setTyping] = useState(false);
    // A value changed from outside (a linked field) shows, but never while this one is being typed in.
    useEffect(() => {
        if (!typing) {
            setText(shown(value, places));
        }
    }, [value, typing, places]);
    return (
        <label className="cam-field">
            <span>{label}</span>
            <span className="cam-input">
                <input inputMode="decimal" value={text} disabled={disabled}
                    onFocus={() => { setTyping(true); onFocus?.(); }}
                    onBlur={() => setTyping(false)}
                    onChange={(e) => {
                        setText(e.target.value);
                        const n = Number(e.target.value.replace(',', '.'));
                        if (e.target.value.trim() && Number.isFinite(n)) {
                            onChange(n);
                        }
                    }} />
                {unit && <em>{unit}</em>}
            </span>
        </label>
    );
}

export function TextField({ label, value, onChange, list }: { label: string; value: string; onChange: (v: string) => void; list?: string[] }) {
    const id = list ? `cam-list-${label.replace(/\W/g, '')}` : undefined;
    return (
        <label className="cam-field">
            <span>{label}</span>
            <span className="cam-input"><input value={value} list={id} onChange={(e) => onChange(e.target.value)} /></span>
            {list && <datalist id={id}>{list.map((v) => <option key={v} value={v} />)}</datalist>}
        </label>
    );
}

export function SelectField({ label, value, onChange, options }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
    options: [string, string][];
}) {
    // A value from an imported file that is not in the list is kept and shown as it is.
    const all = options.some(([v]) => v === value) ? options : [[value, value || '(none)'] as [string, string], ...options];
    return (
        <label className="cam-field">
            <span>{label}</span>
            <span className="cam-input">
                <select value={value} onChange={(e) => onChange(e.target.value)}>
                    {all.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
            </span>
        </label>
    );
}

export function CheckField({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
    return (
        <label className="cam-check">
            <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
            <span>{label}</span>
        </label>
    );
}

export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
    <fieldset className="cam-group">
        <legend>{title}</legend>
        {children}
    </fieldset>
);
