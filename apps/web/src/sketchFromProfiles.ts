// A sketch written as plain profiles (by Jarvis) opened for editing: turned into points, curves and relations and
// fully defined with dimensions from the origin, so it opens as a sketch the owner would have drawn and dimensioned.

import type { Sketch, SketchGeometry } from '@jarvis/core';
import { solverReady } from './solver';
import { profilesToGeometry } from './sketchGeometry';
import { DEFAULT_FULLY_DEFINE, fullyDefineWith } from './sketchFullyDefine';

export function editableGeometry(sketch: Sketch): SketchGeometry {
    if (sketch.geometry) {
        return sketch.geometry;
    }
    const g = profilesToGeometry(sketch.profiles);
    if (!solverReady()) {
        return g;
    }
    const defined = fullyDefineWith(g, DEFAULT_FULLY_DEFINE);
    return 'error' in defined ? g : defined.g;
}
