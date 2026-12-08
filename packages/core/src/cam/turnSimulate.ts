// Turning simulation: the bar as a body of revolution. Along Z it is cut into thin slices (columns); each holds one
// ring of material, from an inner to an outer radius. Every move takes away what the insert sweeps through, its
// nose circles and the flat-sided body behind them, worked out exactly at each slice's middle (not by stepping along
// the move). The player's timeline (times, positions, operations) works as the milling simulation's.

import { unitScale, type Vec3 } from './job';
import {
    CELL_GOUGE, CELL_REST, CELL_TO_SIZE, type Collision, type CollisionKind, type Comparison, type Distances, type OperationSummary,
    type Position, type TimelineMove,
} from './simulate';
import type { Toolpath } from './toolpath';
import { isTurning, num, str, type CamTool } from './tools';
import { turnPathAt } from './turnEnvelope';
import { turnHoleAt, turnToolModel, type TurnPoint, type TurnProfile, type TurnStock } from './turning';

// ---- The cutter ----

export interface TurnCircle {
    z: number;
    x: number;
    r: number;
}

/** A turning tool in the lathe plane, relative to its programmed point (see turning.ts), X towards the tool's back. */
export interface TurnCutter {
    /** The nose circles. */
    circles: TurnCircle[];
    /** The insert's flat-sided body behind the nose as a convex polygon (z, x); empty for a round insert. */
    body: TurnPoint[];
    /** The holder (or the boring bar, or the grooving blade) as a convex polygon; null when the tool does not give it. */
    holder: TurnPoint[] | null;
    /** False for threading inserts: a thread is a helix, which a body of revolution cannot show. */
    cuts: boolean;
    /** Inside work: X is mirrored, the tool reaching outwards from the bore. */
    inside: boolean;
}

const RAD = Math.PI / 180;

/**
 * The insert and holder of a turning tool as the simulation cuts with them. General and boring inserts: the nose
 * circle and the two cutting edges at the holder's lead angle and the insert's end angle, as long as the insert's
 * sides less the nose. Grooving inserts: the width with its two corner radii, as deep as the insert's head length.
 * The holder is a rectangle from the holder's cutting width and head length beyond the insert (outside tools), the
 * bar from the cutting width along Z (boring), or the blade as wide as the insert (grooving).
 */
