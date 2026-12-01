import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import type { Project, Vec3 } from '@jarvis/core';
import { DragSession } from './dragSession';

const history = {
    name: 'Test',
    // The first component is the fixed one, so the dragged block comes second.
    parts: [{ id: 'base', name: 'Base', position: [0, 0, 0], rotation: [0, 0, 0] }, { id: 'p1', name: 'Block', position: [1, 2, 3], rotation: [0, 30, 0] }],
    assembly: { mates: [], folders: [] },
} as unknown as Project;

describe('dragging a component without mates', () => {
    it('slides it level with the screen and keeps its turn', () => {
        const drag = DragSession.start(history, 'p1', 0, [0, 0, 0])!;
        drag.pull({ origin: [1, 2, 100], direction: [0, 0, -1] });
        const moved = drag.pull({ origin: [11, 7, 100], direction: [0, 0, -1] }).p1;
        expect(moved.position.map((n) => +n.toFixed(6))).toEqual([11, 7, 3]);
        expect(moved.rotation).toEqual([0, 30, 0]);
    });

    it('turns it about its own point', () => {
        const drag = DragSession.start(history, 'p1', 0, [0, 0, 0])!;
        const turned = drag.turn(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 6), [0, 0, 0] as Vec3).p1;
        expect(turned.position.map((n) => +n.toFixed(4))).toEqual([1, 2, 3]);
        expect(turned.rotation.map((n) => +n.toFixed(3))).toEqual([0, 60, 0]);
    });
});
