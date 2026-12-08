import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const server = process.env.JARVIS_SERVER ?? 'http://127.0.0.1:4720';

export default defineConfig({
    plugins: [react()],
    server: {
        host: '127.0.0.1',
        port: Number(process.env.WEB_PORT ?? 4719),
        strictPort: true,
        // A file read while it is still being written gave a stale or empty module (white page) that stayed until
        // the next change: wait until a saved file has stopped growing before reloading it.
        watch: { awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 50 } },
        proxy: {
            '/api': server,
            '/mcp': server,
            '/ws': { target: server, ws: true },
        },
    },
});
