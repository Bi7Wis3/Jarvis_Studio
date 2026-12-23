import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { registerCamRoutes } from './cam/routes.js';
import { camTools } from './cam/tools.js';
import { CamJobs, camJobTools, registerCamJobRoutes } from './cam/jobs.js';
import { MachineStore } from './cam/machineStore.js';
import { ToolStore } from './cam/toolStore.js';
import { PrintJobs, printJobTools } from './print/printJobs.js';
import { PrintProfileStore } from './print/profileStore.js';
import { PrusaSlicer } from './print/prusaSlicer.js';
import { registerPrintRoutes } from './print/routes.js';
import { PrinterConnectionStore } from './print/printer/connectionStore.js';
import { printingWithoutConnection } from '@jarvis/core/settings';
import { PrinterService } from './print/printer/printerService.js';
import { printerTools, registerPrinterRoutes } from './print/printer/routes.js';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActivityEntry, ClientMessage, Part, ServerMessage } from '@jarvis/core';
import { setBodyView, setStepHidden } from '@jarvis/core/visibility';
import { acknowledgement } from './acknowledge.js';
import { Jarvis } from './agent.js';
import { z } from 'zod';
import { MAX_ASSET_BYTES, readAsset, saveAsset } from './assets.js';
import { listBlockFiles, readBlockFile, saveBlockFile } from './blockFiles.js';
import { fontGlyphs, listFonts } from './fonts.js';
import { FONT_STYLES, type FontStyle } from '@jarvis/core/text';
import { CadKernel } from './cad/kernel.js';
import { CadActivityFeed } from './cadActivity.js';
import { modelSketchRequest } from './modelSketch.js';
import { createHostTools } from './hostTools.js';
import { DrawingGeometry, drawingTools, drawingViewRequest } from './drawings.js';
import { MeshService } from './meshes.js';
import { registerMcpHttp } from './mcpHttp.js';
import { guardHost } from './hostGuard.js';
import { exitWhenIdle } from './idleExit.js';
import { registerWebApp } from './webApp.js';
import { EXPORTS_DIR, PROJECTS_DIR } from './paths.js';
import { PreviewRejected, runPreview } from './preview.js';
import { ProjectStore, slug } from './store.js';
import { SettingsStore } from './settings.js';
import { registerSettingsRoutes } from './settingsRoutes.js';
import { Ears } from './stt.js';
import { registerSttRoutes } from './sttRoutes.js';
import { callTool, createTools } from './tools.js';
import { Voice } from './tts.js';
import { registerImportRoutes } from './import/routes.js';
import { MateService, mateTools, registerMateRoutes } from './mates.js';
import { registerFileRoutes, rememberImportFolder } from './fileRoutes.js';
import { jarvisFileTools, registerJarvisFileRoutes } from './jarvisFileRoutes.js';

const PORT = Number(process.env.PORT ?? 4720);
const MAX_CACHED_CLIPS = 100;
const CAPTURE_TIMEOUT_MS = 20000;
// The built web app, served by this server in an installed copy; in development Vite serves it.
const WEB_DIR = process.env.JARVIS_WEB_DIR || null;

type Socket = { send: (data: string) => void };

const store = new ProjectStore();
// Options page settings: one owner-only file in the data folder (the API key is kept there, masked to browsers).
const settings = new SettingsStore();
// Real geometry: OpenCascade in a worker thread builds every part; browsers fetch the meshes by key.
const kernel = CadKernel.start();
// A second kernel for tool previews while the first is busy with other parts; started when first needed (it takes as
// much memory again). JARVIS_PREVIEW_KERNEL=0 does without.
let previewKernel: CadKernel | null = null;
const meshes = new MeshService(kernel, (status) => broadcast({ type: 'meshes', ...status }),
    process.env.JARVIS_PREVIEW_KERNEL === '0' ? undefined : () => (previewKernel ??= CadKernel.start()));
