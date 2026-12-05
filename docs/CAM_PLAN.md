# CAM plan (draft 4, 2026-12-04)

Building started 2026-12-04: CAM mode and the first version of the tool library (docs/CAM_REFERENCE.md says what is
built and what differs). The rest is plan, and changes as the open questions at the end are answered. The firmware and
other hardware work comes last.

## Goal

CAM that works the way HSMWorks 2018 R3 does on the owner's Windows machine: the same workflow, window layout,
operations, options and tool library, for milling and turning.

## Decided by the owner (2026-12-04)

- **The menus the app has now stay exactly as they are:** the Part, Assembly and sketch toolbars and their groups do
  not change.
- **CAM is a mode of its own,** next to Part and Assembly in the mode switch. Its toolbar holds the CAM options and
  nothing of CAM is put on the other modes' toolbars.
- **The CAM toolbar's options come from the owner's screenshots:** see CAM toolbar.
- **Every menu and option screen is built from the owner's screenshots:** I ask for them (list below) and the owner
  supplies them, for the whole workflow from job to posted NC file.
- **Simulation is a full mode of the workflow,** not just a playback of lines: see Simulation mode.

## What was found

- **HSMWorks 2018 R3** (12.3.0) with its manual; the operations are listed under CAM toolbar. Its libraries, posts and machine definitions are the installed ones, unchanged.
- **Default libraries:** 4,417 tools (3,302 of them drills; the rest flat, ball and bull-nose mills, spot and centre
  drills, taps, radius, chamfer, face mills, countersinks, probes, 11 turning tools) and 254 holders in three holder
  libraries.
- **Personal tools:** the owner's `Milling.hsmlib` and `Turning.hsmlib` (outside the repository), plus 15 tools that are
  only in saved parts. 19 parts hold 98 saved operations (most: turning profile 41, drill 17, turning face 10, profile
  groove 8, 2D contour 7, 3D adaptive 6, 2D adaptive 5), readable as XML.

## The machines

CAM is for all the owner's machines, not the lathe alone: milling and routing on table-top and larger machines, and
turning. Each machine is its own profile (type, work area, controller and firmware, toolheads, post, output steps);
sizes, speeds, axes and codes come from the profile and nothing is fixed for one machine. The lathe firmware below
concerns the lathe only.

**Requirement:** CAM has to fit any CNC machine, not only those listed here. A new machine is added as a profile with
its own output script (post and output steps), without changing the app.

### Router (in use)

300 x 400 x 90 mm work area, 24000 rpm water-cooled spindle, Arduino with GRBL.

- The post has to expand drilling cycles into plain moves and compute cutter compensation itself (stock GRBL 1.1 has
  neither), and handle tool changes by hand (a pause, or one file per tool) with a way to set tool length again.
- 90 mm of Z has to hold stock, fixture, tool stick-out and clearance: jobs are checked against it.

### Lathe (being rebuilt)

Tabletop, material up to about 300 x 100 mm. New 750 W, 3000 rpm motor (old: 600 W DC without outside control). Two
encoders: one pulse per revolution and many pulses per revolution. The cross-slide axis is being rebuilt (backlash,
speed) with parts to be made on machines at work.

- A pulley step-up is possible (about 4500 to 6000 rpm), not decided. Pulley ratio and maximum speed are machine
  settings, never fixed in code, and are shown for checking with each job.
