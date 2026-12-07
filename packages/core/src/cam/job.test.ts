import { describe, expect, it } from 'vitest';
import { defaultStock, defaultTurning, defaultWcs, jobGeometry, newFaceOperation, resolveHeights, toModel, type CamJob, type Axis, type CamOperation, type FaceOperation, type Vec3 } from './job';
import { postGrbl } from './post';
import { drillToolpath, newDrillOperation } from './drill';
import { newTool } from './tools';
import { depthLevels, faceToolpath, type Toolpath } from './toolpath';

// A 40 x 10 x 20 mm block (x, y up, z).
const block = [0, 0, 0, 40, 10, 20];

const job = (operations: CamOperation[] = []): CamJob => ({
    id: 'j', name: 'Job 1', type: 'milling', comment: '', part: 'p', stock: defaultStock(), wcs: defaultWcs(),
    program: 'block', programComment: '', workOffset: 1, operations,
});

const mill = (over: Record<string, number> = {}) => {
    const t = newTool('flat end mill', 't', 1);
    t.body = { ...t.body, diameter: 6, 'corner-radius': 0, ...over };
    t.motion = { ...t.motion, 'spindle-rpm': 24000, 'cutting-feedrate': 600, 'plunge-feedrate': 150 };
    return t;
};

/** Whether the flat end covers a point at the bottom level during some cutting move. */
function covered({ moves, lowestZ }: Toolpath, x: number, y: number, flat: number): boolean {
    return moves.some((m, i) => {
        if (m.kind !== 'cut' || m.to[2] !== lowestZ) {
            return false;
        }
        const a = moves[i - 1].to;
        const b = m.to;
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= flat + 1e-6;
    });
}

describe('job geometry', () => {
    it('puts Z up from the model Y and the origin on top of the stock', () => {
        const g = jobGeometry(job(), block);
        expect(g.stock.min).toEqual([-21, -11, -11]);
        expect(g.stock.max).toEqual([21, 11, 0]);
        expect(g.model.max[2]).toBe(-1);
        expect(toModel(g.frame, [0, 0, 0])).toEqual([20, 11, 10]);
        const corner: Vec3 = toModel(g.frame, g.model.min);
        expect(corner).toEqual([0, 0, 20]);
    });

    it('refuses an X axis along the Z axis', () => {
        expect(() => jobGeometry({ stock: defaultStock(), wcs: { ...defaultWcs(), x: '-y' } }, block)).toThrow('X axis');
    });

    it('resolves heights and names the one out of order', () => {
        const g = jobGeometry(job(), block);
        const op = newFaceOperation('o', 'Face1', mill());
        expect(resolveHeights(op.heights, g)).toEqual({ clearance: 15, retract: 5, feed: 5, top: 0, bottom: -1 });
        op.heights.bottom = { mode: 'origin', offset: 2 };
        expect(() => resolveHeights(op.heights, g)).toThrow('bottom height is above the top');
    });
});

describe('a height from a selection', () => {
    it('is the height of the clicked point along the tool, plus the offset', () => {
        const op = newFaceOperation('o', 'Face1', mill());
        // Model Y is the tool axis; the origin is 20 up.
        const g = { model: { min: [0, 0, -9] as Vec3, max: [1, 1, -1] as Vec3 }, stock: { min: [0, 0, -10] as Vec3, max: [1, 1, 0] as Vec3 },
            frame: { x: [1, 0, 0] as Vec3, y: [0, 0, -1] as Vec3, z: [0, 1, 0] as Vec3, origin: [5, 20, 5] as Vec3 } };
        op.heights.bottom = { mode: 'selection', offset: 0.5, pick: { kind: 'face', at: [3, 14, -7] } };
        expect(resolveHeights(op.heights, g).bottom).toBeCloseTo(-5.5, 12);
        op.heights.bottom = { mode: 'selection', offset: 0 };
        expect(() => resolveHeights(op.heights, g)).toThrow('Click a face, an edge or a point on the part for the bottom height');
    });
});

