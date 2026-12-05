import { describe, expect, it } from 'vitest';
import { MODEST_FEED } from './job';
import { newRadialOperation, radialToolpath, type RadialOperation } from './radial3d';
import { bigPart, ballMill, bullMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, prismShape, surfaceOf, worstGouge } from './shapes3d.fixtures';
import { surfaceFromMesh } from './surface3d';
import { newTool, type CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const boxOnPlate = prismShape([plate, { x0: -6, y0: -4, x1: 6, y1: 4, top: 8 }], -5);
const RES = 0.25;
const gDome = jobFor(dome, 2, 1);
const sDome = surfaceOf(dome, gDome, RES);

const op = (tool: CamTool, change?: (o: RadialOperation) => void) => {
    const o = newRadialOperation('r', 'Radial1', tool);
    change?.(o);
    return o;
};

describe('3D radial', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newRadialOperation('r', 'Radial1', ballMill(6));
        expect(o.type).toBe('radial3d');
        expect(o.radial).toMatchObject({
            tolerance: 0.02, angularStep: 1, angleFrom: 0, angleTo: 360, innerRadius: 0, outerRadius: 0, useModelCenter: true,
            direction: 'both', linkFromInsideToOutside: true, multipleDepths: false, maxStepdown: 1.5, machineOutside: false,
        });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('runs spokes from the centre out and back in by turns, the given angles apart', () => {
        const o = op(ballMill(6), (x) => {
            x.radial.angularStep = 10;
            x.radial.outerRadius = 14;
            x.radial.innerRadius = 2;
        });
        const path = radialToolpath(o, gDome, sDome);
        const cuts = feedPieces(path, ['cut']);
        for (const { to } of cuts) {
            const r = Math.hypot(to[0], to[1]);
            expect(r).toBeGreaterThanOrEqual(2 - 1e-6);
            expect(r).toBeLessThanOrEqual(14 + 1e-6);
        }
        // Every spoke direction is met: 36 of them.
        const angles = new Set(cuts.filter(({ to }) => Math.hypot(to[0], to[1]) > 13.9).map(({ to }) => (Math.round(Math.atan2(to[1], to[0]) * 180 / Math.PI / 10) + 36) % 36));
        expect(angles.size).toBe(36);
        // The first spoke runs outwards.
        const firstCut = cuts[0];
        expect(Math.hypot(firstCut.to[0], firstCut.to[1])).toBeGreaterThan(Math.hypot(firstCut.from[0], firstCut.from[1]));
        expect(clearanceEnds(path)).toEqual([gDome.stock.max[2] + 15, gDome.stock.max[2] + 15]);
    });

    it('keeps to the angle range', () => {
        const path = radialToolpath(op(ballMill(6), (x) => {
            x.radial.angularStep = 5;
            x.radial.angleFrom = 0;
            x.radial.angleTo = 90;
            x.radial.innerRadius = 1;
        }), gDome, sDome);
        for (const { to } of feedPieces(path, ['cut'])) {
            expect(to[0]).toBeGreaterThanOrEqual(-1e-6);
            expect(to[1]).toBeGreaterThanOrEqual(-1e-6);
        }
    });

    it('never gouges the true shapes with flat, ball and bull-nose tools', () => {
        for (const [name, shape] of [['dome', dome], ['box', boxOnPlate]] as const) {
            const g = jobFor(shape, 2, 1);
            const s = surfaceOf(shape, g, RES);
            for (const tool of [flatMill(6), ballMill(6), bullMill(6, 1)]) {
                const o = op(tool, (x) => {
                    x.radial.angularStep = 6;
                });
                const w = worstGouge(radialToolpath(o, g, s), tool, shape, Math.SQRT2 * RES, 0.08, o.radial.tolerance);
                expect(w.depth, `${name} ${tool.type} at ${w.at}`).toBeLessThan(1e-3);
            }
        }
    });

    it('refuses bad input in plain words', () => {
        expect(() => radialToolpath(op(newTool('turning general', 't', 1)), gDome, sDome)).toThrow('Radial needs a milling tool');
        expect(() => radialToolpath(op(ballMill(), (x) => { x.radial.angularStep = 0; }), gDome, sDome)).toThrow('The angular step must be more than 0');
        expect(() => radialToolpath(op(ballMill(), (x) => { x.radial.angleTo = -10; }), gDome, sDome)).toThrow('The end angle cannot be less than the start angle');
        expect(() => radialToolpath(op(ballMill(), (x) => {
            x.radial.innerRadius = 10;
            x.radial.outerRadius = 5;
        }), gDome, sDome)).toThrow('The outer radius must be more than the inner radius');
        expect(() => radialToolpath(op(ballMill(), (x) => { x.radial.innerRadius = -1; }), gDome, sDome)).toThrow('cannot be less than 0');
        const noDia = ballMill(6);
        noDia.body = { ...noDia.body, diameter: 0 };
        expect(() => radialToolpath(op(noDia), gDome, sDome)).toThrow('The tool has no diameter');
    });

    it('plans a 120 x 120 mm part in a few seconds at the default resolution', () => {
        const part = bigPart();
        const g = jobFor(part, 2, 1);
        const s = surfaceFromMesh(part.mesh, null, g.frame, g.stock);
        const t0 = performance.now();
        const path = radialToolpath(op(ballMill(6)), g, s);
        const t = performance.now() - t0;
        console.log(`radial 120 mm: plan ${Math.round(t)} ms, ${path.moves.length} moves`);
        expect(t).toBeLessThan(20000);
    });
});
