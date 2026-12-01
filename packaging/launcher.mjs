// Starts an installed Jarvis Studio: the server, with the user's data folder, and the page in a window of the browser.
//   node launcher.mjs          start (or only open the page when it is already running)
//   node launcher.mjs setup    install the voice and speech recognition (needs Python 3)

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const APP = dirname(fileURLToPath(import.meta.url));
const WINDOWS = process.platform === 'win32';
// Projects, settings, the voice and the speech models live here, so an update or an uninstall leaves them alone.
const DATA = process.env.JARVIS_DATA_DIR ?? (WINDOWS
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'JarvisStudio')
    : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'jarvis-studio'));
const PORT = Number(process.env.JARVIS_PORT ?? 4720);
const URL_ = `http://127.0.0.1:${PORT}`;
const START_TIMEOUT_MS = 90000;

const env = {
    ...process.env,
    PORT: String(PORT),
    JARVIS_HOME: DATA,
    JARVIS_PROJECTS_DIR: process.env.JARVIS_PROJECTS_DIR ?? join(DATA, 'projects'),
    JARVIS_WEB_DIR: join(APP, 'web'),
    JARVIS_IDLE_EXIT: process.env.JARVIS_IDLE_EXIT ?? '180',
    // Windows has no DejaVu or Liberation fonts for sketch text, so the installer brings them.
    ...(existsSync(join(APP, 'fonts')) ? { JARVIS_FONT_DIRS: process.env.JARVIS_FONT_DIRS ?? join(APP, 'fonts') } : {}),
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Keeps a console window open long enough to read what went wrong. */
async function pause() {
    if (process.stdin.isTTY) {
        const ask = createInterface({ input: process.stdin, output: process.stdout });
        await ask.question('Press Enter to close this window.');
        ask.close();
    }
}

async function fail(message) {
    console.error(message);
    await pause();
    process.exit(1);
}

/** The server's health answer, {} when something else holds the port, or null when nothing answers. */
async function health() {
    try {
        const res = await fetch(`${URL_}/api/health`, { signal: AbortSignal.timeout(1500) });
        return await res.json().catch(() => ({}));
    } catch {
        return null;
    }
}

function onPath(name) {
    return (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, name)).find((file) => existsSync(file));
}

function start(command, args) {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => console.log(`Open ${URL_} in your browser.`));
    child.unref();
}

/** A window without tabs or an address bar where a Chromium browser is installed, else the default browser. */
function openPage() {
    if (process.env.JARVIS_NO_BROWSER) {
        return;
    }
    let browser;
    if (process.env.JARVIS_BROWSER !== 'default') {
        if (WINDOWS) {
            const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
            browser = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']
                .flatMap((exe) => roots.map((root) => join(root, exe))).find((file) => existsSync(file));
        } else {
            browser = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser']
                .map(onPath).find(Boolean);
        }
    }
    if (browser) {
        start(browser, [`--app=${URL_}`]);
    } else if (WINDOWS) {
        start('cmd', ['/c', 'start', '', URL_]);
    } else {
        start('xdg-open', [URL_]);
    }
}

async function run() {
    const running = await health();
    if (running) {
        if (running.web) {
            openPage();
            return;
        }
        await fail(`Port ${PORT} is in use by another program (or a development copy of Jarvis Studio). Close it and start again.`);
    }
    mkdirSync(env.JARVIS_PROJECTS_DIR, { recursive: true });
    // Started from the menu on Linux there is no terminal, so the server writes to a log file.
    const log = WINDOWS || process.stdout.isTTY ? null : openSync(join(DATA, 'jarvis-studio.log'), 'w');
    console.log(`Starting Jarvis Studio. Your projects are in ${env.JARVIS_PROJECTS_DIR}`);
    if (WINDOWS) {
        console.log('Closing this window stops Jarvis Studio. It also stops by itself a few minutes after its page is closed.');
    }
    const server = spawn(process.execPath, ['--import', 'tsx', join('src', 'index.ts')], {
        cwd: join(APP, 'apps', 'server'), env, stdio: log === null ? 'inherit' : ['ignore', log, log],
    });
    let exited = null;
    const done = new Promise((resolve) => {
        server.on('error', () => resolve((exited = 1)));
        server.on('exit', (code) => resolve((exited = code ?? 0)));
    });
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.on(signal, () => server.kill());
    }
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (exited === null && Date.now() < deadline) {
        if ((await health())?.web) {
            openPage();
            break;
        }
        await sleep(300);
    }
    const code = await done;
    if (code !== 0) {
        await fail(`Jarvis Studio stopped with an error (code ${code}).${log === null ? '' : ` See ${join(DATA, 'jarvis-studio.log')}`}`);
    }
}

/** The Python 3 command of this machine, or null. */
function python() {
    const tries = WINDOWS ? [['py', ['-3']], ['python', []]] : [['python3', []]];
    return tries.find(([command, args]) =>
        spawnSync(command, [...args, '-c', 'import sys, venv, ensurepip; sys.exit(sys.version_info[0] != 3)']).status === 0) ?? null;
}

async function setup() {
    if (!python()) {
        await fail(WINDOWS
            ? 'Python 3 is needed. Install it from python.org (tick "Add python.exe to PATH"), then run this again.'
            : 'Python 3 with venv is needed (on Debian and Ubuntu: sudo apt install python3 python3-venv). Then run this again.');
    }
    let gpu = false;
    if (spawnSync('nvidia-smi', ['-L']).status === 0 && process.stdin.isTTY) {
        const ask = createInterface({ input: process.stdin, output: process.stdout });
        gpu = /^y/i.test(await ask.question('An NVIDIA GPU was found. Also install its libraries for speech recognition (about 400 MB)? [y/N] '));
        ask.close();
    }
    mkdirSync(DATA, { recursive: true });
    for (const [name, options] of [['voice', []], ['stt', ['--moonshine', ...(gpu ? ['--gpu'] : [])]]]) {
        console.log(name === 'voice' ? 'Installing the voice…' : 'Installing speech recognition…');
        const script = join(APP, 'scripts', `setup-${name}.${WINDOWS ? 'ps1' : 'sh'}`);
        const result = WINDOWS
            ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...options], { stdio: 'inherit', env })
            : spawnSync('bash', [script, ...options], { stdio: 'inherit', env });
        if (result.status !== 0) {
            await fail('The setup did not finish; the messages above say why.');
        }
    }
    console.log('Done. Close Jarvis Studio if it is running and start it again.');
    await pause();
}

await (process.argv[2] === 'setup' ? setup() : run());
