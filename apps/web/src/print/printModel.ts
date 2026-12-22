// The pure parts of the Print workspace: the plate and override changes, the numbers of a result as text, and the
// layer preview's line buffers built straight from the packed layers. Kept apart from React and three so they can be
// tested.

import type { PackedLayers, PlateItem, PrintJob, PrintOverrides } from '@jarvis/core/print';

export const MAX_COPIES = 999;

/** A copies count as typed: a whole number from 1 to 999. */
export const clampCopies = (n: number): number => Math.min(MAX_COPIES, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));

/** The plate as shown: the saved one, or in the part workspace with nothing saved, the part being edited. */
export function shownPlate(saved: PrintJob | undefined, job: PrintJob, workspace: string, activePart: string | null, partIds: string[]): PlateItem[] {
    if (!saved && !job.plate.length && workspace === 'part' && activePart && partIds.includes(activePart)) {
        return [{ partId: activePart, copies: 1 }];
    }
    return job.plate;
}

/** The plate with a part ticked on (one copy, or as many as it had) or off; the order follows `order`. */
export function withPart(plate: PlateItem[], partId: string, on: boolean, order: string[]): PlateItem[] {
    const rest = plate.filter((p) => p.partId !== partId);
    if (!on) {
        return rest;
    }
    const next = [...rest, { partId, copies: plate.find((p) => p.partId === partId)?.copies ?? 1 }];
    return next.sort((a, b) => order.indexOf(a.partId) - order.indexOf(b.partId));
}

export function withCopies(plate: PlateItem[], partId: string, copies: number): PlateItem[] {
    return plate.map((p) => (p.partId === partId ? { ...p, copies: clampCopies(copies) } : p));
}

/** Every part on the plate, keeping the copies of those already there. */
export const allOnPlate = (plate: PlateItem[], partIds: string[]): PlateItem[] =>
    partIds.map((partId) => plate.find((p) => p.partId === partId) ?? { partId, copies: 1 });

export type OverrideKey = keyof PrintOverrides;

/** The change to send for one override: its new value, or null to go back to the profile's value. */
export const overrideChange = <K extends OverrideKey>(key: K, value: PrintOverrides[K] | null): { overrides: Partial<Record<OverrideKey, unknown>> } =>
    ({ overrides: { [key]: value === undefined ? null : value } });

/** A number typed in a field ("0,25" too), or null when it is not one. */
export function typedNumber(text: string): number | null {
    const t = text.trim().replace(',', '.');
    const n = Number(t);
    return t && Number.isFinite(n) ? n : null;
}

/** Print time: "2 h 05 min", "12 min", "under 1 min". */
export function formatTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) {
        return '–';
    }
    const minutes = Math.round(seconds / 60);
    if (minutes < 1) {
        return 'under 1 min';
    }
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** Filament length in metres, from millimetres. */
export const formatLength = (mm: number): string => `${(mm / 1000).toFixed(2)} m`;

export const formatWeight = (g: number): string => `${g.toFixed(g < 10 ? 1 : 0)} g`;

export const formatCost = (cost: number): string => cost.toFixed(2);

/** A g-code point (mm, Z up, on the printer's bed) in the view (Y up), with the bed's middle at the origin. */
export function gcodeToScene(x: number, y: number, z: number, centre: [number, number]): [number, number, number] {
    return [x - centre[0], z, -(y - centre[1])];
}

// The feature types PrusaSlicer names, in the order of its legend, with its colours.
export const FEATURE_COLOURS: [string, string][] = [
    ['Perimeter', '#ffe680'],
    ['External perimeter', '#ff7d38'],
    ['Overhang perimeter', '#1f1fff'],
    ['Internal infill', '#b03029'],
    ['Solid infill', '#d732d7'],
    ['Top solid infill', '#ff1a1a'],
    ['Ironing', '#ff8c69'],
    ['Bridge infill', '#4d80ba'],
    ['Gap fill', '#ffffff'],
    ['Skirt/Brim', '#00876e'],
    ['Skirt', '#00876e'],
    ['Brim', '#00876e'],
    ['Support material', '#00ff00'],
    ['Support material interface', '#008000'],
    ['Wipe tower', '#b3e3ab'],
    ['Custom', '#5ed194'],
];
const OTHER_COLOUR = '#9aa3b2';

