import { describe, expect, it } from 'vitest';
import { circularToolpath, newCircularOperation } from './circular';
import type { HoleGeometry, OperationGeometry } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import type { Toolpath } from './toolpath';
import { newTool } from './tools';

// Stock from Z -20 to 0: retract 5, clearance 15.
const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const mill = (diameter = 6) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter, 'corner-radius': 0 };
    t.motion = { ...t.motion, 'cutting-feedrate': 600, 'plunge-feedrate': 150 };
    return t;
};

const hole = (x: number, y: number, diameter = 20, bottom = -5): HoleGeometry => ({ x, y, diameter, top: 0, bottom, through: false });
const picked = (holes: HoleGeometry[]): OperationGeometry => ({ regions: [], holes, problems: [] });
const op = (diameter = 6) => {
    const o = newCircularOperation('c', 'Circular1', mill(diameter));
    o.circular.maxStepdown = 2;
    return o;
};

const feeds = (path: Toolpath) =>
    path.moves.flatMap((m, i) => i > 0 && m.kind !== 'rapid' && m.kind !== 'dwell' ? [{ from: path.moves[i - 1].to, to: m.to, kind: m.kind }] : []);
const off = (p: Vec3, h: HoleGeometry) => Math.hypot(p[0] - h.x, p[1] - h.y);

function farthest(path: Toolpath, h: HoleGeometry): number {
    let most = 0;
    for (const { from, to } of feeds(path)) {
        for (let t = 0; t <= 1; t += 0.05) {
            most = Math.max(most, off([from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1]), 0], h));
        }
    }
    return most;
}

/** The circles cut: radius, level and signed angle swept (positive counter-clockwise) of each run of cutting moves. */
function circles(path: Toolpath, h: HoleGeometry): { r: number; z: number; angle: number }[] {
    const out: { r: number; z: number; angle: number }[] = [];
    let open = false;
    for (const { from, to, kind } of feeds(path)) {
        if (kind !== 'cut') {
            open = false;
            continue;
        }
        if (!open) {
            out.push({ r: off(to, h), z: to[2], angle: 0 });
            open = true;
        }
        const a = Math.atan2(from[1] - h.y, from[0] - h.x);
        const b = Math.atan2(to[1] - h.y, to[0] - h.x);
        const c = out[out.length - 1];
        c.angle += Math.atan2(Math.sin(b - a), Math.cos(b - a));
        c.r = Math.max(c.r, off(to, h));
    }
    return out;
}

