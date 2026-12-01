import { describe, expect, it } from 'vitest';
import { acknowledgement } from './acknowledge.js';

describe('the acknowledgement of a request', () => {
    it('confirms receipt and varies from one request to the next', () => {
        expect(acknowledgement(1, 0, false)).toBe('Got it, sir. One moment while I think it over.');
        expect(acknowledgement(2, 0, false)).not.toBe(acknowledgement(1, 0, false));
        expect(acknowledgement(5, 0, false)).toBe(acknowledgement(1, 0, false));
    });

    it('says how many pictures came with it', () => {
        expect(acknowledgement(1, 1, false)).toContain('I have your picture.');
        expect(acknowledgement(1, 2, false)).toContain('I have your 2 pictures.');
    });

    it('says when it has to wait for the request in progress', () => {
        expect(acknowledgement(2, 0, true)).toBe('Very good, sir. I will take that up when I have finished the current task.');
    });
});
