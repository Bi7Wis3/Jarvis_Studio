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
- `--center X,Y` puts the middle of the arranged parts at X, Y (we use the middle of the printer's `bed_shape`).
- Several model files on one command line are **not** one plate: each is sliced alone into the same output, so only
  the last survives. `--merge` (`-m`) should arrange them into one plate but crashes (segfault) in 2.9.2. So the plate
  goes in as **one 3MF** (one object per part, one build item per copy) and `--duplicate 1` makes it arrange the
  copies on the bed, 6 mm apart (`duplicate_distance`). Without `--duplicate`, a 3MF's items keep their positions.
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

## Core (`@jarvis/core/print`)

- `PrintJob { printer, process, filament: string; plate: PlateItem[]; overrides: PrintOverrides }`, saved in the
  project as `project.printJob` (optional; absent in old projects). `PlateItem { partId, copies }`.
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
| `GET /api/print` | | `{ slicer: { id, name, path, version } \| null, install: string, profiles: { printer: PrintProfile[], process: [...], filament: [...] }, job: PrintJob, result: SliceResult \| null, progress: SliceProgress \| null }` |
| `PUT /api/print/job` | `{ printer?, process?, filament?, plate?: PlateItem[], overrides?: { layerHeight?, infill?, supports?, brim?, more?: { key: value \| null } } }`; keys left out stay, an override set to `null` goes back to the profile's value; `plate` replaces the whole plate | `{ job }` |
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
the plate is empty, a part is no longer in the project, or a part is larger than the printer's bed. Each part prints in
its own frame, as designed: its up (Y in the app) is the printer's up (Z). One slice runs at a time. The g-code goes
to the exports folder as `<project>-<yyyymmdd-hhmmss>.gcode`; the last result of each project is kept in memory until
the server restarts.

Assistant tools: `print_job` (get, or set any of printer, process, filament, plate, overrides) and `print_slice`.
