// Extrude and revolve options (From, Direction 1, Direction 2), shared by those features and the sketch finish panel.

import type { ExtrudeEnd, ExtrudeStop, Feature } from '@jarvis/core';
import { useSketcher, type FinishOp } from '../sketcher';
import { readRevolve, type RevolveOptionValues } from '../revolveAxis';
import { acceptSurface, acceptVertex, goesUpTo, STOP_BOX, stopFields, targetItem, targetOf } from '../extrudeTargets';
import { fmt, num, opts } from './helpers';
import type { Values, Field } from './types';

/**
 * Whether a cut from the current sketch should go against the plane normal: sketches on faces (custom planes use the
 * outward face normal) and named planes above the part origin.
 */
export function cutsInward(): boolean {
    const { plane, offset } = useSketcher.getState();
    return typeof plane !== 'string' || offset > 0;
}

/** The finish popup's operation choice: Sketch only, Extrude, Cut or Revolve. */
export type FinishChoice = 'sketch' | 'extrude' | 'cut' | 'revolve';

// ---- Extrude options (From, Direction 1, Direction 2), shared by Extrude / Cut and the sketch finish panel -----

type ExtrudeOptionValues = Pick<FinishOp, 'end' | 'from' | 'draft' | 'draftOutward' | 'flipSide' | 'second' | keyof ExtrudeStop> & { through?: boolean };

export const isBlind = (end: unknown): boolean => !end || end === 'blind';

/** The form values of what one direction goes up to; `suffix` '2' for Direction 2. */
function stopValues(end: ExtrudeEnd | undefined, stop: ExtrudeStop, suffix: string, steps: Feature[]): Values {
    const box = end && STOP_BOX[end];
    return {
        [`toVertex${suffix}`]: [], [`toSurface${suffix}`]: [], [`toBody${suffix}`]: [],
        ...(box && stop.to ? { [`${box}${suffix}`]: targetItem(stop.to, steps) } : {}),
        [`offset${suffix}`]: fmt(stop.offset ?? 5), [`offsetReverse${suffix}`]: !!stop.offsetReverse, [`translateSurface${suffix}`]: !!stop.translateSurface,
    };
}

/** Form values for an extrude's options, from a stored step or a FinishOp (absent options: the defaults). `steps`: to name planes and points. */
export function extrudeValues(o: ExtrudeOptionValues, steps: Feature[] = []): Values {
    const end = o.end ?? (o.through ? 'throughAll' : 'blind');
    const s = o.second;
    return {
        end, through: end === 'throughAll', from: o.from ? 'offset' : 'plane', fromOffset: fmt(o.from || 5),
        draft: !!o.draft, draftAngle: fmt(o.draft || 1), draftOutward: !!o.draftOutward, flipSide: !!o.flipSide,
        second: !!s, end2: s?.end ?? 'blind', distance2: fmt(s?.distance ?? 10), draft2: !!s?.draft, draftAngle2: fmt(s?.draft || 1),
        draftOutward2: !!s?.draftOutward, ...stopValues(end, o, '', steps), ...stopValues(s?.end, s ?? {}, '2', steps),
    };
}

/**
 * The extrude option fields, SolidWorks style: From, Direction 1 (direction, end condition, depth, flip side, draft)
 * and Direction 2. `full` false: only direction and depth (a base body's extrude has no other options).
 */
