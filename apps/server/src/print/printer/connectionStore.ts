// Saved printer addresses, on this computer apart from any project: one small JSON file. Nothing is seeded: the
// owner types the address. Addresses are private: never logged.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import type { PrinterConnection } from '@jarvis/core/print';
import { PROJECTS_DIR } from '../../paths.js';

const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const MAX_NAME = 80;

/** A host and port as given, checked: a plain hostname or IP address, and a port from 1 to 65535. */
export function checkedAddress(host: unknown, port: unknown): { host: string; port: number } {
    const h = typeof host === 'string' ? host.trim() : '';
    if (!h) {
        throw new Error('Give the printer\'s address (a hostname or IP address)');
    }
    // All-digit dotted names must be real IPv4 addresses.
    const ok = isIP(h) !== 0 || (HOSTNAME.test(h) && !/^[\d.]+$/.test(h));
    if (!ok) {
        throw new Error('The address must be a plain hostname or IP address, without a port, path or spaces');
    }
    const p = typeof port === 'string' && port.trim() ? Number(port) : port;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > 65535) {
        throw new Error('The port must be a whole number from 1 to 65535');
    }
    return { host: h, port: p };
}

export function checkedName(name: unknown): string {
    const n = typeof name === 'string' ? name.trim() : '';
    if (!n) {
        return 'Printer';
    }
    if (n.length > MAX_NAME || /[\u0000-\u001f]/.test(n)) {
        throw new Error(`A printer name can be at most ${MAX_NAME} characters, on one line`);
    }
    return n;
}

export class PrinterConnectionStore {
    constructor(readonly file = process.env.JARVIS_PRINTERS_FILE ?? join(PROJECTS_DIR, '.studio', 'print', 'printers.json')) { }

    /** Told of each connection removed (the printers that offered it then offer none). */
    onRemove: ((id: string) => void) | null = null;

    list(): PrinterConnection[] {
        if (!existsSync(this.file)) {
            return [];
        }
        try {
            const data = JSON.parse(readFileSync(this.file, 'utf8')) as { printers?: PrinterConnection[] };
            return Array.isArray(data.printers) ? data.printers : [];
        } catch {
            throw new Error('The saved printers file cannot be read');
        }
    }

    get(id: string): PrinterConnection {
        const found = this.list().find((c) => c.id === id);
        if (!found) {
            throw new Error('There is no saved printer of that id');
        }
        return found;
    }

    /** Adds a printer, or changes the one with this id. */
    save(input: { id?: unknown; name?: unknown; host?: unknown; port?: unknown }): PrinterConnection {
        const { host, port } = checkedAddress(input.host, input.port);
        const name = checkedName(input.name);
        const list = this.list();
        const id = typeof input.id === 'string' && input.id ? input.id : randomUUID();
        const at = list.findIndex((c) => c.id === id);
        if (typeof input.id === 'string' && input.id && at < 0) {
            throw new Error('There is no saved printer of that id');
        }
        const connection = { id, name, host, port };
        if (at >= 0) {
            list[at] = connection;
        } else {
            list.push(connection);
        }
        this.write(list);
        return connection;
    }

    remove(id: string): void {
        const list = this.list();
        if (!list.some((c) => c.id === id)) {
            throw new Error('There is no saved printer of that id');
        }
        this.write(list.filter((c) => c.id !== id));
        this.onRemove?.(id);
    }

    private write(list: PrinterConnection[]): void {
        mkdirSync(dirname(this.file), { recursive: true });
        const temp = `${this.file}.tmp`;
        writeFileSync(temp, `${JSON.stringify({ printers: list }, null, 4)}\n`, { mode: 0o600 });
        renameSync(temp, this.file);
    }
}
