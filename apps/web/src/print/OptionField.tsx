// The control of one slicer setting, chosen by its type: a tick box, a number with its unit (any number of decimals,
// no stepping), a percentage, a number or percentage, a list of choices, a line of text, a monospaced g-code box, the
// bed as size and origin. A per-extruder list is edited by its first value. Values come and go in .ini form.

import { useEffect, useState } from 'react';
import { iniToText, textToIni, WHOLE_LISTS, type OptionItemType, type PrintOption } from '@jarvis/core/print';
import { bedShape, firstItem, otherItems, rectBed, withFirst } from './optionModel';

/** A line of text kept as typed until Enter or leaving it; Escape puts back the value. */
function TypedText({ value, onCommit, label, unit, placeholder, numeric, suggestions }: {
    value: string;
    onCommit: (text: string) => void;
    label: string;
    unit?: string;
    placeholder?: string;
    numeric?: boolean;
    /** Values offered while typing (any other is taken too). */
    suggestions?: string[];
}) {
    const [text, setText] = useState(value);
    const [typing, setTyping] = useState(false);
    useEffect(() => {
        if (!typing) {
            setText(value);
        }
    }, [value, typing]);
    const commit = () => {
        setTyping(false);
        if (text !== value) {
            onCommit(text);
        }
    };
    return (
        <span className="cam-input">
            <input list={suggestions ? `po-list-${label.replace(/\W/g, '')}` : undefined} aria-label={label} value={text} placeholder={placeholder} inputMode={numeric ? 'decimal' : undefined} spellCheck={false}
                onFocus={() => setTyping(true)}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setText(value);
                        setTyping(false);
                    }
                }} />
            <em>{unit}</em>
            {suggestions && <datalist id={`po-list-${label.replace(/\W/g, '')}`}>{suggestions.map((v) => <option key={v} value={v} />)}</datalist>}
        </span>
    );
}

/** A g-code box: line breaks as they are, written back with the slicer's \n. */
function GcodeBox({ value, onCommit, label, placeholder }: { value: string; onCommit: (ini: string) => void; label: string; placeholder?: string }) {
    const shown = iniToText(value);
    const [text, setText] = useState(shown);
    const [typing, setTyping] = useState(false);
    useEffect(() => {
        if (!typing) {
            setText(shown);
        }
    }, [shown, typing]);
    const lines = Math.min(14, Math.max(3, text.split('\n').length + 1));
    return (
        <textarea className="po-gcode" aria-label={label} value={text} rows={lines} spellCheck={false} wrap="off"
            placeholder={placeholder === undefined ? undefined : iniToText(placeholder)}
            onFocus={() => setTyping(true)}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
                setTyping(false);
                if (text !== shown) {
                    onCommit(textToIni(text));
                }
            }}
            onKeyDown={(e) => {
                // Enter is a new line here, not OK.
                if (e.key === 'Enter') {
                    e.stopPropagation();
                } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setText(shown);
                    setTyping(false);
                }
            }} />
    );
}

const numberText = (text: string) => text.trim().replace(',', '.');

/** One value of a given type. */
function ItemControl({ type, option, value, onCommit, label, placeholder }: {
    type: OptionItemType;
    option: PrintOption;
    value: string;
    onCommit: (v: string) => void;
    label: string;
    placeholder?: string;
}) {
    switch (type) {
        case 'bool':
            return (
                <span className="po-tick">
                    <input type="checkbox" aria-label={label} checked={value.trim() === '1'} onChange={(e) => onCommit(e.target.checked ? '1' : '0')} />
                </span>
            );
        case 'enum': {
            const choices = option.choices ?? [];
            const all = choices.includes(value) ? choices : [value, ...choices];
            return (
                <span className="cam-input">
                    <select aria-label={label} value={value} onChange={(e) => onCommit(e.target.value)}>
                        {all.map((c) => <option key={c} value={c}>{c || '(none)'}</option>)}
                    </select>
                </span>
            );
        }
        case 'int':
        case 'float':
            return <TypedText label={label} value={value} numeric unit={option.unit} placeholder={placeholder} onCommit={(t) => onCommit(numberText(t))} />;
        case 'percent':
            return (
                <TypedText label={label} value={value.replace(/%$/, '')} numeric unit="%" placeholder={placeholder?.replace(/%$/, '')}
                    onCommit={(t) => onCommit(numberText(t).replace(/%$/, '') + '%')} />
            );
        case 'floatOrPercent':
            return (
                <TypedText label={label} value={value} numeric unit={`${option.unit.replace(/ or %$/, '') || 'mm'} or %`} placeholder={placeholder}
                    onCommit={(t) => onCommit(numberText(t).replace(/\s+%$/, '%'))} />
            );
        case 'text':
            return <GcodeBox label={label} value={value} placeholder={placeholder} onCommit={onCommit} />;
        default:
            if (/_colour$/.test(option.key)) {
                return <ColourControl label={label} value={value} onCommit={onCommit} />;
            }
            return <TypedText label={label} value={value} unit={option.unit} placeholder={placeholder} onCommit={onCommit} suggestions={option.choices} />;
    }
}

