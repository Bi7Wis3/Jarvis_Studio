// The build plate: where each copy of a part stands on the printer's bed. Bed coordinates are the printer's own
// (mm, Z up, X and Y as the g-code has them). A part's own frame is its design frame turned Z up, as it is exported
// (exportStl ownFrame). An instance is stored as the middle of its footprint on the bed, a turn, and a lift; where
// that puts the mesh follows from the mesh itself, so the part rests on the bed (or `lift` above it) after any turn.

export type Quat = [number, number, number, number];
type V3 = [number, number, number];
type V2 = [number, number];

/** One copy of a part on the plate. */
export interface PlateInstance {
    /** The middle of its footprint (the box around it seen from above) on the bed, mm. */
    x: number;
    y: number;
    /** Its turn from the part's own frame, a unit quaternion [x, y, z, w]. */
    rotation: Quat;
    /** Height of its lowest point above the bed, mm; absent or 0 rests it on the bed. */
    lift?: number;
}

/** The printable box: the bed's lowest corner and its size X, Y, and the height Z. */
export interface BedVolume {
    origin: V2;
    size: V3;
}

/** A box, min and max corners. */
export interface Extent {
    min: V3;
    max: V3;
}

/** Thrown when a plate cannot be arranged; the message is plain words. */
export class PlateError extends Error { }

export const IDENTITY: Quat = [0, 0, 0, 1];
export const DEFAULT_GAP = 6;
const EPS = 1e-6;

// ---- Turns ---------------------------------------------------------------------------------------------------

export function quatNormalize(q: readonly number[]): Quat {
    const n = Math.hypot(q[0], q[1], q[2], q[3]);
    if (!(n > 1e-12) || !Number.isFinite(n)) {
        return [...IDENTITY];
    }
    // One sign for each turn (w >= 0), so equal turns compare equal.
    const s = q[3] < 0 ? -1 / n : 1 / n;
    return [q[0] * s, q[1] * s, q[2] * s, q[3] * s];
}

/** a after b: the turn b, then a. */
export function quatMultiply(a: readonly number[], b: readonly number[]): Quat {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ];
}

export function quatFromAxisAngle(axis: readonly number[], radians: number): Quat {
    const n = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    const s = Math.sin(radians / 2) / n;
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(radians / 2)];
}

export function quatRotate(q: readonly number[], v: readonly number[]): V3 {
    const [x, y, z, w] = q;
    // t = 2 q.xyz x v; v' = v + w t + q.xyz x t
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [
        v[0] + w * tx + (y * tz - z * ty),
        v[1] + w * ty + (z * tx - x * tz),
        v[2] + w * tz + (x * ty - y * tx),
    ];
}

/** The smallest turn taking the unit vector `from` to the unit vector `to`. */
export function quatFromUnitVectors(from: readonly number[], to: readonly number[]): Quat {
    const d = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
    if (d < -1 + 1e-9) {
        // Opposite: half a turn about any axis square to `from`.
        const axis = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const c = [from[1] * axis[2] - from[2] * axis[1], from[2] * axis[0] - from[0] * axis[2], from[0] * axis[1] - from[1] * axis[0]];
        return quatNormalize([c[0], c[1], c[2], 0]);
    }
    const c = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]];
    return quatNormalize([c[0], c[1], c[2], 1 + d]);
}

/** The rotation matrix of a turn, rows. */
export function quatMatrix(q: readonly number[]): [V3, V3, V3] {
    const [x, y, z, w] = q;
    return [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ];
}

const RAD = Math.PI / 180;
const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

/** Angles in degrees: turned about the bed's X, then its Y, then its Z (the axes stay put). */
export function quatFromAngles(degrees: readonly number[]): Quat {
    const qx = quatFromAxisAngle(AXES[0], degrees[0] * RAD);
    const qy = quatFromAxisAngle(AXES[1], degrees[1] * RAD);
    const qz = quatFromAxisAngle(AXES[2], degrees[2] * RAD);
    return quatNormalize(quatMultiply(qz, quatMultiply(qy, qx)));
}

