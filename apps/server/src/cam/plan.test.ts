import { describe, expect, it } from 'vitest';
import { newFaceOperation, newTool, type CamTool, type FaceOperation, type JobGeometry } from '@jarvis/core/cam';
import { planMill, type MillPlanInput, type PlanCache } from './plan.js';

// Stock 60 x 60 x 30, top at Z 0; the model's top 15 mm down, so facing takes 15 mm off.
const geometry: JobGeometry = {
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] },
    model: { min: [-29, -29, -30], max: [29, 29, -15] },
    stock: { min: [-30, -30, -30], max: [30, 30, 0] },
};

/** A 6 mm end mill with 8 mm flutes standing 10 mm out of a 30 mm collet chuck. */
function shortTool(): CamTool {
    const t = newTool('flat end mill', 'short', 1);
    t.body = { ...t.body, diameter: 6, 'flute-length': 8, 'shoulder-length': 8, 'body-length': 10, 'shaft-diameter': 6 };
    t.holder = { description: 'Collet chuck', sections: [{ diameter: 30, length: 0 }, { diameter: 30, length: 20 }] };
    return t;
}

/** A 10 mm end mill with 40 mm flutes and no holder. */
function longTool(): CamTool {
    const t = newTool('flat end mill', 'long', 2);
    t.body = { ...t.body, diameter: 10, 'flute-length': 40, 'shoulder-length': 40, 'body-length': 45 };
    return t;
}

function face(id: string, tool: CamTool, stepdown: number | null): FaceOperation {
    const op = newFaceOperation(id, id, tool);
    op.face = { ...op.face, multipleDepths: stepdown !== null, maxStepdown: stepdown ?? 1 };
    return op;
}

function input(ops: FaceOperation[], have: Record<string, string> = {}): MillPlanInput {
    return {
        owner: 'test', job: 'job', geometry, mesh: { positions: new Float32Array(0) }, meshHash: 'none',
        operations: ops.map((op) => ({ id: op.id, kind: 'plan', op, picked: null, ...(have[op.id] ? { have: have[op.id] } : {}) })),
        machine: null, machineMissing: false, cutting: ops, fixtures: [],
    };
}

describe('planning: the tool length of 2D operations', () => {
    const rough = face('Rough', longTool(), 5);
    const finish = face('Finish', shortTool(), null);

    it('warns of the holder and the flutes in uncut stock, and not after a roughing that cleared it', () => {
        const cache: PlanCache = new Map();
        const alone = planMill(input([finish]), cache);
        const told = alone.operations[0].path!.warnings ?? [];
        expect(told).toEqual([
            expect.stringMatching(/^The holder runs up to 5\.000 mm into the stock near .*: the tool must stand at least 15\.000 mm out of the holder \(now 10\.000 mm\)$/),
            expect.stringMatching(/^The cut is up to 15\.000 mm deep in places, deeper than the tool's 8 mm flutes near /),
        ]);
        // The job's warnings name the operation.
        expect(alone.warnings).toContain(`Finish: ${told[0]}`);

        // After the roughing the same toolpath is used again, without the warnings, and given back as a new one.
        const after = planMill(input([rough, finish], { Finish: alone.operations[0].token! }), cache);
        const again = after.operations[1];
        expect(again.same).toBeUndefined();
        expect(again.path!.moves).toBe(alone.operations[0].path!.moves);
        expect(again.path!.warnings ?? []).toEqual([]);
        expect(after.warnings.filter((w) => w.startsWith('Finish'))).toEqual([]);

        // Planned once more as it was: nothing changed, so the main thread's toolpath stands.
        const same = planMill(input([rough, finish], { Finish: again.token!, Rough: after.operations[0].token! }), cache);
        expect(same.operations.map((p) => p.same)).toEqual([true, true]);
        // Without the roughing the warnings are back.
        expect(planMill(input([finish]), cache).operations[0].path!.warnings).toEqual(told);
    });

    it('says nothing when the operation clears the room itself, level by level', () => {
        const stepped = face('Stepped', shortTool(), 5);
        const out = planMill(input([stepped]), new Map());
        expect(out.operations[0].error).toBeNull();
        expect(out.operations[0].path!.warnings ?? []).toEqual([]);
    });
});
