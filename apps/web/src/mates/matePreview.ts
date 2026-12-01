// The Mate form's preview: the components themselves slide and turn to where the mate puts them (the saved project is
// not touched), and go back when the form closes without a mate.

import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { Part, Vec3 } from '@jarvis/core';
import type { Placement } from '@jarvis/core/mates';
import { useStudio } from '../state';

const SLIDE_MS = 350;
let frame = 0;

const turn = (rotation: Vec3) => new Quaternion().setFromEuler(new Euler(...(rotation.map(MathUtils.degToRad) as Vec3), 'XYZ'));

/** The placement a fraction `t` of the way from one to another; exactly the target at 1. */
export function between(from: Placement, to: Placement, t: number): Placement {
    if (t >= 1) {
        return { position: to.position, rotation: to.rotation };
    }
    const position = new Vector3(...from.position).lerp(new Vector3(...to.position), t).toArray() as Vec3;
    const e = new Euler().setFromQuaternion(turn(from.rotation).slerp(turn(to.rotation), t), 'XYZ');
    return { position, rotation: [e.x, e.y, e.z].map(MathUtils.radToDeg) as Vec3 };
}

function show(place: (part: Part) => Placement | null): void {
    const { project } = useStudio.getState();
    if (project) {
        useStudio.setState({ project: { ...project, parts: project.parts.map((p) => {
            const to = place(p);
            return to ? { ...p, position: to.position, rotation: to.rotation } : p;
        }) } });
    }
}

/** Slides the shown components to `placements`; those not named go to where they are saved. */
export function moveComponents(placements: Record<string, Placement>): void {
    cancelAnimationFrame(frame);
    const { project, history } = useStudio.getState();
    if (!project || !history) {
        return;
    }
    const saved = new Map(history.parts.map((p) => [p.id, p]));
    const moves = new Map<string, [Placement, Placement]>();
    for (const part of project.parts) {
        const to = placements[part.id] ?? saved.get(part.id);
        if (to && JSON.stringify([part.position, part.rotation]) !== JSON.stringify([to.position, to.rotation])) {
            moves.set(part.id, [part, to]);
        }
    }
    if (!moves.size) {
        return;
    }
    const start = performance.now();
    const step = (now: number) => {
        const x = Math.min(1, Math.max(0, (now - start) / SLIDE_MS));
        const eased = x * x * (3 - 2 * x);
        show((p) => {
            const move = moves.get(p.id);
            return move ? between(move[0], move[1], eased) : null;
        });
        if (x < 1) {
            frame = requestAnimationFrame(step);
        }
    };
    frame = requestAnimationFrame(step);
}

/** Puts every component back where it is saved, at once. */
export function restoreComponents(): void {
    cancelAnimationFrame(frame);
    const saved = new Map((useStudio.getState().history?.parts ?? []).map((p) => [p.id, p]));
    show((p) => saved.get(p.id) ?? null);
}
