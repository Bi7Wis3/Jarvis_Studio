// PrusaSlicer run headless from its command line: flat .ini profiles given with --load, the print's own settings as
// --key value overrides, and the plate as one 3MF (several model files would each be sliced alone into the same output,
// and --merge crashes it). Each copy is a build item whose transform puts it where the plate has it; --dont-arrange keeps
// those places (no --center, no --duplicate: either moves them). It writes progress as
// "NN => text" lines and reports some failures on stdout with exit code 0 and no file written, so both are checked.

import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { iniToText, listItems, type OptionCatalogue, type PrintOption, type PrintOverrides } from '@jarvis/core/print';
import { CatalogueCache } from './optionCatalogue.js';
import { plate3mf } from './plate3mf.js';
import type { FoundSlicer, SliceOutput, SliceRequest, Slicer } from './slicer.js';

const TIMEOUT_MS = 10 * 60 * 1000;
const PROGRESS = /^\s*(\d+)\s*=>\s*(.*)$/;
// "[2026-12-22 14:22:38.899719] [0x000070252c88c400] [error]   text"
const LOG_LINE = /^\[[^\]]*\]\s*\[[^\]]*\]\s*\[(\w+)\]\s*(.*)$/;

/** The command-line words of a slice of the plate in `input` (a 3MF), after the program's name. */
export function prusaArgs(request: Pick<SliceRequest, 'printer' | 'process' | 'filament' | 'overrides' | 'lifted' | 'output'>, input: string,
    catalogue?: OptionCatalogue | null): string[] {
    return ['--load', request.printer, '--load', request.process, '--load', request.filament, ...overrideArgs(request.overrides, catalogue),
        // Plain text g-code always: the preview reads it, and not every printer takes the binary form.
        '--no-binary-gcode',
        // Every copy where the plate puts it; one lifted off the bed stays up (it prints on supports).
        '--dont-arrange', ...(request.lifted ? ['--no-ensure-on-bed'] : []), '--export-gcode', '--output', request.output, input];
}

/**
 * The words of one setting in .ini form: a yes/no one as --key or --no-key, a text with its line breaks as they are
 * (the command line does not read \n), anything else as --key value (a list of texts in its .ini form, which it reads).
 * "nil" (not set) gives nothing.
 */
export function settingArgs(option: Pick<PrintOption, 'key' | 'type' | 'item'>, value: string): string[] {
    const flag = `--${option.key.replace(/_/g, '-')}`;
    const type = option.type === 'list' ? option.item ?? 'string' : option.type;
    if (value.trim() === 'nil') {
        return [];
    }
    if (type === 'bool') {
        const first = option.type === 'list' ? listItems(value, 'bool')[0] : value.trim();
        return [first === '1' ? flag : `--no-${flag.slice(2)}`];
    }
    if (option.type === 'string' || option.type === 'text') {
        return [flag, iniToText(value)];
    }
    return [flag, value];
}

export function overrideArgs(o: PrintOverrides, catalogue?: OptionCatalogue | null): string[] {
    const args: string[] = [];
    if (o.layerHeight !== undefined) {
        args.push('--layer-height', String(o.layerHeight));
    }
    if (o.infill !== undefined) {
        args.push('--fill-density', `${o.infill}%`);
    }
    if (o.supports !== undefined) {
        args.push(o.supports ? '--support-material' : '--no-support-material');
        if (o.supports) {
            // Supports wherever overhangs need them, not only inside support enforcers (there are none).
            args.push('--support-material-auto');
        }
    }
    if (o.brim !== undefined) {
        args.push('--brim-width', String(o.brim));
    }
    for (const [key, value] of Object.entries(o.more ?? {})) {
        // Checked against the catalogue when saved; one the slicer no longer knows is passed as it is.
        const option = catalogue?.options.find((c) => c.key === key) ?? { key, type: 'string' as const };
        args.push(...settingArgs(option, value));
    }
    return args;
}

const executable = (path: string): boolean => {
    try {
        accessSync(path, constants.X_OK);
        return statSync(path).isFile();
    } catch {
        return false;
    }
};

/** Where the program is: JARVIS_PRUSA_SLICER, else on PATH, else the copy unpacked for the studio. */
export function locatePrusaSlicer(env: NodeJS.ProcessEnv = process.env): string | null {
    if (env.JARVIS_PRUSA_SLICER) {
        return executable(env.JARVIS_PRUSA_SLICER) ? env.JARVIS_PRUSA_SLICER : null;
    }
    const names = process.platform === 'win32' ? ['prusa-slicer-console.exe', 'prusa-slicer.exe'] : ['prusa-slicer', 'PrusaSlicer'];
    for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
        for (const name of names) {
            if (executable(join(dir, name))) {
                return join(dir, name);
            }
        }
    }
    const unpacked = join(homedir(), '.cache', 'jarvis-print', 'prusa-slicer');
    return executable(unpacked) ? unpacked : null;
}

