# CAM plan (draft 3, 2026-12-04)

Planning only: nothing here is built yet. It changes as the open questions at the end are answered.

## Goal

CAM that works the way HSMWorks 2018 R3 does on the owner's Windows machine: the same workflow, window layout,
operations, options and tool library, for milling and turning.

## Decided by the owner (2026-12-04)

- **The menus the app has now stay exactly as they are:** the Part, Assembly and sketch toolbars and their groups do
  not change.
- **CAM is a mode of its own,** next to Part and Assembly in the mode switch. Its toolbar holds the CAM options and
  nothing of CAM is put on the other modes' toolbars.
- **The CAM toolbar's options come from the owner's screenshot.** The screenshot named in the request did not arrive
  with it, so the list is still the one from the manual (see Windows and workflow) until it does.
- **Every menu and option screen is built from the owner's screenshots:** I ask for them (list below) and the owner
  supplies them, for the whole workflow from job to posted NC file.
- **Simulation is a full mode of the workflow,** not just a playback of lines: see Simulation mode.

## What was found

- **HSMWorks 2018 R3** (12.3.0) with its manual: 35 operations (2 drilling, 9 2D, 13 3D, 3 multi-axis, 8 turning)
  and manual NC. Its libraries, posts and machine definitions are the installed ones, unchanged.
- **Default libraries:** 4,417 tools (3,302 of them drills; the rest flat, ball and bull-nose mills, spot and centre
  drills, taps, radius, chamfer, face mills, countersinks, probes, 11 turning tools) and 254 holders in three holder
  libraries.
- **No separate personal library file** was found, on the VM or on this PC. The owner's tools that were found are
  stored inside part files: three parts hold HSMWorks jobs, readable as XML with every tool and operation setting.
- **Operations seen in use:** 2D adaptive, 2D pocket, drill, turning profile groove (saved jobs); 2D contour,
  turning face, groove and profile (NC files).
- **Machines suggested by the files:** a gantry router (posts for MPCNC, Marlin and GRBL), a mini lathe with a GRBL
  fork that has spindle-synchronised threading (G33), a milling conversion, and laser engraving. To be confirmed.

## Windows and workflow

| Part | As in HSMWorks |
|---|---|
| CAM toolbar | The toolbar of CAM mode, in the app's compact icon style. From the manual: job, tool library, drilling, 2D, 3D, multi-axis, turning, simulate, post, setup sheet; replaced by the owner's screenshot when it is in |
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

## Screenshots asked of the owner

One picture per screen; for a form with tabs, one per tab, with the lists opened where a choice has several values.

1. The CAM toolbar or ribbon as a whole, and each of its menus opened (job, drilling, 2D, 3D, multi-axis, turning,
   simulate, post, setup sheet, tool library and any others).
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

## Posts

The owner's posts are JavaScript (`.cps`) written for Autodesk's post engine. Proposal: our own runtime for the part
of that engine these posts use, loading the posts from this PC. To be proven with one post before we rely on it;
otherwise we write posts of our own. Autodesk's posts are not published with the app.

Check before any use on the machine: the mini-lathe post writes `G19` where a lathe normally uses `G18`, has the tool
change commented out and has G28 turned off.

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

Order of 3 to 5 follows whichever machine the owner uses most.

## What will differ

- Toolpaths will not be identical: HSMWorks' engine is closed. We write our own or use open-source libraries, to be
  evaluated (for example Clipper2 for offsets, FreeCAD's adaptive clearing, OpenCAMLib for 3D).
- Adaptive clearing, 3D finishing and multi-axis are the hardest parts and carry the most risk.

## How it is checked

- The three CAM parts are regenerated in HSMWorks to give reference toolpaths and NC files; ours are compared for
  depths, stepovers, entry moves, feeds and codes, not line for line.
- No output goes to a machine untested: simulation, travel limits, then an air cut.

## Open questions

1. Machines: which exist today, with controller, travels, spindle range, and which post for each?
2. Virtual toolheads: is the model above what is meant?
3. Personal toolbox: where is it shown in HSMWorks (library name)? Or is it something else, such as a physical set of
   tools to enter, or SolidWorks Toolbox (the screw and bearing library)?
4. CAM toolbar: answered on 2026-12-04 (a CAM mode with its own toolbar; the other toolbars unchanged). Open: the
   screenshot of the options, which did not arrive.
5. Machine first: router or lathe?
6. Laser and 3D printing: part of this CAM, later, or not at all?
