import { describe, expect, it } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { freeRotate, levelQuaternion, rolledUp, rollFromLevel, smoothDamp, squareUp, type OrbitPose } from './freeOrbit';

const HEIGHT = 800;

/** The isometric-ish start the app opens with: elevated, Y up made square to the view. */
function start(): OrbitPose {
    const target = new Vector3(12, -3, 40);
    const position = target.clone().add(new Vector3(150, 120, 170));
    return { position, target, up: squareUp(position, target, new Vector3(0, 1, 0))! };
}

function forwardOf(p: OrbitPose): Vector3 {
    return p.target.clone().sub(p.position).normalize();
}

function expectOrthonormal(p: OrbitPose): void {
    expect(p.up.length()).toBeCloseTo(1, 9);
    expect(p.up.dot(forwardOf(p))).toBeCloseTo(0, 9);
}

/** Drags `pixels` in total in steps of `step` pixels, across (x) or up and down (y). */
function drag(pose: OrbitPose, axis: 'x' | 'y', pixels: number, step: number, each?: (p: OrbitPose, prev: OrbitPose) => void): OrbitPose {
    let p = pose;
    for (let done = 0; done < Math.abs(pixels); done += step) {
        const d = Math.sign(pixels) * step;
        const next = freeRotate(p, axis === 'x' ? d : 0, axis === 'y' ? d : 0, HEIGHT);
        each?.(next, p);
        p = next;
    }
    return p;
}

describe('free view rotation', () => {
    it('turns a full 360 degrees across the screen back to the start, at a constant distance', () => {
        const s = start();
        const radius = s.position.distanceTo(s.target);
        // A full turn is one view height of drag, as camera-controls turns.
        const end = drag(s, 'x', HEIGHT, 1, (p) => {
            expect(p.position.distanceTo(p.target)).toBeCloseTo(radius, 6);
            expect(p.target.equals(s.target)).toBe(true);
            expectOrthonormal(p);
        });
        expect(end.position.distanceTo(s.position)).toBeLessThan(1e-6 * radius);
        expect(end.up.distanceTo(s.up)).toBeLessThan(1e-9);
    });

    it('turns a full 360 degrees up and over the top and round the back, back to the start', () => {
        const s = start();
        const radius = s.position.distanceTo(s.target);
        const step = 2;
        const stepAngle = (2 * Math.PI * step) / HEIGHT;
        let highest = -Infinity;
        let upsideDown = false;
        const end = drag(s, 'y', -HEIGHT, step, (p, prev) => {
            expect(p.position.distanceTo(p.target)).toBeCloseTo(radius, 6);
            expectOrthonormal(p);
            // No jump or flip anywhere, the poles included: every step turns the view by exactly one step.
            expect(forwardOf(p).angleTo(forwardOf(prev))).toBeCloseTo(stepAngle, 9);
            expect(p.up.angleTo(prev.up)).toBeCloseTo(stepAngle, 9);
            highest = Math.max(highest, p.position.y - p.target.y);
            upsideDown ||= p.up.y < -0.5;
        });
        // It went straight over the top (no stop short of the pole) and the view was upside down on the far side.
        expect(highest).toBeCloseTo(radius, 3);
        expect(upsideDown).toBe(true);
        expect(end.position.distanceTo(s.position)).toBeLessThan(1e-6 * radius);
        expect(end.up.distanceTo(s.up)).toBeLessThan(1e-9);
    });

    it('turns in the same sense as camera-controls: dragging right swings the camera left, dragging down lifts it', () => {
        const target = new Vector3(0, 0, 0);
        const level: OrbitPose = { position: new Vector3(0, 0, 100), target, up: new Vector3(0, 1, 0) };
        // Camera-controls: theta falls when dragging right, so the camera moves toward -x from the front.
        expect(freeRotate(level, 10, 0, HEIGHT).position.x).toBeLessThan(0);
        // Phi falls when dragging down, so the camera rises.
        expect(freeRotate(level, 0, 10, HEIGHT).position.y).toBeGreaterThan(0);
    });

    it('keeps the turn about the screen axes after a roll, not about world Y', () => {
        const s = start();
        const rolled = drag(drag(s, 'y', -150, 3), 'x', 120, 3);
        // A drag straight across turns about the current screen up: the up does not change, the view does.
        const next = freeRotate(rolled, 40, 0, HEIGHT);
        expect(next.up.distanceTo(rolled.up)).toBeLessThan(1e-9);
        expect(forwardOf(next).angleTo(forwardOf(rolled))).toBeCloseTo((2 * Math.PI * 40) / HEIGHT, 9);
        // A drag straight up or down turns about the current screen right: that stays put.
        const right = (p: OrbitPose) => forwardOf(p).cross(p.up);
        expect(right(freeRotate(rolled, 0, 40, HEIGHT)).distanceTo(right(rolled))).toBeLessThan(1e-9);
    });

    it('does not drift over many small mixed steps', () => {
        let p = start();
        const radius = p.position.distanceTo(p.target);
        for (let i = 0; i < 20000; i++) {
            p = freeRotate(p, Math.sin(i * 0.37) * 3, Math.cos(i * 0.11) * 3, HEIGHT);
        }
        expect(p.position.distanceTo(p.target)).toBeCloseTo(radius, 6);
        expectOrthonormal(p);
    });
});

describe('levelling the view', () => {
    it('measures the roll of an orientation from level, and the rolled up gives it back', () => {
        const position = new Vector3(5, 60, 80);
        const forward = new Vector3(-0.3, -0.5, -1).normalize();
        for (const angle of [0, 0.4, -1.2, 2.9, -3.0]) {
            const up = rolledUp(forward, angle)!;
            const q = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(position, position.clone().add(forward), up));
            expect(rollFromLevel(q, position)).toBeCloseTo(angle, 9);
            const rebuilt = levelQuaternion(position, forward).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle));
            expect(Math.abs(rebuilt.dot(q))).toBeCloseTo(1, 9);
        }
    });

    it('a level view has no roll', () => {
        const s = start();
        const q = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(s.position, s.target, new Vector3(0, 1, 0)));
        expect(rollFromLevel(q, s.position)).toBeCloseTo(0, 9);
    });

    it('eases a roll to nothing over the transition time without overshoot', () => {
        let [angle, velocity] = [1.5, 0];
        let previous = angle;
        for (let t = 0; t < 2; t += 1 / 60) {
            [angle, velocity] = smoothDamp(angle, 0, velocity, 0.22, 1 / 60);
            expect(angle).toBeLessThanOrEqual(previous);
            expect(angle).toBeGreaterThanOrEqual(0);
            previous = angle;
        }
        expect(angle).toBeLessThan(1e-4);
    });
});
