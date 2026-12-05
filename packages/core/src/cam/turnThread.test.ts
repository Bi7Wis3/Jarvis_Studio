import { describe, expect, it } from 'vitest';
import { feedSegments, generalTool, LATHE, millTool, threadingTool } from './turnFixtures';
import { newTurnThreadSettings, turnThreadDepths, turnThreadToolpath, type TurnThreadSettings } from './turnThread';
import type { TurnPath } from './turning';

const tool = threadingTool();
tool.insert = { ...tool.insert, 'thread-pitch': 1.5 };
const settings = (patch: Partial<TurnThreadSettings> = {}): TurnThreadSettings => ({
    ...newTurnThreadSettings(tool, LATHE, { threadDiameter: 12, threadStart: 0, threadEnd: -15 }), ...patch,
});

const threads = (path: TurnPath) => feedSegments(path).filter((s) => s.move.kind === 'thread');

describe('turning thread', () => {
    it('starts gently, with the ISO depth, a 29.5 degree flank infeed and 2 x pitch of lead-in', () => {
        const s = settings();
        expect(s.threadPitch).toBe(1.5);
        expect(s.threadDepth).toBeCloseTo(0.6134 * 1.5, 12);
        expect(s).toMatchObject({ infeedMode: 'constant area', firstCutDepth: 0.1, infeedAngle: 29.5, leadIn: 3, springPasses: 1 });
        expect(s.speed.spindleSpeed).toBe(600);
    });

    it('takes passes of constant area: depth_i = depth x sqrt(i/n)', () => {
        const d = turnThreadDepths({ threadDepth: 0.9, infeedMode: 'constant area', numberOfStepdowns: 6, firstCutDepth: 0.1 });
        expect(d.length).toBe(6);
        d.forEach((v, i) => expect(v).toBeCloseTo(0.9 * Math.sqrt((i + 1) / 6), 12));
        // Every pass removes the same area of the V: d_i^2 - d_(i-1)^2 the same.
        const areas = d.map((v, i) => v * v - (i ? d[i - 1] ** 2 : 0));
        areas.forEach((a) => expect(a).toBeCloseTo(areas[0], 12));
        // From a first cut: the first pass is no deeper than it.
        const auto = turnThreadDepths({ threadDepth: 0.9201, infeedMode: 'constant area', numberOfStepdowns: 0, firstCutDepth: 0.1 });
        expect(auto[0]).toBeLessThanOrEqual(0.1 + 1e-12);
        expect(auto.length).toBe(Math.ceil((0.9201 / 0.1) ** 2));
        expect(auto.at(-1)).toBeCloseTo(0.9201, 12);
        expect(turnThreadDepths({ threadDepth: 0.3, infeedMode: 'constant infeed', numberOfStepdowns: 0, firstCutDepth: 0.1 }).map((v) => Number(v.toFixed(9)))).toEqual([0.1, 0.2, 0.3]);
    });

    it('writes every pass as one synchronised move with the pitch, kept in phase, and repeats the last depth', () => {
        const s = settings({ numberOfStepdowns: 5, springPasses: 2 });
        const path = turnThreadToolpath(tool, s);
        const t = threads(path);
        expect(t.length).toBe(7);
        const tan = Math.tan(29.5 * Math.PI / 180);
        for (const p of t) {
            expect(p.move.pitch).toBe(1.5);
            expect(p.from.x).toBe(p.to.x);
            expect(p.to.z).toBe(-15);
            // Start Z less the flank infeed's shift is the same for every pass: the thread stays in phase.
            const depth = 6 - p.to.x;
            expect(p.from.z + depth * tan).toBeCloseTo(3, 12);
            // Feed for the time estimate: pitch x rpm.
            expect(p.move.feed).toBeCloseTo(1.5 * 600, 9);
        }
        const depths = t.map((p) => 6 - p.to.x);
        expect(depths[4]).toBeCloseTo(s.threadDepth, 12);
        expect(depths[5]).toBe(depths[4]);
        expect(depths[6]).toBe(depths[4]);
        // One speed for the whole operation.
        expect(path.moves.filter((m) => m.kind === 'speed').length).toBe(1);
    });

    it('runs each pass: in at its start, along, out in X, back in Z', () => {
        const path = turnThreadToolpath(tool, settings({ numberOfStepdowns: 2, infeedAngle: 0, repeatFinishingPass: false, threadDepth: 0.2, infeedMode: 'constant infeed' }));
        expect(path.moves.map((m) => [m.kind, m.to.z, Number(m.to.x.toFixed(9))])).toEqual([
            ['speed', 3, 7], ['rapid', 3, 7], ['rapid', 3, 5.9], ['thread', -15, 5.9], ['rapid', -15, 7],
            ['rapid', 3, 7], ['rapid', 3, 5.8], ['thread', -15, 5.8], ['rapid', -15, 7], ['rapid', 3, 7],
        ]);
    });

    it('cuts multi-start threads with the lead as K, each start one pitch on', () => {
        const path = turnThreadToolpath(tool, settings({ numberOfThreads: 2, numberOfStepdowns: 2, infeedAngle: 0, repeatFinishingPass: false }));
        const t = threads(path);
        expect(t.length).toBe(4);
        expect(t.every((p) => p.move.pitch === 3)).toBe(true);
        expect(t.map((p) => p.from.z)).toEqual([3, 3, 4.5, 4.5]);
    });

    it('cuts inside threads outwards from the bore', () => {
        const inner = threadingTool(0.05, true);
        inner.insert = { ...inner.insert, 'thread-pitch': 1 };
        const s = newTurnThreadSettings(inner, LATHE, { threadDiameter: 8.917, threadStart: 0, threadEnd: -10 });
        expect(s.machineInside).toBe(true);
        expect(s.threadDepth).toBeCloseTo(0.5413, 12);
        const path = turnThreadToolpath(inner, { ...s, repeatFinishingPass: false });
        const t = threads(path);
        expect(Math.max(...t.map((p) => p.to.x))).toBeCloseTo(8.917 / 2 + 0.5413, 12);
        expect(path.minX).toBeCloseTo(8.917 / 2 - 1, 12);
    });

    it('says plainly what is wrong', () => {
        expect(() => turnThreadToolpath(millTool(), settings())).toThrow(/turning tool/);
        expect(() => turnThreadToolpath(generalTool(), settings())).toThrow(/threading tool/);
        expect(() => turnThreadToolpath(tool, settings({ threadPitch: 0 }))).toThrow(/pitch must be more than 0/);
        expect(() => turnThreadToolpath(tool, settings({ threadPitch: -1 }))).toThrow(/pitch must be more than 0/);
        expect(() => turnThreadToolpath(tool, settings({ threadEnd: 5 }))).toThrow(/towards the chuck/);
        expect(() => turnThreadToolpath(tool, settings({ infeedAngle: 35 }))).toThrow(/infeed angle/);
        expect(() => turnThreadToolpath(tool, settings({ threadingHand: 'left' }))).toThrow(/right-handed/);
        expect(() => turnThreadToolpath(tool, settings({ speed: { ...settings().speed, spindleSpeed: 0 } }))).toThrow(/spindle speed/);
    });
});
