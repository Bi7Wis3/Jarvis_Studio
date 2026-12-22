// Reads FDM g-code for the layer preview: per layer, the lines where plastic is laid down (travel, retraction and
// wiping left out), with the feature type and width the slicer notes in comments, and the totals from its closing
// comments. Built for files of tens of megabytes: lines are read one at a time, never split into one big array.

import { parseDuration, type SliceStats } from './job';

export interface GcodePath {
    /** The slicer's feature type: Perimeter, External perimeter, Internal infill, Support material, ... */
    type: string;
    /** Extrusion width, mm (0 where the file does not say). */
    width: number;
    /** x, y, x, y, ... in printer coordinates (mm, Z up). */
    points: number[];
}

export interface GcodeLayer {
    /** Top of the layer, mm. */
    z: number;
    height: number;
    paths: GcodePath[];
}

export interface ParsedGcode extends SliceStats {
    layers: GcodeLayer[];
}

/** Longest straight piece an arc (G2/G3) is drawn with, mm. */
const ARC_STEP = 0.5;
const EPS = 1e-9;

/** The value after letter `key` in a g-code line without its comment, or NaN. Handles "G1 X1 Y2" and "G1X1Y2". */
function word(line: string, key: string): number {
    let at = 1;
    for (;;) {
        at = line.indexOf(key, at);
        if (at < 0) {
            return NaN;
        }
        const before = line.charCodeAt(at - 1);
        // A letter right before (as in a word like "MAX") is not a parameter.
        if (!((before >= 65 && before <= 90) || (before >= 97 && before <= 122))) {
            break;
        }
        at += 1;
    }
    let end = at + 1;
    while (end < line.length) {
        const c = line.charCodeAt(end);
        if (!((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43)) {
            break;
        }
        end++;
    }
    return end > at + 1 ? Number(line.slice(at + 1, end)) : NaN;
}

/** The command of a line ("G1", "M83"), upper case, or '' for none. */
function command(line: string): string {
    let i = 0;
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
        i++;
    }
    const letter = line[i];
    if (letter !== 'G' && letter !== 'M' && letter !== 'g' && letter !== 'm') {
        return '';
    }
    let end = i + 1;
    while (end < line.length && line.charCodeAt(end) >= 48 && line.charCodeAt(end) <= 57) {
        end++;
    }
    // G1.0 and G01 are G1.
    return letter.toUpperCase() + String(Number(line.slice(i + 1, end)));
}

/** The sum of a comment's value list ("1.2, 3.4" for two extruders). */
const listSum = (text: string): number => text.split(',').reduce((sum, v) => sum + (Number(v.trim()) || 0), 0);

