// What an extrude goes up to (Up to vertex or edge, Up to surface, Offset from surface, Up to body): the picked item of
// the form's selection box as the step keeps it, and back.

import type { ExtrudeEnd, ExtrudeStop, ExtrudeTarget, Feature } from '@jarvis/core';
import { pickItems, type PickItem } from './pickField';
import { asPlane, asPoint, pickOf, planeItem, pointItems, refItem, refKind, storedEdgeItem } from './referenceDefs';

/** The selection box of each end condition that goes up to something. */
export const STOP_BOX: Partial<Record<ExtrudeEnd, string>> = {
    upToVertex: 'toVertex', upToSurface: 'toSurface', offsetFromSurface: 'toSurface', upToBody: 'toBody',
};

export const goesUpTo = (end: unknown): end is ExtrudeEnd => typeof end === 'string' && end in STOP_BOX;

/** Why an item cannot be what the extrude goes up to, or null. */
export const acceptSurface = (item: PickItem): string | null =>
    (item.kind === 'ref' && refKind(item.ref) !== 'plane' ? 'Pick a face or a plane.' : null);
export const acceptVertex = (item: PickItem): string | null =>
    (item.kind === 'ref' && refKind(item.ref) !== 'point' ? 'Pick a vertex, an edge parallel to the sketch, or a reference point.' : null);

const MISSING: Partial<Record<ExtrudeEnd, string>> = {
    upToVertex: 'Pick the vertex or edge to go up to.', upToSurface: 'Pick the face or plane to go up to.',
    offsetFromSurface: 'Pick the face or plane to measure the offset from.', upToBody: 'Pick a face of the body to go up to.',
};

/** The target in the box `value` of end condition `end`; nothing picked: an error. */
export function targetOf(end: ExtrudeEnd, value: unknown): ExtrudeTarget {
    const item = pickItems(value)[0];
    if (!item) {
        throw new Error(MISSING[end] ?? 'Pick what the extrude goes up to.');
    }
    if (item.kind === 'ref') {
        if (item.ref === 'xyz') {
            throw new Error('Pick a vertex, an edge or a reference point in the view.');
        }
        return end === 'upToVertex' ? { point: asPoint(item, {}, '') } : { plane: asPlane(item) };
    }
    const pick = pickOf(item);
    if (item.kind === 'vertex' && item.model?.fixed) {
        return { point: [...item.at] };
    }
    if (!pick) {
        throw new Error(MISSING[end]!);
    }
    return pick;
}

/** The box item that shows a stored target. */
export function targetItem(to: ExtrudeTarget, steps: Feature[]): PickItem[] {
    if ('plane' in to) {
        return [planeItem(to.plane, steps)];
    }
    if ('point' in to) {
        // Coordinates (the origin, or an assistant's) have no form row of their own here: the spot itself.
        if (Array.isArray(to.point)) {
            const at = [...to.point] as [number, number, number];
            return [at.every((x) => x === 0) ? refItem('origin', steps) : { kind: 'vertex', at, model: { geom: { type: 'vertex', at }, click: at, fixed: true } }];
        }
        return pointItems(to.point, steps);
    }
    if ('face' in to) {
        return [{ kind: 'face', at: [...to.face.at], ...(to.face.normal ? { normal: [...to.face.normal] } : {}) }];
    }
    if ('edge' in to) {
        return [storedEdgeItem(to)];
    }
    return [{ kind: 'vertex', at: [...to.vertex], model: { geom: { type: 'vertex', at: [...to.vertex] }, click: [...to.vertex], pick: to } }];
}

/** The stored options of an end condition that are not those of another one. */
export function stopFields(end: unknown, stop: ExtrudeStop): ExtrudeStop {
    if (!goesUpTo(end)) {
        return {};
    }
    return {
        ...(stop.to ? { to: stop.to } : {}),
        ...(end === 'offsetFromSurface' ? {
            offset: stop.offset ?? 0, ...(stop.offsetReverse ? { offsetReverse: true } : {}), ...(stop.translateSurface ? { translateSurface: true } : {}),
        } : {}),
    };
}
