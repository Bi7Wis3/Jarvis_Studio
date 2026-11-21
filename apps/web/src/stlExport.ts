// What File > Export STL exports, as a part file is saved as STL: in the part workspace the part open there, in its
// own coordinates; in the assembly the selected part, else every part shown (hidden ones are left out), as placed.

import type { Project } from '@jarvis/core';

export interface StlChoice {
    workspace: 'part' | 'assembly';
    activePart: string | null;
    selected: string | null;
    /** The project as shown (hidden parts left out). */
    project: Project | null;
    /** The full project. */
    history: Project | null;
}

/** The export_stl arguments, and what the menu says it exports. */
export function stlExport(s: StlChoice): { args: Record<string, unknown>; what: string } {
    const all = s.history?.parts ?? [];
    const named = (id: string | null) => (id ? all.find((p) => p.id === id) : undefined);
    const open = s.workspace === 'part' ? named(s.activePart) : undefined;
    if (open) {
        return { args: { partIds: [open.id], ownFrame: true }, what: open.name };
    }
    const selected = s.workspace === 'assembly' ? named(s.selected) : undefined;
    if (selected) {
        return { args: { partIds: [selected.id] }, what: selected.name };
    }
    const shown = s.project?.parts ?? [];
    return {
        args: shown.length ? { partIds: shown.map((p) => p.id) } : {},
        what: shown.length === 1 ? shown[0].name : `${shown.length} parts shown`,
    };
}