describe('circular', () => {
    it('makes a new operation with modest starting values', () => {
        const o = newCircularOperation('c', 'C', mill(6));
        expect(o.circular).toMatchObject({ multipleDepths: true, maxStepdown: 3, stepover: 2.4, leadRadius: 0.6, leadToCenter: true, direction: 'climb' });
        expect(newCircularOperation('c', 'C', mill(0.1)).circular.maxStepdown).toBe(0.1);
        expect(o.heights.bottom).toEqual({ mode: 'hole bottom', offset: 0 });
    });

    it('cuts a full circle at the wall at every level, without leaving the hole', () => {
        const h = hole(3, 4, 20.0002);
        const path = circularToolpath(op(), g, picked([h]));
        const wall = 10.0001 - 3;
        expect(farthest(path, h)).toBeLessThanOrEqual(wall + 1e-9);
        const cut = circles(path, h);
        expect(cut.map((c) => c.z)).toEqual([-2, -4, -5]);
        for (const c of cut) {
            expect(c.r).toBeCloseTo(wall, 9);
            expect(c.angle).toBeCloseTo(2 * Math.PI, 6);
        }
        // Down to each level at the centre, at the plunge feedrate.
        const plunges = path.moves.filter((m) => m.kind === 'plunge');
        expect(plunges.every((m) => m.to[0] === 3 && m.to[1] === 4 && m.feed === 60)).toBe(true);
        expect(path.moves[0]).toEqual({ kind: 'rapid', to: [3, 4, 15] });
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
    });

    it('leads on and off along arcs that touch the circle', () => {
        const h = hole(0, 0);
        const path = circularToolpath(op(), g, picked([h]));
        const moves = path.moves;
        const first = moves.findIndex((m) => m.kind === 'cut');
        // The last lead-in piece arrives at the circle going along it.
        const a = moves[first - 2].to;
        const b = moves[first - 1].to;
        expect(moves[first - 1].kind).toBe('lead');
        expect(off(b, h)).toBeCloseTo(7, 9);
        const dir = [b[0] - a[0], b[1] - a[1]];
        expect(Math.abs(dir[0]) / Math.hypot(dir[0], dir[1])).toBeLessThan(0.2);
        // Leads stay inside and end at the centre.
        expect(moves.filter((m) => m.kind === 'lead').every((m) => off(m.to, h) <= 7 + 1e-9)).toBe(true);
        const afterCut = moves.slice(first).findIndex((m) => m.kind !== 'cut') + first;
        const back = moves.slice(afterCut).find((m) => off(m.to, h) < 1e-9)!;
        expect(back.kind).toBe('lead');
    });

    it('starts the leads a lead radius inside when not from the centre', () => {
        const h = hole(0, 0);
        const o = op();
        o.circular.leadToCenter = false;
        o.circular.leadRadius = 1;
        const path = circularToolpath(o, g, picked([h]));
        expect(farthest(path, h)).toBeLessThanOrEqual(7 + 1e-9);
        expect(circles(path, h)).toHaveLength(3);
        const leadsAtCentre = path.moves.filter((m, i) => i > 0 && m.kind === 'lead' && off(m.to, h) < 1e-9);
        // Only the moves back to the middle before each plunge.
        expect(leadsAtCentre.length).toBeLessThanOrEqual(3);
    });

    it('goes straight on and off when the lead radius is 0', () => {
        const h = hole(0, 0);
        const o = op();
        o.circular.leadRadius = 0;
        const path = circularToolpath(o, g, picked([h]));
        expect(farthest(path, h)).toBeLessThanOrEqual(7 + 1e-9);
        expect(circles(path, h).every((c) => Math.abs(c.angle - 2 * Math.PI) < 1e-6)).toBe(true);
    });

    it('makes even stepdowns when asked', () => {
        const h = hole(0, 0);
        const o = op();
        o.circular.evenStepdowns = true;
        const zs = circles(circularToolpath(o, g, picked([h])), h).map((c) => c.z);
        expect(zs.map((z) => Number(z.toFixed(9)))).toEqual([-5 / 3, -10 / 3, -5].map((z) => Number(z.toFixed(9))));
        o.circular.multipleDepths = false;
        expect(circles(circularToolpath(o, g, picked([h])), h).map((c) => c.z)).toEqual([-5]);
    });

    it('turns counter-clockwise when climbing with a clockwise spindle, and the other way otherwise', () => {
        const h = hole(0, 0);
        const o = op();
        const sense = () => Math.sign(circles(circularToolpath(o, g, picked([h])), h)[0].angle);
        expect(sense()).toBe(1);
        o.circular.direction = 'conventional';
        expect(sense()).toBe(-1);
        o.feeds.clockwise = false;
        expect(sense()).toBe(1);
        o.circular.direction = 'climb';
        expect(sense()).toBe(-1);
        expect(farthest(circularToolpath(o, g, picked([h])), h)).toBeLessThanOrEqual(7 + 1e-9);
    });

    it('runs the multiple passes from the inside outwards at each level, and repeats the wall circle', () => {
        const h = hole(0, 0, 30);
        const o = op();
        Object.assign(o.circular, { multiplePasses: true, stepovers: 2, stepover: 3, repeatFinishingPass: true, multipleDepths: false });
        const path = circularToolpath(o, g, picked([h]));
        expect(circles(path, h).map((c) => Number(c.r.toFixed(9)))).toEqual([6, 9, 12, 12]);
        expect(farthest(path, h)).toBeLessThanOrEqual(12 + 1e-9);
    });

    it('keeps the stock to leave off the wall', () => {
        const h = hole(0, 0);
        const o = op();
        Object.assign(o.circular, { stockToLeave: true, radialStock: 0.25 });
        const path = circularToolpath(o, g, picked([h]));
        expect(farthest(path, h)).toBeCloseTo(6.75, 9);
    });

    it('mills several holes nearest first, with a retract between them, and ends at the clearance height', () => {
        const holes = [hole(0, 0), hole(50, 0), hole(25, 0)];
        const path = circularToolpath(op(), g, picked(holes));
        const order = path.moves.filter((m) => m.kind === 'cut').map((m) => holes.findIndex((h) => off(m.to, h) < 8))
            .filter((i, j, all) => all.indexOf(i) === j);
        expect(order).toEqual([0, 2, 1]);
        path.moves.forEach((m, i) => {
            const q = path.moves[i - 1]?.to;
            if (q && Math.hypot(m.to[0] - q[0], m.to[1] - q[1]) > 10) {
                expect(m.kind).toBe('rapid');
                expect(q[2]).toBeGreaterThanOrEqual(5);
                expect(m.to[2]).toBeGreaterThanOrEqual(5);
            }
        });
        for (const h of holes) {
            const mine = path.moves.filter((m) => off(m.to, h) < 8);
            expect(farthest({ moves: mine, cuttingMinutes: 0, lowestZ: 0 }, h)).toBeLessThanOrEqual(7 + 1e-9);
            expect(circles({ moves: mine, cuttingMinutes: 0, lowestZ: 0 }, h)).toHaveLength(3);
        }
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
    });

    it('refuses what cannot be milled', () => {
        const o = op();
        expect(() => circularToolpath(o, g, picked([]))).toThrow('Pick the holes to mill');
        expect(() => circularToolpath(o, g, picked([hole(1, 2, 6)]))).toThrow('The tool does not fit into the hole at X1 Y2');
        expect(() => circularToolpath(o, g, picked([hole(3, 4, 0)]))).toThrow('The pick at X3 Y4 is a point');
        const step = op();
        step.circular.maxStepdown = 0;
        expect(() => circularToolpath(step, g, picked([hole(0, 0)]))).toThrow('stepdown');
        const passes = op();
        Object.assign(passes.circular, { multiplePasses: true, stepover: -1 });
        expect(() => circularToolpath(passes, g, picked([hole(0, 0)]))).toThrow('stepover');
        const stock = op();
        Object.assign(stock.circular, { stockToLeave: true, radialStock: -0.1 });
        expect(() => circularToolpath(stock, g, picked([hole(0, 0)]))).toThrow('stock to leave');
        const turning = newCircularOperation('c', 'C', newTool('turning general', 't', 1));
        expect(() => circularToolpath(turning, g, picked([hole(0, 0)]))).toThrow('milling tool');
    });
});
