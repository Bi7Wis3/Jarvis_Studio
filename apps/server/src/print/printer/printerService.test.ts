import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { gcodeChecksum } from '@jarvis/core/print';
import { checkedAddress, PrinterConnectionStore } from './connectionStore.js';
import { FakeMarlin, type FakeMarlinOptions } from './fakeMarlin.js';
import { PrinterService } from './printerService.js';
import { printerTools, registerPrinterRoutes } from './routes.js';

const HOST = '127.0.0.1';
let fakes: FakeMarlin[] = [];
let services: PrinterService[] = [];

afterEach(async () => {
    services.forEach((s) => s.close());
    await Promise.all(fakes.map((f) => f.stop()));
    fakes = [];
    services = [];
});

const until = async (test: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!test()) {
        if (Date.now() > end) {
            throw new Error('Timed out waiting');
        }
        await new Promise((r) => setTimeout(r, 20));
    }
};

async function setup(options: FakeMarlinOptions = {}, files: Record<string, string> = {}) {
    const fake = new FakeMarlin(options);
    fakes.push(fake);
    const port = await fake.start();
    const dir = mkdtempSync(join(tmpdir(), 'printer-'));
    for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(dir, name), text);
    }
    const service = new PrinterService({
        gcodePath: (file) => (/^[a-z0-9-]+\.gcode$/.test(file) ? join(dir, file) : null),
        store: new PrinterConnectionStore(join(dir, 'printers.json')),
        settle: 100, settleMax: 1000, pollInterval: 200, link: { shortTimeout: 2000, longTimeout: 5000, connectTimeout: 2000 },
    });
    services.push(service);
    await service.connect({ host: HOST, port, name: 'Test printer' });
    return { fake, service };
}

/** The commands the fake got from the first of these on. */
const after = (fake: FakeMarlin, first: string) => {
    const all = fake.commands();
    return all.slice(all.indexOf(first));
};

const file = (count: number) => ['; test', 'G90', 'M83', ...Array.from({ length: count }, (_, i) => `G1 X${i + 1} Y1 E0.1 ; move ${i}`), ''].join('\n');

