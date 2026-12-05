import { describe, expect, it } from 'vitest';
import { contour3dToolpath, newContour3dOperation, type Contour3dOperation } from './contour3d';
import { MODEST_FEED, type JobGeometry, type Vec3 } from './job';
import { loopArea } from './offset';
import {
    ballMill, bigPart, bullMill, clearanceEnds, domeShape, flatMill, jobFor, prismShape, surfaceOf, wedgeShape, worstGouge, type Shape,
} from './shapes3d.fixtures';
import { cellSize } from './simulate';
import { surfaceFromMesh, type Surface3d } from './surface3d';
import { depthLevels, type Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const box = { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 };
const boxOnPlate = prismShape([plate, box], -5);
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

const op = (tool: CamTool, change?: (o: Contour3dOperation) => void) => {
    const o = newContour3dOperation('c', 'Contour1', tool);
    change?.(o);
    return o;
};

const plan = (shape: Shape, o: Contour3dOperation): Toolpath => {
    const { g, s } = setup(shape);
    return contour3dToolpath(o, g, s);
};

/** The loops of a path entered each by its own plunge: the plunge's end, then the cuts after it. */
function loopsOf(path: Toolpath): Vec3[][] {
    const out: Vec3[][] = [];
    let cur: Vec3[] | null = null;
    for (const m of path.moves) {
        if (m.kind === 'plunge') {
            cur = [m.to];
            out.push(cur);
        } else if (m.kind === 'cut' && cur) {
            cur.push(m.to);
        } else {
            cur = null;
        }
    }
    return out;
}

const rectDist = (r: { x0: number; y0: number; x1: number; y1: number }, x: number, y: number) =>
    Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.y0 - y, 0, y - r.y1));

