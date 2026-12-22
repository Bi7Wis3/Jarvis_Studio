# Print workspace: every slicer setting

The profile editor and the per-print settings show every setting the installed PrusaSlicer offers. The list is read
from the program on this computer, not kept in this repository: a newer slicer brings its new settings with it, and
the help text shown is the slicer's own.

## The catalogue

`apps/server/src/print/optionCatalogue.ts` runs the slicer twice, once per program file (again when the file's time
stamp changes), and keeps the result in memory:

- `prusa-slicer --help-fff` lists each setting as ` --option-name [N|ABCD]` with an indented description ending in
  `(unit, default: x)` or `(a, b, c; default: a)`. `parseSlicerHelp` (core, `slicerHelp.ts`) reads the key (dashes to
  underscores), its aliases (`--after-layer-gcode, --layer-gcode`), the unit (`mm (zero to disable)` becomes `mm`,
  `approximate seconds` becomes `s`), the default, the choices and the help text. Headings listing command-line
  actions (Input, Actions, Transform options, Other options) are skipped.
- `prusa-slicer --save defaults.ini` writes every setting's default in `.ini` form (exact, with `\n` escapes in g-code).
  The catalogue is the keys of this file plus the filament overrides the help lists but `--save` leaves out (their
  default is `nil`, "use the printer's value"). Without the file the help's defaults are used.

`buildCatalogue` gives each setting `{ key, type, item?, unit, default, choices?, help, nullable?, section }`:

| Type | Example | Control |
| --- | --- | --- |
| `bool` | `thin_walls = 1` | tick box |
| `int` | `perimeters = 3` | number |
| `float` | `layer_height = 0.2` | number with unit |
| `percent` | `fill_density = 20%` | number with % |
| `floatOrPercent` | `first_layer_height = 0.2` or `120%` | number, or a percentage of another value |
| `enum` | `support_material_style = organic` | list of the choices |
| `string` | `output_filename_format = [input_filename_base].gcode` | line of text |
| `text` | `start_gcode = G28\nG1 Z5` | monospaced g-code box (line breaks stored as `\n`) |
| `points` | `bed_shape = 0x0,400x0,400x400,0x400` | size X, Y and origin X, Y for a rectangle, else the corner list |
| `list` of `item` | `temperature = 215`, `machine_max_feedrate_x = 300,200` | the first value (one per extruder, or normal and stealth mode) |

The help does not tell these apart (`N` is any number, flags and choices take no word), so core keeps a table of the
types of PrusaSlicer 2.9's settings (`TYPE_TABLE` in `slicerHelp.ts`, key names only). It was made by loading a test
value of each setting and reading back what the slicer kept: whole-number settings drop decimals, lists keep `1,1`,
percentages keep `50%`, texts in a list come back quoted. A key the table does not know gets a type guessed from the
help (`guessType`). A test with the installed slicer checks that every default the slicer writes is a value of the
type the table gives it.

A list of numbers is split at commas; a list of texts at semicolons, each maybe `"quoted"` with `\"`, `\\` and `\n`
escapes. Editing the first value of a list changes every value when they were all the same (both modes of a machine
limit, every extruder of a printer with one), else only the first. Three lists are one setting, not a value per
extruder, and are edited whole in `.ini` form: `gcode_substitutions`, `wiping_volumes_matrix`, `colorprint_heights`.

## The layout table

`PRINT_LAYOUT` in `packages/core/src/print/options.ts` lists, for printer, print settings (`process`) and filament
profiles, the pages and groups in the slicer's familiar order, each key with our own short sentence-case label. It
also decides which kind of profile a key belongs to, which the help does not say.

`resolveLayout(catalogue)` fits it to the installed slicer:

- a key the slicer does not know is dropped, so nothing dead is shown;
- a key of the slicer no page lists goes into a last group "More" on the page `MORE_PLACES` picks (`filament_*` on
  Filament > Advanced, `machine_*` on Printer > Machine limits, retraction and nozzle keys on Printer > Extruder 1,
  g-code on Printer > Custom g-code, anything else on Print settings > Advanced), labelled from its key;
