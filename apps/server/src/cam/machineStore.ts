// The machines on this computer: one JSON file, independent of any project.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { MACHINE_POSTS, type Machine } from '@jarvis/core/cam';
import { PROJECTS_DIR } from '../paths.js';

const n = z.number().finite().min(0);
export const machineSchema = z.object({
    id: z.string().min(1).max(100), name: z.string().min(1).max(100), maker: z.string().max(100), kind: z.literal('milling'),
    travel: z.tuple([n, n, n]), maxRpm: n, maxFeed: n.default(0), post: z.enum(MACHINE_POSTS),
});

export class MachineStore {
    private machines: Machine[] = [];

    constructor(readonly file = process.env.JARVIS_CAM_MACHINES ?? join(PROJECTS_DIR, '.studio', 'cam-machines.json')) {
        if (existsSync(file)) {
            const parsed = z.array(machineSchema).safeParse(JSON.parse(readFileSync(file, 'utf8')));
            if (!parsed.success) {
                throw new Error(`The machine list ${file} cannot be read: ${parsed.error.issues[0].message}`);
            }
            this.machines = parsed.data;
        }
    }

    list = (): Machine[] => this.machines;

    find = (id: string | undefined): Machine | null => this.machines.find((m) => m.id === id) ?? null;

    private write(): void {
        mkdirSync(dirname(this.file), { recursive: true });
        writeFileSync(`${this.file}.tmp`, JSON.stringify(this.machines, null, 2));
        renameSync(`${this.file}.tmp`, this.file);
    }

    save(input: unknown): Machine {
        const parsed = machineSchema.safeParse(input);
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new Error(`${issue.path.join(' ')}: ${issue.message}`);
        }
        const machine = parsed.data;
        if (this.machines.some((m) => m.id !== machine.id && m.name === machine.name)) {
            throw new Error(`There is already a machine named ${machine.name}`);
        }
        this.machines = this.machines.some((m) => m.id === machine.id) ? this.machines.map((m) => m.id === machine.id ? machine : m) : [...this.machines, machine];
        this.write();
        return machine;
    }

    remove(id: string): void {
        if (!this.find(id)) {
            throw new Error('There is no such machine');
        }
        this.machines = this.machines.filter((m) => m.id !== id);
        this.write();
    }
}