export function parseGcode(text: string): ParsedGcode {
    const tagged: GcodeLayer[] = [];
    // Layers made from Z where the file has no ;LAYER_CHANGE marks (other slicers).
    const byZ: GcodeLayer[] = [];
    let sawTag = false;
    let layer: GcodeLayer | null = null;
    let pendingZ = NaN;
    let pendingHeight = NaN;
    let type = 'Unknown';
    let width = 0;
    let path: GcodePath | null = null;
    let x = 0, y = 0, z = 0, e = 0;
    let relative = false;
    let relativeE = false;
    // How much has been pulled back and not yet pushed out again.
    let retracted = 0;
    const stats: SliceStats = { printTime: 0, filamentMm: 0, filamentG: 0, filamentCost: 0, layerCount: 0 };
    let totalG = NaN;
    let totalCost = NaN;

    const startLayer = (): GcodeLayer => {
        if (sawTag) {
            if (!layer) {
                layer = { z: Number.isFinite(pendingZ) ? pendingZ : z, height: Number.isFinite(pendingHeight) ? pendingHeight : 0, paths: [] };
                tagged.push(layer);
            }
            return layer;
        }
        const last = byZ[byZ.length - 1];
        if (last && Math.abs(last.z - z) < EPS) {
            return last;
        }
        const made: GcodeLayer = { z, height: last ? z - last.z : z, paths: [] };
        byZ.push(made);
        return made;
    };

    const extrude = (toX: number, toY: number): void => {
        const into = startLayer();
        if (!path || path.type !== type || path.width !== width || into.paths[into.paths.length - 1] !== path) {
            path = { type, width, points: [x, y] };
            into.paths.push(path);
        }
        path.points.push(toX, toY);
    };

    const length = text.length;
    let pos = 0;
    while (pos < length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) {
            end = length;
        }
        let line = text.slice(pos, end);
        pos = end + 1;
        if (line.charCodeAt(0) === 59) {
            // ";" comments: the slicer's marks.
            if (line.startsWith(';LAYER_CHANGE')) {
                sawTag = true;
                layer = null;
                path = null;
                pendingZ = NaN;
                pendingHeight = NaN;
            } else if (line.startsWith(';Z:')) {
                pendingZ = Number(line.slice(3));
                // Set inside startLayer, which the compiler does not follow.
                const open = layer as GcodeLayer | null;
                if (open) {
                    open.z = pendingZ;
                }
            } else if (line.startsWith(';HEIGHT:')) {
                pendingHeight = Number(line.slice(8));
                const open = layer as GcodeLayer | null;
                if (open) {
                    open.height = pendingHeight;
                }
            } else if (line.startsWith(';TYPE:')) {
                type = line.slice(6).trim();
            } else if (line.startsWith(';WIDTH:')) {
                width = Number(line.slice(7)) || 0;
            } else if (line.startsWith('; ')) {
                const eq = line.indexOf(' = ');
                if (eq > 0) {
                    const key = line.slice(2, eq);
                    const val = line.slice(eq + 3);
                    if (key === 'filament used [mm]') {
                        stats.filamentMm = listSum(val);
                    } else if (key === 'filament used [g]') {
                        stats.filamentG = listSum(val);
                    } else if (key === 'total filament used [g]') {
                        totalG = Number(val);
                    } else if (key === 'filament cost') {
                        stats.filamentCost = listSum(val);
                    } else if (key === 'total filament cost') {
                        totalCost = Number(val);
                    } else if (key === 'estimated printing time (normal mode)') {
                        stats.printTime = parseDuration(val);
                    }
                }
            }
            continue;
        }
        const semi = line.indexOf(';');
        if (semi >= 0) {
            line = line.slice(0, semi);
        }
        const code = command(line);
        if (code === 'G0' || code === 'G1' || code === 'G2' || code === 'G3') {
            const gx = word(line, 'X');
            const gy = word(line, 'Y');
            const gz = word(line, 'Z');
            const ge = word(line, 'E');
            const toX = Number.isNaN(gx) ? x : relative ? x + gx : gx;
            const toY = Number.isNaN(gy) ? y : relative ? y + gy : gy;
            const toZ = Number.isNaN(gz) ? z : relative ? z + gz : gz;
            let de = 0;
            if (!Number.isNaN(ge)) {
                de = relativeE || relative ? ge : ge - e;
                e = relativeE || relative ? e + ge : ge;
            }
            // Pushing back what was retracted lays no plastic.
            let laid = 0;
            if (de < 0) {
                retracted -= de;
            } else if (de > 0) {
                const back = Math.min(de, retracted);
                retracted -= back;
                laid = de - back;
            }
            if (toZ !== z) {
                z = toZ;
                if (!sawTag) {
                    path = null;
                }
            }
            const moved = Math.abs(toX - x) > EPS || Math.abs(toY - y) > EPS;
            if (laid > EPS && (moved || code === 'G2' || code === 'G3')) {
                if (code === 'G2' || code === 'G3') {
                    for (const [px, py] of arcPoints(x, y, toX, toY, word(line, 'I'), word(line, 'J'), word(line, 'R'), code === 'G2')) {
                        extrude(px, py);
                        x = px;
                        y = py;
                    }
                } else {
                    extrude(toX, toY);
                }
            } else if (moved) {
                path = null;
            }
            x = toX;
            y = toY;
        } else if (code === 'G92') {
            const ge = word(line, 'E');
            if (!Number.isNaN(ge)) {
                e = ge;
            }
            const gx = word(line, 'X');
            const gy = word(line, 'Y');
            const gz = word(line, 'Z');
            x = Number.isNaN(gx) ? x : gx;
            y = Number.isNaN(gy) ? y : gy;
            z = Number.isNaN(gz) ? z : gz;
            if (Number.isNaN(ge) && Number.isNaN(gx) && Number.isNaN(gy) && Number.isNaN(gz)) {
                e = 0;
            }
        } else if (code === 'G90') {
            relative = false;
        } else if (code === 'G91') {
            relative = true;
        } else if (code === 'M82') {
            relativeE = false;
        } else if (code === 'M83') {
            relativeE = true;
        } else if (code === 'G28') {
            path = null;
            const all = Number.isNaN(word(line, 'X')) && Number.isNaN(word(line, 'Y')) && Number.isNaN(word(line, 'Z'));
            x = all || !Number.isNaN(word(line, 'X')) ? 0 : x;
            y = all || !Number.isNaN(word(line, 'Y')) ? 0 : y;
            z = all || !Number.isNaN(word(line, 'Z')) ? 0 : z;
        } else if (code === 'G10') {
            // Firmware retraction.
            retracted = Math.max(retracted, 1);
        } else if (code === 'G11') {
            retracted = 0;
        }
    }
    const layers = (sawTag ? tagged : byZ).filter((l) => l.paths.length);
    if (Number.isFinite(totalG) && totalG > 0) {
        stats.filamentG = totalG;
    }
    if (Number.isFinite(totalCost) && totalCost > 0) {
        stats.filamentCost = totalCost;
    }
    stats.layerCount = layers.length;
    return { ...stats, layers };
}

