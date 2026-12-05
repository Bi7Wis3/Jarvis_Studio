import { describe, expect, it } from 'vitest';
import { MODEST_FEED } from './job';
import { bigPart, ballMill, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge } from './shapes3d.fixtures';
import { newSpiralOperation, spiralToolpath, type SpiralOperation } from './spiral3d';
import { surfaceFromMesh } from './surface3d';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const RES = 0.25;
const gDome = jobFor(dome, 2, 1);
const sDome = surfaceOf(dome, gDome, RES);

const op = (tool: CamTool, change?: (o: SpiralOperation) => void) => {
    const o = newSpiralOperation('s', 'Spiral1', tool);
    change?.(o);
    return o;
};

/** Signed turning of the cut moves about the centre, in radians. */
function turning(points: number[][]): number {
    let a = 0;
    for (let i = 1; i < points.length; i++) {
        let d = Math.atan2(points[i][1], points[i][0]) - Math.atan2(points[i - 1][1], points[i - 1][0]);
        d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        a += d;
    }
    return a;
}

describe('3D spiral', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newSpiralOperation('s', 'Spiral1', ballMill(6));
        expect(o.type).toBe('spiral3d');
        expect(o.spiral).toMatchObject({
            tolerance: 0.02, stepover: 0.6, clockwise: false, innerRadius: 0, outerRadius: 0, useModelCenter: true,
            linkFromInsideToOutside: true, multipleDepths: false, maxStepdown: 1.5, machineOutside: false,
        });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('winds out a stepover per turn, counter-clockwise unless asked, inside out unless asked', () => {
        const o = op(ballMill(6), (x) => {
            x.spiral.stepover = 1;
            x.spiral.innerRadius = 1;
            x.spiral.outerRadius = 13;
        });
        const path = spiralToolpath(o, gDome, sDome);
        const pts = feedPieces(path, ['cut']).map(({ to }) => to);
        const r = pts.map((q) => Math.hypot(q[0], q[1]));
        // One run on the dome: twelve turns from radius 1 to 13.
        expect(Math.abs(turning(pts) / (2 * Math.PI) - 12)).toBeLessThan(0.1);
        expect(r[0]).toBeLessThan(1.5);
        expect(r[r.length - 1]).toBeGreaterThan(12.5);
        // Radius grows by the stepover per turn: compare points a turn apart in angle.
        let a = 0;
        let worst = 0;
        const angleAt: number[] = [0];
        for (let i = 1; i < pts.length; i++) {
            let d = Math.atan2(pts[i][1], pts[i][0]) - Math.atan2(pts[i - 1][1], pts[i - 1][0]);
            d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
            a += d;
            angleAt.push(a);
        }
        for (let i = 0; i < pts.length; i++) {
            const want = r[0] + (angleAt[i] / (2 * Math.PI)) * 1;
            worst = Math.max(worst, Math.abs(r[i] - want));
        }
        expect(worst).toBeLessThan(0.05);
        const cw = spiralToolpath(op(ballMill(6), (x) => {
            x.spiral.stepover = 1;
            x.spiral.innerRadius = 1;
            x.spiral.outerRadius = 13;
            x.spiral.clockwise = true;
            x.spiral.linkFromInsideToOutside = false;
        }), gDome, sDome);
        const cpts = feedPieces(cw, ['cut']).map(({ to }) => to);
        expect(turning(cpts)).toBeLessThan(0);
        expect(Math.hypot(cpts[0][0], cpts[0][1])).toBeGreaterThan(12.5);
        expect(clearanceEnds(path)).toEqual([gDome.stock.max[2] + 15, gDome.stock.max[2] + 15]);
    });

    it('never gouges the true shapes with flat, ball and bull-nose tools', () => {
        for (const [name, shape] of [['dome', dome], ['box', boxOnPlate]] as const) {
            const g = jobFor(shape, 2, 1);
            const s = surfaceOf(shape, g, RES);
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => {
                    x.spiral.stepover = 1.5;
                });
                const w = worstGouge(spiralToolpath(o, g, s), tool, shape, Math.SQRT2 * RES, 0.08, o.spiral.tolerance);
                expect(w.depth, `${name} ${tool.type} at ${w.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('refuses bad input in plain words', () => {
        expect(() => spiralToolpath(op(newTool('turning general', 't', 1)), gDome, sDome)).toThrow('Spiral needs a milling tool');
        expect(() => spiralToolpath(op(ballMill(), (x) => { x.spiral.stepover = 0; }), gDome, sDome)).toThrow('The stepover must be more than 0');
        expect(() => spiralToolpath(op(ballMill(), (x) => {
            x.spiral.innerRadius = 10;
            x.spiral.outerRadius = 5;
        }), gDome, sDome)).toThrow('The outer radius must be more than the inner radius');
        const noDia = ballMill(6);
        noDia.body = { ...noDia.body, diameter: 0 };
        expect(() => spiralToolpath(op(noDia), gDome, sDome)).toThrow('The tool has no diameter');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = spiralToolpath(op(ballMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`spiral 120 mm: plan ${Math.round(t)} ms, ${path.moves.length} moves`);
        expect(t).toBeLessThan(20000);
    });
});
