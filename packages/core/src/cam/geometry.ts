// What the kernel reads off the model for an operation, in the job's machining coordinates (mm, Z along the tool).

export type P2 = [number, number];

/** A flat face seen along the tool: its outline and the openings in it. Loops are closed (the last point is not repeated). */
export interface PlanarRegion {
    z: number;
    /** Counter-clockwise seen from +Z; empty when only the openings are wanted (a contour inside them). */
    outer: P2[];
    /** Clockwise. */
    holes: P2[][];
    /**
     * For a pocket's floor: the Z of the top of the island inside each hole, in the order of `holes`. A cut above an
     * island's top passes over it. Absent (or not a number for one): the island is kept clear of at every depth.
     */
    holeTops?: (number | null)[];
}

/** A round hole whose axis lies along the tool. */
export interface HoleGeometry {
    x: number;
    y: number;
    /** 0 for a picked point: a place to drill, with no hole there yet. */
    diameter: number;
    /** Z of its upper and lower ends. */
    top: number;
    bottom: number;
    /** Open at the bottom. */
    through: boolean;
}

/** A run of edges joined end to end, as points in machining coordinates within the tolerance of the true curves. */
export interface Chain {
    points: [number, number, number][];
    /** The last point joins the first. */
    closed: boolean;
}

export interface OperationGeometry {
    regions: PlanarRegion[];
    holes: HoleGeometry[];
    /** Picked edges as runs of points, for operations that follow a line (trace). */
    chains?: Chain[];
    /** Picks that could not be used, each with the reason. */
    problems: string[];
}

export const noGeometry = (): OperationGeometry => ({ regions: [], holes: [], problems: [] });
