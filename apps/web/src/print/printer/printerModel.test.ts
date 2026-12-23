import { describe, expect, it } from 'vitest';
import { newPrinterState, type PrinterState } from '@jarvis/core/print';
import {
    addSample, chartPoints, chartTop, controlReasons, formatAxis, formatDegrees, formatElapsed, formatOffset, formatTarget, formatTemperature, jogKey,
    jogRequest, linkWords, pushHistory, sampleOf, stepHistory, typedValue, HISTORY_MAX, type TemperatureSample,
} from './printerModel';

const connected = (change: Partial<PrinterState> = {}): PrinterState => ({
    ...newPrinterState(), link: 'connected', connection: { id: 'a', name: 'Tronxy', host: '127.0.0.1', port: 1 },
    nozzle: { current: 21, target: 0 }, bed: { current: 20, target: 0 }, ...change,
});

const printing = (state: 'printing' | 'paused' | 'finishing' = 'printing'): PrinterState => connected({
    print: { file: 'a.gcode', line: 10, lines: 100, percent: 10, startedAt: 0, state, elapsed: 1000 },
});

describe('formatting', () => {
    it('words temperatures', () => {
        expect(formatDegrees(205.34)).toBe('205.3 °C');
        expect(formatDegrees(null)).toBe('? °C');
        expect(formatTarget(0)).toBe('off');
        expect(formatTarget(null)).toBe('?');
        expect(formatTarget(210)).toBe('210 °C');
        expect(formatTemperature({ current: 198.42, target: 210 })).toBe('198.4 °C, target 210 °C');
        expect(formatTemperature({ current: 21, target: 0 })).toBe('21.0 °C, off');
        expect(formatTemperature({ current: null, target: null })).toBe('? °C, ?');
    });

    it('words elapsed time', () => {
        expect(formatElapsed(0)).toBe('0 s');
        expect(formatElapsed(45_900)).toBe('45 s');
        expect(formatElapsed(185_000)).toBe('3 min 05 s');
        expect(formatElapsed(3_725_000)).toBe('1 h 02 min');
        expect(formatElapsed(-1)).toBe('–');
    });

    it('shows positions and the baby-step offset', () => {
        expect(formatAxis(10)).toBe('10.00');
        expect(formatAxis(-0.005)).toBe('-0.01');
        expect(formatAxis(null)).toBe('?');
        expect(formatOffset(0.06)).toBe('+0.06 mm');
        expect(formatOffset(-0.01)).toBe('-0.01 mm');
        expect(formatOffset(0.01 + 0.05 - 0.06)).toBe('0 mm');
    });

    it('words the link', () => {
        expect(linkWords(null)).toBe('Asking the server…');
        expect(linkWords(newPrinterState())).toBe('Disconnected');
        expect(linkWords({ ...newPrinterState(), link: 'connecting' })).toBe('Connecting');
        expect(linkWords(connected())).toBe('Connected');
        expect(linkWords(printing())).toBe('Printing');
        expect(linkWords(printing('paused'))).toBe('Paused');
        expect(linkWords({ ...newPrinterState(), link: 'error', message: 'x' })).toBe('Error');
        expect(linkWords({ ...newPrinterState(), link: 'error', needsReset: true })).toBe('Needs a reset');
    });

    it('reads typed numbers', () => {
        expect(typedValue(' 0,05 ')).toBe(0.05);
        expect(typedValue('')).toBeNull();
        expect(typedValue('abc')).toBeNull();
    });
});

