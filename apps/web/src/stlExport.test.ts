import { describe, expect, it } from 'vitest';
import { DEFAULT_VIEW, type Part, type Project } from '@jarvis/core';
import { stlExport, type StlChoice } from './stlExport';

const part = (id: string, name: string): Part => ({
    id, name, shape: { kind: 'box', size: [10, 10, 10], radius: 0 }, position: [0, 0, 0], rotation: [0, 0, 0],
    material: { color: '#cccccc', metalness: 0, roughness: 0.5 },
});
const all: Project = { name: 'Test', parts: [part('a', 'Base'), part('b', 'Lid'), part('c', 'Hidden one')], view: { ...DEFAULT_VIEW, hidden: ['c'] } };
const shown: Project = { ...all, parts: all.parts.filter((p) => p.id !== 'c') };
const state = (s: Partial<StlChoice>): StlChoice => ({ workspace: 'assembly', activePart: null, selected: null, project: shown, history: all, ...s });

describe('File > Export STL', () => {
    it('exports the part open in the part workspace, in its own coordinates', () => {
        expect(stlExport(state({ workspace: 'part', activePart: 'b', selected: 'a' }))).toEqual({ args: { partIds: ['b'], ownFrame: true }, what: 'Lid' });
    });

    it('exports the part selected in the assembly, as placed', () => {
        expect(stlExport(state({ selected: 'a' }))).toEqual({ args: { partIds: ['a'] }, what: 'Base' });
    });

    it('exports every part shown when none is selected, leaving hidden ones out', () => {
        expect(stlExport(state({}))).toEqual({ args: { partIds: ['a', 'b'] }, what: '2 parts shown' });
    });
});
