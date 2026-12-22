// Sliced layers as one binary block for the wire (GET /api/print/layers): typed arrays one after another, so a preview
// of millions of points crosses as bytes rather than JSON. The web can draw straight from the arrays
// (`readPackedLayers`) or turn them back into layers (`unpackLayers`). Byte order is the machine's (little-endian).

import type { GcodeLayer } from './gcode';

const MAGIC = 0x4c50524a;
const VERSION = 1;
const HEADER_WORDS = 6;

export interface PackedLayers {
    /** Feature type names; `pathType` holds indexes into it. */
    types: string[];
    /** Per layer: its top and its height. */
    z: Float32Array;
    height: Float32Array;
    /** Per layer, the index of its first path; one more entry at the end (the path count). */
    layerPaths: Uint32Array;
    pathType: Uint8Array;
    pathWidth: Float32Array;
    /** Per path, the index of its first point; one more entry at the end (the point count). */
    pathPoints: Uint32Array;
    /** x, y of every point, path after path. */
    points: Float32Array;
}

const pad4 = (n: number): number => (n + 3) & ~3;

export function packLayers(layers: GcodeLayer[]): Uint8Array {
    const types: string[] = [];
    const typeIndex = new Map<string, number>();
    let pathCount = 0;
    let pointCount = 0;
    for (const layer of layers) {
        for (const path of layer.paths) {
            if (!typeIndex.has(path.type)) {
                if (types.length === 255) {
                    throw new Error('The g-code has too many feature types to pack');
                }
                typeIndex.set(path.type, types.length);
                types.push(path.type);
            }
            pathCount++;
            pointCount += path.points.length / 2;
        }
    }
    const typeBytes = new TextEncoder().encode(JSON.stringify(types));
    const n = layers.length;
    const size = HEADER_WORDS * 4 + pad4(typeBytes.length) + 4 * (n + n + (n + 1) + pathCount + (pathCount + 1) + 2 * pointCount) + pathCount;
    const buffer = new ArrayBuffer(size);
    const header = new Uint32Array(buffer, 0, HEADER_WORDS);
    header.set([MAGIC, VERSION, n, pathCount, pointCount, typeBytes.length]);
    let at = HEADER_WORDS * 4;
    new Uint8Array(buffer, at, typeBytes.length).set(typeBytes);
    at += pad4(typeBytes.length);
    const take = <T>(make: (offset: number, length: number) => T, length: number, bytes: number): T => {
        const view = make(at, length);
        at += length * bytes;
        return view;
    };
    const z = take((o, l) => new Float32Array(buffer, o, l), n, 4);
    const height = take((o, l) => new Float32Array(buffer, o, l), n, 4);
    const layerPaths = take((o, l) => new Uint32Array(buffer, o, l), n + 1, 4);
    const pathWidth = take((o, l) => new Float32Array(buffer, o, l), pathCount, 4);
    const pathPoints = take((o, l) => new Uint32Array(buffer, o, l), pathCount + 1, 4);
    const points = take((o, l) => new Float32Array(buffer, o, l), 2 * pointCount, 4);
    const pathType = take((o, l) => new Uint8Array(buffer, o, l), pathCount, 1);
    let p = 0;
    let q = 0;
    layers.forEach((layer, i) => {
        z[i] = layer.z;
        height[i] = layer.height;
        layerPaths[i] = p;
        for (const path of layer.paths) {
            pathType[p] = typeIndex.get(path.type)!;
            pathWidth[p] = path.width;
            pathPoints[p] = q;
            points.set(path.points, 2 * q);
            q += path.points.length / 2;
            p++;
        }
    });
    layerPaths[n] = p;
    pathPoints[pathCount] = q;
    return new Uint8Array(buffer);
}

/** Views into a packed block (no copying, unless the block does not start on a 4-byte boundary). */
export function readPackedLayers(data: ArrayBuffer | Uint8Array): PackedLayers {
    let bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.byteOffset % 4) {
        bytes = bytes.slice();
    }
    const buffer = bytes.buffer;
    const base = bytes.byteOffset;
    if (bytes.byteLength < HEADER_WORDS * 4) {
        throw new Error('The layer data is cut short');
    }
    const [magic, version, n, pathCount, pointCount, typeLength] = new Uint32Array(buffer, base, HEADER_WORDS);
    if (magic !== MAGIC || version !== VERSION) {
        throw new Error('The layer data is not in a form this version reads');
    }
    let at = base + HEADER_WORDS * 4;
    const types = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, at, typeLength))) as string[];
    at += pad4(typeLength);
    const expected = at - base + 4 * (n + n + (n + 1) + pathCount + (pathCount + 1) + 2 * pointCount) + pathCount;
    if (bytes.byteLength < expected) {
        throw new Error('The layer data is cut short');
    }
    const take = <T>(make: (offset: number, length: number) => T, length: number, size: number): T => {
        const view = make(at, length);
        at += length * size;
        return view;
    };
    return {
        types,
        z: take((o, l) => new Float32Array(buffer, o, l), n, 4),
        height: take((o, l) => new Float32Array(buffer, o, l), n, 4),
        layerPaths: take((o, l) => new Uint32Array(buffer, o, l), n + 1, 4),
        pathWidth: take((o, l) => new Float32Array(buffer, o, l), pathCount, 4),
        pathPoints: take((o, l) => new Uint32Array(buffer, o, l), pathCount + 1, 4),
        points: take((o, l) => new Float32Array(buffer, o, l), 2 * pointCount, 4),
        pathType: take((o, l) => new Uint8Array(buffer, o, l), pathCount, 1),
    };
}

/** The layers again, as parsed (values rounded to single precision). */
export function unpackLayers(data: ArrayBuffer | Uint8Array | PackedLayers): GcodeLayer[] {
    const packed = 'types' in data ? data : readPackedLayers(data);
    const { z, height, layerPaths, pathType, pathWidth, pathPoints, points, types } = packed;
    const layers: GcodeLayer[] = [];
    for (let i = 0; i < z.length; i++) {
        const paths = [];
        for (let p = layerPaths[i]; p < layerPaths[i + 1]; p++) {
            paths.push({ type: types[pathType[p]], width: pathWidth[p], points: Array.from(points.subarray(2 * pathPoints[p], 2 * pathPoints[p + 1])) });
        }
        layers.push({ z: z[i], height: height[i], paths });
    }
    return layers;
}
