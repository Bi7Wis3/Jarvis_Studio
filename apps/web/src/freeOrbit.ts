/**
 * Free view rotation, as in SolidWorks: a drag turns the view about the screen's own axes through the orbit point,
 * with no stop at straight up or down (camera-controls alone is a turntable with world Y up). The camera's up
 * follows the drag; the moves that set a view (standard views, Fit, Normal to, sketch framing, the turntable) are
 * defined with world Y up and call levelView first, which brings the up back to Y, easing out any roll.
 *
 * Kept free of Scene.tsx so the math can be tested on its own.
 */
import { Matrix4, Quaternion, Vector3, type Camera } from 'three';

const WORLD_UP = new Vector3(0, 1, 0);

export interface OrbitPose {
    position: Vector3;
    target: Vector3;
    up: Vector3;
}

/** The camera's screen up for this pose: `up` made square to the line of sight (null when it lies along it). */
export function squareUp(position: Vector3, target: Vector3, up: Vector3): Vector3 | null {
    const forward = target.clone().sub(position).normalize();
    const square = up.clone().addScaledVector(forward, -up.dot(forward));
    return square.length() < 1e-6 ? null : square.normalize();
}

/**
 * Turns a pose about its target by a drag of (dx, dy) pixels (screen x right, y down) in a view `height` pixels
 * tall: across the screen about the screen's vertical axis, up and down about its horizontal axis, at the speed
 * camera-controls turns (a full turn per view height) and in the same sense. The distance to the target is kept
 * and the result is re-squared, so many small steps do not drift. `up` must not lie along the line of sight.
 */
export function freeRotate(pose: OrbitPose, dx: number, dy: number, height: number): OrbitPose {
    const offset = pose.position.clone().sub(pose.target);
    const radius = offset.length();
    const up = squareUp(pose.position, pose.target, pose.up) ?? WORLD_UP.clone();
    const right = offset.clone().negate().cross(up).normalize();
    const across = new Quaternion().setFromAxisAngle(up, (-2 * Math.PI * dx) / height);
    const tilt = new Quaternion().setFromAxisAngle(right, (-2 * Math.PI * dy) / height);
    const turn = across.multiply(tilt);
    offset.applyQuaternion(turn).setLength(radius);
    const position = pose.target.clone().add(offset);
    const nextUp = up.applyQuaternion(turn);
    return { position, target: pose.target.clone(), up: squareUp(position, pose.target, nextUp) ?? nextUp.normalize() };
}

/** The orientation a camera at `position` looking along `forward` has with world Y up (as Object3D.lookAt gives). */
export function levelQuaternion(position: Vector3, forward: Vector3): Quaternion {
    const m = new Matrix4().lookAt(position, position.clone().add(forward), WORLD_UP);
    return new Quaternion().setFromRotationMatrix(m);
}

/**
 * How far (radians, about the line of sight) the orientation `q` is rolled from the level one looking the same
 * way: `levelQuaternion(...) * rotation about local Z by this angle` gives `q` back.
 */
export function rollFromLevel(q: Quaternion, position: Vector3): number {
    const forward = new Vector3(0, 0, -1).applyQuaternion(q);
    const c = levelQuaternion(position, forward).invert().multiply(q);
    // c is a turn about local Z only; keep the angle in (-pi, pi].
    let angle = 2 * Math.atan2(c.z, c.w);
    if (angle > Math.PI) {
        angle -= 2 * Math.PI;
    } else if (angle <= -Math.PI) {
        angle += 2 * Math.PI;
    }
    return angle;
}

/** Critically damped step toward `target` (the easing camera-controls uses), returning [value, velocity]. */
export function smoothDamp(current: number, target: number, velocity: number, smoothTime: number, delta: number): [number, number] {
    const omega = 2 / Math.max(1e-4, smoothTime);
    const x = omega * delta;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = current - target;
    const temp = (velocity + omega * change) * delta;
    return [target + (change + temp) * exp, (velocity - omega * temp) * exp];
}

/** The parts of camera-controls used here. */
export interface OrbitControls {
    enabled: boolean;
    distance: number;
    azimuthRotateSpeed: number;
    polarRotateSpeed: number;
    mouseButtons: { left: number; middle: number; right: number };
    touches: { one: number };
    getPosition(out: Vector3, receiveEndValue?: boolean): Vector3;
    getTarget(out: Vector3, receiveEndValue?: boolean): Vector3;
    setLookAt(px: number, py: number, pz: number, tx: number, ty: number, tz: number, enableTransition?: boolean): Promise<void>;
    setFocalOffset(x: number, y: number, z: number, enableTransition?: boolean): Promise<void>;
    updateCameraUp(): void;
    addEventListener(type: 'controlstart' | 'controlend', listener: () => void): void;
    removeEventListener(type: 'controlstart' | 'controlend', listener: () => void): void;
}

/**
 * The camera up that shows a view looking along `forward` rolled by `angle` (radians, about the line of sight) from
 * level: rollFromLevel gives `angle` back for the orientation lookAt makes with it.
 */
export function rolledUp(forward: Vector3, angle: number): Vector3 | null {
    const f = forward.clone().normalize();
    const x = f.clone().cross(WORLD_UP);
    if (x.length() < 1e-6) {
        return null;
    }
    x.normalize();
    const y = x.clone().cross(f);
    return y.multiplyScalar(Math.cos(angle)).addScaledVector(x, -Math.sin(angle));
}

// A roll still being eased out after a view was levelled. camera-controls already works with Y up then; only the
// camera's up (which its lookAt uses, so the focal offset stays right) is still turned.
const roll = { active: false, angle: 0, velocity: 0, smoothTime: 0.22 };

