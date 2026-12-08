# CAM option screens

What every CAM operation form holds: its tabs, the sections on each tab and the options in them, in the order they
stand. It is the checklist for building the forms; docs/CAM_REFERENCE.md says how each option behaves once its form is
built, and docs/CAM_PLAN.md gives the order of work.

## Field-by-field layouts

This file gives each form's tabs, sections and option names. The exact layout of every form, field by field (which
section, what order, what kind of control, what each tick reveals, the values pictured, and what is still
uncertain), is in two companion files:

- docs/CAM_FORMS_2D.md: Drill Wizard, Drill, Manual NC, Probe, Face, 2D Adaptive Clearing, 2D Pocket, 2D Contour,
  Slot, Thread, Circular, Bore, Trace.
- docs/CAM_FORMS_3D_TURNING.md: the 3D, multi-axis and turning forms, with the parts they share written out once.

Build a form from its layout there; where the two disagree with this file, they are the later and closer reading.

## Where this comes from

- **The owner's screens** (HSMWorks 2018 R3, pictures in `~/Pictures/Screenshots`, 2026-12-04, with a
  copy in `~/.local/share/jarvis-studio-reference/owner-screens`): Drill Wizard, Drill,
  Manual NC, Probe, Face, 2D Adaptive Clearing and 2D Pocket. These count first where sources differ.
- **The installed manual** (help for 2018 R1, read from the VM disk on 2026-12-03): every operation's page lists its
  options tab by tab and pictures each tab. A copy is kept outside the repository, in
  `~/.local/share/jarvis-studio-reference/hsmworks-help` (pictures `PMPStrategy<name>_<tab>.png`). Nothing of it is
  copied here: only the names of the options, which a form with the same options has to carry.
- The manual is two releases older than the owner's program, so a form may have gained an option since. Seen so far:
  Wrap Toolpath on 2D Pocket, "Always use high feed" in list R, Probe in the drill cycles.

## How to read an entry

- **Sections** are the collapsible boxes of a tab, top to bottom. "(tick)" means the section has a tick of its own in
  its title bar and its options are greyed until it is ticked.
- **Options** follow in form order. "(tick)" is a tick box, "[a | b]" a list with all its values, "(list)" a list
  whose values are not known yet, "(list; seen: a)" a list of which only the values shown in a picture are known.
  Anything else is a number box, most of them shown with an icon and no label, the name appearing as a tooltip.
- The manual names every option a form can show. Many appear only once the tick above them is set (the fields under
  Multiple depths, Finishing passes, Lead-in and so on), so a form at its defaults shows fewer than are listed.
- Tick states and values are not given as defaults here, except where read from the owner's screens: the manual's
  pictures show worked examples, not fresh forms.
- Selection boxes are not in the manual's lists. Each section named Model, Stock Contours, Contours, Faces, Holes,
  Centers, Grooves, Chamfers, Threads, Entry Position(s) and Pre-Drilled Position(s) holds one, most with a Reverse
  button and the ticks Tangent propagation and Propagate along Z.

## Shared lists

- **List C, coolant:** Disabled, Flood, Mist, Through Tool, Air, Air Through Tool, Suction, Flood and Mist, Flood and
  Through Tool. Shown: Flood.
- **List H, height reference:** From Retract Height, From Feed Height, From Top, From Bottom, From Model Top, From
  Model Bottom, From Stock Top, From Stock Bottom, From Contour, From Selection, Absolute (From Origin). A height
  cannot refer to itself or to one above it in the chain, so each list leaves those out. Hole operations add From
  Hole Top and From Hole Bottom; Probe adds From Probing Surface Top. Each height is a list plus an offset; From
  Contour and From Selection add a selection box.
- **List R, rapid moves:** Preserve rapid movement, Preserve axial and radial rapid movement, Preserve axial rapid
  movement, Preserve radial rapid movement, Preserve single axis rapid movement, Always use high feed. The High
  Feedrate box belongs to it.
- **List D, cutting direction:** Climb, Conventional; Both Ways as well on Face and on the forms that can cut in both
  directions.
- **List O, tool orientation:** on the owner's screens the list shows "Use Origin & Orientation" with two selection
  boxes (origin, orientation) under it, all greyed until Tool Orientation is ticked. The manual names three values
  instead: Use WCS, Use Point & Plane, Use Coordinate System. The full list on the owner's version is not seen yet.
- **Compensation type:** In Computer, In Control, Wear, Inverse Wear.
- **Transition method:** No contact, Straight line, Smooth.
- **Ramp type:** Predrill, Plunge, Zig-Zag, Profile, Smooth Profile, Helix.

## Shared sections

- **Stock to Leave:** radial (wall) and axial (floor) amounts. Face has the axial one only.
- **Smoothing:** one tolerance.
- **Feed Optimization:** maximum directional change, reduced feed radius, reduced feed distance, reduced feedrate,
  Only inner corners (tick).
- **Fillets** (3D): one fillet radius.
- **Shaft & Holder** (3D): mode list, Use shaft with a clearance, Use holder with a clearance.
- **Tool** (first tab): the section's title names the chosen tool ("Tool: None" until one is picked); a Library...
  button opens the tool library; Drill Wizard also has a libraries list ("All Libraries").

## Drilling

### Drill Wizard

Three tabs. Owner's screens.

- **Tool.** Sections: Tool. Options: libraries list (All Libraries); Library... button.
- **Geometry.** Sections: Tool Orientation (tick, off); Holes; Ordering. Options: tool orientation (list O); *Holes:*
  Tool orientation mode (list; seen: 3+2 axis); Limit angle (tick, off), with a minimum and maximum angle; Limit
  diameter (tick, off), with a minimum and maximum diameter; Include drilled holes (tick, on); Include bored holes
  (tick, on); Include through holes (tick, on); *Ordering:* Minimize tool axis changes (tick, on); Minimize tool
  changes (tick, on); Minimize distance (tick, on). The manual also names Include split holes and Include fillets,
  which the owner's screen does not show.
- **Heights.** Sections: Heights. Clearance height (From Retract Height, 10 mm); Retract height (From Stock Top,
  5 mm); Feed height (From Top, 5 mm); Top (From Hole Top, 0 mm); Bottom (From Hole Bottom, 0 mm).

### Drill

Four tabs. Owner's screens, with the cycle fields from the manual.

- **Tool.** Sections: Tool; Feed & Speed. Options: Library... button; Coolant (list C); Spindle speed (5000 rpm);
  Surface speed; Ramp spindle speed; Plunge feedrate (1000 mm/min); Retract feedrate (1000 mm/min); Feed per
  revolution (0.2 mm).
- **Geometry.** Sections: Holes; Tool Orientation (tick, off). Options: hole selection box with move-up and move-down
  buttons; Select same diameter (tick, off); Auto-merge hole segments (tick, off); Order by depth (tick, off);
  Optimize order (tick, on); Order inside-out (tick, off); tool orientation (list O).
- **Heights.** Sections: Heights. As Drill Wizard, plus Drill tip through bottom (tick, off).
- **Cycle.** Sections: Cycle. Options: cycle type [Drilling - rapid out | Counter boring - dwell and rapid out | Chip
  breaking - partial retract | Deep drilling - full retract | Break through drilling | Guided deep drilling - gun
  drilling | Tapping | Left tapping | Right tapping | Tapping with chip breaking | Reaming - feed out | Boring -
  dwell and feed out | Stop boring - stop and rapid out | Fine boring - shift | Back-boring | Circular pocket
  milling | Bore milling | Thread milling | Probe]. The fields under the list change with the cycle. Between them
  the cycles use: Threading (list); Incremental depth; Pecking depth; Pecking depth reduction; Minimum pecking
  depth; Accumulated pecking depth; Pitch; Chip break distance; Back boring distance; Dwell before retract (tick);
  Dwelling period; Boring shift; Spindle shift orientation; Diameter; Use multiple steps (tick); Number of steps;
  Stepover; Direction (list); Repeat pass (tick). Which cycle shows which field is seen for one cycle only (chip
  breaking: pecking depth, reduction, minimum, accumulated, chip break distance, dwell before retract, dwelling
  period); the break-through and gun-drilling cycles are newer than the manual.

