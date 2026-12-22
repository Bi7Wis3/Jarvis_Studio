// The option catalogue, read from the installed slicer at run time: `prusa-slicer --help-fff` lists every option as
// " --option-name [N|ABCD]" with an indented description ending in "(unit, default: x)" or "(a, b, c; default: a)", and
// `prusa-slicer --save file.ini` writes every setting's default in .ini form. The descriptions are the slicer's own
// text: they are shown as help and never stored in this repository.

import type { OptionCatalogue, OptionItemType, OptionType, PrintOption } from './options';
import { leftOut } from './options';

export interface HelpEntry {
    /** The config key ("first_layer_height"). */
    key: string;
    /** Other names of the same option. */
    aliases: string[];
    /** What the option takes on the command line: "N", "ABCD", "X,Y" or "" (a flag, or a value it does not name). */
    arg: string;
    help: string;
    unit: string;
    default?: string;
    choices?: string[];
    /** The heading it is listed under. */
    section: string;
}

// Headings of the help that list command-line actions, not settings.
const NOT_SETTINGS = /^(Input|Actions|Transform options|Other options)$/i;
const ARG = '(?:N|ABCD|[XYZ](?:,[XYZ])+)';
const HEADER = new RegExp(`^ --([a-z0-9-]+)(?: (${ARG}))?((?:, --?[a-z0-9-]+(?: ${ARG})?)*)(?:\\s+(.*))?$`);
const toKey = (name: string) => name.replace(/-/g, '_');

/** The "(...)" closing a description, with nested brackets, as [text before, inside]; null when there is none. */
function lastBracket(text: string): [string, string] | null {
    const t = text.trimEnd();
    if (!t.endsWith(')')) {
        return null;
    }
    let depth = 0;
    for (let i = t.length - 1; i >= 0; i--) {
        if (t[i] === ')') {
            depth++;
        } else if (t[i] === '(') {
            depth--;
            if (depth === 0) {
                return [t.slice(0, i).trimEnd(), t.slice(i + 1, -1)];
            }
        }
    }
    return null;
}

/** "mm (zero to disable)" as "mm", "approximate seconds" as "s", "(minimum)" as "". */
function cleanUnit(unit: string): string {
    const u = unit.replace(/\([^)]*\)/g, '').trim();
    return u === 'approximate seconds' || u === 'seconds' ? 's' : u;
}

/** Every setting --help-fff lists, in its order. */
export function parseSlicerHelp(text: string): HelpEntry[] {
    const entries: HelpEntry[] = [];
    let section = '';
    let current: (HelpEntry & { lines: string[] }) | null = null;
    const finish = () => {
        if (!current) {
            return;
        }
        const { lines, ...entry } = current;
        const description = lines.join(' ').replace(/\s+/g, ' ').trim();
        const meta = lastBracket(description);
        if (meta && /(^|[,;]\s*)default:/.test(meta[1])) {
            const at = meta[1].lastIndexOf('default:');
            entry.default = meta[1].slice(at + 'default:'.length).trim();
            const before = meta[1].slice(0, at).trim();
            if (before.endsWith(';')) {
                entry.choices = before.slice(0, -1).split(',').map((c) => c.trim()).filter(Boolean);
            } else {
                entry.unit = cleanUnit(before.replace(/,$/, ''));
            }
            entry.help = meta[0];
        } else {
            entry.help = description;
        }
        if (!NOT_SETTINGS.test(entry.section)) {
            entries.push(entry);
        }
        current = null;
    };
    for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
        const line = raw.replace(/\t/g, '    ');
        const heading = /^([A-Z][^:]*):\s*$/.exec(line);
        if (heading) {
            finish();
            section = heading[1].trim();
            continue;
        }
        const m = HEADER.exec(line);
        if (m) {
            finish();
            const aliases = [...(m[3] ?? '').matchAll(/--([a-z0-9-]+)/g)].map((a) => toKey(a[1]));
            current = { key: toKey(m[1]), aliases, arg: m[2] ?? '', help: '', unit: '', section, lines: m[4] ? [m[4]] : [] };
            continue;
        }
        if (current && /^\s{4,}\S/.test(line)) {
            current.lines.push(line.trim());
        } else if (line.trim() && !/^\s/.test(line)) {
            // Text at the margin that is not a heading ends the option.
            finish();
        }
    }
    finish();
    return entries;
}

