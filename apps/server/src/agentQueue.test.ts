import { describe, expect, it } from 'vitest';
import { Jarvis } from './agent.js';
import { serverDefaults } from './settings.js';
import { ProjectStore } from './store.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A session that records what it is given and finishes a request only when told to. */
function harness() {
    const given: string[] = [];
    const events: string[] = [];
    let interrupts = 0;
    const results: ((value: unknown) => void)[] = [];
    const run = (({ prompt }: { prompt: AsyncIterable<any> }) => {
        void (async () => {
            for await (const m of prompt) {
                given.push(String(m.message.content).split('\n').pop()!);
            }
        })();
        return {
            async *[Symbol.asyncIterator]() {
                for (;;) {
                    yield await new Promise((resolve) => results.push(resolve));
                }
            },
            interrupt: async () => void interrupts++,
            close: () => {},
        };
    }) as never;
    const jarvis = new Jarvis(new ProjectStore(), [], {
        status: () => {}, sentence: () => {}, model: () => {}, error: (m) => void events.push(`error ${m}`),
        interrupted: (turn) => void events.push(`interrupted ${turn}`),
        started: (turn) => void events.push(`started ${turn}`),
        finished: (turn) => void events.push(`finished ${turn}`),
    }, () => ({ ...serverDefaults().ai, apiKey: '' }), run);
    const finish = async () => {
        results.shift()!({ type: 'result', subtype: 'success' });
        await tick();
    };
    return { jarvis, given, events, finish, interrupts: () => interrupts };
}

describe('requests sent while Jarvis is busy', () => {
    it('wait their turn and leave the one in progress alone', async () => {
        const h = harness();
        h.jarvis.prompt('first');
        h.jarvis.prompt('second');
        h.jarvis.prompt('third');
        await tick();
        expect(h.given).toEqual(['first']);
        expect(h.interrupts()).toBe(0);
        await h.finish();
        expect(h.given).toEqual(['first', 'second']);
        await h.finish();
        await h.finish();
        expect(h.given).toEqual(['first', 'second', 'third']);
        expect(h.events).toEqual(['finished 1', 'started 2', 'finished 2', 'started 3', 'finished 3']);
    });

    it('are all dropped by stop, and a later request waits for the stopped one to end', async () => {
        const h = harness();
        h.jarvis.prompt('first');
        h.jarvis.prompt('second');
        await tick();
        h.jarvis.stop();
        expect(h.events).toEqual(['interrupted 1', 'interrupted 2']);
        expect(h.interrupts()).toBe(1);
        h.jarvis.prompt('third');
        await tick();
        expect(h.given).toEqual(['first']);
        await h.finish();
        expect(h.given).toEqual(['first', 'third']);
        await h.finish();
        expect(h.events.slice(2)).toEqual(['started 3', 'finished 3']);
    });
});
