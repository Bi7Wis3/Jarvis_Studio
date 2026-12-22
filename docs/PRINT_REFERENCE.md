# Print workspace: slicer and API reference

The Print workspace slices the project's parts for FDM printing through PrusaSlicer, run headless on this computer.
Nothing leaves the machine and nothing is sent to a printer: the result is a g-code file in the exports folder and a
layer preview.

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
| `GET /api/print` | | `{ slicer: { id, name, path, version } \| null, install: string, profiles: { printer: PrintProfile[], process: [...], filament: [...] }, job: PrintJob, result: SliceResult \| null, progress: SliceProgress \| null }`; `job` with every copy placed (not saved) |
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
to the exports folder as `<project>-<yyyymmdd-hhmmss>.gcode`; the last result of each project is kept in memory until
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
