import { describe, expect, it } from 'vitest';
import type { Chain, OperationGeometry } from './geometry';
import { MODEST_FEED } from './job';
import { morphPasses, morphToolpath, newMorphOperation, type MorphOperation } from './morph3d';
import { ballMill, domeShape, feedPieces, jobFor, surfaceOf, worstGouge } from './shapes3d.fixtures';
import type { CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const g = jobFor(dome, 2, 1);
const s = surfaceOf(dome, g, 0.25);

const op = (tool: CamTool, change?: (o: MorphOperation) => void) => {
    const o = newMorphOperation('m', 'Morph1', tool);
    o.morph.tolerance = 0.001;
    o.morph.stepover = 1;
    change?.(o);
    return o;
};
const picked = (...chains: Chain[]): OperationGeometry => ({ regions: [], holes: [], problems: [], chains });
const line = (x0: number, y0: number, x1: number, y1: number): Chain => ({ points: [[x0, y0, 0], [x1, y1, 0]], closed: false });
const ring = (r: number, from = 0, sense = 1): Chain => ({
    points: Array.from({ length: 120 }, (_, i): [number, number, number] => [r * Math.cos(from + sense * 2 * Math.PI * i / 120), r * Math.sin(from + sense * 2 * Math.PI * i / 120), 0]), closed: true,
});
const onDome = (x: number, y: number) => Math.sqrt(15 * 15 - x * x - y * y) - 3;
const settings = { useStepover: true, stepover: 1, numberOfStepovers: 4, passExtension: 0 };

describe('3D morph', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newMorphOperation('m', 'Morph1', ballMill(6));
        expect(o.type).toBe('morph3d');
        expect(o.morph).toMatchObject({ tolerance: 0.01, useStepover: true, stepover: 0.6, numberOfStepovers: 10, passExtension: 0, axialPasses: false, bothWays: true, stockToLeave: false });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('spreads passes between two lines no further apart than the stepover, the first and last on the lines', () => {
        // The lines fan out: 4 apart at one end, 8 at the other.
        const passes = morphPasses(line(-8, -2, 8, -4), line(-8, 2, 8, 4), settings, 0.2);
        expect(passes.length).toBe(9);
        expect(passes[0][0]).toEqual([-8, -2]);
        expect(passes[8][passes[8].length - 1][0]).toBeCloseTo(8, 9);
        expect(passes[8][passes[8].length - 1][1]).toBeCloseTo(4, 9);
        for (let k = 1; k < passes.length; k++) {
            passes[k].forEach((q, i) => expect(Math.hypot(q[0] - passes[k - 1][i][0], q[1] - passes[k - 1][i][1])).toBeLessThanOrEqual(1 + 1e-9));
        }
        // A given number in place of the stepover.
        expect(morphPasses(line(-8, -2, 8, -4), line(-8, 2, 8, 4), { ...settings, useStepover: false }, 0.2).length).toBe(5);
    });

    it('turns the second line to run with the first, and carries open passes on by the pass extension', () => {
        const passes = morphPasses(line(-8, -2, 8, -2), line(8, 2, -8, 2), { ...settings, passExtension: 1.5 }, 0.2);
        for (const pass of passes) {
            expect(pass[0][0]).toBeCloseTo(-9.5, 9);
            expect(pass[pass.length - 1][0]).toBeCloseTo(9.5, 9);
            expect(Math.abs(pass[0][1] - pass[pass.length - 1][1])).toBeLessThan(1e-9);
        }
    });

    it('blends two closed lines started at different places and running opposite ways into rings', () => {
        const passes = morphPasses(ring(4), ring(8, 2, -1), settings, 0.2);
        // The second starts at its point nearest the first one's start, a hair off, so the widest place is just over 4.
        expect(passes.length).toBe(6);
        passes.forEach((pass, k) => {
            for (const q of pass) {
                expect(Math.abs(Math.hypot(q[0], q[1]) - (4 + 4 * k / 5))).toBeLessThan(0.05);
            }
            expect(pass[0][0]).toBeCloseTo(pass[pass.length - 1][0], 9);
        });
    });

    it('rides on the part back and forth without gouging', () => {
        const o = op(ballMill(6));
        const path = morphToolpath(o, g, picked(line(-8, -3, 8, -3), line(-8, 3, 8, 3)), s);
        const cuts = feedPieces(path, ['cut']);
        const rows = [...new Set(cuts.filter(({ from, to }) => Math.abs(from[1] - to[1]) < 1e-9).map(({ to }) => Number(to[1].toFixed(3))))];
        expect(rows).toEqual([-3, -2, -1, 0, 1, 2, 3]);
        for (const { to } of cuts) {
            expect(to[2]).toBeGreaterThan(onDome(to[0], to[1]) - 0.02);
        }
        // Back and forth: the second row runs the other way.
        const row = (y: number) => cuts.filter(({ from, to }) => Math.abs(from[1] - y) < 1e-9 && Math.abs(to[1] - y) < 1e-9);
        expect(row(-3)[0].to[0]).toBeGreaterThan(row(-3)[0].from[0]);
        expect(row(-2)[0].to[0]).toBeLessThan(row(-2)[0].from[0]);
        expect(worstGouge(path, ballMill(6), dome, 0, 0.05, 0.001).depth).toBeLessThan(0.02);
    });

    it('cuts in passes above one another when asked, the last on the part', () => {
        const o = op(ballMill(6), (x) => {
            x.morph.axialPasses = true;
            x.morph.maxStepdown = 0.5;
            x.morph.stepdowns = 3;
            x.morph.stepover = 3;
        });
        const cuts = feedPieces(morphToolpath(o, g, picked(line(-8, -3, 8, -3), line(-8, 3, 8, 3)), s), ['cut'])
            .filter(({ from, to }) => Math.abs(to[0]) < 1e-3 + 4 && Math.abs(from[1] - to[1]) < 1e-9 && Math.abs(to[1]) < 1e-9);
        const above = [...new Set(cuts.map(({ to }) => Number((to[2] - onDome(to[0], to[1])).toFixed(1))))];
        expect(above).toEqual([1, 0.5, 0]);
    });

    it('refuses bad input in plain words', () => {
        const two = picked(line(-8, -3, 8, -3), line(-8, 3, 8, 3));
        expect(() => morphToolpath(op(ballMill(6)), g, picked(line(-8, -3, 8, -3)), s)).toThrow('the picked edges make one line');
        expect(() => morphToolpath(op(ballMill(6)), g, picked(line(-8, -3, 8, -3), ring(5)), s)).toThrow('closed and the other open');
        expect(() => morphToolpath(op(ballMill(6), (x) => {
            x.morph.useStepover = false;
            x.morph.numberOfStepovers = 0;
        }), g, two, s)).toThrow('number of stepovers');
        expect(() => morphToolpath(op(ballMill(6)), g, picked(line(40, 40, 50, 40), line(40, 45, 50, 45)), s)).toThrow('do not lie over the part');
    });
});
