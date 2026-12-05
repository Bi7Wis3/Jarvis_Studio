import { describe, expect, it } from 'vitest';
import { generalTool, groovingTool, LATHE, millTool, STEPPED, threadingTool, UNDERCUT } from './turnFixtures';
import { turnStock } from './turning';
import { firstCylinder, firstGroove, newTurnOperation, profilingToolFor, turnCorners, turnOperationPath } from './turnJob';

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
});
