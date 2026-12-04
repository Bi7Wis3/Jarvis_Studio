// Draft-quality hidden lines for drawing views (SolidWorks' "Draft quality" HLR): the model's triangle mesh is drawn
// into a depth buffer, and its edges are kept where faces meet (sharp, or smooth where their normals agree) and where
// a face turns from facing the viewer to facing away (silhouettes); each edge is split into visible and hidden runs
// by testing points along it against the buffer. Far faster than exact HLR on swept, threaded and spline faces, at
// the cost of edges drawn as polylines. Kernel only.

import type { AnyShape } from 'replicad';
import type { Vec3 } from '@jarvis/core';
import type { ViewFrame } from '@jarvis/core/drawing';
import type { GeoEdge } from '@jarvis/core/drawingCompose';

type P2 = [number, number];

interface Mesh {
    vertices: ArrayLike<number>;
    normals: ArrayLike<number>;
    triangles: ArrayLike<number>;
    faceGroups: { start: number; count: number; faceId: number }[];
}

/**
 * Whether exact hidden-line removal would be slow on a model: it is on helical faces (threads, springs, coils),
 * whose spline edges run many times the model's size, and on spline faces with very many control points.
 */
export function exactHlrIsSlow(shape: AnyShape): boolean {
    const b = (shape as unknown as { boundingBox: { bounds: [Vec3, Vec3] } }).boundingBox.bounds;
    const size = Math.max(1e-3, Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]));
    for (const edge of (shape as unknown as { edges: { geomType: string; length: number }[] }).edges) {
        if ((edge.geomType === 'BSPLINE_CURVE' || edge.geomType === 'BEZIER_CURVE') && edge.length > size * 3) {
            return true;
        }
    }
    let poles = 0;
    for (const face of (shape as unknown as { faces: { geomType: string; _geomAdaptor: () => SurfaceAdaptor }[] }).faces) {
        if (face.geomType === 'BSPLINE_SURFACE' || face.geomType === 'BEZIER_SURFACE') {
            const a = face._geomAdaptor();
            try {
                poles += a.NbUPoles() * a.NbVPoles();
            } finally {
                a.delete();
            }
        }
    }
    return poles > 20000;
}

