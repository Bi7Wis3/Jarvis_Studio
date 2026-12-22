// The installed PrusaSlicer's settings: its --help-fff (names, units, choices, its own help text) and the defaults
// --save writes, read once per program file (again when the file changes) and kept in memory.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCatalogue, iniValues, parseIni, parseSlicerHelp, type OptionCatalogue } from '@jarvis/core/print';

/** The catalogue of the program at `path`; throws in plain words when it cannot be read. */
export function readCatalogue(path: string, version: string): OptionCatalogue {
    const help = spawnSync(path, ['--help-fff'], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
    if (help.error || !help.stdout) {
        throw new Error(`The settings of PrusaSlicer could not be read: ${help.error?.message ?? 'it printed no help'}`);
    }
    const entries = parseSlicerHelp(help.stdout);
    const temp = mkdtempSync(join(tmpdir(), 'jarvis-print-options-'));
    let defaults: Record<string, string>;
    try {
        const file = join(temp, 'defaults.ini');
        const save = spawnSync(path, ['--save', file], { cwd: temp, encoding: 'utf8', timeout: 30000 });
        defaults = save.error ? {} : iniValues(parseIni(readFileSync(file, 'utf8')));
    } catch {
        defaults = {};
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
    if (!Object.keys(defaults).length) {
        // Without the saved defaults, the help's own are used.
        defaults = Object.fromEntries(entries.map((e) => [e.key, e.default ?? '']));
    }
    return buildCatalogue(version, entries, defaults);
}

/** Reads the catalogue again only when the program found is another file or has changed. */
export class CatalogueCache {
    private kept: { path: string; stamp: number; catalogue: OptionCatalogue } | null = null;

    get(path: string, stamp: number, version: string): OptionCatalogue {
        if (this.kept?.path === path && this.kept.stamp === stamp) {
            return this.kept.catalogue;
        }
        const catalogue = readCatalogue(path, version);
        this.kept = { path, stamp, catalogue };
        return catalogue;
    }
}
