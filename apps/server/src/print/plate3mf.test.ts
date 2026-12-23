import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { plate3mf } from './plate3mf.js';

/** A binary STL of one triangle given twice over (shared corners). */
function stl(): Uint8Array {
    const buffer = Buffer.alloc(84 + 2 * 50);
    buffer.writeUInt32LE(2, 80);
    const tris = [[0, 0, 0, 10, 0, 0, 0, 10, 0], [10, 0, 0, 10, 10, 0, 0, 10, 0]];
    tris.forEach((t, k) => t.forEach((v, i) => buffer.writeFloatLE(v, 84 + k * 50 + 12 + i * 4)));
    return buffer;
}

describe('plate 3MF', () => {
    it('holds one object per part with its corners shared, and a build item per copy where it stands', () => {
        const at = (x: number, y: number) => [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, 0];
        const quarter = [0, 1, 0, -1, 0, 0, 0, 0, 1, 200.5, 1e-12, -1e-17];
        const files = unzipSync(plate3mf([{ name: 'A & B', stl: stl(), transforms: [at(10, 20), at(30, 20), quarter] }, { name: 'C', stl: stl(), transforms: [at(0.0001, 5)] }]));
        expect(Object.keys(files).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
        const model = strFromU8(files['3D/3dmodel.model']);
        expect(model).toContain('<object id="1" name="A &amp; B" type="model">');
        expect(model.match(/<vertex /g)).toHaveLength(8);
        expect(model.match(/<triangle /g)).toHaveLength(4);
        expect(model).toContain('<triangle v1="1" v2="3" v3="2"/>');
        expect(model).toContain('<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 10 20 0"/><item objectid="1" transform="1 0 0 0 1 0 0 0 1 30 20 0"/>'
            + '<item objectid="1" transform="0 1 0 -1 0 0 0 0 1 200.5 0 0"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0.0001 5 0"/></build>');
    });
});
