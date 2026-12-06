import { describe, expect, it } from 'vitest';
import { MODEST_FEED, type JobGeometry } from './job';
import { newPocket3dOperation, pocket3dToolpath, type Pocket3dOperation } from './pocket3d';
import {
    ballMill, bigPart, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { cellSize, modelHeights, profileHeight, Simulation, toolProfile } from './simulate';
import { padSurface, surfaceFromMesh, toolSurface, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
// A block with a closed pocket 12 x 10, its floor at 4.
const pocketBlock = prismShape([
    { x0: -15, y0: -15, x1: 15, y1: -5, top: 10 }, { x0: -15, y0: 5, x1: 15, y1: 15, top: 10 },
    { x0: -15, y0: -5, x1: -6, y1: 5, top: 10 }, { x0: 6, y0: -5, x1: 15, y1: 5, top: 10 },
    { x0: -6, y0: -5, x1: 6, y1: 5, top: 4 },
], -5);
const RES = 0.25;

/**
 * A round housing like a real part: a disc of radius 65 and height 31 with a pocket of radius 57 down to 5, three
 * bosses of radius 5 up to 12 on its floor, and through holes (smaller than the 6 mm tool, so its drop is the same
 * with or without them). The true drop leaves the holes out.
 */
function bowlShape(): Shape {
    const holes = [
        ...[45, 135, 225, 315].map((d) => ({ x: 40 * Math.cos(d * Math.PI / 180), y: 40 * Math.sin(d * Math.PI / 180), r: 2.5 })),
        ...[0, 90, 180, 270].map((d) => ({ x: 61 * Math.cos(d * Math.PI / 180), y: 61 * Math.sin(d * Math.PI / 180), r: 1.5 })),
    ];
    const bosses = [0, 120, 240].map((d) => ({ x: 25 * Math.cos(d * Math.PI / 180), y: 25 * Math.sin(d * Math.PI / 180) }));
    const mesh: number[] = [];
    const at = (r: number, a: number, z: number) => [r * Math.cos(a), r * Math.sin(a), z];
    const ring = (r0: number, r1: number, z: number) => {
        const steps = 720;
        for (let r = r0; r < r1 - 1e-9; r += 0.5) {
            const rr = Math.min(r1, r + 0.5);
            for (let k = 0; k < steps; k++) {
                const a0 = 2 * Math.PI * k / steps;
                const a1 = 2 * Math.PI * (k + 1) / steps;
                const m = (r + rr) / 2;
                const am = (a0 + a1) / 2;
                if (holes.some((h) => Math.hypot(m * Math.cos(am) - h.x, m * Math.sin(am) - h.y) < h.r)) {
                    continue;
                }
                mesh.push(...at(r, a0, z), ...at(rr, a0, z), ...at(rr, a1, z));
                if (r > 0) {
                    mesh.push(...at(r, a0, z), ...at(rr, a1, z), ...at(r, a1, z));
                }
            }
        }
    };
    ring(57, 65, 31);
    ring(0, 57, 5);
    for (const b of bosses) {
        for (let k = 0; k < 96; k++) {
            const a0 = 2 * Math.PI * k / 96;
            const a1 = 2 * Math.PI * (k + 1) / 96;
            mesh.push(b.x, b.y, 12, b.x + 5 * Math.cos(a0), b.y + 5 * Math.sin(a0), 12, b.x + 5 * Math.cos(a1), b.y + 5 * Math.sin(a1), 12);
        }
    }
    // The underside, so the model starts at 0.
    mesh.push(-65, -65, 0, -64.9, -65, 0, -65, -64.9, 0);
    const parts = (x: number, y: number) => {
        const r = Math.hypot(x, y);
        return [
            { top: 31, d: Math.max(57 - r, r - 65, 0) },
            { top: 5, d: Math.max(r - 57, 0) },
            ...bosses.map((b) => ({ top: 12, d: Math.max(Math.hypot(x - b.x, y - b.y) - 5, 0) })),
        ];
    };
    return {
        mesh,
        height: (x, y) => Math.max(-Infinity, ...parts(x, y).filter((q) => q.d === 0).map((q) => q.top)),
        drop: (p, x, y) => Math.max(-Infinity, ...parts(x, y).filter((q) => q.d <= p.radius).map((q) => q.top - profileHeight(p, q.d))),
        model: { min: [-65, -65, 0], max: [65, 65, 31] },
    };
}
const bowl = bowlShape();
const BOWL_RES = 0.325;
const resOf = (shape: Shape) => shape === bowl ? BOWL_RES : RES;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        // The bowl's stock is its own box, as on the real part.
        const g = shape === bowl ? jobFor(shape, 0, 0) : jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, resOf(shape)) });
    }
    return prepared.get(shape)!;
};

