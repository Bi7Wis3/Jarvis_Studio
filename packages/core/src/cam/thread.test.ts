import { describe, expect, it } from 'vitest';
import type { HoleGeometry, OperationGeometry } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { newThreadOperation, threadSense, threadToolpath, threadToolWarnings } from './thread';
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
    return t;
};

const hole = (x: number, y: number, diameter = 10, bottom = -5): HoleGeometry => ({ x, y, diameter, top: 0, bottom, through: true });
const picked = (holes: HoleGeometry[]): OperationGeometry => ({ regions: [], holes, problems: [] });
const op = () => newThreadOperation('t', 'Thread1', mill());

const feeds = (path: Toolpath) =>
    path.moves.flatMap((m, i) => i > 0 && m.kind !== 'rapid' && m.kind !== 'dwell' ? [{ from: path.moves[i - 1].to, to: m.to, kind: m.kind }] : []);
const off = (p: Vec3, h: HoleGeometry) => Math.hypot(p[0] - h.x, p[1] - h.y);

/** Each run of cutting moves: its radius range, the angle swept (positive counter-clockwise) and its first and last Z. */
function helixes(path: Toolpath, h: HoleGeometry) {
    const out: { rMin: number; rMax: number; angle: number; z0: number; z1: number; steady: boolean }[] = [];
    let open = false;
    for (const { from, to, kind } of feeds(path)) {
        if (kind !== 'cut') {
            open = false;
            continue;
        }
        if (!open) {
            out.push({ rMin: off(from, h), rMax: off(from, h), angle: 0, z0: from[2], z1: from[2], steady: true });
            open = true;
        }
        const c = out[out.length - 1];
        const a = Math.atan2(from[1] - h.y, from[0] - h.x);
        const b = Math.atan2(to[1] - h.y, to[0] - h.x);
        const da = Math.atan2(Math.sin(b - a), Math.cos(b - a));
        c.angle += da;
        c.rMin = Math.min(c.rMin, off(to, h));
        c.rMax = Math.max(c.rMax, off(to, h));
        c.z1 = to[2];
        // Z changes in step with the angle: a pitch per turn.
        if (Math.abs(Math.abs(to[2] - from[2]) - Math.abs(da) / (2 * Math.PI)) > 1e-9) {
            c.steady = false;
        }
    }
    return out;
}

function farthest(path: Toolpath, h: HoleGeometry): number {
    let most = 0;
    for (const { from, to } of feeds(path)) {
        for (let t = 0; t <= 1; t += 0.05) {
            most = Math.max(most, off([from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1]), 0], h));
        }
    }
    return most;
}

