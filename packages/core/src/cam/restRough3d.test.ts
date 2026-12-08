import { describe, expect, it } from 'vitest';
import type { P2 } from './geometry';
import type { JobGeometry, MachiningBoundary, RestMachining, Vec3 } from './job';
import { adaptive3dToolpath, newAdaptive3dOperation } from './adaptive3d';
import { restThreshold, type StandingStock } from './limits3d';
import { newPocket3dOperation, pocket3dToolpath } from './pocket3d';
import { newRampOperation, rampToolpath, type RampOperation } from './ramp3d';
import { ballMill, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape } from './shapes3d.fixtures';
import { Simulation } from './simulate';
import type { Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import type { CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
// Two blocks 6 high with a slot 9 wide between them: a 12 mm flat end mill cannot get in, a 6 mm one can.
const slotted = prismShape([plate, { x0: -14, y0: -10, x1: -4.5, y1: 10, top: 6 }, { x0: 4.5, y0: -10, x1: 14, y1: 10, top: 6 }], -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};

const pocket = (tool: CamTool, rest?: RestMachining) => {
    const o = newPocket3dOperation('p', 'Pocket', tool);
    o.pocket3d.stockToLeave = false;
    o.pocket3d.flatAreaDetection = true;
    o.pocket3d.maxStepdown = 2;
    if (rest) {
        o.rest = rest;
    }
    return o;
};
const adaptive = (tool: CamTool, rest?: RestMachining) => {
    const o = newAdaptive3dOperation('a', 'Adaptive', tool);
    o.adaptive3d.stockToLeave = false;
    o.adaptive3d.flatAreaDetection = true;
    o.adaptive3d.maxStepdown = 2;
    o.adaptive3d.tolerance = 0.02;
    if (rest) {
        o.rest = rest;
    }
    return o;
};
const previous: RestMachining = { source: 'previous', diameter: 12, cornerRadius: 0, stockToLeave: 0 };
const fromTool = (diameter: number): RestMachining => ({ source: 'tool', diameter, cornerRadius: 0, stockToLeave: 0 });

/** The simulation of these operations, on the planning grid. */
const simulate = (g: JobGeometry, ops: { tool: CamTool; path: Toolpath }[]) =>
    new Simulation({ geometry: g, operations: ops.map((o, i) => ({ id: `o${i}`, name: `O${i}`, tool: o.tool, path: o.path })), resolution: RES, maxCells: 1e6 });
const stockAfter = (g: JobGeometry, ops: { tool: CamTool; path: Toolpath }[]): StandingStock => {
    const sim = simulate(g, ops);
    sim.advanceTo(sim.moves.length);
    return { grid: sim.grid, heights: sim.heights };
};

/**
 * Runs the first operation and then the second through the simulation and checks the second's entries against the
 * stock as it then stands: no rapid into it, and no straight plunge with more than `allow` of stock under the tool.
 */
function checkEntries(g: JobGeometry, first: { tool: CamTool; path: Toolpath }, second: { tool: CamTool; path: Toolpath }, allow: number): number {
    const sim = simulate(g, [first, second]);
    const R = (second.tool.body as { diameter: number }).diameter / 2;
    const { firstMove, endMove } = sim.operations[1];
    let plunges = 0;
    for (let i = firstMove + 1; i < endMove; i++) {
        const m = sim.moves[i];
        if (m.kind !== 'plunge' || Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]) > 1e-9 || m.to[2] >= m.from[2]) {
            continue;
        }
        sim.advanceTo(i);
        plunges++;
        const gr = sim.grid;
        let top = -Infinity;
        for (let j = 0; j < gr.ny; j++) {
            for (let k = 0; k < gr.nx; k++) {
                const x = gr.x0 + (k + 0.5) * gr.cellX;
                const y = gr.y0 + (j + 0.5) * gr.cellY;
                if (Math.hypot(x - m.to[0], y - m.to[1]) <= R) {
                    top = Math.max(top, sim.heights[j * gr.nx + k]);
                }
            }
        }
        expect(top - m.to[2], `plunge to ${m.to}`).toBeLessThanOrEqual(allow);
    }
    sim.advanceTo(sim.moves.length);
    expect(sim.collisions.filter((c) => c.operation === 1 && c.kind === 'rapid into stock')).toEqual([]);
    return plunges;
}

/** Every cut of the path lies over the slot, its mouths and the rims beside them; and it cuts the slot to its floor and walls. */
function onlyTheSlot(path: Toolpath, wallX: number) {
    const cuts = feedPieces(path, ['cut']);
    expect(cuts.length).toBeGreaterThan(10);
    cuts.flatMap(({ from, to }) => [from, to]).forEach((q) => expect(Math.abs(q[0]) < 4.5 && Math.abs(q[1]) < 13.5, `${q}`).toBe(true));
    for (const side of [-1, 1]) {
        // A cut along the wall at the floor, over the middle of the slot.
        expect(cuts.some(({ from, to }) => [from, to].every((q) => Math.abs(q[0] - side * wallX) < 0.03 && Math.abs(q[2]) < 1e-6)
            && Math.min(from[1], to[1]) < 5 && Math.max(from[1], to[1]) > -5), `side ${side}`).toBe(true);
    }
}

