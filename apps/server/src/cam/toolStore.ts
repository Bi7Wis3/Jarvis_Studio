// The tool library on this computer: one JSON file, independent of any project.

import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
    num, readHsmlib, TOOL_TYPES, toolProblem, type CamTool, type LibraryHolder, type ToolLibrary,
} from '@jarvis/core/cam';
import { PROJECTS_DIR } from '../paths.js';

export class ToolStoreError extends Error {}

const params = z.record(z.string(), z.union([z.number(), z.string(), z.boolean()]));
const sections = z.array(z.object({ diameter: z.number().min(0), length: z.number().min(0) })).max(500);
const holder = z.object({
    description: z.string(),
    vendor: z.string().optional(),
    productId: z.string().optional(),
    comment: z.string().optional(),
    sections,
});
const unit = z.enum(['millimeters', 'inches']);
const id = z.string().min(1).max(100);

export const toolSchema = z.object({
    id,
    type: z.string().min(1),
    unit,
    description: z.string(),
    comment: z.string(),
    vendor: z.string(),
    productId: z.string(),
    material: z.string(),
    coolant: z.string(),
    nc: params,
    body: params,
    holder: holder.nullable(),
    insert: params,
    turningHolder: params,
    turningSetup: params,
    motion: params,
});
export const holderSchema = holder.extend({ id, unit });

export interface ImportResult {
    library: string;
    added: number;
    holders: number;
    /** Entries already in the library, left as they are. */
    skipped: number;
}

export class ToolStore {
    private libraries: ToolLibrary[] = [];
    private broken: string | null = null;

    constructor(readonly file = process.env.JARVIS_CAM_FILE ?? join(PROJECTS_DIR, '.studio', 'cam-tools.json')) {
        if (!existsSync(file)) {
            return;
        }
        try {
            const data = JSON.parse(readFileSync(file, 'utf8')) as { libraries?: ToolLibrary[] };
            if (!Array.isArray(data.libraries)) {
                throw new Error('no libraries in it');
            }
            this.libraries = data.libraries;
        } catch (error) {
            // Saving over a file that cannot be read would lose the tools in it.
            this.broken = `The tool library file ${file} cannot be read (${error instanceof Error ? error.message : 'error'}). Repair or move it first.`;
        }
    }

    list(): ToolLibrary[] {
        if (this.broken) {
            throw new ToolStoreError(this.broken);
        }
        return this.libraries;
    }

    /** A library by id or name. */
    library(key: string): ToolLibrary {
        const found = this.list().find((l) => l.id === key) ?? this.libraries.find((l) => l.name.toLowerCase() === key.toLowerCase());
        if (!found) {
            throw new ToolStoreError(`There is no tool library "${key}".`);
        }
        return found;
    }

    private freeName(name: string, but?: string): string {
        const clean = name.trim().slice(0, 100);
        if (!clean) {
            throw new ToolStoreError('The library needs a name.');
        }
        if (this.list().some((l) => l.id !== but && l.name.toLowerCase() === clean.toLowerCase())) {
            throw new ToolStoreError(`There is already a library "${clean}".`);
        }
        return clean;
    }

    addLibrary(name: string): ToolLibrary {
        const library: ToolLibrary = { id: randomUUID(), name: this.freeName(name), tools: [], holders: [] };
        this.libraries.push(library);
        this.save();
        return library;
    }

    renameLibrary(key: string, name: string): void {
        const library = this.library(key);
        library.name = this.freeName(name, library.id);
        this.save();
    }

    removeLibrary(key: string): void {
        const library = this.library(key);
        this.libraries = this.libraries.filter((l) => l !== library);
        this.save();
    }

    /** Adds a tool, or replaces the one with the same id. */
    saveTool(key: string, input: unknown): CamTool {
        const library = this.library(key);
        const parsed = toolSchema.safeParse(input);
        if (!parsed.success) {
            throw new ToolStoreError(`The tool is not complete: ${parsed.error.issues[0].path.join('.')} ${parsed.error.issues[0].message}`);
        }
        const tool: CamTool = parsed.data;
        const at = library.tools.findIndex((t) => t.id === tool.id);
        // An imported tool of a type the app does not draw can still be edited, but no new one of such a type is made.
        if (!TOOL_TYPES.includes(tool.type) && library.tools[at]?.type !== tool.type) {
            throw new ToolStoreError(`"${tool.type}" is not a tool type.`);
        }
        const problem = toolProblem(tool);
        if (problem) {
            throw new ToolStoreError(problem);
        }
        if (at < 0) {
            library.tools.push(tool);
        } else {
            library.tools[at] = tool;
        }
        this.save();
        return tool;
    }

    removeTool(key: string, toolId: string): void {
        const library = this.library(key);
        const rest = library.tools.filter((t) => t.id !== toolId);
        if (rest.length === library.tools.length) {
            throw new ToolStoreError('That tool is not in the library.');
        }
        library.tools = rest;
        this.save();
    }

    saveHolder(key: string, input: unknown): LibraryHolder {
        const library = this.library(key);
        const parsed = holderSchema.safeParse(input);
        if (!parsed.success || !parsed.data.description.trim() || !parsed.data.sections.length) {
            throw new ToolStoreError('A holder needs a description and at least one section.');
        }
        const at = library.holders.findIndex((h) => h.id === parsed.data.id);
        if (at < 0) {
            library.holders.push(parsed.data);
        } else {
            library.holders[at] = parsed.data;
        }
        this.save();
        return parsed.data;
    }

    removeHolder(key: string, holderId: string): void {
        const library = this.library(key);
        library.holders = library.holders.filter((h) => h.id !== holderId);
        this.save();
    }

    /** Reads an .hsmlib file into the library of that name, making it if needed. Entries already there are kept. */
    importHsmlib(name: string, xml: string): ImportResult {
        const read = readHsmlib(xml, randomUUID);
        if (!read.tools.length && !read.holders.length) {
            throw new ToolStoreError('The file holds no tools or holders.');
        }
        const clean = name.trim().slice(0, 100);
        const library = this.list().find((l) => l.name.toLowerCase() === clean.toLowerCase()) ?? this.addLibrary(clean);
        const have = new Set([...library.tools, ...library.holders].map((x) => x.id));
        const tools = read.tools.filter((t) => !have.has(t.id));
        const holders = read.holders.filter((h) => !have.has(h.id));
        library.tools.push(...tools);
        library.holders.push(...holders);
        this.save();
        return { library: library.id, added: tools.length, holders: holders.length, skipped: read.tools.length + read.holders.length - tools.length - holders.length };
    }

    /** The next unused tool number in a library. */
    nextNumber(key: string): number {
        return this.library(key).tools.reduce((n, t) => Math.max(n, num(t.nc, 'number')), 0) + 1;
    }

    /** Written beside the file and renamed over it, so a crash never leaves half a library. */
    private save(): void {
        mkdirSync(dirname(this.file), { recursive: true });
        const temp = `${this.file}.${process.pid}.tmp`;
        const fd = openSync(temp, 'w');
        try {
            writeSync(fd, JSON.stringify({ version: 1, libraries: this.libraries }));
        } finally {
            closeSync(fd);
        }
        renameSync(temp, this.file);
    }
}