/** The angles of a turn as quatFromAngles takes them, each in (-180, 180], the smaller of the two sets there are. */
export function quatToAngles(q: readonly number[]): V3 {
    const m = quatMatrix(quatNormalize(q));
    const sy = -m[2][0];
    let x: number;
    let y: number;
    let z: number;
    if (Math.abs(sy) < 1 - 1e-9) {
        y = Math.asin(sy);
        x = Math.atan2(m[2][1], m[2][2]);
        z = Math.atan2(m[1][0], m[0][0]);
    } else {
        // Straight up or down: X and Z turn about the same line; all of it goes to Z.
        y = sy > 0 ? Math.PI / 2 : -Math.PI / 2;
        x = 0;
        z = Math.atan2(-m[0][1], m[1][1]);
    }
    const tidy = (r: number) => {
        let d = r / RAD;
        d = ((d % 360) + 540) % 360 - 180;
        d = Math.abs(d - Math.round(d)) < 1e-9 ? Math.round(d) : d;
        return d <= -180 ? d + 360 : d === 0 ? 0 : d;
    };
    const one = [tidy(x), tidy(y), tidy(z)] as V3;
    // The same turn as (X + 180, 180 - Y, Z + 180): the one with the smaller angles reads better (a wedge laid on its
    // slope is "Y 146", not "X 180, Y 34, Z 180").
    const other = [tidy(x + Math.PI), tidy(Math.PI - y), tidy(z + Math.PI)] as V3;
    const size = (a: V3) => Math.abs(a[0]) + Math.abs(a[1]) + Math.abs(a[2]);
    return size(other) < size(one) - 1e-9 ? other : one;
}

/** A turn of `degrees` about the bed's X (0), Y (1) or Z (2) added after `q`. */
export const turnOnBed = (q: readonly number[], axis: 0 | 1 | 2, degrees: number): Quat =>
    quatNormalize(quatMultiply(quatFromAxisAngle(AXES[axis], degrees * RAD), q));

/** The turn after `q` that lays a face with outward normal `normal` (part's own frame) face down on the bed. */
export function layOnFace(q: readonly number[], normal: readonly number[]): Quat {
    const n = quatRotate(q, normal);
    const length = Math.hypot(n[0], n[1], n[2]);
    if (!(length > 1e-12)) {
        return quatNormalize(q);
    }
    const unit = n.map((c) => c / length);
    return quatNormalize(quatMultiply(quatFromUnitVectors(unit, [0, 0, -1]), q));
}

// ---- Extents ---------------------------------------------------------------------------------------------------

/** The box around a mesh's points (x, y, z, x, y, z, ...) after the turn q. */
export function turnedExtent(points: ArrayLike<number>, q: readonly number[]): Extent {
    const m = quatMatrix(q);
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < points.length; i += 3) {
        const x = points[i];
        const y = points[i + 1];
        const z = points[i + 2];
        for (let k = 0; k < 3; k++) {
            const v = m[k][0] * x + m[k][1] * y + m[k][2] * z;
            if (v < min[k]) {
                min[k] = v;
            }
            if (v > max[k]) {
                max[k] = v;
            }
        }
    }
    return { min, max };
}

/** The outline of a mesh seen from above after the turn q: its convex hull on the bed, counter-clockwise. */
export function footprintHull(points: ArrayLike<number>, q: readonly number[]): V2[] {
    const m = quatMatrix(q);
    const flat: V2[] = [];
    const seen = new Set<string>();
    for (let i = 0; i + 2 < points.length; i += 3) {
        const x = m[0][0] * points[i] + m[0][1] * points[i + 1] + m[0][2] * points[i + 2];
        const y = m[1][0] * points[i] + m[1][1] * points[i + 1] + m[1][2] * points[i + 2];
        const key = `${x.toFixed(5)},${y.toFixed(5)}`;
        if (!seen.has(key)) {
            seen.add(key);
            flat.push([x, y]);
        }
    }
    return convexHull(flat);
}

