// A new printer profile from a few plain facts (bed size, nozzle, firmware, feed): every key PrusaSlicer needs, with
// start and end g-code that suit the firmware, retraction that suits the feed and layer limits that suit the nozzle.
// The g-code is ours, written for any printer of that kind: it heats, homes, primes a line at the front left edge,
// and at the end lifts, parks at the back and switches everything off. Values are .ini text (line breaks as \n).

export const FIRMWARES = ['marlin2', 'marlin', 'klipper', 'reprapfirmware', 'repetier', 'smoothie'] as const;
export type Firmware = (typeof FIRMWARES)[number];

export const FIRMWARE_NAMES: Record<Firmware, string> = {
    marlin2: 'Marlin 2',
    marlin: 'Marlin 1 (legacy)',
    klipper: 'Klipper',
    reprapfirmware: 'RepRapFirmware',
    repetier: 'Repetier',
    smoothie: 'Smoothieware',
};

export type BedOrigin = 'front-left' | 'centre';

export interface NewPrinter {
    name: string;
    /** Printable X, Y and height Z, mm. */
    bed: [number, number, number];
    /** Where X 0, Y 0 is: the front left corner (most printers) or the middle of the bed (most delta printers). */
    origin: BedOrigin;
    /** Nozzle diameter, mm. */
    nozzle: number;
    firmware: Firmware;
    heatedBed: boolean;
    /** Bowden feed (the extruder away from the nozzle) rather than direct drive. */
    bowden: boolean;
}

/** What is wrong with the facts of a new printer, in plain words, or null. */
export function newPrinterProblem(p: NewPrinter): string | null {
    const names = ['width (X)', 'depth (Y)', 'height (Z)'];
    for (let i = 0; i < 3; i++) {
        if (!Number.isFinite(p.bed[i]) || !(p.bed[i] > 0)) {
            return `The bed ${names[i]} must be more than 0 mm`;
        }
        if (p.bed[i] > 10000) {
            return `The bed ${names[i]} can be at most 10000 mm`;
        }
    }
    if (!Number.isFinite(p.nozzle) || !(p.nozzle > 0) || p.nozzle > 5) {
        return 'The nozzle diameter must be more than 0 and at most 5 mm';
    }
    if (!(FIRMWARES as readonly string[]).includes(p.firmware)) {
        return `The firmware must be one of ${FIRMWARES.map((f) => FIRMWARE_NAMES[f]).join(', ')}`;
    }
    if (p.origin !== 'front-left' && p.origin !== 'centre') {
        return 'The bed origin must be the front left corner or the centre';
    }
    return null;
}

/** A length as the .ini has it: up to four decimals, no trailing zeros. */
const n = (v: number): string => String(Number(v.toFixed(4)) + 0);

/** The printer profile's keys and values. Assumes newPrinterProblem(p) is null. */
export function printerProfileValues(p: NewPrinter): Record<string, string> {
    const [x, y, z] = p.bed;
    const x0 = p.origin === 'centre' ? -x / 2 : 0;
    const y0 = p.origin === 'centre' ? -y / 2 : 0;
    const x1 = x0 + x;
    const y1 = y0 + y;
    // The prime line runs from the front towards the back along the left edge, 5 mm in.
    const primeX = x0 + Math.min(5, x / 10);
    const primeFrom = y0 + Math.min(10, y / 10);
    const primeTo = y0 + Math.min(y * 0.6, 100);
    const primeE = Math.max(1, (primeTo - primeFrom) * 0.075 * (p.nozzle / 0.4));
    const heat = p.heatedBed;
    const start = [
        ...(heat ? ['M140 S[first_layer_bed_temperature] ; bed heats while homing'] : []),
        'M104 S150 ; nozzle warm, not hot enough to ooze',
        'G90 ; absolute positions',
        'M83 ; relative extrusion',
        'G28 ; home all axes',
        `G1 Z5 F${p.firmware === 'klipper' ? 900 : 600}`,
        ...(heat ? ['M190 S[first_layer_bed_temperature] ; wait for the bed'] : []),
        'M109 S[first_layer_temperature] ; wait for the nozzle',
        'G92 E0',
        `G1 X${n(primeX)} Y${n(primeFrom)} F6000`,
        'G1 Z0.3 F600',
        `G1 X${n(primeX)} Y${n(primeTo)} E${n(primeE)} F1200 ; prime line`,
        `G1 X${n(primeX + p.nozzle * 1.2)} Y${n(primeTo)} F3000`,
        `G1 X${n(primeX + p.nozzle * 1.2)} Y${n(primeFrom)} E${n(primeE)} F1200 ; second prime line`,
        'G92 E0',
        'G1 Z2 F600',
    ];
    const end = [
        'G92 E0',
        `G1 E-${p.bowden ? 4 : 1} F2700 ; retract`,
        '{if layer_z < max_print_height}G1 Z{min(layer_z + 10, max_print_height)} F600 ; head up{endif}',
        `G1 X${n(x0 + Math.min(10, x / 10))} Y${n(y1 - Math.min(10, y / 10))} F6000 ; park at the back`,
        'M104 S0 ; nozzle off',
        ...(heat ? ['M140 S0 ; bed off'] : []),
        'M107 ; fan off',
        'M84 ; motors off',
    ];
    const minLayer = Math.max(0.04, Math.round(p.nozzle * 0.2 * 100) / 100);
    const maxLayer = Math.round(p.nozzle * 0.75 * 100) / 100;
    const feed = p.bowden ? 'Bowden' : 'direct drive';
    return {
        printer_technology: 'FFF',
        bed_shape: `${n(x0)}x${n(y0)},${n(x1)}x${n(y0)},${n(x1)}x${n(y1)},${n(x0)}x${n(y1)}`,
        max_print_height: n(z),
        nozzle_diameter: n(p.nozzle),
        printer_variant: n(p.nozzle),
        gcode_flavor: p.firmware,
        use_relative_e_distances: '1',
        // Without a heated bed the start g-code says every temperature itself, so none is added before it.
        autoemit_temperature_commands: heat ? '1' : '0',
        start_gcode: start.join('\\n'),
        end_gcode: end.join('\\n'),
        before_layer_gcode: 'G92 E0',
        layer_gcode: '',
        retract_length: p.bowden ? '5' : '0.8',
        retract_speed: p.bowden ? '40' : '35',
        deretract_speed: '0',
        retract_lift: p.bowden ? '0' : '0.2',
        retract_before_travel: p.bowden ? '2' : '1',
        retract_layer_change: '1',
        wipe: p.bowden ? '1' : '0',
        retract_before_wipe: p.bowden ? '70%' : '0%',
        min_layer_height: n(minLayer),
        max_layer_height: n(Math.max(minLayer, maxLayer)),
        machine_limits_usage: 'time_estimate_only',
        printer_notes: `${p.name}: ${n(x)} x ${n(y)} x ${n(z)} mm, ${n(p.nozzle)} mm nozzle, ${feed}, ${FIRMWARE_NAMES[p.firmware]}`
            + `${heat ? ', heated bed' : ', no heated bed (set the filament bed temperatures to 0)'}. Made by Jarvis Studio from these facts; `
            + 'check the start g-code before the first print.',
    };
}
