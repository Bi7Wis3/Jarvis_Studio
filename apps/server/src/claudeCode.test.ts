import { describe, expect, it } from 'vitest';
import { claudeExecutable, type ClaudeLookup } from './claudeCode.js';

const linux = (have: string[], more: Partial<ClaudeLookup> = {}): ClaudeLookup => ({
    platform: 'linux', env: { PATH: '/usr/bin' }, home: '/home/a', exists: (f) => have.includes(f), bundled: () => false, ...more,
});

describe('which Claude Code runs', () => {
    it('leaves the choice to the SDK when it has its own program', () => {
        expect(claudeExecutable(linux(['/usr/bin/claude'], { bundled: () => true }))).toEqual({});
    });

    it('finds the installed program, the user install first', () => {
        expect(claudeExecutable(linux(['/usr/bin/claude', '/home/a/.local/bin/claude'])))
            .toEqual({ pathToClaudeCodeExecutable: '/home/a/.local/bin/claude' });
        expect(claudeExecutable(linux(['/usr/bin/claude']))).toEqual({ pathToClaudeCodeExecutable: '/usr/bin/claude' });
    });

    it('takes the program inside the npm package on Windows, not the .cmd file', () => {
        const exe = 'C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
        expect(claudeExecutable({
            platform: 'win32', env: { Path: 'C:\\Windows', APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, home: 'C:\\Users\\a',
            exists: (f) => f === exe, bundled: () => false,
        })).toEqual({ pathToClaudeCodeExecutable: exe });
    });

    it('obeys JARVIS_CLAUDE_PATH, and names plain claude when none is found', () => {
        expect(claudeExecutable(linux([], { env: { JARVIS_CLAUDE_PATH: '/x/claude' } }))).toEqual({ pathToClaudeCodeExecutable: '/x/claude' });
        expect(claudeExecutable(linux([]))).toEqual({ pathToClaudeCodeExecutable: 'claude' });
    });
});
