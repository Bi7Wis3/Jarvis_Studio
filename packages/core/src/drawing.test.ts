import { describe, expect, it } from 'vitest';
import {
    DEFAULT_DRAWING_OPTIONS, DEFAULT_HATCH, fittingScale, modelToView, newSheet, nextLabel, orientationFrame, projectedFrame,
    ratioOf, removeViews, sectionFrame, viewProjection, viewScale, type Drawing, type DrawingSheet, type ModelView,
    type SectionView,
} from './drawing';
import { composeSheet, dimensionValue, formatNumber, hatchSegments, placeViews, resolveRef, type ViewGeometry } from './drawingCompose';

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

const model = (over: Partial<ModelView> = {}): ModelView => ({
    id: 'v1', name: 'Drawing View1', kind: 'model', source: 'p1', orientation: 'front', at: [100, 100],
    scale: { mode: 'sheet' }, display: { style: 'hiddenRemoved', tangent: 'visible' }, dimensionType: 'projected', showLabel: false,
    ...over,
});

describe('view frames', () => {
    it('names the standard views after the part planes (Y up)', () => {
        close(orientationFrame('front').d, [0, 0, 1]);
        close(orientationFrame('front').x, [1, 0, 0]);
        close(orientationFrame('top').d, [0, 1, 0]);
        close(orientationFrame('top').y, [0, 0, -1]);
        close(orientationFrame('right').x, [0, 0, -1]);
        close(orientationFrame('left').x, [0, 0, 1]);
        const iso = orientationFrame('isometric');
        close(iso.d, [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)]);
    });

    it('projects third-angle views to the side they show and first-angle views opposite', () => {
        const front = orientationFrame('front');
        const right3 = projectedFrame(front, [1, 0], 'third');
        close(right3.d, [1, 0, 0]);
        close(right3.x, [0, 0, -1]);
        close(right3.y, [0, 1, 0]);
        const above3 = projectedFrame(front, [0, 1], 'third');
        close(above3.d, [0, 1, 0]);
        close(above3.x, [1, 0, 0]);
        close(above3.y, [0, 0, -1]);
        const right1 = projectedFrame(front, [1, 0], 'first');
        close(right1.d, [-1, 0, 0]);
        close(right1.x, [0, 0, 1]);
        const below1 = projectedFrame(front, [0, -1], 'first');
        close(below1.d, [0, 1, 0]);
        close(below1.y, [0, 0, -1]);
    });

    it('keeps a model point at the same height in a view projected sideways', () => {
        const front = orientationFrame('front');
        const right = projectedFrame(front, [1, 0], 'third');
        const p: [number, number, number] = [3, 7, -2];
        expect(modelToView(right, p)[1]).toBeCloseTo(modelToView(front, p)[1]);
    });

    it('looks along a section line\'s arrows', () => {
        const front = orientationFrame('front');
        // A horizontal line, arrows down (flipped): the viewer stands above, as for a top view.
        const f = sectionFrame(front, { line: [[-10, 0], [10, 0]], flip: true });
        close(f.d, [0, 1, 0]);
        close(f.x, [1, 0, 0]);
    });
});

describe('sheet helpers', () => {
    it('skips I, O and Q in labels', () => {
        expect(nextLabel('A')).toBe('B');
        expect(nextLabel('H')).toBe('J');
        expect(nextLabel('N')).toBe('P');
        expect(nextLabel('P')).toBe('R');
        expect(nextLabel('Z')).toBe('AA');
    });

    it('writes scales as small ratios and picks a fitting one', () => {
        expect(ratioOf(0.5)).toEqual([1, 2]);
        expect(ratioOf(2)).toEqual([2, 1]);
        expect(ratioOf(2.5)).toEqual([5, 2]);
        expect(fittingScale([100, 50, 40], 420, 297)).toBe(1);
        expect(fittingScale([1000, 500, 400], 420, 297)).toBe(0.1);
        expect(fittingScale([10, 5, 4], 420, 297)).toBe(10);
    });

    it('derives scale from the parent and removes children with their parent', () => {
        const sheet: DrawingSheet = newSheet(1, 'A3', { scale: [1, 2] });
        sheet.views.push(model());
        sheet.views.push({ ...model({ id: 'v2', name: 'Drawing View2' }), kind: 'projected', parent: 'v1', direction: [1, 0], scale: { mode: 'parent' } } as never);
        expect(viewScale(sheet, sheet.views[1])).toBe(0.5);
        sheet.annotations.push({ id: 'n1', type: 'note', view: 'v2', at: [0, 0], text: 'x' });
        const after = removeViews(sheet, ['v1']);
        expect(after.views).toHaveLength(0);
        expect(after.annotations).toHaveLength(0);
    });

    it('asks the kernel for a section cut through the parent\'s line', () => {
        const sheet = newSheet(1);
        sheet.views.push(model());
        const section: SectionView = {
            ...model({ id: 'v2', name: 'Section View A-A' }), kind: 'section', parent: 'v1', label: 'A', line: [[0, 5], [10, 5]],
            flip: false, partial: false, slice: false, depth: null, hatch: DEFAULT_HATCH, emphasize: false,
        } as never;
        sheet.views.push(section);
        const proj = viewProjection(sheet, section)!;
        close(proj.section!.origin, [0, 5, 0]);
        close(proj.section!.sight, [0, 1, 0]);
    });
});