- The new motor's speed will be set by software: the post writes `S`, `M3`/`M4` and `M5`. The firmware copy gives PWM
  on Mega pin 7 (its selected pin map); `$30`/`$31` set the speed range (copy's default maximum: 1000). With no `G96`,
  constant surface speed can be approximated by changing `S` between passes (a change stops motion briefly, so not
  inside a cut); threading keeps one speed.
- Axes as standard on lathes: **Z** along the spindle, **X** the cross slide, positive away from the work. No Y.
- The firmware copy on this PC (GRBL 1.1g "L-Mega" lathe fork; which build is flashed is to be confirmed):
  - threads with `G33`, using the encoders (`$40` = pulses per revolution; hard limits must be on);
  - has no constant surface speed (`G96`/`G97`), no feed per revolution (`G95`), no threading or drilling cycles
    (`G76`, `G8x`), no tool-nose compensation, no `M6` and no diameter mode (`G7`).
- So the post writes every threading pass itself, turns feed per revolution into mm/min at the chosen speed, applies
  nose-radius compensation in the toolpath, and writes X as a radius, as the current post does.
- The fork's author notes wrong speed readings above 1500 rpm on their own lathe: to be tested with the new motor.

## CAM toolbar

From the owner's screenshots (2026-12-04). Same groups, names and order, each a button with a drop-down, drawn in the
app's compact style with icons of our own.

| Button | Menu, in order (a rule marks a separator) | Phase |
|---|---|---|
| Drilling | Drill Wizard, Drill; rule; Manual NC, Probe | Drill 3; the rest 6 |
| 2D Milling | Face, 2D Adaptive Clearing, 2D Pocket, 2D Contour, Slot, Thread, Circular, Bore, Trace, 2D Chamfer, Engrave | Face, Adaptive, Pocket, Contour 3; the rest 6 |
| 3D Milling | Adaptive Clearing, Pocket Clearing; rule; Horizontal, Contour, Parallel, Scallop, Pencil, Radial, Spiral, Morphed Spiral, Ramp, Project, Morph, Flow | 6 |
| Multi-Axis Milling | Flow, Swarf, Multi-Axis Contour | 6 |
| Turning | Turning Profile, Turning Profile Groove, Turning Face, Turning Single Groove, Turning Chamfer, Turning Part, Turning Thread, Turning Secondary Spindle Chuck, Turning Secondary Spindle Return | 5 |
| Job, Folder, Pattern | Stacked buttons | Job and Folder 2; Pattern 6 |
| Utilities, View | Drop-downs, contents not yet seen | |
| Orientation | Drop-down, contents not yet seen; the app's own view controls stay as they are | |

Left of Drilling (`Screenshot_20261204_184640.png`), in order: Generate Toolpath (large button); a stack of
Simulate, Stock Simulation, Post Process; a stack of Setup Sheet, Tool Library, Task Manager. Whether any of these
has a drop-down is not seen. The ribbon tab is named CAM and stands last, after the program's own tabs.

Secondary spindle chuck and return need a second spindle, multi-axis needs a fourth or fifth axis and Probe needs a
probe: neither machine below has the first two. An entry appears only once it works.

## Windows and workflow

| Part | As in HSMWorks |
|---|---|
| CAM toolbar | The toolbar of CAM mode: see CAM toolbar. Tool library, simulate, post and setup sheet are placed once the rest of the ribbon is seen |
| Operation manager | Tree of jobs, operations, folders, patterns and manual NC, in the left panel |
| Operation form | Left panel; tabs Tool, Geometry, Heights, Passes, Linking |
| Tool library | Window: library tree (open documents, all tools, my libraries, sample libraries), filter, table with the operations using each tool, preview below the tree; New mill tool, New mill holder, New turn tool, New library, Edit |
| Mill tool dialog | Tabs General, Cutter, Shaft, Holder, Holder geometry, Feed & speed |
| Turn tool dialog | Tabs General, Insert, Holder, Setup, Feed & speed |
| Holder dialog | Tabs Holder, Holder geometry |
| Machine configuration | Description, dimensions, capabilities, workpiece, spindle, linear and rotary axes, machining time, coolant, post, setup sheet, simulation |

The tool library and tool dialogs are real windows, which is an exception to the app's "no popups" rule. Colours stay
the app's dark theme unless the owner wants the Windows look.

## Simulation mode

Entered from the CAM toolbar for the selected operations, a job or everything; left with its own close button, as a
sketch is. While it is open the left panel shows the simulation's settings and readouts in place of the operation
tree, and the view shows the stock, the tool with its holder and toolhead, and the toolpath.

- **Player:** play, pause, step by move and by operation, back to start, to end, speed, a time line to drag, and the
  current move marked in the toolpath.
- **Stock:** material removed as the tool moves, coloured by operation or by tool; rest material and gouges shown by
  comparing the stock with the model; the stock of one job handed to the next.
- **Tool and machine:** tool shown solid, see-through or as a wire; holder and toolhead shown; collisions of shaft,
  holder and toolhead with stock, model and fixtures found and listed, with stop at the first one as an option.
- **Toolpath:** shown whole, up to the tool, or around it; rapids, leads and links told apart by colour.
- **Readouts:** position, feed, spindle speed, the operation and move in hand, machining time and distance per
  operation and in total, travel against the machine's limits.
- Turning is simulated on the turning stock (a revolved section), with the part spinning shown or still.

Which of these HSMWorks has, what each is called and where it sits is taken from the owner's screenshots of the
simulation screens and from the manual before it is built; an option that our simulation cannot do is left out, not
shown dead.

## Chucks and workholding

The owner has two chucks and wants a phantom (see-through) model of each, shown while programming toolpaths and used
in simulation.

- **Chuck library** beside the tool library: body, jaws, jaw count, inside or outside grip (reversed jaws), clamping
  range, maximum speed, mounting face on the spindle nose. Shape drawn from entered dimensions with live preview, or
  taken from a part modelled in the app or imported.
- **In the job:** pick the chuck and how the stock sits in it (grip length, stick-out). The jaws close to the stock
  diameter, and the work zero and stick-out are shown against them.
- **Toolpaths:** chuck and jaws are a keep-out region with a set clearance; a path that enters it is refused or
  trimmed and reported.
- **Simulation:** checked against the cutter, shank, holder and tool post, on cutting and rapid moves. A turning chuck
  is checked as the full ring its jaws sweep, not as the jaws at one angle. The job's speed is checked against the
  chuck's maximum and the machine's.
- **Router:** vices, clamps and spoilboard are fixtures handled the same way, if wanted.

## Screenshots asked of the owner

One picture per screen; for a form with tabs, one per tab, with the lists opened where a choice has several values.

1. Received: the Drilling, 2D, 3D, multi-axis and turning menus. Also received: the ribbon left of Drilling.
   Still needed: the Utilities, View and Orientation menus opened.
2. The operation manager with a job and some operations, and its right-click menus: on the job, on an operation, on
   a folder, on empty space.
3. The job form: every tab (machine and work coordinates, stock, post).
4. The operation forms used first, every tab of each (Tool, Geometry, Heights, Passes, Linking): face, 2D contour,
   2D pocket, 2D adaptive, drill; then turning face, profile, groove and thread.
5. The tool library window, and the dialogs for a mill tool, a turning tool and a holder (every tab).
6. The machine configuration (every page).
7. Simulation: the player, every tab of its form, the stock and collision settings, and a simulation under way.
8. Post process, the setup sheet and the NC editor.

Asked for in this order as the phases reach them; 1 and 7 first, since the toolbar and the simulation mode are
decided now.

## Option screens received

docs/CAM_OPTIONS.md lists every operation form: tabs, sections and options in order. Drill Wizard, Drill, Manual NC,
Probe, Face, 2D Adaptive Clearing and 2D Pocket are from the owner's screens (2026-12-04); the other operations are
from the installed manual's pages and its pictures of each tab. What is still missing is listed at its end.

## Tool library

- One local store of tools, holders and libraries, independent of any project; each project also keeps its own copy of
  the tools it uses, so opening an old job never changes them.
- **Live preview:** every tool and holder is drawn from its own numbers and redrawn as each value is typed, with the
  dimension being edited highlighted. The same shape is used in the library table, the 3D view, collision checks and
  stock simulation, so what is drawn is what is simulated.
- New, edit, duplicate, delete, move between libraries, renumber, remove unused, search and filter, sorting, custom
  (sketched) form tools, feeds and speeds with the linked values (surface speed and spindle speed, feed per tooth and
  feed).
- **Import:** `.hsmlib` libraries from the owner's installation, and the tools inside the three CAM parts, collected
  into a "My tools" library. Later also export.
- The default libraries and holder data belong to Autodesk and the holder makers. They are imported into the local data
  folder only: never into the repository or the installers.
- Sizes keep full precision (0.0001 mm or finer).

## Virtual toolheads (our reading, to be confirmed)

Not an HSMWorks window, so it needs the owner's description. Proposed model:

    Machine -> toolheads -> tool positions (T numbers) -> tool assembly (cutter or insert, shaft, holder)

- A **toolhead** is what is mounted on the machine: spindle or router, milling attachment on the lathe, lathe tool
  post, laser, pen. Each has its own speed or power range, offsets from the machine zero, work envelope, post and 3D
  shape.
- A job picks a machine and toolhead; only tools that fit it are offered, and speeds, feeds and travel are checked.
- The toolhead with its tool is shown in simulation and checked for collisions.

## Posts and output scripts

The owner's turning post is `mach4 turning.cps` followed by their own script, `GCode_correction`: the post writes X
as a diameter and the lathe takes a radius, so the script halves every X word and removes blank lines.

- **Post selection** per machine and job: the owner's `.cps` posts, loaded from this PC, or posts of our own. Running
  `.cps` needs our own runtime for the part of Autodesk's post engine they use; to be proven with `mach4 turning.cps`
  first, otherwise we write posts of our own. Autodesk's posts are not published with the app.
- **Export plugins** (asked by the owner): our own posts are optional plugins, one file per machine and controller,
  kept in the local data folder, chosen at export and editable. A plugin gets the toolpath, not finished G-code, so it
  writes radius X, mm/min feeds and `G33` passes itself. First one: the owner's lathe.
- **Requirement from the owner:** X0 is the spindle (chuck) centre line, so X is the distance from that axis. Z0 is
  set in the job and shown in the view and simulation. No post for Jarvis Studio is needed before the lathe works
  again, and no interim `.cps` is wanted.
- **Output steps** after the post, listed per machine, each on or off, in order, with the output shown before and after:
  - built in: X as radius or diameter. Unlike the script it leaves comments alone and does not round to six digits;
  - the owner's own scripts (`input output` arguments, as `GCode_correction` takes them), added from this PC and run
    as they are. A shell script like this one needs a shell, which Windows does not have by itself.
- **Firmware check** before saving: codes the machine's controller does not take are listed. The mach4 post writes
  `G98`/`G99`, `G50` and `G28 U0 W0`, which the lathe firmware copy does not accept; feed per revolution has to be
  converted to mm/min, not just have its mode code removed.

## Phases

Each phase ends with something usable, and every function is also a tool Jarvis can call.

0. **Specification:** digest of the manual in our own words (`docs/CAM_REFERENCE.md`) with an option checklist per
   operation; screenshots of the owner's screens. Trial of one post. Check that picked faces and edges survive model
   edits.
1. **Tool library:** library window, mill, turn and holder dialogs with live preview, import.
2. **Machines, toolheads, jobs:** machine configuration, stock, work coordinates, operation manager.
3. **2.5D and drilling:** face, 2D contour, 2D pocket, drill; then 2D adaptive. Router post.
4. **Simulation mode:** player, stock removal with rest material and gouges, holder and toolhead collisions,
   readouts; first for milling (see Simulation mode).
5. **Turning:** face, profile, groove, profile groove, part, thread (G33). Lathe post. Turning in simulation mode.
6. **The rest of 2D, 3D, multi-axis,** setup sheets, NC editor, templates, patterns.

Proposed order: the router first (phases 3 and 4), since it works today; turning (phase 5) follows the lathe rebuild.
The turning tool dialogs still come in phase 1.

## What will differ

- Toolpaths will not be identical: HSMWorks' engine is closed. We write our own or use open-source libraries, to be
  evaluated (for example Clipper2 for offsets, FreeCAD's adaptive clearing, OpenCAMLib for 3D).
- Adaptive clearing, 3D finishing and multi-axis are the hardest parts and carry the most risk.

## How it is checked

- The three CAM parts are regenerated in HSMWorks to give reference toolpaths and NC files; ours are compared for
  depths, stepovers, entry moves, feeds and codes, not line for line.
- No output goes to a machine untested: simulation, travel limits, then an air cut.

## Open questions

1. Router: does GRBL set the spindle speed or is it set by hand at the inverter? Collet size (ER11, ER16, ER20)? Length
   probe or touch plate? Which post and which sender program?
2. Lathe: what drives the new motor (servo drive, speed controller; PWM, 0-10 V or step/direction)? Pulses per
   revolution of the fine encoder? Gear or pulley ratio? Keeping the L-Mega firmware? How are tools held and changed?
3. Virtual toolheads: is the model above what is meant?
4. Personal tools: found (`Milling.hsmlib`: 11 mills; `Turning.hsmlib`: 12 turning tools). Open: duplicate tool numbers,
   insert names that do not match their shapes, real turning feeds and speeds.
5. CAM toolbar: the part left of Drilling, and the Utilities and View menus. Entries your machines cannot run
   (multi-axis, secondary spindle, probe): build them later anyway, or leave them out?
6. Lathe firmware (settled: planned, not now). When taken up, start from the newest public
   `MetalWorkerTools/grbl-L-Mega` (changes to 2026-05-13; a local copy compiles, not flashed; `G33`, no
   `G95`/`G96`/`G76`); the owner helped develop its threading and has a 2019 local build. Alternatives if that is not
   enough: grblHAL on a 32-bit board or LinuxCNC. A separate project from CAM; the post writes for whichever the
   machine's profile names.
7. Laser and 3D printing: part of this CAM, later, or not at all?