const op = (tool: CamTool, change?: (o: Pocket3dOperation) => void) => {
    const o = newPocket3dOperation('p', 'Pocket1', tool);
    change?.(o);
    return o;
};

const plan = (shape: Shape, o: Pocket3dOperation): Toolpath => {
    const { g, s } = setup(shape);
    return pocket3dToolpath(o, g, s);
};

/**
 * Simulates the path on the stock and compares: the deepest cut below the model, and the most stock left above the
 * lowest the tool could reach (with the stock to leave), where it is allowed two cells of slack sideways.
 */
function simulate(shape: Shape, o: Pocket3dOperation, path: Toolpath) {
    const { g, s } = setup(shape);
    const RES = resOf(shape);
    const sim = new Simulation({ geometry: g, operations: [{ id: 'p', name: 'p', tool: o.tool, path }], resolution: RES });
    sim.advanceTo(sim.moves.length);
    expect(sim.grid).toEqual(s.grid);
    const model = modelHeights(shape.mesh, null, g.frame, sim.grid);
    const p = toolProfile(o.tool);
    const radial = o.pocket3d.stockToLeave ? o.pocket3d.radialStock : 0;
    const axial = o.pocket3d.stockToLeave ? o.pocket3d.axialStock : 0;
    const pad = 3 * Math.ceil((p.radius + radial) / RES);
    const padded = padSurface(s, pad * RES);
    const field = toolSurface(padded, o.tool, { radial, axial });
    const { nx, ny } = sim.grid;
    const ex = (padded.grid.nx - nx) / 2;
    const ey = (padded.grid.ny - ny) / 2;
    const r = Math.ceil(p.radius / RES);
    const env = new Float32Array(nx * ny).fill(Infinity);
    for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
            let low = Infinity;
            for (let dj = -r; dj <= r; dj++) {
                for (let di = -r; di <= r; di++) {
                    const d = Math.hypot(di * RES, dj * RES);
                    if (d <= p.radius) {
                        low = Math.min(low, field[(j + ey + dj) * padded.grid.nx + (i + ex + di)] + profileHeight(p, d));
                    }
                }
            }
            env[j * nx + i] = Math.max(low, g.model.min[2]);
        }
    }
    let gouge = 0;
    let rest = -Infinity;
    for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
            const k = j * nx + i;
            if (model[k] > -Infinity) {
                gouge = Math.max(gouge, model[k] - sim.heights[k]);
            }
            let allowed = -Infinity;
            for (let dj = -2; dj <= 2; dj++) {
                for (let di = -2; di <= 2; di++) {
                    const ii = i + di;
                    const jj = j + dj;
                    if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) {
                        allowed = Math.max(allowed, env[jj * nx + ii]);
                    }
                }
            }
            rest = Math.max(rest, sim.heights[k] - allowed);
        }
    }
    return { gouge, rest, sim };
}