describe('printer link', () => {
    it('connects, reads the firmware and polls temperatures', async () => {
        const { fake, service } = await setup({ greet: true });
        const state = service.snapshot();
        expect(state.link).toBe('connected');
        expect(state.firmware).toBe('Marlin 2.1.2 (Github)');
        expect(state.machine).toBe('Fake');
        expect(state.capabilities).toMatchObject({ AUTOREPORT_TEMP: false, AUTOLEVEL: true });
        expect(state.connection).toMatchObject({ host: HOST, name: 'Test printer' });
        expect(fake.commands().slice(0, 1)).toEqual(['M115']);
        expect(state.nozzle).toEqual({ current: 21, target: 0 });
        fake.nozzle.current = 55;
        await until(() => service.snapshot().nozzle.current === 55);
        expect(service.snapshot().console.some((l) => l.direction === 'received' && l.text === 'start')).toBe(true);
        await expect(service.connect({ host: HOST, port: fake.port })).rejects.toThrow('already connected');
    });

    it('turns on auto-reporting when the firmware has it, and reads unasked reports', async () => {
        const { fake, service } = await setup({ autoreport: true });
        expect(fake.commands()).toContain('M155 S2');
        fake.say('T:180.5 /200.0 B:58.0 /60.0 @:127 B@:0');
        await until(() => service.snapshot().nozzle.current === 180.5);
        expect(service.snapshot().bed).toEqual({ current: 58, target: 60 });
        fake.say('echo:busy: heating');
        await until(() => service.snapshot().console.some((l) => l.text === 'echo:busy: heating'));
    });

    it('jogs with G91, G1, G90 in order and updates the position', async () => {
        const { fake, service } = await setup();
        await service.jog({ axis: 'x', distance: 10, feed: 3000 });
        expect(after(fake, 'G91').slice(0, 4)).toEqual(['G91', 'G1 X10 F3000', 'G90', 'M114']);
        expect(service.snapshot().position).toEqual({ x: 10, y: 0, z: 0, e: 0 });
        await service.jog({ axis: 'z', distance: -0.0125, feed: 600 });
        expect(fake.commands()).toContain('G1 Z-0.0125 F600');
        expect(() => service.jog({ axis: 'w', distance: 1 })).toThrow('x, y or z');
        expect(() => service.jog({ axis: 'x', distance: 5000 })).toThrow('from -1000 to 1000');
    });

    it('homes, tracks homing and levels after homing', async () => {
        const { fake, service } = await setup();
        fake.slowly('G28', 300);
        await service.home({ axes: ['x', 'y'] });
        expect(fake.commands()).toContain('G28 X Y');
        expect(service.snapshot().homed).toBe(false);
        await service.level();
        expect(after(fake, 'G29').length).toBeGreaterThan(0);
        // Not homed in full, so G28 went before G29.
        const all = fake.commands();
        expect(all.lastIndexOf('G28')).toBe(all.indexOf('G29') - 1);
        expect(service.snapshot().homed).toBe(true);
        await service.motorsOff();
        expect(service.snapshot().homed).toBe(false);
    });

    it('sends temperatures, fan, speed, flow and baby-steps, and refuses values out of bounds', async () => {
        const { fake, service } = await setup();
        await service.temperature({ nozzle: 210, bed: 60 });
        expect(fake.commands()).toEqual(expect.arrayContaining(['M104 S210', 'M140 S60']));
        expect(service.snapshot().nozzle.target).toBe(210);
        await until(() => service.snapshot().bed.target === 60);
        await service.fan({ percent: 50 });
        await service.speed({ percent: 120 });
        await service.flow({ percent: 95 });
        await service.babystep({ z: -0.05 });
        await service.fan({ percent: 0 });
        expect(fake.commands()).toEqual(expect.arrayContaining(['M106 S128', 'M220 S120', 'M221 S95', 'M290 Z-0.05', 'M107']));
        expect(service.snapshot()).toMatchObject({ fan: 0, speed: 120, flow: 95, babystep: -0.05 });
        expect(() => service.temperature({ nozzle: 301 })).toThrow('from 0 to 300');
        expect(() => service.temperature({ bed: 121 })).toThrow('from 0 to 120');
        expect(() => service.temperature({})).toThrow('nozzle or bed');
        expect(() => service.speed({ percent: 9 })).toThrow('from 10 to 500');
        expect(() => service.flow({ percent: 201 })).toThrow('from 50 to 200');
        expect(() => service.babystep({ z: 0.6 })).toThrow('from -0.5 to 0.5');
        expect(() => service.fan({ percent: 101 })).toThrow('from 0 to 100');
        expect(() => service.command({ line: '' })).toThrow('Type a command');
        expect(() => service.command({ line: 'G28\nG29' })).toThrow('one line');
        await service.coolDown();
        expect(after(fake, 'M104 S0').slice(0, 3)).toEqual(['M104 S0', 'M140 S0', 'M107']);
    });

    it('extrudes in relative mode, back to absolute when it was absolute', async () => {
        const { fake, service } = await setup();
        await service.command({ line: 'M82' });
        await service.extrude({ length: 5, feed: 300 });
        expect(after(fake, 'M83').slice(0, 3)).toEqual(['M83', 'G1 E5 F300', 'M82']);
        expect(service.snapshot().extrusion).toBe('absolute');
        expect(() => service.extrude({ length: 0 })).toThrow('other than 0');
    });

    it('streams a file with numbered, checksummed lines and survives a resend', async () => {
        const { fake, service } = await setup({}, { 'cube.gcode': file(20) });
        fake.resend(7);
        await service.print({ file: 'cube.gcode' });
        const numbered = fake.received.filter((l) => /^N\d+ /.test(l));
        expect(numbered[0]).toBe('N0 M110 N0*125');
        for (const line of numbered) {
            const body = line.slice(0, line.lastIndexOf('*'));
            expect(Number(line.slice(line.lastIndexOf('*') + 1))).toBe(gcodeChecksum(body));
        }
        // N7 twice (asked again), every line 1..22 in order otherwise.
        const numbers = numbered.slice(1).map((l) => Number(/^N(\d+)/.exec(l)![1]));
        expect(numbers.filter((n) => n === 7).length).toBe(2);
        expect([...new Set(numbers)]).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
        expect(fake.problems).toEqual([]);
        expect(fake.position.x).toBe(20);
        const state = service.snapshot();
        expect(state.print).toBeNull();
        expect(state.console.at(-1)?.text).toBe('The print of cube.gcode is done');
        expect(() => service.print({ file: '../x.gcode' })).toThrow('no g-code file');
        expect(() => service.print({ file: 'missing.gcode' })).toThrow('no g-code file');
    });

    it('refuses moving while printing, allows temperatures, and pauses, resumes and cancels', async () => {
        const { fake, service } = await setup({ delay: 5 }, { 'part.gcode': file(100) });
        const done = service.print({ file: 'part.gcode' });
        await until(() => (service.snapshot().print?.line ?? 0) > 2);
        expect(() => service.jog({ axis: 'x', distance: 1 })).toThrow('A print is running');
        expect(() => service.home()).toThrow('A print is running');
        expect(() => service.extrude({ length: 1 })).toThrow('A print is running');
        expect(() => service.level()).toThrow('A print is running');
        expect(() => service.disconnect()).toThrow('A print is running');
        await service.temperature({ nozzle: 205 });

        await service.pause();
        const paused = service.snapshot().print!;
        expect(paused.state).toBe('paused');
        expect(paused.line).toBeLessThan(100);
        expect(() => service.pause()).toThrow('already paused');
        const pauseSequence = ['M83', 'G91', 'G1 E-2 F1800', 'G1 Z5 F600', 'G90', 'M83'];
        expect(after(fake, 'G1 E-2 F1800').slice(0, 4)).toEqual(['G1 E-2 F1800', 'G1 Z5 F600', 'G90', 'M83']);
        const at = fake.commands().indexOf('G1 E-2 F1800');
        expect(fake.commands().slice(at - 2, at + 4)).toEqual(pauseSequence);
        await new Promise((r) => setTimeout(r, 150));
        const count = fake.received.length;
        await new Promise((r) => setTimeout(r, 150));
        // Nothing fed while paused (polls aside).
        expect(fake.commands().slice(count).every((c) => c === 'M105')).toBe(true);

        await service.resume();
        expect(after(fake, 'G1 Z-5 F600').slice(0, 4)).toEqual(['G1 Z-5 F600', 'G1 E2 F1800', 'G90', 'M83']);
        await until(() => (service.snapshot().print?.line ?? 0) > paused.line + 2);
        expect(service.snapshot().print?.state).toBe('printing');

        await service.cancel();
        await done;
        expect(service.snapshot().print).toBeNull();
        expect(after(fake, 'M104 S0')).toEqual(expect.arrayContaining(['M140 S0', 'M107', 'G1 Z10 F600', 'M84 X Y E']));
        const cancel = after(fake, 'M104 S0').filter((c) => c !== 'M105');
        expect(cancel).toEqual(['M104 S0', 'M140 S0', 'M107', 'M83', 'G91', 'G1 E-2 F1800', 'G1 Z10 F600', 'G90', 'M84 X Y E']);
        expect(fake.problems).toEqual([]);
    });

    it('writes the emergency stop before commands waiting, and needs a reset after', async () => {
        const { fake, service } = await setup();
        fake.hold('G28');
        const home = service.home();
        const jog = service.jog({ axis: 'x', distance: 5 });
        await until(() => fake.commands().includes('G28'));
        service.emergencyStop();
        await expect(home).rejects.toThrow();
        await expect(jog).rejects.toThrow();
        await until(() => fake.commands().includes('M112'));
        expect(fake.commands().slice(fake.commands().indexOf('G28'))).toEqual(['G28', 'M112']);
        const state = service.snapshot();
        expect(state).toMatchObject({ link: 'error', needsReset: true });
        expect(state.message).toContain('Emergency stop');
        expect(() => service.jog({ axis: 'x', distance: 1 })).toThrow('not connected');
    });

    it('ends in the error state when the link drops during a print', async () => {
        const { fake, service } = await setup({}, { 'part.gcode': file(30) });
        fake.dropAt(10);
        await service.print({ file: 'part.gcode' });
        const state = service.snapshot();
        expect(state.link).toBe('error');
        expect(state.print).toBeNull();
        expect(state.message).toMatch(/at line 9 of 32: the print is over/);
        expect(() => service.temperature({ nozzle: 0 })).toThrow('not connected');
    });

    it('waits through busy lines on a slow command', async () => {
        const { fake, service } = await setup();
        fake.slowly('M17', 2500);
        await service.command({ line: 'M17' });
        // The short timeout is 2 s: the busy lines kept it alive.
        expect(service.snapshot().link).toBe('connected');
    });

    it('disconnects cleanly', async () => {
        const { service } = await setup();
        expect(service.disconnect().link).toBe('disconnected');
        expect(() => service.fan({ percent: 10 })).toThrow('not connected');
        // Nothing listening: a plain error that does not name the address.
        const closed = new FakeMarlin();
        const port = await closed.start();
        await closed.stop();
        await expect(service.connect({ host: HOST, port })).rejects.toThrow('Could not reach the printer (ECONNREFUSED)');
        expect(service.snapshot()).toMatchObject({ link: 'error', message: 'Could not reach the printer (ECONNREFUSED)' });
    });
});

