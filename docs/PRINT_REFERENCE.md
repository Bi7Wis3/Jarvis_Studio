# Print workspace: slicer and API reference

The Print workspace slices the project's parts for FDM printing through PrusaSlicer, run headless on this computer.
Nothing leaves the machine: the result is a g-code file in the exports folder and a layer preview. A printer running
Marlin can be connected over the local network (see Printer link) to control it and stream that file to it.

## PrusaSlicer command line (2.9.2)

Source: `prusa-slicer --help` and `prusa-slicer --help-fff` of the installed program, and trying it out.

- Finding it: `JARVIS_PRUSA_SLICER` (a path), else `prusa-slicer` or `PrusaSlicer` on `PATH`
  (`prusa-slicer-console.exe` on Windows), else `~/.cache/jarvis-print/prusa-slicer`. Install on Ubuntu with
  `sudo apt install prusa-slicer`. It has no `--version`; the first line of `--help` names the version
  (`PrusaSlicer-2.9.2+UNKNOWN ...`).
- Profiles are flat `.ini` files given with `--load file.ini`, once per file, later files over earlier ones. We load
  printer, then process, then filament. `--datadir` and `--printer-profile` are not used (they read PrusaSlicer's own
  settings folder).
- Every config key is also an option: `--layer-height 0.3` is `layer_height = 0.3`. Options on the command line win
  over loaded files. A yes/no key is set with `--key` and cleared with `--no-key`.
- `--export-gcode` (`-g`) slices and writes g-code; `--output` (`-o`) names the file.
- Several model files on one command line are **not** one plate: each is sliced alone into the same output, so only
  the last survives. `--merge` (`-m`) should arrange them into one plate but crashes (segfault) in 2.9.2. So the plate
  goes in as **one 3MF**: one object per part, one build item per copy, each with the transform that puts it where the
  plate has it (see "The plate" below for the recipe and the evidence). We pass `--dont-arrange` and neither
  `--center` nor `--duplicate`, both of which move the items.
- Progress is written to stdout as `NN => text` (`10 => Processing triangulated mesh` ... `90 => Exporting G-code`).
- Failures: some exit non-zero with `[time] [thread] [error] text` lines on stderr; others (all parts off the bed,
  layer height over the nozzle) exit 0, write no file and say why on stdout. Both are turned into plain errors.

### Config keys we read or set

| Key | Option | Kind | Used for |
| --- | --- | --- | --- |
| `bed_shape` | `--bed-shape` | printer | Corner points `0x0,400x0,400x400,0x400`; bed size and middle |
| `max_print_height` | `--max-print-height` | printer | Bed height Z |
| `nozzle_diameter` | `--nozzle-diameter` | printer | Shown; one value per extruder, first used |
| `layer_height` | `--layer-height` | process | Shown; override `layerHeight` |
| `first_layer_height` | `--first-layer-height` | process | Shown (mm, or % of the layer height) |
| `fill_density` | `--fill-density` | process | Shown; override `infill` (`20%`) |
| `support_material` | `--support-material` / `--no-support-material` | process | Shown; override `supports` |
| `support_material_auto` | `--support-material-auto` | process | Set with supports on (supports wherever overhangs need them) |
| `brim_width` | `--brim-width` | process | Shown; override `brim` (mm, 0 none) |
| `filament_type` | `--filament-type` | filament | Shown |
| `temperature` | `--temperature` | filament | Shown (nozzle, after the first layer) |
| `bed_temperature` | `--bed-temperature` | filament | Shown (after the first layer) |
| `filament_diameter` | `--filament-diameter` | filament | Shown |
| `binary_gcode` | `--no-binary-gcode` | printer | Always off: the preview reads text g-code |

Keys a profile leaves out take PrusaSlicer's defaults (`bed_shape` 200 x 200, `max_print_height` 200,
`layer_height` 0.3, `first_layer_height` 0.35, `fill_density` 20%, `temperature` 200, `bed_temperature` 0).

### The g-code it writes

