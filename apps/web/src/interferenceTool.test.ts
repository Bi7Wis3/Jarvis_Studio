import { describe, expect, it } from 'vitest';
import { parseInterference, resultKey } from './interferenceTool';

describe('interference results', () => {
    it('reads the tool\'s answer and keys each pair by its sides', () => {
        const results = [{ a: { partId: 'p1', copy: 0, body: 0, name: 'Base' }, b: { partId: 'p2', copy: 1, body: 0, name: 'Pin copy 2' }, kind: 'interference', volume: 12.5 }];
        const text = `1 interference found.\n1. Base and Pin copy 2: 12.5 mm³\n\n\`\`\`json\n${JSON.stringify({ results })}\n\`\`\``;
        const parsed = parseInterference(text)!;
        expect(parsed).toHaveLength(1);
        expect(parsed[0].volume).toBe(12.5);
        expect(resultKey(parsed[0])).toBe('p1#0#0|p2#1#0');
        expect(parseInterference('No interferences.')).toBeNull();
    });
});
