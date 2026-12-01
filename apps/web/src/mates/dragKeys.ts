// Which component drag a mouse press asks for: the drags with keys held set in Options > General > Assemblies, and,
// with Move components by dragging on, a plain left (move) or right (rotate) drag.

import type { ComponentDragBinding } from '@jarvis/core/settings';

export interface Press {
    button: number;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
}

/** A press as a binding names it (Cmd counts as Ctrl); null for the middle and other buttons. */
export function pressBinding(e: Press): string | null {
    const button = e.button === 0 ? 'left' : e.button === 2 ? 'right' : null;
    return button && [(e.ctrlKey || e.metaKey) && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt', button].filter(Boolean).join('+');
}

export function dragAsked(e: Press, move: ComponentDragBinding, rotate: ComponentDragBinding, plain: boolean): 'move' | 'rotate' | null {
    const pressed = pressBinding(e);
    if (pressed === null) {
        return null;
    }
    if (pressed === 'left' || pressed === 'right') {
        return plain ? (pressed === 'left' ? 'move' : 'rotate') : null;
    }
    return pressed === move ? 'move' : pressed === rotate ? 'rotate' : null;
}
