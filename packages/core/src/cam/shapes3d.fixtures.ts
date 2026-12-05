// Test shapes for the 3D strategies: triangle soups of simple parts, their true heights, and an exact drop-cutter on
// them to check toolpaths against. Used by the *3d.test.ts files only.

import type { P2 } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { profileHeight, toolProfile, type ToolProfile } from './simulate';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Move, Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

export const flatMill = (diameter = 6): CamTool => {
    const t = newTool('flat end mill', 'flat', 1);
    t.body = { ...t.body, diameter, 'corner-radius': 0 };
    return t;
};

export const ballMill = (diameter = 6): CamTool => {
    const t = newTool('ball end mill', 'ball', 2);
    t.body = { ...t.body, diameter, 'corner-radius': diameter / 2 };
    return t;
};

export const bullMill = (diameter = 6, corner = 1): CamTool => {
    const t = newTool('bull nose end mill', 'bull', 3);
    t.body = { ...t.body, diameter, 'corner-radius': corner };
    return t;
};

// ---- Triangle soups ----

type Tri = number[];

function quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): Tri {
    return [...a, ...b, ...c, ...a, ...c, ...d];
}

/** A closed box. */
export function boxMesh(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Tri {
    return [
        ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
        ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
        ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
        ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
        ...quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]),
        ...quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]),
    ];
}

/** The upper half of a sphere standing on z0, in fine facets (they stray under the true sphere by under 0.005 mm at r 20). */
export function domeMesh(cx: number, cy: number, z0: number, r: number, nLat = 48, nLon = 192): Tri {
    const out: Tri = [];
    const at = (i: number, j: number): Vec3 => {
        const phi = (Math.PI / 2) * i / nLat;
        const th = 2 * Math.PI * j / nLon;
        return [cx + r * Math.sin(phi) * Math.cos(th), cy + r * Math.sin(phi) * Math.sin(th), z0 + r * Math.cos(phi)];
    };
    for (let i = 0; i < nLat; i++) {
        for (let j = 0; j < nLon; j++) {
            out.push(...quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)));
        }
    }
    return out;
}

/** A ramp from z0 at x0 up to z1 at x1, across y0..y1, ending in a vertical face, standing on zb. */
export function wedgeMesh(x0: number, x1: number, y0: number, y1: number, zb: number, z0: number, z1: number): Tri {
    return [
        ...quad([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]),
        ...quad([x1, y0, zb], [x1, y1, zb], [x1, y1, z1], [x1, y0, z1]),
        ...quad([x0, y0, zb], [x1, y0, zb], [x1, y0, z1], [x0, y0, z0]),
        ...quad([x1, y1, zb], [x0, y1, zb], [x0, y1, z0], [x1, y1, z1]),
    ];
}

// ---- True heights and the exact drop-cutter on them ----

/** A rectangle with a flat top, standing on the ground (a box, a plate, a pocket's floor). */
export interface Prism {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    top: number;
}

/** A shape with its true drop-cutter: the lowest tip height of the tool centred at (x, y). */
export interface Shape {
    mesh: Tri;
    /** True height of the model at a point, -Infinity off it. */
    height: (x: number, y: number) => number;
    drop: (p: ToolProfile, x: number, y: number) => number;
    model: JobGeometry['model'];
}

const rectDist = (r: Prism, x: number, y: number) => Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.y0 - y, 0, y - r.y1));

