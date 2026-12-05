import { describe, expect, it } from 'vitest';
import { chamferPlace, chamferToolpath, newChamferOperation } from './chamfer2d';
import type { OperationGeometry, P2, PlanarRegion } from './geometry';
import type { JobGeometry, Vec3 } from './job';
import { insideLoop, toLoops } from './offset';
import type { Move, Toolpath } from './toolpath';
import { newTool } from './tools';

const g: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-50, -50, -20], max: [50, 50, -1] },
    stock: { min: [-51, -51, -20], max: [51, 51, 0] },
};

// 6 mm chamfer mill, 45 degrees from the axis, 1 mm flat at the tip: the cone is 2.5 mm long.
const chamferMill = (taper = 45, tip = 1) => {
    const t = newTool('chamfer mill', 't', 1);
    t.body = { ...t.body, diameter: 6, 'taper-angle': taper, 'tip-diameter': tip };
    return t;
};

const square = (half: number, cx = 0, cy = 0): P2[] => [[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half]];
const cw = (loop: P2[]): P2[] => [...loop].reverse();
const picked = (regions: PlanarRegion[]): OperationGeometry => ({ regions, holes: [], problems: [] });

const boss: PlanarRegion = { z: -5, outer: square(10), holes: [] };
const plate: PlanarRegion = { z: -2, outer: square(30), holes: [cw(square(10))] };

const pieces = (path: Toolpath, kinds: Move['kind'][]): { from: Vec3; to: Vec3 }[] =>
    path.moves.flatMap((m, i) => i > 0 && kinds.includes(m.kind) ? [{ from: path.moves[i - 1].to, to: m.to }] : []);

/** The cone's radius at height z, for a tip at tipZ. */
const coneAt = (z: number, tipZ: number, tipR: number, a: number) => tipR + (z - tipZ) * Math.tan(a);