describe('facing', () => {
    it('steps down to the bottom with a finishing level', () => {
        expect(depthLevels(0, -5, true, 2, 0.5)).toEqual([-2, -4, -4.5, -5]);
        expect(depthLevels(0, -5, false, 2, 0.5)).toEqual([-5]);
    });

    it('covers the whole stock top at any angle, either side and direction', () => {
        for (const passAngle of [0, 30, 90]) {
            for (const fromOtherSide of [false, true]) {
                for (const direction of ['climb', 'conventional', 'both'] as const) {
                    // (smooth transitions and leads on, as a new operation has them)
                    const op = newFaceOperation('o', 'Face1', mill());
                    Object.assign(op.face, { passAngle, fromOtherSide, direction });
                    const path = faceToolpath(op, jobGeometry(job(), block));
                    for (let x = -21; x <= 21; x += 1.5) {
                        for (let y = -11; y <= 11; y += 1) {
                            expect(covered(path, x, y, 3), `${passAngle} ${direction} ${fromOtherSide} at ${x},${y}`).toBe(true);
                        }
                    }
                }
            }
        }
    });

    it('plunges clear of the stock and climb mills with the stock on the right', () => {
        const op = newFaceOperation('o', 'Face1', mill());
        op.face.direction = 'climb';
        const { moves } = faceToolpath(op, jobGeometry(job(), block));
        const plunge = moves.findIndex((m) => m.kind === 'plunge');
        const start = moves[plunge].to;
        expect(Math.abs(start[0])).toBeGreaterThanOrEqual(24);
        // Rows go towards +Y, so climb travels towards -X.
        expect(moves.find((m, i) => i > plunge && m.kind === 'cut')!.to[0]).toBeLessThan(start[0]);
    });

    it('leads in on an arc and keeps the tool down between passes with smooth turns', () => {
        const op = newFaceOperation('o', 'Face1', mill());
        const g = jobGeometry(job(), block);
        const { moves } = faceToolpath(op, g);
        // Leads of 0.6 mm: the plunge stops that far above the floor.
        expect(moves.find((m) => m.kind === 'plunge')!.to[2]).toBeCloseTo(-0.4, 6);
        expect(moves.filter((m) => m.kind === 'plunge')).toHaveLength(1);
        op.linking.transition = 'none';
        expect(faceToolpath(op, g).moves.filter((m) => m.kind === 'plunge').length).toBeGreaterThan(1);
        op.linking.rapidMode = 'always';
        expect(faceToolpath(op, g).moves.filter((m) => m.kind === 'rapid' && !m.feed)).toHaveLength(1);
    });

    it('refuses a stepover that would leave ridges', () => {
        const op = newFaceOperation('o', 'Face1', mill({ 'corner-radius': 1 }));
        op.face.stepover = 5;
        expect(() => faceToolpath(op, jobGeometry(job(), block))).toThrow('at most 4 mm');
    });
});