export function turnCutter(tool: CamTool, inside = false): TurnCutter {
    if (!isTurning(tool.type)) {
        throw new Error(`The turning simulation needs a turning tool, not a ${tool.type || 'tool without a type'}`);
    }
    const m = turnToolModel(tool, 0);
    const k = unitScale(tool);
    const r = m.noseRadius;
    const mirrored = inside || m.inside;
    const h = tool.turningHolder;
    const across = num(h, 'cutting-width') * k;
    const head = num(h, 'head-length') * k || across;
    let circles: TurnCircle[] = [];
    let body: TurnPoint[] = [];
    let holder: TurnPoint[] | null = null;
    let cuts = true;
    const ic = num(tool.insert, 'diameter', 6.35) * k;
    if (m.kind === 'grooving') {
        const w = m.width;
        const deep = Math.max(num(tool.insert, 'head-length') * k, r + 0.1) || 3 * w;
        circles = r > 0 ? (w - 2 * r > 1e-9 ? [{ z: r, x: r, r }, { z: w - r, x: r, r }] : [{ z: w / 2, x: r, r }]) : [];
        body = r > 0
            ? [{ z: 0, x: r }, { z: r, x: 0 }, { z: w - r, x: 0 }, { z: w, x: r }, { z: w, x: deep }, { z: 0, x: deep }]
            : [{ z: 0, x: 0 }, { z: w, x: 0 }, { z: w, x: deep }, { z: 0, x: deep }];
        if (head > 0 && across > 0) {
            holder = [{ z: 0, x: deep }, { z: w, x: deep }, { z: w, x: deep + head }, { z: 0, x: deep + head }];
        }
    } else if (m.kind === 'threading') {
        cuts = false;
        const half = Math.tan(m.threadAngle / 2 * RAD);
        const deep = Math.max(ic * 0.6, 1);
        body = [{ z: -deep * half, x: deep }, { z: 0, x: 0 }, { z: deep * half, x: deep }];
    } else {
        const C = { z: r, x: r };
        const shape = str(tool.insert, 'shape', 'C');
        if (m.includedAngle >= 180 || shape === 'R') {
            circles = [{ z: r, x: r, r }];
        } else {
            const L = m.leadAngle * RAD;
            const E = m.endAngle * RAD;
            const inc = m.includedAngle * RAD;
            const side = shape === 'T' ? ic * Math.sqrt(3) : ic / Math.sin(inc);
            const along = Math.max(side - (r > 0 ? r / Math.tan(inc / 2) : 0), 0.1);
            const tm = { z: C.z - r * Math.sin(L), x: C.x - r * Math.cos(L) };
            const tt = { z: C.z + r * Math.sin(E), x: C.x - r * Math.cos(E) };
            body = [tm, { z: tm.z - along * Math.cos(L), x: tm.x + along * Math.sin(L) }, { z: tt.z + along * Math.cos(E), x: tt.x + along * Math.sin(E) }, tt];
            if (r > 0) {
                circles = [{ z: r, x: r, r }];
            }
        }
        const xs = [...body.map((p) => p.x), ...circles.map((c) => c.x + c.r)];
        const zs = [...body.map((p) => p.z), ...circles.flatMap((c) => [c.z - c.r, c.z + c.r])];
        const top = Math.max(...xs);
        const front = Math.min(...zs);
        const back = Math.max(...zs);
        if (across > 0) {
            if (m.kind === 'boring') {
                // The bar runs along Z out of the bore: its far side the cutting width from the tip.
                const thick = Math.min(num(h, 'shank-width') * k || across / 2, across);
                const reach = Math.max(num(h, 'overall-length') * k, head, 10);
                holder = [{ z: back, x: across - thick }, { z: back, x: across }, { z: back + reach, x: across }, { z: back + reach, x: across - thick }];
            } else {
                holder = [{ z: front, x: top }, { z: front + across, x: top }, { z: front + across, x: top + head }, { z: front, x: top + head }];
            }
        }
    }
    if (mirrored) {
        const flip = (p: TurnPoint) => ({ z: p.z, x: -p.x });
        circles = circles.map((c) => ({ ...c, x: -c.x }));
        body = body.map(flip);
        holder = holder ? holder.map(flip) : null;
    }
    return { circles, body, holder, cuts, inside: mirrored };
}

// ---- Shapes swept along a move, cut by the line of one slice ----

type Span = [number, number];

/** X range of the circle of radius r swept from a to b, on the line Z = z. */
function capsuleSpan(z: number, a: TurnPoint, b: TurnPoint, r: number, out: Span): boolean {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of [a, b]) {
        const dz = z - p.z;
        if (Math.abs(dz) <= r) {
            const s = Math.sqrt(r * r - dz * dz);
            lo = Math.min(lo, p.x - s);
            hi = Math.max(hi, p.x + s);
        }
    }
    const ez = b.z - a.z;
    const ex = b.x - a.x;
    const L = Math.hypot(ez, ex);
    if (L > 1e-12) {
        const uz = ez / L;
        const ux = ex / L;
        const d = z - a.z;
        let p = -Infinity;
        let q = Infinity;
        // low <= c0 + c1 * x' <= high, x' = x - a.x
        const clip = (c0: number, c1: number, low: number, high: number) => {
            if (Math.abs(c1) < 1e-15) {
                if (c0 < low - 1e-12 || c0 > high + 1e-12) {
                    p = Infinity;
                }
                return;
            }
            let x1 = (low - c0) / c1;
            let x2 = (high - c0) / c1;
            if (x1 > x2) {
                [x1, x2] = [x2, x1];
            }
            p = Math.max(p, x1);
            q = Math.min(q, x2);
        };
        clip(d * uz, ux, 0, L);
        clip(-d * ux, uz, -r, r);
        if (p <= q) {
            lo = Math.min(lo, a.x + p);
            hi = Math.max(hi, a.x + q);
        }
    }
    out[0] = lo;
    out[1] = hi;
    return lo <= hi;
}

