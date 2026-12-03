// Engine benchmark: where the time of a build and of a tool preview goes, per part and per step.
// Run from apps/server: npx tsx bench/engineBench.ts <project.json> [maxTailMs]
// Works on the file given and never writes: point it at a copy of a project, not at the one that is open.

import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { DEFAULT_PRINT, effectivePart, partsAtTimeline, type Part, type Project } from '@jarvis/core';
import { buildPartial, initOC, meshSolid } from '../src/cad/build.js';
import { ChangeWatch } from '../src/cad/change.js';
import { combineContext } from '../src/cad/context.js';
import { progressTap } from '../src/cad/progressTap.js';
import { encodeMesh3 } from '../src/meshes.js';

const now = (): number => performance.now();
const ms = (n: number): string => n.toFixed(0).padStart(7);

/** A plain part with one of each everyday step, as the floor: what the simplest boss, cut, fillet and chamfer cost. */
const SIMPLE: Part = {
    id: 'bench-simple', name: 'Bench: simple block',
    shape: { kind: 'sketch', sketch: { plane: 'top', profiles: [{ kind: 'rect', center: [0, 0], width: 40, height: 30 }] }, extrude: { distance: 10 } },
    material: { color: '#cccccc', metalness: 0, roughness: 0.5 },
    position: [0, 0, 0], rotation: [0, 0, 0],
    features: [
        { id: 'boss-sketch', op: 'sketch', sketch: { plane: 'top', offset: 10, profiles: [{ kind: 'circle', center: [-8, 0], radius: 5 }] } },
        { id: 'boss', op: 'extrude', sketchRef: 'boss-sketch', distance: 5, direction: 'normal', mode: 'add' },
        { id: 'hole-sketch', op: 'sketch', sketch: { plane: 'top', offset: 10, profiles: [{ kind: 'circle', center: [10, 0], radius: 3 }] } },
        { id: 'hole', op: 'extrude', sketchRef: 'hole-sketch', direction: 'reverse', mode: 'cut', end: 'throughAll' },
        { id: 'fillet', op: 'fillet', radius: 2, edges: 'vertical' },
        { id: 'chamfer', op: 'chamfer', size: 0.5, edges: 'top' },
    ],
} as unknown as Part;

interface StepTime { id: string; op: string; ms: number }

function timedBuild(part: Part, project: Project, shown: Part[], from?: number) {
    const spec = effectivePart(part, shown);
    const context = combineContext(part, shown);
    const print = project.print ?? DEFAULT_PRINT;
    const marks: { index: number; at: number }[] = [];
    const top = context ? 1 : 0;
    progressTap.on = (index, _step, _start, _total, depth) => {
        if (depth <= top) {
            marks.push({ index, at: now() });
        }
    };
    const watch = from === undefined ? undefined : new ChangeWatch({ from, to: from });
    const t0 = now();
    const built = buildPartial({ shape: spec.shape, features: spec.features }, print, context, undefined, watch);
    watch?.finish();
    const t1 = now();
    progressTap.on = null;
    const features = spec.features ?? [];
    const steps: StepTime[] = marks.map((m, i) => ({
        id: features[m.index].id, op: features[m.index].op, ms: (marks[i + 1]?.at ?? t1) - m.at,
    }));
    const base = (marks[0]?.at ?? t1) - t0;
    let meshMs = 0;
    let changeMs = 0;
    let triangles = 0;
    let bytes = 0;
    let encodeMs = 0;
    if (built.shape) {
        const m0 = now();
        const mesh = meshSolid(built.shape, 'normal');
        meshMs = now() - m0;
        triangles = mesh.indices.length / 3;
        if (watch) {
            const c0 = now();
            watch.mesh(built.shape, mesh, 'normal');
            changeMs = now() - c0 + watch.ms;
        }
        const e0 = now();
        bytes = encodeMesh3(mesh).length;
        encodeMs = now() - e0;
    }
    return { buildMs: t1 - t0, base, steps, meshMs, changeMs, triangles, bytes, encodeMs, error: built.error, features };
}

const project = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Project;
const maxTail = Number(process.argv[3] ?? 60_000);
project.parts.push(SIMPLE);
const shown = partsAtTimeline(project);

const i0 = now();
await initOC();
console.log(`Kernel start (OpenCascade load): ${ms(now() - i0)} ms\n`);

const seen = new Set<string>();
for (const part of shown) {
    const spec = effectivePart(part, shown);
    const sig = JSON.stringify([spec.shape, spec.features, combineContext(part, shown) ?? null]);
    if (seen.has(sig)) {
        continue;
    }
    seen.add(sig);
    const cold = timedBuild(part, project, shown);
    console.log(`== ${part.id} (${spec.shape.kind}, ${cold.features.length} steps)${cold.error ? `  ERROR ${cold.error}` : ''}`);
    console.log(`   from nothing: build ${ms(cold.buildMs)} ms | mesh ${ms(cold.meshMs)} ms | ${cold.triangles} triangles, ${(cold.bytes / 1024).toFixed(0)} kB, encode ${cold.encodeMs.toFixed(0)} ms`);
    console.log(`   ${ms(cold.base)} ms  base shape`);
    for (const s of cold.steps) {
        if (s.op !== 'sketch') {
            console.log(`   ${ms(s.ms)} ms  ${s.op.padEnd(8)} ${s.id}`);
        }
    }
    // A second mesh of the same solid: what a mesh costs when nothing changed.
    console.log('   preview of an edit to one step (earlier steps from the cache): build | mesh | highlight | total');
    const real = cold.features.map((f, i) => ({ f, i })).filter(({ f }) => f.op !== 'sketch' && !f.suppressed);
    for (const { f, i } of real) {
        const tail = cold.steps.filter((s) => cold.features.findIndex((x) => x.id === s.id) >= i).reduce((a, s) => a + s.ms, 0);
        if (tail > maxTail) {
            console.log(`   ${f.op.padEnd(8)} ${f.id}: skipped, about ${ms(tail + cold.meshMs)} ms by the step times above`);
            continue;
        }
        const p = timedBuild(part, project, shown, i);
        console.log(`   ${f.op.padEnd(8)} ${f.id}: ${ms(p.buildMs)} | ${ms(p.meshMs)} | ${ms(p.changeMs)} | ${ms(p.buildMs + p.meshMs + p.changeMs)} ms${p.error ? `  ERROR ${p.error}` : ''}`);
    }
    console.log('');
}