`;LAYER_CHANGE`, `;Z:0.4`, `;HEIGHT:0.2` start each layer; `;TYPE:` names the feature (External perimeter,
Perimeter, Overhang perimeter, Internal infill, Solid infill, Top solid infill, Bridge infill, Gap fill, Skirt/Brim,
Support material, Support material interface, Wipe tower, Custom); `;WIDTH:0.45` the extrusion width. Extrusion is
relative (`M83`) with `G92 E0` at layer changes. Totals at the end: `; filament used [mm] = ...`,
`; filament used [g] = ...`, `; filament cost = ...`, `; estimated printing time (normal mode) = 1h 2m 3s`.

## The plate

Every copy on the plate has its own place, kept in the job: `PlateItem { partId, copies, instances?: PlateInstance[] }`
with `PlateInstance { x, y, rotation, lift? }`:

- `x`, `y`: the middle of the copy's footprint (the box around it seen from above) on the bed, printer coordinates, mm.
- `rotation`: a unit quaternion `[x, y, z, w]` turning the part from its own frame. The own frame is the design frame
  turned Z up (the app's Y up is the printer's Z up, the app's front +Z is the bed's front -Y), as STL export with
  `ownFrame` writes it. A quaternion composes any number of turns without gimbal trouble; the panel shows it as three
  angles in degrees, turned about the bed's fixed X, then Y, then Z (`quatFromAngles`, `quatToAngles`).
