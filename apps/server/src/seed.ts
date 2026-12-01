import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_VIEW, type Project } from '@jarvis/core';
import { unpackProject } from './jarvisFormat.js';
import { ROOT } from './paths.js';

const STARTER_FILE = join(ROOT, 'examples', 'Skateboard.jarvis');

/**
 * The project a fresh install opens: the skateboard example, or an empty project when it cannot be read. It is not
 * linked to the example file, so File > Save never writes over it. The example uses no assets; one that did would
 * need them copied here, as File > Open does.
 */
export function starterProject(file: string = STARTER_FILE): Project {
    try {
        const { project } = unpackProject(readFileSync(file));
        return { ...project, view: { ...DEFAULT_VIEW, ...project.view } };
    } catch (error) {
        console.warn(`The starting example ${file} could not be read:`, error);
        return { name: 'Untitled', parts: [], view: { ...DEFAULT_VIEW } };
    }
}
