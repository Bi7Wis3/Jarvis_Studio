// The pure parts of the build plate in the Print workspace: bed coordinates and the view, the instances as a list,
// changes to them, drag snapping and the plate's status line. Kept apart from React and three so they can be tested.
// Bed coordinates are the printer's (mm, Z up); the view is Y up with the bed's middle at its origin.

import {
    checkPlate, footprintHull, placedBox, placedHull, placePlate, turnedExtent, type BedVolume, type Extent, type PlateCheck, type PlateInstance,
    type PlateItem, type Quat,
} from '@jarvis/core/print';

type V3 = [number, number, number];

/** A bed point (printer coordinates) in the view: as the g-code preview has it (printModel gcodeToScene). */
export const bedToView = (p: readonly number[], centre: readonly number[]): V3 => [p[0] - centre[0], p[2], -(p[1] - centre[1])];

export const viewToBed = (v: readonly number[], centre: readonly number[]): V3 => [v[0] + centre[0], -v[2] + centre[1], v[1]];

/**
 * The matrix (three's column-major order) taking bed coordinates to the view: a quarter turn about X (bed Z to view Y,
 * bed Y to view -Z) after moving the bed's middle to the origin.
 */
export function bedMatrix(centre: readonly number[]): number[] {
    return [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -centre[0], 0, centre[1], 1];
}

/** A part's mesh points from the app's Y-up frame into its own frame Z up, as it is exported and printed. */
export function zUp(points: ArrayLike<number>): Float32Array {
    const out = new Float32Array(points.length);
    for (let i = 0; i + 2 < points.length; i += 3) {
        out[i] = points[i];
        out[i + 1] = -points[i + 2];
        out[i + 2] = points[i + 1];
    }
    return out;
}

/** The bed: the chosen printer's, or 200 mm each way. */
export const bedOf = (printer: { bed: [number, number, number]; bedOrigin: [number, number] } | null): BedVolume =>
    (printer ? { origin: printer.bedOrigin, size: printer.bed } : { origin: [0, 0], size: [200, 200, 200] });

export const bedCentre = (bed: BedVolume): [number, number] => [bed.origin[0] + bed.size[0] / 2, bed.origin[1] + bed.size[1] / 2];

// ---- The instances as a list ---------------------------------------------------------------------------------

/** One copy on the plate as the list and the view show it. */
export interface InstanceRef {
    /** `partId#index`. */
    key: string;
    partId: string;
    index: number;
    /** "Block 1". */
    name: string;
}

export const instanceKey = (partId: string, index: number): string => `${partId}#${index}`;

export function instanceList(plate: PlateItem[], nameOf: (partId: string) => string): InstanceRef[] {
    return plate.flatMap((item) => (item.instances ?? []).map((_, index) => ({ key: instanceKey(item.partId, index), partId: item.partId, index, name: `${nameOf(item.partId)} ${index + 1}` })));
}

export function instanceOf(plate: PlateItem[], key: string | null): PlateInstance | null {
    if (!key) {
        return null;
    }
    const [partId, index] = splitKey(key);
    return plate.find((p) => p.partId === partId)?.instances?.[index] ?? null;
}

const splitKey = (key: string): [string, number] => {
    const at = key.lastIndexOf('#');
    return [key.slice(0, at), Number(key.slice(at + 1))];
};

/** The selection once the plate has changed: kept while that copy is still there. */
export const keptSelection = (plate: PlateItem[], key: string | null): string | null => (instanceOf(plate, key) ? key : null);

/** The plate with one copy changed. */
export function withInstance(plate: PlateItem[], key: string, patch: Partial<PlateInstance>): PlateItem[] {
    const [partId, index] = splitKey(key);
    return plate.map((item) => (item.partId !== partId || !item.instances?.[index] ? item : {
        ...item, instances: item.instances.map((i, k) => (k === index ? tidyInstance({ ...i, ...patch }) : i)),
    }));
}

/** No lift key when it is 0, so a copy back on the bed is stored as one never lifted. */
function tidyInstance(i: PlateInstance): PlateInstance {
    const { lift, ...rest } = i;
    return lift ? { ...rest, lift } : rest;
}

/** The plate without one copy (the part goes when it was the last); the selection moves to the copy before it. */
export function withoutInstance(plate: PlateItem[], key: string): { plate: PlateItem[]; selected: string | null } {
    const [partId, index] = splitKey(key);
    const next: PlateItem[] = [];
    let selected: string | null = null;
    for (const item of plate) {
        if (item.partId !== partId) {
            next.push(item);
            continue;
        }
        if (item.copies <= 1) {
            continue;
        }
        const instances = (item.instances ?? []).filter((_, k) => k !== index);
        next.push({ ...item, copies: item.copies - 1, instances });
        selected = instances.length ? instanceKey(partId, Math.min(index, instances.length - 1)) : null;
    }
    return { plate: next, selected };
}