describe('GRBL output', () => {
    const made = (op: FaceOperation) => ({ operation: op, path: faceToolpath(op, jobGeometry(job(), block)) });

    it('writes a program that lifts first and ends cleanly', () => {
        const op = newFaceOperation('o', 'Face (top)', mill());
        const { code, warnings } = postGrbl(job(), [made(op)]);
        const lines = code.trim().split('\n');
        expect(lines.slice(0, 7)).toEqual(['%', '(block)', '(T1 D=6 CR=0 - ZMIN=-1 - flat end mill)', 'G90 G94', 'G17', 'G21', '(Face  top)']);
        expect(lines[7]).toBe('S24000 M3');
        expect(lines[8]).toBe('G54');
        expect(lines.find((l) => l.startsWith('G0'))).toBe('G0 Z15');
        expect(lines.slice(-4)).toEqual(['M5', 'M9', 'M30', '%']);
        expect(code).toContain('F60');
        expect(code).toContain('F300');
        expect(code).not.toMatch(/M6|G4[123]|G8\d/);
        expect(warnings).toEqual([]);
    });

    it('stops for a tool change and refuses two tools with one number', () => {
        const a = newFaceOperation('a', 'A', mill());
        const other = mill({ diameter: 4 });
        const b = newFaceOperation('b', 'B', other);
        expect(() => postGrbl(job(), [made(a), made(b)])).toThrow('both T1');
        other.nc = { ...other.nc, number: 2 };
        const { code, warnings } = postGrbl(job(), [made(a), made(b)]);
        expect(code).toContain('M0\n');
        expect(code).toContain('S24000 M3\nG54');
        expect(warnings).toHaveLength(1);
    });
    it('writes tapping with the spindle reversed in the hole, and gives it back as it was', () => {
        const t = newTool('tap right hand', 't', 2);
        t.body = { ...t.body, diameter: 6, 'thread-pitch': 1 };
        t.motion = { ...t.motion, 'spindle-rpm': 200 };
        const op = newDrillOperation('d', 'Tap', t);
        Object.assign(op.drill, { cycle: 'left tapping', dwell: true, dwellSeconds: 0.25 });
        const hole = { x: 5, y: 5, diameter: 5, top: 0, bottom: -8, through: false };
        op.heights.feed = { mode: 'top', offset: 2 };
        const path = drillToolpath(op, jobGeometry(job(), block), { regions: [], holes: [hole], problems: [] });
        const { code, warnings } = postGrbl(job(), [{ operation: op, path }]);
        const lines = code.trim().split('\n');
        const from = lines.indexOf('S200 M3');
        expect(lines.slice(from, from + 15)).toEqual(['S200 M3', 'G54', 'M8', 'G0 Z15', 'X5 Y5', 'Z2', 'S200 M4', 'G1 Z-8 F200', 'G4 P0.25',
            'S200 M3', 'G1 Z2', 'S200 M4', 'G0 Z5', 'Z15', 'S200 M3']);
        expect(lines.slice(-4)).toEqual(['M5', 'M9', 'M30', '%']);
        expect(warnings[0]).toContain('reverse on M4');
    });
});

describe('turning job geometry', () => {
    // A bar 30 long along one model axis (from 10 to 40), 8 across, its middle at 5 and -3 on the other two axes.
    const bar = (k: number): number[] => {
        const out: number[] = [];
        for (const along of [10, 40]) {
            for (const [a, b] of [[1, -7], [9, 1]]) {
                const others = [0, 1, 2].filter((i) => i !== k);
                const p = [0, 0, 0];
                p[k] = along;
                p[others[0]] = a;
                p[others[1]] = b;
                out.push(...p);
            }
        }
        return out;
    };
    const cases: [Axis, number, number][] = [['+x', 0, 1], ['-x', 0, -1], ['+y', 1, 1], ['-y', 1, -1], ['+z', 2, 1], ['-z', 2, -1]];
    for (const [axis, k, sign] of cases) {
        it(`puts Z along ${axis}, Z0 on the front face and a path point onto the model`, () => {
            const g = jobGeometry({ ...job(), type: 'turning', turning: { ...defaultTurning(), axis, frontStock: 2, backStock: 3 } }, bar(k));
            const front = sign > 0 ? 40 : 10;
            const z = [0, 0, 0];
            z[k] = sign;
            expect(g.frame.z).toEqual(z);
            const origin = [5, -3, 0];
            const others = [0, 1, 2].filter((i) => i !== k);
            origin[others[0]] = 5;
            origin[others[1]] = -3;
            origin[k] = front;
            expect(g.frame.origin).toEqual(origin);
            // A path point 12 mm back from the front at radius 4: [x radius, 0, z].
            const p = toModel(g.frame, [4, 0, -12]);
            const want = [...origin];
            want[k] -= sign * 12;
            const radial = k === 1 ? 0 : 1;
            want[radial] += 4;
            p.forEach((v, i) => expect(v).toBeCloseTo(want[i]));
            // The bar: the part's largest radius plus the side stock, front and back stock along Z.
            const r = Math.hypot(4, 4) + 1;
            expect(g.stock.max[0]).toBeCloseTo(r);
            expect(g.stock.max[2]).toBeCloseTo(2);
            expect(g.stock.min[2]).toBeCloseTo(-33);
            expect(g.model.max[2]).toBeCloseTo(0);
            expect(g.model.min[2]).toBeCloseTo(-30);
        });
    }

    it('takes a fixed stock diameter, and refuses one smaller than the part', () => {
        const g = jobGeometry({ ...job(), type: 'turning', turning: { ...defaultTurning(), stockDiameter: 20 } }, bar(0));
        expect(g.stock.max[0]).toBe(10);
        expect(() => jobGeometry({ ...job(), type: 'turning', turning: { ...defaultTurning(), stockDiameter: 5 } }, bar(0))).toThrow('smaller than the part');
    });
});