/** Andrew's monotone chain; counter-clockwise, no repeated first point. */
export function convexHull(points: V2[]): V2[] {
    const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) {
        return p;
    }
    const cross = (o: V2, a: V2, b: V2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: V2[] = [];
    for (const q of p) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) {
            lower.pop();
        }
        lower.push(q);
    }
    const upper: V2[] = [];
    for (let i = p.length - 1; i >= 0; i--) {
        const q = p[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) {
            upper.pop();
        }
        upper.push(q);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// ---- Placement -------------------------------------------------------------------------------------------------

/**
 * Where an instance puts its part: the turn's matrix and the shift after it, from the turned extent of the part's
 * points. The footprint's middle goes to (x, y) and the lowest point to Z = lift (the drop onto the bed).
 */
export function placementOf(turned: Extent, instance: PlateInstance): { rotation: [V3, V3, V3]; translation: V3 } {
    return {
        rotation: quatMatrix(instance.rotation),
        translation: [
            instance.x - (turned.min[0] + turned.max[0]) / 2,
            instance.y - (turned.min[1] + turned.max[1]) / 2,
            (instance.lift ?? 0) - turned.min[2],
        ],
    };
}

/** The 3MF build item transform of a placement: "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32", row vectors. */
export function threeMfTransform(placement: { rotation: [V3, V3, V3]; translation: V3 }): number[] {
    const r = placement.rotation;
    const t = placement.translation;
    return [r[0][0], r[1][0], r[2][0], r[0][1], r[1][1], r[2][1], r[0][2], r[1][2], r[2][2], t[0], t[1], t[2]];
}

/** The box an instance takes up on the bed, given its part's turned extent. */
export function placedBox(turned: Extent, instance: PlateInstance): Extent {
    const w = turned.max[0] - turned.min[0];
    const d = turned.max[1] - turned.min[1];
    const h = turned.max[2] - turned.min[2];
    const lift = instance.lift ?? 0;
    return { min: [instance.x - w / 2, instance.y - d / 2, lift], max: [instance.x + w / 2, instance.y + d / 2, lift + h] };
}

/** A turned footprint hull moved to where an instance stands. */
export function placedHull(hull: V2[], turned: Extent, instance: PlateInstance): V2[] {
    const dx = instance.x - (turned.min[0] + turned.max[0]) / 2;
    const dy = instance.y - (turned.min[1] + turned.max[1]) / 2;
    return hull.map(([x, y]) => [x + dx, y + dy]);
}

// ---- Checks ----------------------------------------------------------------------------------------------------

export interface PlacedShape {
    box: Extent;
    /** The footprint's outline on the bed (convex, counter-clockwise); the box's when absent. */
    hull?: V2[];
}

export interface PlateCheck {
    /** Indexes of shapes reaching past the bed's edge. */
    outside: number[];
    /** Indexes of shapes taller than the printer can print. */
    tooTall: number[];
    /** Pairs of shapes whose footprints overlap. */
    overlaps: [number, number][];
}

const boxHull = (box: Extent): V2[] => [[box.min[0], box.min[1]], [box.max[0], box.min[1]], [box.max[0], box.max[1]], [box.min[0], box.max[1]]];

/** True when two convex outlines overlap by more than a touch (separating axis test). */
export function hullsOverlap(a: V2[], b: V2[]): boolean {
    for (const poly of [a, b]) {
        for (let i = 0; i < poly.length; i++) {
            const p = poly[i];
            const q = poly[(i + 1) % poly.length];
            const nx = q[1] - p[1];
            const ny = p[0] - q[0];
            const len = Math.hypot(nx, ny);
            if (len < 1e-12) {
                continue;
            }
            const project = (pts: V2[]) => {
                let lo = Infinity;
                let hi = -Infinity;
                for (const v of pts) {
                    const t = (v[0] * nx + v[1] * ny) / len;
                    lo = Math.min(lo, t);
                    hi = Math.max(hi, t);
                }
                return [lo, hi];
            };
            const [alo, ahi] = project(a);
            const [blo, bhi] = project(b);
            if (ahi <= blo + 1e-4 || bhi <= alo + 1e-4) {
                return false;
            }
        }
    }
    return a.length > 0 && b.length > 0;
}

export function checkPlate(shapes: PlacedShape[], bed: BedVolume): PlateCheck {
    const lo = bed.origin;
    const hi = [bed.origin[0] + bed.size[0], bed.origin[1] + bed.size[1]];
    const outside: number[] = [];
    const tooTall: number[] = [];
    const overlaps: [number, number][] = [];
    shapes.forEach((s, i) => {
        if (s.box.min[0] < lo[0] - EPS || s.box.min[1] < lo[1] - EPS || s.box.max[0] > hi[0] + EPS || s.box.max[1] > hi[1] + EPS) {
            outside.push(i);
        }
        if (s.box.max[2] > bed.size[2] + EPS) {
            tooTall.push(i);
        }
    });
    for (let i = 0; i < shapes.length; i++) {
        for (let j = i + 1; j < shapes.length; j++) {
            const a = shapes[i].box;
            const b = shapes[j].box;
            if (a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1]) {
                continue;
            }
            if (hullsOverlap(shapes[i].hull ?? boxHull(a), shapes[j].hull ?? boxHull(b))) {
                overlaps.push([i, j]);
            }
        }
    }
    return { outside, tooTall, overlaps };
}