export function extrudeFields(isExtrude: (v: Values) => boolean, isCut: (v: Values) => boolean, full = true): Field[] {
    const direction: Field = {
        key: 'direction', label: 'Direction', kind: 'select', section: 'Direction 1', show: isExtrude,
        options: opts(['normal', 'Along normal'], ['reverse', 'Reversed'], ['symmetric', 'Mid plane (symmetric)']),
    };
    const depth = (key: string, section: string, show: (v: Values) => boolean): Field =>
        ({ key, label: 'Depth', kind: 'number', unit: 'mm', min: 0, section, show });
    if (!full) {
        return [direction, depth('distance', 'Direction 1', isExtrude)];
    }
    const ends = opts(['blind', 'Blind'], ['throughAll', 'Through all'], ['upToNext', 'Up to next'], ['upToVertex', 'Up to vertex or edge'],
        ['upToSurface', 'Up to surface'], ['offsetFromSurface', 'Offset from surface'], ['upToBody', 'Up to body']);
    const stopBoxes = (suffix: string, section: string, show: (v: Values) => boolean): Field[] => {
        const when = (...kinds: string[]) => (v: Values) => show(v) && kinds.includes(String(v[`end${suffix}`]));
        const offset = when('offsetFromSurface');
        return [
            { key: `toVertex${suffix}`, label: 'Vertex or edge', kind: 'pick', entities: ['vertex', 'edge', 'ref'], section, show: when('upToVertex'),
                accept: acceptVertex, pickWhat: 'a vertex, or an edge parallel to the sketch' },
            { key: `toSurface${suffix}`, label: 'Face or plane', kind: 'pick', entities: ['face', 'ref'], section, show: when('upToSurface', 'offsetFromSurface'),
                accept: acceptSurface, pickWhat: 'a face or a plane' },
            { key: `toBody${suffix}`, label: 'Solid body', kind: 'pick', entities: ['face'], section, show: when('upToBody'), pickWhat: 'a face of the body' },
            { key: `offset${suffix}`, label: 'Offset distance', kind: 'number', unit: 'mm', min: 0, section, show: offset },
            { key: `offsetReverse${suffix}`, label: 'Reverse offset', kind: 'check', section, show: offset },
            { key: `translateSurface${suffix}`, label: 'Translate surface', kind: 'check', section, show: offset },
        ];
    };
    const second = (v: Values) => isExtrude(v) && v.direction !== 'symmetric' && !!v.second;
    const draftFields = (suffix: string, section: string, show: (v: Values) => boolean): Field[] => [
        { key: `draft${suffix}`, label: 'Draft', kind: 'check', section, show },
        { key: `draftAngle${suffix}`, label: 'Draft angle', kind: 'number', unit: 'deg', min: 0, max: 89, section,
            show: (v) => show(v) && !!v[`draft${suffix}`] },
        { key: `draftOutward${suffix}`, label: 'Draft outward', kind: 'check', section, show: (v) => show(v) && !!v[`draft${suffix}`] },
    ];
    return [
        { key: 'from', label: 'Start', kind: 'select', options: opts(['plane', 'Sketch plane'], ['offset', 'Offset']), section: 'From', show: isExtrude },
        { key: 'fromOffset', label: 'Offset', kind: 'number', unit: 'mm', section: 'From', show: (v) => isExtrude(v) && v.from === 'offset' },
        direction,
        { key: 'end', label: 'End condition', kind: 'select', options: ends, section: 'Direction 1', show: isExtrude },
        depth('distance', 'Direction 1', (v) => isExtrude(v) && isBlind(v.end)),
        ...stopBoxes('', 'Direction 1', isExtrude),
        { key: 'flipSide', label: 'Flip side to cut', kind: 'check', section: 'Direction 1', show: (v) => isExtrude(v) && isCut(v) },
        ...draftFields('', 'Direction 1', isExtrude),
        { key: 'second', label: 'Second direction', kind: 'check', section: 'Direction 2', show: (v) => isExtrude(v) && v.direction !== 'symmetric' },
        { key: 'end2', label: 'End condition', kind: 'select', options: ends, section: 'Direction 2', show: second },
        depth('distance2', 'Direction 2', (v) => second(v) && isBlind(v.end2)),
        ...stopBoxes('2', 'Direction 2', second),
        ...draftFields('2', 'Direction 2', second),
    ];
}

/** A changed end condition or direction: `through` follows the end, and Mid plane only goes with Blind and Through all. */
export function extrudePatch(key: string, v: Values): Values {
    const midPlane = v.direction === 'symmetric' && v.end !== 'blind' && v.end !== 'throughAll';
    if (key === 'direction' && midPlane) {
        return { end: 'blind', through: false };
    }
    if (key !== 'end') {
        return {};
    }
    return { through: v.end === 'throughAll', ...(midPlane ? { direction: 'normal' } : {}) };
}

