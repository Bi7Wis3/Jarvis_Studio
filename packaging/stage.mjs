// Assembles the app as the installers ship it, in out/stage: the built web app, the server and its production packages,
// a Node runtime and the launcher. It builds for the machine it runs on (some packages are native). Only files tracked
// by git are copied, so nothing of the builder's own (projects, settings, keys) can get in.
// Windows has no DejaVu or Liberation fonts for sketch text, so there JARVIS_PACKAGE_FONTS must name a folder with them
// and their licences, to be shipped along (the release workflow takes them from Ubuntu's packages).
//   node packaging/stage.mjs

import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeIcons } from './icon.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const STAGE = join(OUT, 'stage');
const WINDOWS = process.platform === 'win32';

const run = (command, cwd) => execSync(command, { cwd, stdio: 'inherit' });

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
    const fonts = process.env.JARVIS_PACKAGE_FONTS;
    if (!fonts || !existsSync(join(fonts, 'DejaVuSans.ttf')) || !existsSync(join(fonts, 'LiberationSans-Regular.ttf'))) {
        throw new Error('Set JARVIS_PACKAGE_FONTS to a folder with the DejaVu and Liberation fonts.');
    }
    cpSync(fonts, join(STAGE, 'fonts'), { recursive: true });
}
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
console.log(`Jarvis Studio ${version} staged in ${STAGE}`);
