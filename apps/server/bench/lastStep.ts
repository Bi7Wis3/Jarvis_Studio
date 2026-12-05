// Where the time of a preview of a part's last step goes: npx tsx bench/lastStep.ts <project.json> <part id fragment>...
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { DEFAULT_PRINT, effectivePart, partsAtTimeline, type Project } from '@jarvis/core';
import { buildPartial, initOC, meshSolid } from '../src/cad/build.js';
import { ChangeWatch } from '../src/cad/change.js';
import { combineContext } from '../src/cad/context.js';

const project = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Project;
const wanted = process.argv.slice(3);
const shown = partsAtTimeline(project);
const print = project.print ?? DEFAULT_PRINT;
await initOC();
const now = () => performance.now();
for (const part of shown) {
    const spec = effectivePart(part, shown);
    const features = spec.features ?? [];
    if (!features.length || !wanted.some((w) => part.id.includes(w))) {
        continue;
    }
    const context = combineContext(part, shown);
    buildPartial({ shape: spec.shape, features }, print, context);
    for (const only of [false, true, true]) {
        const watch = new ChangeWatch({ from: features.length - 1, to: features.length - 1 });
        const t0 = now();
        const built = buildPartial({ shape: spec.shape, features }, print, context, undefined, watch);
        watch.finish();
        const t1 = now();
        if (built.error) console.log('ERROR', built.error);
        const volume = watch.ms;
        const mesh = only ? { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0), triFace: new Uint32Array(0), edges: new Float32Array(0), segEdge: new Uint32Array(0) } : meshSolid(built.shape!, 'normal');
        const t2 = now();
        const change = watch.mesh(built.shape, mesh as never, 'normal');
        const t3 = now();
        console.log(`${part.id} ${only ? 'only' : 'full'}: build ${(t1 - t0 - volume).toFixed(0)} | highlight volume ${volume.toFixed(0)} | part mesh ${(t2 - t1).toFixed(0)} | highlight mesh ${(t3 - t2).toFixed(0)} ms, ${(change?.indices.length ?? 0) / 3} triangles`);
    }
}