describe('thread', () => {
    it('states the rule: hand, direction and spindle fix the sense and whether the helix climbs', () => {
        expect(threadSense('right', 'climb', true)).toEqual({ ccw: true, up: true });
        expect(threadSense('right', 'conventional', true)).toEqual({ ccw: false, up: false });
        expect(threadSense('left', 'climb', true)).toEqual({ ccw: true, up: false });
        expect(threadSense('left', 'conventional', true)).toEqual({ ccw: false, up: true });
        expect(threadSense('right', 'climb', false)).toEqual({ ccw: false, up: false });
    });

    it('cuts one helix of depth / pitch turns at the right radius and sense for all four hand and direction pairs', () => {
        const h = hole(3, -2);
        const cases = [
            { hand: 'right', direction: 'climb', ccw: true, up: true },
            { hand: 'right', direction: 'conventional', ccw: false, up: false },
            { hand: 'left', direction: 'climb', ccw: true, up: false },
            { hand: 'left', direction: 'conventional', ccw: false, up: true },
        ] as const;
        for (const c of cases) {
            const o = op();
            Object.assign(o.thread, { hand: c.hand, direction: c.direction });
            const path = threadToolpath(o, g, picked([h]));
            const runs = helixes(path, h);
            expect(runs).toHaveLength(1);
            const [run] = runs;
            // Hole 10, tool 6: the centre runs at radius 2.
            expect(run.rMin).toBeCloseTo(2, 9);
            expect(run.rMax).toBeCloseTo(2, 9);
            expect(run.angle).toBeCloseTo((c.ccw ? 1 : -1) * 5 * 2 * Math.PI, 6);
            expect(run.steady).toBe(true);
            expect([run.z0, run.z1]).toEqual(c.up ? [-5, 0] : [0, -5]);
            // A right-hand thread rises counter-clockwise; a left-hand one clockwise.
            expect((run.angle > 0) === (run.z1 > run.z0)).toBe(c.hand === 'right');
            expect(farthest(path, h)).toBeLessThan(2 + 1e-9);
            expect(path.moves[path.moves.length - 1].to[2]).toBeCloseTo(15, 9);
        }
    });

    it('turns the other way with a counter-clockwise spindle, and handles part turns', () => {
        const o = op();
        o.feeds.clockwise = false;
        o.thread.pitch = 1.5;
        const h = hole(0, 0, 10, -4);
        const [run] = helixes(threadToolpath(o, g, picked([h])), h);
        // Right-hand climb with the spindle reversed: clockwise, so top down.
        expect(run.angle).toBeCloseTo(-(4 / 1.5) * 2 * Math.PI, 6);
        expect([run.z0, run.z1]).toEqual([0, -4]);
    });

    it('goes down the middle of the hole, and leaves the thread through the middle at the bottom', () => {
        const h = hole(0, 0);
        const o = op();
        const path = threadToolpath(o, g, picked([h]));
        const moves = feeds(path);
        const firstCut = moves.findIndex((m) => m.kind === 'cut');
        // Before the helix: straight down the axis to the bottom, then out along a lead.
        const down = moves.slice(0, firstCut).filter((m) => m.to[2] < m.from[2] - 1e-9);
        for (const m of down) {
            expect(off(m.from, h)).toBeLessThan(1e-9);
            expect(off(m.to, h)).toBeLessThan(1e-9);
        }
        expect(down.at(-1)!.to[2]).toBeCloseTo(-5, 9);
        // Top down (conventional): after the helix, back to the middle at the bottom before going up.
        o.thread.direction = 'conventional';
        o.thread.leadToCenter = false;
        const all = threadToolpath(o, g, picked([h])).moves;
        const top = all.slice(1).map((m, i) => ({ from: all[i].to, to: m.to, kind: m.kind }));
        const last = top.map((m) => m.kind).lastIndexOf('cut');
        const ups = top.slice(last).filter((m) => m.to[2] > m.from[2] + 1e-9);
        expect(ups.length).toBeGreaterThan(0);
        for (const m of ups) {
            expect(off(m.from, h)).toBeLessThan(1e-9);
        }
    });

    it('offsets the pitch diameter, leaves stock and makes several passes', () => {
        const h = hole(0, 0);
        const o = op();
        Object.assign(o.thread, { pitchDiameterOffset: 0.1, multiplePasses: true, stepovers: 2, stepover: 0.2, repeatFinishingPass: true });
        const runs = helixes(threadToolpath(o, g, picked([h])), h);
        expect(runs.map((r) => Number(r.rMax.toFixed(6)))).toEqual([1.65, 1.85, 2.05, 2.05]);
        o.thread.multiplePasses = false;
        o.thread.repeatFinishingPass = false;
        Object.assign(o.thread, { pitchDiameterOffset: 0, stockToLeave: true, radialStock: 0.1 });
        const one = helixes(threadToolpath(o, g, picked([h])), h);
        expect(one.map((r) => Number(r.rMax.toFixed(6)))).toEqual([1.9]);
    });

    it('threads several holes nearest first and ends at the clearance height', () => {
        const holes = [hole(0, 0), hole(40, 0), hole(10, 0)];
        const path = threadToolpath(op(), g, picked(holes));
        const runs = holes.map((h) => helixes(path, h).filter((r) => Math.abs(r.rMax - 2) < 1e-6));
        runs.forEach((r) => expect(r).toHaveLength(1));
        const order = feeds(path).filter((m) => m.kind === 'cut').map((m) => Math.round(m.to[0] / 10) * 10);
        expect([...new Set(order)]).toEqual([0, 10, 40]);
        expect(path.moves[path.moves.length - 1].to[2]).toBeCloseTo(15, 9);
    });

    it('refuses bad input', () => {
        expect(() => threadToolpath(op(), g, picked([]))).toThrow('Pick the holes to thread');
        expect(() => threadToolpath(op(), g, picked([hole(1, 2, 0)]))).toThrow("The pick at X1 Y2 is a point, not a round hole: pick the hole's wall");
        expect(() => threadToolpath(op(), g, picked([hole(0, 0, 6)]))).toThrow('The tool does not fit into the hole at X0 Y0');
        const o = op();
        o.thread.pitch = 0;
        expect(() => threadToolpath(o, g, picked([hole(0, 0)]))).toThrow('The pitch must be more than 0');
        o.thread.pitch = 1;
        o.thread.leadRadius = -1;
        expect(() => threadToolpath(o, g, picked([hole(0, 0)]))).toThrow(/lead radius/);
        o.thread.leadRadius = 0;
        o.thread.multiplePasses = true;
        o.thread.stepovers = 0;
        expect(() => threadToolpath(o, g, picked([hole(0, 0)]))).toThrow(/stepovers/);
        o.thread.multiplePasses = false;
        o.thread.pitchDiameterOffset = -5;
        expect(() => threadToolpath(o, g, picked([hole(0, 0)]))).toThrow('The tool does not fit into the hole at X0 Y0');
        o.thread.pitchDiameterOffset = 0;
        o.feeds.cutting = 0;
        expect(() => threadToolpath(o, g, picked([hole(0, 0)]))).toThrow(/feedrates/);
        expect(() => threadToolpath(newThreadOperation('t', 'T', newTool('turning threading', 't', 1)), g, picked([hole(0, 0)]))).toThrow(/needs a milling tool/);
        // No lead radius: straight onto the helix, still inside the wall.
        const flat = op();
        flat.thread.leadRadius = 0;
        expect(farthest(threadToolpath(flat, g, picked([hole(0, 0)])), hole(0, 0))).toBeLessThan(2 + 1e-9);
    });

    it('warns of a tool that is not a thread mill, or one made for another pitch', () => {
        const flat = threadToolpath(op(), g, picked([hole(0, 0)]));
        expect(flat.warnings).toEqual(['The tool is a flat end mill, not a thread mill: only a thread mill cuts the form of the thread']);
        const t = newTool('thread mill', 't', 1);
        t.body = { ...t.body, diameter: 6, 'thread-pitch': 1.25 };
        const own = newThreadOperation('t', 'Thread1', t);
        // It starts at the tool's own pitch, and then has nothing to warn of.
        expect(own.thread.pitch).toBe(1.25);
        expect(threadToolpath(own, g, picked([hole(0, 0)])).warnings).toBeUndefined();
        own.thread.pitch = 1.5;
        expect(threadToolWarnings(own)).toEqual(['The thread mill is made for a pitch of 1.25 mm, but the operation cuts a pitch of 1.5 mm']);
    });
});
