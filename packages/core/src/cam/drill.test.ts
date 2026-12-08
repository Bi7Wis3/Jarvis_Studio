import { describe, expect, it } from 'vitest';
import { drillFeed, drillToolWarnings, newDrillOperation, drillToolpath, tipLength } from './drill';
import type { HoleGeometry, OperationGeometry } from './geometry';
import type { DrillOperation, JobGeometry } from './job';
import type { Toolpath } from './toolpath';
import { newTool } from './tools';

// Stock from Z -20 to 0: retract 5, clearance 15.
const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

const drill = (diameter = 5) => {
    const t = newTool('drill', 't', 1);
    t.body = { ...t.body, diameter, 'taper-angle': 118, 'tip-diameter': 0 };
    t.motion = { ...t.motion, 'plunge-feedrate': 120 };
    return t;
};

const hole = (x: number, y: number, bottom = -10, diameter = 6): HoleGeometry => ({ x, y, diameter, top: 0, bottom, through: false });
const picked = (holes: HoleGeometry[]): OperationGeometry => ({ regions: [], holes, problems: [] });

const op = (holes = 1) => {
    const o = newDrillOperation('d', 'Drill1', drill());
    // The feed height 2 above the hole top, below the retract height.
    o.heights.feed = { mode: 'top', offset: 2 };
    return { o, holes: Array.from({ length: holes }, (_, i) => hole(i * 10, 0)) };
};

/** Z of every move after the first time the tool reaches the feed height over the hole. */
const zs = (path: Toolpath) => path.moves.map((m) => m.to[2]);

/** Every rapid below the feed height goes straight down into the part of the hole already drilled, no deeper than chip break above it. */
function rapidsSafe(path: Toolpath, feedZ: number, chipBreak: number) {
    let deepest = Infinity;
    let prev = path.moves[0].to;
    for (const m of path.moves) {
        if (m.kind !== 'rapid' && m.kind !== 'dwell' && m.to[2] < feedZ) {
            deepest = Math.min(deepest, m.to[2]);
        }
        if (m.to[2] >= feedZ - 1e-9 && m.kind === 'rapid' && Math.abs(m.to[0] - prev[0]) + Math.abs(m.to[1] - prev[1]) > 1e-9) {
            deepest = Infinity;
        }
        if (m.kind === 'rapid' && m.to[2] < feedZ - 1e-9) {
            expect(m.to[0]).toBeCloseTo(prev[0], 9);
            expect(m.to[1]).toBeCloseTo(prev[1], 9);
            expect(m.to[2]).toBeGreaterThanOrEqual(deepest + chipBreak - 1e-9);
        }
        prev = m.to;
    }
}

