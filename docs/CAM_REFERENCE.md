# CAM reference

Our own digest of how HSMWorks 2018 R3 behaves, from its installed manual and the owner's screenshots. It is the
specification for CAM, as docs/SOLIDWORKS_REFERENCE.md is for modelling. No text or pictures are copied from the
manual. Sections are added before the matching feature is built.

## Tool library (manual: Tool Library, Mill Tool Edit Dialog, Turn Tool Edit Dialog)

**Window.** Library tree with the preview under it; a filter above a sortable table; buttons for new mill tool, mill
holder, turning tool and library, and edit. The preview follows the values as they are typed.

**Mill tool tabs**
- General: number, length offset, diameter offset, manual tool change, break control, coolant, material,
  description, comment, vendor, product ID.
- Cutter: type, unit, diameter, tip diameter, corner radius, taper angle, tip angle, flute, shoulder, body and overall
  length, shaft diameter, thread pitch (taps).
- Shaft: segments of height, upper and lower diameter.
- Holder: a holder from the library, with description, comment, vendor.
- Holder geometry: the holder's segments.
- Feed & speed: spindle speed (linked with surface speed), ramp spindle speed, cutting feedrate (linked with feed per
  tooth), lead-in, lead-out, ramp, plunge (linked with feed per revolution) and retract feedrates, flutes, thread
  pitch, direction of rotation.

**Turning tool tabs**
- General: number, compensation offset, turret and the descriptive fields.
- Insert: type, unit, shape, size, corner radius, cross section, tolerance, relief angle, thickness; groove and thread
  inserts have their own sizes.
- Holder: style, hand, clamping, cutting width, head length, overall length, shank height and width, round shank.
- Setup: orientation in the turret, compensation (tip, tip tangent, insert center), direction of rotation.
- Feed & speed: constant surface speed or spindle speed, feed per minute or per revolution, cutting, lead-in and
  lead-out feedrates; a diameter only for working out the linked values.

### Built so far, and what differs

Built: the window (All tools and the libraries, filter, sort, tools and holders), both tool dialogs, the holder
dialog, `.hsmlib` import, duplicate, copy to a library, delete, marking of doubled numbers.

Not built yet:
- Shaft segments (the shaft is one diameter) and the tip angle.
- Custom (sketched) form tools; slot, lollipop, thread, taper, dovetail mills, reamers, boring heads.
- Open documents' tool tables, Show operations (there are no operations yet), groupings by type, material and coolant.
- Renumbering, removing unused tools, search folders, export, spreadsheet editing.
- Import of the tools stored inside part files.

Differs:
- The turning insert size is typed as the inscribed circle, not picked from the ISO size codes; cross section,
  tolerance, holder style and clamping are typed, not picked from lists.
- The turning holder is drawn schematically from its widths and lengths: the holder style does not change its
  outline, and the insert is not rotated to the style's approach angle. Collision checks need better than this.
- Mill previews are flat outlines, without the shaded 3D look.

## Job, Face and output (first version, 2026-12-04)

Sources: the installed manual (Job Setup, Facing, Heights, Post Processing) and the owner's Face screens. The full
form layouts are in docs/CAM_FORMS_2D.md.

**Built.** CAM only from Part mode; a job belongs to one part and uses the part's own coordinates. Operation manager
with the job and operation right-click menus. Job: name, comment, stock (none, sides and top-bottom, all sides), WCS
(Z and X model axes, origin on a point of the stock or model box), program name and comment, work offset G54 to G59.
Face: tool from the libraries, coolant, linked speeds and feeds, the five heights, tolerance, stepover, pass
direction and extension, stock offset, multiple depths with a finishing step, direction, from other side, axial stock
to leave, high feedrate mode, rapid retract, keep tool down, vertical leads, the three transition methods. GRBL
output: G0/G1 only, work offset, spindle, coolant (M8 for every coolant kind), a stop (M0) at each tool change.

**Our own choices.** The lead radius starts at a tenth of the tool diameter (0.5 mm seen for one tool). Leads and
smooth transitions are written as short lines within the tolerance, not as arcs. The toolpath is our own and will not
match HSMWorks line for line.

**Not built.** Job: see "Job setup" below for what came later. Face: stock contours, tool orientation, contour and selection heights, ramp feed and
ramp spindle speed, use chip thinning, both sides, extend before retract. Operation manager: Optional, Create from
template (see "Operation manager" below). The simulation came later (see "Simulation" below).

## Drill, 2D Contour, 2D Pocket and machines (first version, 2026-12-04)

Sources: the installed manual (Drilling, 2D Contour, 2D Pocket, Job Setup) and the owner's screens; layouts in
docs/CAM_FORMS_2D.md. The owner's rules: geometry is clicked on the model as in the reference program (surfaces as
the usual way, edges and in places points), and starting values stay gentle for a light machine.

**Geometry.** A selection box on the Geometry tab takes clicks on the part while that tab is open. The kernel reads
the picks off the exact model (apps/server/src/cad/camGeometry.ts): a hole is a concave cylinder along the tool,
picked by its wall or a round edge, coaxial walls of one diameter counting as one hole; a flat face square to the
tool gives its outline and openings; an edge gives the closed outline it belongs to. Drilling also takes points.
Picks are stored as points in the part's own frame and found again after the model changes; one that is lost or
unusable stops the operation with the reason.

**Drill.** Cycles: drilling, counterboring (dwell), chip breaking (partial retract, with accumulated depth for a
full one), deep drilling (full retract). Select same diameter, order by depth, optimize order, drill tip through
bottom with break-through depth, dwell. Heights can refer to the hole's top and bottom. Cycles are written as plain
moves, since GRBL has no canned cycles; a dwell is G4 P in seconds.

**Drill, the rest of the cycle list (2026-12-08).** The installed manual names the cycles (G81 to G86 styles, tapping
"G84/G74, synchronous spindle speed and feed") and gives behaviour text only for drilling, counterboring, chip
breaking, deep drilling and the tapping hands; for the others the moves below are our reading of the standard canned
cycles. Every cycle starts at the feed height over the hole (the manual: the feed height is the drilling cycle's
initial and peck height) and ends with a rapid to the retract height.
- Break through drilling (owner's version only; its fields are not in the manual). Our reading: drills at the plunge
  feedrate to the break-through distance above the hole's bottom, then on at the break-through feedrate to the
  final depth (past the bottom when the drill tip goes through). Fields: break-through distance (1 mm), break-through
  feedrate (half the plunge feedrate), dwell before retract.
- Tapping, Left tapping, Right tapping: in at pitch times spindle speed, dwell if asked, spindle reversed (M4 for a
  right-hand thread, M3 for a left), out at the same feed to the feed height, spindle back (M3 / M4). Left tapping
  goes in counter-clockwise, right tapping clockwise; plain Tapping takes the hand from the tool (tap left hand or
  tap right hand; other tools by the spindle direction of the operation). The pitch is the tool's thread pitch; a
  Pitch field shows on the Cycle tab only when the tool has none. Any tool may be used, with a warning when it is not
  a tap or its hand differs from the cycle's (the manual does not refuse). A tap is allowed wider than the hole. A new
  operation with a tap starts on Tapping at no more than 300 rpm.
- Tapping with chip breaking: the tap goes in by the pecking depth (with reduction and minimum), backs off the chip
  break distance with the spindle reversed, and feeds right out to the feed height each accumulated pecking depth;
  every move in the hole is at the tapping feed.
- Reaming - feed out (G85 style): in at the plunge feedrate, dwell if asked, out at the retract feedrate to the feed
  height.
- Boring - dwell and feed out (G89 style): as reaming, always dwelling the dwelling period at the bottom.
- Stop boring - stop and rapid out (G86 style): in at the plunge feedrate, dwell if asked, spindle stopped (M5),
  rapid out to the retract height, spindle started again.
- Retract feedrate on the Tool tab (starts at the plunge feedrate; an operation saved before it feeds out at its
  plunge feedrate). Used by reaming and boring; tapping feeds out at the tapping feed.
- Auto-merge hole segments (Geometry tab). The manual: "to have neighbouring segments included automatically" so that
  "the drilling starts over the upper segment". Our reading: a picked hole starts at the top of the coaxial hole
  segments, each at least as wide as the one below, that stand on it one on another (a counterbore over a hole, a
  clearance hole over a tapped one); its diameter and bottom stay the picked hole's. Segments of one diameter were
  already one hole.
- Order inside-out (Geometry tab; no text in the manual). Our reading: holes nearest the middle of all the holes' box
  first, out ring by ring (holes the same distance out to 0.0001 mm form a ring); with Optimize order each ring goes
  the shortest way on from the last hole, otherwise in the order picked. With Order by depth it orders within each
  depth.
- G-code: a spindle change inside a cycle is written as `S.. M3`, `S.. M4` or `M5` between the moves, and the
  program ends with the spindle as the operation set it. GRBL does not tie the feed to the spindle and does not wait
  for a spindle to stop or come up to speed, so tapping assumes a tension-compression (floating) tap holder, a
  spindle that reverses on M4 (not laser mode) and no feed or speed override while it runs; the toolpath and the
  NC output both warn of this. The machine's maximum feedrate is checked against the tapping feed.

**2D Contour.** Around the outside of picked outlines and inside openings, climb or conventional, roughing passes,
multiple depths, radial and axial stock to leave, horizontal lead-in and lead-out (radius, sweep, straight piece).
Compensation is worked out in the toolpath (GRBL has none). Later: ticked sketches, open lines, finishing overlap and
ramp (below).

**2D Pocket.** Clears inside the picked floor's outline around islands with passes from the inside outwards plus
clean-up of what they leave, optional finishing pass along the walls, multiple depths, stock to leave, helix ramp
(angle, diameter, clearance) or plunge. Later: ticked sketches, zig-zag and profile ramps, maximum ramp stepdown,
finishing overlap and leads (below).

**Contour and pocket: sketches, open lines, overlap, ramps and pocket leads (2026-12-08).** Sources: docs/CAM_FORMS_2D.md
and docs/CAM_OPTIONS.md, 2D Contour and 2D Pocket. The manual gives option names, not behaviour, for most of these:
what follows is our reading of the usual machining meaning unless it says otherwise.
- Sketches as geometry (both). The Geometry tab has a Sketches section as Trace has: whole sketches of the part are
  ticked. Their lines are read off the saved sketch and joined end to end; each must be level (square to the tool) or
  the operation says so. Closed outlines on one plane are taken even-odd: one inside another is an opening (contour:
  cut inside it) or an island (pocket: kept clear at every depth, as a sketch has no island top), and one inside that
  an outline again. The sketch's height is the outline's height, so Bottom From Contour cuts at the sketch's plane;
  other heights apply as for picked faces. A pocket refuses an open line.
- Open contours (2D Contour, open sketch lines only). The tool runs beside the line on its left, looking from its first
  point to its last (the first drawn piece sets the direction); Reverse (a tick in the Sketches section, standing for
  the reference's Reverse button) puts it on the right, and turns closed sketch outlines inside out (inside the outer
  outline, outside the ones within it). Climb or conventional then picks the direction of travel along that side. The
  pass is the line offset by the tool radius plus the radial stock: inside corners trimmed, outside corners rounded,
  never nearer the line than that distance; it runs from beside the first point to beside the last. Roughing passes
  and multiple depths work as for closed outlines. Lead-in at the start and lead-out at the end use the same arc and
  straight piece as closed passes, shrunk (or left out) until they keep the full distance from the line carried on
  far past both ends and never cross it, so they stay on the tool's side. Tangential extension distance (Geometry
  tab; and Separate tangential end extension with its own distance) carries the line on straight past its ends before
  it is offset. Tabs are laid along an open pass too. Picked edges still stand for the closed outline they belong to.
