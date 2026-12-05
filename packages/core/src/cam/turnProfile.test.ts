import { describe, expect, it } from 'vitest';
import { noseOffset, reachableProfile, turnPathAt, turnShape, turnTipPath } from './turnEnvelope';
import {
    ballEnd, boringTool, boundary, distanceTo, feedSegments, generalTool, gouge, LATHE, Material, millTool, mirrorPath,
    STEPPED, TAPER, UNDERCUT,
} from './turnFixtures';
import { newTurnProfileSettings, turnLevelIntervals, turnProfileAllowances, turnProfileToolpath, type TurnProfileSettings } from './turnProfile';
import { turnStock, turnToolModel, turnToolpath, type TurnPoint } from './turning';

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
