// The studio's settings (the Options page), shared by the server, which keeps them in one local file, and the web,
// which shows and applies them. `normaliseSettings` turns anything read or received into a complete, valid set.

import { DEFAULT_SPEECH, normaliseSpeech, type SpeechSettings } from './speechSettings';

export * from './speechSettings';

/** How finely the server meshes parts for the view; exports are always meshed at fine. */
export type MeshQuality = 'coarse' | 'normal' | 'fine';
export const MESH_QUALITIES: MeshQuality[] = ['coarse', 'normal', 'fine'];

/** SolidWorks' display styles for the 3D view (View > Display), in its order. */
export type DisplayStyle = 'shadedEdges' | 'shaded' | 'hiddenRemoved' | 'hiddenVisible' | 'wireframe';
export const DISPLAY_STYLE_IDS: DisplayStyle[] = ['shadedEdges', 'shaded', 'hiddenRemoved', 'hiddenVisible', 'wireframe'];

/**
 * The display style the settings show. Shaded with edges and Shaded are Show model edges on and off, so for those two
 * `edges` decides (a settings file from before the styles, or one edited by hand, stays consistent).
 */
export function shownStyle(display: { style: DisplayStyle; edges: boolean }): DisplayStyle {
    return display.style === 'shadedEdges' || display.style === 'shaded' ? (display.edges ? 'shadedEdges' : 'shaded') : display.style;
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** How Jarvis reaches Claude: the Claude Code login on this machine, or an Anthropic API key kept in the settings file. */
export type AiAuth = 'local' | 'apiKey';

export interface AiModelChoice {
    /** A model alias the Claude Code CLI knows (sonnet, opus, haiku) or a full model id. */
    model: string;
    effort: Effort;
}

/** Which service runs Jarvis: Claude through Claude Code, or a service that speaks OpenAI's Chat Completions API. */
export type AiProvider = 'claude' | 'openai-compatible';
export const AI_PROVIDERS: AiProvider[] = ['claude', 'openai-compatible'];

export type CompatiblePreset = 'openai' | 'gemini' | 'mistral' | 'groq' | 'deepseek' | 'xai' | 'openrouter' | 'ollama' | 'lmstudio' | 'custom';

export interface CompatiblePresetInfo {
    id: CompatiblePreset;
    name: string;
    /** Base URL of the Chat Completions API (chat/completions and models are under it); '' for Custom, typed in. */
    baseUrl: string;
    /** Runs on this computer: no key needed. */
    local: boolean;
    /** What a key of the service starts with, for the key field's placeholder. */
    keyHint: string;
}

// Base URLs as each provider's documentation gives them (checked 2026-11-17):
// OpenAI: https://developers.openai.com/api/reference/overview (requests to https://api.openai.com/v1/...)
// Gemini: https://ai.google.dev/gemini-api/docs/openai (base_url .../v1beta/openai/, models listed under it)
// Mistral: https://docs.mistral.ai/api/ (https://api.mistral.ai/v1/chat/completions, GET /v1/models)
// Groq: https://console.groq.com/docs/openai (base_url https://api.groq.com/openai/v1)
// DeepSeek: https://api-docs.deepseek.com/ (base_url https://api.deepseek.com, GET /models)
// xAI: https://docs.x.ai/developers/rest-api-reference/inference/chat-completions (https://api.x.ai/v1)
// OpenRouter: https://openrouter.ai/docs/api-reference/overview (https://openrouter.ai/api/v1, GET /models)
// Ollama: https://docs.ollama.com/api/openai-compatibility (http://localhost:11434/v1/, GET /v1/models)
// LM Studio: https://lmstudio.ai/docs/app/api/endpoints/openai (http://localhost:1234/v1, GET /v1/models)
export const COMPATIBLE_PRESETS: CompatiblePresetInfo[] = [
    { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', local: false, keyHint: 'sk-…' },
    { id: 'gemini', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', local: false, keyHint: 'AIza…' },
    { id: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', local: false, keyHint: '' },
    { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', local: false, keyHint: 'gsk_…' },
    { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', local: false, keyHint: 'sk-…' },
    { id: 'xai', name: 'xAI', baseUrl: 'https://api.x.ai/v1', local: false, keyHint: 'xai-…' },
    { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', local: false, keyHint: 'sk-or-…' },
    { id: 'ollama', name: 'Ollama (on this computer)', baseUrl: 'http://localhost:11434/v1', local: true, keyHint: '' },
    { id: 'lmstudio', name: 'LM Studio (on this computer)', baseUrl: 'http://localhost:1234/v1', local: true, keyHint: '' },
    { id: 'custom', name: 'Custom', baseUrl: '', local: false, keyHint: '' },
];
export const COMPATIBLE_PRESET_IDS: CompatiblePreset[] = COMPATIBLE_PRESETS.map((p) => p.id);

export const compatiblePreset = (id: CompatiblePreset): CompatiblePresetInfo =>
    COMPATIBLE_PRESETS.find((p) => p.id === id) ?? COMPATIBLE_PRESETS[COMPATIBLE_PRESETS.length - 1];

/** The Fast and Best model ids of one OpenAI-compatible service ('' while none is chosen). */
export interface CompatibleModels {
    fast: string;
    best: string;
}

export interface CompatibleSettings {
    preset: CompatiblePreset;
    /** Custom's base URL (each preset has its own fixed one). */
    baseUrl: string;
    /** Fast and Best per preset, so switching between services keeps each one's choice. */
    models: Partial<Record<CompatiblePreset, CompatibleModels>>;
}

export interface AiSettings {
    provider: AiProvider;
    /** Claude: the Claude Code login or an Anthropic API key. */
    auth: AiAuth;
    /** Claude's Fast and Best. */
    fast: AiModelChoice;
    best: AiModelChoice;
    /** The OpenAI-compatible service, its base URL and models (its keys are kept apart, like the Anthropic key). */
    compatible: CompatibleSettings;
    /**
     * The skills Jarvis may use, by id (plugin:name, as jarvis:manage or own:my-skill). Absent: every skill found is
     * on (an older settings file, or the list never changed).
     */
    skills?: string[];
}

/** A skill's id: the plugin it comes from and its name. */
export function validSkillId(id: unknown): id is string {
    return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}:[A-Za-z0-9][\w-]{0,63}$/.test(id);
}

/** The skills that are on, of those found: all when the settings name none (absent), else the ones they list. */
export function enabledSkillIds(found: { id: string }[], setting: string[] | undefined): string[] {
    return found.map((s) => s.id).filter((id) => setting === undefined || setting.includes(id));
}

/** What the web sees of the AI settings: never the keys themselves. */
export interface AiSettingsView extends AiSettings {
    apiKeySet: boolean;
    /** The key's last four characters behind dots, or '' when none is kept. */
    apiKeyMasked: string;
    /** The OpenAI-compatible services' kept keys, masked, by preset (a preset without a key is absent). */
    compatibleKeys?: Partial<Record<CompatiblePreset, string>>;
}

/** The base URL Jarvis uses for these settings: the preset's, or Custom's as typed. */
export function compatibleBaseUrl(c: CompatibleSettings, preset: CompatiblePreset = c.preset): string {
    return preset === 'custom' ? c.baseUrl : compatiblePreset(preset).baseUrl;
}

/** The Fast and Best models of a preset. */
export function compatibleModels(c: CompatibleSettings, preset: CompatiblePreset = c.preset): CompatibleModels {
    return c.models[preset] ?? { fast: '', best: '' };
}

/** A base URL: http or https, without a user name or password in it, of a sensible length. */
export function validBaseUrl(url: unknown): url is string {
    if (typeof url !== 'string' || url.length > 500) {
        return false;
    }
    try {
        const u = new URL(url.trim());
        return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !u.search && !u.hash;
    } catch {
        return false;
    }
}

/** A base URL as kept: trimmed, without trailing slashes. */
export const tidyBaseUrl = (url: string): string => url.trim().replace(/\/+$/, '');

/**
 * A model id of an OpenAI-compatible service: wider than Claude's (OpenRouter and LM Studio use owner/name, Ollama
 * name:tag); it only ever goes into a JSON request body.
 */
export function validCompatibleModel(model: unknown): model is string {
    return typeof model === 'string' && /^[A-Za-z0-9][\w.\-:[\]/@+]{0,199}$/.test(model);
}

/** A drag with keys held that moves or turns a component: the keys and a mouse button, or none. */
export const COMPONENT_DRAGS = ['shift+left', 'ctrl+left', 'alt+left', 'ctrl+shift+left', 'shift+right', 'ctrl+right', 'alt+right',
    'ctrl+shift+right', 'off'] as const;
export type ComponentDragBinding = (typeof COMPONENT_DRAGS)[number];

export interface GeneralSettings {
    /** Ask before deleting a project, a part or a history step. */
    confirmDelete: boolean;
    /**
     * Assemblies: a component dragged with no key held moves (left) or turns (right) within its freedom (SolidWorks'
     * System Options > Assemblies > Move components by dragging, on by default). Off: only the drags with keys held,
     * Move and Rotate move components. Absent (older settings): on.
     */
    moveComponentsByDragging?: boolean;
    /** The drag with keys held that moves a component, whatever the option above says. Absent: Shift + left. */
    moveDrag?: ComponentDragBinding;
    /** The one that turns a component. Absent: Ctrl + left. Never the same as moveDrag. */
    rotateDrag?: ComponentDragBinding;
}

/** What every light but the ambient one has (SolidWorks' Directional, Point and Spot Light PropertyManagers). */
export interface LightCommon {
    id: string;
    on: boolean;
    color: string;
    /** Brightness, in the view's light units. */
    intensity: number;
    /** Light of the light's colour falling evenly on every side (SolidWorks: Ambient, per light); 0 for none. */
    ambient: number;
    /**
     * Kept in place relative to the model (SolidWorks: Lock to model). Off: the light turns with the view, its position
     * being where it is as seen from the front view (camera towards -Z, up +Y).
     */
    lockToModel: boolean;
    /** Kept when a preset replaces the lights (SolidWorks: Keep light when scene changes). */
    keep: boolean;
    /** Casts shadows of the model onto itself and the others. */
    shadow: boolean;
}

/** Light direction as SolidWorks gives it: azimuth (longitude, degrees from +Z towards +X) and elevation (latitude). */
export interface DirectionalLight extends LightCommon {
    azimuth: number;
    elevation: number;
}

/** How a point or spot light's position is given and edited (SolidWorks: Light position, Spherical or Cartesian). */
export type LightCoordinates = 'spherical' | 'cartesian';

/**
 * A light at a position, shining every way. The position is kept both ways and in sync: `coordinates` says which way
 * it was given (kept exactly as typed); the other way is worked out from it.
 */
export interface PointLight extends LightCommon {
    coordinates: LightCoordinates;
    /** Spherical, about the origin: degrees from +Z towards +X, degrees above the ground plane, and mm. */
    longitude: number;
    latitude: number;
    distance: number;
    /** Cartesian, mm. */
    x: number;
    y: number;
    z: number;
}

/** A light at a position shining a cone at a target point. */
export interface SpotLight extends PointLight {
    targetX: number;
    targetY: number;
    targetZ: number;
    /** From the cone's axis to its edge, degrees. */
    coneAngle: number;
}

/** A glowing panel in the environment the model reflects. */
export interface Lightformer {
    id: string;
    on: boolean;
    form: 'rect' | 'ring' | 'circle';
    color: string;
    intensity: number;
    azimuth: number;
    elevation: number;
    /** Width and height (ring and circle: width is the size). */
    width: number;
    height: number;
    /** Distance from the model in the environment's own units (kept from the presets, not edited). */
    distance: number;
}

export interface LightingSettings {
    ambient: { on: boolean; color: string; intensity: number };
    directional: DirectionalLight[];
    point: PointLight[];
    spot: SpotLight[];
    environment: { on: boolean; strength: number; formers: Lightformer[] };
}

export type ViewTransition = 'off' | 'fast' | 'normal' | 'slow';

/** What is behind the model: one colour, two colours top to bottom or middle to corners, or a picture. */
export type BackdropKind = 'plain' | 'gradient' | 'radial' | 'image';
export const BACKDROP_KINDS: readonly BackdropKind[] = ['plain', 'gradient', 'radial', 'image'];

/** The view's background other than the plain colour (SolidWorks: Background appearance, Gradient and Image file). */
export interface Backdrop {
    kind: BackdropKind;
    /** Gradient: the colours at the top and the bottom of the view. */
    top: string;
    bottom: string;
    /** Radial: the colours in the middle of the view and in its corners. */
    centre: string;
    edge: string;
    /** Picture, as a data URL (png, jpeg or webp); '' for none, and then the plain colour shows. */
    image: string;
    /** fill: the picture covers the view and is cut off where it does not fit; stretch: all of it, pulled to the view. */
    imageFit: 'fill' | 'stretch';
}

/** Longest picture the settings keep, in characters of its data URL (the settings travel as one small request). */
export const MAX_BACKDROP_IMAGE = 700_000;

export interface DisplaySettings {
    meshQuality: MeshQuality;
    antialias: boolean;
    /** Largest device pixel ratio the 3D view draws at (sharper but slower above 1). */
    pixelRatio: number;
    groundShadow: boolean;
    groundShadowOpacity: number;
    bloom: boolean;
    bloomIntensity: number;
    edges: boolean;
    edgeColor: string;
    edgeOpacity: number;
    /** Display style; between Shaded with edges and Shaded `edges` decides (see shownStyle). */
    style: DisplayStyle;
    /** The whole model drawn see-through, in the shaded styles. */
    seeThrough: boolean;
    /** Hidden edges in Hidden lines visible (System Options > Display: Hidden edges displayed as). */
    hiddenEdges: 'dashed' | 'solid';
    grid: boolean;
    /** The plain background colour; also what shows while a picture loads or when none is chosen. */
    background: string;
    backdrop: Backdrop;
    transition: ViewTransition;
    perspective: { model: boolean; sketch: boolean };
    /** fast: an open sketch is drawn plainly (no bloom, frozen shadows, one pixel per screen pixel, frames on demand). */
    sketchQuality: 'fast' | 'full';
}

export type AngleUnit = 'deg' | 'dm' | 'dms' | 'rad';

export interface UnitSettings {
    /** Decimals of lengths shown in the view's dimensions and readouts. */
    lengthDecimals: number;
    /** Decimals of angles shown in the view's dimensions. */
    angleDecimals: number;
    /** How angles are shown in the view's dimensions. */
    angleUnit: AngleUnit;
    /** Decimals a number field shows while it is not being edited; null: the value as it is. */
    formDecimals: number | null;
}

export type ToolDefaultValue = string | boolean;

/** The app's own file browser (File > Import): the folder it opens at, the folders last imported from, pinned folders. */
export interface FileSettings {
    /** Absolute path of the folder the browser was last in, or '' for the home folder. */
    lastFolder: string;
    /** The folders files were last imported from, newest first. */
    recentFolders: string[];
    /** Folders pinned under Places, in the order they were pinned. */
    favourites: string[];
}

/** How closely the model is followed when toolpaths are worked out (Options > Machining). */
export type ModelAccuracy = 'standard' | 'fine';
export const MODEL_ACCURACIES: ModelAccuracy[] = ['standard', 'fine'];
/** The most the triangles a toolpath is worked out on may stray from the true surfaces, in mm. */
export const MODEL_ACCURACY_MM: Record<ModelAccuracy, number> = { standard: 0.001, fine: 0.0001 };

export interface MachiningSettings {
    /** The tolerance a new 3D operation starts with, in mm. */
    tolerance3d: number;
    modelAccuracy: ModelAccuracy;
}

/** What a printer starts a new print with, and the saved connection the printer panel offers for it (Options > Printing). */
export interface PrinterDefaults {
    /** Print settings profile name, '' for the everyday one. */
    process: string;
    /** Filament profile name, '' for the everyday one. */
    filament: string;
    /** Saved connection id (the address stays in the connection store), '' for none. */
    connection: string;
}

export interface PrintingSettings {
    /** The slicer program, '' to find it automatically. */
    slicerPath: string;
    /** Where g-code is written, '' for the studio's exports folder. */
    outputFolder: string;
    /** Printer profile a new print starts on, '' for the first. */
    defaultPrinter: string;
    /** By printer profile name. */
    printers: Record<string, PrinterDefaults>;
}

export const MAX_PRINTER_DEFAULTS = 200;

export const MAX_RECENT_FOLDERS = 10;
export const MAX_FAVOURITE_FOLDERS = 40;

export interface StudioSettings {
    general: GeneralSettings;
    /** The web's sketch settings (sketch options, toggles, snaps, splines), as the web's own modules define them. */
    sketch: Record<string, unknown>;
    /** Values new tool forms start with: tool id to field key to value (form text or a check box). */
    defaults: Record<string, Record<string, ToolDefaultValue>>;
    units: UnitSettings;
    display: DisplaySettings;
    lighting: LightingSettings;
    ai: AiSettings;
    /** The toolbar settings, as the toolbar's own module defines them. */
    toolbars: Record<string, unknown>;
    files: FileSettings;
    /** Speech input (Options > Speech): engine, model and device. */
    speech: SpeechSettings;
    machining: MachiningSettings;
    printing: PrintingSettings;
}

/** The settings as the server sends them to the web. */
export interface StudioSettingsView extends Omit<StudioSettings, 'ai'> {
    ai: AiSettingsView;
}

/** The Options page's categories; Reset to defaults works on one of them. */
export type SettingsCategory = 'general' | 'sketch' | 'defaults' | 'units' | 'display' | 'lighting' | 'ai' | 'toolbars' | 'files' | 'speech' | 'machining'
    | 'printing';
export const SETTINGS_CATEGORIES: SettingsCategory[] = ['general', 'sketch', 'defaults', 'units', 'display', 'lighting', 'ai', 'toolbars', 'files', 'speech', 'machining',
    'printing'];

// ---- Lighting presets ----------------------------------------------------------------------------------------

/** A directional light of a preset: fixed to the model, as the view's lights always were. */
const sun = (id: string, color: string, intensity: number, azimuth: number, elevation: number): DirectionalLight => ({
    id, on: true, color, intensity, ambient: 0, lockToModel: true, keep: false, shadow: false, azimuth, elevation,
});

/** Studio: the lights the view has always had. */
const STUDIO: LightingSettings = {
    ambient: { on: true, color: '#ffffff', intensity: 0.25 },
    directional: [
        sun('key', '#ffffff', 2.2, 36.87, 50.19),
        sun('fill', '#6aa8ff', 0.8, -126.87, 21.8),
    ],
    point: [],
    spot: [],
    environment: {
        on: true,
        strength: 1,
        formers: [
            { id: 'top', on: true, form: 'rect', color: '#ffffff', intensity: 5, azimuth: 0, elevation: 75.96, width: 12, height: 6, distance: 8.25 },
            { id: 'left', on: true, form: 'rect', color: '#8fb8ff', intensity: 2.5, azimuth: -69.44, elevation: 13.17, width: 8, height: 5, distance: 8.77 },
            { id: 'right', on: true, form: 'rect', color: '#ffd9b0', intensity: 2, azimuth: 104.04, elevation: 19.99, width: 8, height: 5, distance: 8.77 },
            { id: 'front', on: true, form: 'ring', color: '#ffffff', intensity: 1.5, azimuth: 0, elevation: 5.71, width: 4, height: 4, distance: 10.05 },
        ],
    },
};

const BRIGHT: LightingSettings = {
    ambient: { on: true, color: '#ffffff', intensity: 0.6 },
    directional: [
        sun('key', '#ffffff', 3, 36.87, 50.19),
        sun('fill', '#ffffff', 1.5, -126.87, 21.8),
        sun('back', '#ffffff', 1, 180, 35),
    ],
    point: [],
    spot: [],
    environment: {
        on: true,
        strength: 1.5,
        formers: STUDIO.environment.formers.map((f) => ({ ...f, color: '#ffffff', intensity: f.intensity * 1.2 })),
    },
};

const DARK: LightingSettings = {
    ambient: { on: true, color: '#ffffff', intensity: 0.08 },
    directional: [
        sun('key', '#ffffff', 1.6, 36.87, 50.19),
        sun('rim', '#6aa8ff', 1.2, -150, 15),
    ],
    point: [],
    spot: [],
    environment: {
        on: true,
        strength: 0.45,
        formers: STUDIO.environment.formers.filter((f) => f.id !== 'front').map((f) => ({ ...f, intensity: f.intensity * 0.6 })),
    },
};

export const LIGHTING_PRESETS: Record<'studio' | 'bright' | 'dark', LightingSettings> = { studio: STUDIO, bright: BRIGHT, dark: DARK };

/**
 * Most lights one scene takes besides the ambient one: directional, point and spot lights together (SolidWorks: nine,
 * the ambient light and eight others). The environment's panels have a limit of their own, the same number.
 */
export const MAX_LIGHTS = 8;

/** Farthest a point or spot light (or a spot's target) may stand from the origin, mm. */
export const MAX_LIGHT_REACH = 1_000_000;

/** The point at a longitude and latitude (degrees, as `DirectionalLight` has them) and distance from the origin. */
export function sphericalPoint(longitude: number, latitude: number, distance: number): [number, number, number] {
    const a = (longitude * Math.PI) / 180;
    const e = (latitude * Math.PI) / 180;
    return [distance * Math.sin(a) * Math.cos(e), distance * Math.sin(e), distance * Math.cos(a) * Math.cos(e)];
}

/** Longitude, latitude (degrees) and distance of a point from the origin; straight up or down has longitude 0. */
export function sphericalOf(x: number, y: number, z: number): { longitude: number; latitude: number; distance: number } {
    const distance = Math.hypot(x, y, z);
    const flat = Math.hypot(x, z);
    return {
        longitude: flat > 1e-12 ? (Math.atan2(x, z) * 180) / Math.PI : 0,
        latitude: distance > 0 ? (Math.atan2(y, flat) * 180) / Math.PI : 0,
        distance,
    };
}

/** A worked-out value: to 0.000001 (the app's precision for values it works out), never coarser. */
const worked = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;

/** The light with its position the other way worked out from the way `coordinates` names. */
export function placedLight<T extends PointLight>(light: T): T {
    if (light.coordinates === 'spherical') {
        const [x, y, z] = sphericalPoint(light.longitude, light.latitude, light.distance);
        return { ...light, x: worked(x), y: worked(y), z: worked(z) };
    }
    const s = sphericalOf(light.x, light.y, light.z);
    return { ...light, longitude: worked(s.longitude), latitude: worked(s.latitude), distance: worked(s.distance) };
}

/** Where a point or spot light stands (model frame, or the front view's frame when it is not locked to the model), mm. */
export function lightPoint(light: PointLight): [number, number, number] {
    return light.coordinates === 'spherical' ? sphericalPoint(light.longitude, light.latitude, light.distance) : [light.x, light.y, light.z];
}

/** How many lights there are besides the ambient one and the panels. */
export const lightCount = (l: Pick<LightingSettings, 'directional' | 'point' | 'spot'>): number => l.directional.length + l.point.length + l.spot.length;

// ---- Defaults --------------------------------------------------------------------------------------------------

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const DEFAULT_SETTINGS: StudioSettings = {
    general: { confirmDelete: true, moveComponentsByDragging: true, moveDrag: 'shift+left', rotateDrag: 'ctrl+left' },
    sketch: {},
    defaults: {},
    units: { lengthDecimals: 4, angleDecimals: 4, angleUnit: 'deg', formDecimals: null },
    display: {
        meshQuality: 'normal',
        antialias: true,
        pixelRatio: 2,
        groundShadow: true,
        groundShadowOpacity: 0.55,
        bloom: true,
        bloomIntensity: 0.8,
        edges: true,
        edgeColor: '#000000',
        edgeOpacity: 0.35,
        style: 'shadedEdges',
        seeThrough: false,
        hiddenEdges: 'dashed',
        grid: true,
        background: '#04060b',
        backdrop: { kind: 'plain', top: '#1b2638', bottom: '#04060b', centre: '#243247', edge: '#04060b', image: '', imageFit: 'fill' },
        transition: 'normal',
        perspective: { model: true, sketch: false },
        sketchQuality: 'fast',
    },
    lighting: clone(STUDIO),
    ai: {
        provider: 'claude',
        auth: 'local',
        fast: { model: 'sonnet', effort: 'medium' },
        best: { model: 'opus', effort: 'high' },
        compatible: { preset: 'openai', baseUrl: '', models: {} },
    },
    toolbars: {},
    files: { lastFolder: '', recentFolders: [], favourites: [] },
    speech: { ...DEFAULT_SPEECH },
    machining: { tolerance3d: 0.001, modelAccuracy: 'standard' },
    printing: { slicerPath: '', outputFolder: '', defaultPrinter: '', printers: {} },
};

export function defaultSettings(): StudioSettings {
    return clone(DEFAULT_SETTINGS);
}

// ---- Normalising -----------------------------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Raw => (isObject(v) ? v : {});
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, fallback: number, min: number, max: number): number =>
    (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const int = (v: unknown, fallback: number, min: number, max: number): number => Math.round(num(v, fallback, min, max));
const pick = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);
const colour = (v: unknown, fallback: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);
const picture = (v: unknown): string => (typeof v === 'string' && v.length <= MAX_BACKDROP_IMAGE
    && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v) ? v : '');
const ident = (v: unknown, fallback: string): string => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : fallback);

/** A model alias or id: letters, digits and . - _ [ ] : only (it goes on a command line and in the logs). */
export function validModel(model: unknown): model is string {
    return typeof model === 'string' && /^[A-Za-z0-9][\w.\-:[\]]{0,99}$/.test(model);
}

/** A JSON object of plain data, cut off where it nests deeper than `depth` or grows past `maxBytes`; else {}. */
export function plainData(value: unknown, maxBytes = 64 * 1024, depth = 6): Record<string, unknown> {
    const strip = (v: unknown, level: number): unknown => {
        if (v === null || typeof v === 'boolean' || typeof v === 'string') {
            return v;
        }
        if (typeof v === 'number') {
            return Number.isFinite(v) ? v : null;
        }
        if (level >= depth) {
            return null;
        }
        if (Array.isArray(v)) {
            return v.slice(0, 500).map((x) => strip(x, level + 1));
        }
        if (isObject(v)) {
            return Object.fromEntries(Object.entries(v).slice(0, 500).map(([k, x]) => [k.slice(0, 80), strip(x, level + 1)]));
        }
        return null;
    };
    const out = isObject(value) ? strip(value, 0) as Record<string, unknown> : {};
    return JSON.stringify(out).length <= maxBytes ? out : {};
}

/** The fields every light has; a settings file from before they were added gets the view's old behaviour. */
function lightCommon(r: Raw, id: string, intensity: number): LightCommon {
    return {
        id,
        on: bool(r.on, true),
        color: colour(r.color, '#ffffff'),
        intensity: num(r.intensity, intensity, 0, 50),
        ambient: num(r.ambient, 0, 0, 10),
        lockToModel: bool(r.lockToModel, true),
        keep: bool(r.keep, false),
        shadow: bool(r.shadow, false),
    };
}

function directional(v: unknown, i: number): DirectionalLight {
    const r = obj(v);
    const base = STUDIO.directional[i] ?? STUDIO.directional[0];
    return {
        ...lightCommon(r, ident(r.id, `light${i + 1}`), base.intensity),
        azimuth: num(r.azimuth, base.azimuth, -360, 360),
        elevation: num(r.elevation, base.elevation, -90, 90),
    };
}

const reach = (v: unknown, fallback: number): number => num(v, fallback, -MAX_LIGHT_REACH, MAX_LIGHT_REACH);

function pointLight(v: unknown, i: number, prefix = 'point'): PointLight {
    const r = obj(v);
    return placedLight({
        ...lightCommon(r, ident(r.id, `${prefix}${i + 1}`), 1),
        coordinates: pick(r.coordinates, ['spherical', 'cartesian'] as const, 'spherical'),
        longitude: num(r.longitude, 0, -360, 360),
        latitude: num(r.latitude, 45, -90, 90),
        distance: num(r.distance, 300, 0, MAX_LIGHT_REACH),
        x: reach(r.x, 0),
        y: reach(r.y, 0),
        z: reach(r.z, 0),
    });
}

function spotLight(v: unknown, i: number): SpotLight {
    const r = obj(v);
    return {
        ...pointLight(r, i, 'spot'),
        targetX: reach(r.targetX, 0),
        targetY: reach(r.targetY, 0),
        targetZ: reach(r.targetZ, 0),
        coneAngle: num(r.coneAngle, 30, 0, 90),
    };
}

function former(v: unknown, i: number): Lightformer {
    const r = obj(v);
    const base = STUDIO.environment.formers[i] ?? STUDIO.environment.formers[0];
    return {
        id: ident(r.id, `panel${i + 1}`),
        on: bool(r.on, true),
        form: pick(r.form, ['rect', 'ring', 'circle'] as const, 'rect'),
        color: colour(r.color, '#ffffff'),
        intensity: num(r.intensity, base.intensity, 0, 100),
        azimuth: num(r.azimuth, base.azimuth, -360, 360),
        elevation: num(r.elevation, base.elevation, -90, 90),
        width: num(r.width, base.width, 0.01, 100),
        height: num(r.height, base.height, 0.01, 100),
        distance: num(r.distance, 9, 1, 100),
    };
}

/** Unique ids in a list, and against `seen` (a duplicate gets a number). */
function uniqueIds<T extends { id: string }>(list: T[], seen = new Set<string>()): T[] {
    return list.map((item) => {
        let id = item.id;
        for (let n = 2; seen.has(id); n++) {
            id = `${item.id}-${n}`;
        }
        seen.add(id);
        return { ...item, id };
    });
}

function lighting(v: unknown): LightingSettings {
    const r = obj(v);
    const ambient = obj(r.ambient);
    const env = obj(r.environment);
    const d = DEFAULT_SETTINGS.lighting;
    // Directional, point and spot lights share the limit, in that order, and their ids are unique across them.
    const ids = new Set<string>();
    const directionals = uniqueIds(Array.isArray(r.directional) ? r.directional.slice(0, MAX_LIGHTS).map(directional) : clone(d.directional), ids);
    let room = MAX_LIGHTS - directionals.length;
    const points = uniqueIds(Array.isArray(r.point) ? r.point.slice(0, room).map((p, i) => pointLight(p, i)) : [], ids);
    room -= points.length;
    const spots = uniqueIds(Array.isArray(r.spot) ? r.spot.slice(0, room).map(spotLight) : [], ids);
    return {
        ambient: {
            on: bool(ambient.on, d.ambient.on),
            color: colour(ambient.color, d.ambient.color),
            intensity: num(ambient.intensity, d.ambient.intensity, 0, 10),
        },
        directional: directionals,
        point: points,
        spot: spots,
        environment: {
            on: bool(env.on, d.environment.on),
            strength: num(env.strength, d.environment.strength, 0, 10),
            formers: Array.isArray(env.formers)
                ? uniqueIds(env.formers.slice(0, MAX_LIGHTS).map(former)) : clone(d.environment.formers),
        },
    };
}

/**
 * The lighting of a preset, with the current lights that have Keep light when scene changes on after the preset's own
 * (as many as the limit leaves room for; one whose id the preset uses gets a number).
 */
export function withPreset(current: LightingSettings, preset: LightingSettings): LightingSettings {
    const kept = <T extends LightCommon>(list: T[]): T[] => list.filter((l) => l.keep);
    return lighting({
        ...clone(preset),
        directional: [...preset.directional, ...kept(current.directional)],
        point: [...preset.point, ...kept(current.point)],
        spot: [...preset.spot, ...kept(current.spot)],
    });
}

function modelChoice(v: unknown, fallback: AiModelChoice): AiModelChoice {
    const r = obj(v);
    const model = typeof r.model === 'string' ? r.model.trim() : r.model;
    return { model: validModel(model) ? model : fallback.model, effort: pick(r.effort, EFFORTS, fallback.effort) };
}

function compatibleSettings(v: unknown, fallback: CompatibleSettings): CompatibleSettings {
    const r = obj(v);
    const models: CompatibleSettings['models'] = {};
    const id = (m: unknown) => (typeof m === 'string' && validCompatibleModel(m.trim()) ? m.trim() : '');
    for (const [preset, m] of Object.entries(obj(r.models))) {
        if (COMPATIBLE_PRESET_IDS.includes(preset as CompatiblePreset)) {
            const choice = obj(m);
            models[preset as CompatiblePreset] = { fast: id(choice.fast), best: id(choice.best) };
        }
    }
    return {
        preset: pick(r.preset, COMPATIBLE_PRESET_IDS, fallback.preset),
        baseUrl: r.baseUrl === '' ? '' : validBaseUrl(r.baseUrl) ? tidyBaseUrl(r.baseUrl) : fallback.baseUrl,
        models: r.models === undefined ? clone(fallback.models) : models,
    };
}

function toolDefaults(v: unknown): StudioSettings['defaults'] {
    const out: StudioSettings['defaults'] = {};
    for (const [tool, values] of Object.entries(obj(v)).slice(0, 200)) {
        if (!/^[\w-]{1,60}$/.test(tool) || !isObject(values)) {
            continue;
        }
        const kept = Object.entries(values)
            .filter(([key, value]) => /^[\w-]{1,60}$/.test(key) && (typeof value === 'boolean' || (typeof value === 'string' && value.length <= 200)))
            .slice(0, 100);
        if (kept.length) {
            out[tool] = Object.fromEntries(kept) as Record<string, ToolDefaultValue>;
        }
    }
    return out;
}

/** An absolute path ('/' or a drive letter first), without NUL characters, of a sensible length. */
const absolutePath = (v: unknown): v is string =>
    typeof v === 'string' && v.length <= 4096 && /^(\/|[A-Za-z]:[\\/])/.test(v) && !v.includes('\0');

/** Absolute paths, each once, at most `max`. */
function pathList(v: unknown, max: number): string[] {
    const out: string[] = [];
    for (const item of Array.isArray(v) ? v : []) {
        if (absolutePath(item) && !out.includes(item)) {
            out.push(item);
        }
        if (out.length >= max) {
            break;
        }
    }
    return out;
}

function fileSettings(v: unknown): FileSettings {
    const r = obj(v);
    return {
        lastFolder: absolutePath(r.lastFolder) ? r.lastFolder : '',
        recentFolders: pathList(r.recentFolders, MAX_RECENT_FOLDERS),
        favourites: pathList(r.favourites, MAX_FAVOURITE_FOLDERS),
    };
}

/** A profile name as the profile store allows it (one line, no slashes, no leading dot), or ''. */
const profileName = (v: unknown): string => (typeof v === 'string' && v.trim() === v && v.length <= 120 && !/[/\\\u0000-\u001f]/.test(v)
    && !v.startsWith('.') ? v : '');

function printingSettings(v: unknown, base: PrintingSettings): PrintingSettings {
    const r = obj(v);
    const printers: Record<string, PrinterDefaults> = {};
    const raw = isObject(r.printers) ? r.printers : base.printers;
    for (const [name, entry] of Object.entries(raw)) {
        const e = obj(entry);
        if (!profileName(name) || Object.keys(printers).length >= MAX_PRINTER_DEFAULTS) {
            continue;
        }
        const d: PrinterDefaults = {
            process: profileName(e.process),
            filament: profileName(e.filament),
            connection: typeof e.connection === 'string' && /^[\w-]{1,80}$/.test(e.connection) ? e.connection : '',
        };
        // An entry that sets nothing is no entry.
        if (d.process || d.filament || d.connection) {
            printers[name] = d;
        }
    }
    return {
        slicerPath: r.slicerPath === undefined ? base.slicerPath : absolutePath(r.slicerPath) ? r.slicerPath : '',
        outputFolder: r.outputFolder === undefined ? base.outputFolder : absolutePath(r.outputFolder) ? r.outputFolder : '',
        defaultPrinter: r.defaultPrinter === undefined ? base.defaultPrinter : profileName(r.defaultPrinter),
        printers,
    };
}

/** The printing settings after a printer profile was renamed: its defaults and the default mark follow the new name. */
export function printingAfterRename(p: PrintingSettings, from: string, to: string): PrintingSettings {
    if (from === to) {
        return p;
    }
    const printers = Object.fromEntries(Object.entries(p.printers).filter(([name]) => name !== from && name !== to));
    if (p.printers[from]) {
        printers[to] = p.printers[from];
    }
    return { ...p, printers, defaultPrinter: p.defaultPrinter === from ? to : p.defaultPrinter };
}

/** The printing settings after a printer profile was deleted: its defaults go, and the default mark if it was the one. */
export function printingAfterDelete(p: PrintingSettings, name: string): PrintingSettings {
    const printers = Object.fromEntries(Object.entries(p.printers).filter(([n]) => n !== name));
    return { ...p, printers, defaultPrinter: p.defaultPrinter === name ? '' : p.defaultPrinter };
}

/** The printing settings after a print settings or filament profile was renamed (to '' when deleted). */
export function printingAfterProfile(p: PrintingSettings, kind: 'process' | 'filament', from: string, to: string): PrintingSettings {
    const printers: Record<string, PrinterDefaults> = {};
    for (const [name, d] of Object.entries(p.printers)) {
        const next = d[kind] === from ? { ...d, [kind]: to } : d;
        if (next.process || next.filament || next.connection) {
            printers[name] = next;
        }
    }
    return { ...p, printers };
}

/** The printing settings after a saved connection was removed: no printer offers it any more. */
export function printingWithoutConnection(p: PrintingSettings, id: string): PrintingSettings {
    const printers: Record<string, PrinterDefaults> = {};
    for (const [name, d] of Object.entries(p.printers)) {
        const next = d.connection === id ? { ...d, connection: '' } : d;
        if (next.process || next.filament || next.connection) {
            printers[name] = next;
        }
    }
    return { ...p, printers };
}

function backdrop(v: unknown, base: Backdrop): Backdrop {
    const r = obj(v);
    return {
        kind: pick(r.kind, BACKDROP_KINDS, base.kind),
        top: colour(r.top, base.top),
        bottom: colour(r.bottom, base.bottom),
        centre: colour(r.centre, base.centre),
        edge: colour(r.edge, base.edge),
        image: r.image === undefined ? base.image : picture(r.image),
        imageFit: pick(r.imageFit, ['fill', 'stretch'] as const, base.imageFit),
    };
}

/** The two drags, valid and different: one drag cannot do both, so moving wins. */
function componentDrags(raw: Record<string, unknown>, base: GeneralSettings): Pick<GeneralSettings, 'moveDrag' | 'rotateDrag'> {
    const moveDrag = pick(raw.moveDrag, COMPONENT_DRAGS, base.moveDrag ?? 'shift+left');
    const rotateDrag = pick(raw.rotateDrag, COMPONENT_DRAGS, base.rotateDrag ?? 'ctrl+left');
    return { moveDrag, rotateDrag: rotateDrag === moveDrag ? 'off' : rotateDrag };
}

/** A complete, valid set of settings from anything: missing or broken values take their defaults. */
export function normaliseSettings(raw: unknown, base: StudioSettings = DEFAULT_SETTINGS): StudioSettings {
    const r = obj(raw);
    const general = obj(r.general);
    const units = obj(r.units);
    const display = obj(r.display);
    const perspective = obj(display.perspective);
    const ai = obj(r.ai);
    const d = base;
    return {
        general: {
            confirmDelete: bool(general.confirmDelete, d.general.confirmDelete),
            moveComponentsByDragging: bool(general.moveComponentsByDragging, d.general.moveComponentsByDragging ?? true),
            ...componentDrags(general, d.general),
        },
        sketch: plainData(r.sketch),
        defaults: toolDefaults(r.defaults),
        units: {
            lengthDecimals: int(units.lengthDecimals, d.units.lengthDecimals, 0, 8),
            angleDecimals: int(units.angleDecimals, d.units.angleDecimals, 0, 8),
            angleUnit: pick(units.angleUnit, ['deg', 'dm', 'dms', 'rad'] as const, d.units.angleUnit),
            formDecimals: units.formDecimals === null ? null : typeof units.formDecimals === 'number'
                ? int(units.formDecimals, 6, 0, 8) : d.units.formDecimals,
        },
        display: {
            meshQuality: pick(display.meshQuality, MESH_QUALITIES, d.display.meshQuality),
            antialias: bool(display.antialias, d.display.antialias),
            pixelRatio: num(display.pixelRatio, d.display.pixelRatio, 0.5, 4),
            groundShadow: bool(display.groundShadow, d.display.groundShadow),
            groundShadowOpacity: num(display.groundShadowOpacity, d.display.groundShadowOpacity, 0, 1),
            bloom: bool(display.bloom, d.display.bloom),
            bloomIntensity: num(display.bloomIntensity, d.display.bloomIntensity, 0, 5),
            edges: bool(display.edges, d.display.edges),
            edgeColor: colour(display.edgeColor, d.display.edgeColor),
            edgeOpacity: num(display.edgeOpacity, d.display.edgeOpacity, 0, 1),
            style: pick(display.style, DISPLAY_STYLE_IDS, d.display.style),
            seeThrough: bool(display.seeThrough, d.display.seeThrough),
            hiddenEdges: pick(display.hiddenEdges, ['dashed', 'solid'] as const, d.display.hiddenEdges),
            grid: bool(display.grid, d.display.grid),
            background: colour(display.background, d.display.background),
            backdrop: backdrop(display.backdrop, d.display.backdrop),
            transition: pick(display.transition, ['off', 'fast', 'normal', 'slow'] as const, d.display.transition),
            perspective: {
                model: bool(perspective.model, d.display.perspective.model),
                sketch: bool(perspective.sketch, d.display.perspective.sketch),
            },
            sketchQuality: pick(display.sketchQuality, ['fast', 'full'] as const, d.display.sketchQuality),
        },
        lighting: r.lighting === undefined ? clone(d.lighting) : lighting(r.lighting),
        ai: {
            // A file from before other providers: Claude, as it was.
            provider: pick(ai.provider, AI_PROVIDERS, d.ai.provider ?? 'claude'),
            auth: pick(ai.auth, ['local', 'apiKey'] as const, d.ai.auth),
            fast: modelChoice(ai.fast, d.ai.fast),
            best: modelChoice(ai.best, d.ai.best),
            compatible: compatibleSettings(ai.compatible, d.ai.compatible ?? DEFAULT_SETTINGS.ai.compatible),
            // Absent stays absent: every skill found is on.
            ...(Array.isArray(ai.skills) ? { skills: [...new Set(ai.skills.filter(validSkillId))].slice(0, 200) } : {}),
        },
        toolbars: plainData(r.toolbars),
        files: r.files === undefined ? clone(d.files) : fileSettings(r.files),
        speech: normaliseSpeech(r.speech, d.speech),
        machining: {
            tolerance3d: num(obj(r.machining).tolerance3d, d.machining?.tolerance3d ?? 0.001, 0.000001, 1),
            modelAccuracy: pick(obj(r.machining).modelAccuracy, MODEL_ACCURACIES, d.machining?.modelAccuracy ?? 'standard'),
        },
        printing: printingSettings(r.printing, d.printing ?? DEFAULT_SETTINGS.printing),
    };
}

/** The settings with one category put back to its defaults. */
export function resetCategory(settings: StudioSettings, category: SettingsCategory, base: StudioSettings = DEFAULT_SETTINGS): StudioSettings {
    return { ...settings, [category]: clone(base[category]) };
}

/** A settings patch: whole categories, each replacing the one it names. */
export type SettingsPatch = Partial<StudioSettings>;

/** Merges a patch (whole categories) into settings and normalises the result. */
export function applyPatch(settings: StudioSettings, patch: unknown, base: StudioSettings = DEFAULT_SETTINGS): StudioSettings {
    const p = obj(patch);
    const merged: Raw = { ...settings };
    // A category's fields that the patch leaves out keep their values (a nested group such as perspective too): only
    // what is sent changes. Lists are replaced whole.
    const plain = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
    const merge = (was: unknown, change: unknown): unknown => {
        if (!plain(was) || !plain(change)) {
            return change;
        }
        const out: Raw = { ...was };
        for (const [key, value] of Object.entries(change)) {
            out[key] = merge(was[key], value);
        }
        return out;
    };
    for (const category of SETTINGS_CATEGORIES) {
        if (p[category] !== undefined) {
            merged[category] = merge((settings as unknown as Raw)[category], p[category]);
        }
    }
    // The printers' defaults are a map: sent, it is the whole map (a printer left out has none).
    const printers = obj(p.printing).printers;
    if (isObject(printers)) {
        merged.printing = { ...obj(merged.printing), printers };
    }
    return normaliseSettings(merged, base);
}

/** A kept key as the web shows it: dots and the last four characters. */
export function maskKey(key: string): string {
    return key ? `${'•'.repeat(8)}${key.slice(-4)}` : '';
}
