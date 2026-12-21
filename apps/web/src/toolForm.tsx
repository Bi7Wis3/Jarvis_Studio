// The form behind a tool: its values, apply and result, shared by the floating popup and the property manager.

import { useEffect, useMemo, useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { equationValueText, evaluateEquation, isEquation } from '@jarvis/core/equations';
import { equationErrorsText, resolveValues, withoutEquationKeys, type ResolvedValues } from './formEquations';
import { formShownText, stepText } from './numberText';
import { withSavedDefaults } from './options';
import { fetchPreview, LatestOnly, toPreview, type PreviewResponse, type ToolCall } from './preview';
import { useRegionPick } from './regionPick';
import { captureToolCalls, clearPreview, setPreview, useStudio } from './state';
import { keepStepEquations, preloadEditors, savedEquationsLater, withSavedEquations } from './stepEquations';
import type { Ctx, Field, PopupApi, Result, ToolDef, Values } from './toolDefs';
import { clearToolSession, publishToolSession, toolPreset } from './toolSession';
import { PickList, PositionTarget, usePickBoxes } from './PickList';
import { currentVariableValues, useVariableValues } from './variables';

/**
 * How long a form waits after a change before it asks for a preview: next to nothing while the answers come quickly
 * (a value dragged or typed follows at once), longer once an answer took a while, so that the first digit of a
 * number being typed does not start a build that holds up the number meant.
 */
const QUICK_PREVIEW_DELAY_MS = 20;
const SLOW_PREVIEW_DELAY_MS = 250;
const SLOW_PREVIEW_MS = 200;

/** The wait before the next preview, given how long the last answer took (null: none yet). */
export function previewDelay(lastAnswerMs: number | null): number {
    return lastAnswerMs !== null && lastAnswerMs > SLOW_PREVIEW_MS ? SLOW_PREVIEW_DELAY_MS : QUICK_PREVIEW_DELAY_MS;
}

/**
 * Live preview of a tool with `preview` set: after the values (or picked regions, or the project) change, the
 * calls its apply would make are captured instead of sent and shown in the 3D view as they would turn out.
 * Returns the reason the latest preview failed, if it did. The preview is cleared when the form closes.
 */
function useToolPreview(tool: ToolDef, ctx: Ctx, resolved: ResolvedValues, enabled: boolean, busy: boolean) {
    const values = resolved.values;
    const broken = Object.keys(resolved.errors).length > 0;
    const picks = useRegionPick((s) => s.picked);
    const [note, setNote] = useState<string | null>(null);
    const [said, setSaid] = useState<string | null>(null);
    const latest = useRef({ values, ctx, broken });
    latest.current = { values, ctx, broken };
    const queue = useRef<LatestOnly<ToolCall[], PreviewResponse> | null>(null);
    const sent = useRef<{ calls: string; project: Ctx['project'] } | null>(null);
    const lastAnswerMs = useRef<number | null>(null);

    useEffect(() => {
        if (!enabled) {
            return;
        }
        let shown = false;
        const timed = async (calls: ToolCall[]): Promise<PreviewResponse> => {
            const started = performance.now();
            try {
                return await fetchPreview(calls);
            } finally {
                lastAnswerMs.current = performance.now() - started;
            }
        };
        const q = new LatestOnly<ToolCall[], PreviewResponse>(timed, (response) => {
            const failure = response.error ?? Object.values(response.errors)[0] ?? null;
            setNote(failure);
            setSaid(Object.values(response.notes ?? {}).flat().join(' ') || null);
            if (response.error) {
                // The calls themselves failed: the committed model stays in view.
                clearPreview();
            } else {
                setPreview(toPreview(response));
            }
            shown = true;
        }, (error) => {
            setNote(error instanceof Error ? error.message : String(error));
            setSaid(null);
        });
        queue.current = q;
        return () => {
            q.close();
            queue.current = null;
            sent.current = null;
            if (shown) {
                clearPreview();
            }
        };
    }, [enabled]);

    useEffect(() => {
        if (!enabled || busy) {
            return;
        }
        const timer = setTimeout(() => {
            const { values: v, ctx: c, broken: b } = latest.current;
            let calls: ToolCall[] = [];
            try {
                if (b) {
                    // An equation that cannot be worked out: nothing new to show.
                    calls = [];
                } else if (tool.previewCalls) {
                    calls = tool.previewCalls(v, c);
                } else {
                    const captured = captureToolCalls(() => tool.apply!(v, c));
                    calls = captured.calls;
                    void Promise.resolve(captured.result).catch(() => undefined);
                }
            } catch {
                calls = [];
            }
            if (calls.length === 0) {
                // Invalid input: no new preview, and none still on its way.
                queue.current?.cancel();
                sent.current = null;
                return;
            }
            const key = JSON.stringify(calls);
            if (sent.current?.calls === key && sent.current.project === c.project) {
                return;
            }
            sent.current = { calls: key, project: c.project };
            queue.current?.push(calls);
        }, previewDelay(lastAnswerMs.current));
        return () => clearTimeout(timer);
    }, [enabled, busy, values, picks, ctx.part, ctx.project, ctx.edit?.feature]);

    /** Drops previews still to come, e.g. when the real call is sent. */
    const hold = () => {
        queue.current?.cancel();
        sent.current = null;
    };
    return { note, said, hold };
}

/**
 * Publishes the open form to the tool session store (for the 3D drag handles) and clears it on close. The
 * session's setter applies a patch key by key through the tool's onChange, as typing each value would.
 */
function useToolSessionPublish(tool: ToolDef, ctx: Ctx, values: Values, resolved: Values, setValues: (v: Values) => void,
    resolve: (v: Values) => Values) {
    const [owner] = useState(() => Symbol(tool.id));
    const latest = useRef({ values, ctx });
    latest.current = { values, ctx };
    const [set] = useState(() => (patch: Values) => {
        let next = latest.current.values;
        // A drag handle does not replace an equation: the field keeps it.
        for (const [key, value] of Object.entries(withoutEquationKeys(next, patch))) {
            next = { ...next, [key]: value };
            next = { ...next, ...withoutEquationKeys(next, tool.onChange?.(key, resolve(next), latest.current.ctx)) };
        }
        // Several patches can arrive before React renders: each builds on the last.
        latest.current = { ...latest.current, values: next };
        setValues(next);
    });
    // Code outside the form reads numbers: it gets the equations worked out.
    useEffect(() => {
        publishToolSession(owner, { toolId: tool.id, values: resolved, ctx, set });
    }, [resolved, ctx, tool.id]);
    useEffect(() => () => clearToolSession(owner), []);
}

export function useToolForm(tool: ToolDef, ctx: Ctx, onClose: () => void) {
    // A new form starts from the tool's defaults with the saved ones (Options > Defaults) over them; an edit from the step.
    // An edit also shows the equations kept with the step (stepEquations.ts).
    const [opening] = useState(() => {
        const base = tool.defaults?.(ctx) ?? {};
        return { base, values: ctx.edit ? withSavedEquations(tool, ctx, base) : null };
    });
    const [values, setValues] = useState<Values>(() => {
        return ctx.edit ? opening.values ?? opening.base : { ...withSavedDefaults(tool.id, opening.base), ...toolPreset(tool.id) };
    });
    const [result, setResult] = useState<Result | null>(null);
    const [equationNote, setEquationNote] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const form = useRef<HTMLFormElement>(null);
    const missingPart = !!tool.needsPart && !ctx.part;
    const allFields = missingPart ? [] : tool.fields?.(ctx) ?? [];
    const fields = allFields.filter((f) => !f.show || f.show(values));
    // What the tool's code gets: the values with their equations worked out.
    const variables = useVariableValues();
    const resolved = useMemo(() => resolveValues(allFields, values, variables), [values, variables, ctx.part, ctx.project, ctx.edit?.feature]);
    const resolve = (v: Values): Values => resolveValues(tool.fields?.(ctx) ?? [], v, currentVariableValues()).values;
    // The preview stays in view until the form closes after OK, by when the real state has arrived (the server
    // sends the new project and mesh keys before the tool's answer), so the view never falls back to the old model.
    const preview = useToolPreview(tool, ctx, resolved, !!(tool.preview || tool.previewCalls) && !!tool.apply && !missingPart, busy);

    useEffect(() => {
        form.current?.querySelector<HTMLElement>('input:not([type=checkbox]):not([type=color]), select, .tb-apply, .pm-ok')?.focus();
        preloadEditors();
        if (ctx.edit && !opening.values) {
            // The tool list was still loading as the form opened: the equations follow, over values not yet changed.
            void savedEquationsLater(tool, ctx).then((saved) => {
                if (saved) {
                    setValues((v) => ({
                        ...v, ...Object.fromEntries(Object.entries(saved).filter(([key]) => key in v && v[key] === opening.base[key])),
                    }));
                }
            });
        }
    }, []);

    const change = (key: string, value: Values[string]) => {
        const next = { ...values, [key]: value };
        // A value the tool works out from this one does not replace an equation.
        setValues({ ...next, ...withoutEquationKeys(next, tool.onChange?.(key, resolve(next), ctx)) });
        setEquationNote(null);
    };
    useToolSessionPublish(tool, ctx, values, resolved.values, setValues, resolve);
    usePickBoxes(tool, ctx, fields, values, setValues);
    const run = (call: () => Promise<Result>, close = true) => {
        preview.hold();
        setBusy(true);
        void call().then((r) => {
            setBusy(false);
            if (!r.isError && close && !tool.keepOpen) {
                onClose();
            } else {
                setResult(r.isError || tool.keepOpen ? r : null);
            }
        });
    };
    const api: PopupApi = { values: resolved.values, set: (patch: Values) => setValues((v) => ({ ...v, ...patch })), run };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (!tool.apply || busy || missingPart) {
            return;
        }
        const now = resolveValues(tool.fields?.(ctx) ?? [], values, currentVariableValues());
        if (Object.keys(now.errors).length) {
            setEquationNote(equationErrorsText(allFields, now.errors));
            return;
        }
        const before = useStudio.getState().history;
        run(async () => {
            const answer = await tool.apply!(now.values, ctx);
            if (!answer.isError) {
                const refused = await keepStepEquations(tool, ctx, now.equations, before).catch((e: unknown) => String(e));
                if (refused && ctx.edit) {
                    // The step was changed; the form stays open to say its equations were not kept (OK again is safe).
                    return { text: `The equations were not kept: ${refused}`, isError: true };
                }
                if (refused) {
                    // A new step: OK again would make a second one, so the form closes as usual.
                    console.warn(`Equations not kept: ${refused}`);
                }
            }
            return answer;
        });
    };
    const shown = (equationNote ? { text: equationNote, isError: true } : null) ?? result ?? (preview.note ? { text: previewNote(preview.note, ctx), isError: true }
        : preview.said ? { text: preview.said, isError: false } : null);
    return { values, result: shown, busy, form, missingPart, fields, change, api, submit };
}

