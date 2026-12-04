// 3MF export (3D Manufacturing Format, core specification): one mesh object per part, named and coloured, placed by a
// build item for each copy as it sits in the assembly (or each part once in its own frame). Millimetres, Z up, as the
// STL export. A zip of the model XML, its content types and the package relationship.

import { zipSync, strToU8 } from 'fflate';
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import type { Project } from '@jarvis/core';
import { buildGeometry, instanceTransforms } from '@jarvis/core/geometry';
import type { MeshFor } from '../exportStl.js';

const Y_UP_TO_Z_UP = new Matrix4().makeRotationX(Math.PI / 2);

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
const n = (v: number) => (Math.abs(v) < 1e-9 ? '0' : String(Number(v.toFixed(5))));

/** "#rrggbb" as 3MF's "#RRGGBBFF". */
function colour(hex: string): string {
    return /^#[0-9a-f]{6}$/i.test(hex) ? `${hex.toUpperCase()}FF` : '#CCCCCCFF';
}

/** A 3MF transform: the 3 x 4 matrix, column by column without the last row. */
function transform(m: Matrix4): string {
    const e = m.elements;
    return [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14]].map(n).join(' ');
}

export interface ThreeMFOptions {
    /** Each part once, in its own coordinates. */
    ownFrame?: boolean;
}

/** The 3MF package of these parts (default: all), with the kernel's meshes where `meshFor` has them. */
export function exportThreeMF(project: Project, meshFor: MeshFor, partIds?: string[], options: ThreeMFOptions = {}): Uint8Array {
    const wanted = partIds ? new Set(partIds) : null;
    const parts = project.parts.filter((p) => !wanted || wanted.has(p.id));
    if (parts.length === 0) {
        throw new Error(`Nothing to export: ${partIds ? 'none of the requested parts exist in the project' : 'the project has no parts'}`);
    }
    const materials: string[] = [];
    const objects: string[] = [];
    const items: string[] = [];
    parts.forEach((part, k) => {
        const id = k + 2;
        materials.push(`<base name="${escape(part.name)}" displaycolor="${colour(part.material.color)}"/>`);
        const mesh = meshFor(part);
        const geometry = mesh ? null : buildGeometry(part.shape);
        const positions = mesh ? mesh.positions : geometry!.getAttribute('position').array;
        const index = mesh ? mesh.indices : geometry!.getIndex()?.array ?? null;
        const count = index ? index.length : positions.length / 3;
        // The mesh in the part's frame, turned Z up; each copy's placement goes on its build item.
        const v = new Vector3();
        const vertices: string[] = [];
        for (let i = 0; i < positions.length; i += 3) {
            v.set(positions[i], positions[i + 1], positions[i + 2]);
            vertices.push(`<vertex x="${n(v.x)}" y="${n(v.y)}" z="${n(v.z)}"/>`);
        }
        const triangles: string[] = [];
        for (let i = 0; i + 2 < count; i += 3) {
            const [a, b, c] = index ? [index[i], index[i + 1], index[i + 2]] : [i, i + 1, i + 2];
            if (a !== b && b !== c && a !== c) {
                triangles.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
            }
        }
        geometry?.dispose();
        objects.push(`<object id="${id}" name="${escape(part.name)}" type="model" pid="1" pindex="${k}"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object>`);
        const [rx, ry, rz] = part.rotation.map((d) => MathUtils.degToRad(d));
        const local = options.ownFrame ? new Matrix4() : new Matrix4().compose(new Vector3(...part.position),
            new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ')), new Vector3(1, 1, 1));
        for (const instance of options.ownFrame ? [new Matrix4()] : instanceTransforms(part)) {
            items.push(`<item objectid="${id}" transform="${transform(Y_UP_TO_Z_UP.clone().multiply(instance).multiply(local))}"/>`);
        }
    });
    const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-GB" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${escape(project.name)}</metadata>
<metadata name="Application">Jarvis Studio</metadata>
<resources>
<basematerials id="1">${materials.join('')}</basematerials>
${objects.join('\n')}
</resources>
<build>${items.join('')}</build>
</model>
`;
    return zipSync({
        '[Content_Types].xml': strToU8(CONTENT_TYPES),
        '_rels/.rels': strToU8(RELS),
        '3D/3dmodel.model': strToU8(model),
    }, { level: 6 });
}