describe('printer connections', () => {
    it('saves, changes and removes connections, checking the address', () => {
        const store = new PrinterConnectionStore(join(mkdtempSync(join(tmpdir(), 'printers-')), 'print', 'printers.json'));
        expect(store.list()).toEqual([]);
        const saved = store.save({ name: 'Bench', host: HOST, port: 8080 });
        expect(store.list()).toEqual([saved]);
        store.save({ id: saved.id, name: 'Bench printer', host: 'printer.local', port: '23' });
        expect(store.get(saved.id)).toEqual({ id: saved.id, name: 'Bench printer', host: 'printer.local', port: 23 });
        expect(store.save({ host: '::1', port: 1 }).name).toBe('Printer');
        expect(() => store.save({ host: 'http://x', port: 1 })).toThrow('plain hostname');
        expect(() => store.save({ host: 'a b', port: 1 })).toThrow('plain hostname');
        expect(() => store.save({ host: '300.1.1.1', port: 1 })).toThrow('plain hostname');
        expect(() => store.save({ host: HOST, port: 0 })).toThrow('1 to 65535');
        expect(() => store.save({ host: HOST, port: 65536 })).toThrow('1 to 65535');
        expect(() => store.save({ host: HOST, port: 1.5 })).toThrow('1 to 65535');
        expect(() => store.save({ host: '', port: 1 })).toThrow('address');
        expect(() => store.save({ id: 'nope', host: HOST, port: 1 })).toThrow('no saved printer');
        store.remove(saved.id);
        expect(store.list().map((c) => c.id)).not.toContain(saved.id);
        expect(() => store.remove(saved.id)).toThrow('no saved printer');
        expect(checkedAddress(' localhost ', 9)).toEqual({ host: 'localhost', port: 9 });
    });
});

