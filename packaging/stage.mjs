// Assembles the app as the installers ship it, in out/stage: the built web app, the server and its production packages,
// a Node runtime and the launcher. It builds for the machine it runs on (some packages are native). Only files tracked
// by git are copied, so nothing of the builder's own (projects, settings, keys) can get in.
//   node packaging/stage.mjs

import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIcons } from './icon.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const STAGE = join(OUT, 'stage');
const WINDOWS = process.platform === 'win32';

// Fonts for sketch text on Windows: the same families the Linux package takes from the distribution.
const FONTS = [
    {
        url: 'https://github.com/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.zip',
        sha256: '7576310b219e04159d35ff61dd4a4ec4cdba4f35c00e002a136f00e96a908b0a',
    },
    {
        url: 'https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz',
        sha256: '7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0',
    },
];

const run = (command, cwd) => execSync(command, { cwd, stdio: 'inherit' });

/** Every file under a folder, as paths. */
function files(folder) {
    return readdirSync(folder, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(folder, e.name)) : [join(folder, e.name)]);
}

async function addFonts() {
    const target = join(STAGE, 'fonts');
    mkdirSync(target, { recursive: true });
    for (const { url, sha256 } of FONTS) {
        const res = await fetch(url);
        const data = Buffer.from(await res.arrayBuffer());
        if (!res.ok || createHash('sha256').update(data).digest('hex') !== sha256) {
            throw new Error(`The download of ${url} failed or is not the expected file.`);
        }
        const unpacked = join(OUT, 'fonts', basename(url).replace(/\.(zip|tar\.gz)$/, ''));
        mkdirSync(unpacked, { recursive: true });
        const archive = join(OUT, 'fonts', basename(url));
        writeFileSync(archive, data);
        // Windows' own tar (bsdtar) reads zip and tar.gz alike.
        execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', unpacked]);
        for (const file of files(unpacked)) {
            const name = basename(file);
            if (name.endsWith('.ttf') || name === 'LICENSE') {
                cpSync(file, join(target, name === 'LICENSE' ? `${basename(unpacked)}-LICENSE.txt` : name));
            }
        }
    }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });

run(`npm run build -w @jarvis/web -- --outDir "${join(STAGE, 'web')}" --emptyOutDir`, ROOT);

const WANTED = [
    /^package(-lock)?\.json$/, /^tsconfig\.base\.json$/, /^apps\/web\/package\.json$/,
    /^apps\/server\/(package|tsconfig)\.json$/, /^apps\/server\/(src|jarvis-plugin)\//,
    /^packages\/core\//, /^scripts\//, /^examples\//, /^tools\/solidworks\//,
];
const NOT_WANTED = /(\.test\.tsx?|\/(testSetup|testProject|testSamples)\.ts)$/;
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0');
for (const file of tracked) {
    if (WANTED.some((w) => w.test(file)) && !NOT_WANTED.test(file)) {
        cpSync(join(ROOT, file), join(STAGE, file));
    }
}

run('npm ci --omit=dev --no-audit --no-fund --workspace=@jarvis/server --workspace=@jarvis/core', STAGE);

// npm links the workspaces; an installer needs real folders. The core package moves to where it is imported from.
const modules = join(STAGE, 'node_modules');
rmSync(join(modules, '@jarvis'), { recursive: true, force: true });
cpSync(join(STAGE, 'packages', 'core'), join(modules, '@jarvis', 'core'), { recursive: true });
rmSync(join(STAGE, 'packages'), { recursive: true, force: true });
rmSync(join(STAGE, 'apps', 'web'), { recursive: true, force: true });
// Claude Code itself is Anthropic's to distribute: the app uses the one installed on the computer (claudeCode.ts).
for (const name of readdirSync(join(modules, '@anthropic-ai'))) {
    if (name.startsWith('claude-agent-sdk-')) {
        rmSync(join(modules, '@anthropic-ai', name), { recursive: true, force: true });
    }
}

// The Node that builds is the Node that ships, with its licence (beside the program on Windows, one level up elsewhere).
mkdirSync(join(STAGE, 'runtime'));
cpSync(process.execPath, join(STAGE, 'runtime', WINDOWS ? 'node.exe' : 'node'), { dereference: true });
const licence = [dirname(process.execPath), dirname(dirname(process.execPath))].map((d) => join(d, 'LICENSE')).find(existsSync);
if (!licence) {
    throw new Error('The licence of this Node installation was not found; build with an official Node download.');
}
cpSync(licence, join(STAGE, 'runtime', 'LICENSE'));

cpSync(join(ROOT, 'packaging', 'launcher.mjs'), join(STAGE, 'launcher.mjs'));
writeIcons(STAGE);
if (WINDOWS) {
    await addFonts();
}
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
console.log(`Jarvis Studio ${version} staged in ${STAGE}`);