/** X range of a closed convex polygon on the line Z = z. */
function polygonSpan(z: number, poly: TurnPoint[], out: Span): boolean {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < poly.length; i++) {
        const p = poly[i];
        const q = poly[(i + 1) % poly.length];
        if ((p.z - z) * (q.z - z) > 0) {
            continue;
        }
        if (Math.abs(q.z - p.z) < 1e-15) {
            lo = Math.min(lo, p.x, q.x);
            hi = Math.max(hi, p.x, q.x);
        } else {
            const x = p.x + (z - p.z) * (q.x - p.x) / (q.z - p.z);
            lo = Math.min(lo, x);
            hi = Math.max(hi, x);
        }
    }
    out[0] = lo;
    out[1] = hi;
    return lo <= hi;
}

/** Convex hull, counter-clockwise (z across, x up). */
function hull(points: TurnPoint[]): TurnPoint[] {
    const pts = [...points].sort((a, b) => a.z - b.z || a.x - b.x);
    if (pts.length < 3) {
        return pts;
    }
    const cross = (o: TurnPoint, a: TurnPoint, b: TurnPoint) => (a.z - o.z) * (b.x - o.x) - (a.x - o.x) * (b.z - o.z);
    const lower: TurnPoint[] = [];
    for (const p of pts) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
            lower.pop();
        }
        lower.push(p);
    }
    const upper: TurnPoint[] = [];
    for (let i = pts.length - 1; i >= 0; i--) {
        const p = pts[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
            upper.pop();
        }
        upper.push(p);
    }
    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const at = (p: TurnPoint, o: TurnPoint): TurnPoint => ({ z: p.z + o.z, x: p.x + o.x });

/** A polygon swept from a to b: the hull of it at both ends. */
const swept = (poly: TurnPoint[], a: TurnPoint, b: TurnPoint): TurnPoint[] => hull([...poly.map((p) => at(p, a)), ...poly.map((p) => at(p, b))]);

// ---- The simulation ----

export interface TurnSimOperationInput {
    id: string;
    name: string;
    tool: CamTool;
    /** The lathe moves as a Toolpath (turnToolpath: [radius, 0, z]); operations with none are listed with no moves. */
    path: Toolpath | null;
    /** Spindle speed for the readout, rpm. */
    rpm?: number;
    /** The operation machines inside (a grooving tool there is mirrored). */
    inside?: boolean;
}

export interface TurnSimulationInput {
    stock: TurnStock;
    operations: TurnSimOperationInput[];
    /** Slice length along Z in mm (default 0.01); longer when the bar would need more than `maxColumns` slices. */
    resolution?: number;
    maxColumns?: number;
    /** mm/min for rapids. */
    rapidRate?: number;
    /** How far a rapid may reach into the stock before it counts (mm). */
    rapidTolerance?: number;
    /** Memory for stored copies of the stock used when going backward. */
    checkpointBytes?: number;
}

const MAX_COLLISIONS = 2000;
const zero = (): Distances => ({ cuttingDistance: 0, cuttingTime: 0, rapidDistance: 0, rapidTime: 0, dwellTime: 0, time: 0 });

export class TurnSimulation {
    readonly kind = 'turn';
    readonly stock: TurnStock;
    /** Slices along Z: slice i spans z0 + i * dz to z0 + (i + 1) * dz, from the bar's back to its front. */
    readonly z0: number;
    readonly dz: number;
    readonly columns: number;
    /** Material in each slice: from inner to outer radius (none when outer <= inner). */
    readonly outer: Float64Array;
    readonly inner: Float64Array;
    /** Which operation last cut each slice: 0 uncut, otherwise the operation's index + 1. */
    readonly owner: Uint16Array;
    readonly moves: TimelineMove[] = [];
    readonly operations: OperationSummary[] = [];
    readonly totals: Distances = zero();
    readonly rapidRate: number;
    readonly rapidTolerance: number;
    readonly cutters: (TurnCutter | null)[] = [];
    readonly checkpointEvery: number;

    private readonly initialOuter: Float64Array;
    private readonly initialInner: Float64Array;
    private pos: Position = { index: 0, fraction: 0 };
    private readonly checkpointAt = new Set<number>();
    private readonly checkpoints = new Map<number, { outer: Float64Array; inner: Float64Array; owner: Uint16Array }>();
    private readonly found = new Map<string, Collision>();
    private collisionList: Collision[] | null = [];
    private dirty: [number, number] | null = null;
    private readonly span: Span = [0, 0];

