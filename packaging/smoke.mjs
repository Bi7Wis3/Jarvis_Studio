// Checks an installed (or staged) copy: it starts through the launcher, serves its page, builds the example's parts with
// the CAD kernel, has fonts for sketch text, and ends by itself once nothing uses it.
//   node packaging/smoke.mjs <app folder>

import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const app = resolve(process.argv[2] ?? 'out/stage');
const port = Number(process.env.SMOKE_PORT ?? 4770);
const base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(tmpdir(), 'jarvis-smoke-'));

function check(ok, what) {
    if (!ok) {
        throw new Error(`Failed: ${what}`);
    }
    console.log(`ok: ${what}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, seconds, test) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
        const value = await test().catch(() => null);
        if (value) {
            console.log(`ok: ${what}`);
            return value;
        }
    }
    throw new Error(`Timed out: ${what}`);
}

const node = join(app, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
const launcher = spawn(node, [join(app, 'launcher.mjs')], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, JARVIS_DATA_DIR: data, JARVIS_PORT: String(port), JARVIS_NO_BROWSER: '1', JARVIS_IDLE_EXIT: '15' },
});
let exit = null;
launcher.on('exit', (code) => (exit = code));

try {
    await until('the server answers and serves the web app', 90, async () => (await (await fetch(`${base}/api/health`)).json()).web);

    const page = await (await fetch(base)).text();
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1];
    check(script, 'the page names its script');
    const js = await fetch(base + script);
    const code = await js.text();
    check(js.ok && js.headers.get('content-type').startsWith('text/javascript'), 'the script is served');
    const wasm = /\/assets\/[\w.-]+\.wasm/.exec(code)?.[0];
    if (wasm) {
        const res = await fetch(base + wasm);
        check(res.ok && res.headers.get('content-type') === 'application/wasm', 'the sketch solver is served');
    }
    check((await fetch(`${base}/..%2f..%2fpackage.json`)).status === 404, 'nothing outside the web folder is served');

    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    let project = null;
    let meshes = null;
    socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === 'state') {
            project = message.project;
        } else if (message.type === 'meshes') {
            meshes = message;
        }
    };
    const keys = await until('the CAD kernel builds the example', 180, async () => {
        if (!project?.parts.length || !meshes) {
            return null;
        }
        const failed = Object.entries(meshes.errors);
        if (failed.length) {
            console.error(failed);
        }
        // Hidden parts are left unbuilt.
        const shown = project.parts.filter((p) => !project.view.hidden?.includes(p.id));
        const built = shown.map((p) => meshes.keys[p.id]).filter(Boolean);
        return built.length && built.length + failed.length >= shown.length ? built : null;
    });
    check(Object.keys(meshes.errors).length === 0, `all ${keys.length} parts shown build without errors`);
    check((await (await fetch(`${base}/api/mesh3/${keys[0]}`)).arrayBuffer()).byteLength > 100, 'a mesh is served');
    check((await (await fetch(`${base}/api/fonts`)).json()).fonts.length > 0, 'fonts for sketch text are found');
    socket.close();

    await until('the app ends by itself when idle', 90, async () => exit !== null);
    check(exit === 0, 'it ends cleanly');
} finally {
    if (exit === null) {
        launcher.kill();
    }
}
process.exit(0);
