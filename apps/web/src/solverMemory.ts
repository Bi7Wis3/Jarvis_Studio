// The PlaneGCS build has a fixed 22 MB of memory and cannot grow it: a large sketch (a long pattern) ran it out,
// which aborts the solver for good. Its memory limits are rewritten in the binary before it is started.

/** Memory given to the solver, in 64 KiB pages (512 MB: taken from the system only as far as it is used). */
export const SOLVER_PAGES = 8192;

function leb(n: number): number[] {
    const out: number[] = [];
    do {
        const b = n & 0x7f;
        n >>>= 7;
        out.push(n ? b | 0x80 : b);
    } while (n);
    return out;
}

function readLeb(bytes: Uint8Array, at: number): [value: number, next: number] {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
        const b = bytes[at++];
        value |= (b & 0x7f) << shift;
        if (b < 0x80) {
            return [value >>> 0, at];
        }
    }
}

/** The WebAssembly binary with its own memory set to `pages` from the start (unchanged if it has none, or more). */
export function withRoom(bytes: Uint8Array, pages = SOLVER_PAGES): Uint8Array {
    for (let at = 8; at < bytes.length;) {
        const id = bytes[at];
        const [size, body] = readLeb(bytes, at + 1);
        if (id === 5) {
            const [count, first] = readLeb(bytes, body);
            const flags = bytes[first];
            const [min, afterMin] = readLeb(bytes, first + 1);
            // Only one plain memory with a maximum is rewritten (shared or 64-bit memories are left alone).
            if (count !== 1 || flags !== 1 || min >= pages) {
                return bytes;
            }
            const [, afterMax] = readLeb(bytes, afterMin);
            const section = [...leb(1), 1, ...leb(pages), ...leb(pages), ...bytes.subarray(afterMax, body + size)];
            return Uint8Array.from([...bytes.subarray(0, at), 5, ...leb(section.length), ...section, ...bytes.subarray(body + size)]);
        }
        at = body + size;
    }
    return bytes;
}

/** The solver's binary as shipped. */
export async function solverBytes(wasmUrl?: string): Promise<Uint8Array> {
    if (wasmUrl) {
        const response = await fetch(wasmUrl);
        if (!response.ok) {
            throw new Error(`The sketch solver could not be loaded (${response.status}).`);
        }
        return new Uint8Array(await response.arrayBuffer());
    }
    // Outside the browser (tests): from the package on disk.
    const node = (name: string) => import(/* @vite-ignore */ name) as Promise<Record<string, (...args: never[]) => unknown>>;
    const [{ createRequire }, { readFileSync }, { dirname, join }] = await Promise.all([node('node:module'), node('node:fs'), node('node:path')]);
    const resolve = (createRequire as (from: string) => { resolve(id: string): string })(import.meta.url).resolve;
    const folder = (dirname as (path: string) => string)(resolve('@salusoft89/planegcs'));
    const file = (join as (...parts: string[]) => string)(folder, 'planegcs_dist', 'planegcs.wasm');
    return new Uint8Array((readFileSync as (path: string) => Uint8Array)(file));
}

type Started = (instance: WebAssembly.Instance) => void;

/** The option that starts the solver with room: Emscripten hands over its imports and takes the instance back. */
export function roomyStart(wasmUrl?: string): { instantiateWasm(imports: WebAssembly.Imports, started: Started): object } {
    return {
        instantiateWasm(imports, started) {
            // Failing here would leave the start waiting for ever: the binary is then started as shipped.
            void solverBytes(wasmUrl).then(async (bytes) => {
                const made = await WebAssembly.instantiate(withRoom(bytes) as BufferSource, imports)
                    .catch(() => WebAssembly.instantiate(bytes as BufferSource, imports));
                started(made.instance);
            });
            return {};
        },
    };
}
