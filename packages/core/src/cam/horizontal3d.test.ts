import { describe, expect, it } from 'vitest';
import { flatAreas, horizontalToolpath, newHorizontalOperation, type HorizontalOperation } from './horizontal3d';
import { MODEST_FEED, type JobGeometry } from './job';
import { bigPart, ballMill, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge, type Shape } from './shapes3d.fixtures';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import type { Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

// A block 30 x 30 with a closed pocket 12 x 10 whose floor is at 4, on a plate.
const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const pocketBlock = prismShape([
    plate,
    { x0: -15, y0: -15, x1: 15, y1: -5, top: 10 }, { x0: -15, y0: 5, x1: 15, y1: 15, top: 10 },
    { x0: -15, y0: -5, x1: -6, y1: 5, top: 10 }, { x0: 6, y0: -5, x1: 15, y1: 5, top: 10 },
    { x0: -6, y0: -5, x1: 6, y1: 5, top: 4 },
], -5);
const dome = domeShape(0, 0, 12, plate, -5);
const RES = 0.25;

const prepared = new Map<Shape, { g: JobGeometry; s: Surface3d }>();
const setup = (shape: Shape) => {
    if (!prepared.has(shape)) {
        const g = jobFor(shape, 2, 1);
        prepared.set(shape, { g, s: surfaceOf(shape, g, RES) });
    }
    return prepared.get(shape)!;
};
const op = (tool: CamTool, change?: (o: HorizontalOperation) => void) => {
    const o = newHorizontalOperation('h', 'Horizontal1', tool);
    change?.(o);
    return o;
};
const plan = (shape: Shape, o: HorizontalOperation): Toolpath => {
    const { g, s } = setup(shape);
    return horizontalToolpath(o, g, s);
};

describe('3D horizontal', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newHorizontalOperation('h', 'Horizontal1', flatMill(6));
        expect(o.type).toBe('horizontal3d');
        expect(o.horizontal).toMatchObject({ tolerance: 0.02, stepover: 2.4, direction: 'climb', stockToLeave: false });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('finds the flat areas by height, highest first, and not the dome', () => {
        const { s } = setup(pocketBlock);
        expect(flatAreas(s).map((a) => a.z)).toEqual([10, 4, 0]);
        const d = setup(dome).s;
        // Only the plate around the dome (and its very top, nearly level over a few cells) is flat.
        const zs = flatAreas(d).map((a) => a.z);
        expect(zs).toContain(0);
        expect(zs.every((z) => z === 0 || z > 11.9)).toBe(true);
    });

    it('cuts each flat area at its own height and covers the pocket floor', () => {
        const o = op(flatMill(6));
        const path = plan(pocketBlock, o);
        const cuts = feedPieces(path, ['cut']);
        const zs = new Set(cuts.map(({ to }) => to[2]));
        expect([...zs].sort((a, b) => b - a)).toEqual([10, 4, 0]);
        // Every point of the pocket floor more than a cell from its walls lies under the flat end at some pass.
        const at4 = cuts.filter(({ from, to }) => from[2] === 4 && to[2] === 4);
        const samples: [number, number][] = [];
        for (const { from, to } of at4) {
            const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.2));
            for (let i = 0; i <= n; i++) {
                samples.push([from[0] + (to[0] - from[0]) * i / n, from[1] + (to[1] - from[1]) * i / n]);
            }
        }
        let missed = 0;
        // Points the flat end can reach at all: within its radius (less some cells) of the centres' area, 6 x 4.
        const reachable = (x: number, y: number) => Math.hypot(Math.max(Math.abs(x) - 3, 0), Math.max(Math.abs(y) - 2, 0)) <= 3 - 0.5;
        for (let x = -6 + 0.4; x <= 6 - 0.4; x += 0.3) {
            for (let y = -5 + 0.4; y <= 5 - 0.4; y += 0.3) {
                if (reachable(x, y) && !samples.some((q) => Math.hypot(q[0] - x, q[1] - y) <= 3 + 1e-9)) {
                    missed++;
                }
            }
        }
        expect(missed).toBe(0);
        const { g } = setup(pocketBlock);
        expect(clearanceEnds(path)).toEqual([g.stock.max[2] + 15, g.stock.max[2] + 15]);
    });

    it('never gouges the true shape with flat and bull-nose tools', () => {
        for (const tool of [flatMill(6), bullMill(6, 1)]) {
            const o = op(tool, (x) => {
                x.horizontal.stepover = 1.5;
            });
            const g = worstGouge(plan(pocketBlock, o), tool, pocketBlock, Math.SQRT2 * RES, 0.1, o.horizontal.tolerance);
            expect(g.depth, `${tool.type} at ${g.at}`).toBeLessThan(1e-3);
        }
    });

    it('leaves the axial stock on the floors when asked', () => {
        const path = plan(pocketBlock, op(flatMill(6), (x) => {
            x.horizontal.stockToLeave = true;
            x.horizontal.axialStock = 0.3;
            x.horizontal.radialStock = 0.2;
        }));
        const zs = [...new Set(feedPieces(path, ['cut']).map(({ to }) => Number(to[2].toFixed(6))))].sort((a, b) => b - a);
        expect(zs).toEqual([10.3, 4.3, 0.3]);
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(pocketBlock);
        expect(() => horizontalToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Horizontal needs a milling tool');
        expect(() => horizontalToolpath(op(ballMill(6)), g, s)).toThrow('Horizontal needs a tool with a flat end');
        expect(() => horizontalToolpath(op(flatMill(6), (x) => { x.horizontal.stepover = 0; }), g, s)).toThrow('The stepover must be more than 0');
        expect(() => horizontalToolpath(op(bullMill(6, 1), (x) => { x.horizontal.stepover = 5; }), g, s)).toThrow('The stepover can be at most 4 mm');
        const noDia = flatMill(6);
        noDia.body = { ...noDia.body, diameter: 0 };
        expect(() => horizontalToolpath(op(noDia), g, s)).toThrow('The tool has no diameter');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = horizontalToolpath(op(flatMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`horizontal 120 mm: plan ${Math.round(t)} ms, ${path.moves.length} moves`);
        expect(t).toBeLessThan(20000);
    });
});