describe('printer routes', () => {
    it('saves a connection, connects, sends commands and refuses plainly', async () => {
        const fake = new FakeMarlin();
        fakes.push(fake);
        const port = await fake.start();
        const dir = mkdtempSync(join(tmpdir(), 'printer-routes-'));
        const service = new PrinterService({
            gcodePath: () => null, store: new PrinterConnectionStore(join(dir, 'printers.json')), settle: 100, pollInterval: 200,
        });
        services.push(service);
        const app = Fastify();
        registerPrinterRoutes(app, service);
        const tool = printerTools(service)[0];
        expect(tool.run({})).toContain('disconnected');
        const refused = await app.inject({ method: 'POST', url: '/api/print/printer/fan', payload: { percent: 10 } });
        expect(refused.statusCode).toBe(400);
        expect(refused.json()).toEqual({ error: 'The printer is not connected' });
        const saved = await app.inject({ method: 'PUT', url: '/api/print/printer/connections', payload: { name: 'Bench', host: HOST, port } });
        const { connection } = saved.json();
        const connected = await app.inject({ method: 'POST', url: '/api/print/printer/connect', payload: { id: connection.id } });
        expect(connected.json().state).toMatchObject({ link: 'connected', connection: { id: connection.id, name: 'Bench' } });
        const jog = await app.inject({ method: 'POST', url: '/api/print/printer/jog', payload: { axis: 'y', distance: 2.5, feed: 1200 } });
        expect(jog.statusCode).toBe(200);
        await until(() => service.snapshot().position?.y === 2.5);
        expect((await app.inject({ method: 'POST', url: '/api/print/printer/temperature', payload: { nozzle: 400 } })).json().error).toContain('300');
        const got = await app.inject({ method: 'GET', url: '/api/print/printer' });
        expect(got.json().connections).toHaveLength(1);
        expect((await app.inject({ method: 'GET', url: '/api/print/printer/console' })).json().console.length).toBeGreaterThan(0);
        expect(tool.run({})).toContain('Printer: connected to Bench');
        expect((await app.inject({ method: 'POST', url: '/api/print/printer/disconnect' })).json().state.link).toBe('disconnected');
        expect((await app.inject({ method: 'DELETE', url: `/api/print/printer/connections/${connection.id}` })).json().connections).toEqual([]);
        await app.close();
    });
});
