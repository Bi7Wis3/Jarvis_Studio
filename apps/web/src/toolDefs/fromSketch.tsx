// Features made from sketches: extrude, cut and revolve, loft and sweep.

import { useEffect, useState } from 'react';
import type { Feature } from '@jarvis/core';
import { editItem } from '../state';
import { RegionPickSession, useRegionPick } from '../regionPick';
import { useSketcher, type FinishOp } from '../sketcher';
import { axisOptions, axisValue, defaultAxis, revolveAxisKey, revolveValues } from '../revolveAxis';
import { curveStep, curveSteps, newestPath, sweepPathValue } from '../helixForm';
import { stepsBefore } from '../referenceDefs';
import { useTreePicks } from '../treeSelection';
import { fmt, num, opts, attempt, saveFeature, edited } from './helpers';
import {
    type FinishChoice, isBlind, extrudeValues, extrudeFields, extrudeOptions, extrudePatch, extrudeResets, revolveFields,
    revolveOptions,
} from './profileOptions';
import { sketchSteps, sketchOpFeature, SketchPickListener } from './sketchFinish';
import { beginSketch } from './sketchStart';
import type { Values, Field, Ctx, PopupApi, ToolDef } from './types';

/** Extrude, Cut or Revolve an existing sketch step of the part (or start a new sketch when it has none). */
export function sketchOpTool(kind: FinishChoice & ('extrude' | 'cut' | 'revolve')): ToolDef {
    const label = kind === 'extrude' ? 'Extrude' : kind === 'cut' ? 'Cut' : 'Revolve';
    const op = kind === 'revolve' ? 'revolve' : 'extrude';
    return {
        id: kind,
        label,
        icon: kind === 'cut' ? 'pocket' : kind,
        op,
        hint: kind === 'cut' ? 'cut a sketch into the part' : `${label.toLowerCase()} a sketch`,
        width: 300,
        regionPick: 'step',
        preview: true,
        // With no sketch to use yet, the button starts one.
        instant: (ctx) => beginSketch(ctx, kind),
        popupIf: (ctx) => !!ctx.edit || sketchSteps(ctx.part).length > 0,
        fields: (ctx) => {
            const steps = sketchSteps(ctx.part);
            const features = ctx.part?.features ?? [];
            const stored = ctx.edit?.feature?.op === 'revolve' ? ctx.edit.feature : null;
            // One axis field per sketch step, shown for the chosen sketch: its lines, and the axis steps before the revolve.
            const axisFields: Field[] = op === 'revolve' ? steps.map((s) => {
                const end = stored ? features.indexOf(stored) : features.length;
                return {
                    key: revolveAxisKey(s.id), label: 'Axis', kind: 'select', section: 'Axis of revolution', show: (v: Values) => v.sketch === s.id,
                    options: axisOptions(s.sketch.geometry, features.slice(0, end < 0 ? features.length : end),
                        stored?.sketchRef === s.id ? axisValue(stored.axis) : undefined),
                };
            }) : [];
            return [
                { key: 'sketch', label: 'Sketch', kind: 'select', options: steps.map((f) => ({ value: f.id, label: f.name ?? f.id })) },
                ...extrudeFields(() => op === 'extrude', (v) => v.mode === 'cut'),
                ...(op === 'revolve' ? revolveFields(() => true, axisFields) : []),
                ...(kind === 'revolve' || ctx.edit
                    ? [{ key: 'mode', label: 'Result', kind: 'select' as const, options: opts(['add', 'Join'], ['cut', 'Cut']), section: 'Result' }] : []),
            ];
        },
        defaults: (ctx) => {
            const steps = sketchSteps(ctx.part);
            const f = ctx.edit?.feature;
            // The sketch selected in the tree or the view (SolidWorks preselection), else the newest.
            const tree = useTreePicks.getState();
            const chosen = tree.partId === (ctx.part?.instanceOf ?? ctx.part?.id) ? steps.filter((s) => tree.steps.has(s.id)) : [];
            const last = chosen.length === 1 ? chosen[0] : steps[steps.length - 1];
            const values: Values = {
                sketch: last?.id ?? '', mode: kind === 'cut' ? 'cut' : 'add', distance: '10',
                direction: kind === 'cut' && last && (typeof last.sketch.plane !== 'string' || (last.sketch.offset ?? 0) > 0) ? 'reverse' : 'normal',
                ...revolveValues({}), ...extrudeValues({ through: kind === 'cut' }),
                // Each sketch's own default axis: its centreline when it has exactly one.
                ...Object.fromEntries(steps.map((s) => [revolveAxisKey(s.id), defaultAxis(s.sketch.geometry)])),
            };
            if (f && (f.op === 'extrude' || f.op === 'revolve')) {
                Object.assign(values, { sketch: f.sketchRef ?? values.sketch, mode: f.mode });
                if (f.op === 'extrude') {
                    Object.assign(values, { distance: fmt(f.distance ?? 10), direction: f.direction ?? 'normal', ...extrudeValues(f, stepsBefore(ctx)) });
                } else {
                    Object.assign(values, { [revolveAxisKey(f.sketchRef)]: axisValue(f.axis), ...revolveValues(f) });
                }
            }
            return values;
        },
        // `through` follows the end condition (other code still reads it).
        onChange: (key, v) => (op === 'extrude' ? extrudePatch(key, v) : undefined),
        extra: (api, ctx) => (
            <>
                <SketchPickListener api={api} keyName="sketch" />
                <RegionPickSession
                    sketchKey={ctx.part && api.values.sketch ? `${ctx.part.id}/${api.values.sketch as string}` : null}
                    initial={ctx.edit?.feature && (ctx.edit.feature.op === 'extrude' || ctx.edit.feature.op === 'revolve')
                        && ctx.edit.feature.sketchRef === api.values.sketch ? ctx.edit.feature.regions : undefined}
                />
                <p className="tb-note tb-hint">
                    Or click a sketch in the view. Click areas of it to use only those.
                    {op === 'revolve' ? ' Click a line, centreline or axis to revolve about it.' : ''}
                </p>
                {ctx.part && api.values.sketch && (
                    <button type="button" className="tb-link" onClick={() => editItem(ctx.part!.id, api.values.sketch as string)}>
                        Edit sketch
                    </button>
                )}
            </>
        ),
        apply: (v, ctx) => attempt(async () => {
            const sketchRef = v.sketch as string;
            if (!sketchRef) {
                throw new Error('Pick a sketch first.');
            }
            const mode = (v.mode as 'add' | 'cut') ?? 'add';
            const finish: FinishOp = {
                op, mode, distance: Number(v.distance) || 0, direction: v.direction as FinishOp['direction'],
                ...revolveOptions(v, v[revolveAxisKey(sketchRef)], op === 'revolve'),
                ...(op === 'extrude' ? extrudeOptions(v, mode === 'cut', true) : { through: false }),
            };
            const distance = op === 'extrude' && isBlind(finish.end) ? num(v, 'distance', 'Depth', { positive: true }) : 0;
            const name = sketchSteps(ctx.part).find((f) => f.id === sketchRef)?.name?.split(' · ')[0] ?? sketchRef;
            const feature = sketchOpFeature(finish, { sketchRef }, name, distance, finish.angle, ctx.edit?.feature);
            if (ctx.edit?.feature && op === 'extrude') {
                // Switching between a distance and through-all: send both explicitly; options turned off are reset.
                feature.through = finish.through;
                Object.assign(feature, extrudeResets(ctx.edit.feature, feature, finish.through));
            }
            // On an edit the picks are always sent: an empty list means the whole sketch again.
            const regions = useRegionPick.getState().picked;
            if (ctx.edit?.feature || regions.length) {
                feature.regions = regions;
            }
            return saveFeature(ctx, feature);
        }),
    };
}