interface SurfaceAdaptor { NbUPoles(): number; NbVPoles(): number; delete(): void }

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function draftHiddenLines(model: AnyShape, frame: ViewFrame): GeoEdge[] {
    const size = (() => {
        const b = (model as unknown as { boundingBox: { bounds: [Vec3, Vec3] } }).boundingBox.bounds;
        return Math.max(1e-3, Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]));
    })();
    const mesh = (model as unknown as { mesh: (o: { tolerance: number; angularTolerance: number }) => Mesh })
        .mesh({ tolerance: size * 0.0008, angularTolerance: 0.12 });
    const V = mesh.vertices;
    const N = mesh.normals;
    const T = mesh.triangles;
    const nv = V.length / 3;
    // View coordinates: u, v on the sheet, w towards the viewer.
    const u = new Float64Array(nv);
    const v = new Float64Array(nv);
    const w = new Float64Array(nv);
    for (let i = 0; i < nv; i++) {
        const x = V[3 * i];
        const y = V[3 * i + 1];
        const z = V[3 * i + 2];
        u[i] = x * frame.x[0] + y * frame.x[1] + z * frame.x[2];
        v[i] = x * frame.y[0] + y * frame.y[1] + z * frame.y[2];
        w[i] = x * frame.d[0] + y * frame.d[1] + z * frame.d[2];
    }
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (let i = 0; i < nv; i++) {
        u0 = Math.min(u0, u[i]); u1 = Math.max(u1, u[i]);
        v0 = Math.min(v0, v[i]); v1 = Math.max(v1, v[i]);
    }
    if (!Number.isFinite(u0)) {
        return [];
    }

    // Depth buffer: about 1600 cells along the longer side.
    const cell = Math.max(u1 - u0, v1 - v0, 1e-6) / 1600;
    const W = Math.ceil((u1 - u0) / cell) + 3;
    const H = Math.ceil((v1 - v0) / cell) + 3;
    const depth = new Float32Array(W * H).fill(-Infinity);
    const cx = (x: number) => (x - u0) / cell + 1;
    const cy = (y: number) => (y - v0) / cell + 1;
    const nt = T.length / 3;
    for (let t = 0; t < nt; t++) {
        const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
        const ax = cx(u[a]), ay = cy(v[a]), bx = cx(u[b]), by = cy(v[b]), qx = cx(u[c]), qy = cy(v[c]);
        const area = (bx - ax) * (qy - ay) - (qx - ax) * (by - ay);
        if (Math.abs(area) < 1e-12) continue;
        const minX = Math.max(0, Math.floor(Math.min(ax, bx, qx)));
        const maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, qx)));
        const minY = Math.max(0, Math.floor(Math.min(ay, by, qy)));
        const maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, qy)));
        for (let py = minY; py <= maxY; py++) {
            for (let px = minX; px <= maxX; px++) {
                const l1 = ((bx - px) * (qy - py) - (qx - px) * (by - py)) / area;
                const l2 = ((qx - px) * (ay - py) - (ax - px) * (qy - py)) / area;
                const l3 = 1 - l1 - l2;
                if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
                const d = l1 * w[a] + l2 * w[b] + l3 * w[c];
                const k = py * W + px;
                if (d > depth[k]) depth[k] = d;
            }
        }
    }
    // A point is hidden when something lies in front of it over its whole neighbourhood (so edges on silhouettes,
    // where the surface beside them is steep, stay visible).
    const eps = cell * 2 + size * 2e-5;
    const visibleAt = (x: number, y: number, d: number): boolean => {
        const px = Math.round(cx(x));
        const py = Math.round(cy(y));
        let nearest = Infinity;
        for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
                const X = px + i, Y = py + j;
                const z = X >= 0 && Y >= 0 && X < W && Y < H ? depth[Y * W + X] : -Infinity;
                if (z < nearest) nearest = z;
            }
        }
        return d >= nearest - eps;
    };

    // Mesh edges keyed by their end positions (faces share their boundary's points, not their vertices).
    const q = size * 1e-7;
    const posKey = (i: number) => `${Math.round(V[3 * i] / q)},${Math.round(V[3 * i + 1] / q)},${Math.round(V[3 * i + 2] / q)}`;
    const keys: string[] = new Array(nv);
    for (let i = 0; i < nv; i++) keys[i] = posKey(i);
    const faceOf = new Int32Array(nt);
    for (const g of mesh.faceGroups) {
        for (let t = g.start / 3; t < (g.start + g.count) / 3; t++) faceOf[t] = g.faceId;
    }
    interface Side { tri: number; a: number; b: number }
    const sides = new Map<string, Side[]>();
    for (let t = 0; t < nt; t++) {
        for (let e = 0; e < 3; e++) {
            const a = T[3 * t + e];
            const b = T[3 * t + ((e + 1) % 3)];
            const ka = keys[a], kb = keys[b];
            if (ka === kb) continue;
            const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
            const list = sides.get(key);
            if (list) list.push({ tri: t, a, b });
            else sides.set(key, [{ tri: t, a, b }]);
        }
    }
    /** The cosine between a triangle's normal and the direction to the viewer (its winding gives the normal). */
    const facing = (t: number): number => {
        const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
        const e1: Vec3 = [V[3 * b] - V[3 * a], V[3 * b + 1] - V[3 * a + 1], V[3 * b + 2] - V[3 * a + 2]];
        const e2: Vec3 = [V[3 * c] - V[3 * a], V[3 * c + 1] - V[3 * a + 1], V[3 * c + 2] - V[3 * a + 2]];
        const n: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const l = Math.hypot(n[0], n[1], n[2]);
        return l < 1e-30 ? 0 : (n[0] * frame.d[0] + n[1] * frame.d[1] + n[2] * frame.d[2]) / l;
    };
    const sameNormal = (i: number, j: number) => N[3 * i] * N[3 * j] + N[3 * i + 1] * N[3 * j + 1] + N[3 * i + 2] * N[3 * j + 2] > 0.9995;

    const segments: { a: number; b: number; cls: GeoEdge['cls'] }[] = [];
    for (const list of sides.values()) {
        const s0 = list[0];
        if (list.length === 1) {
            segments.push({ a: s0.a, b: s0.b, cls: 'sharp' });
            continue;
        }
        const faces = new Set(list.map((s) => faceOf[s.tri]));
        if (faces.size > 1) {
            // A boundary between faces: smooth when the faces' normals agree at both ends.
            const s1 = list.find((s) => faceOf[s.tri] !== faceOf[s0.tri])!;
            const [p1, p2] = keys[s1.a] === keys[s0.a] ? [s1.a, s1.b] : [s1.b, s1.a];
            const smooth = sameNormal(s0.a, p1) && sameNormal(s0.b, p2);
            segments.push({ a: s0.a, b: s0.b, cls: smooth ? 'smooth' : 'sharp' });
            continue;
        }
        // Inside a face: a silhouette where the face turns away from the viewer (faces seen edge on have none).
        const f0 = facing(s0.tri);
        if (Math.abs(f0) > 1e-4 && list.some((s) => { const f = facing(s.tri); return Math.abs(f) > 1e-4 && Math.sign(f) !== Math.sign(f0); })) {
            segments.push({ a: s0.a, b: s0.b, cls: 'outline' });
        }
    }

    // Split each segment into visible and hidden runs.
    type Piece = { a: P2; b: P2; vis: boolean; cls: GeoEdge['cls'] };
    const pieces: Piece[] = [];
    for (const s of segments) {
        const ua = u[s.a], va = v[s.a], wa = w[s.a];
        const ub = u[s.b], vb = v[s.b], wb = w[s.b];
        const len = Math.hypot(ub - ua, vb - va);
        if (len < cell * 1e-3) continue;
        const n = Math.max(2, Math.min(400, Math.ceil(len / cell)));
        const vis: boolean[] = [];
        for (let i = 0; i <= n; i++) {
            const t = i / n;
            vis.push(visibleAt(ua + (ub - ua) * t, va + (vb - va) * t, wa + (wb - wa) * t));
        }
        // Runs of one or two samples are the buffer's noise, not a real change of visibility.
        for (let i = 0; i <= n;) {
            let j = i;
            while (j + 1 <= n && vis[j + 1] === vis[i]) j++;
            if (j - i < 2 && i > 0 && j < n && vis[i - 1] === vis[j + 1]) {
                for (let k = i; k <= j; k++) vis[k] = vis[i - 1];
            }
            i = j + 1;
        }
        let start = 0;
        for (let i = 1; i <= n + 1; i++) {
            if (i <= n && vis[i] === vis[start]) continue;
            // A run from sample `start` to `i - 1`, its ends half a step into its neighbours.
            const t0 = start === 0 ? 0 : (start - 0.5) / n;
            const t1 = i > n ? 1 : (i - 0.5) / n;
            pieces.push({ a: [ua + (ub - ua) * t0, va + (vb - va) * t0], b: [ua + (ub - ua) * t1, va + (vb - va) * t1], vis: vis[start], cls: s.cls });
            start = i;
        }
    }
    return chainPieces(pieces, cell * 0.01);
}

