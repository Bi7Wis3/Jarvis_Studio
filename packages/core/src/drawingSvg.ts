// A composed drawing sheet as an SVG document, 1:1 in millimetres (File > Save As SVG of a drawing).

import type { ComposedSheet, Prim } from './drawingCompose';
import { PENS } from './drawingCompose';

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One primitive as an SVG element, in a coordinate system with y up (the caller flips the sheet). */
export function primSvg(p: Prim): string {
    const pen = PENS[p.pen];
    const stroke = `stroke="${pen.color}" stroke-width="${n(pen.width)}"${pen.dash ? ` stroke-dasharray="${pen.dash.map(n).join(' ')}"` : ''} fill="none" stroke-linecap="round" stroke-linejoin="round"`;
    switch (p.t) {
        case 'line': return `<line x1="${n(p.a[0])}" y1="${n(p.a[1])}" x2="${n(p.b[0])}" y2="${n(p.b[1])}" ${stroke}/>`;
        case 'poly': return `<${p.closed ? 'polygon' : 'polyline'} points="${p.pts.map((q) => `${n(q[0])},${n(q[1])}`).join(' ')}" ${stroke}/>`;
        case 'circle': return `<circle cx="${n(p.c[0])}" cy="${n(p.c[1])}" r="${n(p.r)}" ${stroke}/>`;
        case 'arc': {
            const x0 = p.c[0] + p.r * Math.cos(p.a0);
            const y0 = p.c[1] + p.r * Math.sin(p.a0);
            const x1 = p.c[0] + p.r * Math.cos(p.a1);
            const y1 = p.c[1] + p.r * Math.sin(p.a1);
            const large = p.a1 - p.a0 > Math.PI ? 1 : 0;
            // y is up here, so counter-clockwise is the positive sweep.
            return `<path d="M${n(x0)} ${n(y0)}A${n(p.r)} ${n(p.r)} 0 ${large} 1 ${n(x1)} ${n(y1)}" ${stroke}/>`;
        }
        case 'fill': return `<path d="${p.loops.map((l) => `M${l.map((q) => `${n(q[0])} ${n(q[1])}`).join('L')}Z`).join('')}" fill="${pen.color}" fill-rule="evenodd" stroke="none"/>`;
        case 'text': {
            const anchor = p.anchor;
            // Text is drawn upright: undo the sheet's flip locally.
            const rot = p.angle ? ` rotate(${n(-p.angle)})` : '';
            return `<text transform="translate(${n(p.at[0])} ${n(p.at[1])}) scale(1 -1)${rot}" font-family="Helvetica, Arial, sans-serif" font-size="${n(p.h)}"${p.bold ? ' font-weight="bold"' : ''} text-anchor="${anchor}" fill="${pen.color}">${esc(p.text)}</text>`;
        }
    }
}

/** The sheet as a standalone SVG file. */
export function sheetSvg(sheet: ComposedSheet): string {
    const body = sheet.prims.map(primSvg).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n`
        + `<svg xmlns="http://www.w3.org/2000/svg" width="${n(sheet.width)}mm" height="${n(sheet.height)}mm" viewBox="0 0 ${n(sheet.width)} ${n(sheet.height)}">\n`
        + `<rect width="${n(sheet.width)}" height="${n(sheet.height)}" fill="#ffffff"/>\n`
        + `<g transform="translate(0 ${n(sheet.height)}) scale(1 -1)">\n${body}\n</g>\n</svg>\n`;
}
