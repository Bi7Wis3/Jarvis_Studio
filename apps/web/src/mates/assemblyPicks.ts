// Faces and edges picked in the assembly with no form open: kept as mate references, so Mate starts with them, and
// where the last one was clicked, for the small toolbar there (FaceBar.tsx).

import { create } from 'zustand';
import type { MateRef } from '@jarvis/core/mates';
import type { PickedEntity } from '../picking';
import type { P3 } from '../picking';
import { useStudio } from '../state';

export interface AssemblyPick {
    entity: PickedEntity;
    ref: MateRef;
}

export interface FaceBarAt {
    entity: PickedEntity;
    /** Screen position of the click. */
    x: number;
    y: number;
    /** A flat face of the part itself (not of a pattern copy): its point and outward normal in the part's frame. */
    flat: { point: P3; normal: P3 } | null;
}

export const useAssemblyPicks = create<{ picks: AssemblyPick[]; bar: FaceBarAt | null }>(() => ({ picks: [], bar: null }));

const same = (a: PickedEntity, b: PickedEntity) => a.partId === b.partId && a.kind === b.kind && a.index === b.index;

export function noteAssemblyPick(pick: AssemblyPick, bar: FaceBarAt): void {
    useAssemblyPicks.setState((s) => ({ picks: [...s.picks.filter((p) => !same(p.entity, pick.entity)), pick], bar }));
}

/** The references of what is picked now, in the order it was picked. */
export function preselected(): AssemblyPick[] {
    const { picked, workspace } = useStudio.getState();
    return workspace === 'assembly' ? useAssemblyPicks.getState().picks.filter((p) => picked.some((q) => same(p.entity, q))) : [];
}
