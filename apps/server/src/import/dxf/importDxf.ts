// A DXF into the open project: one sketch step, on a plane of a new part or of the part it is added to (SolidWorks:
// Insert > DXF/DWG, and the DXF/DWG import wizard's "Import to a new part as 2D sketch").

import { z } from 'zod';
import { DEFAULT_DXF_OPTIONS, IMPORT_UNITS } from '@jarvis/core/imported';
import type { ProjectStore } from '../../store.js';
import { createTools } from '../../tools.js';
import type { ImportReport, ImportRequest } from '../project.js';
import { readDxf } from './readDxf.js';
import { dxfSketch } from './toSketch.js';

const fmt = (v: number): string => String(Math.round(v * 100) / 100);
const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function importDxf(store: ProjectStore, request: ImportRequest): ImportReport {
    const { filename } = request;
    const project = store.get();
    const target = request.target && request.target !== 'new' ? project.parts.find((p) => p.id === request.target) : null;
    if (request.target && request.target !== 'new' && !target) {
        throw new Error(`No part with id "${request.target}"`);
    }
    if (target?.instanceOf) {
        throw new Error(`${target.name} is an instance of ${target.instanceOf}; import into ${target.instanceOf} instead`);
    }
    if (request.replace) {
        throw new Error('A DXF comes in as a sketch; it cannot replace an imported body');
    }
    let drawing: ReturnType<typeof readDxf>;
    try {
        drawing = readDxf(request.bytes);
    } catch (error) {
        throw new Error(`${filename} cannot be imported: ${error instanceof Error ? error.message : error}`);
    }
    const left = Object.entries(drawing.skipped).map(([type, n]) => `${n} x ${type}`).join(', ');
    if (!drawing.curves.length) {
        throw new Error(`${filename} holds no lines or curves to import${left ? ` (left out: ${left})` : ''}`);
    }
    const options = { ...DEFAULT_DXF_OPTIONS, ...request.options?.sketch };
    const unit = request.options?.unit ? IMPORT_UNITS[request.options.unit] : drawing.unit ?? 1;
    const made = dxfSketch(drawing.curves, { factor: unit * options.scale, centre: options.place === 'centre', merge: options.merge });
    const warnings = [
        ...(left ? [`Left out, not lines or curves: ${left}`] : []),
        ...(!request.options?.unit && drawing.unit === null ? ['The file names no unit; its numbers were taken as millimetres'] : []),
        ...(made.duplicates ? [`${count(made.duplicates, 'curve')} drawn twice ${made.duplicates === 1 ? 'was' : 'were'} taken once`] : []),
        ...(made.branching ? ['Some curves meet three or more at a point: open the sketch and close it again to find every area between them'] : []),
    ];
    const used = (target?.features ?? []).map((f) => Number(/^Sketch(\d+)$/.exec(f.name ?? '')?.[1] ?? 0));
    const step = {
        op: 'sketch', name: `Sketch${Math.max(0, ...used) + 1}`,
        sketch: { plane: options.plane, ...(options.offset ? { offset: options.offset } : {}), ...made.sketch },
    };
    const call = (name: string, args: unknown): string => {
        const tool = createTools(store).find((t) => t.name === name)!;
        return tool.run(z.object(tool.schema).parse(args)) as string;
    };
    let part = target?.id ?? '';
    if (target) {
        call('features_add', { partId: target.id, features: [step] });
    } else {
        const base = filename.replace(/\.[^.]+$/, '').trim() || 'Imported sketch';
        let name = base;
        for (let n = 2; project.parts.some((p) => p.name === name); n++) {
            name = `${base} ${n}`;
        }
        call('parts_add', { parts: [{
            name, shape: { kind: 'empty' }, position: [0, 0, 0], material: { color: '#9aa3b5', metalness: 0, roughness: 0.6 }, features: [step],
        }] });
        part = store.get().parts.find((p) => p.name === name)!.id;
    }
    const now = store.get().parts.find((p) => p.id === part)!;
    const added = now.features!.find((f) => f.name === step.name && f.op === 'sketch')!;
    const closed = made.sketch.profiles.length;
    const open = made.sketch.open?.length ?? 0;
    const text = [
        `Imported ${filename} (DXF) as ${step.name} in ${now.name}.`,
        `${count(made.sketch.geometry!.curves.length, 'curve')}, ${count(closed, 'closed outline')}${open ? `, ${count(open, 'open chain')}` : ''}, `
            + `${made.size.map(fmt).join(' x ')} mm.`,
        ...warnings.map((w) => `Note: ${w}.`),
    ].join('\n');
    return { text, warnings, parts: [part], steps: [added.id], result: { format: 'dxf', parts: [], warnings, up: 'y' } };
}
