// Limits on where a 3D strategy cuts: a machining boundary seen along the tool (the model's box, the part's outline,
// or the closed outlines of chosen sketches, moved by the tool's radius and an offset), a range of slopes of the
// surface under the tool, and rest machining (only where a larger tool, or for the two roughing strategies the job's
// earlier operations, left material). Passes are cut exactly where they cross the boundary.

import ClipperLib from 'clipper-lib';
import type { P2 } from './geometry';
import { BOUNDARY_CONTAINMENTS, BOUNDARY_MODES, type CamOperation, type JobGeometry, type MachiningBoundary, type OperationBase, type RestMachining, type SlopeLimit, type Vec3 } from './job';
import { insideRegion, offsetRegions, oriented, type Region2 } from './offset';
import { cellAt, cellSize, stockHeights, type Grid, type ToolProfile } from './simulate';
import { dropField, growField, levelRegions, maskRegions, padSurface, toolEnd, unionLoops, type Surface3d, type ToolEnd } from './surface3d';
import { exactDrop, type TriangleIndex } from './dropExact';

/** The strategies that take a machining boundary. */
export const BOUNDARY_TYPES: readonly CamOperation['type'][] = [
    'parallel3d', 'radial3d', 'scallop3d', 'spiral3d', 'morphedSpiral3d', 'pencil3d', 'morph3d', 'project3d', 'contour3d', 'ramp3d', 'pocket3d', 'horizontal3d', 'adaptive3d',
];
/** The level clearing strategies: they cut whole areas at each level. */
const CLEARING: readonly CamOperation['type'][] = ['pocket3d', 'horizontal3d', 'adaptive3d'];
/** The strategies that take slope limits: those that follow the surface (not the level clearing ones). */
export const SLOPE_TYPES: readonly CamOperation['type'][] = BOUNDARY_TYPES.filter((t) => !CLEARING.includes(t));
export const takesBoundary = (op: Pick<CamOperation, 'type'>): boolean => BOUNDARY_TYPES.includes(op.type);
export const takesSlope = (op: Pick<CamOperation, 'type'>): boolean => SLOPE_TYPES.includes(op.type);
/** The strategies that take rest machining: those with slope limits, and the two roughing ones. */
export const REST_TYPES: readonly CamOperation['type'][] = [...SLOPE_TYPES, 'pocket3d', 'adaptive3d'];
/** The strategies whose rest material can also come from the job's earlier operations: all that take rest machining. */
export const REST_SOURCE_TYPES: readonly CamOperation['type'][] = REST_TYPES;
export const takesRest = (op: Pick<CamOperation, 'type'>): boolean => REST_TYPES.includes(op.type);
export const takesRestSource = (op: Pick<CamOperation, 'type'>): boolean => REST_SOURCE_TYPES.includes(op.type);
/** Whether rest material is the stock the job's earlier operations leave (all of them, or the chosen ones). */
export const fromEarlier = (rest: RestMachining | null | undefined): boolean => rest?.source === 'previous' || rest?.source === 'operations';
/** Whether an operation's rest material is the stock earlier operations leave. */
export const restFromPrevious = (op: Pick<OperationBase, 'rest'>): boolean => fromEarlier(op.rest);
/**
 * The earlier operations whose cuts make an operation's rest material, from the ids of the job's operations above it
 * in order: all of them, or with source 'operations' the chosen ones (at least one of which must be above it).
 */
export function restOperationIds(rest: RestMachining, above: string[]): string[] {
    if (rest.source !== 'operations') {
        return above;
    }
    const chosen = above.filter((id) => rest.operations?.includes(id));
    if (!chosen.length) {
        throw new Error('Choose at least one operation above this one in the job (not suppressed) for the rest material');
    }
    return chosen;
}

export const newBoundary = (): MachiningBoundary => ({ mode: 'none', containment: 'center', offset: 0 });
export const newSlope = (): SlopeLimit => ({ on: false, from: 0, to: 90 });
/** Rest machining as first ticked: after a flat end mill twice as wide as this operation's tool. */
export const newRest = (diameter: number): RestMachining => ({ diameter: Number((2 * diameter).toFixed(4)), cornerRadius: 0, stockToLeave: 0 });

/** Where the tool's centre finds rest material, cell by cell (see restArea). */
export interface RestMask {
    grid: Grid;
    mask: Uint8Array;
}

/** What a strategy puts into its run context: the regions the tool's centre may cut in, the slope range, the rest areas. */
export interface Limits {
    allowed?: Region2[];
    slope?: { from: number; to: number };
    rest?: RestMask;
}

/** The operation's own tool for working out rest material: its end and the stock it leaves. */
export interface OwnTool {
    profile: ToolProfile;
    radial: number;
    axial: number;
    /** The stock the job's earlier operations leave, for rest material from them. */
    before?: StandingStock;
}

// ---- The boundary ----

const SCALE = 1e7;
const toPath = (loop: P2[]): ClipperLib.Path => loop.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path: ClipperLib.Path): P2[] => path.map((p) => [p.X / SCALE, p.Y / SCALE] as P2);

