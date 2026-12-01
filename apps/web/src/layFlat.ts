// Lay flat: turns and moves a component so a flat face of it rests on the ground (the assembly's Top plane, y = 0),
// the picked point staying above the same spot.

import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { Part, Project, Vec3 } from '@jarvis/core';
import type { Placement } from '@jarvis/core/mates';
import { analyseMates } from './mates/mateAnalysis';
import { showError } from './menus';
import { clearPicked, runTool, useStudio } from './state';

/** The placement that puts the face through `point` with outward `normal` (part frame) face down on the ground. */
export function layFlatPlacement(part: Pick<Part, 'position' | 'rotation'>, point: Vec3, normal: Vec3): Placement {
    const now = new Quaternion().setFromEuler(new Euler(...(part.rotation.map(MathUtils.degToRad) as Vec3), 'XYZ'));
    const spot = new Vector3(...point).applyQuaternion(now).add(new Vector3(...part.position));
    const down = new Quaternion().setFromUnitVectors(new Vector3(...normal).normalize().applyQuaternion(now), new Vector3(0, -1, 0));
    const turned = down.multiply(now);
    const position = new Vector3(spot.x, 0, spot.z).sub(new Vector3(...point).applyQuaternion(turned));
    const e = new Euler().setFromQuaternion(turned, 'XYZ');
    // Only floating-point noise is taken off.
    const clean = (v: number) => Math.round(v * 1e10) / 1e10 + 0;
    return { position: position.toArray().map(clean) as Vec3, rotation: [e.x, e.y, e.z].map((v) => clean(MathUtils.radToDeg(v))) as Vec3 };
}

/** Why a component cannot be laid flat now, or null. */
export function layFlatBlocker(project: Project, partId: string): string | null {
    const part = project.parts.find((p) => p.id === partId);
    if (!part) {
        return 'That component is not there any more.';
    }
    if (analyseMates(project.parts, project.assembly).components[partId] === 'fixed') {
        return `${part.name} is fixed: right-click it and choose Float, then lay it flat.`;
    }
    if (project.assembly?.mates.some((m) => !m.suppressed && m.refs.some((r) => r.part === partId))) {
        return `${part.name} has mates that hold it: suppress or delete them, then lay it flat.`;
    }
    return null;
}

export function layFlat(partId: string, point: Vec3, normal: Vec3): void {
    const history = useStudio.getState().history;
    if (!history) {
        return;
    }
    const why = layFlatBlocker(history, partId);
    if (why) {
        showError(why);
        return;
    }
    const part = history.parts.find((p) => p.id === partId)!;
    clearPicked();
    void runTool('parts_update', { updates: [{ id: partId, ...layFlatPlacement(part, point, normal) }] }).then((r) => {
        if (r.isError) {
            showError(r.text);
        }
    });
}
