// Turning Chamfer: breaks a convex corner of the outside profile with one pass along the chamfer line, nose
// radius compensated.

import type { CamTool } from './tools';
import {
    requireFinite, requireTurnTool, turnRates, turnSpeed, turnSpeedProblem, turnWriter,
    type TurnMachine, type TurnPath, type TurnPoint, type TurnProfile, type TurnSpeed, type TurnStock,
} from './turning';

export interface TurnChamferSettings {
    speed: TurnSpeed;
    /** The picked corner: a point of the outside profile. */
    corner: TurnPoint;
    /** Length of the chamfer along Z. Default 0.5 mm. */
    chamferWidth: number;
    /** Degrees from the Z axis. Default 45. */
    chamferAngle: number;
    /** The pass runs on past both ends of the chamfer by this much. Default 0.5 mm. */
    chamferExtension: number;
    /** Left on the chamfer. Default 0. */
    radialStockToLeave: number;
    axialStockToLeave: number;
    /** Clearance over the stock for rapids. Default 1 mm. */
    safeDistance: number;
    /** Degrees kept between the trailing edge and a chamfer falling towards the chuck. Default 2. */
    toolClearanceAngleBack: number;
}

export function newTurnChamferSettings(tool: CamTool, machine: TurnMachine, corner: TurnPoint): TurnChamferSettings {
    requireTurnTool(tool, ['general'], 'Chamfering');
    return {
        speed: turnSpeed(tool, machine), corner, chamferWidth: 0.5, chamferAngle: 45, chamferExtension: 0.5,
        radialStockToLeave: 0, axialStockToLeave: 0, safeDistance: 1, toolClearanceAngleBack: 2,
    };
}

/** The chamfer's ends on the faces either side of the corner, front first, or a plain-words error. */
export function turnChamferLine(profile: TurnPoint[], corner: TurnPoint, width: number, angle: number): { from: TurnPoint; to: TurnPoint; rising: boolean } {
    if (!(width > 0)) {
        throw new Error('The chamfer width must be more than 0');
    }
    if (!(angle > 0 && angle < 90)) {
        throw new Error('The chamfer angle must be more than 0 and less than 90 degrees');
    }
    // The front face of the part counts as a face of its first corner.
    const pts = profile[0].x > 0 ? [{ z: profile[0].z, x: 0 }, ...profile] : profile;
    const i = pts.findIndex((p, k) => k > 0 && k < pts.length - 1 && Math.hypot(p.z - corner.z, p.x - corner.x) < 1e-3);
    if (i < 0) {
        throw new Error('Pick a corner of the profile with a face on each side');
    }
    const c = pts[i];
    const a = pts[i - 1];
    const b = pts[i + 1];
    const u1 = { z: c.z - a.z, x: c.x - a.x };
    const u2 = { z: b.z - c.z, x: b.x - c.x };
    const l1 = Math.hypot(u1.z, u1.x);
    const l2 = Math.hypot(u2.z, u2.x);
    // Convex (seen from outside): the profile turns clockwise in the (z, x) plane going towards the chuck.
    const turn = u1.z * u2.x - u1.x * u2.z;
    if (!(turn > 1e-12 * l1 * l2)) {
        throw new Error('A chamfer breaks an outside (convex) corner; this corner is not one');
    }
    const t = angle * Math.PI / 180;
    // Rising towards the chuck when the corner is the top of a face looking to the front.
    const options = [{ z: -Math.cos(t), x: Math.sin(t) }, { z: -Math.cos(t), x: -Math.sin(t) }];
    const cross = (p: { z: number; x: number }, q: { z: number; x: number }) => p.z * q.x - p.x * q.z;
    const d = options.find((o) => cross(u1, o) > 0 && cross(o, u2) > 0);
    if (!d) {
        throw new Error('The chamfer angle does not fit between the faces at this corner');
    }
    const length = width / Math.cos(t);
    // s1 * u1/l1 + s2 * u2/l2 = length * d, solved for the distances back from the corner along each face.
    const e1 = { z: u1.z / l1, x: u1.x / l1 };
    const e2 = { z: u2.z / l2, x: u2.x / l2 };
    const det = e1.z * e2.x - e1.x * e2.z;
    const s1 = length * (d.z * e2.x - d.x * e2.z) / det;
    const s2 = length * (e1.z * d.x - e1.x * d.z) / det;
    if (s1 < -1e-9 || s2 < -1e-9) {
        throw new Error('The chamfer angle does not fit between the faces at this corner');
    }
    if (s1 > l1 + 1e-9 || s2 > l2 + 1e-9) {
        throw new Error('The chamfer is bigger than the faces next to the corner');
    }
    return { from: { z: c.z - s1 * e1.z, x: c.x - s1 * e1.x }, to: { z: c.z + s2 * e2.z, x: c.x + s2 * e2.x }, rising: d.x > 0 };
}

