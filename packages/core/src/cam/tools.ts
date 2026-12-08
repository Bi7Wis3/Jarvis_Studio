// The cutting tool library: tools, holders and libraries. Sizes stay in the tool's own unit, at full precision.
// Attribute names are those of .hsmlib files, so nothing is lost on import.

export type ToolUnit = 'millimeters' | 'inches';

export const MILL_TYPES = [
    'flat end mill', 'ball end mill', 'bull nose end mill', 'chamfer mill', 'face mill', 'radius mill',
    'drill', 'center drill', 'spot drill', 'counter sink', 'tap right hand', 'tap left hand', 'thread mill', 'probe',
] as const;
export const TURN_TYPES = ['turning general', 'turning boring', 'turning grooving', 'turning threading'] as const;
export const TOOL_TYPES: readonly string[] = [...MILL_TYPES, ...TURN_TYPES];

export const isTurning = (type: string): boolean => type.startsWith('turning');

export type Params = Record<string, number | string | boolean>;

export interface HolderSection {
    diameter: number;
    /** Height from the section before to this diameter. */
    length: number;
}

export interface ToolHolder {
    description: string;
    vendor?: string;
    productId?: string;
    comment?: string;
    sections: HolderSection[];
}

export interface CamTool {
    id: string;
    type: string;
    unit: ToolUnit;
    description: string;
    comment: string;
    vendor: string;
    productId: string;
    material: string;
    coolant: string;
    /** number, length-offset, diameter-offset, compensation-offset, turret, manual-tool-change, break-control. */
    nc: Params;
    /** Mill tools: diameter, flute-length, shoulder-length, shaft-diameter, body-length, overall-length, ... */
    body: Params;
    holder: ToolHolder | null;
    /** Turning tools. */
    insert: Params;
    turningHolder: Params;
    turningSetup: Params;
    /** spindle-rpm, surface-speed, feed-mode, cutting-feedrate, plunge-feedrate, ... */
    motion: Params;
}

export interface LibraryHolder extends ToolHolder {
    id: string;
    unit: ToolUnit;
}

export interface ToolLibrary {
    id: string;
    name: string;
    tools: CamTool[];
    holders: LibraryHolder[];
}

