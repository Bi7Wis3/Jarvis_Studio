// Values typed while drawing (a length, an angle, coordinates) and the Enter key, which applies them or repeats the
// last command.

import { evaluate } from '../sketchGeometry';
import { sideDistance } from '../sketchEdit';
import { dist, mid, round, type Pt } from '../sketchMath';
import { place, endChain } from './drawing';
import { offsetAllowed, applyOffset, sketchEnter } from './editTools';
import { isEditTool, get, set } from './state';

/**
 * Enter while sketching: applies a typed value (an error goes to the status line), takes an edit tool's next step,
 * or ends the line chain in progress; 'done' when it was used here. With nothing in progress it answers 'repeat':
 * Enter then repeats the last command (SolidWorks keyboard shortcuts); it never leaves the sketch.
 */
export function enterKey(): 'done' | 'repeat' {
    const s = get();
    if (s.stage !== 'draw' || s.dimDraft) {
        return 'done';
    }
    if (s.typed) {
        const error = applyTyped();
        if (error) {
            set({ message: error });
        } else if (get().typed === s.typed && get().draft === s.draft && get().message === s.message) {
            // Nothing took the value (a zero size, or a point on top of the last one).
            set({ typed: '', message: 'That value cannot be drawn here; type a size above zero.' });
        }
        return 'done';
    }
    if (sketchEnter()) {
        return 'done';
    }
    if (s.draft.length) {
        if (s.tool === 'line' || s.tool === 'centerline' || s.tool === 'tangentArc' || s.tool === 'spline' || s.tool === 'styleSpline') {
            endChain();
        } else {
            set({ message: 'Finish the shape with a click, or press Esc to drop it.' });
        }
        return 'done';
    }
    if (s.picks.length || s.dimDrag || s.drag || s.offsetCurve || s.xform?.picks.length) {
        return 'done';
    }
    return 'repeat';
}

export function typeKey(key: string): boolean {
    const s = get();
    // Fillet and chamfer take a size at any time, offset a distance once its curve is picked.
    const sized = s.tool === 'fillet' || s.tool === 'chamfer' || (s.tool === 'offset' && !!s.offsetCurve);
    if (s.stage !== 'draw' || s.dimDraft) {
        return false;
    }
    if (!sized && (!s.draft.length || s.tool === 'select' || s.tool === 'dimension' || s.tool.startsWith('c:') || isEditTool(s.tool))) {
        return false;
    }
    if (key === 'Backspace') {
        // With nothing typed in an edit tool, Backspace still deletes the selection.
        if (sized && !s.typed) {
            return false;
        }
        set({ typed: s.typed.slice(0, -1) });
        return true;
    }
    // Edit tools take plain numbers only, so their letter shortcuts (X) keep working.
    if (sized ? /^[0-9.,\-*/+()]$/.test(key) : /^[0-9.,\-x*/+() ]$/.test(key)) {
        set({ typed: s.typed + key });
        return true;
    }
    return false;
}

/** Direction from `from` toward the cursor, or +u when the cursor is on it. */
function towardCursor(from: Pt): Pt {
    const c = get().cursor;
    if (!c || dist(c, from) < 1e-9) {
        return [1, 0];
    }
    const d = dist(from, c);
    return [(c[0] - from[0]) / d, (c[1] - from[1]) / d];
}

/** The cursor, or a point next to `p` when the cursor is on it (a click there would be taken as a repeat). */
function awayFrom(p: Pt): Pt {
    const c = get().cursor;
    return c && dist(c, p) > 1e-6 ? c : [p[0] + 1, p[1]];
}

