import { describe, expect, it } from 'vitest';
import { MODEST_FEED, type JobGeometry } from './job';
import { newRampOperation, rampToolpath, type RampOperation } from './ramp3d';
import {
    ballMill, bigPart, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, wedgeShape, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const dome = domeShape(0, 0, 12, plate, -5);
const wedge = wedgeShape(-10, 10, -18, 18, 9, plate, -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};
const op = (tool: CamTool, change?: (o: RampOperation) => void) => {
    const o = newRampOperation('r', 'Ramp1', tool);
    // The boss and the dome only: the bottom at the plate's top.
    o.heights.bottom = { mode: 'model bottom', offset: 5 };
    change?.(o);
    return o;
};
const plan = (shape: Shape, o: RampOperation): Toolpath => {
    const { g, s } = setup(shape);
    return rampToolpath(o, g, s);
};
const entries = (p: Toolpath) => p.moves.filter((m, i) => m.kind === 'plunge' && p.moves[i - 1]?.kind === 'rapid').length;

describe('3D ramp', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newRampOperation('r', 'Ramp1', ballMill(6));
        expect(o.type).toBe('ramp3d');
        expect(o.ramp).toMatchObject({ tolerance: 0.02, maxStepdown: 0.5, direction: 'climb' });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('comes down round a boss in one cut, never stepping more than the stepdown at a point, and goes level at the foot', () => {
        const path = plan(boxOnPlate, op(ballMill(6), (x) => { x.ramp.maxStepdown = 1; }));
        expect(entries(path)).toBe(1);
        const cuts = feedPieces(path, ['cut']);
        for (const { from, to } of cuts) {
            // Coming down is spread along the way: no straight drop.
            if (from[2] - to[2] > 0.05) {
                expect(Math.hypot(to[0] - from[0], to[1] - from[1])).toBeGreaterThan(0);
            }
        }
        const lowest = Math.min(...cuts.map(({ to }) => to[2]));
        expect(lowest).toBeCloseTo(0, 4);
        // The last turn is level and goes all the way round.
        const foot = cuts.filter(({ from, to }) => Math.abs(from[2]) < 1e-4 && Math.abs(to[2]) < 1e-4);
        expect(foot.reduce((s, { from, to }) => s + Math.hypot(to[0] - from[0], to[1] - from[1]), 0)).toBeGreaterThan(2 * (12 + 8) + 15);
        // Round the boss, one radius off its walls.
        for (const { to } of foot) {
            expect(Math.hypot(Math.max(Math.abs(to[0]) - 6, 0), Math.max(Math.abs(to[1]) - 4, 0))).toBeCloseTo(3, 0);
        }
    });

    it('follows a dome down with the tool on its surface', () => {
        const path = plan(dome, op(ballMill(6)));
        expect(entries(path)).toBe(1);
        // The tool's centre rides on a sphere of radius 15; its tip is a radius under it.
        let seen = 0;
        for (const { to } of feedPieces(path, ['cut'])) {
            const r = Math.hypot(to[0], to[1]);
            if (r > 2 && r < 11) {
                // Never under it; over it by no more than the way in, which comes down one stepdown onto the first outline.
                const over = to[2] - (Math.sqrt(225 - r * r) - 3);
                expect(over).toBeGreaterThan(-0.1);
                expect(over).toBeLessThan(0.6);
                seen++;
            }
        }
        expect(seen).toBeGreaterThan(100);
    });

    it('never gouges the true shape', () => {
        const slack = Math.SQRT2 * RES;
        for (const [name, shape] of [['box', boxOnPlate], ['dome', dome], ['wedge', wedge]] as const) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => { x.ramp.maxStepdown = 1.5; });
                const where = name === 'wedge' ? (_x: number, y: number) => Math.abs(y) < 18 - 3 - slack : undefined;
                const sampled = name === 'wedge' ? 0.45 * RES / 2 : 0;
                const g = worstGouge(plan(shape, o), tool, shape, slack, 0.08, o.ramp.tolerance + sampled, where);
                expect(g.depth, `${name} ${tool.type} at ${g.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('climbs with a clockwise spindle and starts and ends at clearance height', () => {
        const { g } = setup(boxOnPlate);
        const area = (p: Toolpath) => feedPieces(p, ['cut']).reduce((a, { from, to }) => a + from[0] * to[1] - to[0] * from[1], 0);
        const path = plan(boxOnPlate, op(ballMill(6)));
        // The boss is on the tool's right: clockwise round it, seen from above.
        expect(area(path)).toBeLessThan(0);
        expect(area(plan(boxOnPlate, op(ballMill(6), (x) => { x.ramp.direction = 'conventional'; })))).toBeGreaterThan(0);
        const clearance = g.stock.max[2] + 15;
        expect(clearanceEnds(path)).toEqual([clearance, clearance]);
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        expect(() => rampToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Ramp needs a milling tool');
        expect(() => rampToolpath(op(ballMill(), (x) => { x.ramp.maxStepdown = 0; }), g, s)).toThrow('The maximum stepdown must be more than 0');
        const empty = { ...s, model: new Float32Array(s.model.length).fill(-Infinity) };
        expect(() => rampToolpath(op(ballMill()), g, empty)).toThrow('There is no model to machine');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = rampToolpath(newRampOperation('r', 'Ramp1', ballMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`ramp 120 mm: ${s.grid.nx} x ${s.grid.ny}, plan ${Math.round(t)} ms, ${path.moves.length} moves, ${entries(path)} entries`);
        expect(t).toBeLessThan(20000);
    });
});