function fromTree(tree: ClipperLib.PolyTree): Region2[] {
    const out: Region2[] = [];
    const visit = (node: ClipperLib.PolyNode) => {
        const outer = fromPath(node.Contour());
        const holes: P2[][] = [];
        for (const h of node.Childs()) {
            const hole = fromPath(h.Contour());
            if (hole.length >= 3) {
                holes.push(oriented(hole, false));
            }
            h.Childs().forEach(visit);
        }
        if (outer.length >= 3) {
            out.push({ outer: oriented(outer, true), holes });
        }
    };
    tree.Childs().forEach(visit);
    return out;
}

/** Closed outlines as regions, each one inside another a hole in it, one inside that an island again. */
export function selectionRegions(loops: P2[][]): Region2[] {
    const c = new ClipperLib.Clipper(0);
    c.AddPaths(loops.filter((l) => l.length >= 3).map(toPath), ClipperLib.PolyType.ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    c.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
    return fromTree(tree);
}

/** Whether a point is under any triangle of the part, seen along the tool (upright triangles are lines and count for nothing). */
export function coveredBy(index: TriangleIndex): (x: number, y: number) => boolean {
    const { tris, box, size, x0, y0, nx, ny, start, list } = index;
    return (x, y) => {
        const i = Math.floor((x - x0) / size);
        const j = Math.floor((y - y0) / size);
        if (i < 0 || j < 0 || i >= nx || j >= ny) {
            return false;
        }
        const k = j * nx + i;
        for (let s = start[k]; s < start[k + 1]; s++) {
            const t = list[s];
            const b = 5 * t;
            if (x < box[b] || x > box[b + 2] || y < box[b + 1] || y > box[b + 3]) {
                continue;
            }
            const o = 9 * t;
            const [ax, ay, bx, by, cx, cy] = [tris[o], tris[o + 1], tris[o + 3], tris[o + 4], tris[o + 6], tris[o + 7]];
            const turn = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
            if (Math.abs(turn) < 1e-12) {
                continue;
            }
            const d1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
            const d2 = (cx - bx) * (y - by) - (cy - by) * (x - bx);
            const d3 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
            if (turn > 0 ? d1 >= 0 && d2 >= 0 && d3 >= 0 : d1 <= 0 && d2 <= 0 && d3 <= 0) {
                return true;
            }
        }
        return false;
    };
}

/**
 * The outline of the part seen along the tool, holes through it left out. Against the triangles, the outline is found
 * at the cell centres and then placed on the triangles' own edges by halving, within the tolerance; a made-up grid
 * alone gives the outline of its cells.
 */
export function silhouette(surface: Surface3d, tolerance: number): Region2[] {
    const s = padSurface(surface, 2 * cellSize(surface.grid));
    const g = s.grid;
    const covered = s.triangles ? coveredBy(s.triangles) : null;
    const field = new Float32Array(g.nx * g.ny);
    for (let j = 0; j < g.ny; j++) {
        const y = g.y0 + (j + 0.5) * g.cellY;
        for (let i = 0; i < g.nx; i++) {
            const k = j * g.nx + i;
            field[k] = covered ? (covered(g.x0 + (i + 0.5) * g.cellX, y) ? 0 : 1) : (s.model[k] > -Infinity ? 0 : 1);
        }
    }
    if (!covered) {
        return unionLoops(maskRegions(field.map((v) => v ? 0 : 1), g, tolerance).map((r) => r.outer));
    }
    const regions = levelRegions(field, g, 0.5, tolerance / 2, { jump: 0, exact: (x, y) => covered(x, y) ? 0 : 1, within: 1e-6 });
    // levelRegions stops refining a few halvings below a cell: the corners are closed in on the rest of the way.
    return unionLoops(regions.map((r) => onEdges(r.outer, covered, tolerance / 4, 1e-6)));
}

/**
 * A counter-clockwise outline with points put on the true edge of the area wherever the middle of a piece is farther
 * than `e` from it, piece by piece down to pieces of 2e: a corner is then cut off by no more than about 2e.
 */
function onEdges(loop: P2[], inside: (x: number, y: number) => boolean, e: number, within: number): P2[] {
    const out: P2[] = [];
    const between = (a: P2, b: P2, depth: number): void => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (depth >= 40 || len < 2 * e) {
            return;
        }
        // The normal towards the area: on the left.
        const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
        const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const at = (d: number): boolean => inside(mx + d * nx, my + d * ny);
        const towards = at(e);
        if (towards && !at(-e)) {
            return;
        }
        // The edge is farther off: away from the area when e towards it is already in, towards it otherwise.
        const dir = towards ? -1 : 1;
        let near = e;
        let far = 0;
        for (const d of [len / 8, len / 4, len / 2, len]) {
            if (d > near && at(dir * d) !== towards) {
                far = d;
                break;
            }
            near = Math.max(near, d);
        }
        if (!far) {
            return;
        }
        while (far - near > within) {
            const mid = (near + far) / 2;
            if (at(dir * mid) === towards) {
                near = mid;
            } else {
                far = mid;
            }
        }
        const d = dir * (towards ? near : far);
        const p: P2 = [mx + d * nx, my + d * ny];
        between(a, p, depth + 1);
        out.push(p);
        between(p, b, depth + 1);
    };
    loop.forEach((a, i) => {
        out.push(a);
        between(a, loop[(i + 1) % loop.length], 0);
    });
    return out;
}