    constructor(input: TurnSimulationInput) {
        const s = input.stock;
        this.stock = s;
        this.rapidRate = input.rapidRate && input.rapidRate > 0 ? input.rapidRate : 1500;
        this.rapidTolerance = input.rapidTolerance ?? 0.01;
        const length = s.zFront - s.zBack;
        const max = input.maxColumns ?? 200000;
        const wanted = input.resolution && input.resolution > 0 ? input.resolution : 0.01;
        this.columns = Math.max(2, Math.min(max, Math.ceil(length / wanted - 1e-9)));
        this.dz = length / this.columns;
        this.z0 = s.zBack;
        this.initialOuter = new Float64Array(this.columns).fill(s.diameter / 2);
        this.initialInner = new Float64Array(this.columns);
        for (let i = 0; i < this.columns; i++) {
            this.initialInner[i] = turnHoleAt(s, this.zAt(i));
        }
        this.outer = this.initialOuter.slice();
        this.inner = this.initialInner.slice();
        this.owner = new Uint16Array(this.columns);

        let clock = 0;
        input.operations.forEach((op, o) => {
            let cutter: TurnCutter | null = null;
            let error: string | null = null;
            try {
                cutter = turnCutter(op.tool, op.inside);
            } catch (e) {
                error = e instanceof Error ? e.message : String(e);
            }
            this.cutters.push(cutter);
            const summary: OperationSummary = {
                id: op.id, name: op.name, tool: op.tool, rpm: op.rpm ?? null, firstMove: this.moves.length, endMove: this.moves.length,
                startTime: clock, error: error ?? (op.path ? null : 'No toolpath'), ...zero(),
            };
            const path = cutter ? op.path?.moves ?? [] : [];
            path.forEach((m, i) => {
                // The tool arrives at the first point from the tool change: no time, no cut.
                const entry = i === 0;
                const from: Vec3 = entry ? [m.to[0], m.to[1], m.to[2]] : path[i - 1].to;
                const length = entry ? 0 : Math.hypot(m.to[0] - from[0], m.to[2] - from[2]);
                const rapid = m.kind === 'rapid' && !(m.feed && m.feed > 0);
                const rate = m.feed && m.feed > 0 ? m.feed : this.rapidRate;
                let duration = entry ? 0 : m.kind === 'dwell' ? Math.max(0, m.seconds ?? 0) : length / rate * 60;
                if (!Number.isFinite(duration)) {
                    duration = 0;
                }
                if (!entry) {
                    if (m.kind === 'dwell') {
                        summary.dwellTime += duration;
                    } else if (m.kind === 'rapid') {
                        summary.rapidDistance += length;
                        summary.rapidTime += duration;
                    } else {
                        summary.cuttingDistance += length;
                        summary.cuttingTime += duration;
                    }
                }
                this.moves.push({
                    operation: o, moveIndex: i, kind: m.kind, from, to: [m.to[0], m.to[1], m.to[2]], ...(m.feed !== undefined ? { feed: m.feed } : {}),
                    rapid, entry, length, duration, start: clock,
                });
                clock += duration;
            });
            summary.endMove = this.moves.length;
            summary.time = summary.cuttingTime + summary.rapidTime + summary.dwellTime;
            for (const key of Object.keys(this.totals) as (keyof Distances)[]) {
                this.totals[key] += summary[key];
            }
            this.operations.push(summary);
        });

        const budget = input.checkpointBytes ?? 64 * 1024 * 1024;
        const each = this.columns * 18;
        const extra = Math.max(4, Math.min(400, Math.floor(budget / each) - this.operations.length));
        this.checkpointEvery = Math.max(50, Math.ceil(this.moves.length / extra));
        for (const op of this.operations) {
            this.checkpointAt.add(op.firstMove);
        }
        for (let k = this.checkpointEvery; k < this.moves.length; k += this.checkpointEvery) {
            this.checkpointAt.add(k);
        }
        this.checkpointAt.delete(0);
    }