export const num = (p: Params, key: string, fallback = 0): number => {
    const v = p[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
};

export const str = (p: Params, key: string, fallback = ''): string => typeof p[key] === 'string' ? p[key] as string : fallback;

/** The cutting diameter, or the insert's inscribed circle for turning tools. */
export const toolDiameter = (t: CamTool): number => num(isTurning(t.type) ? t.insert : t.body, 'diameter');

/** Why a tool cannot be saved, or null. */
export function toolProblem(t: CamTool): string | null {
    if (!TOOL_TYPES.includes(t.type) && !t.type) {
        return 'Choose a tool type';
    }
    const number = num(t.nc, 'number', NaN);
    if (!Number.isInteger(number) || number < 0) {
        return 'The tool number must be a whole number, 0 or more';
    }
    for (const [group, values] of [['Cutter', t.body], ['Insert', t.insert], ['Holder', t.turningHolder], ['Feed & speed', t.motion]] as const) {
        for (const [key, v] of Object.entries(values)) {
            if (typeof v === 'number' && (!Number.isFinite(v) || (v < 0 && !key.includes('angle')))) {
                return `${group}: ${key.replace(/-/g, ' ')} must be 0 or more`;
            }
        }
    }
    if (isTurning(t.type)) {
        return null;
    }
    const d = num(t.body, 'diameter');
    if (!(d > 0)) {
        return 'The diameter must be more than 0';
    }
    const flute = num(t.body, 'flute-length');
    const shoulder = num(t.body, 'shoulder-length');
    const body = num(t.body, 'body-length');
    const overall = num(t.body, 'overall-length');
    if (shoulder && flute > shoulder) {
        return 'The shoulder length must be at least the flute length';
    }
    if (body && shoulder > body && body < flute) {
        return 'The length below the holder must be at least the flute length';
    }
    if (overall && body > overall) {
        return 'The overall length must be at least the length below the holder';
    }
    if (num(t.body, 'corner-radius') > d / 2) {
        return 'The corner radius can be at most half the diameter';
    }
    return null;
}

/** Surface speed (m/min or ft/min) at a diameter and spindle speed. */
export const surfaceSpeed = (diameter: number, rpm: number, unit: ToolUnit): number =>
    Math.PI * diameter * rpm / (unit === 'inches' ? 12 : 1000);

export const rpmForSurfaceSpeed = (diameter: number, speed: number, unit: ToolUnit): number =>
    diameter > 0 ? speed * (unit === 'inches' ? 12 : 1000) / (Math.PI * diameter) : 0;

export const feedPerTooth = (feed: number, rpm: number, teeth: number): number => rpm > 0 && teeth > 0 ? feed / (rpm * teeth) : 0;

/** Numbers used by more than one tool of the same kind (milling or turning). */
export function duplicateNumbers(tools: CamTool[]): Set<string> {
    const seen = new Map<string, number>();
    for (const t of tools) {
        const key = `${isTurning(t.type)}:${num(t.nc, 'number')}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return new Set(tools.filter((t) => seen.get(`${isTurning(t.type)}:${num(t.nc, 'number')}`)! > 1).map((t) => t.id));
}

/** A new tool of a type, with plain starting sizes. */
export function newTool(type: string, id: string, number: number): CamTool {
    const turning = isTurning(type);
    const drill = type === 'drill' || type === 'spot drill' || type === 'center drill';
    const grooving = type === 'turning grooving';
    return {
        id, type, unit: 'millimeters', description: '', comment: '', vendor: '', productId: '',
        material: 'carbide', coolant: 'flood',
        nc: turning
            ? { number, 'compensation-offset': number, turret: 0, 'manual-tool-change': false, 'break-control': false }
            : { number, 'length-offset': number, 'diameter-offset': number, turret: 0, 'manual-tool-change': false, 'break-control': false },
        body: turning ? {} : {
            diameter: 6, 'flute-length': 20, 'shoulder-length': 25, 'shaft-diameter': 6, 'body-length': 30, 'overall-length': 60,
            'number-of-flutes': drill ? 2 : 3, 'thread-pitch': type.startsWith('tap') || type === 'thread mill' ? 1 : 0,
            ...(type === 'bull nose end mill' || type === 'radius mill' ? { 'corner-radius': 1 } : {}),
            ...(drill ? { 'taper-angle': type === 'drill' ? 118 : 90, 'tip-diameter': 0 } : {}),
            ...(type === 'chamfer mill' || type === 'counter sink' ? { 'taper-angle': 45, 'tip-diameter': 1 } : {}),
        },
        holder: null,
        insert: turning ? {
            shape: grooving ? 'groove square' : type === 'turning threading' ? 'T' : 'C',
            diameter: 6.35, thickness: 2.38125, 'corner-radius': 0.2, 'relief-angle': 0,
            ...(grooving ? { 'groove-width': 3, 'insert-width': 3, 'head-length': 6, 'overall-length': 14 } : {}),
            ...(type === 'turning threading' ? { 'thread-pitch': 1, 'internal-thread': false } : {}),
        } : {},
        turningHolder: turning ? {
            style: type === 'turning boring' ? 'boring bar' : grooving ? 'groove external' : 'L', hand: 'R',
            'shank-height': 10, 'shank-width': 10, 'overall-length': 100, 'head-length': 14, 'cutting-width': 12,
            'round-shank': type === 'turning boring',
        } : {},
        turningSetup: turning ? { compensation: 'tip tangent', 'tool-angle': 0 } : {},
        motion: turning
            ? { 'surface-speed': 100000, 'spindle-rpm': 1000, clockwise: true, 'feed-mode': 'per-revolution', 'cutting-feedrate': 0.1, 'entry-feedrate': 0.1, 'exit-feedrate': 0.1 }
            : { 'spindle-rpm': 10000, 'ramp-spindle-rpm': 10000, clockwise: true, 'feed-mode': 'per-minute', 'cutting-feedrate': 600, 'entry-feedrate': 600, 'exit-feedrate': 600, 'plunge-feedrate': 200, 'ramp-feedrate': 300, 'retract-feedrate': 600 },
    };
}
