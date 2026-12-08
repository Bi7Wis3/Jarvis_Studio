import { describe, expect, it } from 'vitest';
import { newTurnFaceSettings, turnFaceToolpath } from './turnFace';
import { boringTool, generalTool, LATHE, STEPPED, threadingTool } from './turnFixtures';
import { postLatheGrbl } from './turnPost';
import { newTurnProfileSettings, turnProfileToolpath } from './turnProfile';
import { newTurnThreadSettings, turnThreadToolpath } from './turnThread';
import { turnStock, turnWriter } from './turning';

function program() {
    const face = generalTool(0.4, 1);
    const stock = turnStock(20, 40, 0.25);
    const fs = newTurnFaceSettings(face, stock, LATHE);
    const facePath = turnFaceToolpath(face, stock, {
        ...fs, speed: { ...fs.speed, spindleSpeed: 800, cuttingFeedratePerRevolution: 0.08, coolant: 'disabled' },
    });
    const thread = threadingTool();
    thread.insert = { ...thread.insert, 'thread-pitch': 1.5 };
    const ts = newTurnThreadSettings(thread, LATHE, { threadDiameter: 12, threadStart: 0, threadEnd: -10 });
    const threadPath = turnThreadToolpath(thread, {
        ...ts, speed: { ...ts.speed, spindleSpeed: 500, coolant: 'disabled' }, threadDepth: 0.2, numberOfStepdowns: 2,
        infeedMode: 'constant infeed', infeedAngle: 0, repeatFinishingPass: false,
    });
    return [{ name: 'Face', tool: face, path: facePath }, { name: 'Thread', tool: thread, path: threadPath }];
}