/** One more copy of the selected copy's part (the server places it beside the others); its key. */
export function withCopy(plate: PlateItem[], key: string): { plate: PlateItem[]; added: string } | null {
    const [partId] = splitKey(key);
    const item = plate.find((p) => p.partId === partId);
    if (!item) {
        return null;
    }
    return { plate: plate.map((p) => (p === item ? { ...p, copies: p.copies + 1 } : p)), added: instanceKey(partId, item.copies) };
}

/** The plate with a part's copies changed: copies taken away go from the end, new ones are placed by the server. */
export function withCopiesPlaced(plate: PlateItem[], partId: string, copies: number): PlateItem[] {
    return plate.map((p) => (p.partId !== partId ? p : { ...p, copies, ...(p.instances ? { instances: p.instances.slice(0, copies) } : {}) }));
}

// ---- Placing what is shown -------------------------------------------------------------------------------------

/**
 * The plate as the view shows it: every copy placed. Copies the saved job has not placed yet take the place the
 * server answered for them (it places old jobs and the assistant's), and failing that one worked out here from the
 * meshes loaded (`extentOf` null while a part's mesh is not; those copies are not shown yet).
 */
export function shownPlacements(plate: PlateItem[], answered: PlateItem[] | undefined, extentOf: (partId: string, q: Quat) => Extent | null,
    bed: BedVolume): PlateItem[] {
    const merged = plate.map((item) => {
        const have = item.instances ?? [];
        if (have.length >= item.copies) {
            return item;
        }
        const theirs = answered?.find((p) => p.partId === item.partId)?.instances ?? [];
        // Only when the server's agree with the copies placed here (same places so far).
        const agrees = theirs.length >= item.copies && have.every((h, k) => JSON.stringify(h) === JSON.stringify(theirs[k]));
        return agrees ? { ...item, instances: theirs.slice(0, item.copies) } : item;
    });
    return placePlate(merged, extentOf, bed);
}

/** True when the plate shown differs from the one saved (so slicing saves it first). */
export const plateDiffers = (shown: PlateItem[], saved: PlateItem[] | undefined): boolean => JSON.stringify(shown) !== JSON.stringify(saved ?? null);

// ---- Checks and the status line --------------------------------------------------------------------------------

/** What the plate needs of a part's mesh: its points in its own frame, Z up. */
export interface PartPoints {
    points: Float32Array;
}

export interface PlacedCopy extends InstanceRef {
    instance: PlateInstance;
    turned: Extent;
    box: Extent;
}

/** Each copy that can be placed with its box on the bed, and the plate's check. */
export function checkShown(plate: PlateItem[], shapes: Record<string, PartPoints | undefined>, nameOf: (partId: string) => string, bed: BedVolume,
    extentOf: (partId: string, q: Quat) => Extent | null): { copies: PlacedCopy[]; check: PlateCheck } {
    const copies: PlacedCopy[] = [];
    const hulls: [number, number][][] = [];
    for (const ref of instanceList(plate, nameOf)) {
        const instance = instanceOf(plate, ref.key)!;
        const shape = shapes[ref.partId];
        const turned = extentOf(ref.partId, instance.rotation);
        if (!shape || !turned) {
            continue;
        }
        copies.push({ ...ref, instance, turned, box: placedBox(turned, instance) });
        hulls.push(placedHull(footprintHull(shape.points, instance.rotation), turned, instance));
    }
    const check = checkPlate(copies.map((c, i) => ({ box: c.box, hull: hulls[i] })), bed);
    return { copies, check };
}

const names = (copies: PlacedCopy[], indexes: number[]) => indexes.map((i) => copies[i].name).join(', ');

/** "3 items on the plate", then any outside the bed, too tall or overlapping, named. */
export function plateStatus(copies: PlacedCopy[], check: PlateCheck): string {
    const count = `${copies.length} ${copies.length === 1 ? 'item' : 'items'} on the plate`;
    const parts = [count];
    if (check.outside.length) {
        parts.push(`outside the bed: ${names(copies, check.outside)}`);
    }
    if (check.tooTall.length) {
        parts.push(`too tall: ${names(copies, check.tooTall)}`);
    }
    if (check.overlaps.length) {
        parts.push(`overlapping: ${check.overlaps.map(([a, b]) => `${copies[a].name} and ${copies[b].name}`).join('; ')}`);
    }
    return parts.join('; ');
}