/** A colour as a swatch to pick from and its #RRGGBB text. */
function ColourControl({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }) {
    const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000';
    return (
        <span className="cam-input po-colour">
            <input type="color" aria-label={`${label}, picked`} value={hex} onChange={(e) => onCommit(e.target.value.toUpperCase())} />
            <TypedText label={label} value={value} onCommit={onCommit} />
        </span>
    );
}

/** The bed as width, depth and origin when it is a rectangle; its corner list otherwise. */
function BedControl({ option, value, onChange, label }: { option: PrintOption; value: string; onChange: (v: string) => void; label: string }) {
    const bed = rectBed(value);
    if (!bed) {
        return <TypedText label={label} value={value} onCommit={onChange} />;
    }
    const put = (i: 0 | 1, what: 'size' | 'origin', text: string) => {
        const n = Number(numberText(text));
        if (!Number.isFinite(n)) {
            return;
        }
        const next = { size: [...bed.size] as [number, number], origin: [...bed.origin] as [number, number] };
        next[what][i] = n;
        onChange(bedShape(next));
    };
    const num = (v: number) => String(Number(v.toFixed(6)));
    return (
        <div className="po-bed" title={option.help}>
            <span>Size X</span><TypedText label="Bed size X" numeric unit="mm" value={num(bed.size[0])} onCommit={(t) => put(0, 'size', t)} />
            <span>Size Y</span><TypedText label="Bed size Y" numeric unit="mm" value={num(bed.size[1])} onCommit={(t) => put(1, 'size', t)} />
            <span>Origin X</span><TypedText label="Bed origin X" numeric unit="mm" value={num(bed.origin[0])} onCommit={(t) => put(0, 'origin', t)} />
            <span>Origin Y</span><TypedText label="Bed origin Y" numeric unit="mm" value={num(bed.origin[1])} onCommit={(t) => put(1, 'origin', t)} />
        </div>
    );
}

/** Whether a control takes the panel's whole width (under its label) rather than the right half of the row. */
export const wideControl = (option: PrintOption): boolean =>
    option.type === 'text' || option.type === 'points' || (option.type === 'list' && option.item === 'text');

/**
 * The control of a setting. `placeholder`: the value it has when not set here (the profile's, for a per-print setting).
 * `nilValue`: what a filament override starts from when ticked on (the printer's value).
 */
export function OptionField({ option, value, onChange, label, placeholder, nilValue }: {
    option: PrintOption;
    value: string;
    onChange: (v: string) => void;
    label: string;
    placeholder?: string;
    nilValue?: string;
}) {
    if (option.type === 'points') {
        return <BedControl option={option} value={value} onChange={onChange} label={label} />;
    }
    if (WHOLE_LISTS.has(option.key)) {
        return <TypedText label={label} value={value} placeholder={placeholder} onCommit={(t) => onChange(t.trim())} />;
    }
    const item = option.type === 'list' ? option.item ?? 'string' : option.type;
    if (option.nullable) {
        const unset = value.trim() === 'nil' || firstItem(option, value).trim() === 'nil';
        return (
            <span className="po-nullable">
                <input type="checkbox" aria-label={`Set ${label} here`} title={nilValue !== undefined ? 'Set here, in place of the printer\'s value' : 'Set here'}
                    checked={!unset} onChange={(e) => onChange(e.target.checked ? nilValue ?? '0' : 'nil')} />
                {unset ? <em className="po-from">{nilValue !== undefined ? `Printer's value: ${nilValue}` : 'Not set'}</em> : (
                    <ItemControl type={item} option={option} label={label} value={firstItem(option, value)}
                        onCommit={(v) => onChange(withFirst(option, value, v))} />
                )}
            </span>
        );
    }
    const others = otherItems(option, value);
    return (
        <>
            <ItemControl type={item} option={option} label={label} value={firstItem(option, value)} placeholder={placeholder === undefined ? undefined : firstItem(option, placeholder)}
                onCommit={(v) => onChange(withFirst(option, value, v))} />
            {others.length > 0 && <em className="po-others" title="The other values of this list (other extruders or the stealth mode) stay as they are">also {others.join(', ')}</em>}
        </>
    );
}
