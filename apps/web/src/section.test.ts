import { describe, expect, it } from 'vitest';
import { clippingPlane, keptBySection, sectionPlane, SECTION_PLANES, setSection, type SectionPlaneSpec } from './section';
import { sectionPlanes } from './sectionTool';

const plane = (patch: Partial<SectionPlaneSpec>): SectionPlaneSpec => ({ base: 'front', offset: 0, rotateX: 0, rotateY: 0, reverse: false, ...patch });

describe('section planes', () => {
    it('removes what lies in front of the Front plane, moved by the offset', () => {
        const clip = [clippingPlane(plane({ offset: 10 }))];
        expect(keptBySection(clip, [0, 0, 5])).toBe(true);
        expect(keptBySection(clip, [0, 0, 15])).toBe(false);
        const reversed = [clippingPlane(plane({ offset: 10, reverse: true }))];
        expect(keptBySection(reversed, [0, 0, 5])).toBe(false);
        expect(keptBySection(reversed, [0, 0, 15])).toBe(true);
    });

    it('turns the plane about its own axes', () => {
        // The Top plane turned 90° about its X axis faces along Z.
        const { normal } = sectionPlane(plane({ base: 'top', rotateX: 90 }));
        expect(Math.abs(normal[2])).toBeCloseTo(1, 6);
        expect(normal[1]).toBeCloseTo(0, 6);
    });

    it('starts from a picked face', () => {
        const clip = [clippingPlane(plane({ base: 'face', face: { point: [0, 20, 0], normal: [0, 1, 0] }, offset: -5 }))];
        expect(keptBySection(clip, [0, 14, 0])).toBe(true);
        expect(keptBySection(clip, [0, 16, 0])).toBe(false);
    });

    it('with two planes removes only the corner beyond both', () => {
        const clip = [clippingPlane(plane({})), clippingPlane(plane({ base: 'right' }))];
        expect(keptBySection(clip, [5, 0, 5])).toBe(false);
        expect(keptBySection(clip, [-5, 0, 5])).toBe(true);
        expect(keptBySection(clip, [5, 0, -5])).toBe(true);
    });

    it('fills the shared planes while on, and empties them when off', () => {
        setSection({ active: true, planes: [plane({}), plane({ base: 'top' })] });
        expect(SECTION_PLANES).toHaveLength(2);
        setSection({ active: false });
        expect(SECTION_PLANES).toHaveLength(0);
    });

    it('reads the form: planes in order, a face plane only once a face is picked', () => {
        const values = { base0: 'top', offset0: '4', on1: true, base1: 'face', on2: true, base2: 'right', reverse2: true };
        expect(sectionPlanes(values, [null, null, null]).map((p) => p.base)).toEqual(['top', 'right']);
        const withFace = sectionPlanes(values, [null, { point: [0, 0, 0], normal: [1, 0, 0] }, null]);
        expect(withFace.map((p) => p.base)).toEqual(['top', 'face', 'right']);
        expect(withFace[0].offset).toBe(4);
        expect(withFace[2].reverse).toBe(true);
        // Section 3 is only on when section 2 is.
        expect(sectionPlanes({ ...values, on1: false }, [null, null, null]).map((p) => p.base)).toEqual(['top']);
    });
});