describe('3D rest roughing', { timeout: 600000 }, () => {
    it('pocket clears only what a 12 mm pocket left in the slot, from the earlier operations or from a rest tool', () => {
        const { g, s } = setup(slotted);
        const first = pocket(flatMill(12));
        const firstPath = pocket3dToolpath(first, g, s);
        const before = stockAfter(g, [{ tool: first.tool, path: firstPath }]);
        const plain = pocket(flatMill(6));
        let t = performance.now();
        const plainPath = pocket3dToolpath(plain, g, s);
        const off = performance.now() - t;
        // Absent or taken off, the path is as it was.
        expect(pocket3dToolpath({ ...plain, rest: null }, g, s)).toEqual(plainPath);
        const timing: string[] = [];
        for (const rest of [previous, fromTool(12)]) {
            const o = pocket(flatMill(6), rest);
            t = performance.now();
            const path = pocket3dToolpath(o, g, s, undefined, before);
            timing.push(`${rest.source} ${(performance.now() - t).toFixed(0)} ms`);
            onlyTheSlot(path, 1.5);
            expect(feedPieces(path, ['cut']).length).toBeLessThan(feedPieces(plainPath, ['cut']).length / 3);
            expect(worstGouge(path, o.tool, slotted, Math.SQRT2 * RES, 0.08, o.pocket3d.tolerance).depth).toBeLessThan(1e-3);
            const plunges = checkEntries(g, { tool: first.tool, path: firstPath }, { tool: o.tool, path }, restThreshold(before.grid, o.pocket3d.tolerance) + 1e-3);
            expect(plunges).toBeGreaterThan(0);
            expect(path.warnings ?? []).toEqual([]);
        }
        console.log(`pocket on the slotted part: ${off.toFixed(0)} ms plain, with rest machining ${timing.join(', ')}`);
    });

    it('says so when nothing is left, and needs the stock for rest material from the earlier operations', () => {
        const { g, s } = setup(slotted);
        const first = pocket(flatMill(12));
        const firstPath = pocket3dToolpath(first, g, s);
        const second = pocket(flatMill(6), previous);
        const secondPath = pocket3dToolpath(second, g, s, undefined, stockAfter(g, [{ tool: first.tool, path: firstPath }]));
        const after = stockAfter(g, [{ tool: first.tool, path: firstPath }, { tool: second.tool, path: secondPath }]);
        expect(() => pocket3dToolpath(pocket(flatMill(6), previous), g, s, undefined, after)).toThrow('No rest material is left for this tool: the earlier operations');
        expect(() => adaptive3dToolpath(adaptive(flatMill(6), previous), g, s, undefined, after)).toThrow('No rest material is left for this tool: the earlier operations');
        expect(() => pocket3dToolpath(pocket(flatMill(6), fromTool(6)), g, s)).toThrow('No rest material is left for this tool: the rest material tool reaches everywhere');
        expect(() => pocket3dToolpath(pocket(flatMill(6), previous), g, s)).toThrow('The stock the earlier operations leave is not known here');
    });

    it('adaptive clears only what a 12 mm pocket left in the slot', () => {
        const { g, s } = setup(slotted);
        const first = pocket(flatMill(12));
        const firstPath = pocket3dToolpath(first, g, s);
        const before = stockAfter(g, [{ tool: first.tool, path: firstPath }]);
        const plain = adaptive(flatMill(6));
        expect(adaptive3dToolpath({ ...plain, rest: null }, g, s)).toEqual(adaptive3dToolpath(plain, g, s));
        for (const rest of [previous, fromTool(12)]) {
            const o = adaptive(flatMill(6), rest);
            const t = performance.now();
            const path = adaptive3dToolpath(o, g, s, undefined, before);
            console.log(`adaptive rest from ${rest.source} on the slotted part: ${(performance.now() - t).toFixed(0)} ms`);
            // The wall pass runs a tolerance inside the outline.
            onlyTheSlot(path, 1.5);
            expect(worstGouge(path, o.tool, slotted, Math.SQRT2 * RES, 0.08, o.adaptive3d.tolerance).depth).toBeLessThan(1e-3);
            checkEntries(g, { tool: first.tool, path: firstPath }, { tool: o.tool, path }, restThreshold(before.grid, o.adaptive3d.tolerance) + 1e-3);
        }
    });
});

const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const square = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const bound = (sketches: string[]): MachiningBoundary => ({ mode: 'selection', containment: 'center', offset: 0, sketches });

