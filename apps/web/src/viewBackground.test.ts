import { describe, expect, it } from 'vitest';
import { coverWindow, fittedSize } from './viewBackground';

describe('the view background picture', () => {
    it('shows the middle of a picture that is taller or wider than the view', () => {
        // A square picture in a view twice as wide as high: the middle half of its height.
        expect(coverWindow(2, 1)).toEqual({ repeat: [1, 0.5], offset: [0, 0.25] });
        // A wide picture in a square view: the middle half of its width.
        expect(coverWindow(1, 2)).toEqual({ repeat: [0.5, 1], offset: [0.25, 0] });
        expect(coverWindow(1.5, 1.5)).toEqual({ repeat: [1, 1], offset: [0, 0] });
        expect(coverWindow(0, 2)).toEqual({ repeat: [1, 1], offset: [0, 0] });
    });

    it('brings a large picture down to size and leaves a small one alone', () => {
        expect(fittedSize(4000, 3000, 2000)).toEqual([2000, 1500]);
        expect(fittedSize(3000, 6000, 1500)).toEqual([750, 1500]);
        expect(fittedSize(800, 600, 1920)).toEqual([800, 600]);
    });
});
