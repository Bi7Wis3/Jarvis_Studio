// Sketch mode's own tools: dimensions and relations, modify tools and sketch patterns.

import { useEffect } from 'react';
import { moreConstrainTools, moreDrawTools, moreModifyTools } from '../sketchToolDefs';
import { modelSketchTools } from '../sketchModelForms';
import { lineDirection, lineOnly, moreSketchTools, PickBoxes } from '../sketchMoreForms';
import { CONSTRAINT_TOOLS } from '../constraintTools';
import { editToolForms } from '../sketchEditForms';
import { extrasDrawTools, extrasModifyTools } from '../sketchExtrasTools';
import { withPatternExtras } from '../sketchPatternForms';
import { withDrawForm } from '../sketchDrawForms';
import { drawCommandTools, modifyCommandTools } from '../sketchDrawCommandForms';
import type { CircularPatternOptions, LinearPatternOptions } from '../sketchPattern';
import type { Pt } from '../sketchMath';
import {
    circularPatternSelected, linearPatternSelected, patternCentre, previewPattern, setTool, useSketcher, constraintTool,
    toggleConstructionSelected, type SketchTool, setDimensionTool,
} from '../sketcher';
import { wholeModifyTools } from '../sketchWholeTools';
import { fmt, num, attempt } from './helpers';
import { discardSketch, finishTool } from './sketchFinish';
import { beginSketch, sketchDrawTools, sketchOptionsTool } from './sketchStart';
import type { Values, Field, ToolDef } from './types';

export const sketchStartTools: ToolDef[] = [
    { id: 'sketch', label: 'Sketch', icon: 'sketch', hint: 'on a plane or a flat face', instant: (ctx) => beginSketch(ctx, 'sketch') },
];

export const constrainTools: ToolDef[] = [
    {
        id: 'sk-dimension',
        label: 'Dimension',
        icon: 'dimension',
        hint: 'lengths, offsets, angles, radii',
        shortcut: 'D',
        instant: () => setDimensionTool(null),
        active: (_, s) => s.sketchTool === 'dimension',
    },
    ...CONSTRAINT_TOOLS.map(({ id, label, hint }): ToolDef => ({
        id: `sk-c-${id}`,
        label,
        icon: `c-${id}`,
        hint,
        instant: () => constraintTool(id),
        active: (_, s) => s.sketchTool === `c:${id}`,
    })),
    {
        id: 'sk-construction',
        label: 'Construction',
        icon: 'c-construction',
        hint: 'toggle the selected curves to construction geometry',
        shortcut: 'X',
        instant: () => toggleConstructionSelected(),
    },
    ...moreConstrainTools,
];

const MODIFY_TOOLS: { id: SketchTool; label: string; key?: string; icon: string; hint: string }[] = [
    { id: 'trim', label: 'Trim', key: 'T', icon: 'trim', hint: 'click the piece of a curve to remove' },
    { id: 'extend', label: 'Extend', icon: 'extend', hint: 'click near an end to lengthen it to the next curve' },
    { id: 'fillet', label: 'Fillet', icon: 'sk-fillet', hint: 'round a corner; type the radius' },
    { id: 'chamfer', label: 'Chamfer', icon: 'sk-chamfer', hint: 'cut a corner; type the distance' },
    { id: 'offset', label: 'Offset', key: 'O', icon: 'offset', hint: 'a parallel copy of a curve or chain' },
    { id: 'mirror', label: 'Mirror', key: 'M', icon: 'mirror', hint: 'copy curves across a line or axis' },
];

const vecField = (key: string, label: string, unit: string): Field => ({ key, label, kind: 'vec', unit, axes: ['U', 'V', ''] });

/** Instances to skip, typed as "i,j; i,j" (linear) or "i, i" (circular), counted from 1 for the original. */
function skipList(text: Values[string]): number[][] {
    return String(text ?? '').split(/;|\s{2,}/).map((part) => part.split(/[,\s]+/).filter(Boolean).map(Number))
        .filter((nums) => nums.length && nums.every((n) => Number.isInteger(n) && n >= 1));
}

/** A count of instances is a whole number. */
function whole(n: number, label: string): number {
    if (!Number.isInteger(n)) {
        throw new Error(`${label} must be a whole number.`);
    }
    return n;
}

function nonZero(n: number, label: string): number {
    if (n === 0) {
        throw new Error(`${label} cannot be 0.`);
    }
    return n;
}

