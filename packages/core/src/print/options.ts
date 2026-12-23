// Every setting the slicer offers, laid out as the profile editor shows it. The catalogue of options (key, type, unit,
// default, choices, help) is read at run time from the installed slicer (slicerHelp.ts); this file holds only our own
// layout: which kind of profile a key belongs to, its page and group, and our short label. Values are kept in .ini
// form throughout ("20%", "0.4,0.4", "G28\nG1 Z5" with \n written as two characters).

import type { PrintProfileKind } from './job';

/** The type of one value. */
export type OptionItemType = 'bool' | 'int' | 'float' | 'percent' | 'floatOrPercent' | 'enum' | 'string' | 'text' | 'point';
/** `points`: a list of XxY corners (the bed); `list`: one value per extruder (or per mode), of type `item`. */
export type OptionType = OptionItemType | 'points' | 'list';

export interface PrintOption {
    key: string;
    type: OptionType;
    /** Of a list: the type of each value. */
    item?: OptionItemType;
    /** "mm", "mm/s", "%", "°C", ... or empty. */
    unit: string;
    /** The slicer's own default, in .ini form. */
    default: string;
    /** Of an enum (or a list of enums): the values it takes. */
    choices?: string[];
    /** The slicer's own description, read from the installed program (never stored in this repository). */
    help: string;
    /** May be "nil": not set by this profile (the filament overrides of the printer's values). */
    nullable?: boolean;
    /** The slicer's own category in its help ("Support material", "Misc options", ...). */
    section: string;
}

export interface OptionCatalogue {
    /** The slicer's version the catalogue was read from. */
    version: string;
    options: PrintOption[];
}

export interface LayoutRow {
    key: string;
    label: string;
}

export interface LayoutGroup {
    title: string;
    rows: LayoutRow[];
}

export interface LayoutPage {
    title: string;
    groups: LayoutGroup[];
}

export type ProfileLayout = Record<PrintProfileKind, LayoutPage[]>;

type Rows = [key: string, label: string][];
const page = (title: string, groups: [title: string, rows: Rows][]): LayoutPage =>
    ({ title, groups: groups.map(([t, rows]) => ({ title: t, rows: rows.map(([key, label]) => ({ key, label })) })) });

const speeds = (prefix: string, label: string): Rows => [0, 1, 2, 3].map((i) => [`${prefix}${i}`, `${label} ${[0, 25, 50, 75][i]}% overlap`]);