/** Joins pieces of the same kind end to end into polylines, breaking at corners; straight runs become lines. */
function chainPieces(pieces: { a: P2; b: P2; vis: boolean; cls: GeoEdge['cls'] }[], tol: number): GeoEdge[] {
    const out: GeoEdge[] = [];
    const groups = new Map<string, { a: P2; b: P2 }[]>();
    // Parts behind one another (copies, mirrored halves) give the same pieces: keep one, and none hidden under a
    // visible one.
    const pk = (p: { a: P2; b: P2 }) => {
        const ka = `${Math.round(p.a[0] / tol)},${Math.round(p.a[1] / tol)}`;
        const kb = `${Math.round(p.b[0] / tol)},${Math.round(p.b[1] / tol)}`;
        return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    };
    const shown = new Set(pieces.filter((p) => p.vis).map(pk));
    const taken = new Set<string>();
    pieces = pieces.filter((p) => {
        const key = pk(p);
        if (!p.vis && shown.has(key)) return false;
        const full = `${p.vis}|${p.cls}|${key}`;
        if (taken.has(full)) return false;
        taken.add(full);
        return true;
    });
    for (const p of pieces) {
        const key = `${p.vis}|${p.cls}`;
        const g = groups.get(key);
        if (g) g.push(p);
        else groups.set(key, [p]);
    }
    const k = (p: P2) => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
    for (const [key, list] of groups) {
        const [visText, cls] = key.split('|') as [string, GeoEdge['cls']];
        const vis = visText === 'true';
        const at = new Map<string, number[]>();
        list.forEach((s, i) => {
            for (const p of [s.a, s.b]) {
                const kk = k(p);
                const l = at.get(kk);
                if (l) l.push(i);
                else at.set(kk, [i]);
            }
        });
        const used = new Uint8Array(list.length);
        const dir = (a: P2, b: P2): P2 => {
            const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        };
        // From the end `p` of a chain heading `d`, the next unused piece that carries on without a sharp turn.
        const next = (p: P2, d: P2): P2[] | null => {
            const ends = at.get(k(p));
            if (!ends || ends.length > 2) return null;
            for (const i of ends) {
                if (used[i]) continue;
                const s = list[i];
                const [a, b] = k(s.a) === k(p) ? [s.a, s.b] : [s.b, s.a];
                const e = dir(a, b);
                if (d[0] * e[0] + d[1] * e[1] < 0.82) return null;
                used[i] = 1;
                return [a, b];
            }
            return null;
        };
        for (let i = 0; i < list.length; i++) {
            if (used[i]) continue;
            used[i] = 1;
            let pts: P2[] = [list[i].a, list[i].b];
            for (let grow = next(pts[pts.length - 1], dir(pts[pts.length - 2], pts[pts.length - 1])); grow; grow = next(pts[pts.length - 1], dir(pts[pts.length - 2], pts[pts.length - 1]))) {
                pts.push(grow[1]);
            }
            for (let grow = next(pts[0], dir(pts[1], pts[0])); grow; grow = next(pts[0], dir(pts[1], pts[0]))) {
                pts.unshift(grow[1]);
            }
            pts = straighten(pts, tol * 20);
            const shape = pts.length === 2
                ? { t: 'line' as const, a: [r6(pts[0][0]), r6(pts[0][1])] as P2, b: [r6(pts[1][0]), r6(pts[1][1])] as P2 }
                : { t: 'poly' as const, pts: pts.map((p) => [r6(p[0]), r6(p[1])] as P2) };
            out.push({ vis, cls, s: shape });
        }
    }
    return out;
}

/** Drops points that lie on the line through their neighbours. */
function straighten(pts: P2[], tol: number): P2[] {
    if (pts.length <= 2) return pts;
    const out: P2[] = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
        const a = out[out.length - 1];
        const b = pts[i];
        const c = pts[i + 1];
        const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const off = l < 1e-12 ? 0 : Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l;
        if (off > tol) out.push(b);
    }
    out.push(pts[pts.length - 1]);
    return out;
}