/** The preview's error; says so when the change breaks a later step, not the one being edited. */
function previewNote(note: string, ctx: Ctx): string {
    const failed = /^feature "([^"]+)" \(\w+\): ([\s\S]*)$/.exec(note);
    const editing = ctx.edit?.feature;
    if (failed && editing && failed[1] !== (editing.name ?? editing.id)) {
        return `Preview: this change makes a later step fail. ${failed[1]}: ${failed[2]}`;
    }
    return `Preview: ${note}`;
}

/** The field's increment for the arrows and the Up and Down keys: with Ctrl ten times as much, with Alt a tenth. */
const increment = (field: Field, keys: { ctrlKey: boolean; altKey: boolean }): number =>
    (field.step ?? 1) * (keys.ctrlKey ? 10 : keys.altKey ? 0.1 : 1);

const EQUATION_TIP = 'Enter a value or start with = to create an equation';
const EQUATION_VALUE_STYLE = { padding: '0 5px 0 0', color: 'var(--muted)', fontSize: '10.5px', fontStyle: 'normal', whiteSpace: 'nowrap' } as const;

/**
 * A form field. With `equations` (forms of useToolForm) a number field also takes an equation (=wall*10): it shows
 * the equation with its value beside it, and its error under it while the field is not being edited.
 */
