// A Marlin FDM printer reached over a network link: the state the server keeps and the web shows, and pure helpers
// for the serial protocol (reading Marlin's replies, numbering and checksumming lines, preparing a file to stream).

/** A saved printer address: raw Marlin serial traffic on host:port (a serial-to-network bridge). */
export interface PrinterConnection {
    id: string;
    name: string;
    host: string;
    port: number;
}

export type PrinterLink = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface PrinterTemperature {
    /** Last reported, in °C; null until the printer has said. */
    current: number | null;
    /** The target, in °C (0 = off); null until known. */
    target: number | null;
}

export interface PrinterConsoleLine {
    /** To the printer, from it, or a line of the studio's own (connected, paused, the print is done ...). */
    direction: 'sent' | 'received' | 'note';
    text: string;
    /** Time in ms. */
    at: number;
}

export interface PrinterPrint {
    /** The g-code file in the exports folder. */
    file: string;
    /** Lines acknowledged so far, and in all (comments and blank lines left out). */
    line: number;
    lines: number;
    percent: number;
    startedAt: number;
    state: 'printing' | 'paused' | 'finishing';
    /** Printing time so far in ms, time paused left out. */
    elapsed: number;
}

export interface PrinterState {
    link: PrinterLink;
    /** Why the link is in error, in plain words; null otherwise. */
    message: string | null;
    /** The printer halted (emergency stop, thermal error): it needs a reset before it works again. */
    needsReset: boolean;
    /** The printer connected or being connected (name and address), null when none. */
    connection: { id: string | null; name: string; host: string; port: number } | null;
    /** From M115: `Marlin 2.1.2 (Github)`; null until read. */
    firmware: string | null;
    machine: string | null;
    /** Every field of the M115 answer (FIRMWARE_NAME, MACHINE_TYPE, EXTRUDER_COUNT ...). */
    firmwareFields: Record<string, string>;
    /** The `Cap:` lines of M115: name -> on. */
    capabilities: Record<string, boolean>;
    position: { x: number; y: number; z: number; e: number } | null;
    nozzle: PrinterTemperature;
    bed: PrinterTemperature;
    /** Part cooling fan, percent, as last set; null until set. */
    fan: number | null;
    /** Feed rate (M220) and flow (M221) percent, as last set; null until set. */
    speed: number | null;
    flow: number | null;
    /** Z baby-stepped since connecting, in mm. */
    babystep: number;
    /** X, Y and Z homed since connecting (and not since the motors were turned off). */
    homed: boolean;
    /** Extruder mode as last set (M82 / M83); null until known. */
    extrusion: 'absolute' | 'relative' | null;
    print: PrinterPrint | null;
    /** The last lines to and from the printer, oldest first. */
    console: PrinterConsoleLine[];
}

export const PRINTER_CONSOLE_LINES = 200;

export function newPrinterState(): PrinterState {
    return {
        link: 'disconnected', message: null, needsReset: false, connection: null, firmware: null, machine: null, firmwareFields: {},
        capabilities: {}, position: null, nozzle: { current: null, target: null }, bed: { current: null, target: null }, fan: null,
        speed: null, flow: null, babystep: 0, homed: false, extrusion: null, print: null, console: [],
    };
}

// --- Marlin's replies ---------------------------------------------------------------------------------------------

export interface TemperatureReport {
    nozzle?: PrinterTemperature;
    bed?: PrinterTemperature;
    chamber?: PrinterTemperature;
    /** T0:, T1: ... when the printer names its hotends. */
    tools: PrinterTemperature[];
}

export type MarlinReply =
    | { kind: 'ok'; temperatures: TemperatureReport | null }
    | { kind: 'temperature'; temperatures: TemperatureReport }
    | { kind: 'position'; x: number; y: number; z: number; e: number }
    | { kind: 'firmware'; name: string; machine: string | null; fields: Record<string, string> }
    | { kind: 'capability'; name: string; enabled: boolean }
    | { kind: 'resend'; line: number }
    | { kind: 'error'; message: string; fatal: boolean }
    | { kind: 'busy'; reason: string }
    | { kind: 'start' }
    | { kind: 'action'; action: string; text: string }
    | { kind: 'echo'; text: string }
    | { kind: 'other'; text: string };

const NUMBER = '(-?\\d+(?:\\.\\d+)?)';

/** Temperatures in a line (`T:210.0 /210.0 B:60.0 /60.0 @:127 B@:0`, `T0:`, `C:`); null when it has none. */
export function parseTemperatures(line: string): TemperatureReport | null {
    const found = [...line.matchAll(new RegExp(`(?:^|\\s)(T\\d*|B|C):\\s*${NUMBER}(?:\\s*\\/\\s*${NUMBER})?`, 'g'))];
    if (!found.length) {
        return null;
    }
    const report: TemperatureReport = { tools: [] };
    for (const [, name, current, target] of found) {
        const t = { current: Number(current), target: target === undefined ? null : Number(target) };
        if (name === 'T') {
            report.nozzle = t;
        } else if (name === 'B') {
            report.bed = t;
        } else if (name === 'C') {
            report.chamber = t;
        } else {
            report.tools[Number(name.slice(1))] = t;
        }
    }
    report.nozzle ??= report.tools[0];
    return report.nozzle || report.bed || report.chamber ? report : null;
}