- `lift`: height of the copy's lowest point above the bed, mm, 0 or absent standing on it. Z is never stored
  otherwise: after any turn the copy drops onto the bed (`placementOf`: shift = `(x - mid x, y - mid y, lift - min z)`
  of the turned mesh's extent).

Copies without a place (old jobs `{ partId, copies }`, the assistant's, a part just ticked, copies added) get one
when the plate is next used (`placePlate`): when nothing on the plate is placed yet, all are arranged together;
otherwise each goes beside the others (`freeSpot`: next to a placed copy, `gap` apart, nearest the bed's middle,
turned as the part's last copy). `GET /api/print` answers the job placed without saving it; `PUT /api/print/job`
saves it placed. Arrange (`arrangePlate`, `arrangeFootprints`) places every copy afresh, turns and lifts kept:
largest footprint first, in rows of a block about as wide as deep (the bed's full width when that does not fit),
the block centred on the bed, `gap` (default 6 mm) between neighbours. It refuses plainly a copy larger than the bed
or a plate that does not fit.

Checks (`checkPlate`): a copy whose footprint box reaches past the bed (`bed_shape`) is outside; one whose top
(lift plus turned height) is over `max_print_height` is too tall; two whose footprint outlines (convex hulls of the
turned mesh, not just the boxes) overlap are overlapping. Slicing refuses the first two in plain words, and a lifted
copy when supports are off; overlaps are a warning in the result.

### The placement recipe

Found by slicing a 20 mm test cube in a 3MF with PrusaSlicer 2.9.2 and reading the first layer's extents from the
g-code (non-skirt extrusion, path centres; the Tronxy profiles: first layer width 0.5 mm, elephant foot compensation
0.15 mm):

| Run | Items | First layer X | First layer Y | Result |
| --- | --- | --- | --- | --- |
| no flags | cube at (100, 100), cube turned 45° at (250, 300) | 90.40 .. 263.58 | 90.40 .. 313.58 | kept: 100 +- 9.6 and 250 + 13.58 (14.14 less the inset on a corner) |
| `--dont-arrange` | same | 90.40 .. 263.58 | 90.40 .. 313.58 | kept, the same |
| `--dont-arrange --center 200,200` | same | 113.33 .. 286.50 | 88.33 .. 311.50 | moved: the whole plate re-centred |
| `--duplicate 1 --center 200,200` | same | 172.64 .. 227.20 | 186.42 .. 213.58 | re-arranged by the slicer |
| no flags | mesh off its origin by (50, 7, 30), item at (100, 100, -20) | 140.40 .. 159.60 | 97.40 .. 116.60 | vertices and transform both honoured |
| no flags | mesh offset (50, 0, 0), item turned 90° about Z at (200, 200) | 190.40 .. 209.60 | 240.40 .. 259.60 | the 3MF order: `m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32` with row vectors, p' = p M (`threeMfTransform`) |
| no flags | cube lifted 5 mm | standing on the bed | | dropped: "ensure on bed" is on by default |
| `--no-ensure-on-bed` | cube lifted 5 mm | none | | refused: "There is an object with no extrusions in the first layer" |
| `--no-ensure-on-bed --support-material --support-material-auto` | cube lifted 5 mm | on supports, top at 25.04 | | prints |

So: one 3MF, mesh vertices as exported (own frame, Z up), each build item with `threeMfTransform(placementOf(...))`,
and `--dont-arrange` (no `--center`, no `--duplicate`); `--no-ensure-on-bed` only when a copy is lifted, which then
needs supports (the server refuses a lifted copy without them). The integration test in `printJobs.test.ts` slices
two cubes, at (100, 120) and turned 45° at (250, 300), and checks each first layer's extent (paths widened by half
their width) within 0.5 mm of the placed footprint; and a wedge laid on its slope, checking the print's height
(9.49 mm, the far edge off the slope) and that the first layer is the slope (31.62 x 20 mm).

## Core (`@jarvis/core/print`)

- `PrintJob { printer, process, filament: string; plate: PlateItem[]; overrides: PrintOverrides }`, saved in the
  project as `project.printJob` (optional; absent in old projects). `PlateItem { partId, copies, instances? }`
  (see "The plate"; `plate.ts`: `PlateInstance`, `quatFromAngles`, `quatToAngles`, `turnOnBed`, `layOnFace`,
  `turnedExtent`, `footprintHull`, `placementOf`, `placedBox`, `threeMfTransform`, `checkPlate`, `arrangeFootprints`,
  `freeSpot`, `placePlate`, `arrangePlate`).
  `PrintOverrides { layerHeight?, infill? (percent), supports?, brim? (mm, 0 none), more?: Record<key, value> }`
  (`more`: any other print or filament setting, see `docs/PRINT_OPTIONS.md`). `newPrintJob()`, `printJobProblem(job)`.
- Every setting of the slicer: `parseSlicerHelp`, `buildCatalogue` (`slicerHelp.ts`); `PRINT_LAYOUT`, `LEFT_OUT`,
  `resolveLayout`, `optionValueProblem`, `overrideProblem` (`options.ts`). See `docs/PRINT_OPTIONS.md`.
- `PrintProfile` = `PrinterProfile { kind: 'printer', name, bed: [x, y, z], bedOrigin: [x, y], nozzle }` |
  `ProcessProfile { kind: 'process', name, layerHeight, firstLayerHeight, infill, supports, brim }` |
  `FilamentProfile { kind: 'filament', name, type, nozzleTemperature, bedTemperature, diameter }`.
  `PROFILE_KINDS`, `profileSummary(kind, name, values)`.
- `SliceResult { file, printTime (s), filamentMm, filamentG, filamentCost, layerCount, warnings: string[], at (ms) }`.
- `parseIni(text) -> IniFile`, `formatIni(file)`, `iniValues(file)`, `withIniValues(file, values)`,
  `withoutIniKeys(file, keys)`: lines, comments and unknown keys kept in order.
- `parseGcode(text) -> { layers: GcodeLayer[], printTime, filamentMm, filamentG, filamentCost, layerCount }` with
  `GcodeLayer { z, height, paths: { type, width, points: [x, y, x, y, ...] }[] }`: only moves laying plastic
  (retractions, the push back after them, travel and wipes left out; absolute or relative E, `G92`, `G90`/`G91`,
  arcs `G2`/`G3` sampled every 0.5 mm). Without `;LAYER_CHANGE` marks, layers come from Z.
- `packLayers(layers) -> Uint8Array`, `readPackedLayers(bytes) -> PackedLayers` (typed-array views, no copy),
  `unpackLayers(bytes | packed) -> GcodeLayer[]`. `PackedLayers { types: string[]; z, height: Float32Array (per
  layer); layerPaths: Uint32Array (first path of each layer, plus the path count); pathType: Uint8Array (index into
  types); pathWidth: Float32Array; pathPoints: Uint32Array (first point of each path, plus the point count);
  points: Float32Array (x, y) }`. Path `p` of layer `i` is `layerPaths[i] <= p < layerPaths[i + 1]`; its points are
  `points[2 * pathPoints[p] .. 2 * pathPoints[p + 1])`.

## HTTP API (`/api/print`)

Errors answer status 400 with `{ error: string }` in plain words (404 where noted).

| Route | Request | Answer |
| --- | --- | --- |
| `GET /api/print` | | `{ slicer: { id, name, path, version, source } \| null, slicerProblem: string \| null, install: string, profiles: { printer: PrintProfile[], process: [...], filament: [...] }, job: PrintJob, result: SliceResult \| null, progress: SliceProgress \| null }`; `job` with every copy placed (not saved) |
| `PUT /api/print/job` | `{ printer?, process?, filament?, plate?: PlateItem[], overrides?: { layerHeight?, infill?, supports?, brim?, more?: { key: value \| null } } }`; keys left out stay, an override set to `null` goes back to the profile's value; `plate` replaces the whole plate, copies without instances are placed | `{ job }` (every copy placed) |
| `POST /api/print/arrange` | `{ gap? }` (mm, default 6) | `{ job }` with every copy arranged afresh (saved, one step of Undo); 400 when they do not fit |
| `GET /api/print/options` | | every setting of the installed slicer and the editor's layout (`docs/PRINT_OPTIONS.md`) |
| `GET /api/print/profiles/:kind/:name` | kind `printer`, `process` or `filament`; name URL-encoded | `{ profile: PrintProfile, values: Record<string, string> }` (every key of the file) |
| `PUT /api/print/profiles/:kind/:name` | `{ values: Record<string, string \| number \| boolean> }`; makes the profile if there is none of that name, else changes only these keys | `{ profile, values, profiles }` |
| `POST /api/print/profiles/:kind/:name/rename` | `{ to }` | `{ name, profiles, job }` (the open project's job follows the new name) |
| `POST /api/print/profiles/:kind/:name/duplicate` | `{ to? }` (default `<name> copy`, `<name> copy 2`, ...) | `{ name, profiles }` |
| `DELETE /api/print/profiles/:kind/:name` | | `{ profiles }` |
| `POST /api/print/slice` | | `SliceResult`, when the slice is done |
| `GET /api/print/progress` | poll while slicing | `{ percent, text, startedAt }`, or `{}` when idle |
| `POST /api/print/cancel` | | `{ cancelled: boolean }` (the slice request then fails with "Slicing was cancelled") |
| `GET /api/print/layers` | | the packed layers of the open project's last slice (`application/octet-stream`; read with `readPackedLayers`); 404 before any slice |
| `GET /api/print/gcode/:file` | `file` from `SliceResult.file` | the g-code as a download; 404 if there is none |

Profiles live on this computer, apart from projects, in `projects/.studio/print/<kind>/<name>.ini`
(`JARVIS_PRINT_PROFILES` overrides the folder). The studio's own profiles (`apps/server/src/print/defaults/`) are
copied in the first time; one deleted or changed later stays so. Names are file names: no `/`, `\`, leading dot or
empty names.

Slicing refuses plainly when the slicer is not found (with the install command), a profile is not chosen or missing,
the plate is empty, a part is no longer in the project or has no solid, a copy reaches past the bed or is taller than
the printer, or a copy is lifted with supports off. Each copy prints where the plate puts it (see "The plate"). One
slice runs at a time. The g-code goes
to the folder set in Options > Printing (else the exports folder) as `<project>-<yyyymmdd-hhmmss>.gcode`; the last result of each project is kept in memory until
the server restarts.

Assistant tools: `print_job` (get, or set any of printer, process, filament, plate, overrides; `arrange: true`
arranges the plate; plate items may give `instances`, else they are placed) and `print_slice`.

## The plate in the web app

In Print the design scene (parts, sketches, reference geometry, handles, the ground grid) is not drawn; the view shows
the plate (`apps/web/src/print/PlateView.tsx`): the bed as a dark surface with a 10 mm grid (bolder every 50 mm,
counted from the bed's origin), its outline, the origin's coordinates and the far corner's, red X and green Y arrows
from the origin, and the build volume as a faint box. The plate is drawn in bed coordinates inside one group whose
matrix (`bedMatrix`) turns them into the view as the layer preview does (`gcodeToScene`: bed middle at the view's
origin, bed Z up, bed +Y away from the front), so the sliced layers land where the copies stood. Each copy is its
part's kernel mesh turned Z up, in the part's colour; red when outside the bed or too tall, amber when overlapping.

Clicking a copy selects it (in step with the panel's list); clicking empty space lets go. The selected copy shows a
move grip above it and a turning ring on the bed around it with a grip; dragging the copy itself, the move grip or the
ring shows a see-through ghost and saves on release (one step of Undo; Esc cancels). Moves snap to 1 mm, turns to 15°;
Shift takes 10 mm / 90° steps; Alt (as the app's other drags) or Ctrl drags free. Lay on face waits for a click on a
face of the selected copy and turns it to lie on that face (the face's normal, area-weighted over its triangles, to
-Z). After a slice, Show layers draws the toolpaths and hides the copies; Show plate brings them back. Fit and the
standard views frame the bed (as high as what stands on it) while Print is open.

The panel's Plate section lists the parts (tick, copies), the copies on the plate ("Block 1", "Block 2", ...), the
selected copy's X, Y, lift (mm) and rotation X, Y, Z (degrees) as typed numbers, Turn 90° about X / Y / Z, Lay on face,
Reset rotation, Centre on bed, Remove from plate, then Arrange (with its gap), Add copy and the status line. Slice is
off, with the reason under it, while a copy is outside the bed or too tall.

## Setup (Options > Printing)

The printers as whole machines, in the Options page (`apps/web/src/optionsPrinting.tsx`). The settings are the
`printing` category of the studio's settings (`packages/core/src/settings.ts`):

| Setting | Meaning |
| --- | --- |
| `slicerPath` | the slicer program; `''` finds it |
| `outputFolder` | where g-code is written; `''` is the studio's exports folder |
| `defaultPrinter` | printer profile a new print starts on; `''` (or a name no longer there) is the first |
| `printers[name]` | `{ process, filament, connection }`: the print settings and filament a new print on that printer starts with (`''`: a Standard / PLA one, else the first) and the saved connection id the printer panel offers for it. Addresses stay in the connection store, never in the settings file. An entry that sets nothing is dropped; a patch that sends `printers` replaces the whole map |

- Finding the slicer (`locatePrusaSlicer`): the path set here, else `JARVIS_PRUSA_SLICER`, else `prusa-slicer` /
  `PrusaSlicer` on PATH, else `~/.cache/jarvis-print/prusa-slicer`. A set path (setting or environment) that is not an
  executable file is reported plainly ("... does not exist", "... is not a program that can be run") and nothing else
  is tried. Check runs the given file only, with `--help`, no shell, 10 s at most, and reads the version from the
  first line of its help.
- New job: `defaultPrinter`, that printer's defaults where those profiles exist. Changing the printer of a job whose
  print settings or filament are still what the last printer starts with switches them to what the new printer starts
  with; one chosen by hand stays. Done on the server (`PrintJobs.checked`), so the assistant's changes follow it too.
- G-code goes to `outputFolder` when set (made if missing; refused plainly when it is a file or cannot be written).
  `gcodePath` finds a file where its slice wrote it, else in the folder now set, else in the exports folder, so the
  download route and the printer's `print` command work after the folder changes.
- A printer or profile renamed or deleted: the server updates `defaultPrinter` and `printers` in the same request; a
  connection removed is cleared from every printer. The Options page's working copy follows the same change.
- New printer from facts (`packages/core/src/print/printerTemplate.ts`): bed shape from X / Y (origin front left, or
  centred on 0, 0), `max_print_height` Z, nozzle diameter, `gcode_flavor` (`marlin2`, `marlin`, `klipper`,
  `reprapfirmware`, `repetier`, `smoothie`), relative E. Start g-code: bed heats while homing (heated bed only), nozzle
  to 150, G90, M83, G28, Z5, wait for bed and nozzle, two prime lines 5 mm in from the front left edge, Z2. End:
  retract, lift 10 mm (within the height), park at the back left, heaters and fan off, M84. Without a heated bed no
  bed commands are written and `autoemit_temperature_commands` is 0, so the slicer adds none. Retraction: Bowden 5 mm
  at 40 mm/s with wipe, direct 0.8 mm at 35 mm/s with a 0.2 mm lift. Layer height 20 % to 75 % of the nozzle (at least
  0.04 mm). Machine limits for the time estimate only.

| Route | Request | Answer |
| --- | --- | --- |
| `GET /api/print/setup` | | `{ slicer: { id, name, path, version, source } \| null, slicerProblem, install, unpacked, profiles, connections, output: { folder, exportsFolder, problem }, printing }` |
| `POST /api/print/slicer/check` | `{ path }` | `{ found: { path, version } \| null, error? }` (nothing saved) |
| `POST /api/print/printers` | `{ name, bed: [x, y, z], origin: 'front-left' \| 'centre', nozzle, firmware, heatedBed, bowden }` | `{ name, profile, profiles }`; 400 for a name already there (any capitals) or facts that cannot be a printer |

`GET /api/print` also gives `slicer.source` (`setting`, `environment`, `path`, `unpacked`) and `slicerProblem`; the
rename and delete routes answer `printing` as it is after the change.

## Printer link

One Marlin FDM printer at a time, reached over TCP: a serial-to-network bridge passes raw Marlin serial traffic on a
host:port (no OctoPrint, no cloud). The server keeps the link (`apps/server/src/print/printer/`): `marlinLink.ts` the
socket and protocol, `printerService.ts` the state and controls, `connectionStore.ts` the saved addresses, `routes.ts`
the HTTP API and the assistant tool.

### Protocol as implemented

- Flow control: one command in flight; the next is written only after its `ok` (`ok` with temperatures, `ok N.. P.. B..`
  all count). Lines received while a command is in flight are handed back with it.
- Timeouts: 20 s for an `ok`; 15 min for commands that take long (`G4`, `G28`, `G29`, `G33`–`G35`, `M0`, `M1`, `M48`,
  `M109`, `M190`, `M191`, `M303`, `M400`, `M600`). Each `busy:` line (`echo:busy: processing`, `busy: heating`;
  Marlin's host keepalive) starts the wait again. A timeout closes the link with the error state ("The printer did not
  answer ... within N s"): Marlin hosts that tickle with `M105` instead risk a second command in flight.
- Numbering: printing starts with `N0 M110 N0*125`, then every streamed line is `N<n> <command>*<checksum>` (XOR of
  the bytes before `*`). Manual commands go unnumbered, between print lines; Marlin accepts both. The last 200
  numbered lines are kept.
- `Resend: n` / `rs N n` (after `Error:checksum mismatch` or `Error:Line Number is not Last Line Number+1`): from line n
  to the last written are written again, one per `ok` (Marlin follows `Resend` with an `ok`, the go-ahead). A line
  no longer kept closes the link with an error.
- Written at once, past the queue: `M112` (then the link closes; the printer halts and needs a reset), `M108` (ends a
  heating wait; cancel sends it when `M109`/`M190`/`M191` is in flight) and `M410`. `M108` and `M410` get an `ok` of
  their own, which is waited for (at most 20 s) before the next command, so the oks stay matched. With Marlin's
  `EMERGENCY_PARSER` (`Cap:EMERGENCY_PARSER:1`) they act at once; without it they wait their turn in Marlin's buffer.
- Unasked lines: temperature reports, `X: Y: Z: E:` position reports, `echo:` messages update the state and console.
  `Error:` lines with halted / kill() / stopped / thermal runaway / MINTEMP / MAXTEMP (or `!!`) put the link in error
  with "needs a reset" and close it. `start` after connecting means the board reset: the link closes with "The printer
  restarted" (line numbers and homing are lost). `//action:pause`, `resume`, `cancel` do what they say during a print;
  `//action:disconnect` closes the link. No reconnect is ever automatic.
- Connect: open the socket (5 s), wait until the printer has been quiet for 1 s (at most 5 s: a board that resets on
  connect says `start` and a greeting), `M115` (firmware line and `Cap:` lines), then `M155 S2` when
  `Cap:AUTOREPORT_TEMP:1`, else `M105` every 2 s (skipped while one is already waiting; during a print it goes between
  lines), then `M105` and `M114` once.
- Console: the last 200 lines, `{ direction: 'sent' | 'received' | 'note', text, at }`; `note` is the studio's own
  (connected, paused, the print is done ...). Streamed file lines, temperature polls and their oks, pure temperature
  reports and `busy:` lines during a print are left out (the state shows them).

### Commands per control

Commands refuse plainly when the printer is not connected. Jog, home, motors off, extrude and level also refuse while
a print is running (printing, paused or finishing); the rest are allowed during a print.

| Control | Marlin commands | Bounds |
| --- | --- | --- |
| Jog | `G91`, `G1 X10 F3000`, `G90`, then `M114` | axis x/y/z; distance -1000 to 1000 mm, not 0; feed above 0 to 30000 mm/min (default 3000, Z 600) |
| Home | `G28`, or `G28 X Y` for some axes; then `M114` | |
| Motors off | `M84` (homing is then unknown) | |
| Temperatures | `M104 S<t>` nozzle, `M140 S<t>` bed (0 = off) | nozzle 0 to 300 °C, bed 0 to 120 °C |
| Cool down | `M104 S0`, `M140 S0`, `M107` | |
| Fan | `M106 S<0..255>` (percent x 255 / 100, rounded), `M107` at 0 | 0 to 100 % |
| Extrude / retract | `M83`, `G1 E<length> F<feed>`, then `M82` only if the mode was known to be absolute (else it stays relative; the state's `extrusion` says which) | length -200 to 200 mm, not 0; feed above 0 to 6000 mm/min (default 300) |
| Speed | `M220 S<p>` | whole percent 10 to 500 |
| Flow | `M221 S<p>` | whole percent 50 to 200 |
| Baby-step Z | `M290 Z<mm>` (needs `BABYSTEPPING` in the firmware; otherwise Marlin answers "Unknown command") | -0.5 to 0.5 mm per call, not 0 |
| Level | `G28` first unless X, Y and Z are homed, `G29`, `M114` | refused when M115 says `Cap:AUTOLEVEL:0` |
| Console command | the line as typed (`M112` is the emergency stop; `M108`, `M410` are written at once) | one line, not empty; `M110` refused (numbering is the studio's) |
| Emergency stop | `M112` at once, the link closed | |
| Print | `N0 M110 N0`, then the file's lines numbered; at the end `M400` (state `finishing`) | a file name `PrintJobs.gcodePath` accepts, in the exports folder |
| Pause | after the line in flight: `M83`, `G91`, `G1 E-2 F1800`, `G1 Z5 F600`, then the file's modes (`G90`/`G91`, `M82`/`M83`) | |
| Resume | `M83`, `G91`, `G1 Z-5 F600`, `G1 E2 F1800`, then the file's modes | |
| Cancel | stop feeding, then `M104 S0`, `M140 S0`, `M107`, `M83`, `G91`, `G1 E-2 F1800`, `G1 Z10 F600`, `G90`, `M84 X Y E` | |

Streaming leaves out comments, blank lines and the file's own `M110`. It follows the file's `M82`/`M83` and
`G90`/`G91` so pause and resume leave the modes as the file had them; the retract and prime are sent after `M83` so
E moves relative whatever the file set (in Marlin 2, `G90` can also clear `M83`, so the file's E mode is sent again
afterwards). A file that never sets the E mode is taken to be in the mode last sent, else absolute (Marlin's start-up
mode). The pause and cancel sequences go before any command waiting. If the link drops during a print the state turns
to error ("..., at line n of m: the print is over"); there is no resume after reconnecting.

### Core (`@jarvis/core/print`, `printer.ts`)

- `PrinterConnection { id, name, host, port }`.
- `PrinterState { link: 'disconnected' | 'connecting' | 'connected' | 'error'; message: string | null; needsReset;
  connection: { id: string | null, name, host, port } | null; firmware: string | null; machine: string | null;
  firmwareFields: Record<string, string>; capabilities: Record<string, boolean>; position: { x, y, z, e } | null;
  nozzle, bed: PrinterTemperature { current: number | null, target: number | null }; fan, speed, flow: number | null
  (percent, as last set); babystep (mm since connecting); homed (X, Y and Z since connecting); extrusion: 'absolute'
  | 'relative' | null; print: PrinterPrint | null; console: PrinterConsoleLine[] }`.
- `PrinterPrint { file, line, lines, percent, startedAt, state: 'printing' | 'paused' | 'finishing', elapsed (ms,
  pauses left out) }`. `PrinterConsoleLine { direction: 'sent' | 'received' | 'note', text, at }`.
- `newPrinterState()`, `PRINTER_CONSOLE_LINES` (200).
- Parsing: `parseMarlinLine(line) -> MarlinReply` (`ok` with temperatures or null, `temperature`, `position`,
  `firmware { name, machine, fields }`, `capability { name, enabled }`, `resend { line }`, `error { message, fatal }`,
  `busy { reason }`, `start`, `action { action, text }`, `echo`, `other`); `parseTemperatures`, `parsePosition`,
  `parseFirmwareFields`.
- Sending: `gcodeChecksum(text)`, `numberedLine(n, command)`, `cleanGcodeLine(line)`, `gcodeLinesToStream(text)`,
  `gcodeCommand(line)` (`G1`, `M109`; leading zeros and numbering dropped), `gcodeParam(line, letter)`.

### HTTP API (`/api/print/printer`)

Errors answer 400 with `{ error: string }` in plain words. Command routes check their input, queue the commands and
answer `{ state: PrinterState }` at once; what the printer does after shows in the state (poll `GET` about once a
second).

| Route | Request | Answer |
| --- | --- | --- |
| `GET /api/print/printer` | | `{ state: PrinterState, connections: PrinterConnection[] }` |
| `GET /api/print/printer/console` | | `{ console: PrinterConsoleLine[] }` (also in the state) |
| `PUT /api/print/printer/connections` | `{ id?, name?, host, port }`; with `id` changes that one; `name` defaults to "Printer" | `{ connection, connections }` |
| `DELETE /api/print/printer/connections/:id` | | `{ connections }` |
| `POST /api/print/printer/connect` | `{ id }` (a saved one) or `{ host, port, name? }`; answers when connected or failed | `{ state, connections }` |
| `POST /api/print/printer/disconnect` | refused during a print | `{ state }` |
| `POST /api/print/printer/emergency-stop` | | `{ state }` (link error, `needsReset`) |
| `POST /api/print/printer/jog` | `{ axis: 'x' \| 'y' \| 'z', distance, feed? }` | `{ state }` |
| `POST /api/print/printer/home` | `{ axes?: ('x' \| 'y' \| 'z')[] }` (none or all three: `G28`) | `{ state }` |
| `POST /api/print/printer/motors-off` | | `{ state }` |
| `POST /api/print/printer/temperature` | `{ nozzle?, bed? }` (°C, 0 off; at least one) | `{ state }` |
| `POST /api/print/printer/cool-down` | | `{ state }` |
| `POST /api/print/printer/fan` | `{ percent }` | `{ state }` |
| `POST /api/print/printer/extrude` | `{ length, feed? }` (negative retracts) | `{ state }` |
| `POST /api/print/printer/speed` | `{ percent }` | `{ state }` |
| `POST /api/print/printer/flow` | `{ percent }` | `{ state }` |
| `POST /api/print/printer/babystep` | `{ z }` | `{ state }` |
| `POST /api/print/printer/level` | | `{ state }` |
| `POST /api/print/printer/command` | `{ line }` | `{ state }`; the answer shows in the console |
| `POST /api/print/printer/print` | `{ file }` (`SliceResult.file`) | `{ state }` |
| `POST /api/print/printer/pause` | | `{ state }`; `print.state` turns `paused` once the line in flight and the lift are done |
| `POST /api/print/printer/resume` | | `{ state }` |
| `POST /api/print/printer/cancel` | | `{ state }`; `print` turns null once the cancel sequence is sent |

Saved printers live in `projects/.studio/print/printers.json` (`JARVIS_PRINTERS_FILE` overrides it), apart from
projects, written readable by the owner only. Nothing is seeded. The host must be a plain hostname or IP address (no
scheme, port, path or spaces), the port a whole number from 1 to 65535. Addresses are private: the server never logs
them; only the panel's console shows the name connected to.

Assistant tool: `printer_status` (read only; not given to the part builders). The assistant cannot move, heat or
start a print.