// What the kernel is doing, for the busy display: the job and step running, jobs waiting, parts being rebuilt.
const cad = new CadActivityFeed(kernel, meshes, () => store.get(), (activity) => broadcast({ type: 'cad', ...activity }));
const voice = new Voice();
const ears = new Ears(settings.get().speech);
// Options > Speech: the speech server restarts only when its engine, model or device changes.
settings.subscribe((next) => ears.configure(next.speech));
// The printer link is closed on the way out.
let printer: PrinterService | null = null;
// Set before the slow start-up, so a restart in the middle of it still stops the voice and speech processes.
const shutdown = () => {
    printer?.close();
    voice.close();
    ears.close();
    void kernel.close();
    void previewKernel?.close();
    process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
const clips = new Map<string, Buffer>();
const MAX_IMAGES = 4;
const MAX_ACTIVITY = 20;
let activity: ActivityEntry[] = [];

function logActivity(turn: number, state: ActivityEntry['state'], entry?: Omit<ActivityEntry, 'turn' | 'state'>): void {
    const existing = activity.find((a) => a.turn === turn);
    if (existing) {
        existing.state = state;
    } else if (entry) {
        activity = [...activity, { turn, state, ...entry }].slice(-MAX_ACTIVITY);
    }
    broadcast({ type: 'activity', entries: activity });
}
const sockets = new Set<Socket>();
// Only one browser plays Jarvis's voice: the one used most recently. The rest get the subtitles only,
// otherwise every open tab speaks at once and the voice echoes.
let speaker: Socket | null = null;
const captures = new Map<string, (image: string | null) => void>();
let model = process.env.JARVIS_MODEL ?? 'sonnet';
let speech: Promise<void> = Promise.resolve();

function broadcast(message: ServerMessage): void {
    const data = JSON.stringify(message);
    for (const socket of sockets) {
        socket.send(data);
    }
}

/** Asks every connected browser for a picture of its viewport (a JPEG, or a PNG) and takes the first one that has it. */
function capture(options: { png?: boolean } = {}): Promise<Buffer> {
    if (sockets.size === 0) {
        return Promise.reject(new Error('No browser is showing the studio, so there is nothing to look at.'));
    }
    return new Promise((resolve, reject) => {
        const id = randomUUID();
        let waiting = sockets.size;
        const finish = (error?: Error) => {
            clearTimeout(timer);
            captures.delete(id);
            if (error) {
                reject(error);
            }
        };
        const timer = setTimeout(() => finish(new Error('The browser did not return a screenshot in time.')),
            CAPTURE_TIMEOUT_MS);
        captures.set(id, (image) => {
            if (image) {
                finish();
                resolve(Buffer.from(image, 'base64'));
            } else if (--waiting === 0) {
                finish(new Error('The browser could not capture the viewport (no WebGL canvas).'));
            }
        });
        broadcast({ type: 'capture', id, ...(options.png ? { png: true } : {}) });
    });
}

const host = {
    capture,
    download: (filename: string) => broadcast({ type: 'download', url: `/api/exports/${filename}`, filename }),
    meshes,
    kernel,
};
const drawingGeometry = new DrawingGeometry(kernel);
// Cutting tools are kept apart from the projects.
const toolLibrary = new ToolStore();
const machines = new MachineStore();
// Protected toolpaths are kept beside the projects, one file per operation.
const camJobs = new CamJobs(store, meshes, toolLibrary, kernel, machines, () => settings.get().machining, join(PROJECTS_DIR, '.studio', 'cam-protected'));
// Slicer profiles are kept apart from the projects; the print job is saved with the project.
// Options > Printing: the slicer set, the g-code folder, the default printer and each printer's defaults.
const printJobs = new PrintJobs(store, meshes, new PrintProfileStore(), new PrusaSlicer(process.env, () => settings.get().printing.slicerPath),
    EXPORTS_DIR, () => settings.get().printing);
const printerConnections = new PrinterConnectionStore();
// A connection removed is offered for no printer any more.
printerConnections.onRemove = (id) => settings.update({ printing: printingWithoutConnection(settings.get().printing, id) });
// The one printer connected at a time; connected only from the Print workspace.
printer = new PrinterService({ gcodePath: (file) => printJobs.gcodePath(file), store: printerConnections });
const tools = [
    ...createTools(store),
    ...createHostTools(store, host),
    ...drawingTools(store, host, drawingGeometry),
    ...mateTools(store, kernel),
    ...jarvisFileTools(store, { thumbnail: () => capture({ png: true }) }),
    ...camTools(toolLibrary, () => broadcast({ type: 'cam' })),
    ...camJobTools(camJobs),
    ...printJobTools(printJobs, store),
    ...printerTools(printer),
];
// Mates are solved again when the parts they join change behind them (a part's model, an undo).
const mateService = new MateService(store, kernel);

const info = (): ServerMessage => ({
    type: 'info',
    model,
    voice: voice.name,
    ears: ears.available,
    quality: jarvis.getQuality(),
});

// Sentences are synthesised one at a time so they reach the browser in spoken order.
function say(turn: number, text: string): void {
    speech = speech.then(async () => {
        if (jarvis.isCancelled(turn)) {
            return;
        }
        const wav = await voice.synthesize(text);
        if (jarvis.isCancelled(turn)) {
            return;
        }
        let audio: string | null = null;
        if (wav) {
            const id = randomUUID();
            clips.set(id, wav);
            if (clips.size > MAX_CACHED_CLIPS) {
                clips.delete(clips.keys().next().value!);
            }
            audio = `/api/audio/${id}`;
        }
        for (const socket of sockets) {
            const muted = socket !== speaker;
            socket.send(JSON.stringify({ type: 'say', turn, text, audio: muted ? null : audio, muted }));
        }
    });
}

const jarvis = new Jarvis(store, tools, {
    status: (status, detail) => {
        broadcast({ type: 'status', status, detail });
        // A turn that never reported back (session restarted or crashed) is not still running.
        const open = (a: ActivityEntry) => a.state === 'running' || a.state === 'queued';
        if (status === 'idle' && activity.some(open)) {
            activity = activity.map((a) => (open(a) ? { ...a, state: 'stopped' } : a));
            broadcast({ type: 'activity', entries: activity });
        }
    },
    interrupted: (turn) => {
        broadcast({ type: 'stop', turn });
        logActivity(turn, 'stopped');
    },
    finished: (turn, ok) => logActivity(turn, ok ? 'done' : 'failed'),
    started: (turn) => {
        activity = activity.map((a) => (a.turn === turn ? { ...a, at: Date.now() } : a));
        logActivity(turn, 'running');
    },
    // The activity list says how many part builders work on the request.
    delegating: (turn, builders) => {
        activity = activity.map((a) => (a.turn === turn ? { ...a, builders } : a));
        broadcast({ type: 'activity', entries: activity });
    },
    error: (message) => broadcast({ type: 'error', message }),
    model: (name) => {
        model = name;
        broadcast(info());
    },
    sentence: say,
}, () => settings.ai());
model = jarvis.getModel();

// Changed settings apply at once: the view's mesh quality, and the model and credentials of Jarvis's next session.
let lastKey = settings.keysStamp();
settings.subscribe((next, previous) => {
    meshes.setQuality(next.display.meshQuality, store.get());
    if (JSON.stringify(next.ai) !== JSON.stringify(previous.ai) || settings.keysStamp() !== lastKey) {
        lastKey = settings.keysStamp();
        jarvis.reconfigure();
    }
});

const catalog = (): ServerMessage => ({
    type: 'projects',
    projects: store.catalog(),
    current: slug(store.get().name),
});
let lastCatalog = JSON.stringify(catalog());

function broadcastCatalog(): void {
    const next = catalog();
    if (JSON.stringify(next) !== lastCatalog) {
        lastCatalog = JSON.stringify(next);
        broadcast(next);
    }
}

meshes.setQuality(settings.get().display.meshQuality, store.get());
meshes.update(store.get());

store.subscribe((project) => {
    broadcast({ type: 'state', project });
    mateService.check();
    meshes.update(project);
    cad.refresh();
    broadcastCatalog();
});

const app = Fastify();
// Only requests addressed to this machine (hostGuard.ts: no DNS rebinding into the API or the MCP tools).
guardHost(app);
await app.register(websocket);

app.get('/ws', { websocket: true }, (socket) => {
    sockets.add(socket);
    socket.send(JSON.stringify({ type: 'state', project: store.get() } satisfies ServerMessage));
    socket.send(JSON.stringify(info()));
    socket.send(JSON.stringify(catalog()));
    socket.send(JSON.stringify({ type: 'activity', entries: activity } satisfies ServerMessage));
    socket.send(JSON.stringify({ type: 'meshes', ...meshes.current() } satisfies ServerMessage));
    socket.send(JSON.stringify({ type: 'cad', ...cad.current() } satisfies ServerMessage));
    socket.on('message', (raw: Buffer) => {
        let message: ClientMessage;
        try {
            message = JSON.parse(raw.toString());
        } catch {
            return;
        }
        if (message.type !== 'capture' && !(message.type === 'active' && message.soft && speaker)) {
            speaker = socket;
        }
        if (message.type === 'active') {
            return;
        }
        if (message.type === 'prompt' && typeof message.text === 'string') {
            const images = (Array.isArray(message.images) ? message.images : [])
                .filter((i) => typeof i?.data === 'string' && ['image/jpeg', 'image/png', 'image/webp'].includes(i.mimeType))
                .slice(0, MAX_IMAGES);
            const text = message.text.trim() || (images.length ? 'Build this.' : '');
            if (text) {
                // Keep attached pictures as assets, so Jarvis can put them on parts as decals.
                const ids = images.map((i) => saveAsset(Buffer.from(i.data, 'base64'), i.mimeType));
                const note = ids.length ? `\n(Attached pictures are stored as assets: ${ids.join(', ')}.)` : '';
                const queued = activity.some((a) => a.state === 'running' || a.state === 'queued');
                const turn = jarvis.prompt(text + note, images);
                logActivity(turn, queued ? 'queued' : 'running', { text, images: images.length, at: Date.now() });
                say(turn, acknowledgement(turn, images.length, queued));
            }
        } else if (message.type === 'quality' && (message.quality === 'fast' || message.quality === 'best')) {
            jarvis.setQuality(message.quality);
            broadcast(info());
        } else if (message.type === 'tool' && typeof message.id === 'string' && typeof message.name === 'string') {
            const found = tools.find((t) => t.name === message.name);
            const reply = (text: string, isError: boolean) =>
                socket.send(JSON.stringify({ type: 'toolResult', id: message.id, text, isError } satisfies ServerMessage));
            if (!found) {
                reply(`No tool named "${message.name}".`, true);
            } else {
                // Validate like an MCP call would, then run through the shared error handling.
                const parsed = z.object(found.schema).safeParse(message.args ?? {});
                if (!parsed.success) {
                    reply(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), true);
                } else {
                    void callTool(found, parsed.data).then((result) => reply(
                        result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'),
                        result.isError === true,
                    ));
                }
            }
        } else if (message.type === 'stop') {
            jarvis.stop();
        } else if (message.type === 'open' && typeof message.slug === 'string') {
            jarvis.stop();
            store.open(message.slug);
        } else if (message.type === 'create' && typeof message.name === 'string') {
            jarvis.stop();
            store.create(message.name.slice(0, 80));
        } else if (message.type === 'delete' && typeof message.slug === 'string') {
            jarvis.stop();
            store.remove(message.slug);
            broadcastCatalog();
        } else if (message.type === 'suppress') {
            store.mutate((draft) => {
                const feature = draft.parts.find((p) => p.id === message.partId)?.features
                    ?.find((f) => f.id === message.featureId);
                if (feature) {
                    feature.suppressed = message.suppressed === true;
                }
            });
        } else if (message.type === 'rename' && typeof message.name === 'string') {
            if (!store.rename(message.name.slice(0, 80))) {
                socket.send(JSON.stringify({ type: 'error', message: `A project named "${message.name}" already exists.` } satisfies ServerMessage));
            }
            broadcastCatalog();
        } else if (message.type === 'saveAs' && typeof message.name === 'string') {
            store.saveAs(message.name.slice(0, 80));
        } else if (message.type === 'rollback' && typeof message.partId === 'string') {
            const count = typeof message.count === 'number' ? Math.max(0, Math.floor(message.count)) : null;
            store.mutate((draft) => {
                draft.view.rollback = count === null ? null : { partId: message.partId, count };
            }, { undoable: false });
        } else if (message.type === 'hideSketch' && typeof message.partId === 'string' && typeof message.featureId === 'string') {
            // An absorbed sketch is hidden unless shown by name (visibility.ts).
            store.mutate((draft) => {
                const part = draft.parts.find((p) => p.id === message.partId) ?? { id: message.partId, features: [] } as unknown as Part;
                Object.assign(draft.view, setStepHidden(draft.view, part, message.featureId, message.hidden === true));
            }, { undoable: false });
        } else if (message.type === 'bodyView' && typeof message.partId === 'string' && typeof message.body === 'string') {
            const change = {
                ...(typeof message.hidden === 'boolean' ? { hidden: message.hidden } : {}),
                ...(typeof message.seeThrough === 'boolean' ? { seeThrough: message.seeThrough } : {}),
            };
            store.mutate((draft) => {
                Object.assign(draft.view, setBodyView(draft.view, message.partId, message.body, change));
            }, { undoable: false });
        } else if (message.type === 'hide' && typeof message.partId === 'string') {
            store.mutate((draft) => {
                const hidden = new Set(draft.view.hidden ?? []);
                if (message.hidden) {
                    hidden.add(message.partId);
                } else {
                    hidden.delete(message.partId);
                }
                draft.view.hidden = [...hidden];
            }, { undoable: false });
        } else if (message.type === 'focus') {
            const id = store.get().parts.some((p) => p.id === message.id) ? message.id : null;
            store.mutate((draft) => {
                draft.view.focus = id;
            }, { undoable: false });
        } else if (message.type === 'action') {
            if (message.action === 'undo') {
                store.undo();
            } else {
                store.mutate((draft) => {
                    if (message.action === 'spin') {
                        draft.view.autoRotate = !draft.view.autoRotate;
                    } else {
                        draft.view.explode = message.action === 'explode' ? 1 : 0;
                        draft.view.labels = message.action === 'explode';
                    }
                }, { undoable: false });
            }
        } else if (message.type === 'capture') {
            captures.get(message.id)?.(typeof message.image === 'string' ? message.image : null);
        }
    });
    socket.on('close', () => {
        sockets.delete(socket);
        if (speaker === socket) {
            speaker = null;
        }
    });
});