### Manual NC

One tab. Owner's screen and the manual.

- **Manual NC.** One list: Comment, Stop, Optional Stop, Dwell, Tool Break Control, Measure Tool, Start Chip
  Transport, Stop Chip Transport, Open Door, Close Door, Calibrate, Verify, Clean, Action, Print Message, Display
  Message, Alarm, Alert, Pass Through, Force Tool Change, Call Program. Shown: Comment. The field under the list
  depends on the entry (a text for Comment, a time for Dwell); the others are not seen yet.

### Probe

Three tabs. Owner's screens only: the manual has no page for it.

- **Tool.** Sections: Tool; Feed & Speed. Options: Library... button; Lead-in feedrate (1000 mm/min).
- **Geometry.** Sections: Geometry. Options: Probe Surface(s) selection box; Probe Type [X single surface | Y single
  surface | Z single surface | X pocket | X pocket with island | X web | Y pocket | Y pocket with island | Y web | X
  single surface angle | Y single surface angle | Internal corner | Outer corner | Circular bore | Circular bore with
  island | Circular boss | Rectangular pocket | Rectangular pocket with island | Rectangular boss], shown Z single
  surface; Clearance (10 mm); Overtravel (10 mm).
- **Heights.** Sections: Heights. Clearance height (From Retract Height, 150 mm); Retract height (From Stock Top,
  5 mm); Bottom (From Probing Surface Top, 0 mm).

## 2D Milling

### Face

- **Tool.** Sections: Tool; Feed & Speed. Options: Coolant (list C); Spindle Speed; Surface Speed; Ramp Spindle Speed;
  Cutting Feedrate; Feed per Tooth; Lead-In Feedrate; Lead-Out Feedrate; Ramp Feedrate; Plunge Feedrate; Retract
  Feedrate; Feed per Revolution.
- **Geometry.** Sections: Stock Contours (tick); Tool Orientation (tick). Options: Chaining Tolerance; Tool
  Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights.** Sections: Heights. Options: Clearance height mode (list H); Clearance height reference; Clearance
  height offset; Retract height mode (list H); Retract height reference; Retract height offset; Feed height mode (list
  H); Feed height reference; Feed height offset; Top mode (list H); Top reference; Top offset; Bottom mode (list H);
  Bottom reference; Bottom offset.
- **Passes.** Sections: Face; Stock to Leave (tick). Options: Tolerance; Stepover; Pass Direction; Pass Extension;
  Stock Offset; Multiple Depths (tick); Maximum Roughing Stepdown; Finishing step (tick); Finishing Stepdown; Finish
  Feedrate; Direction (list D); From other side (tick); Axial (Floor) Stock to Leave.
- **Linking.** Sections: Linking; Leads & Transitions. Options: High Feedrate Mode (list R); High Feedrate; Allow
  Rapid Retract (tick); Keep Tool Down (tick); Maximum Stay-Down Distance; Lead-In (Entry) (tick); Vertical Lead-In
  Radius; Lead-Out (Exit) (tick); Same as Lead-In (tick); Vertical Lead-Out Radius; *Transition method:*; Connection
  Type [Curve | Straight line].

### 2D Adaptive Clearing

- **Tool:** same as Face.
- **Geometry.** Sections: Model; Stock Contours; Tool Orientation (tick). Options: Machine Cavities (tick); Chaining
  Tolerance; Tool Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights.** Sections: Heights. Options: Clearance height mode (list H); Clearance height reference; Clearance
  height offset; Retract height mode (list H); Retract height reference; Retract height offset; Top mode (list H); Top
  reference; Top offset; Bottom mode (list H); Bottom reference; Bottom offset.