/** The pages of each kind of profile, in the slicer's familiar order, with our own labels. */
export const PRINT_LAYOUT: ProfileLayout = {
    process: [
        page('Layers and perimeters', [
            ['Layer height', [['layer_height', 'Layer height'], ['first_layer_height', 'First layer height']]],
            ['Vertical shells', [['perimeters', 'Perimeters (minimum)'], ['spiral_vase', 'Spiral vase']]],
            ['Horizontal shells', [
                ['top_solid_layers', 'Top solid layers'], ['bottom_solid_layers', 'Bottom solid layers'],
                ['top_solid_min_thickness', 'Top minimum shell thickness'], ['bottom_solid_min_thickness', 'Bottom minimum shell thickness'],
            ]],
            ['Quality', [
                ['extra_perimeters', 'Extra perimeters if needed'], ['extra_perimeters_on_overhangs', 'Extra perimeters on overhangs'],
                ['ensure_vertical_shell_thickness', 'Ensure vertical shell thickness'],
                ['avoid_crossing_curled_overhangs', 'Avoid crossing curled overhangs'],
                ['avoid_crossing_perimeters', 'Avoid crossing perimeters'], ['avoid_crossing_perimeters_max_detour', 'Longest detour to avoid crossing'],
                ['thin_walls', 'Detect thin walls'], ['thick_bridges', 'Thick bridges'], ['overhangs', 'Detect bridging perimeters'],
            ]],
            ['Advanced', [
                ['seam_position', 'Seam position'], ['staggered_inner_seams', 'Staggered inner seams'], ['seam_gap_distance', 'Seam gap'],
                ['external_perimeters_first', 'External perimeters first'], ['gap_fill_enabled', 'Fill gaps'],
                ['perimeter_generator', 'Perimeter generator'], ['prefer_clockwise_movements', 'Print loops clockwise'],
            ]],
            ['Scarf seam', [
                ['scarf_seam_placement', 'Scarf placement'], ['scarf_seam_only_on_smooth', 'Only on smooth perimeters'],
                ['scarf_seam_start_height', 'Start height'], ['scarf_seam_entire_loop', 'Along the entire loop'],
                ['scarf_seam_length', 'Scarf length'], ['scarf_seam_max_segment_length', 'Longest segment'],
                ['scarf_seam_on_inner_perimeters', 'On inner perimeters too'],
            ]],
            ['Fuzzy skin', [['fuzzy_skin', 'Fuzzy skin'], ['fuzzy_skin_thickness', 'Thickness'], ['fuzzy_skin_point_dist', 'Point distance']]],
            ['Only one perimeter', [['top_one_perimeter_type', 'On top surfaces'], ['only_one_perimeter_first_layer', 'On the first layer']]],
        ]),
        page('Infill', [
            ['Infill', [
                ['fill_density', 'Fill density'], ['fill_pattern', 'Fill pattern'], ['infill_anchor', 'Anchor length'],
                ['infill_anchor_max', 'Longest anchor'], ['top_fill_pattern', 'Top fill pattern'], ['bottom_fill_pattern', 'Bottom fill pattern'],
            ]],
            ['Ironing', [
                ['ironing', 'Ironing'], ['ironing_type', 'Ironing type'], ['ironing_flowrate', 'Flow rate'], ['ironing_spacing', 'Spacing between lines'],
            ]],
            ['Reducing printing time', [
                ['automatic_infill_combination', 'Combine infill automatically'],
                ['automatic_infill_combination_max_layer_height', 'Thickest combined layer'], ['infill_every_layers', 'Combine infill every'],
            ]],
            ['Advanced', [
                ['solid_infill_every_layers', 'Solid infill every'], ['fill_angle', 'Fill angle'],
                ['solid_infill_below_area', 'Solid infill threshold area'], ['bridge_angle', 'Bridging angle'],
                ['only_retract_when_crossing_perimeters', 'Retract only when crossing perimeters'], ['infill_first', 'Infill before perimeters'],
            ]],
        ]),
        page('Skirt and brim', [
            ['Skirt', [
                ['skirts', 'Loops (minimum)'], ['skirt_distance', 'Distance from brim or object'], ['skirt_height', 'Skirt height'],
                ['draft_shield', 'Draft shield'], ['min_skirt_length', 'Minimal filament extrusion length'],
            ]],
            ['Brim', [['brim_type', 'Brim type'], ['brim_width', 'Brim width'], ['brim_separation', 'Brim separation gap']]],
        ]),
        page('Support material', [
            ['Support material', [
                ['support_material', 'Generate support material'], ['support_material_auto', 'Auto generated supports'],
                ['support_material_threshold', 'Overhang threshold'], ['support_material_enforce_layers', 'Enforce support for the first'],
                ['raft_first_layer_density', 'First layer density'], ['raft_first_layer_expansion', 'First layer expansion'],
            ]],
            ['Raft', [['raft_layers', 'Raft layers'], ['raft_contact_distance', 'Raft contact Z distance'], ['raft_expansion', 'Raft expansion']]],
            ['Options for support material and raft', [
                ['support_material_style', 'Style'], ['support_material_contact_distance', 'Top contact Z distance'],
                ['support_material_bottom_contact_distance', 'Bottom contact Z distance'], ['support_material_pattern', 'Pattern'],
                ['support_material_with_sheath', 'With sheath around the support'], ['support_material_spacing', 'Pattern spacing'],
                ['support_material_angle', 'Pattern angle'], ['support_material_closing_radius', 'Closing radius'],
                ['support_material_interface_layers', 'Top interface layers'], ['support_material_bottom_interface_layers', 'Bottom interface layers'],
                ['support_material_interface_pattern', 'Interface pattern'], ['support_material_interface_spacing', 'Interface pattern spacing'],
                ['support_material_interface_contact_loops', 'Interface loops'], ['support_material_buildplate_only', 'Support on build plate only'],
                ['support_material_xy_spacing', 'XY separation between object and support'], ['dont_support_bridges', 'Don\'t support bridges'],
                ['support_material_synchronize_layers', 'Synchronize with object layers'],
            ]],
            ['Organic supports', [
                ['support_tree_angle', 'Maximum branch angle'], ['support_tree_angle_slow', 'Preferred branch angle'],
                ['support_tree_branch_diameter', 'Branch diameter'], ['support_tree_branch_diameter_angle', 'Branch diameter angle'],
                ['support_tree_branch_diameter_double_wall', 'Branch diameter with double walls'], ['support_tree_tip_diameter', 'Tip diameter'],
                ['support_tree_branch_distance', 'Branch distance'], ['support_tree_top_rate', 'Branch density'],
            ]],
        ]),
        page('Speed', [
            ['Speed for print moves', [
                ['perimeter_speed', 'Perimeters'], ['small_perimeter_speed', 'Small perimeters'], ['external_perimeter_speed', 'External perimeters'],
                ['infill_speed', 'Infill'], ['solid_infill_speed', 'Solid infill'], ['top_solid_infill_speed', 'Top solid infill'],
                ['support_material_speed', 'Support material'], ['support_material_interface_speed', 'Support interface'],
                ['bridge_speed', 'Bridges'], ['over_bridge_speed', 'Over bridges'], ['gap_fill_speed', 'Gap fill'], ['ironing_speed', 'Ironing'],
            ]],
            ['Dynamic overhang speed', [['enable_dynamic_overhang_speeds', 'Slow down on overhangs'], ...speeds('overhang_speed_', 'Speed at')]],
            ['Speed for non-print moves', [['travel_speed', 'Travel'], ['travel_speed_z', 'Z travel']]],
            ['Modifiers', [
                ['first_layer_speed', 'First layer speed'], ['first_layer_infill_speed', 'First layer infill speed'],
                ['first_layer_speed_over_raft', 'First object layer over raft'],
            ]],
            ['Acceleration control', [
                ['external_perimeter_acceleration', 'External perimeters'], ['perimeter_acceleration', 'Perimeters'],
                ['top_solid_infill_acceleration', 'Top solid infill'], ['solid_infill_acceleration', 'Solid infill'],
                ['infill_acceleration', 'Infill'], ['bridge_acceleration', 'Bridges'], ['first_layer_acceleration', 'First layer'],
                ['first_layer_acceleration_over_raft', 'First object layer over raft'], ['wipe_tower_acceleration', 'Wipe tower'],
                ['travel_acceleration', 'Travel'], ['default_acceleration', 'Default'],
            ]],
            ['Autospeed', [['max_print_speed', 'Highest print speed'], ['max_volumetric_speed', 'Highest volumetric speed']]],
            ['Pressure equalizer', [
                ['max_volumetric_extrusion_rate_slope_positive', 'Steepest volumetric rise'],
                ['max_volumetric_extrusion_rate_slope_negative', 'Steepest volumetric fall'],
            ]],
        ]),
        page('Multiple extruders', [
            ['Extruders', [
                ['perimeter_extruder', 'Perimeter extruder'], ['infill_extruder', 'Infill extruder'], ['solid_infill_extruder', 'Solid infill extruder'],
                ['support_material_extruder', 'Support extruder'], ['support_material_interface_extruder', 'Support interface extruder'],
                ['wipe_tower_extruder', 'Wipe tower extruder'], ['bed_temperature_extruder', 'Bed temperature from extruder'],
            ]],
            ['Ooze prevention', [['ooze_prevention', 'Enable'], ['standby_temperature_delta', 'Temperature change']]],
            ['Wipe tower', [
                ['wipe_tower', 'Enable'], ['wipe_tower_width', 'Width'], ['wipe_tower_brim_width', 'Brim width'],
                ['wipe_tower_bridging', 'Bridging distance'], ['wipe_tower_cone_angle', 'Stabilization cone angle'],
                ['wipe_tower_extra_spacing', 'Purging lines spacing'], ['wipe_tower_extra_flow', 'Extra flow for purging'],
                ['wipe_tower_no_sparse_layers', 'No sparse layers'], ['wiping_volumes_use_custom_matrix', 'Use a custom purging matrix'],
                ['wiping_volumes_matrix', 'Purging volumes'], ['wipe_into_infill', 'Purge into infill'], ['wipe_into_objects', 'Purge into objects'],
            ]],
            ['Advanced', [
                ['interface_shells', 'Interface shells'], ['mmu_segmented_region_max_width', 'Widest painted region'],
                ['mmu_segmented_region_interlocking_depth', 'Interlocking depth of a painted region'],
                ['interlocking_beam', 'Interlocking beams'], ['interlocking_orientation', 'Beam orientation'],
                ['interlocking_beam_layer_count', 'Beam layers'], ['interlocking_depth', 'Interlocking depth'],
                ['interlocking_boundary_avoidance', 'Boundary avoidance'], ['interlocking_beam_width', 'Beam width'],
            ]],
        ]),
        page('Advanced', [
            ['Extrusion width', [
                ['extrusion_width', 'Default'], ['first_layer_extrusion_width', 'First layer'], ['perimeter_extrusion_width', 'Perimeters'],
                ['external_perimeter_extrusion_width', 'External perimeters'], ['infill_extrusion_width', 'Infill'],
                ['solid_infill_extrusion_width', 'Solid infill'], ['top_infill_extrusion_width', 'Top solid infill'],
                ['support_material_extrusion_width', 'Support material'], ['automatic_extrusion_widths', 'Work out widths automatically'],
            ]],
            ['Overlap', [['infill_overlap', 'Infill and perimeters overlap']]],
            ['Flow', [['bridge_flow_ratio', 'Bridge flow ratio']]],
            ['Slicing', [
                ['slice_closing_radius', 'Slice gap closing radius'], ['slicing_mode', 'Slicing mode'], ['resolution', 'Slice resolution'],
                ['gcode_resolution', 'G-code resolution'], ['arc_fitting', 'Arc fitting'], ['xy_size_compensation', 'XY size compensation'],
                ['elefant_foot_compensation', 'Elephant foot compensation'],
            ]],
            ['Arachne perimeter generator', [
                ['wall_transition_angle', 'Perimeter transition angle'], ['wall_transition_filter_deviation', 'Transition filter margin'],
                ['wall_transition_length', 'Transition length'], ['wall_distribution_count', 'Distribution count'],
                ['min_bead_width', 'Narrowest perimeter'], ['min_feature_size', 'Smallest feature'],
            ]],
        ]),
        page('Output options', [
            ['Sequential printing', [
                ['complete_objects', 'Complete individual objects'], ['extruder_clearance_radius', 'Extruder clearance radius'],
                ['extruder_clearance_height', 'Extruder clearance height'],
            ]],
            ['Arranging', [['duplicate_distance', 'Gap between copies']]],
            ['Output file', [
                ['gcode_comments', 'Verbose g-code'], ['gcode_label_objects', 'Label objects'], ['output_filename_format', 'Output file name format'],
            ]],
            ['Other', [['gcode_substitutions', 'G-code substitutions'], ['colorprint_heights', 'Filament change heights']]],
        ]),
        page('Notes', [['Notes', [['notes', 'Notes']]]]),
    ],
    filament: [
        page('Filament', [
            ['Filament', [
                ['filament_colour', 'Colour'], ['filament_diameter', 'Diameter'], ['extrusion_multiplier', 'Extrusion multiplier'],
                ['filament_density', 'Density'], ['filament_cost', 'Cost'], ['filament_spool_weight', 'Spool weight'],
            ]],
            ['Temperature', [
                ['idle_temperature', 'Idle temperature'], ['first_layer_temperature', 'Nozzle, first layer'], ['temperature', 'Nozzle, other layers'],
                ['first_layer_bed_temperature', 'Bed, first layer'], ['bed_temperature', 'Bed, other layers'],
                ['chamber_temperature', 'Chamber, nominal'], ['chamber_minimal_temperature', 'Chamber, minimal'],
            ]],
        ]),
        page('Cooling', [
            ['Enable', [['fan_always_on', 'Keep the fan always on'], ['cooling', 'Enable auto cooling']]],
            ['Fan settings', [
                ['min_fan_speed', 'Fan speed, lowest'], ['max_fan_speed', 'Fan speed, highest'], ['bridge_fan_speed', 'Bridges fan speed'],
                ['disable_fan_first_layers', 'Fan off for the first'], ['full_fan_speed_layer', 'Full fan speed at layer'],
            ]],
            ['Dynamic fan speeds', [['enable_dynamic_fan_speeds', 'Enable'], ...speeds('overhang_fan_speed_', 'Fan at')]],
            ['Cooling thresholds', [
                ['fan_below_layer_time', 'Fan on if a layer takes less than'], ['slowdown_below_layer_time', 'Slow down if a layer takes less than'],
                ['min_print_speed', 'Slowest print speed'],
            ]],
        ]),
        page('Advanced', [
            ['Filament properties', [['filament_type', 'Filament type'], ['filament_soluble', 'Soluble material'], ['filament_abrasive', 'Abrasive material']]],
            ['Print speed override', [
                ['filament_max_volumetric_speed', 'Highest volumetric speed'], ['filament_infill_max_speed', 'Fastest infill'],
                ['filament_infill_max_crossing_speed', 'Fastest crossing infill'],
            ]],
            ['Shrinkage compensation', [['filament_shrinkage_compensation_xy', 'In XY'], ['filament_shrinkage_compensation_z', 'In Z']]],
            ['Wipe tower parameters', [
                ['filament_minimal_purge_on_wipe_tower', 'Least purge on the wipe tower'], ['filament_purge_multiplier', 'Purge volume multiplier'],
            ]],
            ['Tool change with a single extruder', [
                ['filament_loading_speed_start', 'Loading speed at the start'], ['filament_loading_speed', 'Loading speed'],
                ['filament_unloading_speed_start', 'Unloading speed at the start'], ['filament_unloading_speed', 'Unloading speed'],
                ['filament_load_time', 'Load time'], ['filament_unload_time', 'Unload time'], ['filament_toolchange_delay', 'Delay after unloading'],
                ['filament_cooling_moves', 'Cooling moves'], ['filament_cooling_initial_speed', 'First cooling move speed'],
                ['filament_cooling_final_speed', 'Last cooling move speed'], ['filament_stamping_loading_speed', 'Stamping loading speed'],
                ['filament_stamping_distance', 'Stamping distance'], ['filament_ramming_parameters', 'Ramming parameters'],
            ]],
            ['Tool change with several extruders', [
                ['filament_multitool_ramming', 'Enable ramming'], ['filament_multitool_ramming_volume', 'Ramming volume'],
                ['filament_multitool_ramming_flow', 'Ramming flow'],
            ]],
        ]),
        page('Filament overrides', [
            ['Travel lift', [
                ['filament_retract_lift', 'Lift height'], ['filament_travel_ramping_lift', 'Ramping lift'], ['filament_travel_max_lift', 'Highest ramping lift'],
                ['filament_travel_slope', 'Ramping slope angle'], ['filament_travel_lift_before_obstacle', 'Steeper lift before obstacles'],
                ['filament_retract_lift_above', 'Only lift above'], ['filament_retract_lift_below', 'Only lift below'],
            ]],
            ['Retraction', [
                ['filament_retract_length', 'Length'], ['filament_retract_speed', 'Retraction speed'], ['filament_deretract_speed', 'Deretraction speed'],
                ['filament_retract_restart_extra', 'Extra length on restart'], ['filament_retract_before_travel', 'Shortest travel after retraction'],
                ['filament_retract_layer_change', 'Retract on layer change'], ['filament_wipe', 'Wipe while retracting'],
                ['filament_retract_before_wipe', 'Retract amount before wipe'],
            ]],
            ['Retraction when the tool is off', [
                ['filament_retract_length_toolchange', 'Length'], ['filament_retract_restart_extra_toolchange', 'Extra length on restart'],
            ]],
            ['Seam', [['filament_seam_gap_distance', 'Seam gap']]],
        ]),
        page('Custom g-code', [
            ['Start g-code', [['start_filament_gcode', 'Start g-code']]],
            ['End g-code', [['end_filament_gcode', 'End g-code']]],
        ]),
        page('Notes', [['Notes', [['filament_notes', 'Notes']]]]),
    ],
    printer: [
        page('General', [
            ['Size and coordinates', [['bed_shape', 'Bed shape'], ['max_print_height', 'Max print height'], ['z_offset', 'Z offset']]],
            ['Firmware', [
                ['gcode_flavor', 'G-code flavour'], ['silent_mode', 'Supports stealth mode'], ['remaining_times', 'Supports remaining times'],
            ]],
            ['Advanced', [
                ['use_relative_e_distances', 'Relative E distances'], ['use_firmware_retraction', 'Firmware retraction'],
                ['use_volumetric_e', 'Volumetric E'], ['variable_layer_height', 'Variable layer height'], ['extrusion_axis', 'Extrusion axis'],
            ]],
        ]),
        page('Machine limits', [
            ['General', [['machine_limits_usage', 'How to use machine limits']]],
            ['Maximum feedrates', [
                ['machine_max_feedrate_x', 'X'], ['machine_max_feedrate_y', 'Y'], ['machine_max_feedrate_z', 'Z'], ['machine_max_feedrate_e', 'E'],
            ]],
            ['Maximum accelerations', [
                ['machine_max_acceleration_x', 'X'], ['machine_max_acceleration_y', 'Y'], ['machine_max_acceleration_z', 'Z'],
                ['machine_max_acceleration_e', 'E'], ['machine_max_acceleration_extruding', 'When extruding'],
                ['machine_max_acceleration_retracting', 'When retracting'], ['machine_max_acceleration_travel', 'When travelling'],
            ]],
            ['Jerk limits', [['machine_max_jerk_x', 'X'], ['machine_max_jerk_y', 'Y'], ['machine_max_jerk_z', 'Z'], ['machine_max_jerk_e', 'E']]],
            ['Minimum feedrates', [['machine_min_extruding_rate', 'When extruding'], ['machine_min_travel_rate', 'Travel']]],
        ]),
        page('Extruder 1', [
            ['Size', [['nozzle_diameter', 'Nozzle diameter'], ['nozzle_high_flow', 'High flow nozzle']]],
            ['Layer height limits', [['min_layer_height', 'Lowest'], ['max_layer_height', 'Highest']]],
            ['Position', [['extruder_offset', 'Extruder offset']]],
            ['Travel lift', [
                ['retract_lift', 'Lift height'], ['travel_ramping_lift', 'Ramping lift'], ['travel_max_lift', 'Highest ramping lift'],
                ['travel_slope', 'Ramping slope angle'], ['travel_lift_before_obstacle', 'Steeper lift before obstacles'],
                ['retract_lift_above', 'Only lift above'], ['retract_lift_below', 'Only lift below'],
            ]],
            ['Retraction', [
                ['retract_length', 'Length'], ['retract_speed', 'Retraction speed'], ['deretract_speed', 'Deretraction speed'],
                ['retract_restart_extra', 'Extra length on restart'], ['retract_before_travel', 'Shortest travel after retraction'],
                ['retract_layer_change', 'Retract on layer change'], ['wipe', 'Wipe while retracting'], ['retract_before_wipe', 'Retract amount before wipe'],
            ]],
            ['Retraction when the tool is off', [
                ['retract_length_toolchange', 'Length'], ['retract_restart_extra_toolchange', 'Extra length on restart'],
            ]],
            ['Preview', [['extruder_colour', 'Extruder colour']]],
        ]),
        page('Single extruder multi-material', [
            ['Setup', [
                ['single_extruder_multi_material', 'Single extruder multi-material'], ['single_extruder_multi_material_priming', 'Prime all extruders'],
                ['cooling_tube_retraction', 'Cooling tube position'], ['cooling_tube_length', 'Cooling tube length'],
                ['parking_pos_retraction', 'Parking position'], ['extra_loading_move', 'Extra loading distance'],
                ['multimaterial_purging', 'Purging volume'], ['high_current_on_filament_swap', 'High extruder current on filament swap'],
            ]],
        ]),
        page('Custom g-code', [
            ['Start g-code', [['start_gcode', 'Start g-code'], ['autoemit_temperature_commands', 'Emit temperature commands automatically']]],
            ['End g-code', [['end_gcode', 'End g-code']]],
            ['Before layer change', [['before_layer_gcode', 'Before layer change g-code']]],
            ['After layer change', [['layer_gcode', 'After layer change g-code']]],
            ['Tool change', [['toolchange_gcode', 'Tool change g-code']]],
            ['Between objects', [['between_objects_gcode', 'Between objects g-code']]],
            ['Colour change', [['color_change_gcode', 'Colour change g-code']]],
            ['Pause print', [['pause_print_gcode', 'Pause print g-code']]],
            ['Template', [['template_custom_gcode', 'Template custom g-code']]],
        ]),
        page('Notes', [['Notes', [['printer_notes', 'Notes']]]]),
    ],
};

