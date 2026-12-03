import { describe, expect, it, vi } from 'vitest';

vi.mock('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url', () => ({ default: '' }));

import { previewDelay } from './toolForm';

describe('the wait before a tool preview', () => {
    it('is next to nothing at first and while answers are quick, and longer after a slow answer', () => {
        expect(previewDelay(null)).toBeLessThanOrEqual(30);
        expect(previewDelay(60)).toBeLessThanOrEqual(30);
        expect(previewDelay(900)).toBe(250);
    });
});
