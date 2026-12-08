import { describe, expect, it } from 'vitest';
import {
    newTurnProfileGrooveSettings, newTurnSingleGrooveSettings, turnPlungePositions, turnProfileGrooveToolpath,
    turnSingleGrooveToolpath, turnUndercuts, type TurnSingleGrooveSettings,
} from './turnGroove';
import { boringTool, feedSegments, generalTool, gouge, groovingTool, LATHE, millTool, mirrorPath, UNDERCUT } from './turnFixtures';
import { turnInwardLimit, turnToolReach } from './turnCutter';
import { turnStock, turnToolModel, type TurnPath, type TurnPoint } from './turning';

const tool = groovingTool(2, 0.1);
const stock = turnStock(20, 40, 0.5);
const groove = { grooveFront: -5, grooveBack: -11, grooveBottomRadius: 7 };
const settings = (patch: Partial<TurnSingleGrooveSettings> = {}): TurnSingleGrooveSettings => ({ ...newTurnSingleGrooveSettings(tool, stock, LATHE, groove), ...patch });

// The groove as a profile, for the gouge check.
const grooveProfile: TurnPoint[] = [{ z: 0, x: 10 }, { z: -5, x: 10 }, { z: -5, x: 7 }, { z: -11, x: 7 }, { z: -11, x: 10 }, { z: -20, x: 10 }];

/** Checks both corners and the flat between: the path shifted so each point of the insert's bottom leads. */
function insertGouge(path: TurnPath, profile: TurnPoint[], width: number, r: number, allow = { radial: 0, axial: 0 }, floor = 0): number {
    let worst = -Infinity;
    for (let k = 0; k <= 8; k++) {
        const d = (width - 2 * r) * k / 8;
        const shifted = { ...path, moves: path.moves.map((m) => ({ ...m, to: { z: m.to.z + d, x: m.to.x } })) };
        worst = Math.max(worst, gouge(shifted, profile, r, allow, floor));
    }
    return worst;
}

describe('single groove', () => {
    it('plunges side by side with the stated overlap and a flat floor, leaving stock for the finish', () => {
        const s = settings();
        const path = turnSingleGrooveToolpath(tool, stock, { ...s, finishingPasses: true });
        const plunges = feedSegments(path).filter((p) => p.move.kind === 'plunge' && p.to.x < p.from.x && Math.abs(p.to.x - 7.1) < 1e-9);
        const zs = plunges.map((p) => p.to.z);
        // Front plunge's front side 0.1 off the front wall, back plunge's back side 0.1 off the back wall.
        expect(zs[0] + 2).toBeCloseTo(-5.1, 9);
        expect(zs.at(-1)).toBeCloseTo(-10.9, 9);
        for (let i = 1; i < zs.length; i++) {
            const gap = zs[i - 1] - zs[i];
            expect(gap).toBeLessThanOrEqual(s.maximumGroovingStepover + 1e-9);
            // Overlap of the flat parts of the insert's bottom: the floor has no ridges.
            expect(2 - 2 * 0.1 - gap).toBeGreaterThanOrEqual(-1e-9);
        }
        expect(insertGouge({ ...path, moves: path.moves }, grooveProfile, 2, 0.1)).toBeLessThanOrEqual(1e-7);
    });

    it('finishes down the front wall, along the floor and up the back wall', () => {
        const path = turnSingleGrooveToolpath(tool, stock, settings({ roughingPasses: false }));
        const feeds = feedSegments(path);
        expect(feeds[0].to).toEqual({ z: -7, x: 7 });
        expect(feeds[0].from.z).toBe(-7);
        expect(feeds[1].to).toEqual({ z: -11, x: 7 });
        expect(feeds[2].to).toEqual({ z: -11, x: 10 });
        // 0.03 mm/rev at 1000 rpm.
        expect(feeds[1].move.feed).toBeCloseTo(30, 9);
        expect(insertGouge(path, grooveProfile, 2, 0.1)).toBeLessThanOrEqual(1e-7);
    });

    it('pecks when asked', () => {
        const path = turnSingleGrooveToolpath(tool, stock, settings({ usePecking: true, peckingDepth: 1, finishingPasses: false }));
        const first = path.moves.findIndex((m) => m.kind === 'plunge');
        expect(path.moves.slice(first, first + 6).map((m) => [m.kind, Number(m.to.x.toFixed(6))])).toEqual([
            ['plunge', 9], ['rapid', 9.2], ['plunge', 8], ['rapid', 8.2], ['plunge', 7], ['rapid', 11],
        ]);
    });

    it('lays out plunges evenly', () => {
        expect(turnPlungePositions(0, -3, 1.5)).toEqual([0, -1.5, -3]);
        expect(turnPlungePositions(-1, -1, 1)).toEqual([-1]);
    });

    it('says plainly what is wrong', () => {
        expect(() => turnSingleGrooveToolpath(generalTool(), stock, settings())).toThrow(/grooving tool/);
        expect(() => turnSingleGrooveToolpath(millTool(), stock, settings())).toThrow(/turning tool/);
        expect(() => turnSingleGrooveToolpath(tool, stock, settings({ grooveFront: -5, grooveBack: -6 }))).toThrow(/narrower than the grooving insert/);
        expect(() => turnSingleGrooveToolpath(tool, stock, settings({ maximumGroovingStepover: 1.9 }))).toThrow(/at most 1.8 mm/);
        expect(() => turnSingleGrooveToolpath(tool, stock, settings({ grooveBottomRadius: 12 }))).toThrow(/below the start radius/);
        expect(() => turnSingleGrooveToolpath(tool, stock, settings({ speed: { ...settings().speed, cuttingFeedratePerRevolution: 0 } }))).toThrow(/feedrate/);
    });
});

