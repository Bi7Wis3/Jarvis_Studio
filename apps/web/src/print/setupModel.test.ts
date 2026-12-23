import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, defaultSettings } from '@jarvis/core/settings';
import { viewOf } from '../options';
import { draftOf } from '../optionsDraft';
import { PrintingPage } from '../optionsPrinting';
import { NEW_PRINTER_FORM, newPrinterOf, printerConnection, slicerLine, typed, withPrinterDefaults, type PrintSetupState } from './setupModel';
import { loadSolver } from '../solver';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

// A page drawn to text reads each store's first state: the setup store starts with the answer below.
const fixtures = vi.hoisted(() => ({ setup: null as unknown }));
vi.mock('./setupState', async (original) => {
    const { create } = await import('zustand');
    return { ...(await original<object>()), useSetup: create(() => ({
        get setup() {
            return fixtures.setup;
        },
        loading: false, error: null,
    })) };
});

beforeAll(async () => {
    await loadSolver();
});

const SETUP: PrintSetupState = {
    slicer: { id: 'prusaslicer', name: 'PrusaSlicer', path: '/usr/bin/prusa-slicer', version: '2.9.2', source: 'path' },
    slicerProblem: null,
    install: 'sudo apt install prusa-slicer',
    unpacked: '/home/me/.cache/jarvis-print/prusa-slicer',
    profiles: {
        printer: [{ kind: 'printer', name: 'Test 220', bed: [220, 220, 250], bedOrigin: [0, 0], nozzle: 0.4 }, { kind: 'printer', name: 'Tronxy', bed: [400, 400, 400], bedOrigin: [0, 0], nozzle: 0.4 }],
        process: [{ kind: 'process', name: 'Fine', layerHeight: 0.12, firstLayerHeight: 0.2, infill: 20, supports: false, brim: 0 }],
        filament: [{ kind: 'filament', name: 'PLA', type: 'PLA', nozzleTemperature: 215, bedTemperature: 60, diameter: 1.75 }],
    },
    connections: [{ id: 'c1', name: 'Shop', host: '127.0.0.1', port: 8080 }],
    output: { folder: '/p/exports', exportsFolder: '/p/exports', problem: null },
    printing: DEFAULT_SETTINGS.printing,
};
fixtures.setup = SETUP;

describe('Options > Printing', () => {
    it('says which slicer is used and where it was found, or why there is none', () => {
        expect(slicerLine(SETUP)).toEqual({ text: 'PrusaSlicer 2.9.2, found on PATH', ok: true });
        expect(slicerLine({ ...SETUP, slicer: { ...SETUP.slicer!, source: 'unpacked' } }).text).toBe('PrusaSlicer 2.9.2, found as the unpacked copy');
        expect(slicerLine({ ...SETUP, slicer: { ...SETUP.slicer!, source: 'setting' } }).text).toBe('PrusaSlicer 2.9.2, found at the path set below');
        expect(slicerLine({ slicer: null, slicerProblem: null })).toEqual({ text: 'PrusaSlicer was not found on this computer', ok: false });
        expect(slicerLine({ slicer: null, slicerProblem: 'The slicer set in Options > Printing (/x) does not exist' }).text).toMatch(/does not exist/);
    });

    it('keeps a printer\'s defaults, dropping an entry that sets nothing', () => {
        const p = withPrinterDefaults(DEFAULT_SETTINGS.printing, 'Test 220', { process: 'Fine' });
        expect(p.printers).toEqual({ 'Test 220': { process: 'Fine', filament: '', connection: '' } });
        expect(withPrinterDefaults(p, 'Test 220', { connection: 'c1' }).printers['Test 220']).toEqual({ process: 'Fine', filament: '', connection: 'c1' });
        expect(withPrinterDefaults(p, 'Test 220', { process: '' }).printers).toEqual({});
        expect(printerConnection(withPrinterDefaults(p, 'Test 220', { connection: 'c1' }), 'Test 220', SETUP.connections)?.host).toBe('127.0.0.1');
        expect(printerConnection(withPrinterDefaults(p, 'Test 220', { connection: 'gone' }), 'Test 220', SETUP.connections)).toBeNull();
    });

    it('reads the new printer form as typed, to 0.0001 mm', () => {
        expect(typed(' 0,4 ')).toBe(0.4);
        expect(typed('x')).toBeNull();
        const made = newPrinterOf({ ...NEW_PRINTER_FORM, name: 'Test 220', x: '220.0001', bowden: true }, ['Tronxy']);
        expect(made).toEqual({ printer: { name: 'Test 220', bed: [220.0001, 220, 250], origin: 'front-left', nozzle: 0.4, firmware: 'marlin2', heatedBed: true, bowden: true } });
        expect(newPrinterOf({ ...NEW_PRINTER_FORM, name: 'tronxy' }, ['Tronxy'])).toEqual({ problem: 'There is already a printer called "tronxy"' });
        expect(newPrinterOf({ ...NEW_PRINTER_FORM, name: '' }, [])).toEqual({ problem: 'Give the printer a name' });
        expect(newPrinterOf({ ...NEW_PRINTER_FORM, name: 'A', z: '' }, [])).toEqual({ problem: 'Give the bed size as numbers in mm' });
        expect(newPrinterOf({ ...NEW_PRINTER_FORM, name: 'A', nozzle: '0' }, [])).toEqual({ problem: 'The nozzle diameter must be more than 0 and at most 5 mm' });
    });

    it('draws the slicer, the printers with the default marked, their defaults and the profiles', () => {
        const settings = { ...defaultSettings(), printing: { ...DEFAULT_SETTINGS.printing, defaultPrinter: 'Tronxy', printers: { Tronxy: { process: 'Fine', filament: '', connection: 'c1' } } } };
        const saved = viewOf(settings);
        const html = renderToStaticMarkup(createElement(PrintingPage, { draft: draftOf(saved), setDraft: () => { }, saved, page: 'printing', onPage: () => { } }));
        for (const text of ['PrusaSlicer 2.9.2, found on PATH', 'Test 220', '220 x 220 x 250 mm, nozzle 0.4 mm', 'Default printer', 'Default print settings',
            'Shop (127.0.0.1:8080)', 'Settings…', 'Duplicate', 'Rename', 'Add a printer…', 'Layer height 0.12 mm', 'PLA, nozzle 215 °C',
            'Use the studio&#x27;s exports folder', 'Print settings… in the File menu', '/p/exports']) {
            expect(html, text).toContain(text);
        }
        // The default printer is the one selected, with its defaults shown.
        expect(html).toMatch(/aria-label="Printer Tronxy"/);
        expect(html).toMatch(/<option value="Fine" selected="">Fine<\/option>/);
    });
});