/** Loft through two or more sketch steps, in the order picked. */
export const loftTool: ToolDef = {
    id: 'loft',
    preview: true,
    label: 'Loft',
    icon: 'loft',
    op: 'loft',
    hint: 'a solid through two or more sketches',
    needsPart: true,
    width: 310,
    fields: (ctx) => [
        { key: 'sections', label: 'Sections', kind: 'multi', options: sketchSteps(ctx.part).map((f) => ({ value: f.id, label: f.name ?? f.id })),
            section: 'Profiles' },
        { key: 'ruled', label: 'Ruled (straight sides)', kind: 'check', section: 'Options' },
        { key: 'closed', label: 'Close loft', kind: 'check', section: 'Options', show: (v) => (v.sections as string[]).length >= 3 },
        { key: 'mode', label: 'Result', kind: 'select', options: opts(['add', 'Join'], ['cut', 'Cut']), section: 'Result' },
    ],
    defaults: (ctx) => {
        const f = edited(ctx, 'loft');
        if (f) {
            return { sections: f.sections.map((s) => s.sketchRef ?? '').filter(Boolean), ruled: !!f.ruled, closed: !!f.closed, mode: f.mode };
        }
        return { sections: sketchSteps(ctx.part).slice(-2).map((f) => f.id), ruled: false, closed: false, mode: 'add' };
    },
    top: () => <p className="tb-note">Pick the sketches in order (chips or in the view). Each needs exactly one closed profile.</p>,
    extra: (api, ctx) => (
        <>
            <SketchPickListener api={api} keyName="sections" />
            <SectionOrder api={api} ctx={ctx} />
        </>
    ),
    apply: (v, ctx) => attempt(async () => {
        const sections = v.sections as string[];
        if (sections.length < 2) {
            throw new Error('Pick at least two sketches.');
        }
        const steps = sketchSteps(ctx.part);
        for (const id of sections) {
            const step = steps.find((f) => f.id === id);
            if (step && step.sketch.profiles.length !== 1) {
                throw new Error(`${step.name ?? id} has ${step.sketch.profiles.length} profiles; a loft section needs exactly one.`);
            }
        }
        const names = sections.map((id) => steps.find((f) => f.id === id)?.name?.split(' · ')[0] ?? id);
        return saveFeature(ctx, {
            op: 'loft',
            name: `Loft ${names.join(' → ')}`,
            sections: sections.map((sketchRef) => ({ sketchRef })),
            ruled: !!v.ruled,
            // Sent on an edit too, so turning it off sticks.
            ...(v.closed && sections.length >= 3 ? { closed: true } : ctx.edit ? { closed: false } : {}),
            mode: v.mode,
        });
    }),
};

