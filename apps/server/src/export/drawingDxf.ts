// A drawing sheet as DXF (AutoCAD R12 ASCII, mm, sheet coordinates): a layer per kind of line (VISIBLE, HIDDEN,
// CENTER, DIM, HATCH, FORMAT...) with its line type, lines, arcs, circles, 2D polylines, text, and arrowheads as
// SOLID triangles. R12 has no hatch entity, so solid fills other than arrowheads go out as their outlines.

import { PENS, type ComposedSheet, type Pen, type Prim } from '@jarvis/core/drawingCompose';
import { textWidth } from '@jarvis/core/drawingText';

const num = (v: number) => {
    const r = Math.round(v * 1e6) / 1e6;
    return Object.is(r, -0) ? '0' : String(r);
};
const deg = (r: number) => (((r * 180) / Math.PI) % 360 + 360) % 360;

/** Line type name of a pen (CONTINUOUS when it has no dashes). */
function ltypeOf(pen: Pen): string {
    return PENS[pen].dash ? `JS_${pen.toUpperCase()}` : 'CONTINUOUS';
}

function header(sheet: ComposedSheet): string[] {
    return ['0', 'SECTION', '2', 'HEADER',
        '9', '$ACADVER', '1', 'AC1009',
        '9', '$EXTMIN', '10', '0', '20', '0', '30', '0',
        '9', '$EXTMAX', '10', num(sheet.width), '20', num(sheet.height), '30', '0',
        '9', '$LIMMIN', '10', '0', '20', '0',
        '9', '$LIMMAX', '10', num(sheet.width), '20', num(sheet.height),
        '9', '$MEASUREMENT', '70', '1',
        '0', 'ENDSEC'];
}

function tables(): string[] {
    const dashed = (Object.keys(PENS) as Pen[]).filter((p) => PENS[p].dash);
    const out = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LTYPE', '70', String(dashed.length + 1),
        '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0'];
    for (const pen of dashed) {
        const dash = PENS[pen].dash!;
        const total = dash.reduce((s, v) => s + v, 0);
        out.push('0', 'LTYPE', '2', ltypeOf(pen), '70', '0', '3', pen, '72', '65', '73', String(dash.length), '40', num(total));
        dash.forEach((v, i) => out.push('49', num(i % 2 ? -v : v)));
    }
    out.push('0', 'ENDTAB');
    const layers = new Map<string, { color: number; ltype: string }>();
    for (const pen of Object.keys(PENS) as Pen[]) {
        if (!layers.has(PENS[pen].layer)) {
            layers.set(PENS[pen].layer, { color: PENS[pen].aci, ltype: ltypeOf(pen) });
        }
    }
    out.push('0', 'TABLE', '2', 'LAYER', '70', String(layers.size));
    for (const [name, l] of layers) {
        out.push('0', 'LAYER', '2', name, '70', '0', '62', String(l.color), '6', l.ltype);
    }
    out.push('0', 'ENDTAB', '0', 'ENDSEC');
    return out;
}

function entity(p: Prim): string[] {
    const pen = PENS[p.pen];
    const common = ['8', pen.layer, '6', ltypeOf(p.pen), ...(pen.aci !== 7 ? ['62', String(pen.aci)] : [])];
    switch (p.t) {
        case 'line':
            return ['0', 'LINE', ...common, '10', num(p.a[0]), '20', num(p.a[1]), '30', '0', '11', num(p.b[0]), '21', num(p.b[1]), '31', '0'];
        case 'circle':
            return ['0', 'CIRCLE', ...common, '10', num(p.c[0]), '20', num(p.c[1]), '30', '0', '40', num(p.r)];
        case 'arc':
            if (p.a1 - p.a0 >= Math.PI * 2 - 1e-9) {
                return ['0', 'CIRCLE', ...common, '10', num(p.c[0]), '20', num(p.c[1]), '30', '0', '40', num(p.r)];
            }
            return ['0', 'ARC', ...common, '10', num(p.c[0]), '20', num(p.c[1]), '30', '0', '40', num(p.r), '50', num(deg(p.a0)), '51', num(deg(p.a1))];
        case 'poly': {
            const out = ['0', 'POLYLINE', ...common, '66', '1', '10', '0', '20', '0', '30', '0', '70', p.closed ? '1' : '0'];
            for (const q of p.pts) {
                out.push('0', 'VERTEX', '8', pen.layer, '10', num(q[0]), '20', num(q[1]), '30', '0');
            }
            out.push('0', 'SEQEND', '8', pen.layer);
            return out;
        }
        case 'fill': {
            const out: string[] = [];
            for (const loop of p.loops) {
                if (loop.length === 3 || loop.length === 4) {
                    // SOLID's corners go 1, 2, 4, 3 (a bow tie otherwise).
                    const [a, b, c, d] = loop.length === 3 ? [loop[0], loop[1], loop[2], loop[2]] : [loop[0], loop[1], loop[3], loop[2]];
                    out.push('0', 'SOLID', '8', pen.layer, ...(pen.aci !== 7 ? ['62', String(pen.aci)] : []),
                        '10', num(a[0]), '20', num(a[1]), '30', '0', '11', num(b[0]), '21', num(b[1]), '31', '0',
                        '12', num(c[0]), '22', num(c[1]), '32', '0', '13', num(d[0]), '23', num(d[1]), '33', '0');
                } else {
                    out.push(...entity({ t: 'poly', pts: loop, closed: true, pen: p.pen }));
                }
            }
            return out;
        }
        case 'text': {
            const just = p.anchor === 'middle' ? 1 : p.anchor === 'end' ? 2 : 0;
            const a = ((p.angle ?? 0) * Math.PI) / 180;
            const w = textWidth(p.text, p.h, p.bold);
            const shift = just === 1 ? w / 2 : just === 2 ? w : 0;
            // The first point is the text's left end on the baseline; the alignment point carries the justification.
            const left = [p.at[0] - shift * Math.cos(a), p.at[1] - shift * Math.sin(a)];
            return ['0', 'TEXT', '8', pen.layer, '10', num(left[0]), '20', num(left[1]), '30', '0', '40', num(p.h), '1', p.text,
                ...(p.angle ? ['50', num(p.angle)] : []),
                ...(just ? ['72', String(just), '11', num(p.at[0]), '21', num(p.at[1]), '31', '0'] : [])];
        }
    }
}

/** The sheet as a DXF file. */
export function writeDrawingDxf(sheet: ComposedSheet): string {
    const lines = [...header(sheet), ...tables(), '0', 'SECTION', '2', 'ENTITIES'];
    for (const p of sheet.prims) {
        lines.push(...entity(p));
    }
    lines.push('0', 'ENDSEC', '0', 'EOF');
    return `${lines.join('\n')}\n`;
}