// ---- Arranging -------------------------------------------------------------------------------------------------

const mm = (v: number) => String(Number(v.toFixed(2)));

/**
 * Footprint middles for footprints of the given sizes (width X, depth Y), in rows, the largest first, the whole
 * block in the middle of the bed with `gap` between neighbours. Refuses in plain words what cannot fit.
 */
export function arrangeFootprints(sizes: { name: string; size: V2 }[], bed: BedVolume, gap = DEFAULT_GAP): V2[] {
    const [bw, bd] = [bed.size[0], bed.size[1]];
    for (const { name, size } of sizes) {
        if (size[0] > bw + EPS || size[1] > bd + EPS) {
            throw new PlateError(`"${name}" (${mm(size[0])} x ${mm(size[1])} mm) is larger than the bed (${mm(bw)} x ${mm(bd)} mm), even turned as it is`);
        }
    }
    const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].size[0] * sizes[b].size[1] - sizes[a].size[0] * sizes[a].size[1] || a - b);
    const rowsFor = (limit: number) => {
        const rows: { items: number[]; width: number; depth: number }[] = [];
        for (const i of order) {
            const [w, d] = sizes[i].size;
            const row = rows[rows.length - 1];
            if (row && row.width + gap + w <= limit + EPS) {
                row.items.push(i);
                row.width += gap + w;
                row.depth = Math.max(row.depth, d);
            } else {
                rows.push({ items: [i], width: w, depth: d });
            }
        }
        return rows;
    };
    const depthOf = (rows: { depth: number }[]) => rows.reduce((s, r) => s + r.depth, 0) + gap * Math.max(0, rows.length - 1);
    // A block about as wide as deep reads best; the whole bed's width when that does not fit.
    const area = sizes.reduce((s, { size }) => s + (size[0] + gap) * (size[1] + gap), 0);
    const widest = Math.max(0, ...sizes.map((s) => s.size[0]));
    let rows = rowsFor(Math.min(bw, Math.max(widest, Math.sqrt(area) * 1.5)));
    if (depthOf(rows) > bd + EPS) {
        rows = rowsFor(bw);
    }
    if (depthOf(rows) > bd + EPS) {
        throw new PlateError(`The parts do not fit on the bed with ${mm(gap)} mm between them: take some off the plate or make the gap smaller`);
    }
    const out: V2[] = sizes.map(() => [0, 0]);
    const cx = bed.origin[0] + bw / 2;
    let y = bed.origin[1] + bd / 2 + depthOf(rows) / 2;
    // The first (largest) row at the back, the rest towards the front.
    for (const row of rows) {
        let x = cx - row.width / 2;
        const middle = y - row.depth / 2;
        for (const i of row.items) {
            const [w] = sizes[i].size;
            out[i] = [x + w / 2, middle];
            x += w + gap;
        }
        y -= row.depth + gap;
    }
    return out;
}