- Finishing overlap (2D Contour; 2D Pocket under Finishing pass). After a closed pass returns to its start it runs on
  along itself by this distance (lap after lap if longer than the pass), then leads out from there. Tabs on the
  overlapped stretch are lifted over as on the first lap. Open passes have no overlap.
- Ramp (2D Contour, a ticked section on the Linking tab, as in the reference): ramping angle (2 degrees), maximum ramp
  stepdown (the most it drops in one turn of the pass; starts at the maximum roughing stepdown) and ramp clearance
  height (2.5 mm). Each level is reached along the pass itself: the ramp starts the clearance height above the level
  before (the top for the first, never above the feed height) and ends at the pass's start on the level, so the pass
  is then cut whole at the level. Beside an open line it goes back and forth along the start of the pass, ending
  where the pass begins. Where tabs stand the ramp keeps above their top over the circle the tool's centre must keep
  out of (the tab's width plus the tool, measured straight). The ramp runs at the plunge feedrate. The reference's
  Helical ramp diameter and Minimum ramp diameter on this form are not used (our contour ramp has no helix).
- Ramp types (2D Pocket): Plunge, Zig-zag, Profile and Helix (reference order). Zig-zag: back and forth along a
  straight line inside the area the tool may reach, as long as the helical ramp diameter (shorter, down to a tenth of
  the tool diameter, where that does not fit; otherwise a plunge), then once along it flat, then straight to the
  nearest point of the first pass. Profile: down along the first pass to be cut, arriving at its start (a plunge
  when that pass is shorter than the circle a tenth of the tool diameter across). Maximum ramp stepdown (new
  operations: half the tool diameter) caps the drop per turn of a helix or profile and per there-and-back of a
  zig-zag. All ramps start at the ramp clearance height above the level before and are never steeper than the ramping
  angle. Predrill, Ramp radial clearance and Minimum ramp diameter: see the 2D linking section below. Not built:
  Smooth Profile.
- Lead-in and lead-out for pockets (Linking tab, Leads & transitions): horizontal radius, sweep angle and linear
  distance, Same as lead-in, as for 2D Contour. Our reading: they apply to the finishing pass along the walls (the
  reference's Leads on all finishing passes suggests that is where they go); without a finishing pass there are none.
  The arcs lie inside the area the tool may reach and are shrunk or left out when they would leave it. New pockets
  start with lead-in on (as on the owner's screen) at a tenth of the tool diameter; operations saved before have
  none. The lead feedrates show on the Tool tab while they are in use. Vertical lead radius and Perpendicular: see
  the 2D linking section below.
- Operations saved before these settings plan exactly as before (checked move for move against the previous code).

**2D operations: finishing, stepdowns, tabs at points, rest machining, feed optimization (2026-12-08).** Sources:
docs/CAM_FORMS_2D.md and docs/CAM_OPTIONS.md (2D Contour, 2D Pocket, 2D Adaptive Clearing, Slot, Trace). The manual
names these options without describing the moves; what follows is our reading. Operations saved before these settings
have none of the new keys and plan exactly as before (the server test strips them from fresh operations and compares
the moves).
- Multiple finishing passes (2D Contour; number of finishing passes, finishing stepover): the passes nearest the wall,
  each the finishing stepover further in than the one before, the last one on the wall; roughing passes stand beyond
  the outermost finishing pass. Repeat finishing pass: the last pass once more at the same place. Finish feedrate: the
  finishing passes, or the last pass when they are off (an operation saved before has none and cuts it at the cutting
  feedrate; new operations start at the cutting feedrate). Every pass keeps its own leads, as with the reference's
  Leads on all finishing passes ticked (not offered as a tick: leading only onto the last pass would need passes linked
  without a retract, which our contour does not do).
- 2D Pocket: Finishing passes now has Number of finishing passes (each the finishing stepover further in, the furthest
  in first; the clearing stops a finishing stepover beyond the furthest), Repeat finishing pass and Finish feedrate
  (the passes along the walls, their overlap included; leads stay at the lead feedrates).
- Multiple depths (2D Contour and 2D Pocket): Finishing stepdowns (how many of the lowest levels) and Finishing
  stepdown (how far apart they are); the roughing levels above them keep the maximum roughing stepdown, or with Use
  even stepdowns are all the same height apart. Finish only at final depth (shown when finishing passes are on): the
  finishing passes are cut only at the last level, in one go over the full height; the levels above stop a finishing
  stepover beyond the furthest finishing pass (contour: one pass there in place of the finishing passes), so the
  finishing passes never take more than a finishing stepover.
- Tab positioning At points (2D Contour, Tabs section): a selection box in the Tabs section takes clicks on edges
  (the point clicked, or the corner when near an end) and spots on faces; each tab goes on the outline nearest the
  click, at the point of the last pass nearest it, and is carried across to the passes before it as tabs by distance are. A click near a round corner
  of the pass puts the tab somewhere on that corner (every point of the arc is about as near). Stored in the part's
  own frame, so the tabs follow the WCS.
- Rest machining (2D Contour and 2D Pocket, Geometry tab after Tool orientation): rest material tool diameter, corner
  radius and stock to leave (the rest material source list is not offered: only a rest material tool). Pocket: the
  earlier tool is taken to have cleared the pocket wherever it fits; what it left (corners, narrow places, and at
  levels within its corner radius above the floor the rounded foot of the walls, worked out per level from the corner
  radius) is cleared by this tool with the pocket's own passes cut back to where they meet it, each entered straight
  down where this tool meets nothing the earlier one left. Contour: the earlier tool is taken to have run one contour
  pass beside the outline; only the stretches of each pass where this tool meets what it left (inside corners, and
  beyond the band it cut) are cut, each straight down and up in the cleared space, without leads or ramps. Below the
  earlier tool's floor (its stock to leave) everything is rest. Leftovers thinner than twice the tolerance are not
  counted. Closed outlines only (an open sketch line is refused), not with tabs, and rest material from previous
  operations is refused with a message. Tests check that every point the earlier tool could not reach and this one can
  lies within this tool's radius of a cut, and that no cut comes nearer the walls than the tool's radius.
- Feed optimization (2D Contour, 2D Pocket, 2D Adaptive Clearing, Slot, Trace; a ticked section on the Passes tab, off
  at first): maximum directional change (25 degrees), reduced feed radius (0.25 mm), reduced feed distance (1 mm),
  reduced feedrate (half the cutting feedrate at first) and Only inner corners (on). A corner is where the path turns by
  more than the directional change within a stretch no longer than a circle of the reduced feed radius takes to turn
  that much (a sharp point is such a stretch of no length); cuts within the distance before and after it run at the
  reduced feedrate (never faster than they were). Inner corners: the material round the outside of the turn, known
  from climb or conventional and the spindle direction; Slot and Trace have no such side, so every corner counts there.
  Only level runs of cuts are slowed (ramps, plunges and a trace climbing in Z are not).
- Not built from these forms: see the end of the 2D linking section below. Face has every option of its Passes tab
  but Use chip thinning and Both sides (owner's version only; what they do is not known).

**2D linking, entries and the later pass options (2026-12-08).** Sources: docs/CAM_FORMS_2D.md and docs/CAM_OPTIONS.md.
The forms name these fields without describing the moves; what follows is our reading. Every new key is optional:
operations saved before them have none and plan move for move as before (checked against the previous code for
contour, pocket, adaptive, slot and trace, and by the server test, which strips the keys from fresh operations).
- Keep tool down, Maximum stay-down distance, Lift height (2D Contour and 2D Pocket, Linking tab, Retraction section;
  2D Adaptive already had them): between passes and levels the tool stays at the level it left (or the lift height
  above it, never above the retract height) and goes straight across, then down at the plunge feedrate, only where the
  way is no longer than the stay-down distance and the tool, swept along the way, stays inside what moves wholly at or
  below that height have already cut (grown by a quarter of the tolerance). Otherwise it retracts as before. So it
  never crosses the part or stock nothing has cut: between two bosses, from an outline into its opening, or between
  the ends of lead arcs that bend away from the wall it goes up. New contours start with it off, new pockets on (the
  owner's screen); 50 mm and 0 mm. 2D Adaptive: Maximum stay-down distance now limits its moves across cleared area
  (new: 25 mm; saved before: no limit). Contour and pocket show Lift height only with Keep tool down ticked: our lift
  height is used only by those moves (the reference shows it always).
- Entry positions and Pre-drilled positions (2D Contour, 2D Pocket, 2D Adaptive; ticked sections on the Linking tab with
  a selection box each, stored in the part's frame). Each click adds the spot it stands for: the clicked spot of a
  face, the end of an edge when the click is near it, else the edge's point nearest the click; in Pre-drilled positions
  a round edge gives its centre and a hole's wall the point of its axis level with the click, so a hole is clicked
  anywhere on its edge or wall (browser check, 2026-12-08: before this a face gave a point of its own choosing and a
  hole's edge a point on its rim, where the tool would have plunged beside the hole). Tab positions take clicks the
  same way, without the hole centres. Contour: each pass
  starts at its point nearest an entry position; a pass that comes within the tool's diameter of a pre-drilled hole,
  with the straight way from the hole to the pass inside the cleared side, goes straight down the hole at each level
  and across, without ramp or lead-in. Pocket: the pocket is cleared from the middle of each area outwards, so a hole
  or entry position is used only where it lies in the area where that area starts (inside its first pass): straight
  down a hole there, the helix or zig-zag centred on an entry position (when it fits), the profile ramp arriving at
  the pass point nearest it, a plunge ramp going down there. Predrill ramp type: straight down at a pre-drilled
  position; when none lies where an area starts the pocket is refused with a message saying where to drill. A hole on
  the edge of the start area (where the plunge ramp would go down, on the first pass) counts: one within 0.001 mm of
  it is taken onto it. Adaptive:
  straight down a hole lying in a pocket's start area in place of the helix; the entry helix centred on an entry
  position when it has room there.
- Vertical lead-in and lead-out radius, Perpendicular (2D Contour and 2D Pocket leads): the tool comes down onto the start
  of the lead along an upright quarter circle of this radius, ending on the lead's line, and leaves the lead-out going up
  along one (halved up to three times where it would not fit under the feed height or inside the pocket). Perpendicular:
  the straight piece of the lead points straight away from the pass, not along the end of the arc. New operations:
  vertical radius a tenth of the tool diameter, perpendicular off; saved before: none. Pocket: they are used where its
  finishing pass is entered fresh and left with a retract.
- 2D Contour, Passes tab: Outer corner mode (Roll around corner, Extend to a sharp corner: the pass's sides carried on
  until they meet, squared off where that would reach more than twice the distance out; the reference's Make sharp
  corners belongs with compensation in the control and is not offered); Wall taper angle under Multiple depths (each
  level above the bottom moves towards the material by its height above the bottom times the tangent of the angle; the
  outline holds at the bottom; refused with rest machining and where a level's pass would fold away); Order by depth
  (every outline at a level before the next level down); Order by step (each pass to full depth before the next pass
  in, the outermost first); Preserve order (off: the nearest outline next; operations saved before keep the picked
  order); Both ways (every other pass the other way round; with the material side flipping, feed optimization treats
  every corner as inner). Order by islands is not offered: what it changes is not described, and our contour already
  finishes each outline before the next.
- 2D Pocket: Allow stepover cusps (no extra passes for the ridges a stepover larger than the tool's reach leaves);
  Ramp radial clearance (the helix or zig-zag keeps this far inside the first pass of the area it enters, which is
  where our ramps go; our reading); Minimum ramp diameter as its own field (new: a tenth of the tool diameter, as it
  was fixed before).
- 2D Adaptive: Order by depth (all its pockets at a level before the next level), Wall taper angle under Multiple depths
  (each level above the bottom reaches further into the walls by its height times the tangent; refused where a level
  would split the pocket differently).
- Slot: Backoff distance (at the end the tool moves back along the slot centre line by this much at the floor before it
  goes up; never further than the slot is long). Trace: Compensation direction Center, Left, Right (left or right: the
  tool's centre a tool radius beside the line, seen from above looking the way it was picked; inside or outside a
  closed line accordingly; the height of each point from the nearest point of the line; refused where the tool does not
  fit; with Both ways the tool stays on the same side).
- Not built: Compensation type In control and Wear and their radius allowance (GRBL, our post, has no cutter radius
  compensation); Smoothing and Smoothing deviation on every form (our moves and post carry no arcs, and the manual does
  not describe a point reduction we could prove gouge-free); Use morphed spiral machining, Use thin wall and Order by
  islands (not described concretely); 2D Adaptive fine stepdown, slot clearing and stay-down level (not described
  concretely) and leads; pocket wall taper; Smooth profile ramp; Trace maximum angle, up/down milling and retraction
  policy; Fragment extension distances; Wrap toolpath; Leads on all finishing passes as a choice.

**Tabs (2D Contour, Geometry tab).** A ticked section: tab shape (rectangular or triangular), tab width, tab height
and tab distance. Tabs are bridges left at the bottom of the cut so a part cut free of the stock stays held. They
are spread evenly along the last pass, about the tab distance apart, and carried across to the roughing passes. At
every depth below the tab height the tool lifts over each tab: straight up and down for a rectangular one (down at
the plunge feedrate), along a slope for a triangular one. The width is the material left along the outline; the
tool stays up over that and its own diameter. The cut starts between tabs. Tabs that do not fit along an outline
are refused with a message.

**Picking for contours and pockets.** Besides flat faces and their edges: a wall standing along the tool (flat,
round or swept) stands for the outline at its foot; for a contour a fillet or chamfer stands for the outline at its
lower rim; a level edge with no flat face beside it (a rim next to a fillet) gives the closed ring of level edges at
its height, with the tool on the side the faces beside it look towards. A pocket picked by the rim of an opening
goes down the wall to the floor. Openings in a pocket floor are cut across; islands are kept clear of only below
their tops.

**Bore and Circular (first version, 2026-12-05).** Both take holes as Drill does (walls or round rims along the
tool; no points) and a milling tool smaller than the hole. Bore: tolerance, pitch, multiple passes (number of
stepovers, stepover), finishing passes (finishing stepover), direction, repeat finishing pass, radial stock to
leave. It makes the hole from solid: one helix down the wall at the pitch, a flat turn at the bottom, and helixes
further in added by themselves so no core or ring is left standing (our choice; the reference assumes a hole that is
already open). Circular: tolerance, multiple passes, multiple depths with maximum stepdown and even stepdowns,
direction, repeat finishing pass, radial stock, horizontal lead radius and lead to centre. The hole must already be
open: the tool goes straight down its middle to each level and mills full circles with arc leads. Not built for
either: compensation in the control, wear compensation, entry positions, vertical lead radius, bosses (outside of
a round boss) for Circular.

**2D Adaptive Clearing, 2D Chamfer, Slot, Thread, Trace (first version, 2026-12-05).**
- 2D Adaptive Clearing: geometry as 2D Pocket. Tolerance, optimal load, minimum cutting radius, multiple depths,
  direction, stock to leave; linking: lift height, no-engagement feedrate, ramping angle, ramp clearance height,
  helical ramp diameter. The cleared area grows by the load per pass from a helix at the deepest point; each level
  ends with a pass along the walls. The width of cut is near the load, up to about 2.5 times it in tight gaps; a
  slot too narrow for a helix is entered by a full-width zigzag ramp. Not built: machine cavities off (stock
  contours), fine stepdown, wall taper, slot clearing, order by depth, smoothing, entry and
  pre-drilled positions.
- 2D Chamfer: geometry as 2D Contour, a tool with a tapered end. Chamfer width, chamfer tip offset, direction, leads.
  One pass with the cone through both corners of the chamfer. A floor close under the edge is not checked. Not
  built: chamfer clearance, multiple passes.
- Slot: the floor of a slot; the tool runs along its centre line, ramping back and forth at the ramping angle to each
  level, then one pass end to end. A tool narrower than the slot still runs the centre only. Not built: backoff
  distance, preserve order, entry positions.
- Thread: holes as Drill (the hole's diameter is the thread's largest), a thread mill taken as single-form. Pitch,
  hand, pitch diameter offset, multiple passes, direction, repeat finishing pass, radial stock, lead radius, lead
  to centre. Right-hand climbing runs bottom up, right-hand conventional top down; left-hand mirrors. Not built:
  multiple threads, helical leads, compensation in the control, external threads on bosses.
- Trace: picked edges and whole sketches; lines that meet become one run. The tool's tip follows them at their own height plus the
  axial offset; axial offset passes (stepdown, number), pass extension, both ways, repeat finishing pass. Not built:
  left and right compensation, maximum angle, up/down milling, lead radii, retraction policy.
  Whole sketches of the part (2026-12-06) can be ticked as lines in place of or beside edges, as the reference picks a
  sketch: every curve but construction geometry, sampled to the tolerance and joined end to end with the edges.

**Simulation (first version, 2026-12-05).** Simulate in the CAM toolbar plays the job in hand: the left panel holds
the player (start, back and forward by move and by operation, play, end, time line, speed), display choices (stock
plain, by operation, or compared with the part: gouge, rest, to size; tool solid, see-through or hidden; toolpath
whole, up to the tool or none), readouts (position, feed, spindle speed, operation and move, time and distance),
the operations with their times, and checks (rapids through stock, cuts deeper than the flutes, gouges and rest
against the part). The stock is a grid of heights seen from the tool's side (3-axis milling only), accurate to its
cell size. Not built: holder, shaft and toolhead collisions, the holder drawn, stock handed from job to
job, the machine's own rapid rate (1500 mm/min is assumed). Turning jobs are simulated too (2026-12-08): see
"Turning simulation" under Turning.

**3D milling (first version, 2026-12-05).** Pocket Clearing (roughing), Parallel, Contour, Horizontal, Radial and
Spiral work on the whole part with nothing picked. The server reads the part's mesh onto a grid of heights seen
from the tool (at most 400 x 400 cells over the stock) and works out, per cell, how low the tool's tip may go
(drop-cutter). Since 2026-12-06 that grid only says where to look: the tool is placed against the part's triangles
themselves (`dropExact.ts`, closed form for flat, ball, bull-nose and pointed ends).
- Accuracy: the grid's values are worked out on the triangles at the cell centres; level outlines (Contour, Ramp,
  Horizontal, Pocket Clearing, Pencil) have every crossing found by halving to 0.000001 mm and are then made true
  between their points too, so round and sharp corners are as the model has them, to the operation's tolerance; the
  points of passes that follow the surface (Parallel, Radial, Spiral, Scallop, Morphed Spiral) are read off the
  triangles, with points added wherever the surface strays from a straight piece by more than a quarter of the
  tolerance. Measured on the owner's part at tolerance 0.001 mm: Contour beside a round wall of radius 64 keeps the
  tool centre at 66.9988 to 67.0002 mm (true 67), where the grid alone gave 66.73 and later 67.14.
- What limits it: (1) the triangles: CAM has the part meshed for itself to 0.001 mm (Options > Machining; 0.0001 mm
  can be chosen and takes minutes per part), so no toolpath is truer than that; (2) the operation's tolerance, which
  is how far thinning and straight moves may stray; a new finishing operation starts with the tolerance from Options
  > Machining (0.001 mm), roughing with its own coarser one (at 0.001 mm Pocket Clearing makes four times the moves, 597,000 on the
  owner's part, and Adaptive Clearing takes more than four minutes to plan);
  (3) Ramp moves between two level outlines and accepts a point up to 1.5 tolerances from where the tool is free;
  (4) Pocket Clearing and Adaptive Clearing take their areas from the triangles too, so they stop at the stock to
  leave and not a cell short of it; (5) polygon work is done on a grid of
  0.0000001 mm (0.00001 mm in the two adaptive strategies, where the finer grid doubled the planning time); (6) the
  simulation still shows the stock on its own grid of heights, so its picture is not this accurate.
- Links: a stay-down move between passes follows the surface with the same refinement as a pass; one that would feed
  down steeper than 45 degrees retracts and comes down again instead. Pocket Clearing never plunges straight into
  stock: where its helix does not fit, or the helix's end cannot reach the first pass, it runs down along the pass
  itself at the ramp angle (a pass needing more than 500 laps for that, or less than a tenth of the tool's diameter across, is left out and the job's warnings say how many).
- Tolerances may be set down to 0.000001 mm in every operation, and NC output is written with six decimals.
- Without triangles (tests on made-up grids) the old rule holds: every wall is taken to reach the next cell centre.
- Pocket Clearing: tolerance, maximum stepover, maximum stepdown, direction, flat area detection, stock to leave
  (on from the start), ramping angle, ramp clearance height, helical ramp diameter. Level by level from the stock
  top; areas open to the outside are entered from beside the stock, closed ones by a helix.
- Parallel: tolerance, stepover, pass direction, direction (also both ways), multiple depths, stock to leave, and
  (2026-12-08) Add perpendicular passes: at each level the same passes again at the pass direction plus 90 degrees.
  Not built: Machine steep areas (needs the passes' spacing measured across the slope at every point).
- Contour: tolerance, maximum stepdown, direction, stock to leave. Closed passes at fixed heights; each is entered
  by a plunge from the feed height. 2026-12-08: Order bottom-up (the same levels from the bottom up) and Flat area
  detection (an extra level at the height of each flat area between top and bottom, plus the axial stock; levels
  within the tolerance of each other merge). Not built: Machine shallow areas, Machine cusps, Contour offset (the
  help gives no concrete rule for where the extra passes go).
- Horizontal: tolerance, maximum stepover, direction, stock to leave. Level faces only, each at its own height.
  2026-12-08: Axial offset passes (number of stepdowns over each flat area, maximum stepdown apart, the last on the
  flat; only over the flat's own area, where nothing of the part stands higher, so they cannot cut into it) and
  Order by depth (every flat at one step before the next step down; otherwise flat by flat).
- Radial: angular step, angle from and to, inner and outer radius, centre, direction, multiple depths.
- Spiral: stepover, clockwise, inner and outer radius, centre, from the inside outwards, multiple depths, and
  (2026-12-08) Spiral mode: Spiral or Circles (closed circles a stepover apart from the inner to the outer radius,
  keeping clockwise and inside-out). Not built: Spiral with circles (the help does not say where it changes over).
- Scallop: tolerance, stepover, direction (also both ways), from the inside outwards, limit the number of stepovers.
  Passes run inwards from the part's edge an even distance apart, measured along the surface the tool's tip follows
  (not the part's own). Walls steeper than about 80 degrees are not followed: Contour is for those.
- Adaptive Clearing: tolerance, optimal load, minimum cutting radius, maximum roughing stepdown, direction, flat area
  detection, stock to leave (on from the start), keep tool down and stay-down distance, lift height, no-engagement
  feedrate, ramp settings. Flat or bull nose tools only. Places too small for the entry helix are left; where a
  link cannot stay down the tool retracts. No fine stepdown, order by depth or slot clearing.
- Morphed Spiral: tolerance, stepover, direction, from the inside outwards, stock to leave. Neither the help digest
  nor the owner's screens have a page for it, so these options are our own choice. Further spirals start where the
  outline splits around a boss or a hole.
- Ramp: tolerance, maximum stepdown, direction, stock to leave. Contour's steep-wall finishing with the tool ramping
  down along the wall; each chain is entered by a plunge. Shallow areas and floors are not finished.
- Pencil: tolerance, bitangency angle, shortest pass kept, and (2026-12-08) Overthickness: corners are found for the
  tool grown by it, so fillets up to its radius plus the overthickness count as corners; the pass is ridden with the
  real tool. One pass along inside corners; no number of stepovers or stepover (offset passes beside the corner need
  offsetting along the surface, not built), no direction, and it does not run down upright corners between two walls.
- Project (2026-12-06): picked edges of the part are followed as the tool sees them from above, the tip riding on the
  part below (placed against the triangles like every other strategy). Tolerance, axial offset (below 0 cuts into
  the part by that much), axial offset passes with maximum roughing stepdown, number of stepdowns and order by depth,
  both ways (open lines back and forth; our tick in place of the Direction list), stock to leave, and the pass
  options and fillets below. Stretches that do not lie over the part are left out, and an edge along the tool cannot
  be projected. Whole sketches of the part can be ticked as lines too, as for Trace. Not built: Reverse, chaining
  tolerance.
- Morph (2026-12-06): the picked edges must make two lines, both open or both closed; passes are spread between them,
  each point of a pass lying between the points the same share of the way along the two lines (the reference's
  "Simple" morph mode), the tool riding on the part. The second line is turned to run with the first. Tolerance, use
  stepover with maximum stepover (the widest place between the lines sets the number of passes) or a number of
  stepovers, pass extension, axial offset passes (always depth by depth), both ways, stock to leave. Whole sketches
  of the part can be ticked as lines too, as for Trace. Not built: number of offset stepovers and contour offset
  (what they do is not known from the screens).
- Flow (2026-12-06; `flow3d.ts`, the kernel side in `camGeometry.ts`): picked faces only (picked edges are refused).
  The passes are lines of constant V (Along U) or constant U (Along V) of each face's own parameters, the number of
  stepovers + 1 of them spread evenly in the parameter from one edge of the face's range to the other; the tool rides
  on the whole part below them as in Morph (3-axis only). The kernel evaluates the face's surface on an even grid over
  its parameter range, halving until straight pieces stay within the tolerance (at most 400 pieces each way), and
  samples the face's edges in the same parameters; a pass is cut only where it lies inside those edges, so a hole in
  the face or a trimmed patch is left out. A face standing along the tool (a line from above) is refused. Tolerance,
  isometric direction, number of stepovers, both ways (our tick in place of the Direction list), tangential fragment
  extension distance (the shared fragment extension), stock to leave, the pass options below and the vertical lead
  radii. No fillets (the reference has none). Not built: Flow mode, Cutting mode, Pass direction, Flip, tangent
  propagation, Propagate along Z, chaining tolerance, Use multi-axis and its tilts, smoothing, feed optimisation.
- Pass options (2026-12-06; Project, Morph, Flow, Parallel, Radial, Scallop, Pencil; `passes3d.ts`). Up/down milling: Don't
  care, Up milling or Down milling; a pass is split where its slope turns (only once it has gone back by more than 0.002 mm, so the ripple of a level
  face does not split it) and each piece is cut the chosen way; slopes
  within the up/down shallow angle are cut as they come (our reading of the option names; the help digest has no
  text for them). Minimum fragment length: pieces of a pass shorter than this are left out. Fragment extension
  distance: open pieces are carried on straight along their own direction at both ends, never below the part.
  Vertical lead-in and lead-out radius (Linking tab): an upright arc onto and off each pass that is not reached by a
  stay-down link, at the lead-in and lead-out feedrates; the arc is checked against the part, its radius halved
  (twice at most) where it would cut in or start above the retract height, and left out where that does not help.
- Fillets (2026-12-06; Project, Morph, Parallel, Radial, Scallop, Contour, Ramp; `fillet3d.ts`): one fillet radius.
  The tool is placed as if every inside corner of the part sharper than the radius were rounded to it, so it never
  turns sharper there and leaves the stock of the corner. Ball end mills only (the form shows the section for a ball
  end mill; another tool with fillets on is refused). Worked out on the triangles: the tool's centre may be wherever
  it lies within (fillet radius - tool radius) of a place where a ball of the fillet radius touches nothing; where
  the corner is not sharper than the fillet the height is the plain one exactly, and it is never lower; a corner that
  would lift the fillet ball by less than 0.002 mm is left as it is (the facets of a meshed hollow face are such
  corners). A radius no
  larger than the tool's changes nothing. The foot of the part's outside walls is not rounded (the stock's bottom is
  not a face). Where a corner is rounded the height is 0.002 mm under the ideal fillet (so it meets the plain height
  without a step) and the place the fillet ball rests is found on a kept lattice down to about 0.003 mm and then
  closed in on, which can leave a few tenths of a micron more. Planning takes about ten times as long with fillets
  on, because every placement also drops the fillet ball: measured on the owner's part (215,812 triangles, 6 mm
  ball, 3.3 mm fillet, quiet machine) a Parallel at a 4 mm stepover took 143 s against 14 s plain.
- Machining boundary and slope (2026-12-06; Parallel, Radial, Scallop, Spiral, Morphed spiral, Pencil, Project,
  Morph, Contour, Pocket, Horizontal, and since 2026-12-08 Ramp and Adaptive (not Flow, which has no boundary in the reference form); the slope not on Pocket, Horizontal and Adaptive, whose reference forms have no Slope section; `limits3d.ts`). Stored on the
  operation itself (`boundary`, `slope`); absent means none, and with none every path is as before. Boundary modes:
  None, Bounding box (the rectangle of the model's box seen along the tool), Silhouette (the outline of the part seen
  along the tool, holes through it left out: found at the cell centres, placed on the triangles' own edges by halving
  and its corners closed in, so it is true to the operation's tolerance; a sliver of the part narrower than a cell
  can be missed) and Selection (since 2026-12-08 faces and edges picked on the part in a selection box, besides
  the closed outlines of sketches of the part ticked in a list. A picked face counts with what it covers seen along
  the tool: its triangles meshed to 0.3 of the tolerance, projected, joined and their outline simplified to 0.7 of it,
  so the shadow is true to the tolerance; a face standing along the tool has no shadow and is refused. Picked edges
  must close into loops. Edge and sketch loops count even-odd (an outline inside another a hole and one inside that
  an island again); the face shadows are added to that area. An open line, an outline or face standing along the
  tool, a lost pick or a sketch no longer in the part stops the operation with a line saying so; stored as
  `boundary.faces` [{at, normal}] and `boundary.edges` [points] in the part's frame). Tool containment: tool inside the boundary (moved
  in by the tool's radius), centre on it, or outside it (moved out by the radius, round corners); additional offset
  moves it further out (below 0: in). The result is the area the tool's centre may cut in. Passes are cut exactly
  where they cross it, the cut point placed on the pass and never below the tip's height there; ends carried on by
  the fragment extension are cut back at the boundary; a stay-down link is only made where the straight way between
  the runs lies within the boundary, otherwise the tool retracts. Contour loops crossed by the boundary become open
  pieces; Pocket, Horizontal and Adaptive clear the areas at each level less what lies outside the boundary (Adaptive
  then treats material beyond the boundary like a wall: it runs its wall pass along the boundary at the load). Ramp:
  an outline the boundary, the slope range or the rest areas leave whole is ramped as before, and a turn down to the
  next outline is only made where every point of it (looked at every half cell) lies within them, otherwise the chain
  ends with its level turn at the foot; an outline they cut open is cut in pieces flat at its own level, as Contour
  does, never ramped (ramping through a cut-away piece could not be made sound). Lead arcs come
  down from above the pass and may reach past the boundary by their radius. Slope (its own tick): from and to slope
  angle in degrees, 0 level and 90 upright; only where the surface the tool's tip rides on slopes within the range is
  cut (its steepest slope from tip heights 0.001 mm either side, looked at every cell along a pass and cut where a
  limit is passed to within the tolerance, 0.01 mm at most). Stay-down links may still cross steeper ground. Not
  built: Silhouette aperture, Contact point boundary, Contact only, Reverse and tangent propagation.
- Rest machining (2026-12-07; Parallel, Radial, Scallop, Spiral, Morphed spiral, Pencil, Project, Morph, Contour,
  and since 2026-12-08 Ramp; `limits3d.ts` restArea). Its own tick in the Geometry tab; stored as `rest` {diameter, cornerRadius, stockToLeave},
  absent (or null) meaning off, and with it off every path is as before. Built: the rest material tool given by
  diameter and corner radius (0 a flat end mill, half the diameter a ball; first ticked: twice this tool's diameter,
  flat) and its stock to leave. Only where that tool could not reach and left material that this operation's tool
  would cut is cut. How: the rest tool's exact tip height at each cell centre (against the triangles, grown by its
  stock to leave plus this operation's stock); the surface it leaves, the lowest its end (grown by this operation's
  stock only, so its own stock stays on as rest material) gets over every cell, worked out on the grid as the drop
  turned upside down; then this tool dropped on that surface and on the part's grid alike, a cell counting as rest
  where the first is higher by more than the threshold: the tolerance, at least 0.01 mm and a tenth of a cell.
  Positions between cell centres are allowed for by taking each tip as the lowest of its 3 x 3 cells and letting the
  end reach half a cell diagonal further, so the left surface comes out a little low rather than high: open faces
  both tools reach (flat ground, wall feet a flat tool reaches, a dome under a flat end mill) are not taken for rest,
  and leftovers thinner than about half a cell diagonal on walls can be missed (on floors and tops a stock to leave
  above the threshold makes everything rest, as it should). The mask is grown by one cell; passes and contour loops
  are cut where they leave it, found by halving along each piece to within the tolerance (0.01 mm at most); the cut
  heights are the exact ones. Fragment extensions may run on past it, as with the slope; stay-down links follow the
  usual rules and may cross ground with no rest material. When no cell is rest the operation stops with "No pass is
  left: the rest material tool reaches everywhere this tool does". Fillets (rounded inside corners) are not taken
  into account in the comparison. Costs about as much again as the operation's own drop: a Parallel on a 40 x 40 mm
  test part at 0.25 mm cells took 2.0 s against 1.0 s. Ramp cuts its outlines to the rest areas as Contour does (see
  the boundary bullet for what that does to the ramping). Rest material source (2026-12-08, all of these and the
  two below): From operations (`rest.source: 'operations'`, the operations above this one in the job ticked in a
  list under it, `rest.operations` their ids; none ticked stops the operation with a line saying so), From previous
  operations (all above it) or From a rest material tool. From operations, the stock they leave (the simulation, as
  for rest roughing below) is mapped onto the planning grid; this tool dropped on that stock and on the part (with
  its stock to leave) at each cell, a cell is rest where the first is higher by more than the threshold, grown by a
  cell, and passes are cut to it as above. So cusps an earlier finishing pass left count when taller than the
  threshold. Not built: the rest tool's taper angle and shoulder length, a rest material file, and the rest material
  adjustment (ignore cusps, adjustment offset). Horizontal and Flow have no rest machining in the reference.
- Rest roughing (2026-12-08; Pocket Clearing and Adaptive Clearing; `limits3d.ts` restRough). The Rest machining
  section has a Rest material source list: From previous operations (stored `rest.source: 'previous'`) or From a rest
  material tool (`'tool'`; a saved `rest` without a source means this); the tool fields show only for the tool.
  The standing stock: from previous operations, the server runs the toolpaths of the operations above this one in
  the job (not suppressed, failed ones taking nothing away) through the simulation and takes its heights grid (the
  same cells as the planning grid: 0.1 mm, at most 400 x 400); the operation's kept path is planned again whenever
  any of those operations' paths would be (its cache key holds theirs), and posting it alone still plans them first.
  From a tool: the surface that tool leaves when taken to have cut everything it could down to the part plus its
  stock to leave, never above the fresh stock. At each level only the part of the level area is cleared where this
  tool, at a cell centre it may stand on at that level, would cut more than the threshold of standing stock: restThreshold,
  the tolerance, at least 0.01 mm and a tenth of a cell, taken upwards (thinner skins are left) and sideways (the end
  taken that much narrower, so slivers an earlier pass left within its tolerance beside a wall do not bring passes
  along every wall). That region is grown by a cell. So where to cut is grid-accurate (about 1.5 cells); the cut
  heights are the levels exactly and the passes keep the exact level outlines wherever they meet the part. Pocket:
  areas at a level are cut back to that region; an area is entered straight down at an outline point over which the
  tool's whole end meets no more than the threshold of standing stock (the 2 x 2 cell centres around it), otherwise by
  the helix or the ramp along a pass as before (from the ramp clearance above the level before, which this
  operation has cleared or found clear); a pass that cannot be reached from where the tool has cut is also entered
  straight down at such a point if it has one; passes over no standing stock are left out. Adaptive: the cleared
  area each level starts from is everything but the standing stock within the tool's reach of that region, so the
  tool only engages what stands, at the optimal load, and comes down over cleared area. From a tool, the surface is
  worked out twice: a little low (as restArea does) for where to cut, and a little high (tips at cell centres only)
  for where the tool may come straight down, so it does not assume material gone where the tool may have left it.
  With nothing to cut the operation stops with "No rest material is left for this tool: the earlier operations leave
  nothing it can reach" (or "the rest material tool reaches everywhere this tool does"). Measured on a 40 x 40 mm test
  part at 0.25 mm cells (busy machine): a 6 mm Pocket after a 12 mm one took 0.6 s (rest from the previous
  operation) and 1.0 s (from a rest tool) against 0.7 s for the plain pocket; Adaptive 2.8 s and 3.3 s. On the
  server a 20 x 20 mm part at 0.1 mm cells, an 8 mm pocket then a 4 mm rest pocket, simulation included, planned in
  3.2 s, and in 4 ms again with nothing changed. Not built: From job stock as its own choice (the first operation of a job with From
  previous operations sees the fresh stock, which is the same thing), Union of all dependent operations, a rest material file, the rest tool's taper angle and shoulder length, the rest
  material adjustment (ignore cusps, adjustment offset); slivers thinner than the threshold beside the tool are not
  counted.
- Ours: "Also machine beside the part" (off: passes stop at the part's edge), "Centre on the part".
- Retraction policy (2026-12-08; Linking tab of Parallel, Radial, Scallop, Spiral, Morphed spiral, Pencil, Project,
  Morph, Flow, Contour and Ramp; `link3d.ts` linkTo). Where the tool does not stay down between passes: Full
  retraction (up to the retract height, across, down; the default, and what an operation saved without
  `linking.retraction` does, move for move), Minimum retraction (straight up to the lowest height at which the tool
  clears the part all along the straight way across by the safe distance, across, rapid down to the safe distance
  above the next pass and down at the plunge feedrate) and Shortest path (up by the safe distance, straight across to
  the safe distance above the next pass where that line keeps the safe distance from the part all the way, otherwise
  as minimum). The way across is checked against the triangles every quarter of a run step, the part grown by the
  stock to leave (the safe distance is measured after it, as the help says), and against the stock standing when the
  operation runs (2026-12-08, fix from the browser check: before, rapids kept clear of the finished part only and ran
  through uncut stock): the job's stock less what the earlier unsuppressed operations cut, from the simulation's height
  field (`plan.ts` standingBefore, `linkStock.ts`; an operation using these policies is planned again when an earlier
  one changes). Each cell counts as a column over its whole square and the tool's end is looked at in rings, so the
  clearance is never less than the safe distance and at most about a cell (and a sixth of the end's height) more. With
  no stock known (the core functions called on their own) the fresh job stock counts. What the operation itself cuts
  is not taken away while it runs: over stock nothing cleared before, the links stay the safe distance above the stock
  top, which is still lower than full retraction when the retract height is higher. Neither goes above the retract height:
  where that would be needed, full retraction. Safe distance (`linking.safeDistance`, default 2 mm) shows for
  those two. Maximum stay-down distance is the existing stay-down distance (`keepDown`, `stayDown`; 0 is off), shown
  on these forms (not Project, which links each picked curve on its own); stay-down links follow the part and
  retract where they would leave it or climb steeper than 45 degrees, as before. Not built: the transition type and
  its fields (the help names Straight line / Smooth / Follow surface without saying what decides them), lift height,
  the ramp type and its fields for finishing passes, entry positions; the policy on Pocket, Horizontal and Adaptive
  (they keep their own linking).
- Shaft and holder (2026-12-08; Tool tab of every 3D strategy; `holder3d.ts`). No tick of its own: the mode turns it
  on and off (`shaftHolder`; absent, null or Disabled is off, and then every path is as before). Mode: Disabled, Trimmed, Detect tool length, Fail
  on collision; Use shaft and its clearance (default 1 mm), Use holder and its clearance (default 5 mm). The shaft is
  the tool's body from the shoulder length (at least the flute length) up to the body length, as wide as the shaft
  diameter (the cutter's when none); the holder the library's holder sections stacked on the body length (cones taken
  as steps never narrower than they are, at most 0.05 mm too wide). Each piece is checked as an upright cylinder
  reaching up forever grown by its clearance, dropped exactly on the triangles; so a holder that narrows upward
  counts as wide as its widest piece below. Measured from the part, not the stock. Planned moves are looked at every
  half cell. Trimmed: feed moves are cut where the check starts to fail (to within the tolerance, 0.01 mm at most)
  and the pieces between left out, the tool going up to the retract height, across and down around each gap; a
  warning says how many mm of cuts are left out; with nothing left the operation stops. Detect tool length: the path
  is kept and a warning says how much further out of the holder the tool must stand (and the length below the
  holder that makes), and where the shaft comes too near, which a longer tool does not help. Fail on collision: the
  operation stops at the first place either comes too near. In every mode a rapid that comes too near is warned of.
  Not built: Pull away (tilting the tool needs more than 3 axes), the holder drawn in the view, a check against the
  stock or fixtures (the simulation still reports the holder entering the stock; the 2D operations warn of it when
  planned, see "Tool too short for the cut").
- Not built in any of them: shallow areas, cusp height, smoothing, feed optimisation, leads. Multi-axis Flow is not
  built (3D Flow is 3-axis only).
- Toolpaths are kept by the server until an operation's settings, picks, the stock or the part change, since the
  roughing of a large part takes about a minute to work out.

**Manual NC (first version, 2026-12-05).** A step in the job's list that cuts nothing and has no tool; in milling
and turning jobs alike. Its lines go into the program before the operation that follows it, or before the program's
end. Built: Comment (a comment line), Stop (`M0`, with an optional message as a comment before it), Optional Stop
(`M1`), Dwell (`G4 P` seconds), Pass Through (one line exactly as typed, not checked). Not offered, because a GRBL
control has nothing to carry them out: Tool Break Control, Measure Tool, chip transport, door, Calibrate, Verify,
Clean, Action, Print and Display Message, Alarm, Alert, Force Tool Change, Call Program.

**Simulation: shaft and holder (2026-12-05).** Besides rapids into the stock and cuts deeper than the flutes, the
simulation reports the shaft (where it is thicker than the cutter) and the holder (when the tool has one from the
library) entering the stock. Looked at every few cells of travel, not at every move, against the stock as cut so
far, which includes the part once it is cut free of the stock around it. Fixtures and clamps are not known to it.

**Warnings of a job.** Besides the machine's travel and speeds, the preview warns when an operation cuts below the
stock's bottom (ours).

**Cutting into the part as told (ours, 2026-12-08).** A 2D operation cuts what its picks and settings say, as the
reference does, even where that goes into the part: a pocket or contour straight down from a loop the model overhangs
(a pocket floor reaching under its walls, a hole with a lip or a narrower opening higher up, a hole picked by its
bottom edge above an exit chamfer), a wall taper leaning into an upright wall, a trace below its line or beside it over
the part, a drill deeper or wider than the modelled hole, a bottom height set below the model. The cut is not changed;
the operation gets a planning warning instead, in its form and in the job's warnings: "The tool reaches up to 1.000 mm
into the part near X… Y… Z…: the model stands over the picked outline there" (the reason names the taper, the trace,
the drill or the chamfer when one of them is the cause). The depth is how far the tool reaches in, at most its
radius: a drill gone past the bottom of its hole by more than that reads as its radius, with "the model has no hole that
deep there" (material on or near the drill's axis); "wider than the hole" only when it is off the axis. It is worked out for Face, 2D Contour, 2D Pocket, 2D Adaptive,
Slot, Trace, Bore, Circular, Thread, Chamfer and Drill, on the machining mesh (0.001 mm): the tool, grown by the
stock to leave, measured against the part's triangles along every move, rapids included, warning when it reaches
farther in than the operation's tolerance plus 0.005 mm. A chamfer mill's cone from the chamfer's foot up to the
face it breaks is what it is asked to cut and is not measured at those heights (its tip, the cone below and the body
above still are). A radius mill (concave corner) is not measured.
The reference says nothing about overhangs over inside loops; we cut them as it does and warn. The 2D gouge check
(`GOUGE2D=1 npx vitest run apps/server/src/cam/gouge2d.test.ts`) asserts that every case it marks as cut as told
carries this warning and no other case does.

**Tool too short for the cut (ours, 2026-12-11).** The same 2D operations (Face, 2D Contour, 2D Pocket, 2D Adaptive,
Slot, Trace, Bore, Circular, Thread, Chamfer and Drill) also get a planning warning, in their form and in the job's
warnings, when the tool is too short for what it cuts: "The holder runs up to 8.500 mm into the stock near X… Y…,
with the tool's tip at Z…: the tool must stand at least 31.000 mm out of the holder (now 22.500 mm)"; the same for a
shaft wider than the cutter ("the cut needs at least … mm of the tool below the shaft"); and "The cut is up to
31.000 mm deep in places, deeper than the tool's 20 mm flutes near …". The operation's moves run through the
simulation (`toolLength.ts`) from the stock all the operations above it leave, on a 1 mm grid (coarser on a stock
over about 400 mm), so a pass in a slot an earlier operation cleared does not warn, and the operation's own earlier
levels count as cut (a pocket makes room for the holder as it goes down). The flute test is the simulation's own; the
shaft and holder are looked at every cell of the way along every move (the simulation looks only every few cells,
at the ends of moves), each cell taken as half its diagonal and half that step nearer the axis than its centre, so
the check errs towards a warning near a wall the holder just clears. The stock includes the part, so the holder
running into the finished part is warned of too. Only the deepest place of each kind is named. A tool with no holder,
no shaft wider than its cutter or no flute length gets no warning of that kind. The toolpath is not changed and
planning does not stop. Worked out again when an operation above changes, without planning the toolpath
again. Not built: fixtures, and the 3D strategies (they have their own shaft and holder check, against the part).

**A height from a selection.** Every height's list has "From a face, edge or point": a selection box appears under
it, and a click on the part sets the height to that of the clicked face, edge (its middle) or vertex along the tool,
plus the offset. One box per height; a new click replaces the old one. The point is stored in the part's own frame.
A sloped or curved face gives the height of the spot clicked.

**Starting feedrates (our choice).** Tool libraries carry feeds for rigid industrial machines. A new operation
starts at no more than 300 mm/min cutting and lead feeds and 60 mm/min plunge, whatever the tool's entry says; a
machine profile caps it further. A pocket has no lead feedrates: where it retracts at a feed it uses the cutting
feedrate.

**Machines.** Profiles kept on this computer: name, maker, X/Y/Z travel, highest spindle speed and feedrate, output
(GRBL milling). A job with a machine is warned when stock, tool travel, speed or feed exceed it, and new operations
start within its speed and feed whatever the tool's library entry says.

**Our own choices.** Multiple depths is on from the start for contour and pocket (the reference starts with it
off). Pocket tolerance 0.01 mm. The pocket's finishing pass runs at every depth. Offsets use the Clipper library.

**Not built, and limits to know.** Drill: tool orientation (3-axis only). Fine boring - shift and Back-boring need
an oriented spindle stop and a shift away from the wall, which GRBL and our machine profile cannot express. Guided
deep drilling (gun drilling) needs a gun drill and through-tool coolant that the tool library does not describe, and
its fields are not in the manual. Probe is a probing cycle, not a cut, and its fields are not known. Circular pocket
milling, Bore milling and Thread milling are not in the drill list: the Circular, Bore and Thread operations make the
same motion with their full options. No rigid tapping (GRBL has no spindle-synchronised feed). Contour and pocket: smoothing, stock contours, the Predrill and Smooth
Profile ramp types, ramp radial clearance, vertical lead radii and Perpendicular leads, open contours from picked edges
(an edge still brings its closed outline). A pocket follows the floor's outline, so
walls must be vertical. Contour leads are checked against their own outline only. A straight plunge is not checked
against the tool's ability to cut at its centre. Feed height for a hole below a pocket floor assumes the pocket is
cut first. Machines: one kind (3-axis milling), no posts to choose from, no tool-length or fixture checks.

**Round stock (2026-12-05).** A milling job's Stock section has a Stock shape list: Box or Cylinder. A cylinder lies
along the work coordinates' X, Y or Z (Z: standing along the tool) through the middle of the part's box on the other
two axes. Its diameter is either fixed or, at 0, the smallest circle about that axis holding the part plus twice the
radial stock; its ends take their own stock (top and bottom for Z, an amount at each end for X or Y). The stock mode
list does not apply to a cylinder. Heights, origins and machine travel use the box around the cylinder. The
simulation starts from the cylinder seen from the tool's side, so rapids into stock follow its round surface. Pocket
Clearing still enters "from outside the stock" by the box, so with round stock it may cut some air beside the
cylinder. Not built: a tube (inner diameter) for milling (turning jobs have one, see Turning). Stock from a solid or a
sketch came later (see "Job setup").

## Job setup (2026-12-08)

Sources: the installed manual (Job Setup, Job WCS from Model & Orientation, Stock and Part Configurations, the
tutorials' job and stock pages) and its pictures of the Stock, WCS and Post Processing sections.

**Stock.** The list is named Stock definition as in the reference: Automatic (box), Cylindrical, From solid, From
extruded sketch.
- Automatic keeps its three offset modes (no additional stock, sides and top-bottom, all six sides).
- Cylindrical: its diameter fixed or, at 0, from the part (the reference's Use stock radius), radial stock and stock at
  both ends, as before.
- From solid: another part of the project is the stock, as it is placed against the job's part (both parts' position
  and rotation; the placed copies of a patterned part are not used). The reference takes a solid body of a multi-body
  part or a part of an assembly; here every component is a part, so a part is chosen from a list (the other parts are
  not shown in the part's view to be clicked). No offsets apply.
- From extruded sketch: the closed outlines of a sketch step of the job's part, extruded. The manual pictures a Stock
  offset (how far over the model's top the stock begins) and a Stock thickness, plus Reverse direction. Our reading:
  the extrusion runs against the sketch's normal (into the part, for a sketch on its top), starting the stock offset out
  from the sketch's plane on the other side, as thick as the stock thickness; 0 reaches to the far side of the part.
  Reverse direction extrudes along the normal. An open line in the sketch is refused.
- For a solid or a sketch the stock box (heights, origin, facing, machine travel) is the body's box; its top seen along
  the tool is kept on a grid of at most 40000 cells (finest 0.1 mm), drawn see-through in the view in place of the box
  and used by the simulation as the fresh stock, so rest machining from earlier operations sees it too. The roughing
  strategies still start from the stock's box, as with round stock.

**Work coordinate system.** The reference's list (Use Origin & Orientation, Use Coordinate System, Use Stock &
Orientation, and Model & Orientation in the R3 help) is split in two lists here: Orientation and Origin.
- Orientation: Model axes (Z and X chosen among the model's axes, as before), or Selected face or edge: the tool axis
  from a click on a flat face (Z out of it, towards the tool), a straight edge, or a round edge or cylinder (Z along its
  axis); an optional X axis from a straight edge or a flat face, laid square to Z (without one, the chosen model axis
  laid square to Z). Flip Z and Flip X turn them round (ours: an edge has no side, so a flip is needed to choose it).
- Origin: a point of the stock box (Stock & Orientation), a point of the model box (Model & Orientation), the part's
  own origin, or a selected point: a vertex or a round edge's centre (Origin & Orientation).
- Picks are clicked in the view in selection boxes, as in operations, and kept by value in the part's own frame: they
  do not follow later changes to the model (pick again), as the heights' picks.

**Fixture.** Other parts of the project ticked as fixtures (vices, clamps), as placed against the part. They are drawn
see-through in the view and in the simulation. The preview warns, per operation and fixture, where the tool reaches
into one: the fixture taken as its top seen along the tool (anything under an overhang counts as fixture) on a grid
of at most 40000 cells (finest 0.5 mm), the tool as its tip widened to its radius. The simulation does not check them.

**Post processing.** WCS offset 0 to 6: 0 writes no work offset (the control's own stays active), 1 to 6 are G54 to
G59, all GRBL has; more is refused in plain words. Multiple WCS offsets (milling) reveals Work duplicates (the total
number of pieces), WCS offset increment and Operation order: Preserve order (the whole job at each offset in turn),
Order by operation (each operation at every offset), Order by tool (each tool's operations at every offset before the
tool is changed). The manual names the orders "by job, by operation, or by tool" and pictures "Preserve order"; the
other two labels are ours. A program whose last offset would pass G59 is refused. As in the reference, the duplicates
are not simulated (only the first piece is shown). Each operation's moves start at the offset it is cut at, going up
first, then across; the program warns that each offset's zero must be set on its piece, that the tool goes across at
the next operation's first height in the new offset, and that after a tool change Z zero must be set in every offset
used. The cutting time counts every duplicate. Manual NC steps before an operation are written each time it is cut.

**Not built.** Use Coordinate System (there is no coordinate system feature in the modelling yet). Home position
(along Z: what GRBL output should do with it is not described). Workpiece selection, model unit and scale (a job
machines its own part). Continue machining from previous job. Chuck (turning). Stock from a sketch or a solid for
turning jobs. A per-operation work offset (not in the reference). Picking sketch points, reference planes or axes for
the WCS (only the part's faces, edges and vertices). Fixture collisions in the simulation, and fixtures for turning.

## Turning (first version, 2026-12-05)

Sources: the core turning files (packages/core/src/cam/turn*.ts), docs/CAM_OPTIONS.md "Turning" for option names and
order, and docs/CAM_PLAN.md "Lathe" and "Posts" for the owner's lathe and firmware.

**Job.** A job's type is Milling or Turning, chosen while the job is new. A turning job has its own Stock section
(stock diameter, 0 meaning the part's largest diameter plus twice the side stock; side, front and back stock) and
Spindle section (spindle axis as a model axis pointing from the chuck to the part's free front end; highest and
lowest spindle speed; highest speed for threading). Since 2026-12-08 the Stock section also has Inner diameter (0:
solid) and Hole depth (0: through, measured from the bar's front end): a tube, or a bar drilled before turning.
Boring and inside grooves start from that hole; facing a tube stops just inside it by default, and parting uses the
hole when the cut lies within it. Turning only: a milling job's cylinder stock has no hole. The spindle line runs through the middle of the part's box. X0
is the spindle centre line and X a radius; Z0 is the part's front face. The machine profiles are milling ones and
are not used by turning jobs: the lathe's limits are job settings. A milling job takes only milling operations and a
turning job only turning ones; the other kind is greyed in the menus and toolbar and refused by the server.

**Outline.** The part's outside outline is read from its mesh about the spindle line, in slices 0.05 mm apart (fewer
on parts over 500 mm), and simplified without dipping into the part. A step shows within one slice of its place, on
the side of more material. The bore (2026-12-08) is read the same way from the front: in each slice the smallest
distance from the spindle line to the part, from the front face in as long as the line stays open, ending at the
first slice where the part closes over the line (the floor of a blind bore, or the back of a through bore). Each
reading is the nearest the mesh comes to the line, so the bore is never read too big (a faceted bore reads at its
flats, at most the facets' sag small); a step shows within one slice of its place on the side of more material. A
hollow the front closes off is not read (it cannot be reached); a groove in the bore behind a narrower part is
read as it is, and the boring paths bridge it as they bridge outside undercuts.

**Programmed point.** Every turning path is that of the tool's theoretical tip: X at the nose's lowest point, Z at
its chuck-side tangent point; for a grooving or parting insert, its chuck-side corner. Tools are touched off that way
(on a turned diameter and on a faced front). Nose-radius compensation is in the paths themselves.

**Operations.** Each has the tabs Tool (tool, coolant, the operation's own tool settings, Feed & speed: constant
surface speed, spindle speed, surface speed, maximum and minimum spindle speed, direction, feed per revolution and
the cutting, lead-in and lead-out feeds the operation uses, each shown with the mm/min it comes to at the spindle
speed), Geometry (typed values, each of which a click on a face, an edge or a point of the part can fill with its Z
along the spindle, its radius or its diameter; the chamfer's corner takes the outline corner nearest the click; the
number is taken at the click and does not follow the model afterwards), Passes and Linking.
- Turning Face: face Z, frontside stock offset, outer and inner radius; multiple passes (number of stepovers,
  stepover), finishing passes (stepover, multiple finishing passes, finishing feed), axial stock to leave; safe and
  retract distance. Passes from outside in, one stepover deeper each time.
- Turning Profile: Machine inside (boring) on the Tool tab, default off (on for a boring tool); tool clearance angle
  back; tolerance, roughing passes (maximum roughing stepdown),
  finishing passes (number of stepovers, maximum stepover, repeat finishing pass, finishing feed), radial and axial
  stock to leave; safe and retract distance, straight lead-in and lead-out (angle, length). Roughing along Z, then
  finishing along the outline; undercuts the tool cannot reach are bridged at its flank limits. Inside (2026-12-08),
  with a boring tool: the same passes in the bore, worked out mirrored. The tool comes in along Z at the hole's
  radius less the safe distance, cuts outward in X pass by pass, pulls inward (towards the centre) after each pass and
  leaves along Z the way it came; the finish runs along the bore and up the floor of a blind bore to the hole. It
  needs a hole in the stock (refused with the reason otherwise); the whole tool must fit: its reach across the hole
  from the tip (the insert with its nose and every corner, from its size, shape and the holder's angle, and the bar's
  cutting width, whichever is farther) plus the safe distance plus 0.01 mm must be no more than the hole's diameter.
  Retracts and leads towards the centre stop where the tool's far side would come within 0.01 mm of the far wall
  (taken at the hole's radius). Inside grooves are checked the same way against the start radius. Refused in
  plain words too: no bore in the part, the part needing material inside the hole, a bore deeper than a blind hole.
  The reference's Radii tab note (inside work needs the clearance and retract radii below the bore) is met by the
  rapids staying inside the hole; there are no radius boxes of their own.
- Turning Single Groove: groove front and back Z, bottom radius, start radius (starting at the outline's first dip);
  plunges side by side, pecking, then a finishing pass down one wall, along the floor and up the other. Machine
  inside (2026-12-08, default off; absent in saved operations means off): a groove in the bore, plunging outward from
  the start radius to the bottom radius (its largest radius), in and out along Z inside the hole; ticking it starts
  the groove at the bore's first groove and the start radius at the bore in front of it. The bar must fit the bore at
  the start radius; the stock needs a hole, and the groove must lie in front of a blind hole's bottom.
- Turning Profile Groove: cuts what the tool of the last Turning Profile before it in the job on the same side
  (outside, or inside with Machine inside) cannot reach. Without such an operation it says so (our choice: there is
  nothing to compare with).
- Turning Part: part Z (starting at the back of the outline), pecking, pass over the centre, reduced feed radius,
  reduced feed and reduced spindle speed (the tool backs out to change speed, never inside a cut).
- Turning Thread: thread diameter (crest), start and end Z (starting on the first cylinder from the front), depth,
  number of stepdowns or first cut depth, pitch, number of threads (multi-start), infeed mode (constant area or
  constant infeed), infeed angle, spring passes, lead-in (air before the thread), safe distance. One spindle speed
  throughout.
- Turning Chamfer: a corner chosen from the outline's outside corners (listed as Z .. X ..), chamfer width, angle and
  extension, stock to leave. One pass along the chamfer line with a lead-in.

**Output for the owner's lathe (GRBL 1.1g L-Mega fork).** Millimetres, X as a radius, feeds in mm/min (feed per
revolution is turned into mm/min at the speed in force; no G95), no G96 (constant surface speed is approximated by
changing S between passes), no G76 or G8x cycles, no M6: a tool change is M5, M9, a comment and M0, and the next
tool's X and Z are set before resuming. Each threading pass is one line "G33 Z.. K.." with K the pitch in mm per
revolution and no F word; G33 needs $40 set and hard limits on, and the output warns to check the flashed build reads
G33 the same way. After the spindle starts or changes speed the program dwells (G4) 2 seconds. File name ".nc".

**Turning simulation (2026-12-08).** Simulate plays a turning job in the same player as milling (time line, steps,
speed, readouts with X as a radius and Z, operations with times, stock colours plain, by operation or compared with
the part). The bar is a body of revolution: along Z it is cut into slices (0.01 mm, longer only on bars over 2 m),
each holding one ring of material from an inner to an outer radius, so the hole of a tube is in it from the start.
Each move takes away what the insert sweeps, worked out exactly at each slice's middle: the nose circle (both corner
circles of a grooving insert) and the flat-sided insert behind it, its two edges at the holder's lead angle and the
insert's end angle, as long as the insert's sides. It is drawn as its half section revolved. Checks: a rapid that
takes material away (by more than 0.01 mm), and the holder (outside tools: a block the holder's cutting width wide and
head length high above the insert; boring bars: the bar along Z, the cutting width across; grooving: the blade as
wide as the insert) running into the bar; the holder does not cut. Compared with the part's outline and bore within
the part's length, to the tolerance: to size, material left, gouge. Not built: threads (a helix cannot be shown on
a body of revolution: thread passes take no material and are not checked), the chuck, jaws and tailstock, tools
drawn other than as flat shapes in the lathe plane, the machine's own rapid rates (1500 mm/min is assumed).

**Not built.** Geometry that follows the model after it changes (the clicked values are numbers); inside facing,
inside chamfers and Machine inside on Turning Chamfer (the reference has it); drilling on the lathe (the hole is
given as stock); a stepped or tapered hole in the stock; left-hand tools (refused for
face, profile and chamfer) and left-hand threads; tailstock, go to home, compensation types other than in the
toolpath, retraction policies, confinement, rest machining, smoothing, pass direction, roughing overlap, allow
grooving, backoff distance, up/down direction, horizontal lead radii and lead extensions, fade thread end, threading
cycles, transfer stock, the secondary spindle, groove side and tip alignment, tool orientation; the owner's .cps
posts and output scripts; rapid rates for the time estimate.

## Operation manager (2026-12-08)

Sources: the owner's screens of the job's right-click menu (docs/CAM_OPTIONS.md, "Operation manager"), which give the
commands, their order and keys but not what each does in full; where no behaviour text was seen, the standard meaning
of the command is used and marked "our reading".

**Built.** The tree shows each job, its folders and operations in machining order: the order in the tree is the order
the toolpaths are planned in (rest machining from the operations above included), simulated and posted. Rows are
selected by click, Ctrl+click and Shift+click; the commands act on all selected rows. Double-click edits (folders:
opens or closes them). The job menu and the operation and folder menu follow the owner's screen: Edit..., Edit
notes..., Protect, Optional (greyed), Suppress, New operation, Create from template (greyed), New folder, Make default
folder (ticked), Expand all, Collapse all, Duplicate (Ctrl+D), Copy (Ctrl+C), Paste (Ctrl+V, ours: the screen has no
Paste on the job), Rename (F2), Delete (Delete), Move up (Alt+Up), Move down (Alt+Down), Select all (Ctrl+A). Enter
edits and the arrow keys move the selection.
- **Rename:** in place, as in the history tree: F2, the menu, or two slow clicks on the name; Enter keeps it, Esc
  leaves it. Jobs, operations and folders.
- **Order:** Move up and down step a row past its neighbour: an operation within its folder, out of the folder past
  either end (our reading), and over a whole folder at the top level; a folder past its neighbours. Rows can be
  dragged: onto an operation's upper or lower half to go before or after it (into its folder), onto a folder to go
  into it at its end, onto a folder's top edge to go above it. Dragging works within one job; jobs move up and down
  among the jobs of their part.
- **Copy, paste, duplicate:** copies get a new id and a name told apart ("Face1 copy", "Face1 copy 2"); Paste puts
  them after the last selected operation (in its folder), into a selected folder, or at the end of the job, also into
  another job of the same kind (milling or turning). Duplicate puts copies right after the originals; a folder is
  duplicated as "<name> copy" holding copies of its operations under their own names; a job is duplicated with its
  folders. Copies are not protected (our reading: a copy has no kept toolpath of its own). Copying a whole job is
  Duplicate (Copy is greyed on the job).
- **Suppress:** as before, now from the menu for several rows at once; on a folder or job it suppresses all their
  operations, and a folder shows suppressed when all its operations are (as feature folders do).
- **Protect** (our reading of the command: the toolpath is locked): a protected operation keeps the toolpath it had
  when it was protected, however the model, stock, WCS or earlier operations change since, and its settings cannot be
  changed until it is unprotected (its form opens greyed; name, notes, folder and suppression can still change). A
  lock marks it in the tree. The kept toolpath is written to one file per operation beside the projects
  (`projects/.studio/cam-protected`), so it outlasts a restart; when the model or job has changed since, the preview
  and the post say that the toolpath was kept. Milling and turning operations; a manual NC step has nothing to protect.
- **Notes:** a Notes section in the job and operation forms (Edit notes... opens the form with it first). The job's
  notes are written as comments at the top of the program, an operation's under its name (manual NC steps: before
  their lines); long lines are broken at spaces, and characters a control cannot read become "?".
- **Folders:** one level of folders within a job. New folder makes one holding the selected operations, where the
  first of them stands (empty, at the end, with nothing selected), and names it at once. A folder's operations are
  always cut together. Delete takes a folder away and keeps its operations, out of it (our reading, as feature folders
  do). Make default folder: new operations go into that folder (on the job: into the job itself).
- Old projects load unchanged: the new keys are absent until used, and a job without them plans and posts as before.

**Not built.** Optional: the reference posts an optional operation between block-delete markers so it can be skipped
at the control, but GRBL has no block delete, so it cannot be posted soundly and
the entry stays greyed. Create from template. Folders within folders. Pasting jobs (Duplicate copies one). A kept
toolpath does not travel in a .jarvis file: on another computer a protected operation is planned once more and that
toolpath is then kept.
