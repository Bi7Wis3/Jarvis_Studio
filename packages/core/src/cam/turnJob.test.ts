import { describe, expect, it } from 'vitest';
import { boringTool, generalTool, groovingTool, LATHE, millTool, STEPPED, threadingTool, UNDERCUT } from './turnFixtures';
import { turnStock } from './turning';
import {
    firstCylinder, firstGroove, firstInnerGroove, newTurnOperation, profilingToolFor, turnCorners, turnGrooveDefaults, turnJobStock,
    turnOperationPath,
} from './turnJob';
import type { JobGeometry } from './job';

const stock = turnStock(20, 40, 1);

describe('turning job operations', () => {
    it('finds the outline\'s corners, first groove and first cylinder', () => {
        expect(turnCorners({ outer: STEPPED })).toEqual([{ z: 0, x: 5 }, { z: -10, x: 8 }, { z: -20, x: 9.5 }]);
        expect(firstGroove({ outer: UNDERCUT })).toEqual({ grooveFront: -8, grooveBack: -12, grooveBottomRadius: 4 });
        expect(firstGroove({ outer: STEPPED })).toBeNull();
        expect(firstCylinder({ outer: STEPPED })).toEqual({ threadDiameter: 10, threadStart: 0, threadEnd: -10 });
    });

    it('starts each operation from the outline and refuses the wrong tool', () => {
        const c = { stock, profile: { outer: UNDERCUT }, machine: LATHE };
        const groove = newTurnOperation('turnGroove', 'g', 'Groove', groovingTool(2), c);
        expect(groove.type === 'turnGroove' && groove.turn).toMatchObject({ grooveFront: -8, grooveBack: -12, grooveBottomRadius: 4 });
        expect(turnOperationPath(groove, stock, c.profile).moves.length).toBeGreaterThan(3);
        const chamfer = newTurnOperation('turnChamfer', 'c', 'Chamfer', generalTool(), c);
        expect(chamfer.type === 'turnChamfer' && chamfer.turn.corner).toEqual({ z: 0, x: 6 });
        const thread = newTurnOperation('turnThread', 't', 'Thread', threadingTool(), c);
        expect(thread.type === 'turnThread' && thread.turn).toMatchObject({ threadDiameter: 12, threadStart: 0, threadEnd: -8 });
        expect(() => newTurnOperation('turnFace', 'f', 'Face', millTool(), c)).toThrow('Facing needs a turning tool');
        expect(() => newTurnOperation('turnPart', 'p', 'Part', generalTool(), c)).toThrow('Parting needs a grooving tool');
    });

    it('grooves with the tool of the outside profile before it, and says when there is none', () => {
        const c = { stock, profile: { outer: UNDERCUT }, machine: LATHE };
        const profile = newTurnOperation('turnProfile', 'a', 'Profile', generalTool(), c);
        const groove = newTurnOperation('turnProfileGroove', 'b', 'Groove', groovingTool(2), c);
        expect(profilingToolFor(groove, [profile, groove])).toBe(profile.tool);
        expect(() => profilingToolFor(groove, [groove, profile])).toThrow('Add an outside Turning Profile before');
    });

    it('bores with a boring tool, grooves inside after an inside profile, and finds the bore\'s groove', () => {
        const tube = turnStock(20, 40, 1, 6);
        const bore = [{ z: 0, x: 4 }, { z: -8, x: 4 }, { z: -8, x: 6 }, { z: -12, x: 6 }, { z: -12, x: 3.5 }, { z: -25, x: 3.5 }];
        const c = { stock: tube, profile: { outer: STEPPED, inner: bore }, machine: LATHE };
        const boring = newTurnOperation('turnProfile', 'a', 'Bore', boringTool(), c);
        expect(boring.type === 'turnProfile' && boring.turn.machineInside).toBe(true);
        expect(turnOperationPath(boring, tube, c.profile).minX).toBeGreaterThanOrEqual(0);
        const outside = newTurnOperation('turnProfile', 'o', 'Profile', generalTool(), c);
        const groove = newTurnOperation('turnProfileGroove', 'b', 'Groove', groovingTool(2), c);
        const inGroove = { ...groove, turn: { ...groove.turn, machineInside: true } } as typeof groove;
        expect(profilingToolFor(inGroove, [outside, boring, inGroove])).toBe(boring.tool);
        expect(profilingToolFor(groove, [outside, boring, groove])).toBe(outside.tool);
        expect(() => profilingToolFor(inGroove, [outside, inGroove])).toThrow('Add an inside Turning Profile (boring) before');
        expect(firstInnerGroove(c.profile)).toEqual({ grooveFront: -8, grooveBack: -12, grooveBottomRadius: 6 });
        expect(turnGrooveDefaults(c.profile, tube, 2, true)).toEqual({ grooveFront: -8, grooveBack: -12, grooveBottomRadius: 6, startRadius: 4 });
        // No groove in the bore: one just inside it, a little out from the bore.
        const plain = { outer: STEPPED, inner: [{ z: 0, x: 4 }, { z: -20, x: 4 }] };
        expect(turnGrooveDefaults(plain, tube, 2, true)).toEqual({ grooveFront: -1, grooveBack: -3, grooveBottomRadius: 4.5, startRadius: 4 });
    });

    it('gives the job\'s stock its hole', () => {
        const g = { stock: { min: [-10, -10, -39], max: [10, 10, 1] } } as unknown as JobGeometry;
        expect(turnJobStock(g)).toEqual(turnStock(20, 40, 1));
        expect(turnJobStock(g, { turning: undefined })).toEqual(turnStock(20, 40, 1));
        expect(turnJobStock(g, { turning: { innerDiameter: 6, holeDepth: 21 } as never })).toEqual(turnStock(20, 40, 1, 6, 21));
        expect(turnJobStock(g, { turning: { innerDiameter: 0, holeDepth: 0 } as never })).toEqual(turnStock(20, 40, 1));
    });
});