    /** The radius of the stock's hole at a slice before any cutting (0 where the bar is solid). */
    holeAt(i: number): number {
        return this.initialInner[i];
    }

    /** Z of the middle of a slice. */
    zAt(i: number): number {
        return this.z0 + (i + 0.5) * this.dz;
    }

    /** The slice holding a Z, or -1 off the bar. */
    columnAt(z: number): number {
        const i = Math.floor((z - this.z0) / this.dz);
        return i >= 0 && i < this.columns ? i : -1;
    }

    get position(): Position {
        return { ...this.pos };
    }

    get totalTime(): number {
        return this.totals.time;
    }

    /** The slice length: what to quote as the accuracy along Z. */
    get cellSize(): number {
        return this.dz;
    }

    get collisions(): Collision[] {
        if (!this.collisionList) {
            this.collisionList = [...this.found.values()].sort((a, b) => a.move - b.move || a.kind.localeCompare(b.kind));
        }
        return this.collisionList;
    }

    get collisionsCapped(): boolean {
        return this.found.size >= MAX_COLLISIONS;
    }

    /** The changed slices since the last call, [first, last] inclusive, or null. */
    takeDirty(): [number, number] | null {
        const d = this.dirty;
        this.dirty = null;
        return d;
    }

    timeAt(index: number, fraction = 0): number {
        if (index >= this.moves.length) {
            return this.totals.time;
        }
        if (index < 0) {
            return 0;
        }
        const m = this.moves[index];
        return m.start + m.duration * Math.min(1, Math.max(0, fraction));
    }

    positionAt(seconds: number): Position {
        const n = this.moves.length;
        if (!(seconds > 0) || !n) {
            return { index: 0, fraction: 0 };
        }
        if (seconds >= this.totals.time) {
            return { index: n, fraction: 0 };
        }
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (this.moves[mid].start <= seconds) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        const m = this.moves[lo];
        const fraction = m.duration > 0 ? Math.min(1, (seconds - m.start) / m.duration) : 1;
        return fraction >= 1 ? { index: lo + 1, fraction: 0 } : { index: lo, fraction };
    }

    operationAt(index: number): number {
        if (!this.moves.length) {
            return -1;
        }
        return this.moves[Math.min(index, this.moves.length - 1)].operation;
    }

    /** The programmed point as [radius, 0, z], or null when there are no moves. */
    toolPosition(): Vec3 | null {
        const n = this.moves.length;
        if (!n) {
            return null;
        }
        if (this.pos.index >= n) {
            return [...this.moves[n - 1].to];
        }
        const m = this.moves[this.pos.index];
        const f = this.pos.fraction;
        return [0, 1, 2].map((k) => m.from[k] + (m.to[k] - m.from[k]) * f) as Vec3;
    }

    currentMove(): TimelineMove | null {
        const n = this.moves.length;
        return n ? this.moves[Math.min(this.pos.index, n - 1)] : null;
    }

    reset(): void {
        this.outer.set(this.initialOuter);
        this.inner.set(this.initialInner);
        this.owner.fill(0);
        this.pos = { index: 0, fraction: 0 };
        this.dirty = [0, this.columns - 1];
    }

    advanceTo(index: number, fraction = 0): void {
        const n = this.moves.length;
        let target: Position = { index: Math.max(0, Math.floor(index)), fraction: Math.min(1, Math.max(0, fraction || 0)) };
        if (target.fraction >= 1) {
            target = { index: target.index + 1, fraction: 0 };
        }
        if (target.index >= n) {
            target = { index: n, fraction: 0 };
        }
        const cur = this.pos;
        if (target.index < cur.index || (target.index === cur.index && target.fraction < cur.fraction)) {
            this.restoreBefore(target.index);
        }
        while (this.pos.index < target.index) {
            const i = this.pos.index;
            this.cutMove(i, this.pos.fraction, 1);
            this.pos = { index: i + 1, fraction: 0 };
            if (this.checkpointAt.has(i + 1) && !this.checkpoints.has(i + 1)) {
                this.checkpoints.set(i + 1, { outer: this.outer.slice(), inner: this.inner.slice(), owner: this.owner.slice() });
            }
        }
        if (target.index < n && target.fraction > this.pos.fraction) {
            this.cutMove(target.index, this.pos.fraction, target.fraction);
            this.pos = { index: target.index, fraction: target.fraction };
        }
    }