/**
 * The regions the tool's centre may cut in, or null without a boundary: the boundary's area moved in by the tool's
 * radius (tool inside), out by it (tool outside) or not (centre on it), then by the additional offset. `loops` are
 * the closed outlines of a selection boundary, in machining coordinates.
 */
export function boundaryRegions(b: MachiningBoundary | undefined, g: JobGeometry, surface: Surface3d, radius: number, tolerance: number, loops?: P2[][]): Region2[] | null {
    if (!b || b.mode === 'none') {
        return null;
    }
    if (!BOUNDARY_MODES.includes(b.mode) || !BOUNDARY_CONTAINMENTS.includes(b.containment)) {
        throw new Error('The machining boundary must be none, the bounding box, the silhouette or a selection, with the tool inside, centred on or outside it');
    }
    if (!Number.isFinite(b.offset)) {
        throw new Error('The additional offset of the machining boundary must be a number');
    }
    let area: Region2[];
    if (b.mode === 'box') {
        const [x0, y0, x1, y1] = [g.model.min[0], g.model.min[1], g.model.max[0], g.model.max[1]];
        area = x1 > x0 && y1 > y0 ? [{ outer: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] }] : [];
    } else if (b.mode === 'silhouette') {
        area = silhouette(surface, tolerance);
    } else {
        if (!loops?.length) {
            throw new Error('Pick faces or edges of the part, or tick sketches, for the machining boundary');
        }
        area = selectionRegions(loops);
    }
    const move = (b.containment === 'inside' ? -radius : b.containment === 'outside' ? radius : 0) + b.offset;
    const out = Math.abs(move) > 1e-9 ? offsetRegions(area, move, tolerance) : area;
    if (!out.length) {
        throw new Error('The machining boundary leaves no area to machine: it is narrower than the tool, or moved in too far');
    }
    return out;
}

/** The slope range in use, checked, or null when off or when it takes in every slope. */
export function slopeRange(s: SlopeLimit | undefined): { from: number; to: number } | null {
    if (!s || !s.on) {
        return null;
    }
    if (!(s.from >= 0) || !(s.to <= 90) || !(s.from <= s.to)) {
        throw new Error('The slope angles must be from 0 to 90 degrees, the from angle no more than the to angle');
    }
    return s.from <= 0 && s.to >= 90 ? null : { from: s.from, to: s.to };
}

/**
 * The limits of an operation for its run context: nothing in it when it has none. Rest machining is worked out only
 * for a strategy that gives its own tool.
 */
export function limitsOf(op: OperationBase, g: JobGeometry, surface: Surface3d, radius: number, tolerance: number, loops?: P2[][], own?: OwnTool): Limits {
    const allowed = boundaryRegions(op.boundary, g, surface, radius, tolerance, loops);
    const range = slopeRange(op.slope);
    const rest = own && op.rest ? restArea(op.rest, surface, own, tolerance) : null;
    return { ...(allowed ? { allowed } : {}), ...(range ? { slope: range } : {}), ...(rest ? { rest } : {}) };
}

// ---- Rest machining ----

/** The rest material tool's end: a flat end mill, a bull nose, or a ball when the corner is half the diameter. */
export function restProfile(rest: RestMachining): ToolProfile {
    if (!(rest.diameter > 0)) {
        throw new Error('The rest material tool diameter must be more than 0');
    }
    if (!(rest.cornerRadius >= 0) || !(rest.cornerRadius <= rest.diameter / 2 + 1e-12)) {
        throw new Error('The rest material tool corner radius must be from 0 to half the tool diameter');
    }
    if (!(rest.stockToLeave >= 0)) {
        throw new Error('The rest material stock to leave cannot be less than 0');
    }
    const radius = rest.diameter / 2;
    const corner = Math.min(rest.cornerRadius, radius);
    const base = { radius, slope: 0, convex: true, fluteLength: 0 };
    return corner > 0 ? { ...base, kind: 'bull', flat: radius - corner, corner, tipLength: corner } : { ...base, kind: 'flat', flat: radius, corner: 0, tipLength: 0 };
}

/**
 * How much more material a cell must hold for the tool than the part itself before it counts as rest (mm): the
 * tolerance, at least 0.01 mm and a tenth of a cell, so grid noise on faces both tools reach is not taken for rest.
 */
export const restThreshold = (g: Grid, tolerance: number): number => Math.max(tolerance, 0.01, 0.1 * Math.max(g.cellX, g.cellY));

/**
 * The cells where this operation's tool, centred there, would cut material the rest material tool left. Everything
 * is in this tool's stock-offset terms: the rest tool rides where it would with its stock to leave plus this tool's
 * stock, and what it took away is what its end, grown by this tool's stock alone, sweeps from there.
 *
 * 1. The rest tool's lowest tip height at every cell centre, against the triangles (exactDrop) or the grid.
 * 2. The surface it leaves: at each cell the lowest its end gets over all its positions (the drop turned upside down).
 *    Positions are only at cell centres, which would leave too much between them, so each tip is taken as the lowest
 *    of its 3 x 3 cells and the end as reaching half a cell diagonal further: the surface comes out a little low,
 *    never above the part's own grid heights (the cells are raised to them).
 * 3. This tool dropped on that surface and on the part's grid alike: where the first is higher by more than
 *    restThreshold, the cell is rest. Comparing two drops on the same grid keeps the grid's own error out of it.
 * The mask is grown by one cell all round, so a pass is cut a little into the ground beside rest material.
 */