function linearOptions(v: Values): LinearPatternOptions {
    const count2 = whole(num(v, 'count2', 'Direction 2 instances', { min: 1 }), 'Direction 2 instances');
    // A direction taken from a line of the sketch follows that line.
    const [ref1, ref2] = [lineDirection(v.dir1), lineDirection(v.dir2)];
    return {
        ...(ref1 !== null ? { directionLine: String(v.dir1) } : {}),
        ...(ref2 !== null && count2 > 1 ? { directionLine2: String(v.dir2) } : {}),
        count: whole(num(v, 'count', 'Number of instances', { min: 1 }), 'Number of instances'),
        spacing: num(v, 'spacing', 'Spacing', { positive: true }),
        angle: (ref1 ?? num(v, 'angle', 'Angle')) + (v.reverse ? 180 : 0),
        dimension: !!v.dimension,
        fixDirection: !!v.fix,
        count2,
        spacing2: count2 > 1 ? num(v, 'spacing2', 'Direction 2 spacing', { positive: true }) : 0,
        angle2: (ref2 ?? num(v, 'angle2', 'Direction 2 angle')) + (v.reverse2 ? 180 : 0),
        dimension2: !!v.dimension2,
        dimensionAngle: !!v.between,
        skip: skipList(v.skip).filter((n) => n.length === 2).map(([i, j]) => [i - 1, j - 1] as [number, number]),
    };
}

/** Shows the pattern's instances while its form is open. */
function PatternPreview({ kind, values }: { kind: 'linear' | 'circular'; values: Values }) {
    const selection = useSketcher((s) => s.selection);
    useEffect(() => {
        try {
            previewPattern(kind, kind === 'linear' ? linearOptions(values) : circularOptions(values));
        } catch {
            previewPattern(kind, null);
        }
    }, [values, selection]);
    useEffect(() => () => previewPattern(kind, null), []);
    return null;
}

/** Pattern forms act on the curves selected in the sketch. */
const linearSketchPattern: ToolDef = {
    id: 'sk-pattern-linear',
    label: 'Linear pattern',
    icon: 'pattern',
    hint: 'copies of the selected curves in a row or grid, tied to them',
    width: 300,
    panel: true,
    fields: () => [
        { key: 'spacing', label: 'Spacing', kind: 'number', unit: 'mm', section: 'Direction 1' },
        { key: 'count', label: 'Number of instances', kind: 'number', min: 1, step: 1, section: 'Direction 1' },
        { key: 'angle', label: 'Angle', kind: 'number', unit: 'deg', section: 'Direction 1', show: (v) => !v.dir1 },
        { key: 'reverse', label: 'Reverse direction', kind: 'check', section: 'Direction 1' },
        { key: 'dimension', label: 'Dimension X spacing', kind: 'check', section: 'Direction 1' },
        { key: 'fix', label: 'Fix X-axis direction', kind: 'check', section: 'Direction 1', show: (v) => !v.dir1 },
        { key: 'count2', label: 'Number of instances', kind: 'number', min: 1, step: 1, section: 'Direction 2' },
        { key: 'spacing2', label: 'Spacing', kind: 'number', unit: 'mm', section: 'Direction 2', show: (v) => Number(v.count2) > 1 },
        { key: 'angle2', label: 'Angle', kind: 'number', unit: 'deg', section: 'Direction 2', show: (v) => Number(v.count2) > 1 && !v.between && !v.dir2 },
        { key: 'reverse2', label: 'Reverse direction', kind: 'check', section: 'Direction 2', show: (v) => Number(v.count2) > 1 },
        { key: 'dimension2', label: 'Dimension Y spacing', kind: 'check', section: 'Direction 2', show: (v) => Number(v.count2) > 1 },
        { key: 'between', label: 'Dimension angle between axes', kind: 'check', section: 'Direction 2', show: (v) => Number(v.count2) > 1 },
        { key: 'skip', label: 'Instances to skip (e.g. 2,1; 3,2)', kind: 'text', section: 'Instances to skip' },
    ],
    defaults: () => ({
        spacing: '20', count: '3', angle: '0', reverse: false, dimension: true, fix: true,
        count2: '1', spacing2: '20', angle2: '90', reverse2: false, dimension2: true, between: true, skip: '', dir1: '', dir2: '',
    }),
    top: (api) => (
        <>
            <p className="tb-note">Select the curves to pattern in the view (Shift adds). The instances stay tied to them.</p>
            <PickBoxes
                api={api}
                idle
                boxes={[
                    { key: 'dir1', label: 'Direction 1 from a line or straight model edge (optional; else the angle)', accept: lineOnly },
                    ...(Number(api.values.count2) > 1 ? [{ key: 'dir2', label: 'Direction 2 from a line (optional)', accept: lineOnly }] : []),
                ]}
            />
        </>
    ),
    extra: (api) => <PatternPreview kind="linear" values={api.values} />,
    apply: (v) => attempt(async () => {
        const error = linearPatternSelected(linearOptions(v));
        return { text: error ?? '', isError: !!error };
    }),
};

