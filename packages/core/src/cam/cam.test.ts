import { describe, expect, it } from 'vitest';
import { duplicateNumbers, millOutline, newTool, num, readHsmlib, toolProblem, TOOL_TYPES, insertOutline, rpmForSurfaceSpeed, surfaceSpeed } from './index';

const LIBRARY = `<?xml version="1.0" encoding="utf-8"?>
<!-- sample -->
<tool-library xmlns="http://www.hsmworks.com/xml/2004/cnc/tool-library" version="1.0">
 <tool type="flat end mill" unit="millimeters" guid="{aaaa}">
  <description>4mm &amp; flat</description>
  <nc number="2" length-offset="2" manual-tool-change="0" break-control="1"/>
  <body diameter="4" flute-length="14" shoulder-length="30" shaft-diameter="4" body-length="36.5" overall-length="63" number-of-flutes="3"/>
  <holder description="Blank" vendor="Me"><section diameter="31.6" length="0"/><section diameter="33.6" length="1"/></holder>
  <motion spindle-rpm="23999.9" clockwise="yes" feed-mode="per-minute" cutting-feedrate="960"/>
 </tool>
 <tool type="turning general" unit="millimeters">
  <description>Neutral</description>
  <nc number="2" compensation-offset="2" manual-tool-change="1"/>
  <insert shape="T" diameter="5.57143" corner-radius="0.2" internal-thread="no"/>
  <turning-holder style="A" hand="N" shank-width="10" overall-length="67" head-length="12" cutting-width="10"/>
 </tool>
 <holder unit="millimeters" guid="{bbbb}"><description>HSK</description><holder><section diameter="30" length="0"/></holder></holder>
</tool-library>`;

describe('tool libraries', () => {
    let n = 0;
    const read = readHsmlib(LIBRARY, () => `new-${++n}`);
    const [mill, turn] = read.tools;

    it('reads tools and holders without losing values', () => {
        expect(read.tools.length).toBe(2);
        expect(mill).toMatchObject({ id: 'aaaa', description: '4mm & flat', type: 'flat end mill' });
        expect(mill.motion).toMatchObject({ 'spindle-rpm': 23999.9, clockwise: true, 'feed-mode': 'per-minute' });
        expect(mill.nc).toMatchObject({ number: 2, 'manual-tool-change': false, 'break-control': true });
        expect(mill.holder?.sections).toEqual([{ diameter: 31.6, length: 0 }, { diameter: 33.6, length: 1 }]);
        expect(turn.id).toBe('new-1');
        expect(turn.insert).toMatchObject({ shape: 'T', diameter: 5.57143, 'internal-thread': false });
        expect(read.holders).toMatchObject([{ id: 'bbbb', description: 'HSK', sections: [{ diameter: 30, length: 0 }] }]);
    });

    it('refuses other files', () => {
        expect(() => readHsmlib('<svg/>', () => 'x')).toThrow(/tool library/);
        expect(() => readHsmlib('<tool-library><tool>', () => 'x')).toThrow(/XML/);
        expect(() => readHsmlib('not xml < at all', () => 'x')).toThrow(/XML/);
    });

    it('numbers clash only within milling or within turning', () => {
        expect(duplicateNumbers(read.tools).size).toBe(0);
        expect(duplicateNumbers([mill, { ...mill, id: 'c' }, turn])).toEqual(new Set(['aaaa', 'c']));
    });

    it('draws the tool from its numbers', () => {
        const o = millOutline(mill);
        expect(o.cutter).toEqual([[0, 0], [2, 0], [2, 14], [0, 14]]);
        expect(o.height).toBeCloseTo(37.5, 6);
        expect(o.radius).toBeCloseTo(16.8, 6);
        const drill = newTool('drill', 'd', 1);
        expect(millOutline(drill).cutter[2][1]).toBeCloseTo(3 / Math.tan(59 * Math.PI / 180), 6);
        const ball = millOutline(newTool('ball end mill', 'b', 1)).cutter;
        expect(ball[0][1]).toBeCloseTo(0, 9);
    });

    it('keeps the insert around its inscribed circle', () => {
        for (const shape of ['C', 'D', 'V', 'S', 'T']) {
            const t = newTool('turning general', 't', 1);
            t.insert = { shape, diameter: 10, 'corner-radius': 0 };
            const p = insertOutline(t);
            // Distance from the circle's centre to every side is its radius.
            const cx = p.reduce((s, q) => s + q[0], 0) / p.length;
            const cy = p.reduce((s, q) => s + q[1], 0) / p.length;
            p.forEach((a, i) => {
                const b = p[(i + 1) % p.length];
                const dist = Math.abs((b[0] - a[0]) * (a[1] - cy) - (a[0] - cx) * (b[1] - a[1])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
                expect(dist, shape).toBeCloseTo(5, 6);
            });
        }
    });

    it('makes a valid new tool of every type', () => {
        for (const type of TOOL_TYPES) {
            expect(toolProblem(newTool(type, 'x', 3)), type).toBeNull();
        }
        const bad = newTool('flat end mill', 'x', 1);
        bad.body.diameter = 0;
        expect(toolProblem(bad)).toMatch(/diameter/);
        expect(num(bad.nc, 'number')).toBe(1);
    });

    it('links surface speed and spindle speed', () => {
        expect(rpmForSurfaceSpeed(6, surfaceSpeed(6, 12000, 'millimeters'), 'millimeters')).toBeCloseTo(12000, 6);
    });
});
