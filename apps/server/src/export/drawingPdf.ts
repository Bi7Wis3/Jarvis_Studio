// A drawing as a PDF, one page per sheet at full size (1:1 in mm), vector lines and Helvetica text, written by hand
// so no PDF library is needed: line widths and dash patterns after the pens, arcs as Bézier curves, even-odd fills.

import { PENS, type ComposedSheet, type Prim } from '@jarvis/core/drawingCompose';
import { textWidth } from '@jarvis/core/drawingText';

const PT = 72 / 25.4;
const f = (v: number) => {
    const r = Math.round(v * PT * 1000) / 1000;
    return Object.is(r, -0) ? '0' : String(r);
};

/** WinAnsi bytes for the text (characters outside it become ?), escaped for a PDF string. */
function pdfString(text: string): string {
    const map: Record<string, number> = { 'Ø': 0xd8, 'ø': 0xf8, '°': 0xb0, '±': 0xb1, '×': 0xd7, 'µ': 0xb5, '²': 0xb2, '³': 0xb3 };
    let out = '';
    for (const ch of text) {
        let code = ch.charCodeAt(0);
        if (map[ch] !== undefined) {
            code = map[ch];
        } else if (code > 126 || code < 32) {
            code = 63;
        }
        const c = String.fromCharCode(code);
        out += c === '(' || c === ')' || c === '\\' ? `\\${c}` : code > 126 ? `\\${code.toString(8).padStart(3, '0')}` : c;
    }
    return `(${out})`;
}

/** Bézier pieces of an arc (counter-clockwise, at most 90° each). */
function arcPath(cx: number, cy: number, r: number, a0: number, a1: number, move: boolean): string {
    const pieces = Math.max(1, Math.ceil((a1 - a0) / (Math.PI / 2) - 1e-9));
    const step = (a1 - a0) / pieces;
    const k = (4 / 3) * Math.tan(step / 4);
    let s = move ? `${f(cx + r * Math.cos(a0))} ${f(cy + r * Math.sin(a0))} m\n` : '';
    for (let i = 0; i < pieces; i++) {
        const t0 = a0 + i * step;
        const t1 = t0 + step;
        const p0 = [cx + r * Math.cos(t0), cy + r * Math.sin(t0)];
        const p3 = [cx + r * Math.cos(t1), cy + r * Math.sin(t1)];
        const p1 = [p0[0] - k * r * Math.sin(t0), p0[1] + k * r * Math.cos(t0)];
        const p2 = [p3[0] + k * r * Math.sin(t1), p3[1] - k * r * Math.cos(t1)];
        s += `${f(p1[0])} ${f(p1[1])} ${f(p2[0])} ${f(p2[1])} ${f(p3[0])} ${f(p3[1])} c\n`;
    }
    return s;
}

function primOps(p: Prim): string {
    const pen = PENS[p.pen];
    const rgb = pen.color === '#000000' ? '0 0 0' : [1, 3, 5].map((i) => (parseInt(pen.color.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
    const style = `${rgb} RG ${rgb} rg ${f(pen.width)} w [${(pen.dash ?? []).map(f).join(' ')}] 0 d\n`;
    switch (p.t) {
        case 'line': return `${style}${f(p.a[0])} ${f(p.a[1])} m ${f(p.b[0])} ${f(p.b[1])} l S\n`;
        case 'poly': return `${style}${p.pts.map((q, i) => `${f(q[0])} ${f(q[1])} ${i ? 'l' : 'm'}`).join(' ')} ${p.closed ? 's' : 'S'}\n`;
        case 'circle': return `${style}${arcPath(p.c[0], p.c[1], p.r, 0, Math.PI * 2, true)}s\n`;
        case 'arc': return `${style}${arcPath(p.c[0], p.c[1], p.r, p.a0, p.a1, true)}S\n`;
        case 'fill': return `${rgb} rg ${p.loops.map((l) => `${l.map((q, i) => `${f(q[0])} ${f(q[1])} ${i ? 'l' : 'm'}`).join(' ')} h`).join(' ')} f*\n`;
        case 'text': {
            const w = textWidth(p.text, p.h, p.bold);
            const shift = p.anchor === 'middle' ? w / 2 : p.anchor === 'end' ? w : 0;
            const a = ((p.angle ?? 0) * Math.PI) / 180;
            const [c, s] = [Math.cos(a), Math.sin(a)];
            const x = p.at[0] - shift * c;
            const y = p.at[1] - shift * s;
            return `BT /${p.bold ? 'F2' : 'F1'} ${f(p.h)} Tf ${rgb} rg ${c.toFixed(6)} ${s.toFixed(6)} ${(-s).toFixed(6)} ${c.toFixed(6)} ${f(x)} ${f(y)} Tm ${pdfString(p.text)} Tj ET\n`;
        }
    }
}

/** The sheets as one PDF document. */
export function writeDrawingPdf(sheets: ComposedSheet[], title: string): Buffer {
    const objects: string[] = [];
    const add = (body: string) => {
        objects.push(body);
        return objects.length;
    };
    const catalog = add('');
    const pagesId = add('');
    const font1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const font2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const pageIds: number[] = [];
    for (const sheet of sheets) {
        const content = `1 J 1 j\n1 1 1 rg 0 0 ${f(sheet.width)} ${f(sheet.height)} re f\n${sheet.prims.map(primOps).join('')}`;
        const stream = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`);
        pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${f(sheet.width)} ${f(sheet.height)}] `
            + `/Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> >> /Contents ${stream} 0 R >>`));
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const info = add(`<< /Title ${pdfString(title)} /Producer (Jarvis Studio) >>`);
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
        offsets.push(Buffer.byteLength(out, 'latin1'));
        out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
}