/**
 * A free place for one more footprint of `size`: beside one already there, or in the bed's middle, the one nearest the
 * middle that keeps `gap` from the others and stays on the bed. The bed's middle when there is none (it then shows
 * as overlapping).
 */
export function freeSpot(taken: { min: readonly number[]; max: readonly number[] }[], size: V2, bed: BedVolume, gap = DEFAULT_GAP): V2 {
    const centre: V2 = [bed.origin[0] + bed.size[0] / 2, bed.origin[1] + bed.size[1] / 2];
    const [hw, hd] = [size[0] / 2, size[1] / 2];
    const fits = ([x, y]: V2) => x - hw >= bed.origin[0] - EPS && x + hw <= bed.origin[0] + bed.size[0] + EPS
        && y - hd >= bed.origin[1] - EPS && y + hd <= bed.origin[1] + bed.size[1] + EPS
        && taken.every((b) => x + hw + gap <= b.min[0] + EPS || b.max[0] + gap <= x - hw + EPS || y + hd + gap <= b.min[1] + EPS || b.max[1] + gap <= y - hd + EPS);
    const candidates: V2[] = [centre];
    for (const b of taken) {
        const [bx, by] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
        const right = b.max[0] + gap + hw;
        const left = b.min[0] - gap - hw;
        const back = b.max[1] + gap + hd;
        const front = b.min[1] - gap - hd;
        candidates.push([right, by], [left, by], [bx, back], [bx, front], [right, b.min[1] + hd], [left, b.min[1] + hd],
            [b.min[0] + hw, back], [b.min[0] + hw, front], [right, back], [left, front], [right, front], [left, back]);
    }
    const distance = (p: V2) => Math.hypot(p[0] - centre[0], p[1] - centre[1]);
    const best = candidates.filter(fits).sort((a, b) => distance(a) - distance(b))[0];
    if (best) {
        return best;
    }
    // Nothing beside the others: any free place, scanning outwards from the middle.
    const step = Math.max(1, Math.min(bed.size[0], bed.size[1]) / 100);
    const scan: V2[] = [];
    for (let x = bed.origin[0] + hw; x <= bed.origin[0] + bed.size[0] - hw + EPS; x += step) {
        for (let y = bed.origin[1] + hd; y <= bed.origin[1] + bed.size[1] - hd + EPS; y += step) {
            scan.push([x, y]);
        }
    }
    return scan.filter(fits).sort((a, b) => distance(a) - distance(b))[0] ?? centre;
}

/** A plate entry: a part and its copies, each copy placed once it has been. */
export interface PlacedItem {
    partId: string;
    copies: number;
    instances?: PlateInstance[];
}

/**
 * The plate with every copy placed. Copies that have no place yet get one: all of them arranged together when nothing
 * on the plate is placed yet (an old job, or one the assistant set), else each in a free place beside the others,
 * turned as the part's last placed copy. `extentOf` gives a part's extent after a turn, or null while its mesh is
 * not known (those copies stay unplaced). Copies past `copies` are dropped.
 */