export function restArea(rest: RestMachining, surface: Surface3d, own: OwnTool, tolerance: number): RestMask {
    if (fromEarlier(rest)) {
        if (!own.before) {
            throw new Error('The stock the earlier operations leave is not known here, so it cannot be the rest material');
        }
        return restFromStock(own.before, surface, own, tolerance);
    }
    const profile = restProfile(rest);
    const radial = rest.stockToLeave + own.radial;
    const axial = rest.stockToLeave + own.axial;
    const s = padSurface(surface, profile.radius + radial + own.profile.radius + own.radial + 3 * cellSize(surface.grid));
    const g = s.grid;
    const N = g.nx * g.ny;
    // Its end grown by this tool's stock only: the stock it was to leave itself stays on as rest material.
    const left = leftBy(profile, s, radial, axial, own.radial);
    // Back the right way up, never below the part (in this tool's stock terms); no part and nothing left stays empty.
    const model = new Float32Array(N);
    for (let k = 0; k < N; k++) {
        const own0 = s.model[k] > -Infinity ? s.model[k] + own.axial : -Infinity;
        const l = -left[k];
        model[k] = own0 === -Infinity && l <= s.floor + own.axial + 1e-6 ? -Infinity : Math.max(l, own0);
    }
    const ownEnd = toolEnd(own.profile, own.radial);
    const onPart = dropField(s, ownEnd, own.axial);
    const onLeft = dropField({ grid: g, model, floor: s.floor }, ownEnd);
    const limit = restThreshold(g, tolerance);
    const found = new Uint8Array(N);
    let any = false;
    for (let k = 0; k < N; k++) {
        if (onLeft[k] - onPart[k] > limit) {
            found[k] = 1;
            any = true;
        }
    }
    if (!any) {
        throw new Error('No pass is left: the rest material tool reaches everywhere this tool does, so there is no rest material to cut');
    }
    const mask = new Uint8Array(N);
    for (let j = 0; j < g.ny; j++) {
        for (let i = 0; i < g.nx; i++) {
            if (!found[j * g.nx + i]) {
                continue;
            }
            for (let jj = Math.max(0, j - 1); jj <= Math.min(g.ny - 1, j + 1); jj++) {
                for (let ii = Math.max(0, i - 1); ii <= Math.min(g.nx - 1, i + 1); ii++) {
                    mask[jj * g.nx + ii] = 1;
                }
            }
        }
    }
    return { grid: g, mask };
}

/**
 * The cells where this operation's tool, centred there at the height it rides the part (with its stock to leave),
 * would cut more than restThreshold of the stock the earlier operations leave (the simulation's heights, read at
 * this grid's cell centres): its own end, not grown, dropped on that stock against its drop on the part. Both are
 * read at the same cell centres, so walls stand where the grids put them: rest material thinner than about a cell
 * beside a wall can be missed. Cusps an earlier finishing pass left count when they stand higher than the threshold.
 * Grown by one cell all round, as restArea does.
 */
function restFromStock(before: StandingStock, surface: Surface3d, own: OwnTool, tolerance: number): RestMask {
    const s = padSurface(surface, own.profile.radius + own.radial + 3 * cellSize(surface.grid));
    const g = s.grid;
    const N = g.nx * g.ny;
    const stock = new Float32Array(N).fill(-Infinity);
    for (let j = 0; j < g.ny; j++) {
        for (let i = 0; i < g.nx; i++) {
            const c = cellAt(before.grid, g.x0 + (i + 0.5) * g.cellX, g.y0 + (j + 0.5) * g.cellY);
            if (c >= 0) {
                stock[j * g.nx + i] = before.heights[c];
            }
        }
    }
    const onPart = dropField(s, toolEnd(own.profile, own.radial), own.axial);
    const onStock = dropField({ grid: g, model: stock, floor: s.floor }, toolEnd(own.profile, 0));
    const limit = restThreshold(g, tolerance);
    const mask = new Uint8Array(N);
    let any = false;
    for (let j = 0; j < g.ny; j++) {
        for (let i = 0; i < g.nx; i++) {
            if (onStock[j * g.nx + i] - onPart[j * g.nx + i] <= limit) {
                continue;
            }
            any = true;
            for (let jj = Math.max(0, j - 1); jj <= Math.min(g.ny - 1, j + 1); jj++) {
                for (let ii = Math.max(0, i - 1); ii <= Math.min(g.nx - 1, i + 1); ii++) {
                    mask[jj * g.nx + ii] = 1;
                }
            }
        }
    }
    if (!any) {
        throw new Error('No pass is left: the earlier operations leave no material this tool would cut');
    }
    return { grid: g, mask };
}

