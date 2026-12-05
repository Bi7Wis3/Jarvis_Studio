import { describe, expect, it } from 'vitest';
import { newTurnFaceSettings, turnFaceLevels, turnFaceToolpath, type TurnFaceSettings } from './turnFace';
import { feedSegments, generalTool, groovingTool, LATHE, millTool } from './turnFixtures';
import { turnStock } from './turning';

const tool = generalTool(0.4);
const stock = turnStock(20, 40, 1);
const settings = (patch: Partial<TurnFaceSettings> = {}): TurnFaceSettings => ({ ...newTurnFaceSettings(tool, stock, LATHE), ...patch });

describe('turning face', () => {
    it('starts with modest values', () => {
        const s = settings();
        expect(s).toMatchObject({ faceZ: 0, stepover: 0.25, innerRadius: -0.4, outerRadius: 10, safeDistance: 1, retractDistance: 0.5 });
        expect(s.speed.cuttingFeedratePerRevolution).toBe(0.08);
        expect(s.speed.spindleSpeed).toBe(1000);
        expect(s.speed.useConstantSurfaceSpeed).toBe(false);
    });

    it('faces from outside in to past the centre, stepping down in Z to the face', () => {
        const path = turnFaceToolpath(tool, stock, settings());
        const cuts = feedSegments(path).filter((s) => s.move.kind === 'cut');
        expect(cuts.length).toBe(4);
        for (const c of cuts) {
            expect(c.from.x).toBeCloseTo(11, 9);
            expect(c.to.x).toBeCloseTo(-0.4, 9);
            expect(c.from.z).toBeCloseTo(c.to.z, 12);
        }
        expect(cuts.map((c) => c.to.z)).toEqual([0.75, 0.5, 0.25, 0]);
        // The nose's front point (centre height) reaches the centre line.
        expect(Math.min(...cuts.map((c) => c.to.x)) + 0.4).toBeCloseTo(0, 9);
        // Nothing ever goes behind the face.
        expect(path.minZ).toBeGreaterThanOrEqual(0);
        // Each pass backs off in Z, then goes out.
        const i = path.moves.findIndex((m) => m.kind === 'cut');
        expect(path.moves[i + 1]).toMatchObject({ kind: 'rapid', to: { z: 1.25, x: -0.4 } });
        expect(path.moves[i + 2]).toMatchObject({ kind: 'rapid', to: { z: 1.25, x: 11 } });
        expect(cuts[0].move.feed).toBeCloseTo(80, 9);
    });

    it('leaves the axial stock and takes finishing passes at the finishing feed', () => {
        const s = settings({ axialStockToLeave: 0.05, finishingPasses: true, finishingStepover: 0.1, multipleFinishingPasses: true, numberOfFinishingPasses: 2 });
        const levels = turnFaceLevels(1, 0.05, s);
        expect(levels.at(-1)).toEqual({ z: 0.05, finishing: true });
        expect(levels.filter((l) => l.finishing).map((l) => Number(l.z.toFixed(9)))).toEqual([0.15, 0.05]);
        for (let i = 1; i < levels.length; i++) {
            expect(levels[i - 1].z - levels[i].z).toBeLessThanOrEqual(0.25 + 1e-9);
        }
        const path = turnFaceToolpath(tool, stock, s);
        const cuts = feedSegments(path).filter((c) => c.move.kind === 'cut');
        expect(cuts.at(-1)!.move.feed).toBeCloseTo(40, 9);
        expect(cuts[0].move.feed).toBeCloseTo(80, 9);
        expect(path.minZ).toBeCloseTo(0.05, 9);
    });

    it('changes the speed for constant surface speed at the outer diameter, within the machine', () => {
        const s = settings();
        const path = turnFaceToolpath(tool, stock, { ...s, speed: { ...s.speed, useConstantSurfaceSpeed: true, surfaceSpeed: 50 } });
        // 50 m/min at 20 mm: 796 rpm.
        expect(path.moves[0]).toMatchObject({ kind: 'speed', rpm: 796 });
        expect(path.moves.find((m) => m.kind === 'cut')!.feed).toBeCloseTo(0.08 * 796, 9);
    });

    it('says plainly what is wrong', () => {
        expect(() => turnFaceToolpath(millTool(), stock, settings())).toThrow(/turning tool/);
        expect(() => turnFaceToolpath(groovingTool(), stock, settings())).toThrow(/general turning tool/);
        expect(() => turnFaceToolpath(tool, stock, settings({ innerRadius: -0.5 }))).toThrow(/past the centre/);
        expect(() => turnFaceToolpath(tool, stock, settings({ stepover: 0 }))).toThrow(/stepover/);
        expect(() => turnFaceToolpath(tool, stock, settings({ speed: { ...settings().speed, cuttingFeedratePerRevolution: 0 } }))).toThrow(/feedrate/);
        expect(() => turnFaceToolpath(tool, stock, settings({ speed: { ...settings().speed, spindleSpeed: 5000 } }))).toThrow(/maximum/);
    });
});
