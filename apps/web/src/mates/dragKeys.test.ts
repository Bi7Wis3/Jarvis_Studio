import { describe, expect, it } from 'vitest';
import { defaultSettings, normaliseSettings } from '@jarvis/core/settings';
import { dragAsked } from './dragKeys';

const press = (button: number, keys: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {}) =>
    ({ button, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...keys });

describe('component drags', () => {
    it('matches the button and exactly the keys held', () => {
        expect(dragAsked(press(0, { shiftKey: true }), 'shift+left', 'ctrl+left', false)).toBe('move');
        expect(dragAsked(press(0, { ctrlKey: true }), 'shift+left', 'ctrl+left', false)).toBe('rotate');
        expect(dragAsked(press(0, { metaKey: true, shiftKey: true }), 'ctrl+shift+left', 'ctrl+right', false)).toBe('move');
        expect(dragAsked(press(2, { ctrlKey: true }), 'ctrl+shift+left', 'ctrl+right', false)).toBe('rotate');
        expect(dragAsked(press(0, { altKey: true }), 'shift+left', 'ctrl+left', true)).toBeNull();
        expect(dragAsked(press(1), 'shift+left', 'ctrl+left', true)).toBeNull();
        expect(dragAsked(press(0, { shiftKey: true }), 'off', 'off', true)).toBeNull();
    });

    it('takes a drag without keys only when the option is on', () => {
        expect(dragAsked(press(0), 'shift+left', 'ctrl+left', true)).toBe('move');
        expect(dragAsked(press(2), 'shift+left', 'ctrl+left', true)).toBe('rotate');
        expect(dragAsked(press(0), 'shift+left', 'ctrl+left', false)).toBeNull();
    });

    it('keeps valid, different drags in the settings', () => {
        expect(defaultSettings().general).toMatchObject({ moveDrag: 'shift+left', rotateDrag: 'ctrl+left' });
        expect(normaliseSettings({ general: { moveDrag: 'left', rotateDrag: 'nonsense' } }).general)
            .toMatchObject({ moveDrag: 'shift+left', rotateDrag: 'ctrl+left' });
        expect(normaliseSettings({ general: { moveDrag: 'ctrl+right', rotateDrag: 'ctrl+right' } }).general)
            .toMatchObject({ moveDrag: 'ctrl+right', rotateDrag: 'off' });
    });
});