/**
 * Steps 1 and 2 of restArea: the lowest a tool's end gets over each cell of the padded surface s when its tip rides
 * the part with these stocks (the end grown by `endRadial`), upside down (-height). A little low, as said there; with
 * `low` false the tip stands only at the cell centres and the end is its own size, so it comes out a little high
 * instead (more material than the tool would leave).
 */
function leftBy(profile: ToolProfile, s: Surface3d, radial: number, axial: number, endRadial: number, low = true): Float32Array {
    const g = s.grid;
    const N = g.nx * g.ny;
    let tip: Float32Array;
    if (s.triangles) {
        const drop = exactDrop(s.triangles, profile, { radial, axial, floor: s.floor });
        tip = new Float32Array(N);
        for (let j = 0; j < g.ny; j++) {
            const y = g.y0 + (j + 0.5) * g.cellY;
            for (let i = 0; i < g.nx; i++) {
                tip[j * g.nx + i] = drop(g.x0 + (i + 0.5) * g.cellX, y);
            }
        }
    } else {
        tip = dropField(s, toolEnd(profile, radial), axial);
    }
    const end = toolEnd(profile, endRadial);
    if (!low) {
        return dropField({ grid: g, model: tip.map((v) => -v), floor: -Infinity }, end);
    }
    // The lowest tip of each 3 x 3: the highest of the tips turned upside down.
    const lowest = growField(tip.map((v) => -v), g);
    const reach = Math.hypot(g.cellX, g.cellY) / 2;
    const wider: ToolEnd = { radius: end.radius + reach, height: (r) => end.height(Math.max(0, r - reach)), flat: end.flat, convex: end.convex };
    return dropField({ grid: g, model: lowest, floor: -Infinity }, wider);
}

/** Whether the tool's centre at a point is over rest material. */
export function inRest(m: RestMask, x: number, y: number): boolean {
    const g = m.grid;
    const i = Math.floor((x - g.x0) / g.cellX);
    const j = Math.floor((y - g.y0) / g.cellY);
    return i >= 0 && j >= 0 && i < g.nx && j < g.ny && m.mask[j * g.nx + i] === 1;
}

// ---- Rest roughing ----

/** The stock as it stands before an operation: its top height over each cell's centre (the simulation's grid). */
export interface StandingStock {
    grid: Grid;
    heights: Float32Array;
}

/** What the clearing strategies ask about the standing stock at a level (restRough). */
export interface RestRough {
    /** How much standing stock above a level, or beside the tool, is too little to count (mm). */
    threshold: number;
    /** Tool centres where the tool down at z would cut more than the threshold of standing stock: [] for none. */
    cutAt(z: number): Region2[];
    /** Whether the tool's centre at q, down at z, meets no more than the threshold of standing stock above z (its whole end). */
    airAt(q: P2, z: number): boolean;
    /** The standing stock higher than z by more than the threshold, seen from above (the material itself). */
    materialAt(z: number): Region2[];
    /** What to say when nothing at all is left to cut. */
    nothing: string;
}

/**
 * The stock a rest material tool leaves when it is taken to have cut everything it could from the stock's top down
 * to the part plus its stock to leave: the lowest its end gets over each cell (a little low between cell centres, as
 * restArea works it out, or with `low` false a little high), never above the fresh stock, nothing outside the stock's box. Not raised to the part: the
 * part is kept by the operation's own drop, and the grid's part heights stand a cell out from every wall.
 */
function toolStock(rest: RestMachining, g: JobGeometry, surface: Surface3d, ownRadius: number, low: boolean): Surface3d {
    const profile = restProfile(rest);
    const sL = rest.stockToLeave;
    const s = padSurface(surface, profile.radius + sL + ownRadius + 3 * cellSize(surface.grid));
    const sg = s.grid;
    const left = leftBy(profile, s, sL, sL, 0, low);
    const top = stockHeights(g, sg);
    const [x0, y0, x1, y1] = [g.stock.min[0], g.stock.min[1], g.stock.max[0], g.stock.max[1]];
    const model = new Float32Array(sg.nx * sg.ny);
    for (let j = 0; j < sg.ny; j++) {
        const y = sg.y0 + (j + 0.5) * sg.cellY;
        for (let i = 0; i < sg.nx; i++) {
            const x = sg.x0 + (i + 0.5) * sg.cellX;
            const k = j * sg.nx + i;
            model[k] = x >= x0 && x <= x1 && y >= y0 && y <= y1 ? Math.min(top[k], -left[k]) : -Infinity;
        }
    }
    return { grid: sg, model, floor: -Infinity };
}

/**
 * Rest roughing for pocket and adaptive clearing: the stock standing before the operation (from the simulation of the
 * job's earlier operations, `before`, or as the rest material tool leaves it), and at each level where this tool,
 * with its real end, would cut more of it than the threshold. The threshold is restThreshold, taken both upwards
 * (thinner skins are not cut) and sideways (the end is taken that much narrower, so a sliver an earlier pass left
 * within its tolerance beside a wall is not taken for material). Only cell centres where the tool may be at the level
 * (`part`, the operation's own field of tip heights) count, so the part's own walls, which are standing stock too, do
 * not make a band of passes beside them. All of it is read at the grid's cell centres.
 */
