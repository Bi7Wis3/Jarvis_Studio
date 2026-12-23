// Slicer profiles on this computer, apart from any project: one flat PrusaSlicer .ini file per profile, in a folder
// per kind (printer, process, filament). The file name is the profile's name. The studio's own profiles (defaults/)
// are copied in the first time; one the owner deletes or changes stays so.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    formatIni, iniValueProblem, iniValues, parseIni, PROFILE_KINDS, profileSummary, withIniValues, type PrintProfile, type PrintProfileKind,
} from '@jarvis/core/print';
import { PROJECTS_DIR } from '../paths.js';

export class ProfileError extends Error {}

export const DEFAULT_PROFILES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'defaults');
const SEEDED = '.seeded.json';
const MAX_NAME = 120;

export function isProfileKind(kind: string): kind is PrintProfileKind {
    return (PROFILE_KINDS as readonly string[]).includes(kind);
}

/** A profile name as a file name, or the reason it cannot be one. */
export function checkedName(name: string): string {
    const clean = name.trim();
    if (!clean) {
        throw new ProfileError('The profile needs a name');
    }
    if (/[/\\]/.test(clean) || /[\u0000-\u001f]/.test(clean)) {
        throw new ProfileError('A profile name cannot have / or \\ in it');
    }
    if (clean.startsWith('.')) {
        throw new ProfileError('A profile name cannot start with a dot');
    }
    if (clean.length > MAX_NAME) {
        throw new ProfileError(`A profile name can be at most ${MAX_NAME} characters long`);
    }
    return clean;
}

export interface ProfileDetail {
    profile: PrintProfile;
    /** Every key of the file, as text. */
    values: Record<string, string>;
}

export type ProfileList = Record<PrintProfileKind, PrintProfile[]>;

export class PrintProfileStore {
    private seeded = false;

    constructor(readonly root = process.env.JARVIS_PRINT_PROFILES ?? join(PROJECTS_DIR, '.studio', 'print'), private defaults = DEFAULT_PROFILES_DIR) { }

    /** Copies in the studio's profiles not copied before; never over a file that is there. */
    private seed(): void {
        if (this.seeded) {
            return;
        }
        this.seeded = true;
        const record = join(this.root, SEEDED);
        let done: string[] = [];
        try {
            done = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) as string[] : [];
        } catch {
            done = [];
        }
        const now = new Set(done);
        for (const kind of PROFILE_KINDS) {
            mkdirSync(join(this.root, kind), { recursive: true });
            const from = join(this.defaults, kind);
            for (const file of existsSync(from) ? readdirSync(from).filter((f) => f.endsWith('.ini')) : []) {
                const key = `${kind}/${file}`;
                if (now.has(key)) {
                    continue;
                }
                const to = join(this.root, kind, file);
                if (!existsSync(to)) {
                    copyFileSync(join(from, file), to);
                }
                now.add(key);
            }
        }
        if (now.size !== done.length) {
            writeFileSync(record, JSON.stringify([...now].sort()));
        }
    }

    private dir(kind: string): string {
        if (!isProfileKind(kind)) {
            throw new ProfileError(`There is no kind of profile "${kind}": use printer, process or filament`);
        }
        this.seed();
        return join(this.root, kind);
    }

    /** The file of a profile, which must exist. */
    file(kind: PrintProfileKind, name: string): string {
        const path = join(this.dir(kind), `${checkedName(name)}.ini`);
        if (!existsSync(path)) {
            throw new ProfileError(`There is no ${kind} profile "${name}"`);
        }
        return path;
    }

    names(kind: PrintProfileKind): string[] {
        return readdirSync(this.dir(kind)).filter((f) => f.endsWith('.ini') && !f.startsWith('.')).map((f) => f.slice(0, -4))
            .sort((a, b) => a.localeCompare(b));
    }

    list(): ProfileList {
        const out = {} as ProfileList;
        for (const kind of PROFILE_KINDS) {
            out[kind] = this.names(kind).flatMap((name) => {
                try {
                    return [this.read(kind, name).profile];
                } catch {
                    return [];
                }
            });
        }
        return out;
    }

    read(kind: PrintProfileKind, name: string): ProfileDetail {
        const values = iniValues(parseIni(readFileSync(this.file(kind, name), 'utf8')));
        return { profile: profileSummary(kind, checkedName(name), values), values };
    }

    /** Sets keys of a profile, making it when there is none of that name. Other keys and comments stay as they are. */
    save(kind: PrintProfileKind, name: string, values: Record<string, string | number | boolean>): ProfileDetail {
        const clean = checkedName(name);
        const path = join(this.dir(kind), `${clean}.ini`);
        const text: Record<string, string> = {};
        for (const [key, value] of Object.entries(values)) {
            const v = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
            const problem = iniValueProblem(key, v);
            if (problem) {
                throw new ProfileError(problem);
            }
            text[key] = v;
        }
        const base = existsSync(path) ? parseIni(readFileSync(path, 'utf8')) : { lines: [] };
        this.write(path, formatIni(withIniValues(base, text)));
        return this.read(kind, clean);
    }

    /** A new profile of these values; refused when there is one of that name already (in any capitals). */
    create(kind: PrintProfileKind, name: string, values: Record<string, string>): ProfileDetail {
        const clean = checkedName(name);
        if (this.names(kind).some((n) => n.toLowerCase() === clean.toLowerCase())) {
            throw new ProfileError(`There is already a ${kind} profile "${clean}"`);
        }
        return this.save(kind, clean, values);
    }

    rename(kind: PrintProfileKind, name: string, to: string): string {
        const from = this.file(kind, name);
        const clean = checkedName(to);
        const target = join(this.dir(kind), `${clean}.ini`);
        if (clean === name.trim()) {
            return clean;
        }
        // Only the same name in other capitals may be renamed onto itself (case-insensitive disks).
        if (existsSync(target) && clean.toLowerCase() !== name.trim().toLowerCase()) {
            throw new ProfileError(`There is already a ${kind} profile "${clean}"`);
        }
        renameSync(from, target);
        return clean;
    }

    remove(kind: PrintProfileKind, name: string): void {
        rmSync(this.file(kind, name));
    }

    /** A copy of a profile under a new name ("<name> copy" when none is given). */
    duplicate(kind: PrintProfileKind, name: string, to?: string): string {
        const from = this.file(kind, name);
        const taken = new Set(this.names(kind).map((n) => n.toLowerCase()));
        let clean = to !== undefined ? checkedName(to) : `${name.trim()} copy`;
        if (to === undefined) {
            for (let i = 2; taken.has(clean.toLowerCase()); i++) {
                clean = `${name.trim()} copy ${i}`;
            }
        } else if (taken.has(clean.toLowerCase())) {
            throw new ProfileError(`There is already a ${kind} profile "${clean}"`);
        }
        this.write(join(this.dir(kind), `${checkedName(clean)}.ini`), readFileSync(from, 'utf8'));
        return clean;
    }

    /** Written beside the file and renamed over it, so a crash never leaves half a profile. */
    private write(path: string, text: string): void {
        const temp = `${path}.${process.pid}.tmp`;
        writeFileSync(temp, text);
        renameSync(temp, path);
    }
}