- it answers `kindOf` (key to kind) and the counts `placed` and `more`.

With PrusaSlicer 2.9.2 the table places all 344 settings and "More" stays empty. A test with the installed slicer
checks that every key of the table is known to it, that no key is listed twice, and that every setting of the slicer is
shown exactly once.

### Left out on purpose

`LEFT_OUT` in `options.ts`, each with its reason; these are never shown, never taken as a per-print setting and never
sent to the slicer:

| Keys | Why |
| --- | --- |
| `host_type`, `print_host`, `printhost_*`, `physical_printer_*` | need the network or a printer host |
| `post_process` | runs other programs on the g-code |
| `printer_technology`, `sla_*`, `material_*` | resin (SLA) printing, not done here |
| `binary_gcode` | always off: the layer preview reads text g-code |
| `bed_custom_model`, `bed_custom_texture` | only decorate the slicer's own 3D view |
| `thumbnails`, `thumbnails_format` | the slicer draws g-code thumbnails only in its own window; run from the command line it writes none (tried with 2.9.2) |
| `printer_model`, `printer_variant`, `printer_vendor`, `inherits`, `compatible_*`, `*_settings_id`, `preset_name(s)`, `default_*_profile` | name entries of the slicer's own profile library |
| `solid_layers`, `solid_min_thickness`, `extruder`, `after_layer_gcode` | command-line shortcuts for other settings (`after_layer_gcode` is shown as `layer_gcode`) |

## The profile editor

Edit beside each profile's summary opens the editor in the left panel in place of the Print panel: the profile's name
(change it to rename), OK and Cancel, a search over labels, keys and group names across all pages of the kind, the
pages in a list, groups as collapsible sections, one row per setting with its control. The slicer's help shows as the
row's tooltip and, for the focused setting, as a line under it with its key. A dot marks a value that is not the
slicer's default, with ↺ to reset it. Numbers take any number of decimals (0.0001 and finer) with no stepping. A
value that is not of its type is marked and OK is refused until it is fixed.

OK sends only the keys changed from the saved file (`PUT /api/print/profiles/:kind/:name`; the file's other keys and
comments stay as they are) and renames when the name changed. Save as new copies the profile under a new name with the
changes and makes this print use it; Duplicate copies it with the changes and opens the copy; Delete asks on a line in
the panel. A filament override (`filament_retract_length` ...) has a tick: off is `nil`, the printer's value, which is
shown.

## Per-print settings

`PrintJob.overrides.more?: Record<string, string>` holds any print settings or filament setting for this print, key
to value in `.ini` form, beside the four typed overrides (old projects without it keep working). The server checks
each against the catalogue (`overrideProblem`): an unknown key, a printer setting, a left-out key, one of the four
typed settings (`layer_height`, `fill_density`, `support_material(_auto)`, `brim_width`) or a value of the wrong type
or outside the choices is refused in plain words. Without the slicer only the value's form is checked (nothing can be
sliced then anyway).

The slicer gets them on its command line after the profiles (`settingArgs` in `prusaSlicer.ts`): a yes/no setting as
`--key` or `--no-key`, a text with its line breaks as they are (the command line does not read `\n`), a list of texts
in its `.ini` form (which it reads), anything else as `--key value`; `nil` gives nothing.

In the Print panel, "This print" shows under Supports, while they are on, the support style (grid, snug, organic),
overhang threshold, build plate only and top interface layers. "Add an option" finds any other print settings or
filament setting by name and adds it with the profile's value; each row shows the profile's value until changed and ×
takes it away. Every change is one step of Undo.

## API

| Route | Answer |
| --- | --- |
| `GET /api/print/options` | `{ version, options: PrintOption[], layout: { printer, process, filament: LayoutPage[] }, kindOf: Record<key, kind>, placed, more, leftOut: { match, why }[] }`; 400 with `{ error }` when the slicer is not found |
| `PUT /api/print/job` | as before, and `overrides.more: { key: value \| null }` (a key set to null goes back to the profile's value; `more: null` clears them all) |

The assistant's `print_job` tool takes `overrides.more` the same way.