export function restRough(rest: RestMachining, g: JobGeometry, surface: Surface3d, profile: ToolProfile, tolerance: number,
    part: { field: ArrayLike<number>; grid: Grid }, before?: StandingStock): RestRough {
    // From a rest tool: where to cut from the surface it leaves worked out low, where nothing stands from it worked out high.
    let stock: Surface3d;
    let high: Surface3d;
    if (fromEarlier(rest)) {
        if (!before) {
            throw new Error('The stock the earlier operations leave is not known here, so it cannot be the rest material');
        }
        stock = high = padSurface({ grid: before.grid, model: before.heights, floor: -Infinity }, profile.radius + 2 * cellSize(before.grid));
    } else {
        stock = toolStock(rest, g, surface, profile.radius, true);
        high = toolStock(rest, g, surface, profile.radius, false);
    }
    const sg = stock.grid;
    const N = sg.nx * sg.ny;
    const threshold = restThreshold(sg, tolerance);
    const end = toolEnd(profile, 0);
    const narrower: ToolEnd = { radius: Math.max(end.radius - threshold, 0.5 * end.radius), height: end.height, flat: end.flat, convex: end.convex };
    // The lowest the tip can go over each cell without meeting the standing stock: for where to cut with the narrower
    // end, for where to come straight down with the whole end.
    const drop = dropField(stock, narrower);
    const whole = dropField(high, end);
    // The operation's own lowest tip height at each cell's centre, against the part.
    const own = new Float32Array(N).fill(Infinity);
    for (let j = 0; j < sg.ny; j++) {
        for (let i = 0; i < sg.nx; i++) {
            const c = cellAt(part.grid, sg.x0 + (i + 0.5) * sg.cellX, sg.y0 + (j + 0.5) * sg.cellY);
            if (c >= 0) {
                own[j * sg.nx + i] = part.field[c];
            }
        }
    }
    const regions = (on: (k: number) => boolean, grow: boolean): Region2[] => {
        const mask = new Uint8Array(N);
        let any = false;
        for (let j = 0; j < sg.ny; j++) {
            for (let i = 0; i < sg.nx; i++) {
                if (!on(j * sg.nx + i)) {
                    continue;
                }
                any = true;
                if (!grow) {
                    mask[j * sg.nx + i] = 1;
                    continue;
                }
                for (let jj = Math.max(0, j - 1); jj <= Math.min(sg.ny - 1, j + 1); jj++) {
                    for (let ii = Math.max(0, i - 1); ii <= Math.min(sg.nx - 1, i + 1); ii++) {
                        mask[jj * sg.nx + ii] = 1;
                    }
                }
            }
        }
        return any ? maskRegions(mask, sg, tolerance) : [];
    };
    const cuts = new Map<number, Region2[]>();
    return {
        threshold,
        // Grown by a cell, so the passes reach a little past the last cell centre over material.
        cutAt: (z) => {
            let found = cuts.get(z);
            if (!found) {
                found = regions((k) => drop[k] > z + threshold && own[k] <= z + 1e-5, true);
                cuts.set(z, found);
            }
            return found;
        },
        airAt: (q, z) => {
            const fx = (q[0] - sg.x0) / sg.cellX - 0.5;
            const fy = (q[1] - sg.y0) / sg.cellY - 0.5;
            const i0 = Math.floor(fx);
            const j0 = Math.floor(fy);
            for (let j = j0; j <= j0 + 1; j++) {
                for (let i = i0; i <= i0 + 1; i++) {
                    if (i >= 0 && j >= 0 && i < sg.nx && j < sg.ny && whole[j * sg.nx + i] > z + threshold) {
                        return false;
                    }
                }
            }
            return true;
        },
        materialAt: (z) => regions((k) => stock.model[k] > z + threshold, false),
        nothing: fromEarlier(rest)
            ? 'No rest material is left for this tool: the earlier operations leave nothing it can reach between the top and bottom heights'
            : 'No rest material is left for this tool: the rest material tool reaches everywhere this tool does between the top and bottom heights',
    };
}

// ---- Cutting passes at the boundary ----

interface Edges {
    ax: Float64Array;
    ay: Float64Array;
    bx: Float64Array;
    by: Float64Array;
    x0: number;
    y0: number;
    size: number;
    nx: number;
    ny: number;
    start: Int32Array;
    list: Int32Array;
    seen: Int32Array;
    stamp: number;
}

const EDGES = new WeakMap<Region2[], Edges>();

