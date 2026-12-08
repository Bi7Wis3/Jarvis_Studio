// The 2D gouge check: every case of gouge2d.fixtures.ts planned on real kernel geometry and measured against the
// part. Slow (an hour or more on a busy machine), so it runs only when asked: GOUGE2D=1 npx vitest run
// apps/server/src/cam/gouge2d.test.ts (GOUGE2D=<regex> runs the cases whose part and name match; GOUGE2D_OUT=<file>
// writes the deepest reach of each case there).

import { writeFileSync } from 'node:fs';
import { makeBox } from 'replicad';
import { beforeAll, describe, expect, it } from 'vitest';
import { newTool, toolProfile } from '@jarvis/core/cam';
import { initOC } from '../cad/build.js';
import { CASES, check, cloud, measure, model, partModel, toolSolid, type Outcome } from './gouge2d.fixtures.js';

const asked = process.env.GOUGE2D;
const only = asked && asked !== '1' ? new RegExp(asked) : null;
/** What a feed move may reach into the part: the operation's tolerance (its loops are chords of the curves) and the mesh's. */
const SLACK = 0.002;

const rows: string[] = [];

describe.skipIf(!asked)('2D gouge check on kernel parts', () => {
    beforeAll(async () => {
        await initOC();
    }, 120_000);

    it('measures a tool reaching into a block by the depth it reaches', () => {
        const block = partModel(makeBox([-10, -10, -10], [10, 10, 0]));
        const flat = toolSolid(toolProfile(newTool('flat end mill', 't', 1)), 0, 0);
        const c = cloud(block.tris, 0.1);
        // Along the top 0.05 deep, then along the side 0.03 in, then a rapid across 0.02 deep.
        const path = {
            moves: [
                { kind: 'rapid' as const, to: [-20, 0, 5] as [number, number, number] },
                { kind: 'plunge' as const, to: [-20, 0, -0.05] as [number, number, number] },
                { kind: 'cut' as const, to: [0, 0, -0.05] as [number, number, number] },
                { kind: 'cut' as const, to: [0, 12.97, -0.05] as [number, number, number] },
                { kind: 'cut' as const, to: [0, 12.97, -5] as [number, number, number] },
                { kind: 'cut' as const, to: [8, 12.97, -5] as [number, number, number] },
                { kind: 'rapid' as const, to: [8, 12.97, 5] as [number, number, number] },
                { kind: 'rapid' as const, to: [8, 0, -0.02] as [number, number, number] },
            ],
            cuttingMinutes: 0, lowestZ: -5,
        };
        const m = measure(path, flat, c);
        expect(m.cut.depth).toBeCloseTo(0.05, 4);
        expect(m.rapid.depth).toBeCloseTo(0.02, 4);
        // The side alone: 0.03 in.
        const side = measure({ ...path, moves: path.moves.slice(3, 6) }, flat, c);
        expect(side.cut.depth).toBeCloseTo(0.03, 4);
        // Stock to leave grows the tool: 0.1 radial makes the side pass 0.13 in.
        expect(measure({ ...path, moves: path.moves.slice(3, 6) }, toolSolid(toolProfile(newTool('flat end mill', 't', 1)), 0.1, 0), c).cut.depth).toBeCloseTo(0.13, 4);
    }, 120_000);

    for (const c of CASES.filter((k) => !only || only.test(`${k.part} ${k.name}`))) {
        it(c.name, () => {
            let o: Outcome;
            try {
                o = check(model(c.part), c.ops(), c.wcs, c.target ? model(c.target) : undefined, c.atPlunge);
            } catch (e) {
                o = { error: `threw: ${e instanceof Error ? e.message : String(e)}`, warnings: [], into: null, cut: NaN, rapid: NaN, at: null, kind: '', tolerance: 0, moves: 0, ms: 0 };
            }
            const at = o.at ? ` at ${o.at.map((v) => v.toFixed(2)).join(', ')} (${o.kind})` : '';
            rows.push(`${c.told ? 'told ' : '     '}${c.name.padEnd(66)} ${o.error ? `refused: ${o.error}` : `cut ${o.cut.toFixed(4)} rapid ${o.rapid.toFixed(4)}${at}${o.into ? ` | ${o.into}` : ''}`}`);
            if (c.refused) {
                expect(o.error).toContain(c.refused);
                return;
            }
            expect(o.error).toBeNull();
            // A case cut into the part as told carries the planning warning that says so, and no other case does.
            expect(o.into !== null, o.into ?? `no warning, though it reaches ${o.cut.toFixed(4)} mm into the part${at}`).toBe(!!c.told);
            if (!c.told) {
                expect(o.cut, `reaches ${o.cut.toFixed(4)} mm into the part${at}`).toBeLessThanOrEqual(o.tolerance + SLACK);
                expect(o.rapid, `a rapid reaches ${o.rapid.toFixed(4)} mm into the part${at}`).toBeLessThanOrEqual(SLACK);
            }
        }, 1_800_000);
    }

    it('lists the deepest reach of every case', () => {
        if (process.env.GOUGE2D_OUT) {
            writeFileSync(process.env.GOUGE2D_OUT, rows.join('\n') + '\n');
        }
        console.log(rows.join('\n'));
    });
});
