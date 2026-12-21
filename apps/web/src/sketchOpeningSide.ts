import type { Vector3 } from 'three';

/**
 * Opening a sketch: which side of its plane to look from (1: the side the normal points to, -1: the other), the one
 * the view is on now; and for a level plane the hair of tilt along Z that keeps screen up nearest to what it is now
 * (0 for other planes). `direction`: where the view looks; `up`: its screen-up direction.
 */
export function openingSide(normal: Vector3, direction: Vector3, up: Vector3): [1 | -1, number] {
    const side = direction.dot(normal) > 1e-6 ? -1 : 1;
    if (Math.abs(normal.y) <= 0.999) {
        return [side, 0];
    }
    // Once the view looks straight down (or up) at the plane, screen up is where the view was heading over the
    // ground (against it from below), or its own screen up when it looked straight down already. Screen up can only
    // run along Z: a view heading along X gets sketch +v up.
    const below = normal.y * side < 0;
    let [hx, hz] = [direction.x * (below ? -1 : 1), direction.z * (below ? -1 : 1)];
    if (Math.hypot(hx, hz) < 0.05) {
        [hx, hz] = [up.x, up.z];
    }
    const tilt = Math.abs(hz) >= Math.abs(hx) && hz !== 0 ? -Math.sign(hz) * 0.002 : 0.002;
    return [side, tilt];
}
