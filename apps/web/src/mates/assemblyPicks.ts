// Faces and edges picked in the assembly with no form open: kept as mate references, so Mate starts with them.

import { create } from 'zustand';
import type { MateRef } from '@jarvis/core/mates';
import type { PickedEntity } from '../picking';
import { useStudio } from '../state';

export interface AssemblyPick {
    entity: PickedEntity;
    ref: MateRef;
}

export const useAssemblyPicks = create<{ picks: AssemblyPick[] }>(() => ({ picks: [] }));

const same = (a: PickedEntity, b: PickedEntity) => a.partId === b.partId && a.kind === b.kind && a.index === b.index;

export function noteAssemblyPick(pick: AssemblyPick): void {
    useAssemblyPicks.setState((s) => ({ picks: [...s.picks.filter((p) => !same(p.entity, pick.entity)), pick] }));
}

/** The references of what is picked now, in the order it was picked. */
export function preselected(): AssemblyPick[] {
    const { picked, workspace } = useStudio.getState();
    return workspace === 'assembly' ? useAssemblyPicks.getState().picks.filter((p) => picked.some((q) => same(p.entity, q))) : [];
}