// The types of PrusaSlicer 2.9's settings, found by loading a test value of each and reading back what it kept (whole
// number settings drop decimals, lists keep "1,1", percentages keep "50%"). The help does not tell them apart; a key
// this table does not know gets a type guessed from its help (guessType).
const TYPE_TABLE = `
bool: autoemit_temperature_commands automatic_extrusion_widths automatic_infill_combination
    avoid_crossing_curled_overhangs avoid_crossing_perimeters complete_objects dont_support_bridges
    enable_dynamic_overhang_speeds external_perimeters_first extra_perimeters extra_perimeters_on_overhangs
    gap_fill_enabled gcode_comments high_current_on_filament_swap infill_first interface_shells interlocking_beam
    ironing only_one_perimeter_first_layer only_retract_when_crossing_perimeters ooze_prevention overhangs
    prefer_clockwise_movements remaining_times scarf_seam_entire_loop scarf_seam_on_inner_perimeters
    scarf_seam_only_on_smooth silent_mode single_extruder_multi_material single_extruder_multi_material_priming
    spiral_vase staggered_inner_seams support_material support_material_auto support_material_buildplate_only
    support_material_interface_contact_loops support_material_synchronize_layers support_material_with_sheath
    thick_bridges thin_walls use_firmware_retraction use_relative_e_distances use_volumetric_e variable_layer_height
    wipe_into_infill wipe_into_objects wipe_tower wipe_tower_no_sparse_layers wiping_volumes_use_custom_matrix
enum: arc_fitting bottom_fill_pattern brim_type draft_shield ensure_vertical_shell_thickness fill_pattern fuzzy_skin
    gcode_flavor gcode_label_objects ironing_type machine_limits_usage perimeter_generator scarf_seam_placement
    seam_position slicing_mode support_material_interface_pattern support_material_pattern support_material_style
    thumbnails_format top_fill_pattern top_one_perimeter_type
float: bottom_solid_min_thickness bridge_acceleration bridge_angle bridge_flow_ratio bridge_speed brim_separation
    brim_width cooling_tube_length cooling_tube_retraction default_acceleration duplicate_distance
    elefant_foot_compensation external_perimeter_acceleration extra_loading_move extruder_clearance_height
    extruder_clearance_radius fill_angle first_layer_acceleration first_layer_acceleration_over_raft
    fuzzy_skin_point_dist fuzzy_skin_thickness gap_fill_speed gcode_resolution infill_acceleration infill_speed
    interlocking_beam_width interlocking_orientation ironing_spacing ironing_speed layer_height max_print_height
    max_print_speed max_volumetric_extrusion_rate_slope_negative max_volumetric_extrusion_rate_slope_positive
    max_volumetric_speed min_skirt_length mmu_segmented_region_interlocking_depth mmu_segmented_region_max_width
    multimaterial_purging parking_pos_retraction perimeter_acceleration perimeter_speed raft_contact_distance
    raft_expansion raft_first_layer_expansion resolution scarf_seam_length scarf_seam_max_segment_length
    skirt_distance slice_closing_radius solid_infill_acceleration solid_infill_below_area support_material_angle
    support_material_bottom_contact_distance support_material_closing_radius support_material_contact_distance
    support_material_interface_spacing support_material_spacing support_material_speed support_tree_angle
    support_tree_angle_slow support_tree_branch_diameter support_tree_branch_diameter_angle
    support_tree_branch_diameter_double_wall support_tree_branch_distance support_tree_tip_diameter
    top_solid_infill_acceleration top_solid_min_thickness travel_acceleration travel_speed travel_speed_z
    wall_transition_angle wipe_tower_acceleration wipe_tower_bridging wipe_tower_brim_width wipe_tower_cone_angle
    wipe_tower_width xy_size_compensation z_offset
floatOrPercent: automatic_infill_combination_max_layer_height avoid_crossing_perimeters_max_detour
    external_perimeter_extrusion_width external_perimeter_speed extrusion_width first_layer_extrusion_width
    first_layer_height first_layer_infill_speed first_layer_speed first_layer_speed_over_raft infill_anchor
    infill_anchor_max infill_extrusion_width infill_overlap min_bead_width min_feature_size over_bridge_speed
    overhang_speed_0 overhang_speed_1 overhang_speed_2 overhang_speed_3 perimeter_extrusion_width seam_gap_distance
    small_perimeter_speed solid_infill_extrusion_width solid_infill_speed support_material_extrusion_width
    support_material_interface_speed support_material_xy_spacing top_infill_extrusion_width top_solid_infill_speed
    wall_transition_filter_deviation wall_transition_length
int: bed_temperature_extruder bottom_solid_layers infill_every_layers infill_extruder interlocking_beam_layer_count
    interlocking_boundary_avoidance interlocking_depth perimeter_extruder perimeters raft_layers skirt_height skirts
    solid_infill_every_layers solid_infill_extruder standby_temperature_delta
    support_material_bottom_interface_layers support_material_enforce_layers support_material_extruder
    support_material_interface_extruder support_material_interface_layers support_material_threshold
    top_solid_layers wall_distribution_count wipe_tower_extruder
list bool: cooling enable_dynamic_fan_speeds fan_always_on filament_abrasive filament_multitool_ramming
    filament_retract_layer_change filament_soluble filament_travel_lift_before_obstacle filament_travel_ramping_lift
    filament_wipe nozzle_high_flow retract_layer_change travel_lift_before_obstacle travel_ramping_lift wipe
list float: colorprint_heights deretract_speed extrusion_multiplier filament_cooling_final_speed
    filament_cooling_initial_speed filament_cost filament_density filament_deretract_speed filament_diameter
    filament_infill_max_crossing_speed filament_infill_max_speed filament_load_time filament_loading_speed
    filament_loading_speed_start filament_max_volumetric_speed filament_minimal_purge_on_wipe_tower
    filament_multitool_ramming_flow filament_multitool_ramming_volume filament_retract_before_travel
    filament_retract_length filament_retract_length_toolchange filament_retract_lift filament_retract_lift_above
    filament_retract_lift_below filament_retract_restart_extra filament_retract_restart_extra_toolchange
    filament_retract_speed filament_spool_weight filament_stamping_distance filament_stamping_loading_speed
    filament_toolchange_delay filament_travel_max_lift filament_travel_slope filament_unload_time
    filament_unloading_speed filament_unloading_speed_start machine_max_acceleration_e
    machine_max_acceleration_extruding machine_max_acceleration_retracting machine_max_acceleration_travel
    machine_max_acceleration_x machine_max_acceleration_y machine_max_acceleration_z machine_max_feedrate_e
    machine_max_feedrate_x machine_max_feedrate_y machine_max_feedrate_z machine_max_jerk_e machine_max_jerk_x
    machine_max_jerk_y machine_max_jerk_z machine_min_extruding_rate machine_min_travel_rate max_layer_height
    min_layer_height min_print_speed nozzle_diameter retract_before_travel retract_length retract_length_toolchange
    retract_lift retract_lift_above retract_lift_below retract_restart_extra retract_restart_extra_toolchange
    retract_speed travel_max_lift travel_slope wiping_volumes_matrix
list floatOrPercent: filament_seam_gap_distance
list int: bed_temperature bridge_fan_speed chamber_minimal_temperature chamber_temperature disable_fan_first_layers
    fan_below_layer_time filament_cooling_moves first_layer_bed_temperature first_layer_temperature
    full_fan_speed_layer idle_temperature max_fan_speed min_fan_speed overhang_fan_speed_0 overhang_fan_speed_1
    overhang_fan_speed_2 overhang_fan_speed_3 slowdown_below_layer_time temperature
list percent: filament_purge_multiplier filament_retract_before_wipe filament_shrinkage_compensation_xy
    filament_shrinkage_compensation_z retract_before_wipe
list point: extruder_offset
list string: extruder_colour filament_colour filament_ramming_parameters filament_type gcode_substitutions
list text: end_filament_gcode filament_notes start_filament_gcode
percent: fill_density ironing_flowrate raft_first_layer_density scarf_seam_start_height support_tree_top_rate
    wipe_tower_extra_flow wipe_tower_extra_spacing
points: bed_shape
string: extrusion_axis output_filename_format thumbnails
text: before_layer_gcode between_objects_gcode color_change_gcode end_gcode layer_gcode notes pause_print_gcode
    printer_notes start_gcode template_custom_gcode toolchange_gcode
`;