app.get<{ Params: { id: string } }>('/api/audio/:id', async (request, reply) => {
    const wav = clips.get(request.params.id);
    if (!wav) {
        return reply.code(404).send();
    }
    return reply.type('audio/wav').send(wav);
});

app.get<{ Params: { file: string } }>('/api/exports/:file', async (request, reply) => {
    const { file } = request.params;
    const path = join(EXPORTS_DIR, file);
    const match = /^[a-z0-9-]+\.(stl|step|FCMacro)$/.exec(file);
    if (!match || !existsSync(path)) {
        return reply.code(404).send();
    }
    return reply
        .type(match[1] === 'stl' ? 'model/stl' : match[1] === 'step' ? 'model/step' : 'text/x-python; charset=utf-8')
        .header('content-disposition', `attachment; filename="${file}"`)
        .send(readFileSync(path));
});

// mesh2: the format with per-triangle face and per-segment edge ordinals (old /api/mesh responses are cached immutable).
app.get<{ Params: { key: string } }>('/api/mesh2/:key', async (request, reply) => {
    const mesh = /^[a-f0-9]{24}$/.test(request.params.key) ? meshes.get(request.params.key) : null;
    if (!mesh) {
        return reply.code(404).send();
    }
    // A key is a hash of the geometry, so its mesh never changes.
    return reply.type('application/octet-stream').header('cache-control', 'public, max-age=31536000, immutable').send(mesh);
});

