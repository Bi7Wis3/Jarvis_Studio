// PrusaSlicer's flat .ini profile files: `key = value` lines, comments starting with # or ;. Lines are kept in order,
// comments and keys we do not know included, so a file read and written again changes only what was set.

export type IniLine = { key: string; value: string } | { text: string };

export interface IniFile {
    lines: IniLine[];
}

export function parseIni(text: string): IniFile {
    const lines: IniLine[] = [];
    const raw = text.replace(/\r\n?/g, '\n').split('\n');
    // A file ending in a newline has no last line of its own.
    if (raw.length && raw[raw.length - 1] === '') {
        raw.pop();
    }
    for (const line of raw) {
        const trimmed = line.trim();
        const at = line.indexOf('=');
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';') || at < 0 || !line.slice(0, at).trim()) {
            lines.push({ text: line });
        } else {
            lines.push({ key: line.slice(0, at).trim(), value: line.slice(at + 1).trim() });
        }
    }
    return { lines };
}

export function formatIni(file: IniFile): string {
    return file.lines.map((l) => 'key' in l ? `${l.key} = ${l.value}` : l.text).join('\n') + '\n';
}

/** Every key's value (the last one where a key is given twice, as PrusaSlicer reads it). */
export function iniValues(file: IniFile): Record<string, string> {
    const out: Record<string, string> = {};
    for (const l of file.lines) {
        if ('key' in l) {
            out[l.key] = l.value;
        }
    }
    return out;
}

/** The file with these keys set: changed where they are, added at the end where they are not. */
export function withIniValues(file: IniFile, values: Record<string, string>): IniFile {
    const left = new Map(Object.entries(values));
    const lines = file.lines.map((l) => {
        if ('key' in l && left.has(l.key)) {
            const value = left.get(l.key)!;
            left.delete(l.key);
            return { key: l.key, value };
        }
        return l;
    });
    for (const [key, value] of left) {
        lines.push({ key, value });
    }
    return { lines };
}

/** The file without these keys. */
export function withoutIniKeys(file: IniFile, keys: string[]): IniFile {
    const gone = new Set(keys);
    return { lines: file.lines.filter((l) => !('key' in l) || !gone.has(l.key)) };
}

/** Values keep to one line: a line break would start a new key. */
export function iniValueProblem(key: string, value: string): string | null {
    if (!/^[a-z0-9_]+$/i.test(key)) {
        return `"${key}" is not a setting name`;
    }
    if (/[\r\n]/.test(value)) {
        return `The value of ${key} must be on one line (write a line break as \\n)`;
    }
    return null;
}