describe('profile groove', () => {
    const profiling = generalTool(0.4);

    it('finds the undercut the profiling tool leaves behind the collar', () => {
        const regions = turnUndercuts(UNDERCUT, turnToolModel(profiling), 0.005);
        expect(regions.length).toBe(1);
        expect(regions[0][1]).toBeCloseTo(-8, 2);
        // The 30 degree flank from the collar's corner meets the floor 2 / tan 30 behind it.
        expect(regions[0][0]).toBeCloseTo(-8 - 2 / Math.tan(Math.PI / 6), 1);
    });

    it('grooves the undercut out without gouging and reaches its floor and wall', () => {
        const s = newTurnProfileGrooveSettings(tool, stock, LATHE);
        const path = turnProfileGrooveToolpath(tool, stock, { outer: UNDERCUT }, profiling, s);
        expect(insertGouge(path, UNDERCUT, 2, 0.1)).toBeLessThanOrEqual(1e-7);
        const rough = turnProfileGrooveToolpath(tool, stock, { outer: UNDERCUT }, profiling, { ...s, finishingPasses: false, radialStockToLeave: 0.1, axialStockToLeave: 0.1 });
        expect(insertGouge(rough, UNDERCUT, 2, 0.1, { radial: 0.1, axial: 0.1 })).toBeLessThanOrEqual(1e-7);
        const feeds = feedSegments(path);
        // The finishing pass goes down the collar's back wall (insert front side at Z -8) to the floor.
        expect(feeds.some((f) => Math.abs(f.to.z + 10) < 1e-6 && Math.abs(f.to.x - 4) < 2e-3)).toBe(true);
        expect(Math.min(...feeds.map((f) => f.to.x))).toBeGreaterThanOrEqual(4 - 1e-9);
    });

    it('says when there is nothing to groove', () => {
        const s = newTurnProfileGrooveSettings(tool, stock, LATHE);
        const plain: TurnPoint[] = [{ z: 0, x: 5 }, { z: -10, x: 5 }, { z: -10, x: 8 }, { z: -20, x: 8 }];
        expect(() => turnProfileGrooveToolpath(tool, stock, { outer: plain }, profiling, s)).toThrow(/nothing to groove/);
    });
});