/** The regions' edges sorted into squares, for finding those a short segment may cross. */
function edgesOf(regions: Region2[]): Edges {
    const kept = EDGES.get(regions);
    if (kept) {
        return kept;
    }
    const all: number[] = [];
    for (const r of regions) {
        for (const loop of [r.outer, ...r.holes]) {
            loop.forEach((a, i) => {
                const b = loop[(i + 1) % loop.length];
                all.push(a[0], a[1], b[0], b[1]);
            });
        }
    }
    const m = all.length / 4;
    const ax = new Float64Array(m);
    const ay = new Float64Array(m);
    const bx = new Float64Array(m);
    const by = new Float64Array(m);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let e = 0; e < m; e++) {
        [ax[e], ay[e], bx[e], by[e]] = [all[4 * e], all[4 * e + 1], all[4 * e + 2], all[4 * e + 3]];
        x0 = Math.min(x0, ax[e], bx[e]);
        y0 = Math.min(y0, ay[e], by[e]);
        x1 = Math.max(x1, ax[e], bx[e]);
        y1 = Math.max(y1, ay[e], by[e]);
    }
    const size = Math.max(1e-3, Math.max(x1 - x0, y1 - y0) / Math.max(1, Math.ceil(Math.sqrt(m))));
    const nx = Math.max(1, Math.floor((x1 - x0) / size) + 1);
    const ny = Math.max(1, Math.floor((y1 - y0) / size) + 1);
    const cells = (e: number, put: (k: number) => void) => {
        const i0 = Math.floor((Math.min(ax[e], bx[e]) - x0) / size);
        const i1 = Math.floor((Math.max(ax[e], bx[e]) - x0) / size);
        const j0 = Math.floor((Math.min(ay[e], by[e]) - y0) / size);
        const j1 = Math.floor((Math.max(ay[e], by[e]) - y0) / size);
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                put(j * nx + i);
            }
        }
    };
    const start = new Int32Array(nx * ny + 1);
    for (let e = 0; e < m; e++) {
        cells(e, (k) => start[k + 1]++);
    }
    for (let k = 0; k < nx * ny; k++) {
        start[k + 1] += start[k];
    }
    const list = new Int32Array(start[nx * ny]);
    const fill = start.slice(0, nx * ny);
    for (let e = 0; e < m; e++) {
        cells(e, (k) => {
            list[fill[k]++] = e;
        });
    }
    const out = { ax, ay, bx, by, x0, y0, size, nx, ny, start, list, seen: new Int32Array(m), stamp: 0 };
    EDGES.set(regions, out);
    return out;
}

/** Where the segment p to q crosses the regions' edges, as shares of the way along it, sorted. */
function crossings(e: Edges, p: Vec3 | P2, q: Vec3 | P2): number[] {
    const [px, py, qx, qy] = [p[0], p[1], q[0], q[1]];
    const rx = qx - px;
    const ry = qy - py;
    const out: number[] = [];
    const test = (k: number) => {
        const sx = e.bx[k] - e.ax[k];
        const sy = e.by[k] - e.ay[k];
        const den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-18) {
            return;
        }
        const wx = e.ax[k] - px;
        const wy = e.ay[k] - py;
        const t = (wx * sy - wy * sx) / den;
        const u = (wx * ry - wy * rx) / den;
        if (t >= -1e-12 && t <= 1 + 1e-12 && u >= -1e-12 && u <= 1 + 1e-12) {
            out.push(Math.min(1, Math.max(0, t)));
        }
    };
    const i0 = Math.max(0, Math.floor((Math.min(px, qx) - e.x0) / e.size));
    const i1 = Math.min(e.nx - 1, Math.floor((Math.max(px, qx) - e.x0) / e.size));
    const j0 = Math.max(0, Math.floor((Math.min(py, qy) - e.y0) / e.size));
    const j1 = Math.min(e.ny - 1, Math.floor((Math.max(py, qy) - e.y0) / e.size));
    if (i0 > i1 || j0 > j1) {
        return out;
    }
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) {
        for (let k = 0; k < e.ax.length; k++) {
            test(k);
        }
    } else {
        const stamp = ++e.stamp;
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const c = j * e.nx + i;
                for (let s = e.start[c]; s < e.start[c + 1]; s++) {
                    const k = e.list[s];
                    if (e.seen[k] !== stamp) {
                        e.seen[k] = stamp;
                        test(k);
                    }
                }
            }
        }
    }
    return out.sort((a, b) => a - b);
}

const near = (a: Vec3, b: Vec3, d = 1e-9): boolean => Math.abs(a[0] - b[0]) <= d && Math.abs(a[1] - b[1]) <= d && Math.abs(a[2] - b[2]) <= d;

/** A piece with repeated points left out, if it is still a piece. */
function finished(pts: Vec3[], into: Vec3[][]): void {
    const out: Vec3[] = [];
    for (const p of pts) {
        if (!out.length || !near(out[out.length - 1], p)) {
            out.push(p);
        }
    }
    if (out.length >= 2) {
        into.push(out);
    }
}

/** A closed line cut into pieces: the piece that ran on over its start joined up again. */
function rejoin(pts: Vec3[], pieces: Vec3[][]): Vec3[][] {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (pieces.length >= 2 && near(first, last) && near(pieces[0][0], first) && near(pieces[pieces.length - 1][pieces[pieces.length - 1].length - 1], last)) {
        const end = pieces.pop()!;
        pieces[0] = [...end, ...pieces[0].slice(1)];
    }
    return pieces;
}

/** The point a share t of the way from a to b, never below `height` there (the ends as they are). */
const between = (a: Vec3, b: Vec3, t: number, height: (x: number, y: number) => number): Vec3 => {
    if (t <= 0) {
        return a;
    }
    if (t >= 1) {
        return b;
    }
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    return [x, y, Math.max(a[2] + (b[2] - a[2]) * t, height(x, y))];
};