/**
 * Left out on purpose, with why: these are never shown, never taken as per-print settings and never sent.
 * Keys the slicer lists for its command line only (not profile settings) are left out the same way.
 */
export const LEFT_OUT: { match: RegExp; why: string }[] = [
    { match: /^(host_type|print_host|printhost_.*|physical_printer_.*)$/, why: 'needs the network or a printer host' },
    { match: /^post_process$/, why: 'runs other programs on the g-code' },
    { match: /^(printer_technology|sla_.*|material_.*)$/, why: 'resin (SLA) printing, not done here' },
    { match: /^binary_gcode$/, why: 'always off: the layer preview reads text g-code' },
    { match: /^(bed_custom_model|bed_custom_texture)$/, why: 'only decorates the slicer\'s own 3D view' },
    { match: /^(thumbnails|thumbnails_format)$/, why: 'the slicer draws thumbnails only in its own window, never from the command line' },
    { match: /^(printer_model|printer_variant|printer_vendor|inherits|compatible_.*|.*_settings_id|preset_names?|default_.*_profile)$/, why: 'names entries of the slicer\'s own profile library' },
    { match: /^(solid_layers|solid_min_thickness|extruder|after_layer_gcode)$/, why: 'a command-line shortcut for other settings, not a setting of its own' },
];

