// A mesh repeated at several places: what a pattern's first copy does, shown at every copy (change.ts).

import type { MeshData } from './kernel.js';

/**
 * `mesh` once for each of `placements` (3 x 4 matrices, row by row: a turn and a shift, no scaling), as one mesh.
 * Face and edge numbers go on from copy to copy.
 */
export function repeatMesh(mesh: MeshData, placements: number[][]): MeshData {
    const n = placements.length;
    const { positions: P, normals: N, indices: I, edges: E, triFace: F, segEdge: S } = mesh;
    const out: MeshData = {
        positions: new Float32Array(P.length * n), normals: new Float32Array(N.length * n), indices: new Uint32Array(I.length * n),
        edges: new Float32Array(E.length * n), triFace: new Uint32Array(F.length * n), segEdge: new Uint32Array(S.length * n),
    };
    const faces = F.reduce((most, f) => Math.max(most, f + 1), 0);
    const edges = S.reduce((most, e) => Math.max(most, e + 1), 0);
    const points = (from: Float32Array, to: Float32Array, at: number, m: number[], shift: 0 | 1): void => {
        for (let i = 0; i < from.length; i += 3) {
            const [x, y, z] = [from[i], from[i + 1], from[i + 2]];
            to[at + i] = m[0] * x + m[1] * y + m[2] * z + shift * m[3];
            to[at + i + 1] = m[4] * x + m[5] * y + m[6] * z + shift * m[7];
            to[at + i + 2] = m[8] * x + m[9] * y + m[10] * z + shift * m[11];
        }
    };
    placements.forEach((m, k) => {
        points(P, out.positions, P.length * k, m, 1);
        points(N, out.normals, N.length * k, m, 0);
        points(E, out.edges, E.length * k, m, 1);
        const base = (P.length / 3) * k;
        for (let i = 0; i < I.length; i++) {
            out.indices[I.length * k + i] = I[i] + base;
        }
        for (let i = 0; i < F.length; i++) {
            out.triFace[F.length * k + i] = F[i] + faces * k;
        }
        for (let i = 0; i < S.length; i++) {
            out.segEdge[S.length * k + i] = S[i] + edges * k;
        }
    });
    return out;
}