/** `X:10.00 Y:20.00 Z:0.30 E:0.00 Count X:800 ...`; null when the line is not a position report. */
export function parsePosition(line: string): { x: number; y: number; z: number; e: number } | null {
    const m = new RegExp(`^X:\\s*${NUMBER}\\s+Y:\\s*${NUMBER}\\s+Z:\\s*${NUMBER}(?:\\s+E:\\s*${NUMBER})?`).exec(line.trim());
    return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]), e: m[4] === undefined ? 0 : Number(m[4]) } : null;
}

/** The fields of an M115 line: `FIRMWARE_NAME:Marlin 2.1.2 (Github) SOURCE_CODE_URL:... MACHINE_TYPE:X5SA`. */
export function parseFirmwareFields(line: string): Record<string, string> {
    const fields: Record<string, string> = {};
    const keys = [...line.matchAll(/(?:^|\s)([A-Z][A-Z0-9_]+):/g)];
    keys.forEach((m, i) => {
        const start = m.index! + m[0].length;
        const end = i + 1 < keys.length ? keys[i + 1].index! : line.length;
        fields[m[1]] = line.slice(start, end).trim();
    });
    return fields;
}

const FATAL = /halted|kill\(\)|system stopped|stopped|thermal runaway|mintemp|maxtemp/i;

/** What one line from the printer says. */
export function parseMarlinLine(raw: string): MarlinReply {
    const line = raw.trim();
    if (/^ok\b/.test(line)) {
        return { kind: 'ok', temperatures: parseTemperatures(line.slice(2)) };
    }
    const resend = /^(?:Resend|rs)\s*:?\s*N?\s*(\d+)/i.exec(line);
    if (resend) {
        return { kind: 'resend', line: Number(resend[1]) };
    }
    if (line === 'start') {
        return { kind: 'start' };
    }
    const busy = /^(?:echo:)?\s*busy:\s*(.*)$/.exec(line);
    if (busy) {
        return { kind: 'busy', reason: busy[1].trim() };
    }
    const error = /^(?:!!|Error:)\s*(.*)$/.exec(line);
    if (error) {
        return { kind: 'error', message: error[1].trim(), fatal: line.startsWith('!!') || FATAL.test(error[1]) };
    }
    const action = /^\/\/\s*action:\s*(\S+)\s*(.*)$/.exec(line);
    if (action) {
        return { kind: 'action', action: action[1].toLowerCase(), text: action[2].trim() };
    }
    if (line.startsWith('FIRMWARE_NAME:')) {
        const fields = parseFirmwareFields(line);
        return { kind: 'firmware', name: fields.FIRMWARE_NAME ?? '', machine: fields.MACHINE_TYPE ?? null, fields };
    }
    const cap = /^Cap:([A-Z0-9_]+):\s*([01])/.exec(line);
    if (cap) {
        return { kind: 'capability', name: cap[1], enabled: cap[2] === '1' };
    }
    const position = parsePosition(line);
    if (position) {
        return { kind: 'position', ...position };
    }
    const temperatures = parseTemperatures(line);
    if (temperatures && /^(T\d*|B):/.test(line)) {
        return { kind: 'temperature', temperatures };
    }
    if (line.startsWith('echo:')) {
        return { kind: 'echo', text: line.slice(5).trim() };
    }
    return { kind: 'other', text: line };
}

// --- Sending ------------------------------------------------------------------------------------------------------

/** Marlin's checksum: the bytes of the line XORed together. */
export function gcodeChecksum(text: string): number {
    let sum = 0;
    for (let i = 0; i < text.length; i++) {
        sum ^= text.charCodeAt(i) & 0xff;
    }
    return sum;
}

/** `N<n> <command>*<checksum>`, as Marlin checks it. */
export function numberedLine(n: number, command: string): string {
    const body = `N${n} ${command}`;
    return `${body}*${gcodeChecksum(body)}`;
}

/** A g-code line without its `;` comment and surrounding blanks; '' when nothing is left. */
export function cleanGcodeLine(line: string): string {
    const at = line.indexOf(';');
    return (at < 0 ? line : line.slice(0, at)).trim();
}

/** The lines of a g-code file to stream: comments, blank lines and M110 (the host numbers the lines) left out. */
export function gcodeLinesToStream(text: string): string[] {
    const out: string[] = [];
    for (const line of text.split(/\r?\n/)) {
        const clean = cleanGcodeLine(line);
        if (clean && !/^M110\b/i.test(clean)) {
            out.push(clean);
        }
    }
    return out;
}

/** The command word of a line (`G1`, `M109`), numbering left out; '' for none. */
export function gcodeCommand(line: string): string {
    const m = /^(?:N\d+\s+)?([GMT]\d+)/i.exec(line.trim());
    return m ? m[1].toUpperCase().replace(/^([GMT])0+(\d)/, '$1$2') : '';
}

/** The value of a parameter in a line (`S` in `M104 S210`); null when not given. */
export function gcodeParam(line: string, letter: string): number | null {
    const m = new RegExp(`\\s${letter}\\s*(-?\\d*\\.?\\d+)`, 'i').exec(` ${cleanGcodeLine(line).replace(/\*\d+$/, '')}`);
    return m ? Number(m[1]) : null;
}
