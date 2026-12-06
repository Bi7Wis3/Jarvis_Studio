// Lines for the CAM operations that follow them (trace, project, morph): curves sampled within a tolerance and
// pieces joined end to end into runs. Shared by picked edges (cad/camGeometry.ts, in the kernel worker) and chosen
// sketches (sketchChains.ts, on the main thread).

import type { Vec3 } from '@jarvis/core';
import type { Chain } from '@jarvis/core/cam';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Distance from p to the segment a-b. */
export function offSegment(p: Vec3, a: Vec3, b: Vec3): number {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
    return len(sub(p, add(a, scale(ab, t))));
}

/** Even steps round a circle of this radius through `sweep` (rad) whose sagitta R (1 - cos(step / 2)) is within the tolerance. */
export function arcSteps(radius: number, sweep: number, tolerance: number): number {
    const step = tolerance >= radius ? Math.PI / 2 : 2 * Math.acos(1 - tolerance / radius);
    return Math.max(1, Math.ceil(Math.abs(sweep) / step - 1e-9));
}

/** A curve from t0 to t1 as points: 16 even pieces, each halved where a point between two samples strays from their chord. */
export function sampleCurve(at: (t: number) => Vec3, t0: number, t1: number, tolerance: number): Vec3[] {
    const out: Vec3[] = [at(t0)];
    const split = (ta: number, pa: Vec3, tb: number, pb: Vec3, depth: number): void => {
        const strays = depth < 30 && [0.25, 0.5, 0.75].some((k) => offSegment(at(ta + (tb - ta) * k), pa, pb) > tolerance);
        if (strays) {
            const tm = (ta + tb) / 2;
            const pm = at(tm);
            split(ta, pa, tm, pm, depth + 1);
            split(tm, pm, tb, pb, depth + 1);
        } else {
            out.push(pb);
        }
    };
    const n = 16;
    for (let i = 0; i < n; i++) {
        const ta = t0 + ((t1 - t0) * i) / n;
        const tb = t0 + ((t1 - t0) * (i + 1)) / n;
        split(ta, out[out.length - 1], tb, at(tb), 0);
    }
    return out;
}

/**
 * Pieces (each a run of points) joined where they meet end to end, in either direction, into runs; a run whose ends
 * meet is closed. A piece that repeats an earlier one is dropped.
 */
export function joinPieces(input: Vec3[][]): Chain[] {
    const near = (a: Vec3, b: Vec3) => len(sub(a, b)) <= 1e-6;
    const pieces: Vec3[][] = [];
    for (const points of input) {
        if (points.length >= 2 && !pieces.some((q) => len(sub(q[0], points[0])) + len(sub(q[q.length - 1], points[points.length - 1])) < 1e-6)) {
            pieces.push(points);
        }
    }
    const chains: Chain[] = [];
    while (pieces.length) {
        let run = pieces.shift()!;
        for (let grew = true; grew;) {
            grew = false;
            for (let i = 0; i < pieces.length; i++) {
                const q = pieces[i];
                const [head, tail] = [run[0], run[run.length - 1]];
                const joined = near(tail, q[0]) ? [...run, ...q.slice(1)] : near(tail, q[q.length - 1]) ? [...run, ...[...q].reverse().slice(1)]
                    : near(head, q[q.length - 1]) ? [...q, ...run.slice(1)] : near(head, q[0]) ? [...[...q].reverse(), ...run.slice(1)] : null;
                if (joined && !near(head, tail)) {
                    run = joined;
                    pieces.splice(i, 1);
                    grew = true;
                    break;
                }
            }
        }
        const closed = run.length > 2 && near(run[0], run[run.length - 1]);
        chains.push({ points: closed ? run.slice(0, -1) : run, closed });
    }
    return chains;
}
