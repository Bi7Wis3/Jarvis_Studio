import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
        environment: 'node',
        setupFiles: ['apps/server/src/testSetup.ts'],
    },
});
