// The pure parts of the profile editor and the per-print settings: finding options, the values shown and changed,
// lists edited by their first value, and the bed as size and origin. Values are in .ini form throughout.

import {
    listItems, withFirstItem, type LayoutPage, type OptionCatalogue, type PrintOption, type PrintProfileKind, type ProfileLayout,
} from '@jarvis/core/print';

/** What GET /api/print/options answers. */
export interface OptionsAnswer extends OptionCatalogue {
    layout: ProfileLayout;
    kindOf: Record<string, PrintProfileKind>;
    placed: number;
    more: number;
}

export interface FoundRow {
    page: string;
    group: string;
    key: string;
    label: string;
}

/** The rows of a kind's pages whose label or key holds every word typed, in page order. */
export function findOptions(pages: LayoutPage[], query: string, limit = Infinity): FoundRow[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
        return [];
    }
    const out: FoundRow[] = [];
    for (const page of pages) {
        for (const group of page.groups) {
            for (const row of group.rows) {
                const text = `${row.label} ${row.key} ${row.key.replace(/_/g, ' ')} ${group.title}`.toLowerCase();
                if (words.every((w) => text.includes(w)) && out.length < limit) {
                    out.push({ page: page.title, group: group.title, key: row.key, label: row.label });
                }
            }
        }
    }
    return out;
}

const numeric = (o: PrintOption) => ['int', 'float', 'percent', 'floatOrPercent'].includes(o.type === 'list' ? o.item ?? '' : o.type);

/** Two values the same for the slicer ("0.20" and "0.2"; "20%" and "20 %"). */
export function sameValue(option: PrintOption, a: string, b: string): boolean {
    if (a === b) {
        return true;
    }
    if (!numeric(option)) {
        return a.trim() === b.trim();
    }
    const pa = a.split(',').map((v) => v.trim());
    const pb = b.split(',').map((v) => v.trim());
    return pa.length === pb.length && pa.every((v, i) => v.endsWith('%') === pb[i].endsWith('%') && Number(v.replace(/%$/, '')) === Number(pb[i].replace(/%$/, '')));
}

/** The value a profile has: its own, else the slicer's default. */
export const profileValue = (option: PrintOption, values: Record<string, string>): string => values[option.key] ?? option.default;

/** The keys of a draft whose value differs from the saved profile's, with their values. */
export function changedValues(options: Map<string, PrintOption>, saved: Record<string, string>, draft: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(draft)) {
        const option = options.get(key);
        const before = option ? profileValue(option, saved) : saved[key];
        if (before === undefined || !option || !sameValue(option, before, value)) {
            out[key] = value;
        }
    }
    return out;
}

/** The value edited of a list: its first. */
export const firstItem = (option: PrintOption, value: string): string => (option.type === 'list' ? listItems(value, option.item ?? 'string')[0] ?? '' : value);

/** A list with its first value set (every value, when they were all the same); other options as they are. */
export const withFirst = (option: PrintOption, value: string, first: string): string =>
    (option.type === 'list' ? withFirstItem(value, option.item ?? 'string', first) : first);

/** The values of a list after the first that differ from it ("200" of machine limits "500,200"), for a note. */
export function otherItems(option: PrintOption, value: string): string[] {
    if (option.type !== 'list') {
        return [];
    }
    const items = listItems(value, option.item ?? 'string');
    return items.every((v) => v === items[0]) ? [] : items.slice(1);
}

/** How many extruders a printer profile has: one per nozzle diameter. */
export const extruderCount = (printerValues: Record<string, string>): number =>
    Math.max(1, (printerValues.nozzle_diameter ?? '0.4').split(',').length);

export interface RectBed {
    size: [number, number];
    /** Where X 0, Y 0 is, measured from the bed's front left corner (the slicer's "origin"). */
    origin: [number, number];
}

/** A bed_shape of four corners making an upright rectangle, as size and origin; null for any other shape. */
export function rectBed(shape: string): RectBed | null {
    const points = shape.split(',').map((p) => p.split('x').map(Number));
    if (points.length !== 4 || points.some((p) => p.length !== 2 || !p.every(Number.isFinite))) {
        return null;
    }
    const xs = [...new Set(points.map((p) => p[0]))].sort((a, b) => a - b);
    const ys = [...new Set(points.map((p) => p[1]))].sort((a, b) => a - b);
    if (xs.length !== 2 || ys.length !== 2) {
        return null;
    }
    const corners = new Set(points.map((p) => `${p[0]} ${p[1]}`));
    if (corners.size !== 4) {
        return null;
    }
    return { size: [xs[1] - xs[0], ys[1] - ys[0]], origin: [0 - xs[0] + 0, 0 - ys[0] + 0] };
}

const n = (v: number) => String(Number(v.toFixed(6)));

export function bedShape(bed: RectBed): string {
    const [x0, y0] = [-bed.origin[0], -bed.origin[1]];
    const [x1, y1] = [x0 + bed.size[0], y0 + bed.size[1]];
    return `${n(x0)}x${n(y0)},${n(x1)}x${n(y0)},${n(x1)}x${n(y1)},${n(x0)}x${n(y1)}`;
}

/** The per-print support choices shown under Supports, by key, with their labels. */
export const SUPPORT_QUICK: [string, string][] = [
    ['support_material_style', 'Style'],
    ['support_material_threshold', 'Overhang threshold'],
    ['support_material_buildplate_only', 'On build plate only'],
    ['support_material_interface_layers', 'Top interface layers'],
];

/** The label our layout gives a key, else the key in words. */
export function labelOf(layout: ProfileLayout, key: string): string {
    for (const pages of Object.values(layout)) {
        for (const page of pages) {
            for (const group of page.groups) {
                const row = group.rows.find((r) => r.key === key);
                if (row) {
                    return row.label;
                }
            }
        }
    }
    return key;
}
