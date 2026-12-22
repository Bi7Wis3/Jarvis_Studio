// A pretend Marlin printer on 127.0.0.1 for the tests: answers `ok` to everything, its firmware to M115,
// temperatures to M105 and the position to M114, checks line numbers and checksums, and can be told to ask for a
// line again, to be slow and busy, to hold a command, or to drop the link.

import { createServer, type Server, type Socket } from 'node:net';
import { gcodeChecksum, gcodeCommand, gcodeParam } from '@jarvis/core/print';

export interface FakeMarlinOptions {
    /** Cap:AUTOREPORT_TEMP:1 in the M115 answer. */
    autoreport?: boolean;
    autolevel?: boolean;
    /** Say `start` and a greeting when the link opens, as a board that resets does. */
    greet?: boolean;
    /** ms before answering each command. */
    delay?: number;
}

export class FakeMarlin {
    private server: Server;
    private socket: Socket | null = null;
    /** Every line received, as written. */
    readonly received: string[] = [];
    /** Lines with a wrong checksum or out-of-order number. */
    readonly problems: string[] = [];
    position = { x: 0, y: 0, z: 0, e: 0 };
    nozzle = { current: 21, target: 0 };
    bed = { current: 20, target: 0 };
    relative = false;
    private lastN = 0;
    private resendOnce = new Set<number>();
    private slow = new Map<string, number>();
    private held = new Map<string, () => void>();
    private holding = new Set<string>();
    private dropAtLine: number | null = null;
    private buffer = '';
    private chain = Promise.resolve();
    port = 0;

    constructor(private options: FakeMarlinOptions = {}) {
        this.server = createServer((socket) => this.accept(socket));
    }

    async start(): Promise<number> {
        await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
        const address = this.server.address();
        this.port = typeof address === 'object' && address ? address.port : 0;
        return this.port;
    }

    async stop(): Promise<void> {
        this.socket?.destroy();
        await new Promise<void>((resolve) => this.server.close(() => resolve()));
    }

    /** Answers line n with a checksum error and `Resend: n` the first time it comes. */
    resend(n: number): void {
        this.resendOnce.add(n);
    }

    /** Takes ms over a command (G28 ...), saying `busy: processing` meanwhile. */
    slowly(command: string, ms: number): void {
        this.slow.set(command, ms);
    }

    /** Leaves a command unanswered until released. */
    hold(command: string): void {
        this.holding.add(command);
    }

    release(command: string): void {
        this.holding.delete(command);
        this.held.get(command)?.();
        this.held.delete(command);
    }

    /** Drops the link when this numbered line comes. */
    dropAt(line: number): void {
        this.dropAtLine = line;
    }

    drop(): void {
        this.socket?.destroy();
    }

    /** Says something unasked. */
    say(line: string): void {
        this.socket?.write(`${line}\n`);
    }

    /** The commands received, numbering and checksums left out. */
    commands(): string[] {
        return this.received.map((l) => l.replace(/^N\d+\s+/, '').replace(/\*\d+$/, ''));
    }

    private accept(socket: Socket): void {
        this.socket = socket;
        socket.setEncoding('latin1');
        socket.on('error', () => { });
        if (this.options.greet) {
            socket.write('start\necho:Marlin 2.1.2\necho: Last Updated: 2023-01-01\n');
        }
        socket.on('data', (chunk: string) => {
            this.buffer += chunk;
            let at: number;
            while ((at = this.buffer.indexOf('\n')) >= 0) {
                const line = this.buffer.slice(0, at).trim();
                this.buffer = this.buffer.slice(at + 1);
                if (line) {
                    this.received.push(line);
                    // One at a time, in order, as Marlin's queue does.
                    this.chain = this.chain.then(() => this.answer(socket, line));
                }
            }
        });
    }

    private async answer(socket: Socket, raw: string): Promise<void> {
        const write = (text: string) => {
            if (!socket.destroyed) {
                socket.write(`${text}\n`);
            }
        };
        let line = raw;
        const numbered = /^N(\d+)\s+(.*)\*(\d+)$/.exec(raw);
        if (numbered) {
            const n = Number(numbered[1]);
            const body = raw.slice(0, raw.lastIndexOf('*'));
            if (this.dropAtLine === n) {
                socket.destroy();
                return;
            }
            if (this.resendOnce.has(n)) {
                this.resendOnce.delete(n);
                write(`Error:checksum mismatch, Last Line: ${this.lastN}`);
                write(`Resend: ${this.lastN + 1}`);
                write('ok');
                return;
            }
            if (gcodeChecksum(body) !== Number(numbered[3])) {
                this.problems.push(`checksum ${raw}`);
            }
            line = numbered[2];
            if (/^M110\b/.test(line)) {
                this.lastN = n;
            } else if (n !== this.lastN + 1) {
                this.problems.push(`number ${raw} after ${this.lastN}`);
            } else {
                this.lastN = n;
            }
        }
        const command = gcodeCommand(line);
        if (this.options.delay) {
            await new Promise((r) => setTimeout(r, this.options.delay));
        }
        const slow = this.slow.get(command);
        if (slow) {
            const until = Date.now() + slow;
            while (Date.now() < until) {
                write('echo:busy: processing');
                await new Promise((r) => setTimeout(r, Math.min(100, slow)));
            }
        }
        if (this.holding.has(command)) {
            await new Promise<void>((resolve) => this.held.set(command, resolve));
        }
        if (socket.destroyed) {
            return;
        }
        const S = gcodeParam(line, 'S');
        switch (command) {
            case 'M115':
                write('FIRMWARE_NAME:Marlin 2.1.2 (Github) SOURCE_CODE_URL:github.com/MarlinFirmware/Marlin PROTOCOL_VERSION:1.0 MACHINE_TYPE:Fake EXTRUDER_COUNT:1');
                write(`Cap:AUTOREPORT_TEMP:${this.options.autoreport ? 1 : 0}`);
                write(`Cap:AUTOLEVEL:${this.options.autolevel === false ? 0 : 1}`);
                write('Cap:EMERGENCY_PARSER:1');
                break;
            case 'M105':
                write(`ok T:${this.nozzle.current.toFixed(1)} /${this.nozzle.target.toFixed(1)} B:${this.bed.current.toFixed(1)} /${this.bed.target.toFixed(1)} @:0 B@:0`);
                return;
            case 'M104':
                this.nozzle.target = S ?? 0;
                break;
            case 'M140':
                this.bed.target = S ?? 0;
                break;
            case 'G90':
                this.relative = false;
                break;
            case 'G91':
                this.relative = true;
                break;
            case 'G28':
                this.position = { ...this.position, x: 0, y: 0, z: 0 };
                break;
            case 'G0': case 'G1':
                for (const axis of ['x', 'y', 'z', 'e'] as const) {
                    const v = gcodeParam(line, axis.toUpperCase());
                    if (v !== null) {
                        this.position[axis] = this.relative ? this.position[axis] + v : v;
                    }
                }
                break;
            case 'M114': {
                const p = this.position;
                write(`X:${p.x.toFixed(2)} Y:${p.y.toFixed(2)} Z:${p.z.toFixed(2)} E:${p.e.toFixed(2)} Count X:0 Y:0 Z:0`);
                break;
            }
        }
        write('ok');
    }
}
