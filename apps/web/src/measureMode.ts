// While the Measure form is open, a click in the view near an edge end picks that vertex, and in point to point mode
// any click on a surface picks the spot itself. Scene.tsx asks measureClick() before its plain face and edge pick.

import { create } from 'zustand';
import type { P3 } from './picking';
import { nearestVertex } from './pickRefs';

export const useMeasureMode = create<{ open: boolean; pointToPoint: boolean }>(() => ({ open: false, pointToPoint: false }));

/** How much farther than an edge a vertex is picked from, so a click near a corner takes the corner. */
const VERTEX_REACH = 1.6;

/**
 * What a click at `local` (the part's own frame) picks for Measure: the spot in point to point mode, an edge end
 * within reach, else null (a face or edge, picked as usual).
 */
export function measureClick(edges: ArrayLike<number>, segEdge: ArrayLike<number>, local: P3, edgeReach: number):
    { kind: 'vertex' | 'point'; point: P3 } | null {
    const mode = useMeasureMode.getState();
    if (!mode.open) {
        return null;
    }
    if (mode.pointToPoint) {
        return { kind: 'point', point: local };
    }
    const vertex = nearestVertex(edges, segEdge, local, edgeReach * VERTEX_REACH);
    return vertex ? { kind: 'vertex', point: vertex } : null;
}