const insideAny = (p: P2, regions: Region2[]): boolean => regions.some((r) => insideRegion(p, r));

/**
 * The pieces of a pass inside the regions, cut exactly where it crosses their edges. A cut point is never below
 * `height` (the tip's height there), so no piece goes lower than the pass did.
 */
export function clipToRegions(pts: Vec3[], regions: Region2[], height: (x: number, y: number) => number): Vec3[][] {
    if (pts.length < 2) {
        return [];
    }
    const e = edgesOf(regions);
    const pieces: Vec3[][] = [];
    let cur: Vec3[] | null = null;
    let state: boolean | null = null;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const ts = crossings(e, a, b);
        if (!ts.length && state !== null) {
            if (state) {
                cur!.push(b);
            }
            continue;
        }
        const cuts = [0, ...ts.filter((t, k) => t > 1e-12 && t < 1 - 1e-12 && (k === 0 || t - ts[k - 1] > 1e-12)), 1];
        for (let k = 0; k + 1 < cuts.length; k++) {
            const [t0, t1] = [cuts[k], cuts[k + 1]];
            const tm = (t0 + t1) / 2;
            const inside = insideAny([a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm], regions);
            if (inside) {
                cur ??= [between(a, b, t0, height)];
                cur.push(between(a, b, t1, height));
            } else if (cur) {
                finished(cur, pieces);
                cur = null;
            }
            state = inside;
        }
    }
    if (cur) {
        finished(cur, pieces);
    }
    return rejoin(pts, pieces);
}

/** A closed loop at height z cut by the regions: whole when it lies inside, otherwise open pieces. */
export function clipLoop(loop: P2[], z: number, regions: Region2[]): { pts: P2[]; closed: boolean }[] {
    const ring: Vec3[] = [...loop, loop[0]].map((q) => [q[0], q[1], z]);
    const pieces = clipToRegions(ring, regions, () => z);
    return pieces.map((pts) => {
        const closed = pieces.length === 1 && near(pts[0], pts[pts.length - 1]);
        return { pts: (closed ? pts.slice(0, -1) : pts).map((q) => [q[0], q[1]] as P2), closed };
    });
}

// ---- Slopes ----

/** How far apart the tip heights are read to find the slope at a point (mm). */
export const SLOPE_STEP = 0.001;

/** The steepest slope of a height function at a point, in degrees from level, from tip heights a little either side. */
export function slopeAt(tip: (x: number, y: number) => number, x: number, y: number): number {
    const h = SLOPE_STEP;
    const dx = (tip(x + h, y) - tip(x - h, y)) / (2 * h);
    const dy = (tip(x, y + h) - tip(x, y - h)) / (2 * h);
    return Math.atan(Math.hypot(dx, dy)) * 180 / Math.PI;
}

/**
 * The pieces of a pass where the slope of `tip` lies within the range. Each straight piece is looked at every `step`,
 * and where the slope passes a limit the pass is cut there to within `fine` by halving.
 */
export function slopePieces(pts: Vec3[], range: { from: number; to: number }, tip: (x: number, y: number) => number,
    height: (x: number, y: number) => number, step: number, fine: number): Vec3[][] {
    return keptPieces(pts, (x, y) => {
        const s = slopeAt(tip, x, y);
        return s >= range.from - 1e-9 && s <= range.to + 1e-9;
    }, height, step, fine);
}

/** The pieces of a pass over rest material, cut where it leaves it as slopePieces cuts at a slope limit. */
export function restPieces(pts: Vec3[], rest: RestMask, height: (x: number, y: number) => number, step: number, fine: number): Vec3[][] {
    return keptPieces(pts, (x, y) => inRest(rest, x, y), height, step, fine);
}

/** The pieces of a pass where `ok` holds, each straight piece looked at every `step` and cut to within `fine` by halving. */
export function keptPieces(pts: Vec3[], ok: (x: number, y: number) => boolean, height: (x: number, y: number) => number, step: number, fine: number): Vec3[][] {
    if (pts.length < 2) {
        return [];
    }
    const pieces: Vec3[][] = [];
    let was = ok(pts[0][0], pts[0][1]);
    let cur: Vec3[] | null = was ? [pts[0]] : null;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.max(1, Math.ceil(len / Math.max(step, 1e-6) - 1e-9));
        let before = 0;
        for (let k = 1; k <= n; k++) {
            const t = k / n;
            const now = ok(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
            if (now !== was) {
                let [lo, hi] = [before, t];
                for (let it = 0; it < 60 && (hi - lo) * len > fine; it++) {
                    const mid = (lo + hi) / 2;
                    if (ok(a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid) === was) {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                }
                // The cut on the side where ok holds.
                const p = between(a, b, was ? lo : hi, height);
                if (was) {
                    cur!.push(p);
                    finished(cur!, pieces);
                    cur = null;
                } else {
                    cur = [p];
                }
                was = now;
            }
            before = t;
        }
        if (cur) {
            cur.push(b);
        }
    }
    if (cur) {
        finished(cur, pieces);
    }
    return rejoin(pts, pieces);
}
