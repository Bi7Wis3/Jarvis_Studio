// The plate as one 3MF package for the slicer: one object per part (its STL's triangles, mm, Z up), one build item per
// copy. PrusaSlicer slices every object of one 3MF together, where several model files would each be sliced on their
// own into the same output.

import { strToU8, zipSync } from 'fflate';

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface PlateObject {
    name: string;
    /** Binary STL. */
    stl: Uint8Array;
    copies: number;
}

/** The mesh of a binary STL, its shared corners joined. */
function stlMesh(stl: Uint8Array): { vertices: string[]; triangles: string[] } {
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const count = view.getUint32(80, true);
    const index = new Map<string, number>();
    const vertices: string[] = [];
    const triangles: string[] = [];
    const corner = (at: number): number => {
        const key = `${view.getFloat32(at, true)} ${view.getFloat32(at + 4, true)} ${view.getFloat32(at + 8, true)}`;
        let i = index.get(key);
        if (i === undefined) {
            i = vertices.length;
            index.set(key, i);
            const [x, y, z] = key.split(' ');
            vertices.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
        }
        return i;
    };
    for (let t = 0; t < count; t++) {
        const at = 84 + t * 50 + 12;
        const a = corner(at);
        const b = corner(at + 12);
        const c = corner(at + 24);
        if (a !== b && b !== c && a !== c) {
            triangles.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
        }
    }
    return { vertices, triangles };
}

export function plate3mf(objects: PlateObject[]): Uint8Array {
    const resources: string[] = [];
    const items: string[] = [];
    objects.forEach((object, k) => {
        const id = k + 1;
        const { vertices, triangles } = stlMesh(object.stl);
        resources.push(`<object id="${id}" name="${escape(object.name)}" type="model"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object>`);
        for (let i = 0; i < object.copies; i++) {
            items.push(`<item objectid="${id}"/>`);
        }
    });
    const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-GB" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Application">Jarvis Studio</metadata>
<resources>
${resources.join('\n')}
</resources>
<build>${items.join('')}</build>
</model>
`;
    return zipSync({
        '[Content_Types].xml': strToU8(CONTENT_TYPES),
        '_rels/.rels': strToU8(RELS),
        '3D/3dmodel.model': strToU8(model),
    }, { level: 1 });
}