/** The loft's sections in order, each with Move up and Move down (the order the loft passes through them). */
function SectionOrder({ api, ctx }: { api: PopupApi; ctx: Ctx }) {
    const list = (api.values.sections as string[]) ?? [];
    if (list.length < 2) {
        return null;
    }
    const steps = sketchSteps(ctx.part);
    const move = (i: number, by: number) => {
        const next = [...list];
        [next[i], next[i + by]] = [next[i + by], next[i]];
        api.set({ sections: next });
    };
    return (
        <ol className="pm-contours" aria-label="Section order">
            {list.map((id, i) => (
                <li key={id}>
                    <span>{i + 1}. {steps.find((f) => f.id === id)?.name?.split(' · ')[0] ?? id}</span>
                    <button type="button" disabled={i === 0} onClick={() => move(i, -1)} title="Move up" aria-label="Move up">↑</button>
                    <button type="button" disabled={i === list.length - 1} onClick={() => move(i, 1)} title="Move down" aria-label="Move down">↓</button>
                </li>
            ))}
        </ol>
    );
}

/** What a sketch step offers a sweep: closed areas (a profile) and open chains (a path). */
function sweepRole(step: Extract<Feature, { op: 'sketch' }> | undefined): 'profile' | 'path' | null {
    if (!step) {
        return null;
    }
    return (step.sketch.open?.length ?? 0) > 0 && !step.sketch.profiles.length ? 'path' : 'profile';
}

