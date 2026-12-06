import { describe, expect, it } from 'vitest';
import type { OperationGeometry } from './geometry';
import { MODEST_FEED } from './job';
import { newProjectOperation, projectOffsets, projectToolpath, type ProjectOperation } from './project3d';
import { ballMill, clearanceEnds, domeShape, feedPieces, flatMill, jobFor, surfaceOf, worstGouge } from './shapes3d.fixtures';
import type { CamTool } from './tools';

const plate = { x0: -18, y0: -18, x1: 18, y1: 18, top: 0 };
const dome = domeShape(0, 0, 12, plate, -5);
const g = jobFor(dome, 2, 1);
const s = surfaceOf(dome, g, 0.25);

const op = (tool: CamTool, change?: (o: ProjectOperation) => void) => {
    const o = newProjectOperation('p', 'Project1', tool);
    o.project.tolerance = 0.001;
    change?.(o);
    return o;
};
const picked = (...chains: { points: [number, number, number][]; closed: boolean }[]): OperationGeometry => ({ regions: [], holes: [], problems: [], chains });
// A line across the dome, given at a height of its own that plays no part.
const across = { points: [[-10, 2, 30], [10, 2, 30]] as [number, number, number][], closed: false };
// The tip of a ball of radius 3 on a sphere of radius 12 standing on z = 0.
const onDome = (x: number, y: number) => Math.sqrt(15 * 15 - x * x - y * y) - 3;

describe('3D project', { timeout: 300000 }, () => {
    it('makes a new operation with modest starting values', () => {
        const o = newProjectOperation('p', 'Project1', ballMill(6));
        expect(o.type).toBe('project3d');
        expect(o.project).toMatchObject({ tolerance: 0.01, axialOffset: 0, axialPasses: false, maxStepdown: 1.5, stepdowns: 1, orderByDepth: false, bothWays: true, stockToLeave: false });
        expect(o.geometry).toEqual({ faces: [] });
        expect(o.feeds.cutting).toBeLessThanOrEqual(MODEST_FEED);
    });

    it('follows the line as seen from above with the tip on the part', () => {
        const path = projectToolpath(op(ballMill(6)), g, picked(across), s);
        const cuts = feedPieces(path, ['cut']);
        expect(cuts.length).toBeGreaterThan(10);
        for (const { to } of cuts) {
            expect(to[1]).toBeCloseTo(2, 9);
            expect(Math.abs(to[2] - onDome(to[0], to[1]))).toBeLessThan(0.02);
        }
        expect(cuts[0].from[0]).toBeCloseTo(-10, 6);
        expect(cuts[cuts.length - 1].to[0]).toBeCloseTo(10, 6);
        expect(worstGouge(path, ballMill(6), dome, 0, 0.05, 0.001).depth).toBeLessThan(0.02);
        expect(clearanceEnds(path)).toEqual([g.stock.max[2] + 15, g.stock.max[2] + 15]);
    });

    it('cuts into the part by an axial offset below 0, in passes from above when asked', () => {
        const o = op(ballMill(6), (x) => {
            x.project.axialOffset = -0.6;
            x.project.axialPasses = true;
            x.project.maxStepdown = 0.2;
            x.project.stepdowns = 3;
        });
        expect(projectOffsets(o.project).map((v) => Number(v.toFixed(6)))).toEqual([-0.2, -0.4, -0.6]);
        const path = projectToolpath(o, g, picked(across), s);
        const cuts = feedPieces(path, ['cut']);
        const depths = cuts.map(({ to }) => Number((to[2] - onDome(to[0], to[1])).toFixed(1)));
        expect([...new Set(depths)]).toEqual([-0.2, -0.4, -0.6]);
        // Back and forth: the second pass starts where the first ended, straight down.
        const turn = cuts.findIndex((c, i) => i > 0 && c.to[0] < c.from[0]);
        expect(cuts[turn].from[0]).toBeCloseTo(10, 6);
        expect(path.moves.filter((m) => m.kind === 'rapid').length).toBeLessThan(8);
    });

    it('runs every pass from the same end with both ways off, and line by line or depth by depth', () => {
        const second = { points: [[-10, -3, 0], [10, -3, 0]] as [number, number, number][], closed: false };
        const set = (orderByDepth: boolean) => op(ballMill(6), (x) => {
            x.project.axialPasses = true;
            x.project.stepdowns = 2;
            x.project.maxStepdown = 0.5;
            x.project.bothWays = false;
            x.project.orderByDepth = orderByDepth;
        });
        const lines = (path: ReturnType<typeof projectToolpath>) => feedPieces(path, ['plunge']).map(({ to }) => to[1]);
        const byLine = projectToolpath(set(false), g, picked(across, second), s);
        expect(lines(byLine)).toEqual([2, 2, -3, -3]);
        expect(lines(projectToolpath(set(true), g, picked(across, second), s))).toEqual([2, -3, 2, -3]);
        for (const { from, to } of feedPieces(byLine, ['cut'])) {
            expect(to[0]).toBeGreaterThan(from[0]);
        }
    });

    it('goes round a closed line once and leaves out what lies off the part', () => {
        const n = 90;
        const ring = { points: Array.from({ length: n }, (_, i): [number, number, number] => [8 * Math.cos(2 * Math.PI * i / n), 8 * Math.sin(2 * Math.PI * i / n), 0]), closed: true };
        const round = feedPieces(projectToolpath(op(ballMill(6)), g, picked(ring), s), ['cut']);
        expect(round[0].from[0]).toBeCloseTo(round[round.length - 1].to[0], 6);
        expect(round[0].from[1]).toBeCloseTo(round[round.length - 1].to[1], 6);
        // A line that runs off the stock: only the piece over the part is cut.
        const long = { points: [[0, 0, 0], [60, 0, 0]] as [number, number, number][], closed: false };
        const cuts = feedPieces(projectToolpath(op(flatMill(6)), g, picked(long), s), ['cut']);
        expect(Math.max(...cuts.map(({ to }) => to[0]))).toBeLessThan(25);
    });

    it('leaves the stock to leave and never gouges', () => {
        const o = op(ballMill(6), (x) => {
            x.project.stockToLeave = true;
            x.project.radialStock = 0.3;
            x.project.axialStock = 0.3;
        });
        const path = projectToolpath(o, g, picked(across), s);
        for (const { to } of feedPieces(path, ['cut'])) {
            expect(to[2]).toBeGreaterThan(onDome(to[0], to[1]) + 0.25);
        }
    });

    it('refuses bad input in plain words', () => {
        expect(() => projectToolpath(op(ballMill(6)), g, picked(), s)).toThrow('Pick the edges to project');
        const upright = { points: [[3, 3, 0], [3, 3, 9]] as [number, number, number][], closed: false };
        expect(() => projectToolpath(op(ballMill(6)), g, picked(upright), s)).toThrow('along the tool');
        expect(() => projectToolpath(op(ballMill(6), (x) => {
            x.project.axialPasses = true;
            x.project.stepdowns = 0;
        }), g, picked(across), s)).toThrow('number of stepdowns');
        expect(() => projectToolpath(op(ballMill(6), (x) => {
            x.project.axialOffset = 50;
        }), g, picked(across), s)).toThrow('above the retract height');
    });
});
