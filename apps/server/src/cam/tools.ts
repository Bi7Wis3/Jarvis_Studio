// The assistant's tools for the tool library: everything the library window does.

import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute } from 'node:path';
import { z } from 'zod';
import { isTurning, newTool, num, TOOL_TYPES, type CamTool } from '@jarvis/core/cam';
import type { StudioTool } from '../tools.js';
import { ToolStoreError, type ToolStore } from './toolStore.js';

const values = z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional();

const line = (t: CamTool): string => {
    const size = isTurning(t.type) ? `insert ${t.insert.shape ?? ''} IC ${t.insert.diameter ?? ''}` : `D${t.body.diameter ?? ''}`;
    return `  T${num(t.nc, 'number')} ${t.description || '(no description)'} | ${t.type} | ${size}${t.unit === 'inches' ? ' in' : ''} | id ${t.id}`;
};

export function camTools(store: ToolStore, onChange: () => void = () => { }): StudioTool[] {
    const changed = (text: string) => {
        onChange();
        return text;
    };
    const find = (library: string, id: string): CamTool => {
        const found = store.library(library).tools.find((t) => t.id === id);
        if (!found) {
            throw new ToolStoreError(`There is no tool ${id} in that library.`);
        }
        return found;
    };
    return [
        {
            name: 'cam_tools_list',
            description: 'Lists the CAM tool libraries and their cutting tools. With a library and a tool id, gives that tool in full.',
            schema: { library: z.string().optional(), id: z.string().optional() },
            run: ({ library, id }) => {
                if (library && id) {
                    return JSON.stringify(find(library, id));
                }
                const libraries = library ? [store.library(library)] : store.list();
                return libraries.length
                    ? libraries.map((l) => [`${l.name} (${l.tools.length} tools, ${l.holders.length} holders)`, ...l.tools.slice(0, 200).map(line),
                        ...(l.tools.length > 200 ? [`  ... ${l.tools.length - 200} more`] : [])].join('\n')).join('\n')
                    : 'There are no tool libraries yet.';
            },
        },
        {
            name: 'cam_tool_save',
            description: 'Adds a cutting tool to a library (give type) or changes one (give its id). Sizes use the keys of '
                + 'cam_tools_list: body (diameter, flute-length, shoulder-length, shaft-diameter, body-length, overall-length, '
                + 'number-of-flutes, corner-radius, taper-angle, tip-diameter), insert, turningHolder, turningSetup, motion '
                + '(spindle-rpm, cutting-feedrate, plunge-feedrate, ...), nc (number, ...). Only the keys given change.',
            schema: {
                library: z.string().describe('Name or id; made if it does not exist'),
                id: z.string().optional(),
                type: z.string().optional().describe(`For a new tool: ${TOOL_TYPES.join(', ')}`),
                description: z.string().optional(),
                unit: z.enum(['millimeters', 'inches']).optional(),
                nc: values, body: values, insert: values, turningHolder: values, turningSetup: values, motion: values,
            },
            run: (args) => {
                let library = store.list().find((l) => l.id === args.library || l.name.toLowerCase() === args.library.toLowerCase());
                if (!args.id && !TOOL_TYPES.includes(args.type)) {
                    throw new ToolStoreError(`Give a tool type: ${TOOL_TYPES.join(', ')}.`);
                }
                library ??= store.addLibrary(args.library);
                const base = args.id ? find(library.id, args.id) : newTool(args.type, randomUUID(), store.nextNumber(library.id));
                const tool: CamTool = { ...base, description: args.description ?? base.description, unit: args.unit ?? base.unit };
                for (const key of ['nc', 'body', 'insert', 'turningHolder', 'turningSetup', 'motion'] as const) {
                    tool[key] = { ...base[key], ...args[key] };
                }
                store.saveTool(library.id, tool);
                return changed(`Saved in ${library.name}:\n${line(tool)}`);
            },
        },
        {
            name: 'cam_tool_remove',
            description: 'Removes a cutting tool from a library. Only when the user asks for it.',
            schema: { library: z.string(), id: z.string() },
            run: ({ library, id }) => {
                const tool = find(library, id);
                store.removeTool(library, id);
                return changed(`Removed:\n${line(tool)}`);
            },
        },
        {
            name: 'cam_library_import',
            description: 'Imports a tool library file (.hsmlib) from this computer into the CAM tool libraries. Tools already there are kept.',
            schema: { path: z.string().describe('Absolute path of the .hsmlib file'), name: z.string().optional() },
            run: ({ path, name }) => {
                if (!isAbsolute(path) || extname(path).toLowerCase() !== '.hsmlib' || !statSync(path).isFile()) {
                    throw new ToolStoreError('Give the absolute path of an .hsmlib file.');
                }
                const r = store.importHsmlib(name || basename(path, extname(path)), readFileSync(path, 'utf8'));
                return changed(`Imported ${r.added} tools and ${r.holders} holders; ${r.skipped} were already there.`);
            },
        },
    ];
}