/** Fills the sweep's profile or path from a sketch clicked in the view: an open sketch is the path, else the profile. */
function SweepPickListener({ api, ctx }: { api: PopupApi; ctx: Ctx }) {
    const picked = useSketcher((s) => s.picked);
    const [seen] = useState(() => picked?.n ?? 0);
    useEffect(() => {
        if (picked && picked.n > seen) {
            const role = sweepRole(sketchSteps(ctx.part).find((f) => f.id === picked.id));
            api.set(role === 'path' ? { path: picked.id } : { sketch: picked.id, profileType: 'sketch' });
        }
    }, [picked?.n]);
    return null;
}

/**
 * Sweep: a profile (a sketch step, or a circle of a diameter) along a path (the open chain of another sketch step).
 * The profile sketch is the `sketch` value, so its areas can be picked like an extrude's.
 */
export const sweepTool: ToolDef = {
    id: 'sweep',
    preview: true,
    label: 'Sweep',
    icon: 'sweep',
    op: 'sweep',
    hint: 'a profile along a path',
    needsPart: true,
    width: 310,
    regionPick: 'step',
    fields: (ctx) => {
        const steps = sketchSteps(ctx.part).map((f) => ({ value: f.id, label: f.name ?? f.id }));
        const none = [{ value: '', label: 'None' }];
        // Helix and spiral steps are paths too; a twist is only for a straight path.
        const curves = curveSteps(ctx.part).map((f) => ({ value: f.id, label: f.name ?? f.id }));
        const straightOnly = (v: Values) => !curves.some((c) => c.value === v.path);
        return [
            { key: 'profileType', label: 'Profile', kind: 'select', options: opts(['sketch', 'Sketch profile'], ['circular', 'Circular profile']),
                section: 'Profile and path' },
            { key: 'sketch', label: 'Profile sketch', kind: 'select', options: [...none, ...steps], section: 'Profile and path',
                show: (v) => v.profileType === 'sketch' },
            { key: 'diameter', label: 'Diameter', kind: 'number', unit: 'mm', min: 0, step: 0.5, section: 'Profile and path',
                show: (v) => v.profileType === 'circular' },
            { key: 'path', label: 'Path', kind: 'select', options: [...none, ...steps, ...curves], section: 'Profile and path' },
            { key: 'orientation', label: 'Orientation', kind: 'select', section: 'Options',
                options: opts(['followPath', 'Follow path'], ['keepNormal', 'Keep normal constant']) },
            { key: 'twist', label: 'Profile twist', kind: 'select', section: 'Options', show: (v) => v.orientation !== 'keepNormal' && straightOnly(v),
                options: opts(['none', 'None'], ['angle', 'Specify twist angle']) },
            { key: 'twistAngle', label: 'Twist angle', kind: 'number', unit: 'deg', section: 'Options',
                show: (v) => v.orientation !== 'keepNormal' && v.twist === 'angle' && straightOnly(v) },
            { key: 'mode', label: 'Result', kind: 'select', options: opts(['add', 'Join (boss)'], ['cut', 'Cut']), section: 'Result' },
        ];
    },
    defaults: (ctx) => {
        const f = edited(ctx, 'sweep');
        if (f) {
            return {
                profileType: f.profile ? 'sketch' : 'circular', sketch: f.profile?.sketchRef ?? '', kept: f.profile?.sketchRef ?? '',
                diameter: fmt(f.diameter ?? 5), path: sweepPathValue(f.path),
                orientation: f.orientation ?? 'followPath', twist: f.twist ? 'angle' : 'none', twistAngle: fmt(f.twist ?? 90), mode: f.mode,
            };
        }
        const steps = sketchSteps(ctx.part);
        const path = [...steps].reverse().find((f) => sweepRole(f) === 'path');
        const profile = [...steps].reverse().find((f) => sweepRole(f) === 'profile');
        return {
            profileType: 'sketch', sketch: profile?.id ?? '', kept: profile?.id ?? '', diameter: '5', path: newestPath(ctx.part, path?.id),
            orientation: 'followPath', twist: 'none', twistAngle: '90', mode: 'add',
        };
    },
    // A circular profile has no sketch (and so no areas to pick); the sketch comes back when switching back.
    onChange: (key, v): Values | void => {
        if (key === 'profileType') {
            return v.profileType === 'circular' ? { kept: v.sketch, sketch: '' } : { sketch: v.kept || v.sketch };
        }
        if (key === 'sketch') {
            return { kept: v.sketch };
        }
    },
    top: () => (
        <p className="tb-note">
            The profile is a closed sketch (or a circle); the path is a sketch of one open chain of lines and arcs, starting
            at the profile, or a helix or spiral. Pick them in the lists or click them in the view.
        </p>
    ),
    extra: (api, ctx) => {
        const f = edited(ctx, 'sweep');
        return (
            <>
                <SweepPickListener api={api} ctx={ctx} />
                <RegionPickSession
                    sketchKey={ctx.part && api.values.sketch ? `${ctx.part.id}/${api.values.sketch as string}` : null}
                    initial={f?.profile?.sketchRef === api.values.sketch ? f?.regions : undefined}
                />
                {api.values.sketch && <p className="tb-note tb-hint">Click one area of the profile to sweep just that one.</p>}
            </>
        );
    },
    apply: (v, ctx) => attempt(async () => {
        const steps = sketchSteps(ctx.part);
        const curve = curveStep(ctx.part, v.path);
        const path = steps.find((f) => f.id === v.path);
        if (!path && !curve) {
            throw new Error('Pick the path: a sketch, or a helix or spiral.');
        }
        const chains = path?.sketch.open?.length ?? 0;
        if (path && (chains > 1 || (chains === 0 && path.sketch.profiles.length !== 1) || (chains === 1 && path.sketch.profiles.length))) {
            throw new Error(`${path.name ?? path.id} is not a path: it needs one connected open chain of lines and arcs (or one closed profile)`
                + `${chains === 0 && path.sketch.geometry ? '. A sketch saved before open chains were kept: open it and exit it again' : ''}.`);
        }
        const circular = v.profileType === 'circular';
        const profile = circular ? null : steps.find((f) => f.id === v.sketch);
        if (!circular && !profile) {
            throw new Error('Pick the profile sketch, or use a circular profile.');
        }
        if (profile && profile.id === path?.id) {
            throw new Error('The profile and the path must be different sketches.');
        }
        const keepNormal = v.orientation === 'keepNormal';
        const twist = !keepNormal && !curve && v.twist === 'angle' ? num(v, 'twistAngle', 'Twist angle') : 0;
        const regions = circular ? [] : useRegionPick.getState().picked;
        const along = (curve ?? path)!;
        const pathName = along.name?.split(' · ')[0] ?? along.id;
        const feature: Record<string, unknown> = {
            op: 'sweep',
            name: `Sweep ${circular ? `⌀${v.diameter} ` : ''}along ${pathName}`,
            ...(circular ? { diameter: num(v, 'diameter', 'Diameter', { positive: true }) } : { profile: { sketchRef: profile!.id } }),
            path: curve ? { curveRef: curve.id } : { sketchRef: path!.id },
            mode: v.mode,
            ...(keepNormal ? { orientation: 'keepNormal' } : {}),
            ...(twist ? { twist } : {}),
            ...(regions.length ? { regions } : {}),
        };
        if (ctx.edit?.feature) {
            // An update merges fields: what the form turned off is cleared explicitly.
            Object.assign(feature, {
                ...(circular ? { profile: null } : { diameter: null }),
                orientation: keepNormal ? 'keepNormal' : 'followPath', twist, regions,
            });
        }
        return saveFeature(ctx, feature);
    }),
};
