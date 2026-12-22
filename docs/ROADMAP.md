# Jarvis Studio: Roadmap

Goal (2026-11-13): a full parametric CAD app with the feature set of SolidWorks and Fusion, followed by CAM.
Every phase leaves the app usable, and every feature stays callable both from the toolbar and by Jarvis as a tool.

Out of scope: team and collaboration features (sharing, comments, multi-user editing, PDM, cloud data management).
This is a single-user local app: projects, exports, tool libraries and CAM data stay on this machine, with no cloud
storage, sync, rendering or computation. (Jarvis itself talks to Claude through Claude Code, or to another provider
with its API key when the owner picks one.)

Status key: [x] done, [~] partial, [ ] not started.

## Reference: SolidWorks part mode (2026-11-13)

The user's reference for what the app can do and how it behaves is SolidWorks part mode. Its look is not wanted:
the app keeps its own compact icon toolbar, floating popups and dark theme (no ribbon, tabs or left-side property
panel). Every command in the two SolidWorks ribbons is wanted:

Every tool is also to get the full set of options a professional CAD program gives it: the per-tool checklist is
in [FEATURE_OPTIONS.md](FEATURE_OPTIONS.md).

Features tab
- [x] Extruded boss/base, extruded cut, revolved boss/base, revolved cut, swept boss/cut, lofted boss/cut
- [x] Fillet, chamfer, linear/circular pattern, mirror, draft, shell, hole, thread, reference geometry (plane, axis, point)
- [x] Per-feature choice of sketch regions, one sketch used by several extrudes and cuts; live previews in forms
- [ ] Boundary boss/base and boundary cut
- [~] Hole wizard: types clearance, tap, heat-set, counterbore, countersink, nut trap and plain at standard sizes, from
  a picked face. Missing: positions from sketch points, several positions, own counterbore/countersink sizes.
- [ ] Rib, wrap, intersect
- [ ] Curves (helix and spiral done as a step of their own; missing: projected, composite, through points, split line)

Sketch tab
- [x] Exit sketch, smart dimension (drag out of a line), line, rectangle, circle, 3-point arc, slot, polygon
- [x] Trim, offset, mirror, sketch fillet/chamfer, extend, linear/circular sketch pattern, centre arc, centre rectangle
- [x] Point, centreline, move/copy/rotate/scale entities, display/delete relations, quick snaps, repair sketch,
  fully define sketch
- [x] Spline, fit spline, ellipse, parabola, conic, equation curve, text
- [x] Convert entities, intersection curve, silhouette, pierce
- [x] Rapid sketch

Tree
- [x] Part root, material, planes, origin, features with their sketch nested, rollback bar, suppress, rename, reorder
- [x] Names like Boss-Extrude1 / Cut-Extrude1 / Sketch1, the (-) under-defined mark on sketches, History folder,
  feature editing in the left panel
- [ ] Parent/child view

## Phase 0: Foundations (needed by everything after, and by CAM)

- [~] **Persistent face/edge/vertex references.** Done as pick points found again at each rebuild (nearest geometry,
  with fallbacks), used by fillet, chamfer, shell, draft, reference geometry and mates. Missing: naming by feature and
  sketch curve (topological naming).
- [~] **Selection in the viewport:** faces and edges picked and hovered; vertices in pick boxes, mates and Measure.
  Missing: a selection filter.
- [~] **Named parameters and equations** (`wall = 2`, `width = wall * 10`): global variables, `=` equations in the
  number fields of the part forms and in sketch dimensions, worked out again when a variable changes. Missing: see
  Values and equations in FEATURE_OPTIONS.md.
- [x] **Sketch snapping that behaves:** snap grid matches the drawn grid, snap onto curves and intersections,
  alignment with any sketch point, quadrants and arc midpoints.

## Phase 1: Sketcher parity

- [x] Lines, rectangles, circles, arcs (3-point, centre, tangent), slots, polygons, ellipse, spline, conic, text,
  construction toggle.
- [x] Trim, extend, split, offset, sketch fillet and chamfer, mirror, linear/circular sketch pattern, move/rotate/scale.
- [x] Project / convert model edges into a sketch; intersection curves; sketch on a selected face.
- [x] Constraints and dimensions: concentric, collinear, pierce, curvature, driven (reference) dimensions, automatic
  relations while drawing, over-constraint diagnosis (SketchXpert).