- **Passes.** Sections: 2D Adaptive Clearing; Stock to Leave (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Optimal Load; Minimum Cutting Radius; Multiple Depths (tick); Maximum Roughing Stepdown; Fine
  Stepdown; Wall Taper Angle; Round Walls (tick); Use Slot Clearing (tick); Slot Clearing Width; Order by Depth
  (tick); Direction (list D); Radial (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Smoothing Filter Tolerance;
  Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: High Feedrate Mode (list R); High Feedrate; Allow Rapid Retract (tick); Maximum Stay-Down Distance; Lift
  Height; No-Engagement Feedrate; *Lead in/out:*; Horizontal Lead In/Out Radius; Vertical Lead In/Out Radius;
  *Ramping:*; Ramp Type (list; seen: Helix, Profile); Ramping Angle (deg); Ramp Clearance Height; Helical Ramp
  Diameter; Minimum Ramp Diameter.

### 2D Pocket

- **Tool:** same as Face.
- **Geometry.** Sections: Model; Stock Contours (tick); Tool Orientation (tick); Rest Machining (tick); Wrap Toolpath
  (tick, seen on the owner's screen only). Options: Tool Orientation Selection (list O); Reverse Z-axis (tick); Rest
  Material Tool Diameter; Rest Material Tool Corner Radius; Rest Material Stock to Leave.
- **Heights:** same as Face.
- **Passes.** Sections: 2D Pocket; Stock to Leave (tick); Smoothing (tick); Feed Optimization (tick). Options:
  Compensation Type [In Computer | In Control | Wear | Inverse Wear]; Tolerance; Minimum Cutting Radius; *Passes:*;
  Maximum Stepover; Allow stepover cusps (tick); Smoothing Deviation; Finishing Smoothing Deviation; Finishing Passes
  (tick); Number of Finishing Passes; Stepover; Leads on all Finishing Passes (tick); Finishing Overlap; Repeat
  finishing pass (tick); Finish Feedrate; Compensation Radius Allowance; Fragment Extension Distance; Multiple Depths
  (tick); Maximum Roughing Stepdown; Finishing Stepdowns; Finishing Stepdown; Wall Taper Angle; Finish Only at Final
  Depth (tick); Use even stepdowns (tick); Order by Depth (tick); Order by step (tick); Preserve order (tick); Both
  ways (tick); Radial (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Smoothing Filter Tolerance; Maximum
  Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: High Feedrate Mode (list R); High Feedrate; Allow Rapid Retract (tick); Safe Distance; Keep Tool Down
  (tick); Maximum Stay-Down Distance; Lift Height; Lead-In (Entry) (tick); Horizontal Lead-In Radius; Lead-In Sweep
  Angle; Linear Lead-In Length; Perpendicular (tick); Vertical Lead-In Radius; Lead-Out (Exit) (tick); Same as Lead-In
  (tick); Horizontal Lead-Out Radius; Lead-Out Sweep Angle; Linear Lead-Out Distance; Perpendicular (tick); Vertical
  Lead-Out Radius; *Ramping:*; Ramp Type (list; seen: Helix, Profile); Ramping Angle (deg); Maximum Ramp Stepdown;
  Ramp Clearance Height; Ramp Radial Clearance; Helical Ramp Diameter; Minimum Ramp Diameter.

### 2D Contour

- **Tool:** same as Face.
- **Geometry.** Sections: Model; Stock Contours (tick); Tool Orientation (tick); Rest Machining (tick). Options:
  Tangential Extension Distance; Separate tangential end extension (tick); Tangential End Extension Distance; Tool
  Orientation Selection (list O); Reverse Z-axis (tick); Rest Material Tool Diameter; Rest Material Tool Corner
  Radius; Rest Material Stock to Leave.
- **Heights:** same as Face.
- **Passes.** Sections: 2D Contour; Stock to Leave (tick); Smoothing (tick); Feed Optimization (tick). Options:
  Compensation Type [In Computer | In Control | Wear | Inverse Wear]; Tolerance; Minimum Cutting Radius; Finishing
  Smoothing Deviation; Multiple Finishing Passes (tick); Number of Finishing Passes; Stepover; Leads on all Finishing
  Passes (tick); Finishing Overlap; Repeat finishing pass (tick); Finish Feedrate; Lead End Distance; Compensation
  Radius Allowance; Make sharp corners (tick); Outer corner mode (list); Roughing Passes (tick); Maximum Stepover;
  Smoothing Deviation; Number of Stepovers; Fragment Extension Distance; Tangential Fragment Extension Distance;
  Multiple Depths (tick); Maximum Roughing Stepdown; Finishing Stepdowns; Finishing Stepdown; Wall Taper Angle; Finish
  Only at Final Depth (tick); Use even stepdowns (tick); Order by Depth (tick); Chamfer (tick); Chamfer Width; Chamfer
  Tip Offset; Chamfer Width; Chamfer Depth; Use Thin Wall (tick); Thin Wall Width; Order by islands (tick); Order by
  step (tick); Preserve order (tick); Both ways (tick); Radial (Wall) Stock to Leave; Axial (Floor) Stock to Leave;
  Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced
  Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: High Feedrate Mode (list R); High Feedrate; Allow Rapid Retract (tick); Safe Distance; Keep Tool Down
  (tick); Maximum Stay-Down Distance; Lift Height; Lead-In (Entry) (tick); Horizontal Lead-In Radius; Lead-In Sweep
  Angle; Linear Lead-In Length; Perpendicular (tick); Vertical Lead-In Radius; Lead-Out (Exit) (tick); Same as Lead-In
  (tick); Horizontal Lead-Out Radius; Lead-Out Sweep Angle; Linear Lead-Out Distance; Perpendicular (tick); Vertical
  Lead-Out Radius; Ramp (tick); Ramping Angle (deg); Maximum Ramp Stepdown; Ramp Clearance Height; Helical Ramp
  Diameter; Minimum Ramp Diameter.

### Slot

- **Tool:** same as Face.
- **Geometry.** Sections: Model; Tool Orientation (tick). Options: Tool Orientation Selection (list O); Reverse Z-axis
  (tick).
- **Heights:** same as Face.
- **Passes.** Sections: Slot; Stock to Leave (tick); Smoothing (tick); Feed Optimization (tick). Options: Tolerance;
  Repeat finishing pass (tick); Tangential Fragment Extension Distance; Multiple Depths (tick); Maximum Roughing
  Stepdown; Backoff Distance; Preserve order (tick); Axial (Floor) Stock to Leave; Smoothing Filter Tolerance; Maximum
  Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: High Feedrate Mode (list R); High Feedrate; Allow Rapid Retract (tick); Safe Distance; Maximum Stay-Down
  Distance; *Ramping:*; Ramp Type (list; seen: Helix, Profile); Ramping Angle (deg); Maximum Ramp Stepdown; Ramp
  Clearance Height.

### Thread

- **Tool:** same as Face.
- **Geometry.** Sections: Model (with a Flip Side button); Tool Orientation (tick). Options: Tool Orientation
  Selection (list O); Reverse Z-axis (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Thread; Stock to Leave (tick). Options: Pitch diameter offset; Threading Hand (list; seen:
  Right handed); Thread Pitch; Multiple passes (tick); Number of Stepovers; Stepover; Do multiple threads (tick);
  Number of Threads; Compensation Type [In Computer | In Control | Wear | Inverse Wear]; Direction (list D); Repeat
  finishing pass (tick); Radial (Wall) Stock to Leave.
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: High Feedrate Mode (list R);
  High Feedrate; Safe Distance; Use helical leads (tick); Horizontal Lead In/Out Radius; Linear Lead Length; Vertical
  Lead In/Out Radius; Lead to center (tick).

### Circular

- **Tool:** same as Face.
- **Geometry:** same as Thread.
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Circular; Stock to Leave (tick). Options: Multiple passes (tick); Number of Stepovers;
  Stepover; Compensation Type [In Computer | In Control | Wear | Inverse Wear]; Multiple Depths (tick); Maximum
  Roughing Stepdown; Use even stepdowns (tick); Direction (list D); Repeat finishing pass (tick); Radial (Wall) Stock
  to Leave.
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: High Feedrate Mode (list R);
  High Feedrate; Safe Distance; Horizontal Lead In/Out Radius; Linear Lead Length; Vertical Lead In/Out Radius; Lead
  to center (tick).

### Bore

- **Tool:** same as Face.
- **Geometry:** same as Thread.
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Bore; Stock to Leave (tick). Options: Thread Pitch; Multiple passes (tick); Number of
  Stepovers; Stepover; Finishing Passes (tick); Stepover; Compensation Type [In Computer | In Control | Wear | Inverse
  Wear]; Direction (list D); Repeat finishing pass (tick); Radial (Wall) Stock to Leave.
- **Linking:** same as Circular.

### Trace

- **Tool.** Sections: Tool; Feed & Speed. Options: Coolant (list C); Spindle Speed; Surface Speed; Cutting Feedrate;
  Feed per Tooth; Lead-In Feedrate; Lead-Out Feedrate; Ramp Feedrate; Plunge Feedrate; Retract Feedrate; Feed per
  Revolution.
- **Geometry.** Sections: Contours; Tool Orientation (tick). Options: Chaining Tolerance; Tool Orientation Selection
  (list O); Reverse Z-axis (tick).
- **Heights.** Sections: Heights. Options: Clearance height mode (list H); Clearance height reference; Clearance
  height offset; Retract height mode (list H); Retract height reference; Retract height offset; Feed height mode (list
  H); Feed height reference; Feed height offset.
- **Passes.** Sections: Trace; Stock to Leave (tick); Smoothing (tick); Feed Optimization (tick). Options: Tolerance;
  Compensation Direction (list; seen: Center); Maximum Angle (deg); Axial Offset; Repeat finishing pass (tick); Pass
  Extension; Axial Offset Passes (tick); Maximum Roughing Stepdown; Number of Stepdowns; Order by Depth (tick);
  Up/Down Milling (list; seen: Don't Care); Up/Down Shallow Angle; Both ways (tick); Radial (Wall) Stock to Leave;
  Axial (Floor) Stock to Leave; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced
  Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions. Options: Retraction Policy (list; seen: Full Retraction,
  Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Safe Distance; Keep Tool Down
  (tick); Maximum Stay-Down Distance; Lead-In (Entry) (tick); Vertical Lead-In Radius; Lead-Out (Exit) (tick); Same as
  Lead-In (tick); Vertical Lead-Out Radius.


## 3D Milling

### Adaptive Clearing

- **Tool.** Sections: Tool; Shaft & Holder (tick); Feed & Speed. Options: Coolant (list C); Shaft and holder mode
  (list; seen: Pull away); Use shaft (tick); Shaft Clearance; Use holder (tick); Holder Clearance; Spindle Speed;
  Surface Speed; Ramp Spindle Speed; Cutting Feedrate; Feed per Tooth; Lead-In Feedrate; Lead-Out Feedrate; Ramp
  Feedrate; Plunge Feedrate; Retract Feedrate; Feed per Revolution.
- **Geometry.** Sections: Machining Boundary; Stock Contours; Rest Machining (tick); Tool Orientation (tick); Model
  (tick). Options: Machining Boundary; Silhouette Aperture; Tool Containment (list; seen: Tool Center on Boundary,
  Tool Outside Boundary); Additional Offset; Rest Material Source (list; seen: From Job Stock, From Previous
  Operation(s)); Rest material file; From job stock (tick); Rest Material Operation; Union of all Dependent Operations
  (tick); Include all Previous Operations (tick); Rest Material Tool Diameter; Rest Material Tool Corner Radius; Rest
  Material Tool Taper Angle; Rest Material Shoulder Length; Rest Material Stock to Leave; Rest Material Adjustment
  (list; seen: Ignore cusps); Rest Material Adjustment Offset; Tool Orientation Selection (list O); Reverse Z-axis
  (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Adaptive Clearing; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization
  (tick). Options: Tolerance; Optimal Load; Minimum Cutting Radius; Maximum Roughing Stepdown; Fine Stepdown; Machine
  Shallow Areas (tick); Minimum Shallow Stepdown; Maximum Shallow Stepover; Flat Area Detection (tick); Machine
  Cavities (tick); Use Slot Clearing (tick); Slot Clearing Width; Order by Depth (tick); Direction (list D); Radial
  (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional
  Change; Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: Retraction Policy (list; seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode
  (list R); High Feedrate; Allow Rapid Retract (tick); Maximum Stay-Down Distance; Lift Height; No-Engagement
  Feedrate; *Lead in/out:*; Horizontal Lead In/Out Radius; Vertical Lead In/Out Radius; *Ramping:*; Ramp Type (list;
  seen: Helix, Profile); Ramping Angle (deg); Ramp Clearance Height; Helical Ramp Diameter; Minimum Ramp Diameter.

### Pocket Clearing

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Machining Boundary; Stock Contours (tick); Rest Machining (tick); Tool Orientation (tick);
  Model (tick). Options: Machining Boundary; Silhouette Aperture; Tool Containment (list; seen: Tool Center on
  Boundary, Tool Outside Boundary); Additional Offset; Rest Material Source (list; seen: From Job Stock, From Previous
  Operation(s)); Rest material file; From job stock (tick); Rest Material Operation; Union of all Dependent Operations
  (tick); Include all Previous Operations (tick); Rest Material Tool Diameter; Rest Material Tool Corner Radius; Rest
  Material Tool Taper Angle; Rest Material Shoulder Length; Rest Material Stock to Leave; Rest Material Adjustment
  (list; seen: Ignore cusps); Rest Material Adjustment Offset; Tool Orientation Selection (list O); Reverse Z-axis
  (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Pocket Clearing; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization
  (tick). Options: Tolerance; Corner Deviation; Minimum Cutting Radius; Manual Stepover (tick); Maximum Stepover;
  Minimum Stepover; Allow stepover cusps (tick); Maximum Roughing Stepdown; Machine Shallow Areas (tick); Minimum
  Shallow Stepdown; Maximum Shallow Stepover; Flat Area Detection (tick); Order by Depth (tick); Direction (list D);
  Minimum Diameter; Minimum Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor)
  Stock to Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced
  Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: Retraction Policy (list; seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode
  (list R); High Feedrate; Allow Rapid Retract (tick); Safe Distance; Maximum Stay-Down Distance; Lift Height; *Lead
  in (entry):*; Horizontal Lead-In Radius; Vertical Lead-In Radius; *Lead out (exit):*; Horizontal Lead-Out Radius;
  Vertical Lead-Out Radius; *Ramping:*; Ramp Type (list; seen: Helix, Profile); Ramping Angle (deg); Maximum Ramp
  Stepdown; Ramp Clearance Height; Ramp Radial Clearance; Helical Ramp Diameter; Minimum Ramp Diameter.

### Horizontal

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Machining Boundary; Tool Orientation (tick); Model (tick). Options: Machining Boundary;
  Silhouette Aperture; Tool Containment (list; seen: Tool Center on Boundary, Tool Outside Boundary); Additional
  Offset; Tool Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Horizontal; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Corner Deviation; Minimum Cutting Radius; Manual Stepover (tick); Maximum Stepover; Minimum
  Stepover; Allow stepover cusps (tick); Axial Offset Passes (tick); Maximum Roughing Stepdown; Number of Stepdowns;
  Order by Depth (tick); Direction (list D); Radial (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Fillet
  Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced
  Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick); Pre-Drilled Position(s) (tick).
  Options: Retraction Policy (list; seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode
  (list R); High Feedrate; Allow Rapid Retract (tick); Safe Distance; Maximum Stay-Down Distance; Lift Height; *Lead
  in (entry):*; Horizontal Lead-In Radius; Vertical Lead-In Radius; *Lead out (exit):*; Horizontal Lead-Out Radius;
  Vertical Lead-Out Radius; *Ramping:*; Ramp Type (list; seen: Helix, Profile); Ramping Angle (deg); Maximum Ramp
  Stepdown; Ramp Clearance Height; Ramp Radial Clearance; Helical Ramp Diameter; Minimum Ramp Diameter; Allow plunging
  outside stock (tick).

### Contour

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Machining Boundary; Slope (tick); Rest Machining (tick); Tool Orientation (tick); Model
  (tick); Check Surfaces (tick). Options: Machining Boundary; Silhouette Aperture; Tool Containment (list; seen: Tool
  Center on Boundary, Tool Outside Boundary); Additional Offset; Contact Point Boundary (tick); Contact Only (tick);
  From Slope Angle; To Slope Angle; Rest Material Source (list; seen: From Job Stock, From Previous Operation(s));
  Rest material file; From job stock (tick); Rest Material Operation; Union of all Dependent Operations (tick);
  Include all Previous Operations (tick); Rest Material Tool Diameter; Rest Material Tool Corner Radius; Rest Material
  Tool Taper Angle; Rest Material Shoulder Length; Rest Material Stock to Leave; Rest Material Adjustment (list; seen:
  Ignore cusps); Rest Material Adjustment Offset; Tool Orientation Selection (list O); Reverse Z-axis (tick); Check
  Surface Clearance; Touch check surfaces (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Contour; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Minimum Cutting Radius; Repeat finishing pass (tick); Maximum Stepdown; Cusp Height; Machine
  Shallow Areas (tick); Minimum Shallow Stepdown; Maximum Shallow Stepover; Flat Area Detection (tick); Order by Depth
  (tick); Order bottom-up (tick); Use Thin Wall (tick); Thin Wall Width; Order by islands (tick); Direction; Minimum
  Diameter; Minimum Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor) Stock to
  Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed
  Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Allow Rapid
  Retract (tick); Safe Distance; Maximum Stay-Down Distance; Lead-In (Entry) (tick); Horizontal Lead-In Radius;
  Lead-In Sweep Angle; Vertical Lead-In Radius; Lead-Out (Exit) (tick); Same as Lead-In (tick); Horizontal Lead-Out
  Radius; Lead-Out Sweep Angle; Vertical Lead-Out Radius; *Transition method:*; Connection Type [Curve | Straight
  line]; *Ramping:*; Ramp Type (list; seen: Helix, Profile); Ramping Angle (deg); Maximum Ramp Stepdown; Ramp
  Clearance Height; Helical Ramp Diameter; Smooth Ramps (tick).

### Parallel

- **Tool:** same as Adaptive Clearing.
- **Geometry:** same as Contour.
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Parallel; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Stepover; Cusp Height; Machine steep areas (tick); Minimum Steep Stepover; Maximum Steep
  Stepdown; Pass Direction; Add perpendicular passes (tick); Machine straight on (tick); Axial Offset Passes (tick);
  Maximum Roughing Stepdown; Number of Stepdowns; Order by Depth (tick); Up/Down Milling (list; seen: Don't Care);
  Up/Down Shallow Angle; Direction (list D); Minimum Fragment Length; Fragment Extension Distance; Radial (Wall) Stock
  to Leave; Axial (Floor) Stock to Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional Change;
  Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Allow Rapid
  Retract (tick); Safe Distance; Maximum Stay-Down Distance; *Lead in (entry):*; Vertical Lead-In Radius; *Lead out
  (exit):*; Vertical Lead-Out Radius; *Transition method:*; Connection Type [Curve | Straight line].

### Scallop

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Machining Boundary; Slope (tick); Rest Machining (tick); Tool Orientation (tick); Model
  (tick); Check Surfaces (tick). Options: Machining Boundary; Silhouette Aperture; Tool Containment (list; seen: Tool
  Center on Boundary, Tool Outside Boundary); Additional Offset; Contact Point Boundary (tick); Contact Only (tick);
  Machine areas using boundaries (tick); Boundary Overlap; Area Smoothing; From Slope Angle; To Slope Angle; Rest
  Material Source (list; seen: From Job Stock, From Previous Operation(s)); Rest material file; From job stock (tick);
  Rest Material Operation; Union of all Dependent Operations (tick); Include all Previous Operations (tick); Rest
  Material Tool Diameter; Rest Material Tool Corner Radius; Rest Material Tool Taper Angle; Rest Material Shoulder
  Length; Rest Material Stock to Leave; Rest Material Adjustment (list; seen: Ignore cusps); Rest Material Adjustment
  Offset; Tool Orientation Selection (list O); Reverse Z-axis (tick); Check Surface Clearance; Touch check surfaces
  (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Scallop; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Stepover; Cusp Height; Limit number of stepovers (tick); Number of Stepovers; Up/Down Milling
  (list; seen: Don't Care); Up/Down Shallow Angle; Direction (list D); *Inside/Outside:*; Link from inside to outside
  (tick); Minimum Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor) Stock to
  Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed
  Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking:** same as Parallel.

### Pencil

- **Tool:** same as Adaptive Clearing.
- **Geometry:** same as Contour.
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Pencil; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Bitangency Angle; Overthickness; Limit number of stepovers (tick); Number of Stepovers;
  Stepover; Cusp Height; Up/Down Milling (list; seen: Don't Care); Up/Down Shallow Angle; Direction (list D);
  *Inside/Outside:*; Link from inside to outside (tick); Minimum Fragment Length; Fragment Extension Distance; Radial
  (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional
  Change; Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking:** same as Parallel.

### Radial

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Centers; Machining Boundary; Slope (tick); Rest Machining (tick); Tool Orientation (tick);
  Model (tick); Check Surfaces (tick). Options: Machining Boundary; Silhouette Aperture; Tool Containment (list; seen:
  Tool Center on Boundary, Tool Outside Boundary); Additional Offset; Contact Point Boundary (tick); Contact Only
  (tick); From Slope Angle; To Slope Angle; Rest Material Source (list; seen: From Job Stock, From Previous
  Operation(s)); Rest material file; From job stock (tick); Rest Material Operation; Union of all Dependent Operations
  (tick); Include all Previous Operations (tick); Rest Material Tool Diameter; Rest Material Tool Corner Radius; Rest
  Material Tool Taper Angle; Rest Material Shoulder Length; Rest Material Stock to Leave; Rest Material Adjustment
  (list; seen: Ignore cusps); Rest Material Adjustment Offset; Tool Orientation Selection (list O); Reverse Z-axis
  (tick); Check Surface Clearance; Touch check surfaces (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Radial; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Angular Step; Cusp Height; Angle From; Angle To; Inner Radius; Outer Radius; Axial Offset Passes
  (tick); Maximum Roughing Stepdown; Number of Stepdowns; Order by Depth (tick); Up/Down Milling (list; seen: Don't
  Care); Up/Down Shallow Angle; Direction (list D); *Inside/Outside:*; Link from inside to outside (tick); Minimum
  Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Fillet
  Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced
  Feedrate; Only inner corners (tick).
- **Linking:** same as Parallel.

### Spiral

- **Tool:** same as Adaptive Clearing.
- **Geometry:** same as Radial.
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Spiral; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Stepover; Cusp Height; Clockwise (tick); Spiral mode (list; seen: Spiral); Inner Radius; Outer
  Radius; Axial Offset Passes (tick); Maximum Roughing Stepdown; Number of Stepdowns; Order by Depth (tick); Up/Down
  Milling (list; seen: Don't Care); Up/Down Shallow Angle; Direction (list D); *Inside/Outside:*; Link from inside to
  outside (tick); Minimum Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor)
  Stock to Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced
  Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking:** same as Parallel.

### Ramp

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Machining Boundary; Slope (tick); Tool Orientation (tick); Model (tick). Options: Machining
  Boundary; Silhouette Aperture; Tool Containment (list; seen: Tool Center on Boundary, Tool Outside Boundary);
  Additional Offset; Contact Point Boundary (tick); Contact Only (tick); From Slope Angle; To Slope Angle; Tool
  Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Ramp; Stock to Leave (tick); Smoothing (tick); Feed Optimization (tick). Options: Tolerance;
  Minimum Cutting Radius; Maximum Roughing Stepdown; Direction (list D); Radial (Wall) Stock to Leave; Axial (Floor)
  Stock to Leave; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance;
  Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Safe
  Distance; Maximum Stay-Down Distance; *Lead in (entry):*; Horizontal Lead-In Radius; Vertical Lead-In Radius; *Lead
  out (exit):*; Horizontal Lead-Out Radius; Vertical Lead-Out Radius; *Ramping:*; Ramp Type (list; seen: Helix,
  Profile); Ramping Angle (deg); Maximum Ramp Stepdown; Ramp Clearance Height; Helical Ramp Diameter.

### Project

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Contours; Machining Boundary; Slope (tick); Rest Machining (tick); Tool Orientation (tick);
  Model (tick); Check Surfaces (tick). Options: Chaining Tolerance; Machining Boundary; Silhouette Aperture; Tool
  Containment (list; seen: Tool Center on Boundary, Tool Outside Boundary); Additional Offset; Contact Point Boundary
  (tick); Contact Only (tick); From Slope Angle; To Slope Angle; Rest Material Source (list; seen: From Job Stock,
  From Previous Operation(s)); Rest material file; From job stock (tick); Rest Material Operation; Union of all
  Dependent Operations (tick); Include all Previous Operations (tick); Rest Material Tool Diameter; Rest Material Tool
  Corner Radius; Rest Material Tool Taper Angle; Rest Material Shoulder Length; Rest Material Stock to Leave; Rest
  Material Adjustment (list; seen: Ignore cusps); Rest Material Adjustment Offset; Tool Orientation Selection (list
  O); Reverse Z-axis (tick); Check Surface Clearance; Touch check surfaces (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Project; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Axial Offset; Axial Offset Passes (tick); Maximum Roughing Stepdown; Number of Stepdowns; Order
  by Depth (tick); Up/Down Milling (list; seen: Don't Care); Up/Down Shallow Angle; Direction (list D); Minimum
  Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor) Stock to Leave; Fillet
  Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced
  Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Allow Rapid
  Retract (tick); Safe Distance; Maximum Stay-Down Distance; *Lead in (entry):*; Vertical Lead-In Radius; *Lead out
  (exit):*; Vertical Lead-Out Radius.

### Morph

- **Tool:** same as Adaptive Clearing.
- **Geometry:** same as Project.
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Morph; Stock to Leave (tick); Fillets (tick); Smoothing (tick); Feed Optimization (tick).
  Options: Tolerance; Use stepover (tick); Maximum Stepover; Number of Stepovers; Number of Offset Stepovers; Contour
  Offset; Morph mode (list; seen: Simple); Pass Extension; Axial Offset Passes (tick); Maximum Roughing Stepdown;
  Number of Stepdowns; Order by Depth (tick); Up/Down Milling (list; seen: Don't Care); Up/Down Shallow Angle;
  Direction (list D); Minimum Fragment Length; Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial
  (Floor) Stock to Leave; Fillet Radius; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed Radius;
  Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking:** same as Parallel.


## 3D Milling and Multi-Axis Milling

### Flow

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Faces (with a Flip button); Tool Orientation (tick); Model (tick). Options: Chaining
  Tolerance; Tool Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights:** same as 2D Adaptive Clearing.
- **Passes.** Sections: Flow; Use Multi-Axis (tick); Stock to Leave (tick); Smoothing (tick); Feed Optimization
  (tick). Options: Tolerance; Flow mode (list); Cutting mode; Isometric direction (list; seen: Along U); Number of
  Stepovers; Pass Direction; Direction (list D); Tangential Fragment Extension Distance; Forward Tilt; Sideways Tilt;
  Minimum Tilt; Maximum Tilt; Maximum Fan Distance; Maximum Segment Length; Maximum Tool Axis Sweep; Radial (Wall)
  Stock to Leave; Axial (Floor) Stock to Leave; Smoothing Filter Tolerance; Maximum Directional Change; Reduced Feed
  Radius; Reduced Feed Distance; Reduced Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Allow Rapid
  Retract (tick); Safe Distance; Maximum Stay-Down Distance; *Lead in (entry):*; Horizontal Lead-In Radius; Vertical
  Lead-In Radius; *Lead out (exit):*; Horizontal Lead-Out Radius; Vertical Lead-Out Radius; *Transition method:*;
  Connection Type [Curve | Straight line].


## Multi-Axis Milling

### Swarf

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Geometry; Tool Orientation (tick); Model (tick). Options: Machining geometry (list; seen:
  Surface driven (Automatic)); Other side (tick); Flip top-bottom (tick); Chaining Tolerance; Synchronization mode
  (list); Tool Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights.** Sections: Heights. Options: Clearance height mode (list H); Clearance height reference; Clearance
  height offset; Retract height mode (list H); Retract height reference; Retract height offset; Bottom mode (list H);
  Bottom reference; Bottom offset.
- **Passes.** Sections: Swarf; Stock to Leave (tick); Feed Optimization (tick). Options: Tolerance; Cutting mode;
  Manual stepdowns (tick); Number of Stepdowns; Maximum Roughing Stepdown; Multiple passes (tick); Number of
  Stepovers; Maximum Stepover; Stock Thickness; Tool Offset; Minimize axial motion (tick); Along stock (tick); Pass
  Overlap; Sideways Tilt; Maximum Fan Distance; Maximum Segment Length; Maximum Tool Axis Sweep; Repeat finishing pass
  (tick); Number of Stepovers; Both ways (tick); Tangential Fragment Extension Distance; Radial (Wall) Stock to Leave;
  Axial (Floor) Stock to Leave; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced
  Feedrate; Only inner corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Allow Rapid
  Retract (tick); Safe Distance; Maximum Stay-Down Distance; Lead-In (Entry) (tick); Horizontal Lead-In Radius;
  Lead-In Sweep Angle; Linear Lead-In Length; Perpendicular (tick); Lead-Out (Exit) (tick); Same as Lead-In (tick);
  Horizontal Lead-Out Radius; Lead-Out Sweep Angle; Linear Lead-Out Distance; Perpendicular (tick); Ramping Angle
  (deg).

### Multi-Axis Contour

- **Tool:** same as Adaptive Clearing.
- **Geometry.** Sections: Contours; Tool Orientation (tick); Model (tick). Options: Chaining Tolerance; Tool
  Orientation Selection (list O); Reverse Z-axis (tick).
- **Heights.** Sections: Heights. Options: Clearance height mode (list H); Clearance height reference; Clearance
  height offset; Retract height mode (list H); Retract height reference; Retract height offset.
- **Passes.** Sections: Multi-Axis Contour; Stock to Leave (tick); Feed Optimization (tick). Options: Tolerance;
  Cutting mode; Compensation Direction (list; seen: Center); Axial Offset; Pass Overlap; Forward Tilt; Sideways Tilt;
  Minimum Tilt; Maximum Tilt; Maximum Fan Distance; Maximum Segment Length; Maximum Tool Axis Sweep; Repeat finishing
  pass (tick); Both ways (tick); Tangential Fragment Extension Distance; Radial (Wall) Stock to Leave; Axial (Floor)
  Stock to Leave; Maximum Directional Change; Reduced Feed Radius; Reduced Feed Distance; Reduced Feedrate; Only inner
  corners (tick).
- **Linking.** Sections: Linking; Leads & Transitions; Entry Position(s) (tick). Options: Retraction Policy (list;
  seen: Full Retraction, Minimum Retraction, Shortest Path); High Feedrate Mode (list R); High Feedrate; Safe
  Distance; *Lead in (entry):*; Horizontal Lead-In Radius; *Lead out (exit):*; Horizontal Lead-Out Radius; *Transition
  method:*; Connection Type [Curve | Straight line].


## Turning

### Turning Profile

- **Tool.** Sections: Tool; Feed & Speed; Tool Orientation (tick). Options: Coolant (list C); Tool Clearance Angle
  Back(deg); Machine inside (Boring) (tick); Use tailstock (tick); Go to home (tick); Use constant surface speed
  (tick); Spindle Speed; Surface Speed; Use feed per revolution (tick); Cutting Feedrate; Cutting feedrate per
  revolution; Lead-In Feedrate; Lead-in feedrate per revolution; Lead-Out Feedrate; Lead-out feedrate per revolution;
  Tool Orientation.
- **Geometry.** Sections: Confinement (tick); Model (tick); Rest Machining (tick). Options: Frontside Stock Offset;
  Backside Stock Offset.
- **Radii.** Sections: Radii. Options: Clearance height mode (list H); Clearance height reference; Clearance height
  offset; Retract height mode (list H); Retract height reference; Retract height offset; Top mode (list H); Top
  reference; Top offset; Bottom mode (list H); Bottom reference; Bottom offset.
- **Passes.** Sections: Turning Profile; Stock to Leave (tick); Smoothing (tick). Options: Tolerance; Pass Direction;
  Allow grooving (tick); Roughing Passes (tick); Maximum Roughing Stepdown; Roughing Overlap; Finishing Passes (tick);
  Number of Stepovers; Maximum Stepover; Compensation Type [In Computer | In Control | Wear | Inverse Wear]; Repeat
  finishing pass (tick); Direction (list; seen: Front to Back); Radial Stock To Leave; Axial Stock To Leave; Smoothing
  Filter Tolerance.
- **Linking.** Sections: Linking; Leads & Transitions. Options: *Retract policy:*; Retraction Policy (list; seen: Full
  Retraction, Minimum Retraction, Shortest Path); Safe Distance; Lead mode (list; seen: Fail); Lead-In (Entry) (tick);
  Linear Lead-In Angle; Linear Lead-In Length; Horizontal Lead-In Radius; Lead-In Extension; Lead-Out (Exit) (tick);
  Same as Lead-In (tick); Linear Lead-Out Angle; Linear Lead-Out Distance; Horizontal Lead-Out Radius; Lead-Out
  Extension; Use fixed lead direction (tick).

### Turning Profile Groove

- **Tool.** Sections: Tool; Feed & Speed; Tool Orientation (tick). Options: Coolant (list C); Machine inside (Boring)
  (tick); Use tailstock (tick); Go to home (tick); Use constant surface speed (tick); Spindle Speed; Surface Speed;
  Use feed per revolution (tick); Cutting Feedrate; Cutting feedrate per revolution; Lead-In Feedrate; Lead-in
  feedrate per revolution; Lead-Out Feedrate; Lead-out feedrate per revolution; Tool Orientation.
- **Geometry:** same as Turning Profile.
- **Radii:** same as Turning Profile.
- **Passes.** Sections: Turning Profile Groove; Stock to Leave (tick); Smoothing (tick). Options: Tolerance; Roughing
  Passes (tick); Maximum Grooving Stepover; Backoff Distance; Use pecking (tick); Pecking Depth; Pecking Retract;
  Finishing Passes (tick); Number of Stepovers; Maximum Stepover; Compensation Type [In Computer | In Control | Wear |
  Inverse Wear]; Repeat finishing pass (tick); Direction (list; seen: Front to Back); Up/down direction (list; seen:
  Up and down); Radial Stock To Leave; Axial Stock To Leave; Smoothing Filter Tolerance.
- **Linking.** Sections: Linking; Leads & Transitions. Options: *Retract policy:*; Retraction Policy (list; seen: Full
  Retraction, Minimum Retraction, Shortest Path); Safe Distance; Lead-In (Entry) (tick); Linear Lead-In Angle; Linear
  Lead-In Length; Horizontal Lead-In Radius; Lead-In Extension; Lead-Out (Exit) (tick); Same as Lead-In (tick); Linear
  Lead-Out Angle; Linear Lead-Out Distance; Horizontal Lead-Out Radius; Lead-Out Extension; Use fixed lead direction
  (tick).

### Turning Face

- **Tool.** Sections: Tool; Feed & Speed. Options: Coolant (list C); Go to home (tick); Use constant surface speed
  (tick); Spindle Speed; Surface Speed; Use feed per revolution (tick); Cutting Feedrate; Cutting feedrate per
  revolution; Lead-In Feedrate; Lead-in feedrate per revolution; Lead-Out Feedrate; Lead-out feedrate per revolution.
- **Geometry.** Sections: Confinement (tick); Model (tick). Options: Frontside Stock Offset.
- **Radii:** same as Turning Profile.
- **Passes.** Sections: Turning Face. Options: Tolerance; Multiple passes (tick); Number of Stepovers; Stepover;
  Finishing Passes (tick); Stepover; Multiple Finishing Passes (tick); Number of Finishing Passes; Compensation Type
  [In Computer | In Control | Wear | Inverse Wear].
- **Linking.** Sections: Linking; Leads & Transitions. Options: *Retract policy:*; Retraction Policy (list; seen: Full
  Retraction, Minimum Retraction, Shortest Path); Lead-In (Entry) (tick); Linear Lead-In Angle; Linear Lead-In Length;
  Horizontal Lead-In Radius; Lead-Out (Exit) (tick); Same as Lead-In (tick); Linear Lead-Out Angle; Linear Lead-Out
  Distance; Horizontal Lead-Out Radius.

### Turning Single Groove

- **Tool.** Sections: Tool; Feed & Speed. Options: Coolant (list C); Machine inside (Boring) (tick); Use tailstock
  (tick); Go to home (tick); Use constant surface speed (tick); Spindle Speed; Surface Speed; Use feed per revolution
  (tick); Cutting Feedrate; Cutting feedrate per revolution; Lead-In Feedrate; Lead-in feedrate per revolution;
  Lead-Out Feedrate; Lead-out feedrate per revolution.
- **Geometry.** Sections: Grooves. Options: *Side alignment:*; Groove side alignment (list; seen: Middle); *Tip
  alignment:*; Groove tip alignment (list; seen: Tip).
- **Radii:** same as Turning Profile.
- **Passes.** Sections: Turning Single Groove; Stock to Leave (tick). Options: Tolerance; Use pecking (tick); Pecking
  Depth; Pecking Retract; Radial Stock To Leave.
- **Linking.** Sections: Linking. Options: *Retract policy:*; Retraction Policy (list; seen: Full Retraction, Minimum
  Retraction, Shortest Path).

### Turning Chamfer

- **Tool:** same as Turning Profile Groove.
- **Geometry.** Sections: Chamfers (with a Flip button).
- **Radii.** Sections: Radii. Options: Clearance height mode (list H); Clearance height reference; Clearance height
  offset; Retract height mode (list H); Retract height reference; Retract height offset; Top mode (list H); Top
  reference; Top offset.
- **Passes.** Sections: Turning Chamfer. Options: Tolerance; Chamfer Width; Chamfer Angle; Chamfer Extension; Radial
  Stock To Leave; Axial Stock To Leave.
- **Linking:** same as Turning Single Groove.

### Turning Part

- **Tool:** same as Turning Face.
- **Geometry.** Sections: Confinement (tick); Model (tick). Options: Backside Stock Offset.
- **Radii:** same as Turning Profile.
- **Passes.** Sections: Turning Part. Options: Tolerance; Use pecking (tick); Pecking Depth; Pecking Retract; Transfer
  stock (tick); Compensation Type [In Computer | In Control | Wear | Inverse Wear].
- **Linking:** same as Turning Single Groove.

### Turning Thread

- **Tool:** same as Turning Single Groove.
- **Geometry.** Sections: Confinement (tick); Threads. Options: Frontside Stock Offset; Backside Stock Offset; Apply
  back from front (tick).
- **Radii:** same as Turning Chamfer.
- **Passes.** Sections: Turning Thread. Options: Tolerance; *Thread Type:*; Threading Hand (list; seen: Right handed);
  Thread Depth; Number of Stepdowns; Thread Pitch; Do multiple threads (tick); Number of Threads; Infeed mode (list;
  seen: Constant Infeed); Infeed Angle; Fade thread end (tick); Repeat finishing pass (tick); Use cycle (tick).
- **Linking:** same as Turning Single Groove.

### Turning Secondary Spindle Chuck and Return

- **Geometry:** same as Turning Face.
- **Radii.** Sections: Radii. Options: Clearance height mode (list H); Clearance height reference; Clearance height
  offset; Top mode (list H); Top reference; Top offset.
- **Passes.** Sections: Turning Stock Transfer. Options: Tolerance; Stock in Chuck; Eject Stock.
## Values on the owner's screens

Fresh forms with no tool chosen, 2026-12-04. Number boxes without a visible label are given in form order.

- **Mill Tool tab** (Face, 2D Adaptive Clearing, 2D Pocket): Coolant Flood; Spindle speed 5000 rpm; Surface speed
  78.5398 m/min; Ramp spindle speed 5000 rpm; Cutting feedrate 1000 mm/min; Feed per tooth 0.0666667 mm; Lead-in
  1000 mm/min; Lead-out 1000 mm/min; Ramp 333.333 mm/min; Plunge 333.333 mm/min; Feed per revolution 0.0666667 mm.
- **Face.** Geometry: Stock Contours off, with Tangent propagation on and Propagate along Z on; Tool Orientation off.
  Heights: Clearance From Retract Height 10 mm; Retract From Stock Top 5 mm; Feed From Top 5 mm; Top From Stock Top
  0 mm; Bottom From Model Top 0 mm. Passes: 0.01 mm; 4.75 mm; 0 deg; 0 mm; 0 mm; Use chip thinning off; Multiple
  depths off; Direction Both Ways; From other side off; Both sides off; Stock to Leave off. Linking: Preserve rapid
  movement; Allow rapid retract on; Keep tool down on, 25 mm; Extend before retract off; Lead-in on, 0.5 mm;
  Lead-out on, Same as lead-in on; Transition method Smooth. Use chip thinning, Both sides and Extend before retract
  are not in the manual.
- **2D Adaptive Clearing.** Geometry: Model with Tangent propagation on, Propagate along Z on, Machine cavities on;
  Stock Contours the same two ticks on; Tool Orientation off. Heights: Clearance From Retract Height 10 mm; Retract
  From Stock Top 5 mm; Top From Stock Top 0 mm; Bottom From Contour 0 mm (no feed height). Passes: 0.1 mm; 2 mm;
  0.5 mm; Multiple depths off; Use slot clearing off; Order by depth off; Direction Climb; Stock to Leave on, 0.5 mm
  and 0.5 mm; Smoothing on, 0.01 mm; Feed Optimization on, 25 deg, 0.25 mm, 1 mm, 250 mm/min, Only inner corners on.
  Linking: Preserve rapid movement; Allow rapid retract on; 25 mm; Stay-down level Least; 0 mm; 1000 mm/min; Lead
  in/out 0.5 mm and 0.5 mm; Ramping Helix; 2 deg; 0 deg; 2.5 mm; 4.75 mm; 4.75 mm; Entry Position(s) off;
  Pre-Drilled Position(s) off. Stay-down level is not in the manual's list for this form.
- **2D Pocket.** Geometry: Model with both ticks on; Stock Contours off; Tool Orientation off; Rest Machining off
  (10 mm, 0 mm); Wrap Toolpath off (a selection box, Wrap Radius Offset, Wrap Radius). Heights: as Face, but Bottom
  From Contour. Passes: compensation side buttons and In Computer; 0.1 mm; 0 mm; Passes 4.75 mm; Allow stepover cusps
  off; 0.1 mm; Use morphed spiral machining off; Finishing passes off; Multiple depths off; Preserve order off; Both
  ways off; Stock to Leave on, 0.5 mm and 0.1 mm; Smoothing off; Feed Optimization on, 25 deg, 0.25 mm, 1 mm,
  250 mm/min, Only inner corners on. Linking: Preserve rapid movement; Allow rapid retract on, 2 mm; Keep tool down
  on, 50 mm, 0 mm; Lead-in on: 0.5 mm, 90 deg, 0.5 mm, Perpendicular off, 0.5 mm; Lead-out on, Same as lead-in on;
  Ramping Helix: 2 deg, 10 mm, 2.5 mm, 0 mm, 4.75 mm, 4.75 mm; Entry Position(s) off. Use morphed spiral machining is
  not in the manual.

## Operation manager

The owner's screens. It is a tab of its own in the left panel (the last of the panel's tab icons). The tree's root is
the document, named after the part file; jobs stand under it, and operations under their job.

- **Right-click on a job** (2026-12-04), in order, a rule marking a separator: Edit... (bold: the double-click
  action); Edit Notes...; Protect; Optional; rule; Suppress; New Operation (sub-menu); Create from Template
  (sub-menu); New Folder; Make Default Folder (Shift+D, shown ticked); rule; Expand All; Collapse All; Duplicate
  (Ctrl+D); Copy (Ctrl+C); Rename (F2); Delete (Delete); Move Up (Alt+Up); Move Down (Alt+Down); rule; Select All
  (Ctrl+A).
- **This menu is where the owner adds operations:** right-click the job, New Operation, pick the operation; its form
  then opens in the left panel. The toolbar menus do the same, but the job's menu is the usual way in.
- **New Operation sub-menu** (`Screenshot_20261204_192934.png`): Drilling, 2D Milling, 3D Milling, Multi-Axis
  Milling, Turning (each a sub-menu); rule; Manual NC...; Probe.... Manual NC and Probe stand here directly, not
  under Drilling as on the toolbar. Entries that open a form end in "..." and carry the operation's icon.
- **New Operation's sub-menus** hold the same operations as the toolbar menus of the same names (docs/CAM_PLAN.md,
  CAM toolbar), which the owner captured in full. Only the order of 2D Milling differs: here Face, 2D Adaptive
  Clearing, 2D Pocket, 2D Contour, 2D Chamfer, Slot, Circular, Bore, Thread, Trace, Engrave; on the toolbar Slot,
  Thread, Circular, Bore, Trace, 2D Chamfer, Engrave after the first four.
- **The whole CAM workflow runs from this tab:** the job, its operations, their order, editing, suppressing and
  copying all happen in this tree, as the feature tree does for modelling.
- **Right-click on the document** (the tree's root, labelled "<part name> Operation(s)"; from the manual's picture):
  New Operation (sub-menu); Create from Template (sub-menu); New Job...; rule; Expand All; Collapse All; rule; Select
  All (Ctrl+A); Options (sub-menu); View (sub-menu); Open Intermediate Folder; Open NC Folder. So a job is made from
  the root's menu or the toolbar's Job button.
- **Tree rows:** each operation has its icon and an expand box; its children are not seen yet.
- Not seen yet: the Create from Template, Options and View sub-menus, and the menus on an operation, a folder and
  empty space.

## Job form

From the manual's pictures (2018 R1); not yet seen on the owner's screen. One form in the left panel, no tabs, seven
sections from top to bottom. It opens from New Job and from Edit... on a job.

- **Job.** Type [Milling | Turning]; Comment (text).
- **Workpiece.** A selection box for the model to machine; Load workpiece (button). The manual also names Model unit
  and Scale here, for a workpiece loaded from a file.
- **Stock.** Stock definition [Automatic | Cylindrical | From Solid | From Extruded Sketch]; then, for Automatic,
  Stock offset mode [No Additional Stock | Add Stock to Sides and Top-Bottom | Add Stock to All Sides] with Stock
  side, top and bottom offsets (pictured 1 mm each) or the six offsets +X, -X, +Y, -Y, +Z, -Z. Cylindrical: Use
  stock radius (tick), Stock radius, Radial stock offset, Frontside and Backside stock offset. From Extruded Sketch:
  a selection, Reverse direction (tick), Stock thickness. Last: Continue machining from previous job (tick).
- **Fixture** (milling): a selection box for the bodies that hold the part. **Chuck** (turning) in its place: Stock
  in chuck (10 mm); Clamp from inside (tick); a selection box.
- **Work Coordinate System (WCS).** A list [Use Origin & Orientation | Use Coordinate System | Use Stock &
  Orientation]; an orientation selection box (pictured: Front); for turning an X-Axis selection; WCS origin (list of
  points on the stock box, pictured Top Center, chosen on a picture of the box with its corner, edge and face
  points); Home position.
- **Machine.** A list of machine configurations (pictured "HSC 600 / Exeron"); Edit machine and Remove machine
  (buttons); three lines describing the chosen machine (name, maker, kind and axes).
- **Post Processing.** Program name; Program comment; Work offset (number, 0 = the control's default); Multiple WCS
  offsets (tick) revealing Work duplicates, WCS offset increment and Operation order (list; seen: Preserve order).

Against what is built (apps/web/src/cam/CamPanel.tsx and JobSetup.tsx, 2026-12-08): the built form has Job (name,
comment, type), Stock (all four stock definitions: automatic box with its offset modes, cylindrical, from solid, from
extruded sketch with reverse direction, stock offset and thickness), Fixture (other parts ticked), WCS (orientation from
model axes or a picked face or edge with an optional X axis and flips; origin on the stock or model box, the part's
origin or a picked point), Machine, and Post processing (program name, comment, WCS offset 0 to 6, multiple WCS offsets
with work duplicates, increment and operation order). Not built: workpiece, continue from previous job, chuck, Use
Coordinate System, home position. See docs/CAM_REFERENCE.md "Job setup".

## Not covered yet

- **Engrave and 2D Chamfer** (2D Milling menu): the manual has no page of their own; 2D Chamfer is described as 2D
  Contour with its Chamfer tick. Needs the owner's screens.
- **Lists marked "(list)" or "(list; seen: ...)":** their full values. They may be in the program's language file
  (`locales/english_us.xml` on the VM disk, readable when the VM is off); otherwise from the owner's screens.
- **Open points of the layouts:** each companion file ends with a numbered list of fields that could not be named or
  placed from the pictures (22 for drilling and 2D, 32 for 3D, multi-axis and turning).
- **Patterns, folders, simulation, post processing, machine configuration:** the manual covers them
  with pictures too; not digested here yet.