describe('3D adaptive clearing within a machining boundary', { timeout: 600000 }, () => {
    it('clears only within the boundary at every level, up to its edge, without gouging', () => {
        const { g, s } = setup(boxOnPlate);
        const o = adaptive(flatMill(6));
        o.boundary = bound(['sk']);
        const path = adaptive3dToolpath(o, g, s, [square(-12, -10, 4, 10)]);
        const moves = feedPieces(path, ['cut', 'plunge', 'lead']);
        expect(moves.length).toBeGreaterThan(10);
        const slack = o.adaptive3d.tolerance;
        moves.forEach(({ from, to }) => [from, to].forEach((q: Vec3) => expect(q[0] >= -12 - slack && q[0] <= 4 + slack && Math.abs(q[1]) <= 10 + slack, `${q}`).toBe(true)));
        // It clears up to the boundary's edge at the plate's level, beside the box.
        expect(feedPieces(path, ['cut']).some(({ to }) => to[0] > 4 - 0.1 && Math.abs(to[1]) > 7 && to[2] < 0.6)).toBe(true);
        expect(worstGouge(path, o.tool, boxOnPlate, Math.SQRT2 * RES, 0.08, o.adaptive3d.tolerance).depth).toBeLessThan(1e-3);
        expect(() => adaptive3dToolpath(o, g, s)).toThrow('Pick faces or edges of the part, or tick sketches');
    });
});

const dome = domeShape(0, 0, 12, plate, -5);
const ramp = (change?: (o: RampOperation) => void) => {
    const o = newRampOperation('r', 'Ramp', ballMill(6));
    o.ramp.maxStepdown = 1.5;
    change?.(o);
    return o;
};

describe('3D ramp with a machining boundary, slope limits and rest machining', { timeout: 600000 }, () => {
    it('ramps as before inside a boundary holding everything, and cuts outlines the boundary opens flat at their level', () => {
        const { g, s } = setup(boxOnPlate);
        const plain = rampToolpath(ramp(), g, s);
        expect(rampToolpath(ramp((o) => {
            o.boundary = bound(['sk']);
        }), g, s, [square(-30, -30, 30, 30)])).toEqual(plain);
        const o = ramp((x) => {
            x.boundary = bound(['sk']);
            // No stay-down links between levels, so every move down is plain to see.
            x.linking.keepDown = false;
        });
        const path = rampToolpath(o, g, s, [square(-30, -30, 0, 30)]);
        const cuts = feedPieces(path, ['cut', 'plunge']);
        expect(cuts.length).toBeGreaterThan(10);
        cuts.forEach(({ from, to }) => [from, to].forEach((q) => expect(q[0], `${q}`).toBeLessThanOrEqual(1e-6)));
        // Every outline is cut open by the boundary: nothing ramps.
        feedPieces(path, ['cut']).forEach(({ from, to }) => expect(Math.abs(from[2] - to[2]), `${from} ${to}`).toBeLessThan(1e-9));
        expect(feedPieces(plain, ['cut']).some(({ from, to }) => from[2] - to[2] > 1e-3)).toBe(true);
        expect(worstGouge(path, o.tool, boxOnPlate, Math.SQRT2 * RES, 0.08, o.ramp.tolerance).depth).toBeLessThan(1e-3);
    });

    it('keeps to the steep part of a dome, still ramping between whole outlines', () => {
        const { g, s } = setup(dome);
        const plain = rampToolpath(ramp(), g, s);
        const o = ramp((x) => {
            x.slope = { on: true, from: 40, to: 90 };
        });
        const path = rampToolpath(o, g, s);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        // The ball's tip rides a sphere of radius 15: steeper than 40 degrees beyond 15 sin 40 from the middle.
        const least = 15 * Math.sin(40 * Math.PI / 180);
        cuts.forEach(({ from, to }) => [from, to].forEach((q) => expect(Math.hypot(q[0], q[1]), `${q}`).toBeGreaterThan(least - 0.15)));
        expect(feedPieces(plain, ['cut']).some(({ to }) => Math.hypot(to[0], to[1]) < least - 1)).toBe(true);
        expect(cuts.some(({ from, to }) => from[2] - to[2] > 1e-3)).toBe(true);
        expect(worstGouge(path, o.tool, dome, Math.SQRT2 * RES, 0.08, o.ramp.tolerance).depth).toBeLessThan(1e-3);
    });

    it('cuts only where a 12 mm flat end mill left material in the slot', () => {
        const { g, s } = setup(slotted);
        const o = ramp((x) => {
            x.rest = fromTool(12);
        });
        const path = rampToolpath(o, g, s);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        cuts.flatMap(({ from, to }) => [from, to]).forEach((q) => expect(Math.abs(q[0]) < 5 && Math.abs(q[1]) < 13.5, `${q}`).toBe(true));
        expect(worstGouge(path, o.tool, slotted, Math.SQRT2 * RES, 0.08, o.ramp.tolerance).depth).toBeLessThan(1e-3);
        expect(() => rampToolpath(ramp((x) => {
            x.rest = previous;
        }), g, s)).toThrow('The stock the earlier operations leave is not known here');
    });
});