describe('3D contour', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newContour3dOperation('c', 'Contour1', flatMill(6));
        expect(o.type).toBe('contour3d');
        expect(o.contour3d).toMatchObject({ tolerance: 0.02, maxStepdown: 1.5, direction: 'climb', stockToLeave: false });
        expect(o.heights.bottom).toEqual({ mode: 'model bottom', offset: 0 });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('cuts closed loops at the levels, hugging the part a tool radius away', () => {
        const o = op(flatMill(6), (x) => {
            x.linking.stayDown = 0;
        });
        const path = plan(boxOnPlate, o);
        const { g, s } = setup(boxOnPlate);
        const levels = depthLevels(g.stock.max[2], g.model.min[2], true, 1.5, 0);
        const loops = loopsOf(path);
        expect(loops.length).toBeGreaterThan(0);
        const err = Math.SQRT2 * cellSize(s.grid) + o.contour3d.tolerance;
        let aroundBox = 0;
        for (const loop of loops) {
            const z = loop[0][2];
            expect(loop.every((q) => Math.abs(q[2] - z) < 1e-9)).toBe(true);
            expect(levels.some((l) => Math.abs(l - z) < 1e-9), `${z}`).toBe(true);
            const [a, b] = [loop[0], loop[loop.length - 1]];
            expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-9);
            // Above the plate: round the box; below its top: round the plate.
            const target = z > -1e-9 ? box : plate;
            if (z > -1e-9) {
                aroundBox++;
            }
            for (const q of loop) {
                expect(Math.abs(rectDist(target, q[0], q[1]) - 3), `${q}`).toBeLessThan(err);
            }
        }
        // Levels 7.5 down to 0 go round the box, the rest round the plate.
        expect(aroundBox).toBe(levels.filter((l) => l > -1e-9 && l < 8).length);
        expect(clearanceEnds(path)).toEqual([g.stock.max[2] + 15, g.stock.max[2] + 15]);
    });

    it('follows a dome with a ball at the analytic waterline', () => {
        const path = plan(dome, op(ballMill(6), (x) => {
            x.linking.stayDown = 0;
            x.contour3d.maxStepdown = 1;
        }));
        const { s } = setup(dome);
        let checked = 0;
        for (const loop of loopsOf(path)) {
            const z = loop[0][2];
            if (z <= 0.5 || z >= 11.5) {
                continue;
            }
            const want = Math.sqrt(15 ** 2 - (z + 3) ** 2);
            for (const q of loop) {
                expect(Math.abs(Math.hypot(q[0], q[1]) - want)).toBeLessThan(Math.SQRT2 * cellSize(s.grid) + 0.02);
                checked++;
            }
        }
        expect(checked).toBeGreaterThan(100);
    });

    it('runs climb round the part with a clockwise spindle, conventional the other way', () => {
        const areas = (o: Contour3dOperation) => loopsOf(plan(boxOnPlate, o)).filter((l) => l[0][2] > 0).map((l) => loopArea(l.map((q) => [q[0], q[1]])));
        const climb = areas(op(flatMill(6), (x) => { x.linking.stayDown = 0; }));
        expect(climb.length).toBeGreaterThan(0);
        climb.forEach((a) => expect(a).toBeLessThan(0));
        const conventional = areas(op(flatMill(6), (x) => {
            x.linking.stayDown = 0;
            x.contour3d.direction = 'conventional';
        }));
        conventional.forEach((a) => expect(a).toBeGreaterThan(0));
    });

    it('never gouges the true shape with flat, ball and bull-nose tools', () => {
        const slack = Math.SQRT2 * RES;
        const worst: string[] = [];
        for (const [name, shape] of [['box', boxOnPlate], ['dome', dome], ['wedge', wedge]] as const) {
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool);
                const path = plan(shape, o);
                const where = name === 'wedge' ? (_x: number, y: number) => Math.abs(y) < 18 - 3 - slack : undefined;
                const sampled = name === 'wedge' ? 0.45 * RES / 2 : 0;
                const g = worstGouge(path, tool, shape, slack, 0.08, o.contour3d.tolerance + sampled, where);
                worst.push(`${name} ${tool.type}: ${g.depth.toFixed(4)}`);
                expect(g.depth, `${name} ${tool.type} at ${g.at}`).toBeLessThan(1e-3);
            }
        }
        console.log('contour worst gouge beyond one cell sideways:', worst.join('; '));
    });

    it('keeps the radial stock to leave off the walls', () => {
        const path = plan(boxOnPlate, op(flatMill(6), (x) => {
            x.linking.stayDown = 0;
            x.contour3d.stockToLeave = true;
            x.contour3d.radialStock = 0.5;
        }));
        const { s } = setup(boxOnPlate);
        const loops = loopsOf(path).filter((l) => l[0][2] > 0 && l[0][2] < 8);
        expect(loops.length).toBeGreaterThan(0);
        for (const q of loops.flat()) {
            expect(Math.abs(rectDist(box, q[0], q[1]) - 3.5)).toBeLessThan(Math.SQRT2 * cellSize(s.grid) + 0.02);
        }
    });

    it('refuses bad input in plain words', () => {
        const { g, s } = setup(boxOnPlate);
        expect(() => contour3dToolpath(op(newTool('turning general', 't', 1)), g, s)).toThrow('Contour needs a milling tool');
        const noDia = flatMill(6);
        noDia.body = { ...noDia.body, diameter: 0 };
        expect(() => contour3dToolpath(op(noDia), g, s)).toThrow('The tool has no diameter');
        expect(() => contour3dToolpath(op(flatMill(), (x) => { x.contour3d.maxStepdown = 0; }), g, s)).toThrow('The maximum stepdown must be more than 0');
        expect(() => contour3dToolpath(op(flatMill(), (x) => {
            x.contour3d.stockToLeave = true;
            x.contour3d.axialStock = -0.1;
        }), g, s)).toThrow('The stock to leave cannot be less than 0');
        expect(() => contour3dToolpath(op(flatMill(), (x) => { x.feeds.plunge = 0; }), g, s)).toThrow('feedrates must be more than 0');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = contour3dToolpath(op(flatMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`contour 120 mm: plan ${Math.round(t)} ms, ${path.moves.length} moves`);
        expect(t).toBeLessThan(20000);
    });
});