describe('controls allowed', () => {
    it('allows only connecting while disconnected', () => {
        const r = controlReasons(newPrinterState(), true);
        expect(r.connect).toBeNull();
        for (const key of ['disconnect', 'emergencyStop', 'move', 'home', 'temperature', 'fan', 'command', 'print', 'pause'] as const) {
            expect(r[key], key).not.toBeNull();
        }
        expect(r.move).toBe('The printer is not connected');
        expect(controlReasons(null).connect).toBe('Asking the server');
        expect(controlReasons({ ...newPrinterState(), link: 'connecting' }).move).toBe('Connecting');
    });

    it('allows connecting again after an error', () => {
        expect(controlReasons({ ...newPrinterState(), link: 'error', needsReset: true }).connect).toBeNull();
    });

    it('allows everything but pausing when connected and idle (with a warm nozzle)', () => {
        const r = controlReasons(connected({ nozzle: { current: 200, target: 200 } }), true);
        expect(r.connect).toBe('Disconnect first');
        for (const key of ['disconnect', 'emergencyStop', 'move', 'home', 'motorsOff', 'temperature', 'coolDown', 'fan', 'extrude', 'speed', 'flow',
            'babystep', 'level', 'command', 'print'] as const) {
            expect(r[key], key).toBeNull();
        }
        expect(r.pause).toBe('No print is running');
        expect(r.resume).toBe('No print is running');
        expect(r.cancel).toBe('No print is running');
    });

    it('refuses cold extrusion and printing without a file', () => {
        const r = controlReasons(connected({ nozzle: { current: 169.9, target: 0 } }), false);
        expect(r.extrude).toMatch(/170 °C/);
        expect(r.print).toBe('Slice the plate first');
        expect(controlReasons(connected({ nozzle: { current: 170, target: 0 } })).extrude).toBeNull();
    });

    it('refuses levelling when the firmware has none', () => {
        expect(controlReasons(connected({ capabilities: { AUTOLEVEL: false } })).level).toMatch(/no automatic bed levelling/);
        expect(controlReasons(connected({ capabilities: { AUTOLEVEL: true } })).level).toBeNull();
    });

    it('refuses moving, homing, extruding, levelling and disconnecting while printing', () => {
        const r = controlReasons(printing(), true);
        for (const key of ['move', 'home', 'motorsOff', 'extrude', 'level'] as const) {
            expect(r[key], key).toMatch(/print is running/);
        }
        expect(r.disconnect).toMatch(/cancel it first/);
        expect(r.print).toBe('A print is already running');
        for (const key of ['emergencyStop', 'temperature', 'coolDown', 'fan', 'speed', 'flow', 'babystep', 'command', 'pause', 'cancel'] as const) {
            expect(r[key], key).toBeNull();
        }
        expect(r.resume).toBe('The print is not paused');
    });

    it('allows resuming only when paused, and nothing to pause when finishing', () => {
        const paused = controlReasons(printing('paused'), true);
        expect(paused.resume).toBeNull();
        expect(paused.pause).toBe('The print is already paused');
        expect(controlReasons(printing('finishing'), true).pause).toBe('The print is finishing');
    });
});

describe('jogging', () => {
    it('builds the request from the button, step and feeds', () => {
        const feeds = { xy: 3000, z: 600 };
        expect(jogRequest('x+', 10, feeds)).toEqual({ axis: 'x', distance: 10, feed: 3000 });
        expect(jogRequest('x-', 0.1, feeds)).toEqual({ axis: 'x', distance: -0.1, feed: 3000 });
        expect(jogRequest('y+', 1, feeds)).toEqual({ axis: 'y', distance: 1, feed: 3000 });
        expect(jogRequest('y-', 100, feeds)).toEqual({ axis: 'y', distance: -100, feed: 3000 });
        expect(jogRequest('z+', 1, feeds)).toEqual({ axis: 'z', distance: 1, feed: 600 });
        expect(jogRequest('z-', 10, feeds)).toEqual({ axis: 'z', distance: -10, feed: 600 });
    });

    it('maps keys as the plate is drawn: up is +Y, away from the front', () => {
        expect(jogKey('ArrowUp')).toBe('y+');
        expect(jogKey('ArrowDown')).toBe('y-');
        expect(jogKey('ArrowRight')).toBe('x+');
        expect(jogKey('ArrowLeft')).toBe('x-');
        expect(jogKey('PageUp')).toBe('z+');
        expect(jogKey('PageDown')).toBe('z-');
        expect(jogKey('a')).toBeNull();
    });
});