// mesh3: mesh2 with the solid bodies (which faces and edges each has) and cosmetic thread marks.
app.get<{ Params: { key: string } }>('/api/mesh3/:key', async (request, reply) => {
    const mesh = /^[a-f0-9]{24}$/.test(request.params.key) ? meshes.get3(request.params.key) : null;
    if (!mesh) {
        return reply.code(404).send();
    }
    return reply.type('application/octet-stream').header('cache-control', 'public, max-age=31536000, immutable').send(mesh);
});

/** Tool preview: runs model-editing tool calls on a copy of the project and builds the parts they change. */
app.post('/api/preview', async (request, reply) => {
    try {
        return await runPreview(store.get(), (request.body as { calls?: unknown } | null)?.calls, meshes);
    } catch (error) {
        if (error instanceof PreviewRejected) {
            return reply.code(400).send({ error: error.message });
        }
        throw error;
    }
});

/** A drawing view's projection (2D drawings): the browser works out what the view shows, the kernel projects it. */
app.post('/api/drawing-view', async (request, reply) => {
    const parsed = drawingViewRequest.safeParse(request.body);
    if (!parsed.success) {
        return reply.code(400).send({ error: 'Expected a drawing view projection: source, frame and an optional section.' });
    }
    return drawingGeometry.get(store.get(), parsed.data);
});

