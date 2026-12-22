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
  `PrintOverrides { layerHeight?, infill? (percent), supports?, brim? (mm, 0 none) }`. `newPrintJob()`,
  `printJobProblem(job)`.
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
| `PUT /api/print/job` | `{ printer?, process?, filament?, plate?: PlateItem[], overrides?: { layerHeight?, infill?, supports?, brim? } }`; keys left out stay, an override set to `null` goes back to the profile's value; `plate` replaces the whole plate | `{ job }` |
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
