import { describe, expect, it } from 'vitest';
import type { FlowFace, OperationGeometry, P2 } from './geometry';
import { MODEST_FEED } from './job';
import { flowPasses, flowToolpath, insideSpans, newFlowOperation, type FlowOperation } from './flow3d';
import { ballMill, domeShape, feedPieces, jobFor, surfaceOf, worstGouge } from './shapes3d.fixtures';
import type { CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const g = jobFor(dome, 2, 1);
const s = surfaceOf(dome, g, 0.25);

const op = (tool: CamTool, change?: (o: FlowOperation) => void) => {
    const o = newFlowOperation('f', 'Flow1', tool);
    o.flow.tolerance = 0.001;
    o.flow.numberOfStepovers = 4;
    change?.(o);
    return o;
};
const square: P2[] = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
const ring = (cu: number, cv: number, r: number, sense = 1): P2[] =>
    Array.from({ length: 121 }, (_, i): P2 => [cu + r * Math.cos(sense * 2 * Math.PI * i / 120), cv + r * Math.sin(sense * 2 * Math.PI * i / 120)]);
/** A patch of the dome over x -8..8 (u), y -6..6 (v), with the given edges in its parameters. */
const onDome = (boundary: P2[][], n = 32): FlowFace => ({
    points: Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_v, j): [number, number, number] => {
        const x = -8 + 16 * i / n;
        const y = -6 + 12 * j / n;
        return [x, y, Math.sqrt(144 - x * x - y * y)];
    })),
    boundary,
});
const picked = (...flowFaces: FlowFace[]): OperationGeometry => ({ regions: [], holes: [], problems: [], flowFaces });
const rowsOf = (path: ReturnType<typeof flowToolpath>, k: 0 | 1) => {
    const cuts = feedPieces(path, ['cut']);
    return [...new Set(cuts.filter(({ from, to }) => Math.abs(from[k] - to[k]) < 1e-9).map(({ to }) => Number(to[k].toFixed(3))))].sort((a, b) => a - b);
};