describe('composing a sheet', () => {
    const square: ViewGeometry = {
        edges: [
            { vis: true, cls: 'sharp', s: { t: 'line', a: [-10, -10], b: [10, -10] } },
            { vis: true, cls: 'sharp', s: { t: 'line', a: [10, -10], b: [10, 10] } },
            { vis: true, cls: 'sharp', s: { t: 'line', a: [10, 10], b: [-10, 10] } },
            { vis: true, cls: 'sharp', s: { t: 'line', a: [-10, 10], b: [-10, -10] } },
            { vis: false, cls: 'sharp', s: { t: 'line', a: [0, -10], b: [0, 10] } },
            { vis: true, cls: 'sharp', s: { t: 'circle', c: [0, 0], r: 3 } },
        ],
        points: [{ p: [-10, -10], m: [-10, -10, 5] }, { p: [10, -10], m: [10, -10, 5] }],
        circles: [{ c: [0, 0], r: 3, m: [0, 0, 5], full: true }],
        cut: [],
        box: [[-10, -10], [10, 10]],
    };
    const drawing = (sheet: DrawingSheet): Drawing => ({
        id: 'd1', name: 'Draw1', sheets: [sheet], titleBlock: {}, options: DEFAULT_DRAWING_OPTIONS, created: '2026-12-04',
    });
    const cc = { geometry: () => square, sourceName: () => 'Bracket', material: () => 'PLA', sheetIndex: 0 };

    it('centres a view on its position and leaves hidden edges out when they are removed', () => {
        const sheet = newSheet(1, 'A4', { showFormat: false });
        sheet.views.push(model({ at: [100, 80] }));
        const out = composeSheet(drawing(sheet), sheet, cc);
        expect(out.views[0].origin).toEqual([100, 80]);
        const lines = out.prims.filter((p) => p.t === 'line');
        expect(lines).toHaveLength(4);
        expect(out.prims.some((p) => p.pen === 'hidden')).toBe(false);
        sheet.views[0] = model({ at: [100, 80], display: { style: 'hiddenVisible', tangent: 'visible' } });
        expect(composeSheet(drawing(sheet), sheet, cc).prims.filter((p) => p.pen === 'hidden')).toHaveLength(1);
    });

    it('lines a projected view up with its parent', () => {
        const sheet = newSheet(1, 'A4', { showFormat: false });
        sheet.views.push(model({ at: [100, 80] }));
        sheet.views.push({ ...model({ id: 'v2', at: [180, 95] }), kind: 'projected', parent: 'v1', direction: [1, 0], scale: { mode: 'parent' } } as never);
        const placed = placeViews(sheet, () => square);
        expect(placed.get('v2')!.origin).toEqual([180, 80]);
    });

    it('measures dimensions and finds their references again', () => {
        const dim = { id: 'a1', type: 'dimension' as const, view: 'v1', kind: 'linear' as const, refs: [], orient: 'horizontal' as const, at: [0, -20] as [number, number] };
        const refs = [{ kind: 'point' as const, p: [-10.01, -10] as [number, number] }, { kind: 'point' as const, p: [10, -9.99] as [number, number] }];
        const found = refs.map((r) => resolveRef(r, square)!);
        expect(found[0]).toMatchObject({ kind: 'point', p: [-10, -10] });
        expect(dimensionValue(dim, found, false)).toBeCloseTo(20);
        expect(dimensionValue({ ...dim, kind: 'diameter' }, [{ kind: 'circle', c: [0, 0], r: 3 }], false)).toBe(6);
        // Nothing there any more: dangling.
        expect(resolveRef({ kind: 'point', p: [50, 50] }, square)).toBeNull();
        const angle = dimensionValue({ ...dim, kind: 'angle', at: [5, 5] },
            [{ kind: 'line', a: [0, 0], b: [10, 0] }, { kind: 'line', a: [0, 0], b: [0, 10] }], false);
        expect(angle).toBeCloseTo(90);
    });

    it('formats values with their decimals', () => {
        expect(formatNumber(12.5, 2, false)).toBe('12.50');
        expect(formatNumber(12.5, 2, true)).toBe('12.5');
        expect(formatNumber(-0.0001, 2, false)).toBe('0.00');
    });

    it('hatches inside the loops only (even-odd)', () => {
        const outer: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
        const hole: [number, number][] = [[4, 4], [6, 4], [6, 6], [4, 6]];
        const segs = hatchSegments([outer, hole], 0, 1);
        // A line through the hole is split in two.
        const at5 = segs.filter(([a]) => Math.abs(a[1] - 5) < 1e-9);
        expect(at5).toHaveLength(2);
        expect(segs.every(([a, b]) => a[0] >= -1e-9 && b[0] <= 10 + 1e-9)).toBe(true);
    });

    it('draws the title block with the model\'s name and the sheet\'s scale', () => {
        const sheet = newSheet(1, 'A3', { scale: [1, 2] });
        sheet.views.push(model());
        const texts = composeSheet(drawing(sheet), sheet, cc).prims.filter((p) => p.t === 'text').map((p) => (p as { text: string }).text);
        expect(texts).toContain('Bracket');
        expect(texts).toContain('PLA');
        expect(texts).toContain('1 : 2');
        expect(texts).toContain('1 of 1');
    });
});