export function turnChamferToolpath(tool: CamTool, stock: TurnStock, profile: TurnProfile, s: TurnChamferSettings): TurnPath {
    const model = requireTurnTool(tool, ['general'], 'Chamfering', s.toolClearanceAngleBack);
    if (model.hand === 'L') {
        throw new Error('A left hand tool cuts towards the tailstock: use a right hand or neutral tool');
    }
    const problem = turnSpeedProblem(s.speed);
    if (problem) {
        throw new Error(problem);
    }
    requireFinite({ 'chamfer extension': s.chamferExtension, 'corner Z': s.corner.z, 'corner X': s.corner.x });
    if (!(s.chamferExtension >= 0) || !(s.radialStockToLeave >= 0) || !(s.axialStockToLeave >= 0)) {
        throw new Error('The extension and the stock to leave must be 0 or more');
    }
    if (!(s.safeDistance > 0)) {
        throw new Error('The safe distance must be more than 0');
    }
    const line = turnChamferLine(profile.outer, s.corner, s.chamferWidth, s.chamferAngle);
    if (line.rising ? s.chamferAngle > model.risingLimit + 1e-9 : s.chamferAngle > model.fallingLimit + 1e-9) {
        throw new Error(`This tool can cut a chamfer ${line.rising ? 'rising' : 'falling'} towards the chuck at up to ${line.rising ? model.risingLimit : model.fallingLimit} degrees`);
    }
    const r = model.noseRadius;
    const dz = line.to.z - line.from.z;
    const dx = line.to.x - line.from.x;
    const len = Math.hypot(dz, dx);
    const ud = { z: dz / len, x: dx / len };
    // Outward normal (away from the material), and the stock to leave as a rectangle's corner in that direction.
    const n = { z: ud.x, x: -ud.z };
    const shift = { z: Math.sign(n.z) * s.axialStockToLeave + r * n.z, x: s.radialStockToLeave + r * n.x };
    const tip = (p: TurnPoint, along: number): TurnPoint => ({ z: p.z + along * ud.z + shift.z - r, x: p.x + along * ud.x + shift.x - r });
    const a = tip(line.from, -s.chamferExtension);
    const b = tip(line.to, s.chamferExtension);
    const top = stock.diameter / 2;
    const safeX = top + s.safeDistance;
    const rates = turnRates(s.speed, 2 * Math.max(line.from.x, line.to.x));
    const w = turnWriter(s.speed.clockwise, s.speed.coolant);
    w.speed(rates.rpm);
    w.rapid({ z: Math.max(stock.zFront, a.z) + s.safeDistance, x: safeX });
    w.rapid({ z: a.z, x: safeX });
    w.rapid({ z: a.z, x: a.x + s.safeDistance });
    w.feed('lead', a, rates.leadIn);
    w.feed('cut', b, rates.cutting);
    w.rapid({ z: b.z, x: safeX });
    return w.done();
}