describe('round stock', () => {
    // The block from 0 to 40 in x, 0 to 10 in y (up), 0 to 20 in z; machining Z is model Y.
    const cylinder = (over: Partial<CamJob['stock']>) => jobGeometry({ ...job(), stock: { ...defaultStock(), shape: 'cylinder', ...over } }, block);

    it('stands along the tool by default, sized from the part, the ends from top and bottom', () => {
        const g = cylinder({ side: 1, top: 2, bottom: 0.5 });
        const r = Math.hypot(20, 10) + 1;
        expect(g.round!.axis).toBe('z');
        expect(g.round!.radius).toBeCloseTo(r);
        // The origin is on the stock top centre: the circle's centre is straight below it.
        expect(g.round!.centre[0]).toBeCloseTo(0);
        expect(g.round!.centre[1]).toBeCloseTo(0);
        expect(g.stock.min[0]).toBeCloseTo(-r);
        expect(g.stock.max[1]).toBeCloseTo(r);
        expect(g.stock.max[2] - g.stock.min[2]).toBeCloseTo(10 + 2 + 0.5);
        expect(g.round!.centre[2]).toBeCloseTo((g.stock.max[2] + g.stock.min[2]) / 2);
    });

    it('lies along X or Y with the end offsets of that axis, relative or fixed', () => {
        // Machining X is model x (40 long), machining Y is -model z (20): across X the part is 20 x 10.
        const gx = cylinder({ axis: 'x', side: 1, all: [3, 4, 0, 0, 0, 0] });
        expect(gx.round!.radius).toBeCloseTo(Math.hypot(10, 5) + 1);
        expect(gx.stock.max[0] - gx.stock.min[0]).toBeCloseTo(40 + 3 + 4);
        expect(gx.stock.max[1] - gx.stock.min[1]).toBeCloseTo(2 * gx.round!.radius);
        expect(gx.stock.max[2] - gx.stock.min[2]).toBeCloseTo(2 * gx.round!.radius);
        const gy = cylinder({ axis: 'y', diameter: 50, all: [0, 0, 1, 2, 0, 0] });
        expect(gy.round!.radius).toBe(25);
        expect(gy.stock.max[1] - gy.stock.min[1]).toBeCloseTo(20 + 1 + 2);
        expect(gy.stock.max[0] - gy.stock.min[0]).toBeCloseTo(50);
        // The axis runs through the middle of the part across it.
        expect(gy.round!.centre[0]).toBeCloseTo((gy.model.min[0] + gy.model.max[0]) / 2);
        expect(gy.round!.centre[2]).toBeCloseTo((gy.model.min[2] + gy.model.max[2]) / 2);
        expect(() => cylinder({ axis: 'z', diameter: 10 })).toThrow('smaller than the part');
    });

    it('leaves a box job as it was', () => {
        expect(jobGeometry(job(), block).round).toBeUndefined();
    });
});
