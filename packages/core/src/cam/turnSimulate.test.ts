import { describe, expect, it } from 'vitest';
import type { Toolpath } from './toolpath';
import { turnPathAt } from './turnEnvelope';
import { boringTool, generalTool, groovingTool, LATHE, STEPPED } from './turnFixtures';
import { newTurnSingleGrooveSettings, turnSingleGrooveToolpath } from './turnGroove';
import { newTurnProfileSettings, turnProfileToolpath, type TurnProfileSettings } from './turnProfile';
import { turnCutter } from './turnCutter';
import { turnCompare, turnStockOutlines, TurnSimulation } from './turnSimulate';
import { turnStock, turnToolpath, type TurnPoint, type TurnStock } from './turning';

const general = generalTool(0.4);

function simulate(stock: TurnStock, ops: { tool: ReturnType<typeof generalTool>; path: Toolpath; inside?: boolean }[]): TurnSimulation {
    const sim = new TurnSimulation({
        stock, operations: ops.map((o, i) => ({ id: `op${i}`, name: `Op ${i}`, tool: o.tool, path: o.path, inside: o.inside })),
    });
    sim.advanceTo(sim.moves.length);
    return sim;
}

/** Z values of the part's straight runs, kept `margin` away from its steps. */
function cylinderSlices(sim: TurnSimulation, profile: TurnPoint[], margin: number): number[] {
    const steps = profile.map((p) => p.z);
    const out: number[] = [];
    for (let i = 0; i < sim.columns; i++) {
        const z = sim.zAt(i);
        if (z < profile[0].z - margin && z > profile[profile.length - 1].z + margin && steps.every((s) => Math.abs(z - s) > margin)) {
            out.push(i);
        }
    }
    return out;
}

