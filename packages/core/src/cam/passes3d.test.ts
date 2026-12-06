import { describe, expect, it } from 'vitest';
import type { OperationGeometry } from './geometry';
import type { Vec3 } from './job';
import { morphToolpath, newMorphOperation } from './morph3d';
import { leadArc, leadOutArc, newPassShaping, shapePasses } from './passes3d';
import { newProjectOperation, projectToolpath } from './project3d';
import { ballMill, domeShape, feedPieces, jobFor, surfaceOf, worstGouge } from './shapes3d.fixtures';

const flatTip = () => -100;
const base = newPassShaping();
// Up a slope of 45 degrees, along a flat, and down again.
const hill: Vec3[] = [[0, 0, 0], [5, 0, 5], [10, 0, 5], [15, 0, 0]];

describe('pass options of the surface strategies', { timeout: 300000 }, () => {
    it('leaves out short pieces and carries open ends on straight, never below the part', () => {
        const short: Vec3[] = [[0, 5, 0], [1, 5, 0]];
        expect(shapePasses([hill, short], { ...base, minimumFragmentLength: 2 }, 0.5, flatTip)).toEqual([hill]);
        const [grown] = shapePasses([hill], { ...base, fragmentExtension: 1 }, 0.5, flatTip);
        const s = Math.SQRT1_2;
        expect(grown[0][0]).toBeCloseTo(-s, 9);
        expect(grown[0][2]).toBeCloseTo(-s, 9);
        expect(grown[grown.length - 1][0]).toBeCloseTo(15 + s, 9);
        expect(grown.length).toBe(hill.length + 4);
        // The part stands in the way of the end going down: the tool rides on it.
        const [held] = shapePasses([hill], { ...base, fragmentExtension: 1 }, 0.5, (x) => x > 15 ? 0.2 : -100);
        expect(held[held.length - 1][2]).toBe(0.2);
        // A closed pass has no ends.
        const ring: Vec3[] = [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 0, 0]];
        expect(shapePasses([ring], { ...base, fragmentExtension: 1 }, 0.5, flatTip)).toEqual([ring]);
    });

    it('splits a pass where the slope turns and runs every piece up, or down', () => {
        const up = shapePasses([hill], { ...base, upDownMilling: 'up' }, 0.5, flatTip);
        expect(up).toEqual([[[0, 0, 0], [5, 0, 5]], [[15, 0, 0], [10, 0, 5], [5, 0, 5]]]);
        const down = shapePasses([hill], { ...base, upDownMilling: 'down' }, 0.5, flatTip);
        expect(down).toEqual([[[5, 0, 5], [0, 0, 0]], [[5, 0, 5], [10, 0, 5], [15, 0, 0]]]);
        // The ripple of a level face does not split a pass.
        const rippled: Vec3[] = Array.from({ length: 40 }, (_, i): Vec3 => [i, 0, i % 2 ? 0.001 : 0]);
        expect(shapePasses([rippled], { ...base, upDownMilling: 'up' }, 0.5, flatTip)).toEqual([rippled]);
        // Slopes within the shallow angle are cut as they come.
        expect(shapePasses([hill], { ...base, upDownMilling: 'up', upDownShallowAngle: 50 }, 0.5, flatTip)).toEqual([hill]);
    });

    it('makes an upright arc that starts straight down and meets the pass along its direction', () => {
        const pass: Vec3[] = [[0, 0, 0], [10, 0, 0]];
        const arc = leadArc(pass, 2, 0.001, 50, flatTip);
        expect(arc[0][0]).toBeCloseTo(-2, 9);
        expect(arc[0][2]).toBeCloseTo(2, 9);
        for (const q of arc) {
            expect(Math.hypot(q[0], q[2] - 2)).toBeCloseTo(2, 9);
            expect(q[1]).toBe(0);
        }
        // The last piece runs nearly along the pass.
        const last = arc[arc.length - 1];
        expect(Math.abs(last[2] / last[0])).toBeLessThan(0.1);
        // On a slope the arc is square to the pass: its centre lies off the start at right angles.
        const sloped = leadArc([[0, 0, 0], [3, 0, 3]], 2, 0.001, 50, flatTip);
        for (const q of sloped) {
            expect(Math.hypot(q[0] + Math.SQRT2, q[2] - Math.SQRT2)).toBeCloseTo(2, 9);
        }
        expect(sloped[0][2]).toBeCloseTo(Math.SQRT2, 9);
        // Off the end, mirrored.
        const out = leadOutArc(pass, 2, 0.001, 50, flatTip);
        expect(out[out.length - 1][0]).toBeCloseTo(12, 9);
        expect(out[out.length - 1][2]).toBeCloseTo(2, 9);
        // A wall behind the start: the radius is halved until the arc clears it, or there is none.
        const wall = (x: number) => x < -1.2 ? 10 : -100;
        const halved = leadArc(pass, 2, 0.001, 50, wall);
        expect(halved[0][0]).toBeCloseTo(-1, 9);
        expect(leadArc(pass, 2, 0.001, 50, (x: number) => x < -0.1 ? 10 : -100)).toEqual([]);
        // Not above the retract height.
        expect(leadArc(pass, 2, 0.001, 1.5, flatTip)[0][2]).toBeCloseTo(1, 9);
    });

    const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
    const dome = domeShape(0, 0, 12, plate, -5);
    const g = jobFor(dome, 2, 1);
    const s = surfaceOf(dome, g, 0.25);
    const picked = (...lines: [number, number, number, number][]): OperationGeometry => ({
        regions: [], holes: [], problems: [], chains: lines.map(([x0, y0, x1, y1]) => ({ points: [[x0, y0, 0], [x1, y1, 0]], closed: false })),
    });

    it('cuts a projected line over a dome uphill from both sides, with arcs on and off, without gouging', () => {
        const o = newProjectOperation('p', 'P', ballMill(6));
        o.project.tolerance = 0.001;
        o.project.upDownMilling = 'up';
        o.project.leadInRadius = 1;
        o.project.leadOutRadius = 1;
        const path = projectToolpath(o, g, picked([-9, 1, 9, 1]), s);
        const cuts = feedPieces(path, ['cut']);
        for (const { from, to } of cuts) {
            expect(to[2]).toBeGreaterThanOrEqual(from[2] - 1e-9);
        }
        // Two pieces, one from each end, each with its two arcs.
        expect(feedPieces(path, ['plunge']).length).toBe(2);
        const leads = feedPieces(path, ['lead']);
        expect(leads.length).toBeGreaterThan(8);
        expect(worstGouge(path, ballMill(6), dome, 0, 0.05, 0.001).depth).toBeLessThan(0.02);
        // Down milling runs the other way.
        o.project.upDownMilling = 'down';
        for (const { from, to } of feedPieces(projectToolpath(o, g, picked([-9, 1, 9, 1]), s), ['cut'])) {
            expect(to[2]).toBeLessThanOrEqual(from[2] + 1e-9);
        }
    });

    it('gives morph passes the same options', () => {
        const o = newMorphOperation('m', 'M', ballMill(6));
        o.morph.tolerance = 0.001;
        o.morph.stepover = 2;
        o.morph.upDownMilling = 'up';
        o.morph.leadInRadius = 1;
        o.morph.leadOutRadius = 1;
        o.linking.keepDown = false;
        const path = morphToolpath(o, g, picked([-9, -2, 9, -2], [-9, 2, 9, 2]), s);
        for (const { from, to } of feedPieces(path, ['cut'])) {
            expect(to[2]).toBeGreaterThanOrEqual(from[2] - 1e-9);
        }
        expect(feedPieces(path, ['plunge']).length).toBe(6);
        expect(feedPieces(path, ['lead']).length).toBeGreaterThan(24);
        expect(worstGouge(path, ballMill(6), dome, 0, 0.05, 0.001).depth).toBeLessThan(0.02);
        // Pieces shorter than the minimum are left out: none of these passes is 30 mm long.
        o.morph.minimumFragmentLength = 30;
        expect(() => morphToolpath(o, g, picked([-9, -2, 9, -2], [-9, 2, 9, 2]), s)).toThrow('No pass is left');
    });
});
