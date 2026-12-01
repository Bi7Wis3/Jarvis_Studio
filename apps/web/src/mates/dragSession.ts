// One drag of a component in the assembly (ComponentDrag.tsx), apart from the pointer handling: which components
// may be dragged, where the pull puts them (their mates kept), the project as shown meanwhile, the project put back
// on Esc, and the one parts_update that saves the drag (one undo step).

import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { Project, Vec3 } from '@jarvis/core';
import { MateSystem, type Placement } from '@jarvis/core/mates';
import { analyseMates, holdingMatesOf } from './mateAnalysis';

export class DragSession {
    /** The placement the component had when the drag began, which turning starts from. */
    private from: Placement = { position: [0, 0, 0], rotation: [0, 0, 0] };

    /** The view direction the slide of a component without mates is level with: that of the first pull. */
    private facing: Vector3 | null = null;

    /** The mates that held the component and are suppressed when the drag is kept. */
    released: { id: string; name: string }[] = [];

    /** Where the drag has put each component it moved (the dragged one and the floating ones mated to it). */
    private placements: Record<string, Placement> = {};

    private constructor(private readonly system: MateSystem, readonly part: string, readonly copy: number, readonly grab: Vec3) {}

    /**
     * A drag of `part` (copy `copy`) by the point `grab` of it (part frame), or null when it may not move: a fixed or
     * fully defined component (the view turns instead). Mates in error are left out, as they hold nothing.
     */
    static start(history: Project, part: string, copy: number, grab: Vec3, release = false): DragSession | null {
        const analysis = analyseMates(history.parts, history.assembly);
        const state = analysis.components[part];
        // `release` (a drag with its keys held): a fully defined component is freed of the mates that hold it.
        const held = release ? holdingMatesOf(history.parts, history.assembly, part) : [];
        if (!history.parts.some((p) => p.id === part) || state === 'fixed' || (state === 'defined' && !held.length)) {
            return null;
        }
        const exclude = new Set([...Object.entries(analysis.mates).filter(([, s]) => s.state === 'error').map(([id]) => id), ...held.map((m) => m.id)]);
        const session = new DragSession(new MateSystem(history.parts, history.assembly, { exclude }), part, copy, grab);
        session.released = held.map((m) => ({ id: m.id, name: m.name ?? m.id }));
        const { position, rotation } = history.parts.find((p) => p.id === part)!;
        session.from = { position, rotation };
        return session;
    }

    /** Pulls the grabbed point towards the pointer's ray; returns every placement the drag has changed so far. */
    pull(ray: { origin: Vec3; direction: Vec3 }): Record<string, Placement> {
        // A pattern's copy is pulled by the point grabbed; the part itself slides level with the screen and keeps its
        // turn as far as its mates allow (SolidWorks: left-drag moves, right-drag turns).
        if (this.copy !== 0) {
            this.placements = { ...this.placements, ...this.system.drag({ part: this.part, copy: this.copy, grab: this.grab, ray }) };
            return this.placements;
        }
        const target = this.slide(ray);
        this.placements = this.system.mated(this.part)
            ? { ...this.placements, ...this.system.drag({ part: this.part, placement: target }) } : { [this.part]: target };
        return this.placements;
    }

    /** Where the pointer's ray puts the component: the grabbed point under it, level with the screen, the turn kept. */
    private slide(ray: { origin: Vec3; direction: Vec3 }): Placement {
        const turned = new Quaternion().setFromEuler(new Euler(...(this.from.rotation.map(MathUtils.degToRad) as Vec3), 'XYZ'));
        const grabbed = new Vector3(...this.grab).applyQuaternion(turned).add(new Vector3(...this.from.position));
        const direction = new Vector3(...ray.direction).normalize();
        this.facing ??= direction.clone();
        const origin = new Vector3(...ray.origin);
        const along = grabbed.clone().sub(origin).dot(this.facing) / direction.dot(this.facing);
        const position = origin.addScaledVector(direction, along).sub(grabbed).add(new Vector3(...this.from.position)).toArray() as Vec3;
        return { position, rotation: this.from.rotation };
    }

    /**
     * Turns the component by `by` (from where the drag began, in assembly axes) about its own point `centre`, as far as
     * its mates let it; returns every placement the drag has changed so far.
     */
    turn(by: Quaternion, centre: Vec3): Record<string, Placement> {
        const start = new Quaternion().setFromEuler(new Euler(...(this.from.rotation.map(MathUtils.degToRad) as Vec3), 'XYZ'));
        const end = by.clone().multiply(start);
        const position = new Vector3(...centre).applyQuaternion(start).add(new Vector3(...this.from.position))
            .sub(new Vector3(...centre).applyQuaternion(end)).toArray() as Vec3;
        const e = new Euler().setFromQuaternion(end, 'XYZ');
        const rotation = [e.x, e.y, e.z].map(MathUtils.radToDeg) as Vec3;
        this.placements = { ...this.placements, ...this.system.drag({ part: this.part, placement: { position, rotation } }) };
        return this.placements;
    }

    /** The project as shown during the drag: the moved components where the drag has put them. */
    shown(project: Project): Project {
        return { ...project, parts: project.parts.map((p) => (this.placements[p.id] ? { ...p, ...this.placements[p.id] } : p)) };
    }

    /**
     * The project as shown with everything the drag moved put back where the saved project has it (Esc): nothing was
     * sent, so the saved placements are the ones from before the drag.
     */
    restored(project: Project, history: Project): Project {
        return {
            ...project,
            parts: project.parts.map((p) => {
                const saved = this.placements[p.id] ? history.parts.find((q) => q.id === p.id) : undefined;
                return saved ? { ...p, position: saved.position, rotation: saved.rotation } : p;
            }),
        };
    }

    /** The one parts_update that saves the drag, or null when nothing moved. */
    updates(): { id: string; position: Vec3; rotation: Vec3 }[] | null {
        const entries = Object.entries(this.placements);
        return entries.length ? entries.map(([id, p]) => ({ id, position: p.position, rotation: p.rotation })) : null;
    }
}