describe('turning simulation', () => {
    const stock = turnStock(20, 40, 0.5);
    const s = (patch: Partial<TurnProfileSettings> = {}) => ({ ...newTurnProfileSettings(general, LATHE), ...patch });

    it('turns the bar to the profile with rough and finish, within the slice and the stock to leave', () => {
        const path = turnToolpath(turnProfileToolpath(general, stock, { outer: STEPPED }, s()));
        const sim = simulate(stock, [{ tool: general, path }]);
        expect(sim.collisions).toEqual([]);
        // The finishing path keeps within its 0.001 mm tolerance, on the material's side.
        for (const i of cylinderSlices(sim, STEPPED, 0.45)) {
            const extra = sim.outer[i] - turnPathAt(STEPPED, sim.zAt(i), 'max');
            expect(extra).toBeGreaterThanOrEqual(-1e-9);
            expect(extra).toBeLessThanOrEqual(0.001);
        }
        const c = turnCompare(sim, { outer: STEPPED }, 0.002);
        expect(c.gougeCells).toBe(0);
        // Material is left only where the 0.4 mm nose rounds it: the two inside corners and the back end, each a
        // ring of (1 - pi / 4) r^2 in section (about 4.8 mm^3 in all).
        const ring = (1 - Math.PI / 4) * 0.16 * 2 * Math.PI;
        expect(c.restVolume).toBeLessThan(ring * (5 + 8 + 9.5) * 1.1);

        // Finishing leaving 0.1 mm radially: everywhere 0.1 mm above the cylinders.
        const left = turnToolpath(turnProfileToolpath(general, stock, { outer: STEPPED }, s({ radialStockToLeave: 0.1, axialStockToLeave: 0.1 })));
        const sim2 = simulate(stock, [{ tool: general, path: left }]);
        for (const i of cylinderSlices(sim2, STEPPED, 0.6)) {
            const extra = sim2.outer[i] - turnPathAt(STEPPED, sim2.zAt(i), 'max');
            expect(extra).toBeGreaterThanOrEqual(0.1 - 1e-9);
            expect(extra).toBeLessThanOrEqual(0.101);
        }
        expect(turnCompare(sim2, { outer: STEPPED }, 0.002).gougeCells).toBe(0);
    });

    it('leaves the roughing allowance after roughing only, never less, the levels at most a stepdown apart', () => {
        const settings = s({ finishingPasses: false, radialStockToLeave: 0.3, axialStockToLeave: 0.3 });
        const path = turnToolpath(turnProfileToolpath(general, stock, { outer: STEPPED }, settings));
        const sim = simulate(stock, [{ tool: general, path }]);
        for (const i of cylinderSlices(sim, STEPPED, 0.8)) {
            const z = sim.zAt(i);
            const extra = sim.outer[i] - turnPathAt(STEPPED, z, 'max');
            expect(extra).toBeGreaterThanOrEqual(0.3 - 1e-6);
            expect(extra).toBeLessThanOrEqual(0.3 + settings.maximumRoughingStepdown + 1e-6);
            // The lowest level reaches the smallest diameter less the allowance exactly.
            if (z > -10) {
                expect(extra).toBeLessThanOrEqual(0.3 + settings.tolerance);
            }
        }
        expect(turnCompare(sim, { outer: STEPPED }, 0.29).gougeCells).toBe(0);
    });

    it('bores a blind stepped bore in a drilled bar to its size, the outside untouched', () => {
        const b = boringTool(0.2);
        const bore: TurnPoint[] = [{ z: 0, x: 6 }, { z: -10, x: 6 }, { z: -10, x: 4 }, { z: -20, x: 4 }, { z: -20, x: 0 }];
        const drilled = turnStock(20, 40, 0.5, 6, 20.5);
        const settings = { ...newTurnProfileSettings(b, LATHE), machineInside: true };
        const path = turnToolpath(turnProfileToolpath(b, drilled, { outer: STEPPED, inner: bore }, settings));
        const sim = simulate(drilled, [{ tool: b, path, inside: true }]);
        expect(sim.collisions).toEqual([]);
        for (let i = 0; i < sim.columns; i++) {
            const z = sim.zAt(i);
            expect(sim.outer[i]).toBe(10);
            if (z < -0.25 && z > -19.75 && Math.abs(z + 10) > 0.25) {
                const short = turnPathAt(bore, z, 'max') - sim.inner[i];
                expect(short).toBeGreaterThanOrEqual(-1e-9);
                expect(short).toBeLessThanOrEqual(settings.tolerance);
            }
            if (z < -20.01) {
                // Behind the floor: the bar as it was.
                expect(sim.inner[i]).toBe(0);
            }
        }
        const c = turnCompare(sim, { outer: [{ z: 0, x: 10 }, { z: -39.5, x: 10 }], inner: bore }, 0.002);
        expect(c.gougeCells).toBe(0);
    });

    it('reports a rapid through the stock, and a holder in it', () => {
        const rapid: Toolpath = {
            moves: [{ kind: 'rapid', to: [12, 0, 2] }, { kind: 'rapid', to: [12, 0, -5] }, { kind: 'rapid', to: [7, 0, -5] }, { kind: 'rapid', to: [12, 0, -5] }],
            cuttingMinutes: 0, lowestZ: -5,
        };
        const sim = simulate(stock, [{ tool: general, path: rapid }]);
        expect(sim.collisions.length).toBe(1);
        expect(sim.collisions[0]).toMatchObject({ kind: 'rapid into stock', move: 2, operation: 0 });
        // The nose's bottom, measured at the middle of the slices: within a slice's sag.
        expect(sim.collisions[0].depth).toBeCloseTo(3, 3);
        // A rapid that stays clear is not reported.
        const clear = simulate(stock, [{ tool: general, path: { ...rapid, moves: rapid.moves.slice(0, 2) } }]);
        expect(clear.collisions).toEqual([]);

        // A general tool fed straight down 9 mm into the bar: its holder (12 mm wide, above the insert) runs into
        // stock behind the insert.
        const deep: Toolpath = { moves: [{ kind: 'rapid', to: [11, 0, -20] }, { kind: 'plunge', to: [1, 0, -20], feed: 20 }], cuttingMinutes: 0.5, lowestZ: -20 };
        // A small insert (3 mm circle) so the holder sits low enough to reach the bar.
        const small = generalTool(0.4);
        small.insert = { ...small.insert, diameter: 3 };
        const holder = simulate(stock, [{ tool: small, path: deep }]);
        expect(holder.collisions.some((c) => c.kind === 'holder into stock')).toBe(true);
        expect(holder.collisions.some((c) => c.kind === 'rapid into stock')).toBe(false);
    });

    it('cuts a groove with the insert width and its corners', () => {
        const groover = groovingTool(2, 0.1);
        const g = turnSingleGrooveToolpath(groover, stock, newTurnSingleGrooveSettings(groover, stock, LATHE, { grooveFront: -5, grooveBack: -11, grooveBottomRadius: 7 }));
        const sim = simulate(stock, [{ tool: groover, path: turnToolpath(g) }]);
        expect(sim.collisions).toEqual([]);
        for (let i = 0; i < sim.columns; i++) {
            const z = sim.zAt(i);
            if (z < -5.1 && z > -10.9) {
                expect(sim.outer[i]).toBeCloseTo(7, 6);
            } else if (z > -4.99 || z < -11.01) {
                expect(sim.outer[i]).toBe(10);
            }
        }
    });

    it('keeps time and position like the milling player, going back to the same stock', () => {
        const path = turnToolpath(turnProfileToolpath(general, stock, { outer: STEPPED }, s()));
        const sim = new TurnSimulation({ stock, operations: [{ id: 'a', name: 'A', tool: general, path }] });
        const total = sim.moves.reduce((t, m) => t + m.duration, 0);
        expect(sim.totalTime).toBeCloseTo(total, 9);
        expect(sim.operations[0].time).toBeCloseTo(total, 9);
        sim.seek(sim.totalTime);
        const end = sim.outer.slice();
        sim.seek(sim.totalTime / 3);
        const third = sim.outer.slice();
        expect(third.some((v, i) => v !== end[i])).toBe(true);
        sim.seek(sim.totalTime);
        expect(Array.from(sim.outer)).toEqual(Array.from(end));
        const fresh = new TurnSimulation({ stock, operations: [{ id: 'a', name: 'A', tool: general, path }] });
        fresh.seek(fresh.totalTime / 3);
        expect(Array.from(fresh.outer)).toEqual(Array.from(third));
        expect(sim.toolPosition()).toEqual(path.moves[path.moves.length - 1].to);
    });

    it('draws the bar as closed half sections, the hole included', () => {
        const tube = turnStock(20, 40, 0.5, 6, 20.5);
        const sim = new TurnSimulation({ stock: tube, operations: [] });
        const runs = turnStockOutlines(sim);
        expect(runs.length).toBe(1);
        const zs = runs[0].map((p) => p.z);
        expect(Math.max(...zs)).toBeCloseTo(0.5, 9);
        expect(Math.min(...zs)).toBeCloseTo(-39.5, 9);
        expect(Math.max(...runs[0].map((p) => p.r))).toBe(10);
        expect(runs[0].some((p) => p.r === 3)).toBe(true);
        expect(runs[0].length).toBeLessThan(12);
    });

    it('builds the insert from the tool: nose, edges and holder', () => {
        const c = turnCutter(general);
        expect(c.circles).toEqual([{ z: 0.4, x: 0.4, r: 0.4 }]);
        // A rhombic insert: the nose's two tangent points and three corners.
        expect(c.body.length).toBe(5);
        expect(c.holder).not.toBeNull();
        const inside = turnCutter(boringTool(0.2));
        expect(inside.inside).toBe(true);
        expect(inside.circles[0].x).toBeCloseTo(-0.2, 9);
    });
});