    seek(seconds: number): void {
        const p = this.positionAt(seconds);
        this.advanceTo(p.index, p.fraction);
    }

    private restoreBefore(index: number): void {
        let best = -1;
        for (const k of this.checkpoints.keys()) {
            if (k <= index && k > best) {
                best = k;
            }
        }
        if (best < 0) {
            this.reset();
            return;
        }
        const c = this.checkpoints.get(best)!;
        this.outer.set(c.outer);
        this.inner.set(c.inner);
        this.owner.set(c.owner);
        this.pos = { index: best, fraction: 0 };
        this.dirty = [0, this.columns - 1];
    }

    private mark(i: number): void {
        if (!this.dirty) {
            this.dirty = [i, i];
        } else {
            this.dirty[0] = Math.min(this.dirty[0], i);
            this.dirty[1] = Math.max(this.dirty[1], i);
        }
    }

    private report(kind: CollisionKind, move: number, operation: number, where: Vec3, depth: number): void {
        const key = `${kind}:${move}`;
        const had = this.found.get(key);
        if (had) {
            if (depth > had.depth) {
                had.depth = depth;
                had.at = where;
            }
            return;
        }
        if (this.found.size < MAX_COLLISIONS) {
            this.found.set(key, { kind, move, operation, at: where, depth });
            this.collisionList = null;
        }
    }

    private cutMove(index: number, f0: number, f1: number): void {
        const m = this.moves[index];
        const c = this.cutters[m.operation];
        if (!c || m.kind === 'dwell' || m.entry || f1 <= f0) {
            return;
        }
        const a: TurnPoint = { z: m.from[2] + (m.to[2] - m.from[2]) * f0, x: m.from[0] + (m.to[0] - m.from[0]) * f0 };
        const b: TurnPoint = { z: m.from[2] + (m.to[2] - m.from[2]) * f1, x: m.from[0] + (m.to[0] - m.from[0]) * f1 };
        if (c.cuts) {
            this.cutSegment(a, b, c, m.operation, index, m.rapid);
        }
        if (c.holder) {
            this.checkHolder(a, b, c.holder, m.operation, index);
        }
    }

    /** The slices a set of shapes swept from a to b can reach. */
    private range(a: TurnPoint, b: TurnPoint, circles: TurnCircle[], polys: TurnPoint[][]): [number, number] | null {
        let lo = Infinity;
        let hi = -Infinity;
        for (const c of circles) {
            lo = Math.min(lo, a.z + c.z - c.r, b.z + c.z - c.r);
            hi = Math.max(hi, a.z + c.z + c.r, b.z + c.z + c.r);
        }
        for (const poly of polys) {
            for (const p of poly) {
                lo = Math.min(lo, p.z);
                hi = Math.max(hi, p.z);
            }
        }
        if (!(lo <= hi)) {
            return null;
        }
        const i0 = Math.max(0, Math.ceil((lo - this.z0) / this.dz - 0.5));
        const i1 = Math.min(this.columns - 1, Math.floor((hi - this.z0) / this.dz - 0.5));
        return i0 <= i1 ? [i0, i1] : null;
    }