export function FieldInput(props: {
    field: Field; values: Values; change: (key: string, value: Values[string]) => void; spin?: boolean; equations?: boolean;
}) {
    const { field, values, change, spin, equations } = props;
    const value = values[field.key];
    const unit = field.unit && <em>{field.unit}</em>;
    const variables = useVariableValues();
    const [focused, setFocused] = useState<string | null>(null);
    const worked = (key: string) => (equations && isEquation(values[key]) ? evaluateEquation(values[key] as string, variables) : null);
    const valueNote = (key: string) => {
        const w = worked(key);
        return w && 'value' in w && focused !== key ? (
            <em className="tb-eq-value" style={EQUATION_VALUE_STYLE} title={`${values[key]} = ${w.value}`}>= {equationValueText(w.value)}</em>
        ) : null;
    };
    const errorNote = (keys: string[]) => {
        const errors = keys.flatMap((key) => {
            const w = focused === key ? null : worked(key);
            return w && 'error' in w ? [w.error] : [];
        });
        return errors.length ? <p className="tb-result error">{errors.join('\n')}</p> : null;
    };
    const numberInput = (key: string) => (equations ? {
        type: 'text', spellCheck: false, autoComplete: 'off', title: EQUATION_TIP,
        onFocus: () => setFocused(key), onBlur: () => setFocused((f) => (f === key ? null : f)),
    } : { type: 'number', step: 'any' });
    switch (field.kind) {
        case 'pick':
            return <PickList field={field} values={values} change={change} />;
        case 'check':
            return (
                <label className="tb-check">
                    <input type="checkbox" checked={!!value} onChange={(e) => change(field.key, e.target.checked)} />
                    <span>{field.label}</span>
                </label>
            );
        case 'select':
            return (
                <label className="tb-field">
                    <span>{field.label}</span>
                    <span className="tb-input">
                        <select value={value as string} onChange={(e) => change(field.key, e.target.value)}>
                            {field.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                        {unit}
                    </span>
                </label>
            );
        case 'multi': {
            const list = value as string[];
            return (
                <div className="tb-field">
                    <span>{field.label}</span>
                    <span className="tb-chips">
                        {field.options!.map((o) => (
                            <button
                                key={o.value}
                                type="button"
                                data-order={field.key === 'sections' && list.includes(o.value) ? list.indexOf(o.value) + 1 : undefined}
                                className={list.includes(o.value) ? 'on' : ''}
                                aria-pressed={list.includes(o.value)}
                                onClick={() => change(field.key, list.includes(o.value)
                                    ? list.filter((v) => v !== o.value) : [...list, o.value])}
                            >
                                {o.label}
                            </button>
                        ))}
                    </span>
                </div>
            );
        }
        case 'color':
            return (
                <label className="tb-field">
                    <span>{field.label}</span>
                    <span className="tb-input tb-color">
                        <input type="color" value={value as string} onChange={(e) => change(field.key, e.target.value)} />
                        <input
                            value={value as string}
                            onChange={(e) => change(field.key, e.target.value)}
                            pattern="#[0-9a-fA-F]{6}"
                            aria-label={`${field.label} hex`}
                        />
                    </span>
                </label>
            );
        case 'range':
            return (
                <label className="tb-field">
                    <span>{field.label}</span>
                    <span className="tb-range">
                        <input
                            type="range"
                            min={field.min}
                            max={field.max}
                            step={field.step}
                            value={value as string}
                            onChange={(e) => change(field.key, e.target.value)}
                        />
                        <output>{Number(value).toFixed(2)}</output>
                    </span>
                </label>
            );
        case 'vec': {
            const axes = field.axes ?? ['X', 'Y', 'Z'];
            const keys = axes.map((_, i) => `${field.key}${i}`);
            const inputs = (
                <div className="tb-field">
                    <span>{field.label}{field.unit && <i>{field.unit}</i>}</span>
                    <span className="tb-vec">
                        {axes.map((axis, i) => axis && (
                            <label key={i} className={`axis-${'xyz'[i]}`}>
                                <b>{axis}</b>
                                <input
                                    {...numberInput(keys[i])}
                                    value={values[keys[i]] as string}
                                    onChange={(e) => change(keys[i], e.target.value)}
                                    aria-label={`${field.label} ${axis}`}
                                />
                                {valueNote(keys[i])}
                            </label>
                        ))}
                    </span>
                </div>
            );
            const errors = errorNote(keys.filter((_, i) => axes[i]));
            const shown = field.pickable ? <PositionTarget field={field}>{inputs}</PositionTarget> : inputs;
            return errors ? <>{shown}{errors}</> : shown;
        }
        default: {
            const number = field.kind !== 'text';
            // The step is only an increment: any value can be typed (a step on the input would refuse 0.123 on OK).
            const nudge = (sign: number, keys: { ctrlKey: boolean; altKey: boolean }) => {
                if (isEquation(value)) {
                    // The arrows do not replace an equation.
                    return;
                }
                const next = stepText(String(value ?? ''), increment(field, keys), sign, field.min, field.max);
                if (next !== null) {
                    change(field.key, next);
                }
            };
            const errors = number ? errorNote([field.key]) : null;
            const label = (
                <label className="tb-field">
                    <span>{field.label}</span>
                    <span className="tb-input">
                        <NumberInput
                            {...(number ? numberInput(field.key) : { type: 'text' })}
                            min={number && !equations ? field.min : undefined}
                            value={value as string}
                            rounded={number && !isEquation(value)}
                            onChange={(e) => change(field.key, e.target.value)}
                            onKeyDown={number ? (e) => {
                                if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    nudge(e.key === 'ArrowUp' ? 1 : -1, e);
                                }
                            } : undefined}
                        />
                        {number && valueNote(field.key)}
                        {unit}
                        {spin && number && (
                            <span className="pm-spin">
                                <button type="button" tabIndex={-1} onClick={(e) => nudge(1, e)} aria-label={`Increase ${field.label}`}>
                                    <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true"><path d="M1 4l3-3 3 3" /></svg>
                                </button>
                                <button type="button" tabIndex={-1} onClick={(e) => nudge(-1, e)} aria-label={`Decrease ${field.label}`}>
                                    <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true"><path d="M1 1l3 3 3-3" /></svg>
                                </button>
                            </span>
                        )}
                    </span>
                </label>
            );
            return errors ? <>{label}{errors}</> : label;
        }
    }
}

/**
 * A field's input. A number shows the decimals set in Options (Units and precision) while it is not being edited, and
 * its whole value while it is: the value itself is never rounded.
 */
function NumberInput(props: InputHTMLAttributes<HTMLInputElement> & { rounded: boolean }) {
    const { rounded, value, onFocus, onBlur, ...rest } = props;
    const [editing, setEditing] = useState(false);
    const shown = rounded && !editing && typeof value === 'string' ? formShownText(value) : value;
    return (
        <input
            {...rest}
            value={shown}
            onFocus={(e) => {
                setEditing(true);
                onFocus?.(e);
            }}
            onBlur={(e) => {
                setEditing(false);
                onBlur?.(e);
            }}
        />
    );
}
