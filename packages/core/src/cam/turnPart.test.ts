import { describe, expect, it } from 'vitest';
import { feedSegments, generalTool, groovingTool, LATHE } from './turnFixtures';
import { newTurnPartSettings, turnPartToolpath, type TurnPartSettings } from './turnPart';
import { turnStock } from './turning';

const tool = groovingTool(2, 0.2);
const stock = turnStock(20, 40, 0.5);
const settings = (patch: Partial<TurnPartSettings> = {}): TurnPartSettings => ({ ...newTurnPartSettings(tool, stock, LATHE, -30), ...patch });

describe('parting', () => {
    it('starts slow and passes the centre by the corner radius and a little', () => {
        const s = settings();
        expect(s.speed.spindleSpeed).toBe(600);
        expect(s.speed.cuttingFeedratePerRevolution).toBe(0.03);
        expect(s.passOver).toBeCloseTo(0.3, 12);
    });

    it('plunges at the part\'s back face to its inner radius, slower near the centre', () => {
        const path = turnPartToolpath(tool, stock, settings());
        const plunges = feedSegments(path).filter((p) => p.move.kind === 'plunge');
        // The insert's front side on Z -30: its chuck-side tip at -32.
        expect(plunges.every((p) => p.to.z === -32)).toBe(true);
        expect(plunges.at(-1)!.to.x).toBeCloseTo(-0.3, 12);
        expect(path.minX).toBeCloseTo(-0.3, 12);
        // 0.03 mm/rev at 600 rpm down to radius 1, then 0.015.
        expect(plunges[0].to.x).toBe(1);
        expect(plunges[0].move.feed).toBeCloseTo(18, 9);
        expect(plunges.at(-1)!.move.feed).toBeCloseTo(9, 9);
        expect(path.moves.at(-1)).toMatchObject({ kind: 'rapid', to: { z: -32, x: 11 } });
    });

    it('pecks and changes speed only after backing out', () => {
        const path = turnPartToolpath(tool, stock, settings({ usePecking: true, peckingDepth: 4, reducedSpindleSpeed: 300 }));
        const i = path.moves.findIndex((m) => m.kind === 'speed' && m.rpm === 300);
        expect(i).toBeGreaterThan(0);
        // Backed out by the pecking retract before the change, back in at the reduced feed after it.
        expect(path.moves[i - 1]).toMatchObject({ kind: 'rapid', to: { x: 1.2 } });
        expect(path.moves[i + 1]).toMatchObject({ kind: 'plunge', to: { x: 1 }, feed: 0.015 * 300 });
        const depths = path.moves.filter((m) => m.kind === 'plunge').map((m) => m.to.x);
        expect(depths).toEqual([6, 2, 1, 1, -0.3]);
    });

    it('parts a tube only through its wall', () => {
        const path = turnPartToolpath(tool, turnStock(20, 40, 0.5, 8), settings());
        expect(path.minX).toBeCloseTo(4 - 0.3, 12);
    });

    it('says plainly what is wrong', () => {
        expect(() => turnPartToolpath(generalTool(), stock, settings())).toThrow(/grooving tool/);
        expect(() => turnPartToolpath(tool, stock, settings({ passOver: 1.5 }))).toThrow(/half the insert width/);
        expect(() => turnPartToolpath(tool, stock, settings({ partZ: -45 }))).toThrow(/outside the stock/);
        expect(() => turnPartToolpath(tool, stock, settings({ speed: { ...settings().speed, cuttingFeedratePerRevolution: 0 } }))).toThrow(/feedrate/);
    });
});