export function leftOut(key: string): string | null {
    return LEFT_OUT.find((l) => l.match.test(key))?.why ?? null;
}

/** Where a key no page of ours lists goes ("More" at the end of that page); the rest go to Print settings > Advanced. */
const MORE_PLACES: [RegExp, PrintProfileKind, string][] = [
    [/^filament_/, 'filament', 'Advanced'],
    [/^machine_/, 'printer', 'Machine limits'],
    [/^(retract_|deretract_|travel_lift|travel_ramping|travel_max_lift|travel_slope|wipe$|nozzle_|extruder_offset|extruder_colour)/, 'printer', 'Extruder 1'],
    [/(^|_)gcode$/, 'printer', 'Custom g-code'],
];

export interface ResolvedLayout {
    pages: ProfileLayout;
    /** The kind of profile every shown key belongs to. */
    kindOf: Record<string, PrintProfileKind>;
    /** Keys our table places on its pages, and keys added under "More". */
    placed: number;
    more: number;
}

/** Our layout fitted to a catalogue: keys it does not know dropped, keys no page lists added under "More". */
export function resolveLayout(catalogue: OptionCatalogue, layout: ProfileLayout = PRINT_LAYOUT): ResolvedLayout {
    const known = new Set(catalogue.options.map((o) => o.key));
    const kindOf: Record<string, PrintProfileKind> = {};
    const pages = {} as ProfileLayout;
    let placed = 0;
    for (const [kind, kindPages] of Object.entries(layout) as [PrintProfileKind, LayoutPage[]][]) {
        pages[kind] = kindPages.map((p) => ({
            title: p.title,
            groups: p.groups.map((g) => ({ title: g.title, rows: g.rows.filter((r) => known.has(r.key) && !(r.key in kindOf) && !leftOut(r.key)) }))
                .filter((g) => g.rows.length),
        })).filter((p) => p.groups.length);
        for (const p of pages[kind]) {
            for (const g of p.groups) {
                for (const r of g.rows) {
                    kindOf[r.key] = kind;
                    placed++;
                }
            }
        }
    }
    let more = 0;
    for (const option of catalogue.options) {
        if (option.key in kindOf || leftOut(option.key)) {
            continue;
        }
        const [, kind, title] = MORE_PLACES.find(([m]) => m.test(option.key)) ?? [null, 'process' as PrintProfileKind, 'Advanced'];
        let target = pages[kind].find((p) => p.title === title);
        if (!target) {
            target = { title, groups: [] };
            pages[kind].push(target);
        }
        let group = target.groups.find((g) => g.title === 'More');
        if (!group) {
            group = { title: 'More', rows: [] };
            target.groups.push(group);
        }
        group.rows.push({ key: option.key, label: plainLabel(option.key) });
        kindOf[option.key] = kind;
        more++;
    }
    return { pages, kindOf, placed, more };
}

