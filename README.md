# Jarvis Studio

A local, single-user parametric CAD app with an AI assistant, Jarvis. The aim is a full professional CAD program,
with CAM, whose first operations are in. It runs on your own machine: a web UI, a Node server and the OpenCascade
kernel. There is no cloud storage or computation.

The project is inspired by Iron Man: Tony Stark's build tools, where he designs his suits by talking to J.A.R.V.I.S.
and shaping the parts in front of him. Jarvis Studio aims for the same way of working on real parts: you talk, Jarvis
builds and changes the model, and you refine it with full CAD tools.

![Jarvis Studio with the skateboard assembly open](image.png)

Design notes are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The order of work is in
[docs/ROADMAP.md](docs/ROADMAP.md).

## Install

The easiest way is an installer from the [releases page](https://github.com/Bi7Wis3/Jarvis_Studio/releases/latest).
It includes Node and the CAD kernel, so nothing else is needed to model. To run from the source code instead, see
[Setup and run from the source](#setup-and-run-from-the-source).

### Windows 10 and 11

1. On the releases page, download `JarvisStudio-<version>-windows-x64-setup.exe`.
2. Run it. It installs for your user account only, so it does not ask for administrator rights. The installer is not
   code-signed: if SmartScreen warns, choose **More info**, then **Run anyway**.
3. Start **Jarvis Studio** from the Start menu or the desktop shortcut.

To update, run a newer installer over the old one. To remove it, use **Installed apps** in Windows Settings.

### Debian, Ubuntu and relatives

Download `jarvis-studio-<version>-linux-x64.deb` from the releases page, then:

```bash
sudo apt install ./jarvis-studio-<version>-linux-x64.deb
```

Start **Jarvis Studio** from the applications menu.

### After installing

`SHA256SUMS.txt` on the releases page holds the checksums of both installers.

The installed app opens in its own browser window (Edge or Chrome and its relatives), or else in your default browser,
and stops by itself a few minutes after that window is closed. Projects are kept in `%LOCALAPPDATA%\JarvisStudio` or
`~/.local/share/jarvis-studio`, and stay when you update or uninstall. For Jarvis, install Claude Code and log in (it
is not part of the installer), or choose another service or a local model in **Options > AI assistant**. For its voice
and speech input, install Python 3 and run **Set up voice and speech** from the Start menu or applications menu.

## What it does

- **Sketches:** lines, arcs, circles, slots, splines, text and more, with relations and dimensions. Model edges can be
  turned into sketch items, there is a trim tool, and points can snap to and be pierced by curves such as a helix
  (see [docs/SKETCH_TOOLS.md](docs/SKETCH_TOOLS.md)). Undo and redo in a sketch survive closing it: open the same
  sketch again and Undo steps back through the earlier session's changes.
- **Named parameters and equations:** give values a name in the Global variables form (`wall = 2`,
  `width = wall * 10`) and use them in any number field of a part form or in a sketch dimension by starting with
  `=` (`=width / 2 + 3mm`). Equations take units (`1in`, `45deg`), brackets and functions such as `sin` and `sqr`;
  change a variable and every step and sketch that uses it is worked out again. The variables are listed in the
  tree's Equations folder. A circle is resized by dragging its edge and moved by its centre.
- **View:** a drag turns the model freely in every direction, over the top and upside down; the standard views
  bring it level again.
- **Features:**
  - from sketches: extrude, revolve, loft, sweep, hole and thread, each with the options a professional CAD program
    gives it. A helix or spiral is a step of its own, defined by pitch, height or turns, with variable pitch and
    taper, so a spring is a circle, a helix, a profile on a plane square to the helix, and a sweep. A boss that only
    touches the body, such as a thread profile drawn on a bore and swept along a helix, joins it as one body;
  - applied to the body: fillet, chamfer, shell, draft, mirror and patterns. Where the kernel's own fillet gives up,
    the studio builds the round from its true sections, also round a hole's rim that runs across several faces.
  - Threads can be shown fully modelled or as a light helix drawn on the hole or shaft while the model stays plain.
    A tapped hole that comes out through a sloped or rounded face is threaded right through, as a tap would cut it.
    A hole drilled into a round wall is threaded from its mouth there, though that edge is no circle.
- **Reference geometry:** planes (offset, at an angle, through points, or square to a curve at a point of it), axes
  and points, including points on a helix or spaced along it.
- **Feature tree:** sketches sit under the features that use them, folders group steps, the Solid Bodies folder
  lists the bodies, and steps can be hidden, suppressed, rolled back and reordered. Every step opens in a form. A build
  the model has moved on from is stopped at its next step, and the state now wanted is built beside a slow step still
  running, so rolling back does not wait for it.
- **What Jarvis builds is yours to edit:** plates, panels and stencils come as a base sketch with an extrude, one
  named sketch per feature, cuts, patterns for repeated holes and pads, and fillet and chamfer steps. A sketch Jarvis
  wrote opens fully defined, with relations and dimensions from the origin. Code is kept for forms that sketches and
  features cannot make; such a body still opens in a form with its named dimensions and the code itself.
- **Tool forms:** open in the left panel in place of the tree, with see-through previews over the model. A preview
  builds only as far as the step being made or edited and shows just what that step does, so it stays quick on a long
  history; the steps after it are rebuilt, and the part drawn anew, on OK. A long pattern is shown as its first copy
  repeated. While other parts are still being built, previews are made by a second kernel
  so they do not wait for those.
- **Assemblies:** several parts in one project, joined by mates (coincident, parallel, perpendicular, tangent,
  concentric, lock, distance and angle) between faces, edges, points, planes and axes. The assembly tree shows each
  part as fixed or how free it still is, keeps the mates in their own folder, and lets you reorder parts by dragging
  and group them in folders. Click a face or edge on one part, then one on another, and choose Mate, or pick both
  with the Mate form open: the parts slide into place as you pick. The right-click menu of a face has Mate
  and, on a flat face, Lay flat, which stands the part on that face on the ground. Parts move within the freedom their mates leave, and dragging one moves or
  rotates it (Shift + drag and Ctrl + drag,
  or the keys you choose in Options). A part its mates hold fully still moves when you ask: Move, Rotate and a
  key drag suppress the mates that hold it, say which, and take the parts mated to it along. A mate folder
  suppresses or unsuppresses all its mates at once. Hidden parts are left
  unbuilt until you show them again, so a project opens on the parts you can see.
- **Measure and mass properties:** pick one or two faces or edges for their sizes and the distance and angle between
  them, in a part or in the assembly between any two components as they are placed; mass, volume, centre of mass and
  inertia per part or for the whole assembly, with each part's material and density.
- **Analyses:** section view with up to three planes and caps, draft, wall thickness and curvature or zebra stripe
  analysis, and interference detection in the assembly.
- **Drawings:** a Drawing workspace with sheets and a title block: standard three, model, projected, section and
  detail views, smart dimensions with tolerances, notes, centre marks and centrelines, geometric tolerances, datums
  and surface finish symbols, written to PDF, DXF or SVG.
- **Project files:** File > Save and Save As write a `.jarvis` file wherever you like, holding the design with every
  imported file and picture it uses and a preview picture; File > Open brings one back as a project. The format is in
  [docs/FILE_FORMAT.md](docs/FILE_FORMAT.md). Inside the studio every change is saved as you work. To see a whole
  design, open [examples/Skateboard.jarvis](examples/Skateboard.jarvis): a street skateboard with a maple deck, trucks,
  wheels on 608 bearings and the screws and nuts that hold it together.
- **Import:**
  - STEP, IGES, STL and .sldprt parts (read from the file's own Parasolid data);
  - feature histories exported from another CAD program with the macro in `tools/`, rebuilt as features, with
    assemblies keeping their placements and, where their faces are found again, their mates.
- **Export:** STL, STEP, 3MF, DXF (a sketch, or a flat face laid flat) and a FreeCAD macro. Export STL takes the part open in the part workspace, in its own
  coordinates; in the assembly it takes the part selected, or else every part shown.
- **Toolbars:** each mode (part, sketch, assembly) has its own toolbars, which you can rearrange in Options. Any
  toolbar, or any group from a pulldown such as the sketch relations, can float as a toolbar of its own anywhere on
  the screen, as a row or a column, and comes back where you left it.
- **Options:** general, sketch, tool defaults, units, display (including mesh quality), machining (the tolerance new 3D operations start with and how closely the model is followed), lighting, AI assistant,
  speech input, toolbars and files. The lighting page shows the model with its lights and the view's camera in a small 3D overview,
  where directional, point and spot lights are placed by dragging, and sets what is behind the model: one colour, a
  gradient from top to bottom or from the middle to the corners, or a picture of your own.
- **Jarvis:** type in the prompt bar, or hold **Talk** and speak: the words appear as you pause, and on release only
  the last phrase is left to recognise, so the request goes off a fraction of a second later. Jarvis uses the same
  tools as the UI. For a bigger
  job with several independent pieces, such as the parts of an assembly, Jarvis can hand the pieces to part builders
  working alongside it, then checks each result and fits them together; small requests it does itself. This comes
  from its skills, which are listed with a switch each in Options > AI assistant; your own skills go in
  `projects/.studio/skills/`.

- **CAM (first operations):** from a part, CAM mode shows its machining jobs in the left panel in place of the history:
  a job sets the stock (a box grown from the part by offsets, a round bar standing or lying, another part of the project placed around it as the blank, or a sketch's closed outlines extruded to a thickness), the work coordinates (along model axes, or with the tool axis, X axis and origin clicked on a face, edge or vertex of the part, or at the part's own origin), the parts that hold it as fixtures (drawn see-through, with a warning where a toolpath reaches into one) and the machine; operations are added from the job's right-click menu
  or the toolbar and edited in forms with tabs for tool, geometry, heights, passes and linking, while the toolpath
  shows over the model. Built so far: facing, drilling (plain, with dwell, chip breaking, deep drilling, break-through,
  tapping with the spindle reversed to come out, peck tapping, reaming, boring and stop boring, holes ordered by depth, by the
  shortest way or from the middle outwards, written out as plain moves), 2D contour (with tabs that keep a cut-out part held in the stock, spread evenly or placed at points clicked on the model, around whole sketch outlines or along one side of an open sketch line, ramping down along the pass and running on past its start before leading out, cut both ways, nearest outline first, level by level or pass by pass, with walls tapered over the depth and outer corners rolled or kept sharp), 2D pocket (inside closed sketch outlines as well as picked floors, entered by a helix, a zig-zag, a ramp along the first pass or straight down a pre-drilled hole, kept clear of the walls, with arc leads onto the finishing pass), both able to keep the tool down between passes where the way across has already been cut, to start at entry points or pre-drilled holes clicked on the model, and to come down onto their leads along upright arcs, and both with several finishing passes at their own feedrate, a repeated last pass, finishing only at the final depth, fine last stepdowns and even stepdowns, and rest machining that cuts only what an earlier, larger tool could not reach in the corners, 2D adaptive clearing (light cuts at a set width, entered at clicked points or pre-drilled holes, with tapered walls), slots that back off along themselves before lifting, edge chamfers, thread milling, tracing along edges or the lines of whole sketches, on them or a tool radius to either side (the 2D operations can slow down round sharp corners and tight curves), 3D roughing and finishing of the whole part (adaptive and pocket clearing, parallel, contour, horizontal, scallop, pencil, ramp, radial, spiral, morphed spiral, picked edges or sketches projected onto the part for grooves and engraved lines, passes blended between two picked lines, and passes that follow a picked face's own directions across it; parallel passes can be crossed by a second set at right angles, contour can work bottom-up and add a pass at each flat area, horizontal can step down onto flat areas in several passes, spiral can cut separate circles, pencil can count wider fillets as corners; the surface-following ones can cut uphill or downhill only, come onto each pass by an arc, treat inside corners as rounded to a fillet radius, and keep to a boundary seen along the tool (the model's box, the part's outline, what picked faces cover, or loops of picked edges and closed sketch outlines) and to a range of surface slopes, and can be limited to rest machining: only where an earlier, larger tool could not reach, or what the operations above them in the job (all of them or those ticked) still leave; between passes they lift only as high as the way across needs, or go straight across a safe distance above the part, when asked to; every 3D strategy can keep the tool's shaft and holder a clearance away from the part, leaving out the cuts where they would come too near, saying how much further out of the holder the tool must stand, or refusing the toolpath; the two clearing strategies keep to the boundary too and can rough out only what is still standing, either after a larger tool or after the operations above them in the job, as the simulation leaves the stock), and boring and circular milling of round holes with a smaller tool, on holes, faces, edges or points clicked on the model; a tool
  library with previews; machine profiles that warn when a job exceeds the travel, spindle speed or feedrate and
  keep new operations within them; and NC output for GRBL mills, at a chosen work offset G54 to G59 (or none) and, for several pieces held side by side, repeated at further work offsets in job, operation or tool order. Turning jobs have their own bar stock (solid, a tube or a drilled bar) and spindle settings and take facing, profiling and boring, single and profile grooving outside or in the bore, parting, threading and chamfering, read from the part's outline and bore about the spindle line and written for a GRBL lathe with X as a radius and each thread pass as one G33 line. Manual steps (a comment, a stop, a dwell or a line of your own) can go between operations. The tree of operations works like the history tree: operations are renamed in place, dragged or moved up and down to set the machining order, copied, pasted and duplicated (also into another job), grouped in folders, suppressed several at a time, given notes that go into the program as comments, and protected so their toolpath stays as it is while the model changes. The 3D strategies place the tool against the model's own facets, which are made to 0.001 mm for machining (or 0.0001 mm, chosen in Options), and a new finishing operation starts with a tolerance of 0.001 mm; tolerances can be set down to a millionth of a millimetre and NC output is written with six decimals. Starting values are deliberately gentle, and a job warns when a cut goes below the stock or beyond the machine's travel, or when a tool is the wrong kind for its operation (an end mill on a drilling cycle, a tapping cycle without a tap, thread milling without a thread mill). A 2D operation whose tool would reach into the part itself, as under a lip over a pocket or hole, along a wall taper leaning into an upright wall or on a trace run below its line, is cut as asked but warns how deep it goes and where. It also warns when the holder, or a shaft wider than the cutter, would run into the stock still standing, saying how far the tool must stand out of the holder, and when a cut goes deeper than the tool's flutes. The panel shows while toolpaths are being worked out, which for a large 3D operation can take a minute or two. A simulation plays the job, cutting the stock as the tool moves, and marks gouges, left-over material, rapids through stock and a shaft or holder that enters the stock; a turning job is played on the bar as a turned body, cut by the insert's nose and edges. Fixture collisions in the simulation,
  more 3D strategies and simulated threads are still to come: check every program before it goes to a machine.

- **Print (FDM):** next to CAM, Print mode slices the project's parts for a 3D printer with PrusaSlicer, run on this
  computer (the panel says how to install it when it is missing). Its panel takes the tree's place: a printer, print
  settings and filament profile each, with a one-line summary; the parts on the plate with their number of copies;
  and layer height,
  infill, supports and brim for this print only, each able to go back to the profile's value, with the support style
  (organic too), overhang angle, build-plate-only and interface layers right under Supports and any other print or
  filament setting added by name. Edit beside each profile opens every setting the installed slicer offers, read from
  the slicer itself with its own help, on familiar pages with a search, a mark on values changed from the default,
  and Save as new, Duplicate and Delete. The view shows the build plate in place of the design: the printer's bed
  with its grid, origin and build volume, and every copy standing on it in its part's colour. A copy is picked in
  the view or the panel's list, dragged across the bed or round its turning ring (snapping to whole millimetres and
  15°), typed to an exact X, Y and angle, turned 90° about any axis or laid on a face by clicking it, and Arrange
  places them all side by side around the bed's middle; copies off the bed or too tall turn red and stop the slice,
  overlapping ones turn amber, and the slicer prints every copy exactly where it stands. The job is kept with the
  project, so Undo covers it. Slicing shows the slicer's progress and can be cancelled; the result gives the print
  time, filament length, weight and cost, the layer count and the slicer's warnings, and the g-code can be saved. The
  layers then stand on the printer's bed in the view in place of the model, coloured by what they are (outer and
  inner perimeters, infill, solid and top layers, bridges, supports, skirt and brim), with a slider that builds the
  print up layer by layer, and one click brings the plate back. A printer panel on the right drives a Marlin printer
  reached over the local network, connecting only when asked: a jog pad with homing and the position, nozzle and bed
  temperatures with live charts and a preheat from the chosen filament, extruding, the fan, and the sliced file sent
  line by line with its progress, pause, cancel, speed, flow and baby-stepped Z, plus bed levelling, a console and an
  emergency stop that stays at the top while connected. Printers are set up as whole machines under Options > Printing: a new printer is
  made from its bed size, origin, nozzle, firmware, heated bed and Bowden or direct feed (with start and end g-code,
  retraction and layer limits to suit), and each printer keeps the print settings and filament a new print on it
  starts with and the saved connection the printer panel offers for it; the same page marks the default printer,
  manages every profile, sets the slicer program (checked before it is used, or found on its own) and the folder the
  g-code goes to.

What each tool has and still lacks is in [docs/FEATURE_OPTIONS.md](docs/FEATURE_OPTIONS.md).

## Requirements to run from the source

The installers need none of this.

- Node 22 and Python 3, on Linux, Windows or macOS.
- For Jarvis, one of these, chosen in Options > AI assistant:
  - Claude Code installed and logged in on this machine (the default);
  - an Anthropic API key;
  - an API key for another service with an OpenAI-compatible API (OpenAI, Google Gemini, Mistral, Groq, DeepSeek,
    xAI, OpenRouter or any other address), or a model running on this machine in Ollama or LM Studio.

  Keys stay on the server, are never shown in full, and are sent only to the service they were saved for. The page
  fetches the list of models each service offers, Claude's with their effort levels, and has a Test connection
  button. Part builders need Claude; with other services Jarvis follows its skills on its own.

## Setup and run from the source

```bash
npm install
npm run setup:voice                          # Piper voice (speech out)
npm run setup:stt -- --moonshine             # speech in: Whisper, and Moonshine (the default, fastest on a CPU)
npm run dev
```

The setup scripts pick the right one for the OS: `scripts/setup-*.sh` (bash) on Linux and macOS,
`scripts/setup-*.ps1` (PowerShell) on Windows. Both take the same options:

| Option | What it adds |
|---|---|
| `--moonshine` | Moonshine (Useful Sensors), a recogniser made for fast English on CPUs, and its model |
| `--gpu` | NVIDIA's cuBLAS for CUDA 12, so Whisper can run on an NVIDIA GPU (Linux and Windows; about 400 MB) |

Engine, model and device (auto, CPU or GPU) are chosen in Options > Speech. Auto uses the GPU when it passes a test at
start-up and falls back to the CPU otherwise, or when the GPU fails later (out of memory, for example). The GPU must be
one CTranslate2 has kernels for: its current wheels need compute capability 5.3 or newer. Moonshine runs on the CPU.
`.venv/bin/python scripts/stt_selfcheck.py` (Windows: `.venv\Scripts\python.exe scripts\stt_selfcheck.py`) checks every
installed engine on every device and prints the timings.

Open http://localhost:4719. A fresh install starts with the skateboard example open. A request sent while Jarvis is busy
waits its turn. Esc stops Jarvis and drops the waiting requests. Without the voice or speech setup the app still works:
it falls back to the browser's voice and hides the Talk button. ffmpeg is not needed: browsers send raw audio, and the rare one without
Web Audio sends a compressed clip that the speech server decodes with PyAV (installed with faster-whisper), or with the
ffmpeg program when PyAV cannot.

## Ports

Everything listens on 127.0.0.1 only, and the server answers only requests addressed to this computer, so a web page
elsewhere cannot reach the studio's API or tools through your browser.

| Port | What |
|---|---|
| 4719 | Web app (Vite), proxies `/api`, `/ws` and `/mcp` to the server |
| 4720 | Server: project store, CAD kernel, tools, Jarvis, MCP |
| 4721 | Piper text-to-speech |
| 4722 | Speech-to-text (Whisper or Moonshine) |

## Driving it from another AI client

Every app action is an MCP tool, served over Streamable HTTP at `http://127.0.0.1:4720/mcp`: the same tools Jarvis
uses, from sketches and features to mates, assembly folders and project files. A client that connects also gets the
modelling rules Jarvis works by (units, how to build real parts, how to check the result). With Claude Code:

```bash
claude mcp add --transport http jarvis-studio http://127.0.0.1:4720/mcp
```

## Moving designs over from another CAD program

The history export macro in `tools/` runs inside the other program. You double-click it and choose a folder. It
writes a `<name>.jarvis-sw.json` next to every part and assembly in that folder and its subfolders. Import those files
with File > Import: parts come in with their features, sketches and folders, and assemblies with their components.
The macro's own README, next to it, has the details.

## Environment settings

| Variable | Default | Meaning |
|---|---|---|
| `JARVIS_MODEL` | `sonnet` | Claude model used for Jarvis in Fast mode |
| `JARVIS_EFFORT` | `medium` | Thinking effort in Fast mode (`low` is faster, `high` designs more carefully) |
| `JARVIS_QUALITY` | `fast` | Start in `best` mode (Opus, high effort); also switchable in the status chip |
| `JARVIS_STT_MODEL` | `base.en` | Whisper model `setup:stt` downloads (the one used is set in Options > Speech) |
| `JARVIS_STT_MOONSHINE_MODEL` | `base` | Moonshine model `setup:stt -- --moonshine` downloads |
| `JARVIS_PROJECTS_DIR` | `./projects` | Where projects and exports are saved |
| `JARVIS_CLAUDE_PATH` | found by itself | The Claude Code program to use |

The model and effort can also be set in Options > AI assistant.

## Building the installers

`node packaging/stage.mjs` assembles the app for the system it runs on in `out/stage`, `packaging/linux/build-deb.sh`
packs it for Linux, and `packaging/windows/installer.nsi` (NSIS) for Windows. Pushing a tag `v<version>`, matching the
version in `package.json`, makes GitHub build both, install and check each one, and publish the release.

## Checks

```bash
npm run typecheck
npx vitest run
```

The test "makes a 10-turn spring along a helix, watertight and quickly" is timing-based and can fail on a busy machine;
run its file alone before treating it as a failure.

A few tests read real part files that are not in the repository. They look in `JARVIS_TEST_SAMPLES` (default
`~/.local/share/jarvis-studio/test-samples`) and are skipped where the files are missing; the scans over a whole folder
of designs run only when `JARVIS_DESIGNS` names one.
