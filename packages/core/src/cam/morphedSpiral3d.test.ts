import { describe, expect, it } from 'vitest';
import { MODEST_FEED, type JobGeometry } from './job';
import { morphedSpiralToolpath, newMorphedSpiralOperation, type MorphedSpiralOperation } from './morphedSpiral3d';
import {
    ballMill, bigPart, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, wedgeShape, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const flatPlate = prismShape([plate], -5);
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
const op = (tool: CamTool, change?: (o: MorphedSpiralOperation) => void) => {
    const o = newMorphedSpiralOperation('m', 'MorphedSpiral1', tool);
    change?.(o);
    return o;
};
const plan = (shape: Shape, o: MorphedSpiralOperation): Toolpath => {
    const { g, s } = setup(shape);
    return morphedSpiralToolpath(o, g, s);
};
const entries = (p: Toolpath) => p.moves.filter((m, i) => m.kind === 'plunge' && p.moves[i - 1]?.kind === 'rapid').length;

/** The farthest a point of a flat floor at z = 0, over |x|, |y| <= half, is from the cut path. */
function worstGap(path: Toolpath, half: number): number {
    const near = new Map<string, [number, number][]>();
    for (const { from, to } of feedPieces(path, ['cut'])) {
        const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.05));
        for (let i = 0; i <= n; i++) {
            const q: [number, number] = [from[0] + (to[0] - from[0]) * i / n, from[1] + (to[1] - from[1]) * i / n];
            const key = `${Math.floor(q[0])},${Math.floor(q[1])}`;
            (near.get(key) ?? near.set(key, []).get(key)!).push(q);
        }
    }
    let worst = 0;
    for (let x = -half; x <= half; x += 0.31) {
        for (let y = -half; y <= half; y += 0.31) {
            let best = Infinity;
            for (let a = -2; a <= 2; a++) {
                for (let b = -2; b <= 2; b++) {
                    for (const q of near.get(`${Math.floor(x) + a},${Math.floor(y) + b}`) ?? []) {
                        best = Math.min(best, Math.hypot(q[0] - x, q[1] - y));
                    }
                }
            }
            worst = Math.max(worst, best);
        }
    }
    return worst;
}

describe('3D morphed spiral', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newMorphedSpiralOperation('m', 'MorphedSpiral1', ballMill(6));
        expect(o.type).toBe('morphedSpiral3d');
        expect(o.morphedSpiral).toMatchObject({ tolerance: 0.02, stepover: 0.6, direction: 'climb', linkFromInsideToOutside: false });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('spirals over a plate in one cut, from the edge in, covering it', () => {
        const path = plan(flatPlate, op(ballMill(6), (x) => { x.morphedSpiral.stepover = 1.2; }));
        expect(entries(path)).toBeLessThanOrEqual(3);
        expect(worstGap(path, 15)).toBeLessThan(1.2);
        const cuts = feedPieces(path, ['cut']);
        const r = (q: number[]) => Math.max(Math.abs(q[0]), Math.abs(q[1]));
        expect(r(cuts[0].to)).toBeGreaterThan(17);
        expect(r(cuts[cuts.length - 1].to)).toBeLessThan(3);
        const out = feedPieces(plan(flatPlate, op(ballMill(6), (x) => {
            x.morphedSpiral.stepover = 1.2;
            x.morphedSpiral.linkFromInsideToOutside = true;
        })), ['cut']);
        expect(r(out[0].to)).toBeLessThan(3);
    });

    it('climbs with a clockwise spindle, inwards and outwards', () => {
        const area = (p: Toolpath) => feedPieces(p, ['cut']).reduce((a, { from, to }) => a + from[0] * to[1] - to[0] * from[1], 0);
        const make = (change: (o: MorphedSpiralOperation) => void) => plan(flatPlate, op(ballMill(6), (x) => {
            x.morphedSpiral.stepover = 2;
            change(x);
        }));
        // Inwards the uncut stock is inside, on the tool's right: clockwise seen from above. Outwards the other way.
        expect(area(make(() => {}))).toBeLessThan(0);
        expect(area(make((x) => { x.morphedSpiral.linkFromInsideToOutside = true; }))).toBeGreaterThan(0);
        expect(area(make((x) => { x.morphedSpiral.direction = 'conventional'; }))).toBeGreaterThan(0);
    });

    it('never gouges the true shape', () => {
        const slack = Math.SQRT2 * RES;
        for (const [name, shape] of [['box', boxOnPlate], ['dome', dome], ['wedge', wedge]] as const) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => { x.morphedSpiral.stepover = 1.2; });
                const where = name === 'wedge' ? (_x: number, y: number) => Math.abs(y) < 18 - 3 - slack : undefined;
                const sampled = name === 'wedge' ? 0.45 * RES / 2 : 0;
                const g = worstGouge(plan(shape, o), tool, shape, slack, 0.08, o.morphedSpiral.tolerance + sampled, where);
                expect(g.depth, `${name} ${tool.type} at ${g.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('starts and ends at clearance height and refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        const clearance = g.stock.max[2] + 15;
        expect(clearanceEnds(plan(boxOnPlate, op(ballMill(6))))).toEqual([clearance, clearance]);
        expect(() => morphedSpiralToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Morphed spiral needs a milling tool');
        expect(() => morphedSpiralToolpath(op(ballMill(), (x) => { x.morphedSpiral.stepover = 0; }), g, s)).toThrow('The stepover must be more than 0');
        const empty = { ...s, model: new Float32Array(s.model.length).fill(-Infinity) };
        expect(() => morphedSpiralToolpath(op(ballMill()), g, empty)).toThrow('There is no model to machine');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = morphedSpiralToolpath(op(ballMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`morphed spiral 120 mm: ${s.grid.nx} x ${s.grid.ny}, plan ${Math.round(t)} ms, ${path.moves.length} moves, ${entries(path)} entries`);
        expect(t).toBeLessThan(20000);
    });
});
