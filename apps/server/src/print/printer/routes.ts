// HTTP routes of the printer link, under /api/print/printer. Commands answer once checked and queued, with the
// state; the web polls GET /api/print/printer for what follows. Errors answer 400 with { error } in plain words.

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AnyTool } from '../../tools.js';
import type { PrinterService } from './printerService.js';

type Body = Record<string, unknown>;

export function registerPrinterRoutes(app: FastifyInstance, printer: PrinterService): void {
    const explain = (reply: FastifyReply, error: unknown) => reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    const body = (request: { body?: unknown }) => (request.body ?? {}) as Body;
    const state = () => ({ state: printer.snapshot(), connections: printer.connections.list() });
    // Checks and queues; what the printer does after shows in the state and console.
    const command = (path: string, run: (b: Body) => Promise<unknown> | unknown) => {
        app.post(`/api/print/printer/${path}`, async (request, reply) => {
            try {
                const done = run(body(request));
                if (done instanceof Promise) {
                    done.catch(() => { });
                }
                return { state: printer.snapshot() };
            } catch (error) {
                return explain(reply, error);
            }
        });
    };

    app.get('/api/print/printer', async (_request, reply) => {
        try {
            return state();
        } catch (error) {
            return explain(reply, error);
        }
    });
    app.get('/api/print/printer/console', async () => ({ console: printer.consoleLines() }));
    app.put('/api/print/printer/connections', async (request, reply) => {
        try {
            const connection = printer.connections.save(body(request));
            return { connection, connections: printer.connections.list() };
        } catch (error) {
            return explain(reply, error);
        }
    });
    app.delete<{ Params: { id: string } }>('/api/print/printer/connections/:id', async (request, reply) => {
        try {
            printer.connections.remove(request.params.id);
            return { connections: printer.connections.list() };
        } catch (error) {
            return explain(reply, error);
        }
    });
    // Answers when connected (or failed): the handshake takes a second or two.
    app.post('/api/print/printer/connect', async (request, reply) => {
        try {
            await printer.connect(body(request));
            return state();
        } catch (error) {
            return explain(reply, error);
        }
    });
    command('disconnect', () => printer.disconnect());
    command('emergency-stop', () => printer.emergencyStop());
    command('jog', (b) => printer.jog(b));
    command('home', (b) => printer.home(b));
    command('motors-off', () => printer.motorsOff());
    command('temperature', (b) => printer.temperature(b));
    command('cool-down', () => printer.coolDown());
    command('fan', (b) => printer.fan(b));
    command('extrude', (b) => printer.extrude(b));
    command('speed', (b) => printer.speed(b));
    command('flow', (b) => printer.flow(b));
    command('babystep', (b) => printer.babystep(b));
    command('level', () => printer.level());
    command('command', (b) => printer.command(b));
    command('print', (b) => printer.print(b));
    command('pause', () => printer.pause());
    command('resume', () => printer.resume());
    command('cancel', () => printer.cancel());
}

/** Read only: the assistant can see the printer, not move, heat or start it. */
export function printerTools(printer: PrinterService): AnyTool[] {
    return [{
        name: 'printer_status',
        description: 'Tells the state of the 3D printer connected in the Print workspace (read only): whether it is connected, its firmware, '
            + 'temperatures (nozzle and bed, current and target), position, fan, speed and flow, and the print running (file, progress, time). '
            + 'It cannot move, heat or start anything; the user does that in the Print workspace.',
        schema: {},
        run: () => {
            const s = printer.snapshot();
            const t = (v: { current: number | null; target: number | null }) => `${v.current ?? '?'} °C (target ${v.target ?? '?'} °C)`;
            if (s.link !== 'connected') {
                return [`Printer: ${s.link}${s.message ? ` (${s.message})` : ''}`, ...(s.needsReset ? ['It needs a reset before it works again'] : [])].join('\n');
            }
            const p = s.position;
            const print = s.print;
            const minutes = print ? Math.round(print.elapsed / 60_000) : 0;
            return [
                `Printer: connected to ${s.connection?.name ?? 'a printer'}${s.firmware ? `, ${s.firmware}` : ''}${s.machine ? ` (${s.machine})` : ''}`,
                `Nozzle: ${t(s.nozzle)}; bed: ${t(s.bed)}`,
                `Position: ${p ? `X ${p.x} Y ${p.y} Z ${p.z} mm` : 'unknown'}; ${s.homed ? 'homed' : 'not homed'}`,
                `Fan: ${s.fan ?? '?'}%; speed: ${s.speed ?? '?'}%; flow: ${s.flow ?? '?'}%; baby-step Z: ${s.babystep} mm`,
                print ? `Print: ${print.file}, ${print.state}, line ${print.line} of ${print.lines} (${print.percent}%), ${minutes} min` : 'Print: none',
            ].join('\n');
        },
    }];
}
