import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { plainIssue } from './jobs';

// A job shaped as the real one where it matters: operations with a name and their own settings under a key.
const schema = z.object({
    operations: z.array(z.object({
        name: z.string(),
        pocket: z.object({
            minRampDiameter: z.number().positive().optional(),
            rampRadialClearance: z.number().min(0).optional(),
            taperAngle: z.number().gt(-90).lt(90).optional(),
            feedOptimization: z.object({ feed: z.number().positive() }).optional(),
        }),
    })),
    stock: z.object({ side: z.number().max(1000) }).optional(),
});
const said = (input: unknown) => {
    const parsed = schema.safeParse(input);
    return parsed.success ? null : plainIssue(parsed.error.issues[0], input);
};
const job = (pocket: Record<string, unknown>) => ({ operations: [{ name: 'Other', pocket: {} }, { name: '2D Pocket1', pocket }] });

describe('refused values in plain words', () => {
    it('names the operation and the setting, and says what the value must be', () => {
        expect(said(job({ minRampDiameter: 0 }))).toBe('2D Pocket1: Minimum ramp diameter must be more than 0');
        expect(said(job({ rampRadialClearance: -1 }))).toBe('2D Pocket1: Ramp radial clearance cannot be less than 0');
        expect(said(job({ taperAngle: 95 }))).toBe('2D Pocket1: Taper angle must be less than 90');
        expect(said(job({ minRampDiameter: 'x' }))).toBe('2D Pocket1: Minimum ramp diameter must be a number');
        expect(said(job({ feedOptimization: { feed: 0 } }))).toBe('2D Pocket1: Feed optimization feed must be more than 0');
        expect(said({ operations: [], stock: { side: 2000 } })).toBe('Stock side cannot be more than 1000');
    });
});