export function placePlate<T extends PlacedItem>(plate: T[], extentOf: (partId: string, rotation: Quat) => Extent | null, bed: BedVolume,
    gap = DEFAULT_GAP, names: (partId: string) => string = (id) => id): (T & { instances: PlateInstance[] })[] {
    const trimmed = plate.map((item) => ({ ...item, instances: (item.instances ?? []).slice(0, item.copies) }));
    const missing = trimmed.some((item) => item.instances.length < item.copies);
    if (!missing) {
        return trimmed;
    }
    const placedAny = trimmed.some((item) => item.instances.length > 0);
    if (!placedAny) {
        const sized: { item: number; name: string; size: V2 }[] = [];
        trimmed.forEach((item, k) => {
            const extent = extentOf(item.partId, IDENTITY);
            if (!extent) {
                return;
            }
            for (let c = 0; c < item.copies; c++) {
                sized.push({ item: k, name: names(item.partId), size: [extent.max[0] - extent.min[0], extent.max[1] - extent.min[1]] });
            }
        });
        let spots: V2[];
        try {
            spots = arrangeFootprints(sized, bed, gap);
        } catch {
            // Too many to fit: all in the middle, shown as outside or overlapping until the user sorts them out.
            spots = sized.map(() => [bed.origin[0] + bed.size[0] / 2, bed.origin[1] + bed.size[1] / 2]);
        }
        sized.forEach((s, i) => {
            trimmed[s.item].instances.push({ x: spots[i][0], y: spots[i][1], rotation: [...IDENTITY] });
        });
        return trimmed;
    }
    const taken: Extent[] = [];
    for (const item of trimmed) {
        for (const instance of item.instances) {
            const extent = extentOf(item.partId, instance.rotation);
            if (extent) {
                taken.push(placedBox(extent, instance));
            }
        }
    }
    for (const item of trimmed) {
        const last = item.instances[item.instances.length - 1];
        const rotation: Quat = last ? [...last.rotation] : [...IDENTITY];
        const extent = extentOf(item.partId, rotation);
        if (!extent) {
            continue;
        }
        while (item.instances.length < item.copies) {
            const [x, y] = freeSpot(taken, [extent.max[0] - extent.min[0], extent.max[1] - extent.min[1]], bed, gap);
            const instance: PlateInstance = { x, y, rotation: [...rotation], ...(last?.lift ? { lift: last.lift } : {}) };
            item.instances.push(instance);
            taken.push(placedBox(extent, instance));
        }
    }
    return trimmed;
}

/** Every copy on the plate arranged afresh (turns and lifts kept). */
export function arrangePlate<T extends PlacedItem>(plate: T[], extentOf: (partId: string, rotation: Quat) => Extent, bed: BedVolume,
    gap = DEFAULT_GAP, names: (partId: string) => string = (id) => id): (T & { instances: PlateInstance[] })[] {
    const placed = placePlate(plate, extentOf, bed, gap, names);
    const sized: { item: number; copy: number; name: string; size: V2 }[] = [];
    placed.forEach((item, k) => item.instances.forEach((instance, c) => {
        const e = extentOf(item.partId, instance.rotation);
        sized.push({ item: k, copy: c, name: `${names(item.partId)} ${c + 1}`, size: [e.max[0] - e.min[0], e.max[1] - e.min[1]] });
    }));
    const spots = arrangeFootprints(sized, bed, gap);
    const out = placed.map((item) => ({ ...item, instances: item.instances.map((i) => ({ ...i })) }));
    sized.forEach((s, i) => {
        out[s.item].instances[s.copy].x = spots[i][0];
        out[s.item].instances[s.copy].y = spots[i][1];
    });
    return out;
}

/** What is wrong with a stored instance's own values, or null. */
export function instanceProblem(instance: PlateInstance): string | null {
    if (![instance.x, instance.y, ...instance.rotation].every(Number.isFinite)) {
        return 'A copy on the plate has a place that is not a number';
    }
    if (instance.lift !== undefined && !(instance.lift >= 0)) {
        return 'A copy cannot be lifted less than 0 mm';
    }
    if (Math.abs(Math.hypot(...instance.rotation) - 1) > 1e-3) {
        return 'A copy\'s turn must be a unit quaternion';
    }
    return null;
}
