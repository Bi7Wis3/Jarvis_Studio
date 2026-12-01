// Draws the app icon (a ring around a glowing core) and writes it as PNG and as ICO, without any image library.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const BACK = [13, 20, 28];
const GLOW = [86, 214, 255];

/** The colour and opacity at a point, in coordinates from -1 to 1. */
function shade(x, y) {
    const r = Math.hypot(x, y);
    if (r > 0.98) {
        return [0, 0, 0, 0];
    }
    const lit = r < 0.24 || (r > 0.56 && r < 0.7) || (r > 0.82 && r < 0.86) ? 1 : Math.max(0, 0.45 - Math.abs(r - 0.3) * 2);
    return [...BACK.map((c, i) => c + (GLOW[i] - c) * lit), 255];
}

export function png(size) {
    const rows = Buffer.alloc((size * 4 + 1) * size);
    const samples = 4;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const sum = [0, 0, 0, 0];
            for (let j = 0; j < samples; j++) {
                for (let i = 0; i < samples; i++) {
                    const c = shade(((x + (i + 0.5) / samples) / size) * 2 - 1, ((y + (j + 0.5) / samples) / size) * 2 - 1);
                    for (let k = 0; k < 3; k++) {
                        sum[k] += c[k] * c[3];
                    }
                    sum[3] += c[3];
                }
            }
            const at = y * (size * 4 + 1) + 1 + x * 4;
            for (let k = 0; k < 3; k++) {
                rows[at + k] = sum[3] ? Math.round(sum[k] / sum[3]) : 0;
            }
            rows[at + 3] = Math.round(sum[3] / (samples * samples));
        }
    }
    const chunk = (type, data) => {
        const body = Buffer.concat([Buffer.from(type), data]);
        const out = Buffer.alloc(body.length + 8);
        out.writeUInt32BE(data.length, 0);
        body.copy(out, 4);
        out.writeUInt32BE(crc32(body), body.length + 4);
        return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(size, 0);
    head.writeUInt32BE(size, 4);
    head.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

/** An .ico holding a PNG picture per size. */
export function ico(sizes) {
    const pictures = sizes.map(png);
    const head = Buffer.alloc(6 + 16 * sizes.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(sizes.length, 4);
    let offset = head.length;
    sizes.forEach((size, i) => {
        const at = 6 + 16 * i;
        head.set([size % 256, size % 256, 0, 0], at);
        head.writeUInt16LE(1, at + 4);
        head.writeUInt16LE(32, at + 6);
        head.writeUInt32LE(pictures[i].length, at + 8);
        head.writeUInt32LE(offset, at + 12);
        offset += pictures[i].length;
    });
    return Buffer.concat([head, ...pictures]);
}

export function writeIcons(folder) {
    writeFileSync(join(folder, 'jarvis-studio.png'), png(256));
    writeFileSync(join(folder, 'jarvis-studio.ico'), ico([16, 32, 48, 256]));
}