/** Why the plate cannot be sliced as it stands, or null. */
export function plateBlocker(copies: PlacedCopy[], check: PlateCheck): string | null {
    if (check.outside.length) {
        return `${names(copies, check.outside)} ${check.outside.length > 1 ? 'are' : 'is'} outside the bed: move ${check.outside.length > 1 ? 'them' : 'it'} or press Arrange`;
    }
    if (check.tooTall.length) {
        return `${names(copies, check.tooTall)} ${check.tooTall.length > 1 ? 'are' : 'is'} taller than the printer can print`;
    }
    return null;
}

/** The state of each copy for its colour in the view. */
export function copyStates(copies: PlacedCopy[], check: PlateCheck): Record<string, 'bad' | 'overlap' | 'ok'> {
    const out: Record<string, 'bad' | 'overlap' | 'ok'> = {};
    copies.forEach((c) => {
        out[c.key] = 'ok';
    });
    check.overlaps.flat().forEach((i) => {
        out[copies[i].key] = 'overlap';
    });
    [...check.outside, ...check.tooTall].forEach((i) => {
        out[copies[i].key] = 'bad';
    });
    return out;
}

// ---- Dragging --------------------------------------------------------------------------------------------------

export interface DragMods {
    /** Free: no snapping (Alt, as the app's other drags, or Ctrl). */
    free?: boolean;
    /** Coarse: ten times the step. */
    coarse?: boolean;
}

export const MOVE_STEP = 1;
export const TURN_STEP = 15;

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** A footprint middle dragged from `start` by `delta` on the bed: onto the 1 mm grid, or free. */
export function snapMove(start: readonly number[], delta: readonly number[], mods: DragMods = {}): [number, number] {
    const step = mods.coarse ? MOVE_STEP * 10 : MOVE_STEP;
    const snap = (v: number) => (mods.free ? round4(v) : round4(Math.round(v / step) * step));
    return [snap(start[0] + delta[0]), snap(start[1] + delta[1])];
}

/** Degrees turned on the ring: in 15° steps, or free (to 0.01°). */
export function snapTurn(degrees: number, mods: DragMods = {}): number {
    if (mods.free) {
        return Math.round(degrees * 100) / 100;
    }
    const step = mods.coarse ? 90 : TURN_STEP;
    return Math.round(degrees / step) * step;
}

/** The signed angle (degrees) from a to b about the bed's middle `c`, going counter-clockwise seen from above. */
export function angleBetween(c: readonly number[], a: readonly number[], b: readonly number[]): number {
    const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
    const b0 = Math.atan2(b[1] - c[1], b[0] - c[0]);
    let d = ((b0 - a0) * 180) / Math.PI;
    while (d > 180) {
        d -= 360;
    }
    while (d <= -180) {
        d += 360;
    }
    return d;
}

/** Where a view ray meets the bed's plane at height z, in bed coordinates; null when it runs along it or away. */
export function rayOnBed(origin: readonly number[], direction: readonly number[], centre: readonly number[], z = 0): [number, number] | null {
    const o = viewToBed(origin, centre);
    const d = [direction[0], -direction[2], direction[1]];
    if (Math.abs(d[2]) < 1e-9) {
        return null;
    }
    const t = (z - o[2]) / d[2];
    if (t < 0) {
        return null;
    }
    return [o[0] + d[0] * t, o[1] + d[1] * t];
}

/** The radius of the turning ring around a copy: past its footprint's corners. */
export const ringRadius = (turned: Extent): number =>
    Math.hypot(turned.max[0] - turned.min[0], turned.max[1] - turned.min[1]) / 2 + Math.max(4, 0.08 * Math.max(turned.max[0] - turned.min[0], turned.max[1] - turned.min[1]));

/** The extent of a part's points after a turn, kept for the turns seen last. */
export function extentCache(limit = 400): (key: string, points: Float32Array, q: Quat) => Extent {
    const kept = new Map<string, { points: Float32Array; extent: Extent }>();
    return (key, points, q) => {
        const k = `${key}|${q.join(',')}`;
        const hit = kept.get(k);
        if (hit && hit.points === points) {
            return hit.extent;
        }
        const extent = points.length ? turnedExtent(points, q) : { min: [0, 0, 0] as V3, max: [0, 0, 0] as V3 };
        kept.set(k, { points, extent });
        if (kept.size > limit) {
            kept.delete(kept.keys().next().value!);
        }
        return extent;
    };
}