    /** Takes away what the insert sweeps from a to b in each slice. */
    private cutSegment(a: TurnPoint, b: TurnPoint, c: TurnCutter, op: number, move: number, rapid: boolean): void {
        const body = c.body.length >= 3 ? swept(c.body, a, b) : [];
        const range = this.range(a, b, c.circles, body.length ? [body] : []);
        if (!range) {
            return;
        }
        const span = this.span;
        let rapidDepth = 0;
        let rapidAt: Vec3 | null = null;
        for (let i = range[0]; i <= range[1]; i++) {
            const out = this.outer[i];
            const inn = this.inner[i];
            if (out <= inn) {
                continue;
            }
            const z = this.zAt(i);
            let lo = Infinity;
            let hi = -Infinity;
            for (const circle of c.circles) {
                if (capsuleSpan(z, { z: a.z + circle.z, x: a.x + circle.x }, { z: b.z + circle.z, x: b.x + circle.x }, circle.r, span)) {
                    lo = Math.min(lo, span[0]);
                    hi = Math.max(hi, span[1]);
                }
            }
            if (body.length >= 3 && polygonSpan(z, body, span)) {
                lo = Math.min(lo, span[0]);
                hi = Math.max(hi, span[1]);
            }
            if (!(lo <= hi)) {
                continue;
            }
            // The swept shape on this side of the centre line, and the part of it past the centre on the other.
            let removed = this.subtract(i, lo, hi, c.inside);
            if (lo < 0) {
                removed = Math.max(removed, this.subtract(i, -hi, -lo, c.inside));
            }
            if (removed > 0) {
                this.owner[i] = op + 1;
                this.mark(i);
                if (rapid && removed > rapidDepth) {
                    rapidDepth = removed;
                    rapidAt = [Math.max(0, (lo + hi) / 2), 0, z];
                }
            }
        }
        if (rapidAt && rapidDepth > this.rapidTolerance) {
            this.report('rapid into stock', move, op, rapidAt, rapidDepth);
        }
    }

    /**
     * Takes radii lo to hi out of a slice's ring; returns how much went. A cut wholly inside the ring (which only a
     * tool deep in the material makes) clears to the tool's back: everything outside it for an outside tool, inside
     * it for an inside one.
     */
    private subtract(i: number, lo: number, hi: number, inside: boolean): number {
        const out = this.outer[i];
        const inn = this.inner[i];
        const a = Math.max(lo, 0);
        if (hi <= inn + 1e-12 || a >= out - 1e-12 || hi <= a) {
            return 0;
        }
        if (a <= inn && hi >= out) {
            this.outer[i] = inn;
            return out - inn;
        }
        if (a <= inn) {
            this.inner[i] = hi;
            return hi - inn;
        }
        if (hi >= out) {
            this.outer[i] = a;
            return out - a;
        }
        if (inside) {
            this.inner[i] = hi;
            return hi - inn;
        }
        this.outer[i] = a;
        return out - a;
    }

    /** The holder swept from a to b against the stock: reported, never cutting. */
    private checkHolder(a: TurnPoint, b: TurnPoint, holder: TurnPoint[], op: number, move: number): void {
        const poly = swept(holder, a, b);
        const range = this.range(a, b, [], [poly]);
        if (!range) {
            return;
        }
        const span = this.span;
        let depth = 0;
        let where: Vec3 | null = null;
        for (let i = range[0]; i <= range[1]; i++) {
            const out = this.outer[i];
            const inn = this.inner[i];
            if (out <= inn) {
                continue;
            }
            const z = this.zAt(i);
            if (!polygonSpan(z, poly, span)) {
                continue;
            }
            const [lo, hi] = span;
            // Material from inn to out on both sides of the centre line.
            for (const [p, q] of [[lo, hi], [-hi, -lo]]) {
                const overlap = Math.min(out, q) - Math.max(inn, p);
                if (overlap > 1e-3 && overlap > depth) {
                    depth = overlap;
                    where = [Math.max(inn, p), 0, z];
                }
            }
        }
        if (where) {
            this.report('holder into stock', move, op, where, depth);
        }
    }
}

// ---- Against the part ----

/**
 * The simulated bar against the part's turned outline, slice by slice within the part's length: to size within the
 * tolerance, material left, or gouged (cut inside the outline, or the bore cut bigger; the stock's own hole does not
 * count). `deepest` gives the radius
 * as x and the Z as y. Slices in front of and behind the part (the facing stock, the bar in the chuck) are not
 * compared.
 */