/** The most stock any straight-down move goes into, in the middle of the tool where it cannot cut downwards. */
function deepestStraightDown(g: JobGeometry, tool: CamTool, path: Toolpath): { depth: number; at: number[] | null } {
    const sim = new Simulation({ geometry: g, operations: [{ id: 'p', name: 'p', tool, path }], resolution: RES });
    const R = toolProfile(tool).radius;
    let depth = 0;
    let at: number[] | null = null;
    path.moves.forEach((m, i) => {
        const from = path.moves[i - 1]?.to;
        if (!from || Math.hypot(m.to[0] - from[0], m.to[1] - from[1]) > 1e-6 || from[2] - m.to[2] < 1e-6) {
            return;
        }
        sim.advanceTo(i);
        const { nx, ny, x0, y0, cellX, cellY } = sim.grid;
        for (let j = 0; j < ny; j++) {
            for (let k = 0; k < nx; k++) {
                // Clear of the rim, where the grid cannot tell a wall from the floor.
                if (Math.hypot(x0 + (k + 0.5) * cellX - m.to[0], y0 + (j + 0.5) * cellY - m.to[1]) < R - 0.4) {
                    const into = Math.min(sim.heights[j * nx + k], from[2]) - m.to[2];
                    if (into > depth) {
                        depth = into;
                        at = m.to;
                    }
                }
            }
        }
    });
    return { depth, at };
}