/** "error" lines of the slicer's log, without their time stamps, else its last plain lines. */
export function slicerError(stdout: string, stderr: string): string {
    const logged = (text: string) => text.split('\n').map((l) => LOG_LINE.exec(l.trim())).filter((m): m is RegExpExecArray => !!m);
    const errors = [...logged(stderr), ...logged(stdout)].filter((m) => m[1] === 'error' || m[1] === 'fatal').map((m) => m[2].trim());
    const plain = [...stdout.split('\n'), ...stderr.split('\n')].map((l) => l.trim())
        .filter((l) => l && !PROGRESS.test(l) && !LOG_LINE.test(l) && !/^Slicing result exported/.test(l));
    const said = [...new Set([...errors, ...plain])];
    return said.length ? said.slice(-3).join(' ') : 'The slicer stopped without saying why';
}

export class PrusaSlicer implements Slicer {
    readonly id = 'prusaslicer';
    readonly name = 'PrusaSlicer';
    readonly install = 'sudo apt install prusa-slicer';
    private known: { path: string; stamp: number; found: FoundSlicer | null } | null = null;
    private options = new CatalogueCache();

    constructor(private env: NodeJS.ProcessEnv = process.env) { }

    find(): FoundSlicer | null {
        const path = locatePrusaSlicer(this.env);
        if (!path) {
            return null;
        }
        const stamp = statSync(path).mtimeMs;
        if (this.known?.path === path && this.known.stamp === stamp) {
            return this.known.found;
        }
        // It has no --version: the first line of its help names it.
        const run = spawnSync(path, ['--help'], { encoding: 'utf8', timeout: 20000 });
        const found = run.error ? null : { path, version: /PrusaSlicer-([^\s+]+)/.exec(run.stdout ?? '')?.[1] ?? 'unknown' };
        this.known = { path, stamp, found };
        return found;
    }

    catalogue(): OptionCatalogue | null {
        const found = this.find();
        return found && this.known ? this.options.get(found.path, this.known.stamp, found.version) : null;
    }

    slice(request: SliceRequest): Promise<SliceOutput> {
        const found = this.find();
        if (!found) {
            return Promise.reject(new Error(`PrusaSlicer was not found. Install it with: ${this.install}`));
        }
        if (request.signal?.aborted) {
            return Promise.reject(new Error('Slicing was cancelled'));
        }
        const input = join(request.workDir, 'plate.3mf');
        writeFileSync(input, plate3mf(request.parts));
        return new Promise((resolve, reject) => {
            const child = spawn(found.path, prusaArgs(request, input, request.overrides.more ? this.catalogue() : null), { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
            let stdout = '';
            let stderr = '';
            let partial = '';
            let stopped: string | null = null;
            const stop = (why: string) => {
                stopped ??= why;
                child.kill('SIGTERM');
                setTimeout(() => child.exitCode === null && child.signalCode === null && child.kill('SIGKILL'), 2000).unref();
            };
            const timeout = request.timeoutMs ?? TIMEOUT_MS;
            const timer = setTimeout(() => stop(`The slicer took longer than ${Math.round(timeout / 60000) || 1} min and was stopped`), timeout);
            const abort = () => stop('Slicing was cancelled');
            request.signal?.addEventListener('abort', abort, { once: true });
            child.stdout.setEncoding('utf8');
            child.stderr.setEncoding('utf8');
            child.stdout.on('data', (chunk: string) => {
                stdout += chunk;
                partial += chunk;
                const lines = partial.split('\n');
                partial = lines.pop() ?? '';
                for (const line of lines) {
                    const m = PROGRESS.exec(line);
                    if (m) {
                        request.onProgress?.(Number(m[1]), m[2].trim());
                    }
                }
            });
            child.stderr.on('data', (chunk: string) => {
                stderr += chunk;
            });
            const done = () => {
                clearTimeout(timer);
                request.signal?.removeEventListener('abort', abort);
            };
            child.on('error', (error) => {
                done();
                reject(new Error(`PrusaSlicer could not be started: ${error.message}`));
            });
            child.on('close', (code) => {
                done();
                if (stopped) {
                    reject(new Error(stopped));
                } else if (code !== 0 || !existsSync(request.output)) {
                    reject(new Error(slicerError(stdout, stderr)));
                } else {
                    const warnings = stderr.split('\n').map((l) => LOG_LINE.exec(l.trim())).filter((m): m is RegExpExecArray => !!m && m[1] === 'warning').map((m) => m[2].trim());
                    resolve({ file: request.output, warnings: [...new Set(warnings)] });
                }
            });
        });
    }
}