interface KnownType {
    type: OptionType;
    item?: OptionItemType;
}

/** "int: a b; list float: c d" as { a: int, b: int, c: list of float, d: list of float }. */
export function parseTypeTable(table: string): Record<string, KnownType> {
    const out: Record<string, KnownType> = {};
    // A line starting with spaces goes on with the line before.
    for (const line of table.replace(/\n\s+/g, ' ').split('\n')) {
        const m = /^\s*(list )?([a-zA-Z]+):\s*(.*)$/.exec(line);
        if (!m) {
            continue;
        }
        for (const key of m[3].split(/\s+/).filter(Boolean)) {
            out[key] = m[1] ? { type: 'list', item: m[2] as OptionItemType } : { type: m[2] as OptionType };
        }
    }
    return out;
}

const KNOWN_TYPES = parseTypeTable(TYPE_TABLE);

/** Filament settings the slicer leaves unset ("nil") unless the filament changes the printer's value; --save leaves them out. */
const NULLABLE = /^filament_(retract_|deretract_speed|wipe|travel_|seam_gap_distance)/;

const isGcode = (key: string) => /(^|_)gcode$|notes$|^gcode_substitutions$|^template_custom_gcode$/.test(key);

/** A type from what the help says, for a key the table does not know. */
export function guessType(entry: Pick<HelpEntry, 'key' | 'arg' | 'unit' | 'choices'>, value: string): KnownType {
    if (entry.choices?.length) {
        return { type: 'enum' };
    }
    if (entry.arg === 'ABCD' || (!entry.arg && /[a-zA-Z]/.test(value) && !/^\d+x\d+/.test(value))) {
        return { type: isGcode(entry.key) ? 'text' : 'string' };
    }
    if (/^-?[\d.]+x-?[\d.]+(,-?[\d.]+x-?[\d.]+){2,}$/.test(value)) {
        return { type: 'points' };
    }
    if (/^-?[\d.]+x-?[\d.]+$/.test(value)) {
        return { type: 'list', item: 'point' };
    }
    if (/,/.test(value)) {
        return { type: 'list', item: value.includes('.') ? 'float' : 'int' };
    }
    if (/%$/.test(value)) {
        return { type: entry.unit.includes('mm') ? 'floatOrPercent' : 'percent' };
    }
    if (entry.unit.includes('or %')) {
        return { type: 'floatOrPercent' };
    }
    if (!entry.arg) {
        return { type: 'bool' };
    }
    return { type: /layers|\(minimum\)|^$/.test(entry.unit) && !value.includes('.') ? 'int' : 'float' };
}