describe('3D pocket clearing', { timeout: 600000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newPocket3dOperation('p', 'Pocket1', flatMill(6));
        expect(o.type).toBe('pocket3d');
        expect(o.pocket3d).toMatchObject({
            tolerance: 0.02, stepover: 2.4, maxStepdown: 1.5, direction: 'climb', stockToLeave: true, radialStock: 0.5, axialStock: 0.5,
            rampAngle: 2, helixDiameter: 5.7, flatAreaDetection: false,
        });
        expect(o.heights.bottom).toEqual({ mode: 'model bottom', offset: 0 });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
        expect(o.feeds.plunge).toBeLessThanOrEqual(60);
    });

    it('clears everything it may around a box, never below the model', () => {
        for (const leave of [true, false]) {
            const o = op(flatMill(6), (x) => {
                x.pocket3d.stockToLeave = leave;
            });
            const path = plan(boxOnPlate, o);
            const { gouge, rest } = simulate(boxOnPlate, o, path);
            expect(gouge, `stock to leave ${leave}`).toBeLessThan(1e-3);
            expect(rest, `stock to leave ${leave}`).toBeLessThanOrEqual(o.pocket3d.maxStepdown + o.pocket3d.tolerance);
            if (leave) {
                // The stock to leave stays on: nothing cut nearer the box top than the axial stock.
                const { s } = setup(boxOnPlate);
                const { sim } = simulate(boxOnPlate, o, path);
                const k = Math.floor((0 - s.grid.y0) / s.grid.cellY) * s.grid.nx + Math.floor((0 - s.grid.x0) / s.grid.cellX);
                expect(sim.heights[k]).toBeGreaterThanOrEqual(8.5 - 1e-6);
            }
        }
    });

    it('clears a closed pocket entered by a helix, and the outside entered from beside the stock', () => {
        const o = op(flatMill(6));
        const path = plan(pocketBlock, o);
        const { gouge, rest } = simulate(pocketBlock, o, path);
        expect(gouge).toBeLessThan(1e-3);
        expect(rest).toBeLessThanOrEqual(o.pocket3d.maxStepdown + o.pocket3d.tolerance);
        // Helix: plunge-feed moves that go round while they go down, inside the pocket.
        const ramps = feedPieces(path, ['plunge']).filter(({ from, to }) => to[2] < from[2] && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-6);
        expect(ramps.length).toBeGreaterThan(10);
        ramps.forEach(({ to }) => expect(Math.abs(to[0]) < 6 && Math.abs(to[1]) < 5).toBe(true));
        // Straight entries come down beside the stock, a tool radius off it, or where the tool has already cut.
        const { g } = setup(pocketBlock);
        const entries = path.moves.filter((m, i) => m.kind === 'plunge' && path.moves[i - 1].kind === 'rapid'
            && path.moves[i - 1].to[0] === m.to[0] && path.moves[i - 1].to[1] === m.to[1] && !(path.moves[i + 1]?.kind === 'plunge'));
        const outside = (q: number[]) => Math.hypot(Math.max(g.stock.min[0] - q[0], 0, q[0] - g.stock.max[0]), Math.max(g.stock.min[1] - q[1], 0, q[1] - g.stock.max[1]));
        expect(entries.some((m) => outside(m.to) >= 3 - 0.1)).toBe(true);
        expect(clearanceEnds(path)).toEqual([g.stock.max[2] + 15, g.stock.max[2] + 15]);
    });

    it('cuts level by level from the top down', () => {
        const path = plan(boxOnPlate, op(flatMill(6)));
        const levels = feedPieces(path, ['cut']).filter(({ from, to }) => from[2] === to[2]).map(({ to }) => to[2]);
        for (let i = 1; i < levels.length; i++) {
            expect(levels[i]).toBeLessThanOrEqual(levels[i - 1] + 1e-9);
        }
        expect(levels[0]).toBeCloseTo(7.5, 9);
    });

    it('never gouges the true shapes with flat, ball and bull-nose tools', () => {
        const slack = Math.SQRT2 * RES;
        for (const [name, shape] of [['box', boxOnPlate], ['dome', dome], ['pocket', pocketBlock]] as const) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => {
                    x.pocket3d.stockToLeave = false;
                });
                const path = plan(shape, o);
                const g = worstGouge(path, tool, shape, slack, 0.1, o.pocket3d.tolerance);
                // The walls are placed to the tolerance, either side of true.
                expect(g.depth, `${name} ${tool.type} at ${g.at}`).toBeLessThanOrEqual(o.pocket3d.tolerance);
            }
        }
        // The dome with a ball, simulated.
        // At a fine tolerance: on a steep flank the vertical depth measured here is more than the tolerance across it.
        const o = op(ballMill(6), (x) => {
            x.pocket3d.stockToLeave = false;
            x.pocket3d.tolerance = 0.001;
        });
        const { gouge, rest } = simulate(dome, o, plan(dome, o));
        expect(gouge).toBeLessThan(1e-3);
        // A ball leaves cusps between passes as well as the steps.
        const p = toolProfile(o.tool);
        expect(rest).toBeLessThanOrEqual(o.pocket3d.maxStepdown + profileHeight(p, o.pocket3d.stepover) + o.pocket3d.tolerance);
    });

    it('adds levels at flat areas when asked', () => {
        const o = op(flatMill(6), (x) => {
            x.pocket3d.flatAreaDetection = true;
        });
        const path = plan(boxOnPlate, o);
        const zs = new Set(feedPieces(path, ['cut']).map(({ to }) => Number(to[2].toFixed(6))));
        // The plate's top plus the axial stock.
        expect(zs.has(0.5)).toBe(true);
    });

    it('ramps into places too narrow for an entry helix, never straight down into stock', () => {
        // Closed slots only a little wider than the 6 mm tool, and one roomy enough for a helix.
        for (const width of [6.3, 6.5, 9]) {
            const a = width / 2;
            const shape = prismShape([
                { x0: -15, y0: -15, x1: 15, y1: -a, top: 10 }, { x0: -15, y0: a, x1: 15, y1: 15, top: 10 },
                { x0: -15, y0: -a, x1: -10, y1: a, top: 10 }, { x0: 10, y0: -a, x1: 15, y1: a, top: 10 },
                { x0: -10, y0: -a, x1: 10, y1: a, top: 4 },
            ], -5);
            const g = jobFor(shape, 2, 1);
            const o = op(flatMill(6), (x) => {
                x.pocket3d.stockToLeave = false;
            });
            const path = pocket3dToolpath(o, g, surfaceOf(shape, g, RES));
            const inSlot = feedPieces(path, ['cut']).filter(({ to }) => Math.abs(to[0]) < 10 && Math.abs(to[1]) < a && to[2] < 9.6);
            expect(inSlot.length, `width ${width} is cleared`).toBeGreaterThan(0);
            const into = deepestStraightDown(g, o.tool, path);
            expect(into.depth, `width ${width} at ${into.at}`).toBeLessThan(0.05);
            expect(worstGouge(path, o.tool, shape, Math.SQRT2 * RES, 0.1, o.pocket3d.tolerance).depth, `width ${width}`)
                .toBeLessThanOrEqual(o.pocket3d.tolerance);
        }
    });

    it('leaves a place too small to ramp into, and says so', () => {
        // A closed 6.3 mm square for the 6 mm tool: its centre has 0.3 mm to move in.
        const a = 3.15;
        const shape = prismShape([
            { x0: -15, y0: -15, x1: 15, y1: -a, top: 10 }, { x0: -15, y0: a, x1: 15, y1: 15, top: 10 },
            { x0: -15, y0: -a, x1: -a, y1: a, top: 10 }, { x0: a, y0: -a, x1: 15, y1: a, top: 10 },
            { x0: -a, y0: -a, x1: a, y1: a, top: 4 },
        ], -5);
        const g = jobFor(shape, 2, 1);
        const o = op(flatMill(6), (x) => {
            x.pocket3d.stockToLeave = false;
        });
        const path = pocket3dToolpath(o, g, surfaceOf(shape, g, RES));
        expect(path.warnings?.join(' ')).toMatch(/left uncut: too narrow to ramp into/);
        expect(feedPieces(path).filter(({ to }) => Math.abs(to[0]) < a && Math.abs(to[1]) < a && to[2] < 9.6)).toEqual([]);
        expect(deepestStraightDown(g, o.tool, path).depth).toBeLessThan(0.05);
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        expect(() => pocket3dToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Pocket clearing needs a milling tool');
        const noDia = flatMill(6);
        noDia.body = { ...noDia.body, diameter: 0 };
        expect(() => pocket3dToolpath(op(noDia), g, s)).toThrow('The tool has no diameter');
        expect(() => pocket3dToolpath(op(flatMill(), (x) => { x.pocket3d.stepover = 0; }), g, s)).toThrow('The stepover must be more than 0');
        expect(() => pocket3dToolpath(op(flatMill(), (x) => { x.pocket3d.stepover = 7; }), g, s)).toThrow('The stepover can be at most 6 mm');
        expect(() => pocket3dToolpath(op(flatMill(), (x) => { x.pocket3d.maxStepdown = 0; }), g, s)).toThrow('The maximum stepdown must be more than 0');
        expect(() => pocket3dToolpath(op(flatMill(), (x) => { x.pocket3d.rampAngle = 90; }), g, s)).toThrow('The ramp angle must be between 0 and 90 degrees');
        expect(() => pocket3dToolpath(op(flatMill(), (x) => { x.pocket3d.radialStock = -1; }), g, s)).toThrow('The stock to leave cannot be less than 0');
    });

    it('clears a round housing quickly with the defaults, never below the model and leaving nothing it may cut', () => {
        const o = op(flatMill(6));
        const { s } = setup(bowl);
        expect(s.grid.nx).toBe(400);
        const t0 = performance.now();
        const path = plan(bowl, o);
        const t = performance.now() - t0;
        console.log(`pocket clearing housing: plan ${Math.round(t)} ms, ${path.moves.length} moves, ${Math.round(path.cuttingMinutes)} min`);
        // About 10 s on an idle machine is the aim; the limit allows for a busy one.
        expect(t).toBeLessThan(60000);
        const { gouge, rest } = simulate(bowl, o, path);
        expect(gouge).toBeLessThan(1e-3);
        expect(rest).toBeLessThanOrEqual(o.pocket3d.maxStepdown + o.pocket3d.tolerance);
        const free = op(flatMill(6), (x) => {
            x.pocket3d.stockToLeave = false;
        });
        const g = worstGouge(plan(bowl, free), free.tool, bowl, Math.SQRT2 * BOWL_RES, 0.25, free.pocket3d.tolerance);
        expect(g.depth, `at ${g.at}`).toBeLessThan(1e-3);
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = pocket3dToolpath(op(flatMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`pocket clearing 120 mm: plan ${Math.round(t)} ms, ${path.moves.length} moves, cell ${cellSize(s.grid).toFixed(3)} mm`);
        expect(t).toBeLessThan(30000);
    });
});