export const featureColour = (type: string): string => FEATURE_COLOURS.find(([t]) => t === type)?.[1] ?? OTHER_COLOUR;

/** The feature types present, in legend order (unknown ones last). */
export function legend(types: string[]): { type: string; colour: string }[] {
    const rank = (t: string) => {
        const i = FEATURE_COLOURS.findIndex(([name]) => name === t);
        return i < 0 ? FEATURE_COLOURS.length : i;
    };
    return [...types].sort((a, b) => rank(a) - rank(b)).map((type) => ({ type, colour: featureColour(type) }));
}

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export interface LayerLines {
    /** x, y, z in the view per point. */
    positions: Float32Array;
    /** r, g, b (0 to 255) per point, its path's feature colour. */
    colours: Uint8Array;
    /** Pairs of point indexes, one per segment, layer after layer. */
    index: Uint32Array;
    /** Per layer, the number of index entries up to its end; the draw range of layers 1..i is [0, layerEnd[i - 1]). */
    layerEnd: Uint32Array;
    /** The box around every point, in the view. */
    min: [number, number, number];
    max: [number, number, number];
}

/** One indexed line-segment buffer of every path, ordered by layer, so a draw range shows the layers up to one. */
export function buildLayerLines(packed: PackedLayers, centre: [number, number]): LayerLines {
    const { z, layerPaths, pathType, pathPoints, points, types } = packed;
    const pointCount = points.length / 2;
    const positions = new Float32Array(pointCount * 3);
    const colours = new Uint8Array(pointCount * 3);
    const pathCount = pathType.length;
    // Each path of n points gives n - 1 segments.
    let segments = 0;
    for (let p = 0; p < pathCount; p++) {
        segments += Math.max(0, pathPoints[p + 1] - pathPoints[p] - 1);
    }
    const index = new Uint32Array(segments * 2);
    const layerEnd = new Uint32Array(z.length);
    const typeColours = types.map((t) => rgb(featureColour(t)));
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    let at = 0;
    for (let i = 0; i < z.length; i++) {
        const top = z[i];
        for (let p = layerPaths[i]; p < layerPaths[i + 1]; p++) {
            const [r, g, b] = typeColours[pathType[p]] ?? [154, 163, 178];
            const first = pathPoints[p];
            const end = pathPoints[p + 1];
            for (let q = first; q < end; q++) {
                const [x, y, w] = gcodeToScene(points[2 * q], points[2 * q + 1], top, centre);
                positions[3 * q] = x;
                positions[3 * q + 1] = y;
                positions[3 * q + 2] = w;
                colours[3 * q] = r;
                colours[3 * q + 1] = g;
                colours[3 * q + 2] = b;
                min[0] = Math.min(min[0], x);
                min[1] = Math.min(min[1], y);
                min[2] = Math.min(min[2], w);
                max[0] = Math.max(max[0], x);
                max[1] = Math.max(max[1], y);
                max[2] = Math.max(max[2], w);
                if (q > first) {
                    index[at++] = q - 1;
                    index[at++] = q;
                }
            }
        }
        layerEnd[i] = at;
    }
    return { positions, colours, index, layerEnd, min, max };
}

/** The index range of layer `layer` (1-based) alone, and of the layers under it. */
export function layerRanges(layerEnd: Uint32Array, layer: number): { below: number; top: [number, number] } {
    const n = layerEnd.length;
    if (!n || layer < 1) {
        return { below: 0, top: [0, 0] };
    }
    const i = Math.min(layer, n) - 1;
    const start = i > 0 ? layerEnd[i - 1] : 0;
    return { below: start, top: [start, layerEnd[i] - start] };
}
