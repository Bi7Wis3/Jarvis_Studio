// A turning job's operations: what each needs, their starting settings from the part's profile, and their paths.

import { defaultTurning, type CamJob, type JobGeometry, type TurnJobSettings, type TurnOperation, type TurnOperationType } from './job';
import type { CamTool } from './tools';
import { newTurnChamferSettings, turnChamferToolpath } from './turnChamfer';
import { newTurnFaceSettings, turnFaceToolpath } from './turnFace';
import { newTurnProfileGrooveSettings, newTurnSingleGrooveSettings, turnProfileGrooveToolpath, turnSingleGrooveToolpath } from './turnGroove';
import { profileFromMesh } from './turnMesh';
import { newTurnPartSettings, turnPartToolpath } from './turnPart';
import { newTurnProfileSettings, turnProfileToolpath } from './turnProfile';
import { newTurnThreadSettings, turnThreadToolpath } from './turnThread';
import {
    requireTurnTool, turnHoleRadius, turnStock, type TurnMachine, type TurnPath, type TurnPoint, type TurnProfile, type TurnStock, type TurnToolKind,
} from './turning';

/** The tool kinds each turning operation takes, and its name in messages. */
export const TURN_TOOL_KINDS: Record<TurnOperationType, { kinds: TurnToolKind[]; what: string }> = {
    turnFace: { kinds: ['general'], what: 'Facing' },
    // A boring tool bores (Machine inside); a general one turns the outside.
    turnProfile: { kinds: ['general', 'boring'], what: 'Profile turning' },
    turnGroove: { kinds: ['grooving'], what: 'Grooving' },
    turnProfileGroove: { kinds: ['grooving'], what: 'Grooving' },
    turnPart: { kinds: ['grooving'], what: 'Parting' },
    turnThread: { kinds: ['threading'], what: 'Threading' },
    turnChamfer: { kinds: ['general'], what: 'Chamfering' },
};

/** Throws a plain-words error unless the tool suits the operation type. */
export function requireTurnOperationTool(type: TurnOperationType, tool: CamTool): void {
    const { kinds, what } = TURN_TOOL_KINDS[type];
    requireTurnTool(tool, kinds, what);
}

export const turnJobSettings = (job: Pick<CamJob, 'turning'>): TurnJobSettings => job.turning ?? defaultTurning();

/** The lathe's limits as the job sets them. */
export function turnJobMachine(job: Pick<CamJob, 'turning'>): TurnMachine {
    const t = turnJobSettings(job);
    return { maxRpm: t.maxRpm, minRpm: t.minRpm, maxThreadingRpm: t.maxThreadingRpm };
}

/** The bar of a turning job, from its geometry (see turnJobGeometry) and its hole, if the job gives one. */
export function turnJobStock(g: JobGeometry, job?: Pick<CamJob, 'turning'>): TurnStock {
    const t = job?.turning;
    return turnStock(2 * g.stock.max[0], g.stock.max[2] - g.stock.min[2], g.stock.max[2], t?.innerDiameter || undefined, t?.holeDepth || undefined);
}