function finishRoll(camera: Camera): void {
    roll.active = false;
    roll.angle = 0;
    roll.velocity = 0;
    camera.up.copy(WORLD_UP);
}

/**
 * Brings the camera's up back to world Y before a move that sets the view, without anything jumping: the state is
 * re-expressed from where the camera is now (looking at the point straight ahead at the same distance, no focal
 * offset), and any roll this leaves is eased out over `smoothTime` (at once when not smooth). Does nothing when
 * the up is Y already.
 */
export function levelView(controls: OrbitControls, camera: Camera, smooth: boolean, smoothTime: number): void {
    if (roll.active) {
        roll.smoothTime = smoothTime;
        if (!smooth) {
            finishRoll(camera);
        }
        return;
    }
    if (camera.up.distanceToSquared(WORLD_UP) < 1e-12) {
        return;
    }
    const position = camera.position.clone();
    const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const angle = rollFromLevel(camera.quaternion, position);
    const target = position.clone().addScaledVector(forward, controls.distance);
    camera.up.copy(WORLD_UP);
    controls.updateCameraUp();
    void controls.setLookAt(position.x, position.y, position.z, target.x, target.y, target.z, false);
    void controls.setFocalOffset(0, 0, 0, false);
    const up = smooth && Math.abs(angle) > 1e-5 ? rolledUp(forward, angle) : null;
    if (up) {
        roll.active = true;
        roll.angle = angle;
        roll.velocity = 0;
        roll.smoothTime = smoothTime;
        camera.up.copy(up);
    }
}

/**
 * Call each frame before camera-controls updates the camera: eases out the roll left by levelView. Returns whether
 * a roll is still being eased out (so the caller keeps drawing frames).
 */
export function stepRoll(camera: Camera, delta: number): boolean {
    if (!roll.active) {
        return false;
    }
    [roll.angle, roll.velocity] = smoothDamp(roll.angle, 0, roll.velocity, roll.smoothTime, delta);
    const up = Math.abs(roll.angle) < 1e-5 ? null : rolledUp(camera.getWorldDirection(new Vector3()), roll.angle);
    if (!up) {
        finishRoll(camera);
        return false;
    }
    camera.up.copy(up);
    return true;
}

/**
 * Takes the rotate drags (whichever mouse button or single touch camera-controls has set to rotate) away from
 * camera-controls and turns the view freely instead. camera-controls still sees the drag (so its control events
 * and `active` work as before) but its own rotation speed is set to 0. Returns the clean-up.
 */
export function installFreeOrbit(
    controls: OrbitControls,
    element: HTMLElement,
    camera: Camera,
    action: { ROTATE: number; TOUCH_ROTATE: number },
): () => void {
    const speeds = [controls.azimuthRotateSpeed, controls.polarRotateSpeed];
    controls.azimuthRotateSpeed = 0;
    controls.polarRotateSpeed = 0;
    const pointers = new Map<number, { x: number; y: number; touch: boolean }>();
    let dragging = false;
    let height = 1;

    const rotating = (event: PointerEvent) => {
        if (!dragging || !controls.enabled) {
            return false;
        }
        if (event.pointerType === 'touch') {
            return [...pointers.values()].filter((p) => p.touch).length === 1 && controls.touches.one === action.TOUCH_ROTATE;
        }
        const { left, middle, right } = controls.mouseButtons;
        return (
            ((event.buttons & 1) !== 0 && left === action.ROTATE) ||
            ((event.buttons & 4) !== 0 && middle === action.ROTATE) ||
            ((event.buttons & 2) !== 0 && right === action.ROTATE)
        );
    };
    const down = (event: PointerEvent) => {
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, touch: event.pointerType === 'touch' });
        height = element.getBoundingClientRect().height || 1;
    };
    const move = (event: PointerEvent) => {
        const last = pointers.get(event.pointerId);
        if (!last) {
            return;
        }
        const dx = event.clientX - last.x;
        const dy = event.clientY - last.y;
        last.x = event.clientX;
        last.y = event.clientY;
        if ((dx === 0 && dy === 0) || !rotating(event)) {
            return;
        }
        const position = controls.getPosition(new Vector3(), false);
        const target = controls.getTarget(new Vector3(), false);
        // The up last set here, square to the view (while a roll is eased out, the one on screen: from here on
        // the drag owns the up).
        roll.active = false;
        const up = squareUp(position, target, camera.up) ?? new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        const next = freeRotate({ position, target, up }, dx, dy, height);
        camera.up.copy(next.up);
        controls.updateCameraUp();
        void controls.setLookAt(next.position.x, next.position.y, next.position.z, target.x, target.y, target.z, false);
    };
    const up = (event: PointerEvent) => {
        pointers.delete(event.pointerId);
    };
    const start = () => {
        dragging = true;
    };
    const end = () => {
        dragging = false;
    };
    const doc = element.ownerDocument;
    // Capture phase, so a press is seen even where something else handles it.
    element.addEventListener('pointerdown', down, { capture: true });
    doc.addEventListener('pointermove', move);
    doc.addEventListener('pointerup', up);
    doc.addEventListener('pointercancel', up);
    controls.addEventListener('controlstart', start);
    controls.addEventListener('controlend', end);
    return () => {
        element.removeEventListener('pointerdown', down, { capture: true });
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        doc.removeEventListener('pointercancel', up);
        controls.removeEventListener('controlstart', start);
        controls.removeEventListener('controlend', end);
        [controls.azimuthRotateSpeed, controls.polarRotateSpeed] = speeds;
    };
}
