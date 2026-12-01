// Which Claude Code program the Agent SDK runs. A source checkout has the one npm installs with the SDK. The installers
// leave it out (it is Anthropic's to distribute), so an installed app uses the Claude Code installed on this computer.

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';

export interface ClaudeLookup {
    platform: NodeJS.Platform;
    env: NodeJS.ProcessEnv;
    home: string;
    exists: (file: string) => boolean;
    /** Whether the SDK's own program for this machine is installed. */
    bundled: () => boolean;
}

function bundledWithSdk(): boolean {
    const require = createRequire(import.meta.url);
    const base = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
    return [base, `${base}-musl`].some((name) => {
        try {
            require.resolve(`${name}/package.json`);
            return true;
        } catch {
            return false;
        }
    });
}

const here: ClaudeLookup = { platform: process.platform, env: process.env, home: homedir(), exists: existsSync, bundled: bundledWithSdk };

/** Where Claude Code's installers put it, then the folders of PATH (a menu entry may start with a short one). */
export function claudeCandidates({ platform, env, home }: Pick<ClaudeLookup, 'platform' | 'env' | 'home'>): string[] {
    const win = platform === 'win32';
    const p = win ? path.win32 : path.posix;
    const pathVar = (win ? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] : env.PATH) ?? '';
    const onPath = pathVar.split(p.delimiter).filter(Boolean);
    // Windows can only start a real program here, not npm's claude.cmd: take the one inside the npm package.
    const inPackage = (dir: string) => p.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    if (win) {
        const npm = env.APPDATA ? [p.join(env.APPDATA, 'npm')] : [];
        return [
            p.join(home, '.local', 'bin', 'claude.exe'),
            ...onPath.map((dir) => p.join(dir, 'claude.exe')),
            ...[...npm, ...onPath].map(inPackage),
        ];
    }
    const usual = [
        p.join(home, '.local', 'bin'), p.join(home, '.claude', 'local'), '/usr/local/bin', '/opt/homebrew/bin',
        p.join(home, '.npm-global', 'bin'),
    ];
    return [...usual, ...onPath].map((dir) => p.join(dir, 'claude'));
}

/** The SDK option naming the program to run; empty when the SDK has its own. */
export function claudeExecutable(lookup: ClaudeLookup = here): { pathToClaudeCodeExecutable?: string } {
    const chosen = lookup.env.JARVIS_CLAUDE_PATH;
    if (chosen) {
        return { pathToClaudeCodeExecutable: chosen };
    }
    if (lookup.bundled()) {
        return {};
    }
    // With none found, the plain name makes the SDK report that Claude Code is not installed.
    return { pathToClaudeCodeExecutable: claudeCandidates(lookup).find(lookup.exists) ?? 'claude' };
}