function circularOptions(v: Values): Omit<CircularPatternOptions, 'centre'> & { centre: Pt } {
    return {
        count: whole(num(v, 'count', 'Number of instances', { min: 2 }), 'Number of instances'),
        angle: nonZero(num(v, 'angle', 'Spacing'), 'Spacing') * (v.reverse ? -1 : 1),
        equal: !!v.equal,
        centre: [num(v, 'centre0', 'Centre U'), num(v, 'centre1', 'Centre V')],
        dimensionRadius: !!v.radius,
        dimensionAngle: !!v.angular,
        skip: skipList(v.skip).flat().map((n) => n - 1),
    };
}

const circularSketchPattern: ToolDef = {
    id: 'sk-pattern-circular',
    label: 'Circular pattern',
    icon: 'pattern-circular',
    hint: 'copies of the selected curves round a point, tied to them',
    width: 300,
    panel: true,
    fields: () => [
        { key: 'reverse', label: 'Reverse direction', kind: 'check', section: 'Parameters' },
        vecField('centre', 'Centre', 'mm'),
        { key: 'angle', label: 'Spacing', kind: 'number', unit: 'deg', section: 'Parameters' },
        { key: 'equal', label: 'Equal spacing', kind: 'check', section: 'Parameters' },
        { key: 'radius', label: 'Dimension radius', kind: 'check', section: 'Parameters' },
        { key: 'angular', label: 'Dimension angular spacing', kind: 'check', section: 'Parameters' },
        { key: 'count', label: 'Number of instances', kind: 'number', min: 2, step: 1, section: 'Parameters' },
        { key: 'skip', label: 'Instances to skip (e.g. 2, 4)', kind: 'text', section: 'Instances to skip' },
    ].map((f) => ({ ...f, section: f.section ?? 'Parameters' }) as Field),
    defaults: () => {
        const [u, v] = patternCentre();
        return {
            reverse: false, centre0: fmt(u), centre1: fmt(v), centre2: '0', angle: '360', equal: true, radius: false, angular: true,
            count: '6', skip: '',
        };
    },
    top: () => <p className="tb-note">Select the curves to pattern, and a point for the centre (else the origin). The instances stay tied to them.</p>,
    extra: (api) => <PatternPreview kind="circular" values={api.values} />,
    apply: (v) => attempt(async () => {
        const error = circularPatternSelected(circularOptions(v));
        return { text: error ?? '', isError: !!error };
    }),
};

export const modifyTools: ToolDef[] = [
    // Edit tools with options open a form (sketchEditForms.tsx); the rest stay plain click tools.
    ...editToolForms,
    ...MODIFY_TOOLS.filter(({ id }) => !editToolForms.some((t) => t.id === `sk-${id}`)).map(({ id, label, key, icon, hint }): ToolDef => ({
        id: `sk-${id}`,
        label,
        icon,
        hint,
        shortcut: key,
        instant: () => setTool(id),
        active: (_, s) => s.sketchTool === id,
    })),
    withPatternExtras(linearSketchPattern, 'linear', linearOptions),
    withPatternExtras(circularSketchPattern, 'circular', circularOptions),
    ...moreModifyTools,
    ...moreSketchTools,
    ...modifyCommandTools,
    ...extrasModifyTools,
    ...modelSketchTools,
    ...wholeModifyTools,
];

export const sketchModeTools: ToolDef[] = [
    {
        id: 'sk-select',
        label: 'Select',
        icon: 'select',
        hint: 'select, drag, edit dimensions; Alt + click picks the piece of a curve between crossings',
        shortcut: 'V',
        instant: () => setTool('select'),
        active: (_, s) => s.sketchTool === 'select',
    },
    // Draw tools with options open their form (sketchDrawForms.tsx).
    ...sketchDrawTools.map(withDrawForm),
    ...moreDrawTools.map(withDrawForm),
    // Text, picture and equation driven curve (sketchExtrasTools.ts).
    ...extrasDrawTools,
    // Belt/chain (sketchDrawCommandForms.tsx).
    ...drawCommandTools,
    sketchOptionsTool,
    finishTool,
    {
        id: 'sk-cancel',
        label: 'Discard sketch',
        icon: 'cancel',
        hint: 'leave without saving it',
        danger: true,
        instant: () => discardSketch(),
    },
];
