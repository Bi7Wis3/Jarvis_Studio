import { describe, expect, it } from 'vitest';
import type { JobGeometry } from './job';
import { Simulation } from './simulate';
import { LENGTH_CELL, toolLengthCheck } from './toolLength';
import type { Move, Toolpath } from './toolpath';
import { newTool, type CamTool } from './tools';

// Stock 100 x 100 x 30, top at Z 0.
const geometry: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-49, -49, -30], max: [49, 49, -1] },
    stock: { min: [-50, -50, -30], max: [50, 50, 0] },
};

/** A 6 mm flat end mill with 8 mm flutes standing 10 mm out of a 30 mm collet chuck. */
const shortTool = (holder = true, flutes = 8): CamTool => {
    const t = newTool('flat end mill', 'short', 1);
    t.body = { ...t.body, diameter: 6, 'flute-length': flutes, 'shoulder-length': flutes, 'body-length': 10, 'shaft-diameter': 6 };
    if (holder) {
        t.holder = { description: 'Collet chuck', sections: [{ diameter: 30, length: 0 }, { diameter: 30, length: 20 }] };
    }
    return t;
};

/** A 10 mm roughing tool with long flutes and no holder. */
const longTool = (): CamTool => {
    const t = newTool('flat end mill', 'long', 2);
    t.body = { ...t.body, diameter: 10, 'flute-length': 40, 'shoulder-length': 40, 'body-length': 45 };
    return t;
};

const path = (moves: Move[]): Toolpath => ({ moves, cuttingMinutes: 0, lowestZ: Math.min(...moves.map((m) => m.to[2])) });
const rapid = (x: number, y: number, z: number): Move => ({ kind: 'rapid', to: [x, y, z] });
const cut = (x: number, y: number, z: number): Move => ({ kind: 'cut', to: [x, y, z], feed: 600 });

/** A slot along X from -10 to 10, cut level by level. */
const slot = (levels: number[]): Move[] => [rapid(-10, 0, 5), ...levels.flatMap((z) => [cut(-10, 0, z), cut(10, 0, z), rapid(10, 0, 5), rapid(-10, 0, 5)])];

/** Passes along X, `step` apart across Y, over the square of half-width `half`, at each level. */
const clearing = (levels: { z: number; half: number }[], step = 5): Move[] => {
    const out: Move[] = [rapid(-levels[0].half, -levels[0].half, 5)];
    for (const { z, half } of levels) {
        out.push(rapid(-half, -half, 5), cut(-half, -half, z));
        for (let y = -half, k = 0; y <= half + 1e-9; y += step, k++) {
            const [a, b] = k % 2 ? [half, -half] : [-half, half];
            out.push(cut(a, y, z), cut(b, y, z));
        }
        out.push(rapid(out[out.length - 1].to[0], out[out.length - 1].to[1], 5));
    }
    return out;
};

const op = (tool: CamTool, id = 'op') => ({ id, name: id, tool });

/** The stock a roughing operation leaves. */
const after = (moves: Move[]) => toolLengthCheck(op(longTool(), 'rough'), path(moves), geometry).after;