describe('2D chamfer', () => {
    it('places the cone through both corners of the chamfer, for several tapers and tips', () => {
        for (const [deg, tipR, w, t] of [[45, 0.5, 0.5, 0.2], [30, 0, 1, 0.1], [60, 0.25, 0.3, 0], [15, 0.1, 0.0001, 0.3]]) {
            const a = deg * Math.PI / 180;
            const z0 = -3;
            const p = chamferPlace(tipR, a, w, t, z0);
            // The cone, seen from the wall (s = 0) with the centre p.offset outside: its flank at height z is at
            // s = coneRadius - offset.
            const s = (z: number) => coneAt(z, p.tipZ, tipR, a) - p.offset;
            expect(s(z0 - w / Math.tan(a))).toBeCloseTo(0, 12);
            expect(s(z0)).toBeCloseTo(w, 12);
            expect(p.tipZ).toBeCloseTo(z0 - w / Math.tan(a) - t, 12);
        }
    });

    it('runs round a boss once at the chamfer depth, never nearer than the computed offset', () => {
        const o = newChamferOperation('c', 'Chamfer1', chamferMill());
        const path = chamferToolpath(o, g, picked([boss]));
        // 45 degrees, w 0.5, tip offset 0.2: tip at -5 - 0.5 - 0.2, centre 0.5 + 0.2 = 0.7 off the outline.
        const cuts = pieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(4);
        for (const { to } of cuts) {
            expect(to[2]).toBeCloseTo(-5.7, 9);
        }
        expect(path.lowestZ).toBeCloseTo(-5.7, 9);
        let nearest = Infinity;
        for (const { from, to } of pieces(path, ['cut', 'lead', 'plunge'])) {
            for (let i = 0; i <= 10; i++) {
                const q: P2 = [from[0] + (to[0] - from[0]) * i / 10, from[1] + (to[1] - from[1]) * i / 10];
                expect(insideLoop(q, boss.outer)).toBe(false);
                nearest = Math.min(nearest, toLoops(q, [boss.outer]).d);
            }
        }
        expect(nearest).toBeGreaterThan(0.7 - 1e-6);
        expect(nearest).toBeLessThan(0.7 + 1e-4);
        // The cut along the straight sides: the cone at the tool's place passes through both corners.
        const side = cuts.find(({ from, to }) => Math.abs(from[1] - to[1]) < 1e-9 && Math.abs(Math.abs(to[1]) - 10.7) < 1e-6)!;
        expect(side).toBeTruthy();
        const off = Math.abs(side.to[1]) - 10;
        const a = Math.PI / 4;
        expect(coneAt(-5 - 0.5, side.to[2], 0.5, a) - off).toBeCloseTo(0, 9);
        expect(coneAt(-5, side.to[2], 0.5, a) - off).toBeCloseTo(0.5, 9);
        // Ends at the clearance height.
        expect(path.moves[path.moves.length - 1].to[2]).toBeCloseTo(15, 9);
    });

    it('runs inside openings, and climb milling goes the right way round each loop', () => {
        const o = newChamferOperation('c', 'Chamfer1', chamferMill());
        o.chamfer.leadIn.on = false;
        const path = chamferToolpath(o, g, picked([plate]));
        const cuts = pieces(path, ['cut']);
        const inner = cuts.filter(({ to }) => Math.abs(to[0]) < 10 && Math.abs(to[1]) < 10);
        const outer = cuts.filter(({ to }) => Math.abs(to[0]) > 30 || Math.abs(to[1]) > 30);
        expect(inner.length).toBeGreaterThan(3);
        expect(outer.length).toBeGreaterThan(3);
        for (const { to } of inner) {
            expect(toLoops([to[0], to[1]], plate.holes).d).toBeGreaterThan(0.7 - 1e-6);
            expect(to[2]).toBeCloseTo(-2.7, 9);
        }
        // Signed area of each pass: climb outside a boss runs clockwise, inside an opening counter-clockwise.
        const area = (list: typeof cuts) => list.reduce((s, { from, to }) => s + from[0] * to[1] - to[0] * from[1], 0) / 2;
        expect(area(outer)).toBeLessThan(0);
        expect(area(inner)).toBeGreaterThan(0);
        o.chamfer.direction = 'conventional';
        const conv = pieces(chamferToolpath(o, g, picked([plate])), ['cut']);
        expect(area(conv.filter(({ to }) => Math.abs(to[0]) > 30 || Math.abs(to[1]) > 30))).toBeGreaterThan(0);
    });

    it('works with a spot drill, whose taper angle is the full point angle', () => {
        const t = newTool('spot drill', 't', 1);
        t.body = { ...t.body, diameter: 6, 'taper-angle': 90, 'tip-diameter': 0 };
        const o = newChamferOperation('c', 'Chamfer1', t);
        const path = chamferToolpath(o, g, picked([boss]));
        // Half the point angle is 45 degrees from the axis: the same as the chamfer mill without the flat.
        for (const { to } of pieces(path, ['cut'])) {
            expect(to[2]).toBeCloseTo(-5.7, 9);
            expect(toLoops([to[0], to[1]], [boss.outer]).d).toBeGreaterThan(0.2 - 1e-6);
        }
    });

    it('refuses tools without a tapered end and chamfers the cone cannot reach', () => {
        const flat = newTool('flat end mill', 't', 1);
        expect(() => chamferToolpath(newChamferOperation('c', 'C', flat), g, picked([boss]))).toThrow('A chamfer needs a tool with a tapered end');
        const ball = newTool('ball end mill', 't', 1);
        expect(() => chamferToolpath(newChamferOperation('c', 'C', ball), g, picked([boss]))).toThrow('A chamfer needs a tool with a tapered end');
        const o = newChamferOperation('c', 'C', chamferMill());
        // The cone is 2.5 mm long: 2.4 + 0.2 does not fit.
        o.chamfer.chamferWidth = 2.4;
        expect(() => chamferToolpath(o, g, picked([boss]))).toThrow('The chamfer is wider than the tool can cut with this tip offset');
        o.chamfer.chamferWidth = 2.3;
        expect(() => chamferToolpath(o, g, picked([boss]))).not.toThrow();
        o.chamfer.chamferWidth = -1;
        expect(() => chamferToolpath(o, g, picked([boss]))).toThrow(/cannot be less than 0/);
        o.chamfer.chamferWidth = 0.5;
        o.feeds.cutting = 0;
        expect(() => chamferToolpath(o, g, picked([boss]))).toThrow(/feedrates/);
        o.feeds.cutting = 100;
        expect(() => chamferToolpath(o, g, picked([]))).toThrow('Pick the faces to chamfer');
        // An opening the tool's centre cannot go round.
        const tiny: PlanarRegion = { z: 0, outer: [], holes: [cw(square(0.5))] };
        expect(() => chamferToolpath(o, g, picked([tiny]))).toThrow(/does not fit into the opening at X0 Y0/);
    });

    it('chamfers several faces in one go and ends at the clearance height', () => {
        const o = newChamferOperation('c', 'C', chamferMill());
        const two: PlanarRegion = { z: -1, outer: square(5, 30, 30), holes: [] };
        const path = chamferToolpath(o, g, picked([boss, two]));
        const zs = new Set(pieces(path, ['cut']).map(({ to }) => Number(to[2].toFixed(6))));
        expect([...zs].sort((a, b) => a - b)).toEqual([-5.7, -1.7]);
        const last = path.moves[path.moves.length - 1];
        expect(last.to[2]).toBeCloseTo(15, 9);
        // Between the two the tool lifts to the retract height before moving across.
        const across = pieces(path, ['rapid']).filter(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-9);
        expect(across.length).toBe(1);
        for (const { from, to } of across) {
            expect(Math.min(from[2], to[2])).toBeGreaterThan(5 - 1e-9);
        }
        expect(path.moves[0].kind).toBe('rapid');
        expect(path.moves[0].to[2]).toBeCloseTo(15, 9);
    });
});