/** "support_material_xy_spacing" as "Support material xy spacing": the label of a key our table does not name. */
export const plainLabel = (key: string): string => {
    const words = key.replace(/_/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Every key of a layout, in order (for checks). */
export const layoutKeys = (layout: ProfileLayout = PRINT_LAYOUT): string[] =>
    Object.values(layout).flatMap((pages) => pages.flatMap((p) => p.groups.flatMap((g) => g.rows.map((r) => r.key))));

// ---- Values in .ini form -------------------------------------------------------------------------------------------

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** The slicer's escapes in one-line values: a line break is written \n, a backslash \\. */
export function iniToText(value: string): string {
    return value.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c));
}

export function textToIni(text: string): string {
    return text.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n');
}

const STRING_ITEMS = new Set<OptionItemType>(['string', 'text', 'enum']);

/** The values of a list: numbers and points split at commas, texts at semicolons (each maybe "quoted"). */
export function listItems(value: string, item: OptionItemType): string[] {
    if (!STRING_ITEMS.has(item)) {
        return value.split(',').map((v) => v.trim());
    }
    const out: string[] = [];
    let at = 0;
    while (at <= value.length) {
        if (value[at] === '"') {
            let text = '';
            at++;
            while (at < value.length && value[at] !== '"') {
                if (value[at] === '\\' && at + 1 < value.length) {
                    text += value[at] + value[at + 1];
                    at += 2;
                } else {
                    text += value[at++];
                }
            }
            out.push(text.replace(/\\"/g, '"'));
            at = value.indexOf(';', at);
            at = at < 0 ? value.length + 1 : at + 1;
        } else {
            const end = value.indexOf(';', at);
            out.push(value.slice(at, end < 0 ? value.length : end));
            at = end < 0 ? value.length + 1 : end + 1;
        }
    }
    return out;
}

export function joinList(items: string[], item: OptionItemType): string {
    if (!STRING_ITEMS.has(item)) {
        return items.join(',');
    }
    // Quoted when the slicer would quote it: anything but plain words.
    return items.map((v) => (/^[\w.#+-]*$/.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`)).join(';');
}

/** Lists that are one setting, not a value per extruder: edited as a whole, in .ini form. */
export const WHOLE_LISTS = new Set(['gcode_substitutions', 'wiping_volumes_matrix', 'colorprint_heights']);

/**
 * A list with its first value changed: every value when they were all the same (machine limits for both modes, one
 * value per extruder of a printer with one), else only the first.
 */
export function withFirstItem(value: string, item: OptionItemType, first: string): string {
    const items = listItems(value, item);
    const same = items.every((v) => v === items[0]);
    return joinList(same ? items.map(() => first) : [first, ...items.slice(1)], item);
}

const isNumber = (v: string) => NUMBER.test(v.trim());

function itemProblem(type: OptionItemType, value: string, choices?: string[]): string | null {
    const v = value.trim();
    switch (type) {
        case 'bool':
            return v === '0' || v === '1' ? null : 'must be 0 (off) or 1 (on)';
        case 'int':
            return /^[-+]?\d+$/.test(v) ? null : 'must be a whole number';
        case 'float':
            return isNumber(v) ? null : 'must be a number';
        case 'percent':
            return /%$/.test(v) && isNumber(v.slice(0, -1)) ? null : 'must be a percentage such as 20%';
        case 'floatOrPercent':
            return isNumber(v.replace(/%$/, '')) ? null : 'must be a number, or a percentage such as 50%';
        case 'enum':
            return choices?.includes(v) ? null : `must be one of ${(choices ?? []).join(', ')}`;
        case 'point':
            return /^[-+]?[\d.]+x[-+]?[\d.]+$/.test(v) && v.split('x').every(isNumber) ? null : 'must be a point written XxY, such as 0x0';
        default:
            return null;
    }
}

/** What is wrong with a value (in .ini form) of an option, in plain words, or null. */
export function optionValueProblem(option: PrintOption, value: string, label = option.key): string | null {
    if (/[\r\n]/.test(value)) {
        return `${label} must be on one line (write a line break as \\n)`;
    }
    if (option.nullable && value.trim() === 'nil') {
        return null;
    }
    const say = (why: string | null) => (why ? `${label}: "${value}" ${why}` : null);
    if (option.type === 'points') {
        const points = value.split(',');
        return say(points.length >= 3 && points.every((p) => !itemProblem('point', p)) ? null : 'must be at least three corners written XxY, such as 0x0,200x0,200x200,0x200');
    }
    if (option.type === 'list') {
        const item = option.item ?? 'string';
        const items = listItems(value, item);
        for (const v of items) {
            if (option.nullable && v.trim() === 'nil') {
                continue;
            }
            const why = itemProblem(item, v, option.choices);
            if (why) {
                return say(items.length > 1 ? `has a value that ${why}` : why);
            }
        }
        return null;
    }
    return say(itemProblem(option.type, value, option.choices));
}

/** The four per-print settings the job holds as its own fields (PrintOverrides), by their slicer keys. */
export const TYPED_OVERRIDE_KEYS: Record<string, string> = {
    layer_height: 'layer height', fill_density: 'infill', support_material: 'supports', support_material_auto: 'supports', brim_width: 'brim',
};

/** What is wrong with a per-print setting (`overrides.more`), or null: it must be a known print or filament setting. */
export function overrideProblem(key: string, value: string, catalogue: OptionCatalogue, kindOf: Record<string, PrintProfileKind>): string | null {
    const why = leftOut(key);
    if (why) {
        return `${key} cannot be set here (${why})`;
    }
    const option = catalogue.options.find((o) => o.key === key);
    if (!option) {
        return `There is no setting "${key}" in PrusaSlicer ${catalogue.version}`;
    }
    if (TYPED_OVERRIDE_KEYS[key]) {
        return `Set ${key} with the ${TYPED_OVERRIDE_KEYS[key]} setting of this print`;
    }
    if (kindOf[key] === 'printer') {
        return `${key} is a printer setting: change it in the printer profile instead`;
    }
    return optionValueProblem(option, value);
}