describe('drilling', () => {
    it('makes a new operation with the documented starting values', () => {
        const o = newDrillOperation('d', 'Drill1', drill(5));
        expect(o.drill).toMatchObject({ cycle: 'drilling', peckDepth: 5, minPeck: 5, accumulatedPeck: 25, chipBreak: 0.2, optimizeOrder: true });
        expect(o.heights.top).toEqual({ mode: 'hole top', offset: 0 });
        expect(o.heights.bottom).toEqual({ mode: 'hole bottom', offset: 0 });
    });

    it('reaches every hole at its place and depth, and rapids only above the feed height', () => {
        const { o, holes } = op(3);
        holes[2].bottom = -7;
        const path = drillToolpath(o, g, picked(holes));
        for (const h of holes) {
            const at = path.moves.filter((m) => m.kind === 'plunge' && m.to[0] === h.x && m.to[1] === h.y);
            expect(Math.min(...at.map((m) => m.to[2]))).toBeCloseTo(h.bottom, 9);
            expect(at.every((m) => m.feed === 60)).toBe(true);
        }
        expect(path.moves.filter((m) => m.kind === 'rapid').every((m) => m.to[2] >= 2 - 1e-9)).toBe(true);
        expect(path.moves[0]).toEqual({ kind: 'rapid', to: [0, 0, 15] });
        expect(path.moves[path.moves.length - 1].to[2]).toBe(15);
        expect(path.lowestZ).toBe(-10);
        // 3 x 12 mm (from Z 2) at 120 mm/min, in minutes.
        expect(path.cuttingMinutes).toBeCloseTo((12 + 12 + 9) / 60, 9);
    });

    it('goes across at the retract height between holes', () => {
        const { o, holes } = op(2);
        const path = drillToolpath(o, g, picked(holes));
        const across = path.moves.find((m) => m.kind === 'rapid' && m.to[0] === 10 && m.to[2] >= 2)!;
        expect(across.to[2]).toBe(5);
    });

    it('breaks chips with shrinking pecks and a full retract each accumulated depth', () => {
        const { o } = op();
        Object.assign(o.drill, { cycle: 'chip breaking', peckDepth: 2, peckReduction: 0.5, minPeck: 1, chipBreak: 0.2, accumulatedPeck: 3 });
        const path = drillToolpath(o, g, picked([hole(0, 0, -5)]));
        expect(zs(path).map((z) => Number(z.toFixed(6)))).toEqual([15, 2, -2, -1.8, -3.5, -3.3, 5, -3.3, -4.5, -4.3, -5, 5, 15]);
        expect(path.moves.map((m) => m.kind)).toEqual(['rapid', 'rapid', 'plunge', 'plunge', 'plunge', 'plunge', 'rapid', 'rapid', 'plunge', 'plunge', 'plunge', 'rapid', 'rapid']);
        rapidsSafe(path, 2, 0.2);
    });

    it('deep drills with a full retract after every peck', () => {
        const { o } = op();
        Object.assign(o.drill, { cycle: 'deep drilling', peckDepth: 2, peckReduction: 0.5, minPeck: 1, chipBreak: 0.2 });
        const path = drillToolpath(o, g, picked([hole(0, 0, -5)]));
        expect(zs(path).map((z) => Number(z.toFixed(6)))).toEqual([15, 2, -2, 5, -1.8, -3.5, 5, -3.3, -4.5, 5, -4.3, -5, 5, 15]);
        rapidsSafe(path, 2, 0.2);
    });

    it('orders the holes by the shortest way, by depth, or as picked', () => {
        const { o } = op();
        const holes = [hole(0, 0), hole(30, 0, -4), hole(10, 0), hole(20, 0, -4)];
        const order = () => drillToolpath(o, g, picked(holes)).moves.filter((m) => m.kind === 'plunge').map((m) => m.to[0])
            .filter((x, i, all) => all.indexOf(x) === i);
        expect(order()).toEqual([0, 10, 20, 30]);
        o.drill.optimizeOrder = false;
        expect(order()).toEqual([0, 30, 10, 20]);
        o.drill.orderByDepth = true;
        expect(order()).toEqual([30, 20, 0, 10]);
        o.drill.optimizeOrder = true;
        // Shallow ones first from the first of them, then the nearest deep one.
        expect(order()).toEqual([30, 20, 10, 0]);
    });

    it('dwells at the bottom when counterboring or asked', () => {
        const { o } = op();
        o.drill.dwellSeconds = 1.5;
        const dwells = () => drillToolpath(o, g, picked([hole(0, 0)])).moves.filter((m) => m.kind === 'dwell');
        expect(dwells()).toEqual([]);
        o.drill.cycle = 'counterboring';
        expect(dwells()).toEqual([{ kind: 'dwell', to: [0, 0, -10], seconds: 1.5 }]);
        o.drill.cycle = 'deep drilling';
        o.drill.dwell = true;
        expect(dwells()).toEqual([{ kind: 'dwell', to: [0, 0, -10], seconds: 1.5 }]);
    });

    it('carries the point through the bottom', () => {
        const { o } = op();
        Object.assign(o.drill, { tipThroughBottom: true, breakThrough: 0.5 });
        const path = drillToolpath(o, g, picked([hole(0, 0)]));
        const tip = 2.5 / Math.tan(59 * Math.PI / 180);
        expect(tipLength(o.tool)).toBeCloseTo(tip, 12);
        expect(path.lowestZ).toBeCloseTo(-10 - tip - 0.5, 9);
    });

    it('drills a picked point to the depth set by the bottom height', () => {
        const { o } = op();
        const point: HoleGeometry = { x: 3, y: 4, diameter: 0, top: -1, bottom: -1, through: false };
        expect(() => drillToolpath(o, g, picked([point]))).toThrow('The hole at X3 Y4 has no depth: set the bottom height below its top');
        o.heights.bottom = { mode: 'hole top', offset: -5 };
        const path = drillToolpath(o, g, picked([point]));
        expect(path.lowestZ).toBe(-6);
        expect(path.moves.find((m) => m.to[2] === -6)!.to.slice(0, 2)).toEqual([3, 4]);
    });

    it('turns rapids into high feed moves where the rapid mode says', () => {
        const { o, holes } = op(2);
        o.linking.rapidMode = 'always';
        const path = drillToolpath(o, g, picked(holes));
        expect(path.moves.filter((m) => m.kind === 'rapid' && !m.feed)).toHaveLength(1);
    });

    it('refuses what cannot be drilled', () => {
        const { o } = op();
        expect(() => drillToolpath(o, g, picked([]))).toThrow('Pick the holes to drill');
        expect(() => drillToolpath(o, g, picked([hole(1, 2, -10, 4)]))).toThrow('The tool is wider than the hole at X1 Y2');
        o.feeds.plunge = 0;
        expect(() => drillToolpath(o, g, picked([hole(0, 0)]))).toThrow('plunge feedrate');
        const pecks = op().o;
        Object.assign(pecks.drill, { cycle: 'chip breaking', peckDepth: 0 });
        expect(() => drillToolpath(pecks, g, picked([hole(0, 0)]))).toThrow('peck depth');
        const turning = newDrillOperation('d', 'D', newTool('turning general', 't', 1));
        expect(() => drillToolpath(turning, g, picked([hole(0, 0)]))).toThrow('milling tool');
    });

    // A tap of 1 mm pitch at 200 rpm: 200 mm/min both ways.
    const tapOp = (type = 'tap right hand') => {
        const t = newTool(type, 't', 1);
        t.body = { ...t.body, diameter: 6, 'thread-pitch': 1 };
        t.motion = { ...t.motion, 'spindle-rpm': 200, clockwise: type !== 'tap left hand' };
        const o = newDrillOperation('d', 'Tap1', t);
        o.heights.feed = { mode: 'top', offset: 2 };
        return o;
    };
    const steps = (path: Toolpath) => path.moves.map((m) => m.spindle ? `S ${m.spindle}` : m.kind === 'dwell' ? `D ${m.seconds}`
        : `${m.kind === 'rapid' ? 'R' : 'F'} ${Number(m.to[2].toFixed(6))}${m.feed ? ` @${Number(m.feed.toFixed(6))}` : ''}`);

    it('starts a tap on the tapping cycle, slowly, with the tap\'s pitch', () => {
        const t = newTool('tap right hand', 't', 1);
        t.body = { ...t.body, 'thread-pitch': 1.25 };
        const o = newDrillOperation('d', 'Tap1', t);
        expect(o.drill.cycle).toBe('tapping');
        expect(o.drill.pitch).toBe(1.25);
        expect(o.feeds.rpm).toBe(300);
        expect(o.feeds.retract).toBe(o.feeds.plunge);
        expect(drillFeed(o)).toBeCloseTo(375, 9);
        expect(newDrillOperation('d', 'Drill1', drill()).drill.cycle).toBe('drilling');
    });

    it('taps a right hand thread: in at pitch times speed, reverse, out the same way, forward again', () => {
        const o = tapOp();
        o.drill.dwell = true;
        o.drill.dwellSeconds = 0.25;
        // A tap is wider than the hole drilled for it.
        const path = drillToolpath(o, g, picked([hole(0, 0, -5, 5)]));
        expect(steps(path)).toEqual(['R 15', 'R 2', 'F -5 @200', 'D 0.25', 'S ccw', 'F 2 @200', 'S cw', 'R 5', 'R 15']);
        rapidsSafe(path, 2, 0);
        expect(path.warnings![0]).toContain('200 mm/min');
        expect(path.warnings).toHaveLength(1);
    });

    it('taps a left hand thread counter-clockwise in, and gives the spindle back as it was', () => {
        const o = tapOp();
        o.drill.cycle = 'left tapping';
        const path = drillToolpath(o, g, picked([hole(0, 0, -5, 5)]));
        expect(steps(path)).toEqual(['R 15', 'R 2', 'S ccw', 'F -5 @200', 'S cw', 'F 2 @200', 'S ccw', 'R 5', 'R 15', 'S cw']);
        expect(path.warnings).toContain('The tool is a right hand tap, but the cycle taps a left hand thread');
        // Plain tapping takes the hand from the tap.
        const left = tapOp('tap left hand');
        expect(steps(drillToolpath(left, g, picked([hole(0, 0, -5, 5)])))).toEqual(['R 15', 'R 2', 'F -5 @200', 'S cw', 'F 2 @200', 'S ccw', 'R 5', 'R 15']);
    });

    it('taps with chip breaking: pecks, backing off reversed, and a full feed out each accumulated depth', () => {
        const o = tapOp();
        Object.assign(o.drill, { cycle: 'tapping chip breaking', peckDepth: 2, peckReduction: 0, minPeck: 2, chipBreak: 0.5, accumulatedPeck: 4 });
        const path = drillToolpath(o, g, picked([hole(0, 0, -5, 5)]));
        expect(steps(path)).toEqual(['R 15', 'R 2', 'F -2 @200', 'S ccw', 'F -1.5 @200', 'S cw', 'F -4 @200', 'S ccw', 'F 2 @200', 'S cw',
            'F -5 @200', 'S ccw', 'F 2 @200', 'S cw', 'R 5', 'R 15']);
        rapidsSafe(path, 2, 0);
    });

    it('reams and bores feeding out at the retract feedrate, and stop bores with the spindle stopped', () => {
        const { o } = op();
        o.feeds.retract = 40;
        o.drill.dwellSeconds = 0.5;
        o.drill.cycle = 'reaming';
        expect(steps(drillToolpath(o, g, picked([hole(0, 0)])))).toEqual(['R 15', 'R 2', 'F -10 @60', 'F 2 @40', 'R 5', 'R 15']);
        o.drill.cycle = 'boring';
        expect(steps(drillToolpath(o, g, picked([hole(0, 0)])))).toEqual(['R 15', 'R 2', 'F -10 @60', 'D 0.5', 'F 2 @40', 'R 5', 'R 15']);
        expect(drillFeed(o)).toBe(60);
        o.drill.cycle = 'stop boring';
        const path = drillToolpath(o, g, picked([hole(0, 0)]));
        expect(steps(path)).toEqual(['R 15', 'R 2', 'F -10 @60', 'S off', 'R 5', 'S cw', 'R 15']);
        expect(path.warnings![0]).toContain('Stop boring');
        // An operation saved before the retract feedrate feeds out at the plunge feedrate.
        delete o.feeds.retract;
        o.drill.cycle = 'reaming';
        expect(steps(drillToolpath(o, g, picked([hole(0, 0)])))).toEqual(['R 15', 'R 2', 'F -10 @60', 'F 2 @60', 'R 5', 'R 15']);
    });

    it('drills through slower from the break-through distance above the bottom', () => {
        const { o } = op();
        Object.assign(o.drill, { cycle: 'break through', breakThroughLength: 1.5, breakThroughFeed: 20, tipThroughBottom: true, breakThrough: 0.5 });
        const path = drillToolpath(o, g, picked([hole(0, 0)]));
        const tip = 2.5 / Math.tan(59 * Math.PI / 180);
        expect(steps(path)).toEqual(['R 15', 'R 2', 'F -8.5 @60', `F ${Number((-10 - tip - 0.5).toFixed(6))} @20`, 'R 5', 'R 15']);
        expect(drillFeed(o)).toBe(60);
    });

    it('orders the holes from the middle outwards, ring by ring', () => {
        const { o } = op();
        o.drill.insideOut = true;
        const holes = [hole(30, 0), hole(-10, 0), hole(10, 0), hole(-30, 0), hole(0, 0), hole(0, 20), hole(0, -20)];
        const order = () => drillToolpath(o, g, picked(holes)).moves.filter((m) => m.kind === 'plunge').map((m) => `${m.to[0]},${m.to[1]}`)
            .filter((x, i, all) => all.indexOf(x) === i);
        o.drill.optimizeOrder = false;
        // As picked within each ring.
        expect(order()).toEqual(['0,0', '-10,0', '10,0', '0,20', '0,-20', '30,0', '-30,0']);
        o.drill.optimizeOrder = true;
        const optimized = order();
        expect(optimized[0]).toBe('0,0');
        expect(new Set(optimized.slice(1, 3))).toEqual(new Set(['10,0', '-10,0']));
        expect(new Set(optimized.slice(3, 5))).toEqual(new Set(['0,20', '0,-20']));
        expect(new Set(optimized.slice(5))).toEqual(new Set(['30,0', '-30,0']));
    });

    it('plans an operation saved before the later settings as before', () => {
        for (const cycle of ['drilling', 'counterboring', 'chip breaking', 'deep drilling'] as const) {
            const { o, holes } = op(3);
            Object.assign(o.drill, { cycle, dwell: true, dwellSeconds: 0.3, peckDepth: 2, minPeck: 1, peckReduction: 0.5, orderByDepth: true });
            holes[1].bottom = -6;
            const now = drillToolpath(o, g, picked(holes));
            const { mergeSegments: _m, insideOut: _i, pitch: _p, breakThroughLength: _l, breakThroughFeed: _f, ...old } = o.drill;
            const { retract: _r, ...feeds } = o.feeds;
            const before = drillToolpath({ ...o, feeds, drill: old }, g, picked(holes));
            expect(before).toEqual(now);
            expect(now.warnings).toBeUndefined();
            expect(now.moves.some((m) => m.spindle)).toBe(false);
        }
    });

    it('refuses a tapping cycle with no pitch', () => {
        const o = tapOp('drill');
        o.tool.body = { ...o.tool.body, 'thread-pitch': 0 };
        o.drill.cycle = 'tapping';
        o.drill.pitch = 0;
        expect(() => drillToolpath(o, g, picked([hole(0, 0, -5, 6)]))).toThrow('The pitch must be more than 0');
        o.drill.pitch = 0.8;
        const path = drillToolpath(o, g, picked([hole(0, 0, -5, 6)]));
        expect(path.moves.find((m) => m.kind === 'plunge')!.feed).toBeCloseTo(0.8 * o.feeds.rpm, 9);
        expect(path.warnings).toContain('The tool is not a tap');
    });

    it('warns where the kind of tool does not suit the cycle', () => {
        const withTool = (type: string, cycle: DrillOperation['drill']['cycle']) => {
            const o = newDrillOperation('d', 'Drill1', newTool(type, 't', 1));
            o.drill.cycle = cycle;
            return drillToolWarnings(o);
        };
        expect(withTool('drill', 'drilling')).toEqual([]);
        expect(withTool('flat end mill', 'counterboring')).toEqual([]);
        expect(withTool('counter sink', 'drilling')).toEqual([]);
        expect(withTool('flat end mill', 'drilling')[0]).toMatch(/^The tool is a flat end mill, not a drill/);
        expect(withTool('ball end mill', 'deep drilling')[0]).toMatch(/not a drill/);
        expect(withTool('tap right hand', 'chip breaking')).toEqual(['The tool is a tap, but chip breaking is not a tapping cycle: a tap must feed one pitch a turn and come out with the spindle reversed']);
        expect(withTool('probe', 'tapping')).toEqual(['The tool is a probe: it does not cut']);
        // They reach the toolpath with its other warnings.
        const o = newDrillOperation('d', 'Drill1', newTool('flat end mill', 't', 1));
        o.heights.feed = { mode: 'top', offset: 2 };
        expect(drillToolpath(o, g, picked([hole(0, 0)])).warnings![0]).toMatch(/not a drill/);
    });
});