/** Flat-topped prisms: exact (the highest point of a prism near the tool is its nearest one). */
export function prismShape(prisms: Prism[], bottom: number): Shape {
    const mesh = prisms.flatMap((r) => boxMesh(r.x0, r.y0, bottom, r.x1, r.y1, r.top));
    return {
        mesh,
        height: (x, y) => Math.max(-Infinity, ...prisms.filter((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1).map((r) => r.top)),
        drop: (p, x, y) => {
            let best = -Infinity;
            for (const r of prisms) {
                const d = rectDist(r, x, y);
                if (d <= p.radius) {
                    best = Math.max(best, r.top - profileHeight(p, d));
                }
            }
            return best;
        },
        model: bounds(mesh),
    };
}

/** Tip height from a model whose top depends on one distance s(t) along the way out from the tool, sampled finely. */
function radialMax(R: number, f: (rho: number) => number, n = 600): number {
    let best = -Infinity;
    for (let i = 0; i <= n; i++) {
        best = Math.max(best, f(R * i / n));
    }
    return best;
}

/** A dome of radius r on a plate (prisms); the dome's base on the plate's top. */
export function domeShape(cx: number, cy: number, r: number, plate: Prism, bottom: number): Shape {
    const base = prismShape([plate], bottom);
    const mesh = [...base.mesh, ...domeMesh(cx, cy, plate.top, r)];
    const dome = (s: number) => s <= r ? plate.top + Math.sqrt(r * r - s * s) : -Infinity;
    return {
        mesh,
        height: (x, y) => Math.max(base.height(x, y), dome(Math.hypot(x - cx, y - cy))),
        drop: (p, x, y) => {
            const d = Math.hypot(x - cx, y - cy);
            // The highest dome point at distance rho from the tool is the one nearest the dome's middle.
            const best = d - p.radius > r ? -Infinity : radialMax(p.radius, (rho) => dome(Math.abs(d - rho)) - profileHeight(p, rho));
            return Math.max(base.drop(p, x, y), best);
        },
        model: bounds(mesh),
    };
}

/** A wedge rising along +X from the plate's top at x0 to z1 at x1, across y0..y1, on a plate. Exact away from its Y ends. */
export function wedgeShape(x0: number, x1: number, y0: number, y1: number, z1: number, plate: Prism, bottom: number): Shape {
    const base = prismShape([plate], bottom);
    const mesh = [...base.mesh, ...wedgeMesh(x0, x1, y0, y1, bottom, plate.top, z1)];
    const zAt = (x: number) => plate.top + (z1 - plate.top) * (x - x0) / (x1 - x0);
    return {
        mesh,
        height: (x, y) => Math.max(base.height(x, y), x >= x0 && x <= x1 && y >= y0 && y <= y1 ? zAt(x) : -Infinity),
        drop: (p, x, y) => {
            let best = -Infinity;
            // The tool must keep clear of the wedge's Y ends for this: the highest point at distance rho is straight along +X.
            const reach = (rho: number) => {
                const px = x + rho;
                return px >= x0 && px <= x1 ? zAt(px) - profileHeight(p, rho) : -Infinity;
            };
            best = radialMax(p.radius, reach);
            // The top of the vertical face, at its nearest point.
            if (Math.abs(x - x1) <= p.radius) {
                best = Math.max(best, z1 - profileHeight(p, Math.abs(x - x1)));
            }
            if (x > x1 && x - x1 <= p.radius) {
                best = Math.max(best, z1 - profileHeight(p, x - x1));
            }
            return Math.max(base.drop(p, x, y), best);
        },
        model: bounds(mesh),
    };
}

function bounds(mesh: Tri): JobGeometry['model'] {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k], mesh[i + k]);
            max[k] = Math.max(max[k], mesh[i + k]);
        }
    }
    return { min, max };
}

/** A job around a shape: the stock is the model's box grown by `side` around and `top` above. */
export function jobFor(shape: Shape, side = 2, top = 1): JobGeometry {
    const m = shape.model;
    return {
        frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
        model: m,
        stock: { min: [m.min[0] - side, m.min[1] - side, m.min[2]], max: [m.max[0] + side, m.max[1] + side, m.max[2] + top] },
    };
}

export function surfaceOf(shape: Shape, g: JobGeometry, resolution: number): Surface3d {
    return surfaceFromMesh(shape.mesh, null, g.frame, g.stock, resolution);
}

// ---- Checking toolpaths ----

export const feedPieces = (path: Toolpath, kinds: Move['kind'][] = ['cut', 'plunge', 'lead']): { from: Vec3; to: Vec3; kind: Move['kind'] }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to, kind: m.kind }] : []);

/**
 * The worst gouge along every feed move, sampled every `step`: how far the tip is below the true drop-cutter height,
 * where the tool may first be moved up to `slack` sideways (the grid's error). 0 when there is none.
 */
export function worstGouge(path: Toolpath, tool: CamTool, shape: Shape, slack: number, step = 0.05, tolerance = 0,
    where: (x: number, y: number) => boolean = () => true): { depth: number; at: Vec3 | null } {
    const p = toolProfile(tool);
    let depth = 0;
    let at: Vec3 | null = null;
    const dirs: P2[] = [];
    for (let k = 0; k < 16; k++) {
        const a = 2 * Math.PI * k / 16;
        dirs.push([Math.cos(a), Math.sin(a)]);
    }
    for (const { from, to } of feedPieces(path)) {
        const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / step));
        for (let i = 0; i <= n; i++) {
            const t = i / n;
            const q: Vec3 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
            if (!where(q[0], q[1])) {
                continue;
            }
            let need = shape.drop(p, q[0], q[1]);
            if (q[2] >= need - tolerance - 1e-6) {
                continue;
            }
            for (const s of [slack / 2, slack]) {
                for (const d of dirs) {
                    need = Math.min(need, shape.drop(p, q[0] + d[0] * s, q[1] + d[1] * s));
                }
            }
            const g = need - tolerance - q[2];
            if (g > depth) {
                depth = g;
                at = q;
            }
        }
    }
    return { depth, at };
}

/** First and last moves at clearance height. */
export function clearanceEnds(path: Toolpath): [number, number] {
    return [path.moves[0].to[2], path.moves[path.moves.length - 1].to[2]];
}

/** A part of about 120 x 120 mm for timing: a dome, a box and a wedge on a plate. */
export function bigPart(): Shape {
    const plate = { x0: -60, y0: -60, x1: 60, y1: 60, top: 0 };
    const dome = domeShape(-25, -20, 30, plate, -8);
    const box = prismShape([{ x0: 15, y0: 10, x1: 50, y1: 45, top: 25 }, { x0: 22, y0: -50, x1: 52, y1: -10, top: 12 }], -8);
    return {
        mesh: [...dome.mesh, ...box.mesh],
        height: (x, y) => Math.max(dome.height(x, y), box.height(x, y)),
        drop: (p, x, y) => Math.max(dome.drop(p, x, y), box.drop(p, x, y)),
        model: bounds([...dome.mesh, ...box.mesh]),
    };
}