describe('lathe post (GRBL L-Mega)', () => {
    it('writes a small program line by line: radius X, mm/min feeds, G33 passes, a pause to change tools', () => {
        const out = postLatheGrbl({ program: 'TEST', workOffset: 1, machine: LATHE }, program());
        expect(out.code.split('\n')).toEqual([
            '%',
            '(TEST)',
            '(T1 NOSE R=0.4 - XMIN=-0.4 - turning general)',
            '(T4 NOSE R=0.05 - XMIN=5.8 - turning threading)',
            '(X IS A RADIUS, X0 ON THE SPINDLE CENTRE LINE)',
            '(NOSE RADIUS COMPENSATION IS IN THE PATH: SET TOOLS ON THEIR TIP)',
            '(G33 Z.. K.. - K IS THE PITCH IN MM PER REV)',
            'G90 G94',
            'G21',
            '(Face)',
            '(T1 turning general NOSE R=0.4)',
            'S800 M3',
            'G4 P2',
            'G54',
            'G0 X11',
            'Z1.25',
            'Z0',
            // 0.08 mm/rev at 800 rpm.
            'G1 X-0.4 F64',
            'G0 Z0.5',
            'X11',
            'Z1.25',
            '(Thread)',
            'M5',
            'M9',
            '(Change to T4, set its X and Z, then resume)',
            'M0',
            '(T4 turning threading NOSE R=0.05)',
            'S500 M3',
            'G4 P2',
            'G54',
            'G0 X7',
            'Z3',
            'X5.9',
            'G33 Z-10 K1.5',
            'G0 X7',
            'Z3',
            'X5.8',
            'G33 Z-10 K1.5',
            'G0 X7',
            'Z3',
            'M5',
            'M9',
            'M30',
            '%',
            '',
        ]);
        expect(out.code).not.toMatch(/G95|G96|G97|G76|G8\d|M6|G7\b|G50|G98|G99|G28/);
        // No F word on a G33 line: the firmware refuses it.
        expect(out.code.split('\n').filter((l) => l.startsWith('G33')).every((l) => !l.includes('F'))).toBe(true);
        expect(out.warnings.some((w) => /G33 Z.. K../.test(w))).toBe(true);
        expect(out.warnings.some((w) => /tool change/.test(w))).toBe(true);
    });

    it('estimates the time: feeds, dwells, threads with their sync wait, rapids', () => {
        const out = postLatheGrbl({ program: 'TEST', workOffset: 1, machine: LATHE }, program());
        const face = 11.4 / 64;
        const thread = 2 * (13 / 750 + 3 / 500);
        const dwells = 2 * 2 / 60;
        expect(out.minutes.cutting).toBeCloseTo(face + thread + dwells, 9);
        expect(out.minutes.rapid).toBeGreaterThan(0);
        expect(out.minutes.total).toBeCloseTo(out.minutes.cutting + out.minutes.rapid, 12);
    });

    it('changes speed between passes with S alone, and warns about what the machine cannot do', () => {
        const tool = generalTool(0.4, 1);
        const w = turnWriter(true, 'disabled');
        w.speed(1000);
        w.rapid({ z: 1, x: 11 });
        w.feed('cut', { z: -5, x: 11 }, 3000);
        w.rapid({ z: -5, x: 12 });
        w.speed(1500);
        w.feed('cut', { z: -10, x: 12 }, 120);
        const out = postLatheGrbl({ program: 'P', workOffset: 2, machine: { ...LATHE, maxRpm: 1200, maxFeed: 2000 }, spindleDelay: 0 },
            [{ name: 'Op', tool, path: w.done() }]);
        const lines = out.code.split('\n');
        expect(lines).toContain('S1500');
        expect(lines).toContain('G55');
        expect(lines.indexOf('S1500')).toBeGreaterThan(lines.indexOf('G0 X12'));
        expect(out.warnings.some((x) => /1500 rpm is above/.test(x))).toBe(true);
        expect(out.warnings.some((x) => /3000 mm\/min is above/.test(x))).toBe(true);
    });

    it('says plainly what is wrong', () => {
        expect(() => postLatheGrbl({ program: 'P', workOffset: 1 }, [])).toThrow(/no toolpath/);
        expect(() => postLatheGrbl({ program: 'P', workOffset: 7 }, program())).toThrow(/work offsets/);
        const [a, b] = program();
        b.tool.nc = { ...b.tool.nc, number: 1 };
        expect(() => postLatheGrbl({ program: 'P', workOffset: 1 }, [a, b])).toThrow(/both T1/);
    });

    it('posts boring as radius X inside the hole: in along Z, out in X, back along Z', () => {
        const b = boringTool(0.2);
        const stock = turnStock(20, 40, 0.5, 6, 20.5);
        const bore = [{ z: 0, x: 6 }, { z: -10, x: 6 }, { z: -10, x: 4 }, { z: -20, x: 4 }, { z: -20, x: 0 }];
        const s = { ...newTurnProfileSettings(b, LATHE), machineInside: true };
        const path = turnProfileToolpath(b, stock, { outer: STEPPED, inner: bore }, { ...s, speed: { ...s.speed, coolant: 'disabled' } });
        const out = postLatheGrbl({ program: 'BORE', workOffset: 1, machine: LATHE }, [{ name: 'Bore', tool: b, path }]);
        const lines = out.code.split('\n');
        const moves = lines.filter((l) => /^G[01] /.test(l) || /^[XZ]-?\d/.test(l));
        // In: X to inside the hole first (2 = hole 3 less the 1 mm safe distance), then Z in front of the part.
        expect(moves[0]).toBe('G0 X2');
        expect(moves[1]).toBe('Z1.5');
        const xs = lines.flatMap((l) => [...l.matchAll(/X(-?[\d.]+)/g)].map((m) => Number(m[1])));
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...xs)).toBeLessThanOrEqual(6.2 + 1e-9);
        // Out: back along Z at the safe radius.
        expect(moves.slice(-2)).toEqual(['G0 X2', 'Z1.5']);
        expect(lines.some((l) => l.includes('turning boring'))).toBe(true);
    });
});