- [~] DXF import into a sketch (done); SVG import (not yet).

## Phase 2: Part modelling parity

- [x] Extrude, revolve, loft, sweep, fillet, chamfer, shell, hole, thread, draft, mirror, patterns, split, combine.
- [~] Extrude options: blind, through all, up to next, second direction, taper, offset start, from a selected face.
  Missing: up to face, vertex or body; thin feature.
- [~] Variable fillets, chamfer by distance-distance and distance-angle on picked edges. Missing: face fillet, setback,
  full round.
- [~] Boss with draft, hole wizard on a picked face, cosmetic threads. Missing: rib/web, hole positions from sketch
  points.
- [ ] Direct editing: press/pull, offset face, move face, delete face, replace face; thicken; scale.
- [~] Multi-body parts, body booleans (combine), split, mirror bodies. Missing: pattern bodies and faces, pattern
  along a curve / sketch-driven.
- [ ] Surfaces: extrude/revolve/loft/sweep surface, boundary, fill/patch, offset, trim, knit, thicken.
- [ ] Sheet metal: base flange, edge flange, bends, relief, unfold/flat pattern, DXF of the flat.
- [ ] Configurations / design variants driven by parameters.

## Phase 3: Assemblies

- [x] Components, instances, folders, explode, move/rotate.
- [~] Mates: coincident, parallel, perpendicular, tangent, concentric, lock, distance, angle. Missing: joints (revolute,
  slider, cylindrical, ball, gear).
- [~] Degrees of freedom, drag to move within mates, interference detection. Missing: motion study, collision
  detection while dragging, clearance verification.
- [~] Edit part in assembly context, snaps to other parts' sketches, combine with another part. Missing: sub-assemblies,
  BOM.
- [x] Measure in the assembly (asked 2026-12-01): faces, edges, vertices and points of any components and copies,
  as they are placed.
- [x] Show and hide mates (asked 2026-12-01, decided 2026-12-03): hiding a mate is suppressing it. Suppress and
  Unsuppress on a mate, a selection of mates or a mate folder do it, with the eye icons other tree items hide with.

## Phase 4: Inspection and output

- [x] Measure (distance, angle, radius between any picked entities; Jarvis tool exact on the B-rep), mass properties,
  centre of mass, densities per part material.
- [x] Section view (up to three planes, caps), draft analysis, curvature colours and zebra stripes, wall-thickness
  analysis. Missing: zonal sections, curvature combs.
- [x] STL, STEP, 3MF and DXF export; STEP, IGES, STL and SLDPRT import. DXF import into a sketch. Missing: SVG import.
- [x] 2D drawings: standard/section/detail views, dimensions, GD&T, title block, PDF/DXF export (Drawing workspace,
  see FEATURE_OPTIONS Drawings). Missing: shaded views, aligned/half/offset sections, ordinate and baseline
  dimensions, balloons and BOM tables, DWG.
- [ ] Rendering / appearances beyond materials.

## Phase 5: CAM

- [ ] Setup: stock, work coordinate system, machine and tool library.
- [ ] 2.5D: facing, 2D contour, pocket, adaptive clearing, drilling, chamfer/deburr; on picked faces and contours.
- [ ] 3D: parallel, scallop, waterline finishing; rest machining.
- [ ] Toolpath simulation with stock removal and collision checks.
- [ ] Post-processors (GRBL, LinuxCNC, Fanuc first), G-code export.
- [x] FDM slicing: the Print workspace slices the plate through PrusaSlicer (profiles, plate, per-print overrides, layer
  preview, g-code file). Not yet: sending to a printer, a profile editor in the app.
- Also: laser/plasma (2D profiles).

CAM depends on Phase 0 (picked faces and contours that survive edits) and Phase 4's exact B-rep access, so those
come first. The OpenCascade kernel already gives the exact geometry toolpaths need.

## The app itself

- [ ] To design (asked 2026-12-03): a small status window for a big task given to Jarvis, showing what is really
  going on while it works: the agents it started and what each is doing, the step it is on, what is done and what
  is still to come.
- [ ] To design (asked 2026-12-03): automatic updating of the installed app from the published releases, with its
  options in Options (check on start or never, install by itself or ask first, check now, the version in use and the
  newest one). Checking contacts the release page, so it can be switched off; nothing of a project is ever sent.