/** The part's turned outline about the job's spindle line: slices 0.05 mm apart, fewer on a long part. */
export function turnJobProfile(positions: ArrayLike<number>, indices: ArrayLike<number> | null, g: JobGeometry): TurnProfile {
    const length = g.model.max[2] - g.model.min[2];
    const step = Math.max(0.05, length / 10000);
    return profileFromMesh(positions, indices, { origin: g.frame.origin, dir: g.frame.z }, step);
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * The outside corners of a profile a chamfer can break, front first: the front face's outer corner counts. Each is
 * a point of the profile with a face on each side, turning outward.
 */
export function turnCorners(profile: TurnProfile): TurnPoint[] {
    const outer = profile.outer;
    const pts = outer[0].x > 0 ? [{ z: outer[0].z, x: 0 }, ...outer] : outer;
    const out: TurnPoint[] = [];
    for (let i = 1; i < pts.length - 1; i++) {
        const a = pts[i - 1];
        const c = pts[i];
        const b = pts[i + 1];
        const turn = (c.z - a.z) * (b.x - c.x) - (c.x - a.x) * (b.z - c.z);
        const l = Math.hypot(c.z - a.z, c.x - a.x) * Math.hypot(b.z - c.z, b.x - c.x);
        if (turn > 1e-6 * l) {
            out.push(c);
        }
    }
    return out;
}

/** The first dip of the outside profile (falling towards the chuck, then rising again): front, back, floor radius. */
export function firstGroove(profile: TurnProfile): { grooveFront: number; grooveBack: number; grooveBottomRadius: number } | null {
    const p = profile.outer;
    const i = p.findIndex((q, k) => k > 0 && q.x < p[k - 1].x - 1e-3);
    if (i < 0) {
        return null;
    }
    let bottom = p[i].x;
    for (let j = i + 1; j < p.length; j++) {
        if (p[j].x > p[j - 1].x + 1e-3) {
            return { grooveFront: p[i - 1].z, grooveBack: p[j - 1].z, grooveBottomRadius: bottom };
        }
        bottom = Math.min(bottom, p[j].x);
    }
    return null;
}

/** The first groove of the bore from the front (widening towards the chuck, then narrowing): front, back, floor radius. */
export function firstInnerGroove(profile: TurnProfile): { grooveFront: number; grooveBack: number; grooveBottomRadius: number } | null {
    if (!profile.inner || profile.inner.length < 2) {
        return null;
    }
    const found = firstGroove({ outer: profile.inner.map((p) => ({ z: p.z, x: -p.x })) });
    return found ? { ...found, grooveBottomRadius: -found.grooveBottomRadius } : null;
}

/**
 * Where a new single groove goes: outside, the first dip of the outline (else a groove just behind the front);
 * inside, the first groove of the bore (else one just inside it). The start radius is clear of material: the bar's
 * radius outside, the bore in front of the groove (or the stock's hole) inside.
 */
export function turnGrooveDefaults(profile: TurnProfile, stock: TurnStock, width: number, inside: boolean)
    : { grooveFront: number; grooveBack: number; grooveBottomRadius: number; startRadius: number } {
    const outer = profile.outer;
    if (!inside) {
        const front = Math.max(outer[outer.length - 1].z + width, outer[0].z - 1);
        const groove = firstGroove(profile)
            ?? { grooveFront: front, grooveBack: front - width, grooveBottomRadius: Math.max(0, Math.min(...outer.map((p) => p.x)) - 0.5) };
        return { ...groove, startRadius: stock.diameter / 2 };
    }
    const hole = turnHoleRadius(stock);
    const inner = profile.inner ?? [];
    const groove = firstInnerGroove(profile);
    if (groove) {
        const before = inner.filter((p) => p.z >= groove.grooveFront - 1e-9).map((p) => p.x);
        return { ...groove, startRadius: Math.max(hole, Math.min(...before)) };
    }
    const bore = inner.length ? Math.min(...inner.filter((p) => p.x > 0).map((p) => p.x)) : hole;
    const front = (inner[0]?.z ?? outer[0].z) - 1;
    const start = Math.max(hole, Number.isFinite(bore) ? bore : hole);
    return { grooveFront: front, grooveBack: front - width, grooveBottomRadius: Math.min(start + 0.5, stock.diameter / 2 - 0.1), startRadius: start };
}

/** Diameter and Z range of the first cylinder of the profile from the front: where a thread goes by default. */
export function firstCylinder(profile: TurnProfile): { threadDiameter: number; threadStart: number; threadEnd: number } {
    const p = profile.outer;
    for (let i = 1; i < p.length; i++) {
        if (near(p[i].x, p[i - 1].x) && p[i - 1].z - p[i].z > 1e-3 && p[i].x > 0) {
            let end = i;
            while (end + 1 < p.length && near(p[end + 1].x, p[i].x)) {
                end++;
            }
            return { threadDiameter: 2 * p[i].x, threadStart: p[0].z, threadEnd: p[end].z };
        }
    }
    const back = p[p.length - 1].z;
    return { threadDiameter: 2 * Math.max(...p.map((q) => q.x)), threadStart: p[0].z, threadEnd: Math.max(back, p[0].z - 10) };
}

export interface TurnContext {
    stock: TurnStock;
    profile: TurnProfile;
    machine: TurnMachine;
}

/** A new turning operation for a tool, its settings started from the job's stock, limits and the part's profile. */
export function newTurnOperation(type: TurnOperationType, id: string, name: string, tool: CamTool, c: TurnContext): TurnOperation {
    requireTurnOperationTool(type, tool);
    const base = { id, name, suppressed: false, tool };
    const outer = c.profile.outer;
    switch (type) {
        case 'turnFace': return { ...base, type, turn: newTurnFaceSettings(tool, c.stock, c.machine) };
        case 'turnProfile': return { ...base, type, turn: newTurnProfileSettings(tool, c.machine) };
        case 'turnGroove': {
            const width = requireTurnTool(tool, ['grooving'], 'Grooving').width;
            const { startRadius: _start, ...groove } = turnGrooveDefaults(c.profile, c.stock, width, false);
            return { ...base, type, turn: newTurnSingleGrooveSettings(tool, c.stock, c.machine, groove) };
        }
        case 'turnProfileGroove': return { ...base, type, turn: newTurnProfileGrooveSettings(tool, c.stock, c.machine) };
        case 'turnPart': return { ...base, type, turn: newTurnPartSettings(tool, c.stock, c.machine, outer[outer.length - 1].z) };
        case 'turnThread': return { ...base, type, turn: newTurnThreadSettings(tool, c.machine, firstCylinder(c.profile)) };
        case 'turnChamfer': {
            const corner = turnCorners(c.profile)[0] ?? outer[0];
            return { ...base, type, turn: newTurnChamferSettings(tool, c.machine, { ...corner }) };
        }
    }
}

const insideOf = (op: { turn?: unknown }): boolean => !!(op.turn as { machineInside?: boolean } | undefined)?.machineInside;

const noProfile = (inside: boolean) => inside
    ? 'Add an inside Turning Profile (boring) before this operation: what its tool cannot reach in the bore is what is grooved'
    : 'Add an outside Turning Profile before this operation: what its tool cannot reach is what is grooved';

/**
 * The tool whose undercuts a Turning Profile Groove cuts: the tool of the last Turning Profile before it in the job
 * on the same side (outside, or inside when the groove machines inside).
 */
export function profilingToolFor(op: TurnOperation, operations: readonly { id: string; type: string; tool: CamTool; turn?: unknown }[]): CamTool {
    const at = operations.findIndex((o) => o.id === op.id);
    const inside = insideOf(op);
    const before = (at < 0 ? operations : operations.slice(0, at)).filter((o) => o.type === 'turnProfile' && insideOf(o) === inside);
    const found = before[before.length - 1];
    if (!found) {
        throw new Error(noProfile(inside));
    }
    return found.tool;
}

/** The lathe moves of a turning operation. `profilingTool`: for Turning Profile Groove only. */
export function turnOperationPath(op: TurnOperation, stock: TurnStock, profile: TurnProfile, profilingTool?: CamTool): TurnPath {
    switch (op.type) {
        case 'turnFace': return turnFaceToolpath(op.tool, stock, op.turn);
        case 'turnProfile': return turnProfileToolpath(op.tool, stock, profile, op.turn);
        case 'turnGroove': return turnSingleGrooveToolpath(op.tool, stock, op.turn);
        case 'turnProfileGroove':
            if (!profilingTool) {
                throw new Error(noProfile(insideOf(op)));
            }
            return turnProfileGrooveToolpath(op.tool, stock, profile, profilingTool, op.turn);
        case 'turnPart': return turnPartToolpath(op.tool, stock, op.turn);
        case 'turnThread': return turnThreadToolpath(op.tool, op.turn);
        case 'turnChamfer': return turnChamferToolpath(op.tool, stock, profile, op.turn);
    }
}