/** Model geometry for an open sketch: the part's edges as seen from the sketch plane, picks, a section, a silhouette. */
app.post('/api/sketch-model', async (request, reply) => {
    const answer = await modelSketchRequest(store.get(), request.body, kernel);
    return 'error' in answer ? reply.code(answer.status).send({ error: answer.error }) : answer.model;
});

app.addContentTypeParser(/^image\/(png|jpeg|webp)$/, { parseAs: 'buffer', bodyLimit: MAX_ASSET_BYTES }, (_request, body, done) => {
    done(null, body);
});

/** Uploads an image (decals, reference pictures); returns its asset id. */
app.post('/api/assets', async (request, reply) => {
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
        return reply.code(400).send({ error: 'Expected a PNG, JPEG or WebP body.' });
    }
    return { id: saveAsset(request.body, String(request.headers['content-type']).split(';')[0]) };
});

app.get<{ Params: { id: string } }>('/api/assets/:id', async (request, reply) => {
    const asset = readAsset(request.params.id);
    if (!asset) {
        return reply.code(404).send();
    }
    // The id is a hash of the content, so it never changes.
    return reply.type(asset.type).header('cache-control', 'public, max-age=31536000, immutable').send(asset.data);
});

/** Sketch text: the fonts on this machine, and the glyph outlines a text needs. */
app.get('/api/fonts', async () => ({ fonts: listFonts() }));

