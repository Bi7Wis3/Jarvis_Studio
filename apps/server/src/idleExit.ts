// Ends the installed app's server once nothing has used it for a while: no page open, no request waiting or running,
// and no calls from another client. A source checkout leaves this off.

import type { FastifyInstance } from 'fastify';

export interface IdleExitOptions {
    /** Idle seconds before the exit; 0 (or nothing sensible) turns it off. */
    seconds: number;
    busy: () => boolean;
    exit: () => void;
    /** How often to look, in milliseconds. */
    every?: number;
    now?: () => number;
}

export function exitWhenIdle(app: FastifyInstance, options: IdleExitOptions): void {
    const { seconds, busy, exit, every = 5000, now = Date.now } = options;
    if (!(seconds > 0)) {
        return;
    }
    let used = now();
    app.addHook('onRequest', async (request) => {
        // The launcher's own "are you there" does not count as use.
        if (request.url !== '/api/health') {
            used = now();
        }
    });
    const timer = setInterval(() => {
        if (busy()) {
            used = now();
        } else if (now() - used >= seconds * 1000) {
            clearInterval(timer);
            exit();
        }
    }, every);
    timer.unref();
}
