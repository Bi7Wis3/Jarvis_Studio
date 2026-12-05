import { describe, expect, it } from 'vitest';
import { newTurnChamferSettings, turnChamferLine, turnChamferToolpath, type TurnChamferSettings } from './turnChamfer';
import { feedSegments, generalTool, gouge, groovingTool, LATHE, STEPPED } from './turnFixtures';
import { turnStock, type TurnPoint } from './turning';

const tool = generalTool(0.4);
const stock = turnStock(20, 40, 0.5);
const settings = (corner: TurnPoint, patch: Partial<TurnChamferSettings> = {}): TurnChamferSettings => ({ ...newTurnChamferSettings(tool, LATHE, corner), ...patch });
const COLLAR: TurnPoint[] = [{ z: 0, x: 5 }, { z: -5, x: 5 }, { z: -5, x: 3 }, { z: -10, x: 3 }];

/** Distance from a point to the infinite line through a and b. */
const lineDistance = (p: TurnPoint, a: TurnPoint, b: TurnPoint) =>
    Math.abs((b.z - a.z) * (p.x - a.x) - (b.x - a.x) * (p.z - a.z)) / Math.hypot(b.z - a.z, b.x - a.x);

describe('turning chamfer', () => {
    it('places the chamfer on the faces either side of the corner', () => {
        const line = turnChamferLine(STEPPED, { z: 0, x: 5 }, 0.5, 45);
        expect(line.from.z).toBeCloseTo(0, 12);
        expect(line.from.x).toBeCloseTo(4.5, 12);
        expect(line.to.z).toBeCloseTo(-0.5, 12);
        expect(line.to.x).toBeCloseTo(5, 12);
        expect(line.rising).toBe(true);
        const back = turnChamferLine(COLLAR, { z: -5, x: 5 }, 0.5, 25);
        expect(back.rising).toBe(false);
        expect(back.to.x).toBeCloseTo(5 - 0.5 * Math.tan(25 * Math.PI / 180), 12);
    });

    it('cuts the front corner in one pass with the nose tangent to the chamfer and no gouge', () => {
        const s = settings({ z: 0, x: 5 });
        const path = turnChamferToolpath(tool, stock, { outer: STEPPED }, s);
        const chamfered: TurnPoint[] = [{ z: 0, x: 4.5 }, { z: -0.5, x: 5 }, ...STEPPED.slice(1)];
        expect(gouge(path, chamfered, 0.4)).toBeLessThanOrEqual(1e-9);
        const cuts = feedSegments(path).filter((c) => c.move.kind === 'cut');
        expect(cuts.length).toBe(1);
        for (const p of [cuts[0].from, cuts[0].to]) {
            expect(lineDistance({ z: p.z + 0.4, x: p.x + 0.4 }, { z: 0, x: 4.5 }, { z: -0.5, x: 5 })).toBeCloseTo(0.4, 12);
        }
        // Runs on past both ends by the extension.
        expect(Math.hypot(cuts[0].to.z - cuts[0].from.z, cuts[0].to.x - cuts[0].from.x)).toBeCloseTo(0.5 * Math.SQRT2 + 1, 12);
    });

    it('cuts a falling chamfer the tool can reach, with stock to leave', () => {
        const path = turnChamferToolpath(tool, stock, { outer: COLLAR }, settings({ z: -5, x: 5 }, { chamferAngle: 25, radialStockToLeave: 0.05, axialStockToLeave: 0.05 }));
        const drop = 0.5 * Math.tan(25 * Math.PI / 180);
        const chamfered: TurnPoint[] = [{ z: 0, x: 5 }, { z: -4.5, x: 5 }, { z: -5, x: 5 - drop }, { z: -5, x: 3 }, { z: -10, x: 3 }];
        expect(gouge(path, chamfered, 0.4, { radial: 0.05, axial: 0.05 })).toBeLessThanOrEqual(1e-9);
    });

    it('says plainly what is wrong', () => {
        expect(() => turnChamferToolpath(tool, stock, { outer: COLLAR }, settings({ z: -5, x: 5 }))).toThrow(/falling towards the chuck at up to 30 degrees/);
        expect(() => turnChamferToolpath(tool, stock, { outer: STEPPED }, settings({ z: -10, x: 5 }))).toThrow(/convex/);
        expect(() => turnChamferToolpath(tool, stock, { outer: STEPPED }, settings({ z: -3, x: 5 }))).toThrow(/Pick a corner/);
        expect(() => turnChamferToolpath(tool, stock, { outer: STEPPED }, settings({ z: 0, x: 5 }, { chamferWidth: 12 }))).toThrow(/bigger than the faces/);
        expect(() => turnChamferToolpath(groovingTool(), stock, { outer: STEPPED }, settings({ z: 0, x: 5 }))).toThrow(/general turning tool/);
        expect(() => turnChamferToolpath(tool, stock, { outer: STEPPED }, settings({ z: 0, x: 5 }, { chamferAngle: 90 }))).toThrow(/angle/);
    });
});
