import { describe, expect, it } from 'vitest';
import {
    newTurnProfileGrooveSettings, newTurnSingleGrooveSettings, turnPlungePositions, turnProfileGrooveToolpath,
    turnSingleGrooveToolpath, turnUndercuts, type TurnSingleGrooveSettings,
} from './turnGroove';
import { feedSegments, generalTool, gouge, groovingTool, LATHE, millTool, UNDERCUT } from './turnFixtures';
import { turnStock, turnToolModel, type TurnPath, type TurnPoint } from './turning';

const tool = groovingTool(2, 0.1);
const stock = turnStock(20, 40, 0.5);
const groove = { grooveFront: -5, grooveBack: -11, grooveBottomRadius: 7 };
const settings = (patch: Partial<TurnSingleGrooveSettings> = {}): TurnSingleGrooveSettings => ({ ...newTurnSingleGrooveSettings(tool, stock, LATHE, groove), ...patch });

// The groove as a profile, for the gouge check.
const grooveProfile: TurnPoint[] = [{ z: 0, x: 10 }, { z: -5, x: 10 }, { z: -5, x: 7 }, { z: -11, x: 7 }, { z: -11, x: 10 }, { z: -20, x: 10 }];

/** Checks both corners and the flat between: the path shifted so each point of the insert's bottom leads. */
function insertGouge(path: TurnPath, profile: TurnPoint[], width: number, r: number, allow = { radial: 0, axial: 0 }): number {
    let worst = -Infinity;
    for (let k = 0; k <= 8; k++) {
        const d = (width - 2 * r) * k / 8;
        const shifted = { ...path, moves: path.moves.map((m) => ({ ...m, to: { z: m.to.z + d, x: m.to.x } })) };
        worst = Math.max(worst, gouge(shifted, profile, r, allow));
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
