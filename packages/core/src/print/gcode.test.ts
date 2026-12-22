import { describe, expect, it } from 'vitest';
import { arcPoints, parseGcode } from './gcode';
import { CUBE10_GCODE as cube } from './fixtures/cube10';

describe('g-code reading', () => {
    it('reads the layers, features and totals of a real slice', () => {
        const parsed = parseGcode(cube);
        expect(parsed.layerCount).toBe(33);
        expect(parsed.layers).toHaveLength(33);
        expect(parsed.layers[0]).toMatchObject({ z: 0.3, height: 0.3 });
        expect(parsed.layers[32].z).toBeCloseTo(9.9, 6);
        expect(parsed.filamentMm).toBeCloseTo(211.72, 2);
        expect(parsed.filamentG).toBeCloseTo(0.63, 2);
        expect(parsed.filamentCost).toBeCloseTo(0.01, 2);
        expect(parsed.printTime).toBe(4 * 60 + 41);
        const types = new Set(parsed.layers.flatMap((l) => l.paths.map((p) => p.type)));
        expect([...types].sort()).toEqual(['Bridge infill', 'External perimeter', 'Internal infill', 'Perimeter', 'Solid infill', 'Top solid infill']);
        // Everything laid down is on the cube, not the purge line the start code draws at x 10.
        const xs = parsed.layers.flatMap((l) => l.paths.flatMap((p) => p.points.filter((_, i) => i % 2 === 0)));
        expect(Math.min(...xs)).toBeGreaterThan(194.5);
        expect(Math.max(...xs)).toBeLessThan(205.5);
        // The outer wall is one loop per layer, 0.4 mm wide, ending just short of its start (the seam).
        const outer = parsed.layers[5].paths.find((p) => p.type === 'External perimeter')!;
        expect(outer.width).toBeCloseTo(0.4, 6);
        const n = outer.points.length;
        expect(Math.hypot(outer.points[0] - outer.points[n - 2], outer.points[1] - outer.points[n - 1])).toBeLessThan(0.5);
    });

    it('leaves out travel, retraction and the push back after it, in absolute and relative E', () => {
        const absolute = parseGcode([
            'M82', 'G92 E0', ';LAYER_CHANGE', ';Z:0.2', ';HEIGHT:0.2', ';TYPE:Perimeter', ';WIDTH:0.45',
            'G1 X0 Y0 Z0.2', 'G1 X10 Y0 E1', 'G1 X10 Y10 E2', 'G1 E1 ; retract', 'G1 X20 Y20', 'G1 E2 ; back again',
            'G1 X30 Y20 E3', 'G92 E0', 'G1 X30 Y30 E1',
        ].join('\n'));
        expect(absolute.layers).toHaveLength(1);
        expect(absolute.layers[0].paths).toEqual([
            { type: 'Perimeter', width: 0.45, points: [0, 0, 10, 0, 10, 10] },
            { type: 'Perimeter', width: 0.45, points: [20, 20, 30, 20, 30, 30] },
        ]);
        const relative = parseGcode([
            'M83', ';LAYER_CHANGE', ';Z:0.2', ';HEIGHT:0.2', ';TYPE:Skirt/Brim', 'G1 X1 Y1', 'G1 X2 Y1 E0.1', 'G1 E-2',
            'G1 X5 Y5 E-0.5 ; wipe', 'G1 E2.5', 'G1 X6 Y5 E0.1', ';TYPE:Support material', 'G1 X7 Y5 E0.1',
        ].join('\n'));
        expect(relative.layers[0].paths).toEqual([
            { type: 'Skirt/Brim', width: 0, points: [1, 1, 2, 1] },
            { type: 'Skirt/Brim', width: 0, points: [5, 5, 6, 5] },
            { type: 'Support material', width: 0, points: [6, 5, 7, 5] },
        ]);
    });

    it('makes layers from Z where the file has no layer marks, and follows G91', () => {
        const parsed = parseGcode(['G21', 'M83', 'G1 Z0.3', 'G1 X1 Y0 E1', 'G91', 'G1 Z0.2', 'G1 X1 E1', 'G90', 'G1 X0 E1'].join('\n'));
        expect(parsed.layers.map((l) => [l.z, Number(l.height.toFixed(6))])).toEqual([[0.3, 0.3], [0.5, 0.2]]);
        expect(parsed.layers[1].paths[0].points).toEqual([1, 0, 2, 0, 0, 0]);
    });

    it('draws arcs by sampling them', () => {
        const parsed = parseGcode(['M83', ';LAYER_CHANGE', ';Z:0.2', 'G1 X10 Y0', 'G3 X0 Y10 I-10 J0 E1', 'G2 X10 Y0 R10 E1'].join('\n'));
        const points = parsed.layers[0].paths[0].points;
        for (let i = 0; i < points.length; i += 2) {
            const r = Math.hypot(points[i], points[i + 1]);
            // The first arc about the origin, the second about (10, 10)... both of radius 10.
            const r2 = Math.hypot(points[i] - 10, points[i + 1] - 10);
            expect(Math.min(Math.abs(r - 10), Math.abs(r2 - 10))).toBeLessThan(1e-9);
        }
        expect(points.slice(-2)).toEqual([10, 0]);
        expect(points.length / 2).toBeGreaterThan(20);
        expect(arcPoints(1, 0, 0, 1, NaN, NaN, 1, false)[0][0]).toBeGreaterThan(0.9);
    });

    it('reads 50 MB of g-code in reasonable time', () => {
        const layer = Array.from({ length: 4000 }, (_, i) => `G1 X${(i % 200) + 0.123} Y${(i % 97) + 0.456} E0.01234`).join('\n');
        const parts: string[] = ['M83\n'];
        let size = 0;
        for (let k = 0; size < 50e6; k++) {
            const block = `;LAYER_CHANGE\n;Z:${(k + 1) * 0.2}\n;HEIGHT:0.2\n;TYPE:Internal infill\n;WIDTH:0.45\n${layer}\n`;
            parts.push(block);
            size += block.length;
        }
        const text = parts.join('');
        const start = performance.now();
        const parsed = parseGcode(text);
        expect(parsed.layers.length).toBe(parts.length - 1);
        expect(performance.now() - start).toBeLessThan(20000);
    }, 60000);
});