/**
 * The catalogue from the help and the defaults `--save` writes. Keys only the defaults have (no help) are kept with
 * an empty help; aliases of a saved key give it their help; left-out keys (options.ts LEFT_OUT) are dropped.
 */
export function buildCatalogue(version: string, entries: HelpEntry[], defaults: Record<string, string>, types: Record<string, KnownType> = KNOWN_TYPES): OptionCatalogue {
    const options: PrintOption[] = [];
    const seen = new Set<string>();
    const add = (key: string, entry: HelpEntry | null) => {
        if (seen.has(key) || leftOut(key)) {
            return;
        }
        seen.add(key);
        const nullable = defaults[key] === 'nil' || (!(key in defaults) && NULLABLE.test(key));
        let value = defaults[key] ?? entry?.default ?? '';
        if (value === '""') {
            value = '';
        }
        const known = types[key] ?? guessType(entry ?? { key, arg: '', unit: '', choices: undefined }, value);
        const option: PrintOption = {
            key, type: known.type, unit: entry?.unit ?? '', default: nullable ? 'nil' : value, help: entry?.help ?? '', section: entry?.section ?? '',
        };
        if (known.item) {
            option.item = known.item;
        }
        if (entry?.choices?.length) {
            // Of a text the table names (filament_type), the choices are suggestions; any value goes.
            option.choices = entry.choices;
            if (!types[key]) {
                if (option.type === 'list') {
                    option.item = 'enum';
                } else {
                    option.type = 'enum';
                }
            }
        }
        if (nullable) {
            option.nullable = true;
        }
        options.push(option);
    };
    for (const entry of entries) {
        // A help entry whose own name is not a setting, but an alias is (after_layer_gcode for layer_gcode).
        const saved = [entry.key, ...entry.aliases].find((k) => k in defaults);
        if (saved) {
            add(saved, entry);
        } else if (NULLABLE.test(entry.key)) {
            add(entry.key, entry);
        }
    }
    for (const key of Object.keys(defaults)) {
        add(key, null);
    }
    options.sort((a, b) => a.key.localeCompare(b.key));
    return { version, options };
}
