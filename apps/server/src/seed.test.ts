import { describe, expect, it, vi } from 'vitest';

const { starterProject } = await vi.importActual<typeof import('./seed.js')>('./seed.js');

describe('starterProject', () => {
    it('is the skateboard example, whole', () => {
        const project = starterProject();
        expect(project.name).toBe('Skateboard');
        expect(project.parts).toHaveLength(25);
        expect(project.jarvisFile).toBeUndefined();
    });

    it('is an empty project when the example cannot be read', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(starterProject('/no/such/file.jarvis')).toMatchObject({ name: 'Untitled', parts: [] });
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });
});