describe('3D flow', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newFlowOperation('f', 'Flow1', ballMill(6));
        expect(o.type).toBe('flow3d');
        expect(o.flow).toMatchObject({ tolerance: 0.01, isoDirection: 'u', numberOfStepovers: 5, bothWays: true, stockToLeave: false, fragmentExtension: 0, leadInRadius: 0 });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('spreads stepovers + 1 passes evenly across the face, both edges included, along U or along V', () => {
        const face = onDome([square]);
        const alongU = flowPasses(face, 'u', 4);
        expect(alongU.length).toBe(5);
        alongU.forEach((pass, k) => {
            expect(pass.length).toBe(1);
            for (const q of pass[0]) {
                expect(q[1]).toBeCloseTo(-6 + 3 * k, 9);
            }
            expect(pass[0][0][0]).toBeCloseTo(-8, 9);
            expect(pass[0][pass[0].length - 1][0]).toBeCloseTo(8, 9);
        });
        const alongV = flowPasses(face, 'v', 4);
        expect(alongV.map((pass) => pass[0][0][0])).toEqual([-8, -4, 0, 4, 8]);
        alongV.forEach((pass) => pass[0].forEach((q) => expect(q[0]).toBeCloseTo(pass[0][0][0], 9)));
        // Points between grid lines lie between the grid's points: within the tolerance of the surface here.
        for (const q of flowPasses(onDome([square], 64), 'u', 7).flat(2)) {
            expect(Math.abs(q[2] - Math.sqrt(144 - q[0] * q[0] - q[1] * q[1]))).toBeLessThan(0.01);
        }
    });

    it('leaves out what is trimmed away: outside a round face, and inside a hole in it', () => {
        const disc = onDome([ring(0.5, 0.5, 0.4)]);
        expect(insideSpans(disc, 'u', 0.5)[0][0]).toBeCloseTo(0.1, 3);
        expect(insideSpans(disc, 'u', 0.5)[0][1]).toBeCloseTo(0.9, 3);
        // The first and last passes only touch the disc: nothing of them is cut.
        expect(flowPasses(disc, 'u', 4).map((pass) => pass.length)).toEqual([0, 1, 1, 1, 0]);
        const holed = onDome([square, ring(0.5, 0.5, 0.25, -1)]);
        const middle = flowPasses(holed, 'u', 4)[2];
        expect(middle.length).toBe(2);
        expect(middle[0][middle[0].length - 1][0]).toBeCloseTo(-8 + 16 * 0.25, 2);
        expect(middle[1][0][0]).toBeCloseTo(-8 + 16 * 0.75, 2);
        // On the toolpath: every cut lies on the disc as seen from above (x radius 6.4, y radius 4.8).
        const path = flowToolpath(op(ballMill(6)), g, picked(disc), s);
        for (const { to } of feedPieces(path, ['cut'])) {
            expect((to[0] / 6.4) ** 2 + (to[1] / 4.8) ** 2).toBeLessThan(1 + 1e-6);
        }
        // With the tool lifted between stretches (a stay-down link follows the part across the hole, as in every strategy).
        const lifted = op(ballMill(6), (x) => { x.linking.keepDown = false; });
        const cutAcrossHole = feedPieces(flowToolpath(lifted, g, picked(holed), s), ['cut'])
            .some(({ to }) => (to[0] / 4) ** 2 + (to[1] / 3) ** 2 < 0.95);
        expect(cutAcrossHole).toBe(false);
    });

    it('rides on the part back and forth along U, and along V when asked, without gouging', () => {
        const face = onDome([square]);
        const path = flowToolpath(op(ballMill(6)), g, picked(face), s);
        expect(rowsOf(path, 1)).toEqual([-6, -3, 0, 3, 6]);
        const cuts = feedPieces(path, ['cut']);
        const row = (y: number) => cuts.filter(({ from, to }) => Math.abs(from[1] - y) < 1e-9 && Math.abs(to[1] - y) < 1e-9);
        expect(row(-6)[0].to[0]).toBeGreaterThan(row(-6)[0].from[0]);
        expect(row(-3)[0].to[0]).toBeLessThan(row(-3)[0].from[0]);
        expect(worstGouge(path, ballMill(6), dome, 0, 0.05, 0.001).depth).toBeLessThan(0.02);
        // One way only: every row runs the same way.
        const oneWay = feedPieces(flowToolpath(op(ballMill(6), (x) => { x.flow.bothWays = false; }), g, picked(face), s), ['cut'])
            .filter(({ from, to }) => Math.abs(from[1] - to[1]) < 1e-9 && Math.abs(to[0] - from[0]) > 1e-9);
        expect(oneWay.every(({ from, to }) => to[0] > from[0])).toBe(true);
        const alongV = flowToolpath(op(ballMill(6), (x) => { x.flow.isoDirection = 'v'; }), g, picked(face), s);
        expect(rowsOf(alongV, 0)).toEqual([-8, -4, 0, 4, 8]);
        expect(worstGouge(alongV, ballMill(6), dome, 0, 0.05, 0.001).depth).toBeLessThan(0.02);
    });

    it('refuses bad input in plain words', () => {
        const face = onDome([square]);
        expect(() => flowToolpath(op(ballMill(6)), g, picked(), s)).toThrow('Pick the faces to follow');
        expect(() => flowToolpath(op(ballMill(6)), g, { regions: [], holes: [], problems: [] }, s)).toThrow('Pick the faces to follow');
        // An upright wall: x is the same everywhere, so from above the face is a line.
        const wall: FlowFace = { points: [0, 1, 2].map((i) => [0, 1, 2].map((j): [number, number, number] => [2, -5 + 5 * i, 5 * j])), boundary: [square] };
        expect(() => flowToolpath(op(ballMill(6)), g, picked(wall), s)).toThrow('stands along the tool');
        expect(() => flowToolpath(op(ballMill(6), (x) => { x.flow.numberOfStepovers = 0; }), g, picked(face), s)).toThrow('number of stepovers');
        expect(() => flowToolpath(op(ballMill(6), (x) => { x.flow.numberOfStepovers = 2.5; }), g, picked(face), s)).toThrow('number of stepovers');
        expect(() => flowToolpath(op(ballMill(6), (x) => { (x.flow as { isoDirection: string }).isoDirection = 'w'; }), g, picked(face), s)).toThrow('isometric direction');
        const far: FlowFace = { points: [[[40, 40, 0], [40, 50, 0]], [[50, 40, 0], [50, 50, 0]]], boundary: [square] };
        expect(() => flowToolpath(op(ballMill(6)), g, picked(far), s)).toThrow('No pass is left');
    });
});