/** The points along an arc from (x0, y0) to (x1, y1), its end last. Centre at I, J from the start, or radius R. */
export function arcPoints(x0: number, y0: number, x1: number, y1: number, i: number, j: number, r: number, clockwise: boolean): [number, number][] {
    let cx: number;
    let cy: number;
    if (!Number.isNaN(i) || !Number.isNaN(j)) {
        cx = x0 + (Number.isNaN(i) ? 0 : i);
        cy = y0 + (Number.isNaN(j) ? 0 : j);
    } else if (!Number.isNaN(r)) {
        // Of the two centres at distance R, the one giving the short arc for R > 0, the long one for R < 0.
        const dx = x1 - x0;
        const dy = y1 - y0;
        const d = Math.hypot(dx, dy);
        if (d < EPS) {
            return [[x1, y1]];
        }
        const h = Math.sqrt(Math.max(0, r * r - d * d / 4));
        const side = (clockwise ? -1 : 1) * (r < 0 ? -1 : 1);
        cx = x0 + dx / 2 - side * h * dy / d;
        cy = y0 + dy / 2 + side * h * dx / d;
    } else {
        return [[x1, y1]];
    }
    const radius = Math.hypot(x0 - cx, y0 - cy);
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    let sweep = Math.atan2(y1 - cy, x1 - cx) - a0;
    if (clockwise) {
        if (sweep >= -EPS) {
            sweep -= 2 * Math.PI;
        }
    } else if (sweep <= EPS) {
        sweep += 2 * Math.PI;
    }
    const steps = Math.min(1000, Math.max(1, Math.ceil(Math.abs(sweep) * radius / ARC_STEP), Math.ceil(Math.abs(sweep) / (Math.PI / 18))));
    const out: [number, number][] = [];
    for (let k = 1; k < steps; k++) {
        const a = a0 + sweep * k / steps;
        out.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
    }
    out.push([x1, y1]);
    return out;
}