/** The extrude options in the form. `strict` checks the numbers (OK); the live preview reads them leniently. */
export function extrudeOptions(v: Values, cut: boolean, strict = false): ExtrudeOptionValues & { through: boolean } {
    const read = (key: string, label: string, check: { min?: number; positive?: boolean } = {}): number =>
        (strict ? num(v, key, label, check) : Number(v[key]) || 0);
    const angle = (key: string, label: string): number => {
        const a = read(key, label, { min: 0 });
        if (strict && a >= 89) {
            throw new Error(`${label} must be less than 89°.`);
        }
        return a;
    };
    const end = ((v.end as string) || 'blind') as NonNullable<FinishOp['end']>;
    const end2 = ((v.end2 as string) || 'blind') as NonNullable<FinishOp['end']>;
    const stop = (at: ExtrudeEnd, suffix: string, label: string): ExtrudeStop => {
        if (!goesUpTo(at)) {
            return {};
        }
        let to: ExtrudeStop['to'];
        try {
            to = targetOf(at, v[`${STOP_BOX[at]}${suffix}`]);
        } catch (e) {
            if (strict) {
                throw e;
            }
        }
        return stopFields(at, {
            to, offset: at === 'offsetFromSurface' ? read(`offset${suffix}`, label, { min: 0 }) : 0,
            offsetReverse: !!v[`offsetReverse${suffix}`], translateSurface: !!v[`translateSurface${suffix}`],
        });
    };
    const draft = v.draft ? angle('draftAngle', 'Draft angle') : 0;
    const draft2 = v.second && v.draft2 ? angle('draftAngle2', 'Direction 2 draft angle') : 0;
    return {
        end, through: end === 'throughAll', ...stop(end, '', 'Offset distance'),
        from: v.from === 'offset' ? read('fromOffset', 'Offset') : 0,
        draft, draftOutward: !!draft && !!v.draftOutward,
        flipSide: cut && !!v.flipSide,
        second: v.second && v.direction !== 'symmetric' ? {
            end: end2, ...stop(end2, '2', 'Direction 2 offset distance'),
            ...(isBlind(end2) ? { distance: read('distance2', 'Direction 2 depth', { positive: true }) } : {}),
            ...(draft2 ? { draft: draft2, ...(v.draftOutward2 ? { draftOutward: true } : {}) } : {}),
        } : null,
    };
}

/** The non-default extrude options as step fields (a step without them stays as it was before they existed). */
export function extrudeExtras(op: ExtrudeOptionValues, cut: boolean): Record<string, unknown> {
    return {
        ...(op.end === 'upToNext' || goesUpTo(op.end) ? { end: op.end } : {}),
        ...stopFields(op.end, op),
        ...(op.from ? { from: op.from } : {}),
        ...(op.draft ? { draft: op.draft, ...(op.draftOutward ? { draftOutward: true } : {}) } : {}),
        ...(cut && op.flipSide ? { flipSide: true } : {}),
        ...(op.second ? { second: op.second } : {}),
    };
}

/** On an edit, options the stored step has but the form turned off, reset explicitly (an update only changes what it gives). */
export function extrudeResets(stored: Feature | null | undefined, fields: Record<string, unknown>, through: boolean): Record<string, unknown> {
    if (stored?.op !== 'extrude') {
        return {};
    }
    const resets: Record<string, unknown> = {
        end: through ? 'throughAll' : 'blind', from: 0, draft: 0, draftOutward: false, flipSide: false, second: null,
        to: null, offset: null, offsetReverse: null, translateSurface: null,
    };
    return Object.fromEntries(Object.entries(resets).filter(([k]) => (stored as unknown as Record<string, unknown>)[k] !== undefined && !(k in fields)));
}

// ---- Revolve options (axis of revolution, Direction 1, Direction 2), shared by Revolve and the sketch finish panel ----

/**
 * The revolve fields, SolidWorks style: Axis of revolution, Direction 1 (type, reverse, angle) and Direction 2.
 * `axisFields` are the axis select(s); `full` false: axis and angle only (a base body's revolve).
 */
export function revolveFields(isRevolve: (v: Values) => boolean, axisFields: Field[], full = true): Field[] {
    const blind = (v: Values) => isRevolve(v) && v.revolveType !== 'midPlane';
    return [
        ...axisFields,
        ...(full ? [
            { key: 'revolveType', label: 'Revolve type', kind: 'select' as const, options: opts(['blind', 'Blind'], ['midPlane', 'Mid plane']),
                section: 'Direction 1', show: isRevolve },
            { key: 'reverse', label: 'Reverse direction', kind: 'check' as const, section: 'Direction 1', show: blind },
        ] : []),
        { key: 'angle', label: 'Angle', kind: 'number', unit: 'deg', min: 0, max: 360, section: 'Direction 1', show: isRevolve },
        ...(full ? [
            { key: 'revSecond', label: 'Direction 2', kind: 'check' as const, section: 'Direction 2', show: blind },
            { key: 'angle2', label: 'Angle', kind: 'number' as const, unit: 'deg', min: 0, max: 360, section: 'Direction 2',
                show: (v: Values) => blind(v) && !!v.revSecond },
        ] : []),
    ];
}

/** The revolve options in the form. `strict` checks the numbers (OK); the live preview reads them leniently. */
export function revolveOptions(v: Values, axis: unknown, strict = false): RevolveOptionValues {
    const read = (key: string, label: string): number => (strict ? num(v, key, label, { positive: true }) : Number(v[key]) || 0);
    return readRevolve(v, axis, read, strict);
}