app.post('/api/fonts/glyphs', async (request, reply) => {
    const body = request.body as { family?: unknown; style?: unknown; text?: unknown } | null;
    const style = body?.style ?? 'regular';
    if (typeof body?.family !== 'string' || typeof body.text !== 'string' || !FONT_STYLES.includes(style as FontStyle) || body.text.length > 5000) {
        return reply.code(400).send({ error: 'Expected { family, style, text }.' });
    }
    const glyphs = fontGlyphs(body.family, style as FontStyle, body.text);
    return glyphs ? { glyphs } : reply.code(404).send({ error: `The font ${body.family} (${style}) is not on this machine.` });
});

/** Sketch blocks saved as files in the projects folder. */
app.get('/api/blocks', async () => ({ blocks: listBlockFiles() }));

app.get<{ Params: { name: string } }>('/api/blocks/:name', async (request, reply) => {
    const block = readBlockFile(request.params.name);
    return block ? { block } : reply.code(404).send({ error: 'No such block file.' });
});

app.post('/api/blocks', async (request, reply) => {
    try {
        return { name: saveBlockFile(request.body) };
    } catch (error) {
        return reply.code(400).send({ error: error instanceof Error ? error.message : 'The block could not be saved.' });
    }
});

registerSttRoutes(app, ears);

app.get('/api/health', async () => ({
    ok: true,
    project: store.get().name,
    voice: voice.name,
    ears: ears.available,
    browsers: sockets.size,
    // An installed app serves its own page; the launcher tells it apart from a development server by this.
    web: WEB_DIR !== null,
}));

registerMcpHttp(app, tools);
registerSettingsRoutes(app, settings);
registerCamRoutes(app, toolLibrary);
registerCamJobRoutes(app, camJobs, machines);
registerPrintRoutes(app, printJobs, {
    savePrinting: (next) => settings.update({ printing: next }),
    connections: printerConnections,
});
registerPrinterRoutes(app, printer);
registerImportRoutes(app, store, kernel, { importedPath: (path) => rememberImportFolder(settings, path) });
registerMateRoutes(app, store, kernel);
registerFileRoutes(app, settings);
registerJarvisFileRoutes(app, store, settings, { stop: () => jarvis.stop() });
if (WEB_DIR) {
    registerWebApp(app, WEB_DIR);
}
// The installed app has no window of its own to close: it ends some time after the last browser page has gone.
exitWhenIdle(app, {
    seconds: Number(process.env.JARVIS_IDLE_EXIT ?? 0),
    busy: () => sockets.size > 0 || activity.some((a) => a.state === 'running' || a.state === 'queued'),
    exit: shutdown,
});

await app.listen({ host: '127.0.0.1', port: PORT });
console.log(`[server] Jarvis Studio listening on http://127.0.0.1:${PORT} (voice: ${voice.name ?? 'browser'})`);