/** Applies the typed dimension(s) and keeps them as driving dimensions on the new geometry. */
export function applyTyped(): string | null {
    const s = get();
    const values = s.typed.split(/[;x\s]+|,(?=\s*-?\d)/).filter(Boolean).map((t) => evaluate(t));
    if (!values.length || values.some((v) => v === null)) {
        set({ typed: '' });
        return 'Type a number, e.g. 40, 40/2 or 40 x 20';
    }
    const nums = values as number[];
    if (s.tool === 'fillet' || s.tool === 'chamfer') {
        const size = Math.abs(nums[0]);
        if (!size) {
            set({ typed: '' });
            return 'Type a size above zero';
        }
        set(s.tool === 'fillet' ? { filletRadius: size, typed: '', editText: `R${round(size)}` } : { chamferDistance: size, typed: '', editText: `${round(size)}` });
        return null;
    }
    if (s.tool === 'offset') {
        const d = s.cursor && s.offsetCurve ? sideDistance(s.geometry, s.offsetCurve, s.cursor, offsetAllowed(s)) : 1;
        applyOffset((Math.sign(d) || 1) * Math.abs(nums[0]));
        return null;
    }
    const last = s.draft[s.draft.length - 1];
    const [a, b] = nums;
    const step = (from: Pt, length: number, angle?: number): Pt => {
        const dir: Pt = angle !== undefined
            ? [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)]
            : towardCursor(from);
        return [round(from[0] + dir[0] * length), round(from[1] + dir[1] * length)];
    };
    switch (s.tool) {
        case 'line':
        case 'centerline':
        case 'midpointLine':
            place({ at: step(last.at, a, b) }, null, nums);
            break;
        case 'rect': {
            const c = s.cursor ?? [last.at[0] + 1, last.at[1] + 1];
            const su = Math.sign(c[0] - last.at[0]) || 1;
            const sv = Math.sign(c[1] - last.at[1]) || 1;
            place({ at: [round(last.at[0] + su * a), round(last.at[1] + sv * (b ?? a))] }, null, [a, b ?? a]);
            break;
        }
        case 'centerRect': {
            const c = s.cursor ?? [last.at[0] + 1, last.at[1] + 1];
            const su = Math.sign(c[0] - last.at[0]) || 1;
            const sv = Math.sign(c[1] - last.at[1]) || 1;
            place({ at: [round(last.at[0] + (su * a) / 2), round(last.at[1] + (sv * (b ?? a)) / 2)] }, null, [a, b ?? a]);
            break;
        }
        case 'centerArc':
            if (s.draft.length === 1) {
                // The radius, toward the cursor.
                place({ at: step(last.at, Math.abs(a)) }, null);
            } else {
                // The angle it sweeps, in degrees, the way the cursor went.
                const [c, start] = s.draft.map((d) => d.at);
                const sweep = (Math.abs(a) * Math.PI / 180) * (s.arcSweep < 0 ? -1 : 1);
                const from = Math.atan2(start[1] - c[1], start[0] - c[0]);
                set({ arcSweep: sweep });
                place({ at: [round(c[0] + Math.cos(from + sweep) * 10), round(c[1] + Math.sin(from + sweep) * 10)] }, null);
            }
            break;
        case 'circle':
            place({ at: [last.at[0] + Math.abs(a) / 2, last.at[1]] }, null, [a]);
            break;
        case 'polygon':
            place({ at: step(last.at, Math.abs(a)) }, null, [a]);
            break;
        case 'arc':
            if (s.draft.length === 1) {
                place({ at: step(last.at, a, b) }, null);
            } else {
                const [p0, p1] = s.draft.map((d) => d.at);
                const chord = dist(p0, p1);
                const r = Math.abs(a);
                if (r < chord / 2) {
                    set({ typed: '' });
                    return `The radius must be at least half the chord (${round(chord / 2, 0.01)} mm)`;
                }
                const m = mid(p0, p1);
                const n: Pt = [-(p1[1] - p0[1]) / chord, (p1[0] - p0[0]) / chord];
                const c = s.cursor ?? m;
                const side = Math.sign((c[0] - m[0]) * n[0] + (c[1] - m[1]) * n[1]) || 1;
                const sagitta = r - Math.sqrt(r * r - (chord / 2) ** 2);
                place({ at: [round(m[0] + n[0] * sagitta * side), round(m[1] + n[1] * sagitta * side)] }, null, [r]);
            }
            break;
        case 'slot':
            if (s.draft.length === 1) {
                place({ at: step(last.at, a, b) }, null);
            } else {
                place({ at: awayFrom(last.at) }, null, [a]);
            }
            break;
        case 'centerSlot':
        case 'arcSlot3':
        case 'centerArcSlot':
            // The width, once the slot's centres or arc are placed.
            if (s.draft.length === (s.tool === 'centerSlot' ? 2 : 3)) {
                place({ at: awayFrom(last.at) }, null, [a]);
            }
            break;
        case 'ellipse':
        case 'partialEllipse':
            if (s.draft.length === 1) {
                // Radius 1, toward the cursor.
                place({ at: step(last.at, Math.abs(a)) }, null, [a]);
            } else if (s.draft.length === 2) {
                // Radius 2, square to the first axis on the cursor's side.
                const [c, p] = s.draft.map((d) => d.at);
                const l = dist(c, p) || 1;
                const n: Pt = [-(p[1] - c[1]) / l, (p[0] - c[0]) / l];
                const cur = s.cursor ?? [c[0] + n[0], c[1] + n[1]];
                const side = Math.sign((cur[0] - c[0]) * n[0] + (cur[1] - c[1]) * n[1]) || 1;
                place({ at: [c[0] + n[0] * Math.abs(a) * side, c[1] + n[1] * Math.abs(a) * side] }, null, [a]);
            }
            break;
    }
    return null;

}
