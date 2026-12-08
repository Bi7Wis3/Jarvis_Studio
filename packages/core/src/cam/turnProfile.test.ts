import { describe, expect, it } from 'vitest';
import { noseOffset, reachableProfile, turnPathAt, turnShape, turnTipPath } from './turnEnvelope';
import {
    ballEnd, boringTool, boundary, distanceTo, feedSegments, generalTool, gouge, LATHE, Material, millTool, mirrorPath,
    STEPPED, TAPER, UNDERCUT,
} from './turnFixtures';
import { newTurnProfileSettings, turnLevelIntervals, turnProfileAllowances, turnProfileToolpath, type TurnProfileSettings } from './turnProfile';
import { turnStock, turnToolModel, turnToolpath, type TurnPoint } from './turning';
import { turnInwardLimit, turnToolReach } from './turnCutter';
import { turnCompare, TurnSimulation } from './turnSimulate';

const stock = turnStock(20, 40, 0.5);
const tool = generalTool(0.4);
const model = turnToolModel(tool);

const settings = (patch: Partial<TurnProfileSettings> = {}): TurnProfileSettings => ({ ...newTurnProfileSettings(tool, LATHE), ...patch });
const roughOnly = (patch: Partial<TurnProfileSettings> = {}) => settings({ finishingPasses: false, ...patch });
const finishOnly = (patch: Partial<TurnProfileSettings> = {}) => settings({ roughingPasses: false, ...patch });

describe('turning tool model', () => {
    it('reads a 55 degree insert in a 93 degree holder', () => {
        expect(model.includedAngle).toBe(55);
        expect(model.leadAngle).toBe(93);
        expect(model.endAngle).toBe(32);
        expect(model.fallingLimit).toBe(30);
        expect(model.risingLimit).toBe(90);
        expect(model.noseRadius).toBe(0.4);
    });

    it('reads the style from a full ISO holder code and a neutral holder', () => {
        const t = generalTool();
        t.turningHolder = { ...t.turningHolder, style: 'PCLNR' };
        t.insert = { ...t.insert, shape: 'C' };
        expect(turnToolModel(t).leadAngle).toBe(95);
        t.turningHolder = { ...t.turningHolder, style: 'x', hand: 'N' };
        t.insert = { ...t.insert, shape: 'V' };
        expect(turnToolModel(t).leadAngle).toBe(72.5);
        expect(turnToolModel(t).endAngle).toBe(72.5);
    });
});