describe('tool length warnings of 2D operations', () => {
    it('warns of the holder in a deep slot in uncut stock and names the stick-out needed', () => {
        const { warnings } = toolLengthCheck(op(shortTool()), path(slot([-5, -10, -15])), geometry);
        const holder = warnings.find((w) => w.startsWith('The holder'));
        // The holder's face is 10 mm above the tip: 5 mm into the stock beside the slot at the last level.
        expect(holder).toMatch(/^The holder runs up to 5\.000 mm into the stock near X-?[\d.]+ Y-?[\d.]+, with the tool's tip at Z-15: the tool must stand at least 15\.000 mm out of the holder \(now 10\.000 mm\)$/);
        // Level by level, the flutes never take more than 5 mm.
        expect(warnings.some((w) => w.startsWith('The cut'))).toBe(false);
    });

    it('says nothing of the holder where an earlier operation cleared the room', () => {
        const rough = after(clearing([{ z: -15, half: 40 }]));
        expect(toolLengthCheck(op(shortTool()), path(slot([-5, -10, -15])), geometry, rough).warnings).toEqual([]);
        // Cleared only 2 mm down: the holder still meets the stock, 3 mm into it.
        const shallow = after(clearing([{ z: -2, half: 40 }]));
        expect(toolLengthCheck(op(shortTool()), path(slot([-5, -10, -15])), geometry, shallow).warnings[0]).toMatch(/^The holder runs up to 3\.000 mm/);
    });

    it('says nothing when the operation itself clears the room on the way down', () => {
        // Wide levels first, the deepest only in the middle: the holder (15 mm round the tool) stays over cleared stock.
        const wide = clearing([{ z: -5, half: 35 }, { z: -10, half: 35 }, { z: -15, half: 12 }]);
        expect(toolLengthCheck(op(shortTool()), path(wide), geometry).warnings).toEqual([]);
        // The same deepest level with the levels above it only as wide as itself: the holder meets the stock round it.
        const narrow = clearing([{ z: -5, half: 12 }, { z: -10, half: 12 }, { z: -15, half: 12 }]);
        expect(toolLengthCheck(op(shortTool()), path(narrow), geometry).warnings[0]).toMatch(/^The holder runs up to 5\.000 mm/);
    });

    it('warns of a cut deeper than the flutes, but not of a pass in a slot already cleared above it', () => {
        const deep = toolLengthCheck(op(shortTool()), path(slot([-12])), geometry).warnings;
        expect(deep).toContainEqual(expect.stringMatching(/^The cut is up to 12\.000 mm deep in places, deeper than the tool's 8 mm flutes near X-?[\d.]+ Y-?[\d.]+, with the tool's tip at Z-12$/));
        const cleared = after(slot([-4, -8]));
        expect(toolLengthCheck(op(shortTool()), path(slot([-12])), geometry, cleared).warnings.filter((w) => w.startsWith('The cut'))).toEqual([]);
        // Its own levels clear the slot too.
        expect(toolLengthCheck(op(shortTool()), path(slot([-4, -8, -12])), geometry).warnings.filter((w) => w.startsWith('The cut'))).toEqual([]);
    });

    it('gives no warning of a kind the tool has no numbers for', () => {
        expect(toolLengthCheck(op(shortTool(false)), path(slot([-5, -10, -15])), geometry).warnings).toEqual([]);
        expect(toolLengthCheck(op(shortTool(false, 0)), path(slot([-12])), geometry).warnings).toEqual([]);
    });

    it('warns of a shaft wider than the cutter in the stock', () => {
        const t = shortTool(false);
        t.body = { ...t.body, 'body-length': 40, 'shaft-diameter': 10 };
        const { warnings } = toolLengthCheck(op(t), path(slot([-5, -10, -15])), geometry);
        expect(warnings).toEqual([expect.stringMatching(/^The shaft, wider than the cutter, runs up to 7\.000 mm into the stock .*: the cut needs at least 15\.000 mm of the tool below the shaft \(now 8\.000 mm\)$/)]);
    });

    it('warns exactly where the simulation of the whole job finds the holder in the stock', () => {
        const cases = [
            { rough: clearing([{ z: -15, half: 40 }]), warned: false },
            { rough: clearing([{ z: -2, half: 40 }]), warned: true },
        ];
        for (const { rough, warned } of cases) {
            const start = after(rough);
            const check = toolLengthCheck(op(shortTool()), path(slot([-5, -10, -15])), geometry, start);
            const sim = new Simulation({
                geometry, resolution: LENGTH_CELL, operations: [{ ...op(longTool(), 'rough'), path: path(rough) }, { ...op(shortTool()), path: path(slot([-5, -10, -15])) }],
            });
            sim.advanceTo(sim.moves.length);
            const hits = sim.collisions.filter((c) => c.kind === 'holder into stock' && c.operation === 1);
            expect(hits.length > 0).toBe(warned);
            expect(check.warnings.some((w) => w.startsWith('The holder'))).toBe(warned);
            if (warned) {
                expect(check.warnings[0]).toContain(`up to ${Math.max(...hits.map((c) => c.depth)).toFixed(3)} mm`);
            }
            // The stock the check leaves is the one the whole simulation (on the same grid) leaves.
            expect(Array.from(check.after.heights)).toEqual(Array.from(sim.heights));
        }
    });
});