describe('temperature chart', () => {
    const sample = (at: number, nozzle: number | null = 20): TemperatureSample => ({ at, nozzle, nozzleTarget: 0, bed: 20, bedTarget: 60 });

    it('keeps only the last window of samples', () => {
        let samples: TemperatureSample[] = [];
        for (let t = 0; t <= 10_000; t += 1000) {
            samples = addSample(samples, sample(t), 5000);
        }
        expect(samples.map((s) => s.at)).toEqual([5000, 6000, 7000, 8000, 9000, 10_000]);
    });

    it('caps the number of samples', () => {
        let samples: TemperatureSample[] = [];
        for (let t = 0; t < 700; t++) {
            samples = addSample(samples, sample(t));
        }
        expect(samples).toHaveLength(600);
        expect(samples[599].at).toBe(699);
    });

    it('drops samples from a later clock (the page was reloaded with an older one)', () => {
        expect(addSample([sample(9000)], sample(1000), 5000).map((s) => s.at)).toEqual([1000]);
    });

    it('samples a connected state only', () => {
        expect(sampleOf(newPrinterState(), 1)).toBeNull();
        expect(sampleOf(connected({ nozzle: { current: null, target: null }, bed: { current: null, target: null } }), 1)).toBeNull();
        expect(sampleOf(connected(), 5)).toEqual({ at: 5, nozzle: 21, nozzleTarget: 0, bed: 20, bedTarget: 0 });
    });

    it('scales to the highest value or target, in steps of 50 °C', () => {
        expect(chartTop([], 'nozzle')).toBe(50);
        expect(chartTop([sample(0, 21)], 'nozzle')).toBe(50);
        expect(chartTop([sample(0, 201)], 'nozzle')).toBe(250);
        expect(chartTop([sample(0, 20)], 'bed')).toBe(100);
    });

    it('draws points from the right edge back over the window, skipping unknown values', () => {
        const points = chartPoints([sample(0, 0), sample(5000, null), sample(10_000, 100)], (s) => s.nozzle, 10_000, 100, 200, 50, 10_000);
        expect(points).toBe('0.0,50.0 200.0,0.0');
    });
});

describe('console history', () => {
    it('adds sent lines, not blanks or repeats of the last', () => {
        let h: string[] = [];
        h = pushHistory(h, 'M105');
        h = pushHistory(h, ' M105 ');
        h = pushHistory(h, '');
        h = pushHistory(h, 'G28');
        h = pushHistory(h, 'M105');
        expect(h).toEqual(['M105', 'G28', 'M105']);
    });

    it('keeps the last lines only', () => {
        let h: string[] = [];
        for (let i = 0; i < HISTORY_MAX + 5; i++) {
            h = pushHistory(h, `G4 P${i}`);
        }
        expect(h).toHaveLength(HISTORY_MAX);
        expect(h[0]).toBe('G4 P5');
    });

    it('steps up and down, back to the line being typed', () => {
        const h = ['M105', 'G28', 'M114'];
        let at = stepHistory(h, h.length, -1, 'M1');
        expect(at).toEqual({ index: 2, text: 'M114' });
        at = stepHistory(h, at.index, -1, 'M1');
        at = stepHistory(h, at.index, -1, 'M1');
        expect(at).toEqual({ index: 0, text: 'M105' });
        at = stepHistory(h, at.index, -1, 'M1');
        expect(at).toEqual({ index: 0, text: 'M105' });
        at = stepHistory(h, at.index, 1, 'M1');
        at = stepHistory(h, at.index, 1, 'M1');
        at = stepHistory(h, at.index, 1, 'M1');
        expect(at).toEqual({ index: 3, text: 'M1' });
        expect(stepHistory([], 0, -1, 'x')).toEqual({ index: 0, text: 'x' });
    });
});