export function turnCompare(sim: TurnSimulation, profile: TurnProfile, tolerance: number): Comparison {
    const n = sim.columns;
    const state = new Uint8Array(n);
    const tol = Math.max(0, tolerance);
    const outer = profile.outer;
    const front = outer[0].z;
    const back = outer[outer.length - 1].z;
    const bore = profile.inner;
    let gougeCells = 0;
    let restCells = 0;
    let restVolume = 0;
    let deepest: Comparison['deepest'] = null;
    for (let i = 0; i < n; i++) {
        const z = sim.zAt(i);
        if (z > front || z < back) {
            continue;
        }
        const ro = Math.max(0, turnPathAt(outer, z, 'max'));
        let ri = 0;
        if (bore && z <= bore[0].z && z >= bore[bore.length - 1].z) {
            ri = Math.max(0, Math.min(ro, turnPathAt(bore, z, 'max')));
        }
        const out = sim.outer[i];
        const inn = sim.inner[i];
        const empty = out <= inn;
        // Where the stock's own hole is wider than the part's bore (the part read from its mesh rounds a floor into
        // a slope one slice long), nothing was cut: not a gouge.
        const hole = sim.holeAt(i);
        // How far the stock is inside the part's outline, and how much stands outside it.
        const gouge = empty ? ro - Math.max(ri, hole) : Math.max(ro - out, inn - Math.max(ri, hole));
        if (gouge > tol) {
            state[i] = CELL_GOUGE;
            gougeCells++;
            if (!deepest || gouge > deepest.depth) {
                deepest = { depth: gouge, x: empty ? ro : ro - out >= inn - ri ? out : inn, y: z };
            }
            continue;
        }
        const restOut = empty ? 0 : out - ro;
        const restIn = empty ? 0 : Math.max(ri, hole) - inn;
        if (restOut > tol || restIn > tol) {
            state[i] = CELL_REST;
            restCells++;
            restVolume += Math.PI * sim.dz * ((restOut > 0 ? out * out - ro * ro : 0) + (restIn > 0 ? Math.max(ri, hole) ** 2 - inn * inn : 0));
        } else {
            state[i] = CELL_TO_SIZE;
        }
    }
    return { state, gougeCells, deepest, restCells, restVolume };
}

/**
 * The bar's half section now, for drawing it revolved: one closed outline (z, radius) per run of slices with
 * material, round from the front along the outside, down the back, and forward along the bore. Each point carries
 * its slice. Points along straight runs are left out.
 */
export function turnStockOutlines(sim: TurnSimulation, key: (column: number) => number = () => 0): { z: number; r: number; column: number }[][] {
    const runs: { z: number; r: number; column: number }[][] = [];
    let i = sim.columns - 1;
    while (i >= 0) {
        if (sim.outer[i] <= sim.inner[i] + 1e-9) {
            i--;
            continue;
        }
        let j = i;
        while (j - 1 >= 0 && sim.outer[j - 1] > sim.inner[j - 1] + 1e-9) {
            j--;
        }
        // Slices i (front) down to j (back).
        const top: { z: number; r: number; column: number }[] = [];
        const bottom: { z: number; r: number; column: number }[] = [];
        const zFront = sim.z0 + (i + 1) * sim.dz;
        const zBack = sim.z0 + j * sim.dz;
        top.push({ z: zFront, r: sim.outer[i], column: i });
        for (let k = i; k >= j; k--) {
            top.push({ z: sim.zAt(k), r: sim.outer[k], column: k });
            bottom.push({ z: sim.zAt(k), r: sim.inner[k], column: k });
        }
        top.push({ z: zBack, r: sim.outer[j], column: j });
        bottom.push({ z: zBack, r: sim.inner[j], column: j });
        const outline = [{ z: zFront, r: sim.inner[i], column: i }, ...lean(top, key), ...lean(bottom, key).reverse()];
        runs.push(outline);
        i = j - 1;
    }
    return runs;
}

/** Leaves out points in the middle of straight runs, keeping those where `key` (a colour) changes. */
function lean(points: { z: number; r: number; column: number }[], key: (column: number) => number): { z: number; r: number; column: number }[] {
    if (points.length < 3) {
        return points;
    }
    const out = [points[0]];
    for (let k = 1; k < points.length - 1; k++) {
        const a = out[out.length - 1];
        const p = points[k];
        const b = points[k + 1];
        const cross = (p.z - a.z) * (b.r - a.r) - (p.r - a.r) * (b.z - a.z);
        if (Math.abs(cross) > 1e-9 * Math.max(1, Math.abs(b.z - a.z)) || key(p.column) !== key(a.column) || key(p.column) !== key(b.column)) {
            out.push(p);
        }
    }
    out.push(points[points.length - 1]);
    return out;
}