describe('reachable profile and nose offset', () => {
    it('bridges an undercut at the falling limit and keeps a square shoulder', () => {
        const reach = reachableProfile(UNDERCUT, model);
        // Behind the collar at Z -8 the path falls at 30 degrees until it meets the groove floor or the shoulder.
        const fall = Math.tan(30 * Math.PI / 180);
        expect(turnPathAt(reach, -9)).toBeCloseTo(6 - fall, 3);
        expect(turnPathAt(reach, -11)).toBeCloseTo(Math.max(4, 6 - 3 * fall), 3);
        expect(turnPathAt(reach, -12, 'back')).toBeCloseTo(7, 9);
        expect(turnPathAt(reach, -5)).toBeCloseTo(6, 9);
    });

    it('offsets a step by the nose radius, round over the convex corner', () => {
        const c = noseOffset(STEPPED, 0.5);
        expect(turnPathAt(c, -5)).toBeCloseTo(5.5, 3);
        // In front of the corner at Z -10, X 8: on the arc of radius 0.5 around it.
        expect(turnPathAt(c, -9.7)).toBeCloseTo(8 + Math.sqrt(0.25 - 0.09), 3);
        expect(turnPathAt(c, -15)).toBeCloseTo(8.5, 3);
        // In front of the shoulder the centre steps up at Z -9.5.
        expect(turnPathAt(c, -9.5, 'front')).toBeCloseTo(5.5, 3);
        expect(turnPathAt(c, -9.5, 'back')).toBeCloseTo(8, 3);
    });

    it('never puts the nose into the profile', () => {
        for (const p of [STEPPED, TAPER, ballEnd(), UNDERCUT]) {
            const g = turnTipPath(p, turnShape(model), { radial: 0, axial: 0 }, { tolerance: 0.001 });
            const path = { moves: g.map((to, i) => ({ kind: i ? 'cut' : 'rapid', to, feed: 1 }) as const), clockwise: true, coolant: '', cuttingMinutes: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
            expect(gouge(path, p, 0.4)).toBeLessThanOrEqual(1e-7);
        }
    });
});

describe('profile roughing', () => {
    for (const [name, profile] of [['stepped shaft', STEPPED], ['taper', TAPER], ['ball end', ballEnd()], ['undercut', UNDERCUT]] as const) {
        it(`leaves the stock for finishing on a ${name}, at most one stepdown more, and never cuts only air`, () => {
            const s = roughOnly({ finishingPasses: true, roughingPasses: true, numberOfStepovers: 1 });
            const path = turnProfileToolpath(tool, stock, { outer: profile }, { ...s, finishingPasses: false, radialStockToLeave: 0.2, axialStockToLeave: 0.2 });
            const allow = { radial: 0.2, axial: 0.2 };
            expect(gouge(path, profile, 0.4, allow)).toBeLessThanOrEqual(1e-7);

            const zBack = profile[profile.length - 1].z;
            const m = new Material(zBack - 2, stock.zFront + 2, 0.01, 0.4, stock.diameter / 2);
            for (const { from, to, move } of feedSegments(path)) {
                const removed = m.cut(from, to);
                if (move.kind === 'cut' && Math.abs(from.x - to.x) < 1e-9 && Math.abs(from.z - to.z) > 0.01) {
                    expect(removed).toBeGreaterThan(1e-6);
                }
            }
            // What a nose running along the roughing path itself would leave.
            const ideal = new Material(zBack - 2, stock.zFront + 2, 0.01, 0.4, stock.diameter / 2);
            ideal.trace(turnTipPath(profile, turnShape(model), allow, { tolerance: 0.001 }));
            let worst = 0;
            for (let i = 0; i < m.top.length; i++) {
                const z = m.z(i);
                if (z > zBack + 1 && z < profile[0].z - 0.5) {
                    worst = Math.max(worst, m.top[i] - ideal.top[i]);
                }
            }
            expect(worst).toBeLessThanOrEqual(0.25 + 1e-6);
            expect(path.moves.filter((mv) => mv.kind === 'cut').every((mv) => (mv.feed ?? 0) > 0)).toBe(true);
        });
    }

    it('takes passes of at most the stepdown from the stock radius', () => {
        const path = turnProfileToolpath(tool, stock, { outer: STEPPED }, roughOnly({ radialStockToLeave: 0.2, axialStockToLeave: 0.2 }));
        const levels = [...new Set(feedSegments(path).filter((s) => s.move.kind === 'cut' && Math.abs(s.from.x - s.to.x) < 1e-9).map((s) => Number(s.to.x.toFixed(6))))].sort((a, b) => b - a);
        expect(levels[0]).toBeGreaterThanOrEqual(10 - 0.25 - 1e-9);
        for (let i = 1; i < levels.length; i++) {
            expect(levels[i - 1] - levels[i]).toBeLessThanOrEqual(0.25 + 1e-9);
        }
        // The deepest pass is at the roughing allowance over the smallest radius: 5 + 0.2.
        expect(levels[levels.length - 1]).toBeCloseTo(5.2, 3);
        // 0.08 mm/rev at the tool's 1000 rpm.
        expect(path.moves.find((m) => m.kind === 'cut')!.feed).toBeCloseTo(80, 9);
    });

    it('splits a level at a collar and enters behind it down the flank', () => {
        const g = turnTipPath(UNDERCUT, turnShape(model), { radial: 0.2, axial: 0.2 }, { tolerance: 0.001 });
        const iv = turnLevelIntervals(g, 5);
        expect(iv.length).toBe(2);
        expect(iv[0][0]).toBe(Infinity);
        expect(iv[1][0]).toBeLessThan(iv[0][1]);
    });
});

describe('profile finishing', () => {
    for (const [name, profile] of [['stepped shaft', STEPPED], ['taper', TAPER], ['ball end', ballEnd()]] as const) {
        it(`follows the nose offset of a ${name} within the tolerance, without gouging`, () => {
            const path = turnProfileToolpath(tool, stock, { outer: profile }, finishOnly());
            expect(gouge(path, profile, 0.4)).toBeLessThanOrEqual(1e-7);
            const b = boundary(profile);
            for (const { from, to, move } of feedSegments(path)) {
                if (move.kind !== 'cut') {
                    continue;
                }
                for (const t of [0, 0.5, 1]) {
                    const c = { z: from.z + (to.z - from.z) * t + 0.4, x: from.x + (to.x - from.x) * t + 0.4 };
                    const d = distanceTo(b, c);
                    expect(d).toBeGreaterThanOrEqual(0.4 - 1e-7);
                    expect(d).toBeLessThanOrEqual(0.4 + 0.001 + 1e-6);
                }
            }
            // 0.04 mm/rev at the tool's 1000 rpm.
            expect(path.moves.find((m) => m.kind === 'cut')!.feed).toBeCloseTo(40, 9);
            expect(path.moves.some((m) => m.kind === 'lead')).toBe(true);
        });
    }

    it('turns a cylinder to its radius exactly and stands on the shoulder face', () => {
        const path = turnProfileToolpath(tool, stock, { outer: STEPPED }, finishOnly());
        const cuts = feedSegments(path).filter((s) => s.move.kind === 'cut');
        expect(cuts.some((s) => Math.abs(s.to.x - 5) < 2e-4 && s.to.z < -5)).toBe(true);
        // At the first shoulder the tip's chuck side sits on Z -10 while it climbs.
        expect(cuts.some((s) => Math.abs(s.from.z + 10) < 1e-9 && Math.abs(s.to.z + 10) < 1e-9 && s.to.x > s.from.x + 2)).toBe(true);
    });

    it('descends into an undercut no steeper than the tool allows and never gouges', () => {
        const path = turnProfileToolpath(tool, stock, { outer: UNDERCUT }, finishOnly());
        expect(gouge(path, UNDERCUT, 0.4)).toBeLessThanOrEqual(1e-7);
        for (const { from, to, move } of feedSegments(path)) {
            if (move.kind === 'cut' && to.x < from.x - 1e-9) {
                const angle = Math.atan2(from.x - to.x, Math.abs(from.z - to.z)) * 180 / Math.PI;
                expect(angle).toBeLessThanOrEqual(30 + 1e-6);
            }
        }
    });

    it('leaves the stock to leave and makes the spring pass', () => {
        const path = turnProfileToolpath(tool, stock, { outer: STEPPED }, finishOnly({ radialStockToLeave: 0.1, axialStockToLeave: 0.05, repeatFinishingPass: true }));
        expect(gouge(path, STEPPED, 0.4, { radial: 0.1, axial: 0.05 })).toBeLessThanOrEqual(1e-7);
        expect(path.moves.filter((m) => m.kind === 'lead').length).toBe(4);
        expect(turnProfileAllowances(settings({ numberOfStepovers: 2 })).finishing).toEqual([{ radial: 0.2, axial: 0.2 }, { radial: 0, axial: 0 }]);
    });

    it('converts to a Toolpath in the XZ half-plane', () => {
        const path = turnProfileToolpath(tool, stock, { outer: STEPPED }, finishOnly());
        const tp = turnToolpath(path);
        expect(tp.moves.every((m) => m.to[1] === 0 && m.to[0] >= -1e-9)).toBe(true);
        expect(tp.lowestZ).toBeCloseTo(path.minZ, 9);
        expect(tp.cuttingMinutes).toBeCloseTo(path.cuttingMinutes, 12);
    });
});

describe('boring', () => {
    const bore: TurnPoint[] = [{ z: 0, x: 6 }, { z: -10, x: 6 }, { z: -10, x: 4 }, { z: -20, x: 4 }];
    const tube = turnStock(20, 40, 0.5, 6);

    it('bores the bore without gouging, rough and finish, keeping X on the hole side', () => {
        const b = boringTool(0.2);
        const s = { ...newTurnProfileSettings(b, LATHE), machineInside: true };
        const path = turnProfileToolpath(b, tube, { outer: STEPPED, inner: bore }, s);
        const mirrored = bore.map((p) => ({ z: p.z, x: -p.x }));
        const finish = turnProfileToolpath(b, tube, { outer: STEPPED, inner: bore }, { ...s, roughingPasses: false });
        const rough = turnProfileToolpath(b, tube, { outer: STEPPED, inner: bore }, { ...s, finishingPasses: false, radialStockToLeave: 0.2, axialStockToLeave: 0.2 });
        expect(gouge(mirrorPath(finish), mirrored, 0.2, { radial: 0, axial: 0 }, -10)).toBeLessThanOrEqual(1e-7);
        expect(gouge(mirrorPath(rough), mirrored, 0.2, { radial: 0.2, axial: 0.2 }, -10)).toBeLessThanOrEqual(1e-7);
        expect(path.minX).toBeGreaterThanOrEqual(0);
        // The deepest roughing pass reaches the bore less the roughing allowance (tip X = bore radius - 0.2).
        expect(Math.max(...rough.moves.filter((m) => m.kind === 'cut').map((m) => m.to.x))).toBeCloseTo(5.8, 3);
    });

    // A blind stepped bore: 12 mm to Z -10, 8 mm to a flat floor at Z -20, in a tube drilled 6 mm to Z -20.
    const blind: TurnPoint[] = [...bore, { z: -20, x: 0 }];
    const drilled = turnStock(20, 40, 0.5, 6, 20.5);

    it('bores a blind stepped bore: in along Z inside the hole, out in X, back in, and out along Z', () => {
        const b = boringTool(0.2);
        const s = { ...newTurnProfileSettings(b, LATHE), machineInside: true };
        const path = turnProfileToolpath(b, drilled, { outer: STEPPED, inner: blind }, s);
        const moves = path.moves.filter((m) => m.kind !== 'speed');
        const hole = 3;
        // The nose stays out of the bore (checked mirrored against the bore down to its floor).
        const mirrored = [...bore.map((p) => ({ z: p.z, x: -p.x })), { z: -20, x: -hole }];
        expect(gouge(mirrorPath(path), mirrored, 0.2, { radial: 0, axial: 0 }, -10)).toBeLessThanOrEqual(1e-7);
        // Never behind the floor; the programmed tip never further out than the bore plus the nose radius.
        expect(Math.min(...moves.map((m) => m.to.z))).toBeGreaterThanOrEqual(-20 - 1e-9);
        for (const m of moves) {
            expect(m.to.x).toBeLessThanOrEqual(turnPathAt(bore, Math.min(0, m.to.z), 'max') + 0.2 + 1e-6);
        }
        // Comes in and leaves along Z at a radius inside the hole, in front of the stock.
        const first = moves[0];
        const last = moves[moves.length - 1];
        expect(first.kind).toBe('rapid');
        expect(first.to.z).toBeGreaterThan(drilled.zFront);
        expect(first.to.x).toBeLessThan(hole);
        expect(last.kind).toBe('rapid');
        expect(last.to.z).toBeGreaterThan(drilled.zFront);
        expect(last.to.x).toBeLessThan(hole);
        // Every rapid inside the stock runs where material is gone: inside the hole, or inward from a pass just cut.
        let at = first.to;
        for (const m of moves.slice(1)) {
            if (m.kind === 'rapid' && Math.min(at.z, m.to.z) < drilled.zFront) {
                const dz = Math.abs(m.to.z - at.z);
                if (dz > 1e-9) {
                    // Along Z: at a radius no larger than where the last cut left off.
                    expect(m.to.x).toBeLessThanOrEqual(Math.max(hole, at.x) + 1e-9);
                } else {
                    // Retracts go inward (towards the centre), or out to the start of the next pass.
                    expect(m.to.x <= at.x + 1e-9 || m.to.x <= hole + 1e-9).toBe(true);
                }
            }
            at = m.to;
        }
        // Retracts after each roughing pass go inward.
        const cuts = path.moves.findIndex((m) => m.kind === 'cut');
        const afterCut = path.moves.slice(cuts).find((m, i, all) => i > 0 && all[i - 1].kind === 'cut' && m.kind === 'rapid')!;
        expect(afterCut).toBeDefined();
        // The floor is finished up to the hole.
        const floor = path.moves.filter((m) => m.kind === 'cut' && Math.abs(m.to.z - (-20 + 0)) < 1e-6);
        expect(floor.length).toBeGreaterThan(0);
    });

    it('refuses in plain words what it cannot bore', () => {
        const b = boringTool(0.2);
        const s = { ...newTurnProfileSettings(b, LATHE), machineInside: true };
        const profile = { outer: STEPPED, inner: blind };
        expect(() => turnProfileToolpath(b, turnStock(20, 40, 0.5), profile, s)).toThrow(/needs a hole in the stock/);
        expect(() => turnProfileToolpath(b, drilled, { outer: STEPPED }, s)).toThrow(/no bore/);
        // A bar 6 mm across with 1 mm to spare does not go into a 6 mm hole.
        expect(() => turnProfileToolpath(boringTool(0.2, 6), drilled, profile, s)).toThrow(/does not fit the 6 mm hole.*reaches 6 mm.*needs 7.01 mm of room across.*hole is 6 mm/);
        // The bore goes deeper than the hole.
        expect(() => turnProfileToolpath(b, turnStock(20, 40, 0.5, 6, 15.5), profile, s)).toThrow(/deeper \(to Z-20\) than the hole in the stock \(to Z-15\)/);
        // The part needs material inside the hole: bore 8 mm, hole 10 mm.
        expect(() => turnProfileToolpath(b, turnStock(20, 40, 0.5, 10), profile, s)).toThrow(/narrower than the hole/);
        expect(() => turnProfileToolpath(b, turnStock(20, 40, 0.5, 13), profile, s)).toThrow(/narrower than the hole/);
        // A general tool does not bore.
        expect(() => turnProfileToolpath(tool, drilled, profile, { ...settings(), machineInside: true })).toThrow(/boring/);
    });

    it('takes a blind hole the floor of the bore sits in (read within a slice in front of it)', () => {
        const b = boringTool(0.2);
        const s = { ...newTurnProfileSettings(b, LATHE), machineInside: true, roughingPasses: false };
        // Floor read 0.05 mm in front of the hole's bottom: accepted.
        const read = [...bore.slice(0, 3), { z: -19.95, x: 4 }, { z: -19.95, x: 0 }];
        const path = turnProfileToolpath(b, drilled, { outer: STEPPED, inner: read }, s);
        expect(Math.min(...path.moves.map((m) => m.to.z))).toBeGreaterThanOrEqual(-19.95 - 1e-9);
    });
});

describe('profile errors', () => {
    it('says plainly what is wrong', () => {
        expect(() => turnProfileToolpath(millTool(), stock, { outer: STEPPED }, settings())).toThrow(/turning tool/);
        expect(() => turnProfileToolpath(tool, stock, { outer: STEPPED }, settings({ speed: { ...settings().speed, cuttingFeedratePerRevolution: 0 } }))).toThrow(/feedrate/);
        expect(() => turnProfileToolpath(tool, stock, { outer: STEPPED }, settings({ maximumRoughingStepdown: 0 }))).toThrow(/stepdown/);
        expect(() => turnProfileToolpath(tool, turnStock(10, 40), { outer: STEPPED }, settings())).toThrow(/bigger than the stock/);
        expect(() => turnProfileToolpath(tool, stock, { outer: [{ z: -5, x: 3 }, { z: 0, x: 4 }] }, settings())).toThrow(/front to the back/);
        expect(() => turnProfileToolpath(boringTool(), stock, { outer: STEPPED, inner: STEPPED }, { ...settings(), machineInside: true })).toThrow(/hole in the stock/);
        expect(() => turnProfileToolpath(tool, stock, { outer: STEPPED }, settings({ roughingPasses: false, finishingPasses: false }))).toThrow(/roughing/);
    });
});

describe('the whole boring tool in the hole', () => {
    const blind: TurnPoint[] = [{ z: 0, x: 6 }, { z: -10, x: 6 }, { z: -10, x: 4 }, { z: -20, x: 4 }, { z: -20, x: 0 }];
    const drilled = turnStock(20, 40, 0.5, 6, 20.5);
    const bar = (ic: number, across: number) => {
        const t = boringTool(0.2, across);
        t.insert = { ...t.insert, diameter: ic };
        return t;
    };
    const settings = (b: ReturnType<typeof bar>) => ({ ...newTurnProfileSettings(b, LATHE), machineInside: true });

    it('measures the insert across the hole: nose, edges and the far corner', () => {
        // D insert (55 degrees, 2.5 mm circle, side 3.052) in a 93 degree bar, nose 0.2: the far corner is the
        // farthest point, 0.2105 + 2.6678 sin 93 + 3.0520 sin 32 = 4.4918 mm from the tip.
        expect(turnToolReach(bar(2.5, 3))).toBeCloseTo(4.4918, 4);
        // The bar is farther when it is wider than the insert.
        expect(turnToolReach(bar(2.5, 4.8))).toBeCloseTo(4.8, 9);
    });

    it('refuses a big insert on a narrow bar whose far corner would cut the other side of the hole', () => {
        // A 3.2 mm D insert on a bar 3 mm across: 3 + 1 < 6 fits by the bar alone, but the insert reaches 5.798 mm.
        const big = bar(3.2, 3);
        expect(turnToolReach(big)).toBeGreaterThan(5.7);
        expect(() => turnProfileToolpath(big, drilled, { outer: STEPPED, inner: blind }, settings(big)))
            .toThrow(/does not fit the 6 mm hole.*reaches 5\.798 mm.*needs 6\.808 mm of room across.*hole is 6 mm/);
    });

    it('bores with a tool that just fits, its retracts held off the far wall, and the simulation finds the far wall untouched', () => {
        // Insert 2.74 mm across its circle: reaches about 4.94 mm; with the 1 mm safe distance and 0.01 mm kept, 5.95 of 6.
        const tight = bar(2.74, 3);
        const reach = turnToolReach(tight);
        expect(reach).toBeGreaterThan(4.9);
        expect(reach).toBeLessThan(4.99);
        // A long retract (2 mm at 45 degrees) would bring the tip to 3.x - 1.41 mm: it is held at the limit instead.
        const s = { ...settings(tight), retractDistance: 2 };
        const path = turnProfileToolpath(tight, drilled, { outer: STEPPED, inner: blind }, s);
        const limit = turnInwardLimit(tight, 3);
        expect(Math.min(...path.moves.filter((m) => m.kind !== 'speed').map((m) => m.to.x))).toBeGreaterThanOrEqual(limit - 1e-9);
        expect(path.moves.some((m) => m.kind === 'rapid' && Math.abs(m.to.x - limit) < 1e-9)).toBe(true);
        const sim = new TurnSimulation({ stock: drilled, operations: [{ id: 'a', name: 'Bore', tool: tight, path: turnToolpath(path), inside: true }] });
        sim.seek(sim.totalTime);
        expect(sim.collisions).toEqual([]);
        expect(turnCompare(sim, { outer: [{ z: 0, x: 10 }, { z: -39.5, x: 10 }], inner: blind }, 0.002).gougeCells).toBe(0);
        // Nothing beyond the bore anywhere: the far side of each slice is the same ring.
        for (let i = 0; i < sim.columns; i++) {
            const z = sim.zAt(i);
            if (z < -0.01 && z > -19.99) {
                expect(sim.inner[i]).toBeLessThanOrEqual(turnPathAt(blind.slice(0, 4), z, 'max') + 1e-9);
            }
        }
    });
});