describe('inside grooves', () => {
    // A grooving bar 4 mm across from the insert's tip.
    const bar = groovingTool(2, 0.1);
    bar.turningHolder = { ...bar.turningHolder, 'cutting-width': 4 };
    const tube = turnStock(20, 40, 0.5, 10);
    const inside = { grooveFront: -5, grooveBack: -11, grooveBottomRadius: 8, startRadius: 5, machineInside: true };
    const s = (patch: Partial<TurnSingleGrooveSettings> = {}): TurnSingleGrooveSettings =>
        ({ ...newTurnSingleGrooveSettings(bar, tube, LATHE, inside), ...patch });
    // The bore with its groove, mirrored (X negated), material below.
    const mirrored: TurnPoint[] = [{ z: 0, x: -5 }, { z: -5, x: -5 }, { z: -5, x: -8 }, { z: -11, x: -8 }, { z: -11, x: -5 }, { z: -20, x: -5 }];

    it('grooves outward from the bore without gouging, in and out along Z inside the hole', () => {
        const path = turnSingleGrooveToolpath(bar, tube, s());
        expect(insertGouge(mirrorPath(path), mirrored, 2, 0.1, { radial: 0, axial: 0 }, -10)).toBeLessThanOrEqual(1e-7);
        const moves = path.moves.filter((m) => m.kind !== 'speed');
        expect(path.minX).toBeGreaterThanOrEqual(0);
        // Reaches the floor at radius 8, plunging outward.
        const feeds = feedSegments(path);
        expect(Math.max(...feeds.map((f) => f.to.x))).toBeCloseTo(8, 9);
        expect(feeds.filter((f) => f.move.kind === 'plunge').every((f) => f.to.x >= f.from.x - 1e-9)).toBe(true);
        // Rapids at the start radius less the safe distance; in and out along Z from in front of the stock.
        const first = moves[0];
        const last = moves[moves.length - 1];
        for (const m of [first, last]) {
            expect(m.kind).toBe('rapid');
            expect(m.to.z).toBeGreaterThan(tube.zFront);
            expect(m.to.x).toBeCloseTo(4, 9);
        }
        for (const m of moves.filter((q) => q.kind === 'rapid')) {
            expect(m.to.x).toBeLessThanOrEqual(5 + 1e-9);
        }
    });

    it('pecks inside too, a long peck retract held off the far wall', () => {
        const long = turnSingleGrooveToolpath(bar, tube, s({ usePecking: true, peckingDepth: 1, peckingRetract: 4 }));
        const limit = turnInwardLimit(bar, 5);
        expect(Math.min(...long.moves.filter((m) => m.kind !== 'speed').map((m) => m.to.x))).toBeGreaterThanOrEqual(limit - 1e-9);
        const path = turnSingleGrooveToolpath(bar, tube, s({ usePecking: true, peckingDepth: 1, peckingRetract: 0.3 }));
        expect(insertGouge(mirrorPath(path), mirrored, 2, 0.1, { radial: 0, axial: 0 }, -10)).toBeLessThanOrEqual(1e-7);
        // Peck retracts go back inward.
        const pecks = path.moves.filter((m, i) => m.kind === 'rapid' && path.moves[i - 1]?.kind === 'plunge' && m.to.x > 4 + 1e-9);
        expect(pecks.length).toBeGreaterThan(0);
    });

    it('leaves operations saved without the setting as outside grooves', () => {
        const { machineInside: _drop, ...old } = settings();
        expect(turnSingleGrooveToolpath(tool, stock, old as TurnSingleGrooveSettings)).toEqual(turnSingleGrooveToolpath(tool, stock, settings({ machineInside: false })));
    });

    it('says plainly what is wrong inside', () => {
        expect(() => turnSingleGrooveToolpath(bar, turnStock(20, 40, 0.5), s())).toThrow(/needs a hole in the stock/);
        expect(() => turnSingleGrooveToolpath(bar, tube, s({ grooveBottomRadius: 4 }))).toThrow(/further out than the start radius/);
        expect(() => turnSingleGrooveToolpath(bar, tube, s({ grooveBottomRadius: 10 }))).toThrow(/outside the stock/);
        const fat = groovingTool(2, 0.1);
        fat.turningHolder = { ...fat.turningHolder, 'cutting-width': 9.5 };
        expect(() => turnSingleGrooveToolpath(fat, tube, s())).toThrow(/does not fit the 10 mm hole/);
        // A bar that fits by its cutting width, but the insert is 9.5 mm deep: it would cut the far side.
        const deep = groovingTool(2, 0.1);
        deep.turningHolder = { ...deep.turningHolder, 'cutting-width': 4 };
        deep.insert = { ...deep.insert, 'head-length': 9.5 };
        expect(turnToolReach(deep)).toBeCloseTo(9.5, 9);
        expect(() => turnSingleGrooveToolpath(deep, tube, s())).toThrow(/does not fit the 10 mm hole.*reaches 9.5 mm.*needs 10.51 mm of room/);
        expect(() => turnSingleGrooveToolpath(bar, turnStock(20, 40, 0.5, 10, 8.5), s())).toThrow(/behind the bottom of the hole/);
    });

    it('grooves the undercut in a bore the boring bar cannot reach', () => {
        // Bore 8 mm, a groove out to 12 mm from Z -8 to -12, then 7 mm on; a tube drilled 6 mm through.
        const bore: TurnPoint[] = [{ z: 0, x: 4 }, { z: -8, x: 4 }, { z: -8, x: 6 }, { z: -12, x: 6 }, { z: -12, x: 3.5 }, { z: -25, x: 3.5 }];
        const drilled = turnStock(20, 40, 0.5, 6);
        // A small inside grooving bar: insert 2.5 mm deep on a bar 4 mm across, fitting the 6 mm hole.
        const small = groovingTool(2, 0.1);
        small.turningHolder = { ...small.turningHolder, 'cutting-width': 4 };
        small.insert = { ...small.insert, 'head-length': 2.5 };
        const ps = { ...newTurnProfileGrooveSettings(small, drilled, LATHE), machineInside: true, startRadius: 3 };
        const path = turnProfileGrooveToolpath(small, drilled, { outer: [{ z: 0, x: 10 }, { z: -25, x: 10 }], inner: bore }, boringTool(0.2), ps);
        const flipped = bore.map((p) => ({ z: p.z, x: -p.x }));
        expect(insertGouge(mirrorPath(path), flipped, 2, 0.1, { radial: 0, axial: 0 }, -10)).toBeLessThanOrEqual(1e-7);
        expect(Math.max(...feedSegments(path).map((f) => f.to.x))).toBeCloseTo(6, 3);
        expect(() => turnProfileGrooveToolpath(small, drilled, { outer: [{ z: 0, x: 10 }, { z: -25, x: 10 }], inner: bore }, generalTool(0.4), ps)).toThrow(/boring/);
        // The 6 mm deep insert of the other bar would reach the far side of this hole.
        expect(() => turnProfileGrooveToolpath(bar, drilled, { outer: [{ z: 0, x: 10 }, { z: -25, x: 10 }], inner: bore }, boringTool(0.2), ps)).toThrow(/does not fit the 6 mm hole/);
    });
});
