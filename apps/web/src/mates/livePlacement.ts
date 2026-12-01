// Where the open Move or Rotate form puts the components, worked out here so they follow a handle on every frame.

import type { Vec3 } from '@jarvis/core';
import { vec } from '../toolDefs/helpers';
import type { Values } from '../toolDefs/types';
import { matedUpdates } from './mateAnalysis';

export interface Placed {
    id: string;
    position?: Vec3;
    rotation?: Vec3;
}

/** The new placements (the part and what its mates move with it), or null while the form's values are not numbers. */
export function livePlacements(toolId: string, values: Values, partId: string): Placed[] | null {
    try {
        const change = toolId === 'move' ? { position: vec(values, 'pos', 'Position') } : { rotation: vec(values, 'rot', 'Rotation') };
        return matedUpdates(partId, change) as unknown as Placed[];
    } catch {
        return null;
    }
}
