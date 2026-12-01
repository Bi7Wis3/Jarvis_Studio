import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { venvPython } from './python.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Where the voice, the speech models and the .venv go: the repo itself, or the user's data folder when installed. */
export const HOME_DIR = process.env.JARVIS_HOME || ROOT;
export const PROJECTS_DIR = process.env.JARVIS_PROJECTS_DIR ?? join(ROOT, 'projects');
export const VOICES_DIR = join(HOME_DIR, 'voices');
/** The Python of the app's .venv (Piper voice and speech recognition), wherever the OS puts it. */
export const VENV_PYTHON = venvPython(HOME_DIR);
export const EXPORTS_DIR = join(PROJECTS_DIR, 'exports');
/** Images used by decals and reference pictures, named by a hash of their content. */
export const ASSETS_DIR = join(PROJECTS_DIR, 'assets');
/** The studio's settings (the Options page), API key included: one file, readable by the owner only. */
export const SETTINGS_FILE = process.env.JARVIS_SETTINGS_FILE ?? join(PROJECTS_DIR, '.studio', 'settings.json');
