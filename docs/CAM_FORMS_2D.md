# CAM form layout: Drilling and 2D Milling

Field-by-field layout of the HSMWorks operation forms in scope. Lists C, H, R, D, O are the shared lists of
docs/CAM_OPTIONS.md. "Seen" = shown in a picture (owner's screen first, else the help picture); "placement inferred"
= named by the help page but not pictured, placed from page order and names.

Conventions used below:

- Every form has the same header above the tabs: operation icon + name ("Drill1", "Face1"...) with a "?" button, then
  OK (green tick) and Cancel (red cross), then a row of icon-only tab buttons. Tab buttons carry icons, no text.
- "number box, icon only" = spin box with an icon at its left and no text; the name is a tooltip.
- "number box, labeled" = a text label stands above the box ("Spindle speed:"), often with an icon at the left of the
  box as well (noted "+ icon").
- Every section title bar ends with a collapse chevron. "(tick: yes)" = a tick box sits in the title bar.
- Height block (Heights tab): for each height, a visible label ("Clearance height:"), then a list, then a number box
  with an icon (the offset). When the list is set to From Contour or From Selection a reference selection box
  appears (internal name `<height>Ref`); placement inferred, never pictured.

---

### Drill Wizard
Source: both (owner's screens 174740, 184612, 184640; help pictures DrillWizard_1-3).

- **Tool** (tab 1)
    - **Tool: None** (has its own tick: no; expanded) — title shows the chosen tool
        - libraries : list ; "All Libraries" ; values: the tool libraries ; — ; seen
        - Library... : button ; — ; opens tool library ; — ; seen
- **Geometry** (tab 2)
    - **Tool Orientation** (has its own tick: yes; off, contents greyed, expanded on owner's screen)
        - tool orientation : list ; "Use Origin & Orientation" (greyed) ; list O ; viewSelection ; seen
        - origin : selection box, one line, with origin icon (axes) and a pink colour swatch ; empty ; selects a
          point/vertex (inferred) ; — ; seen
        - orientation : selection box, one line, with orientation icon and a purple colour swatch ; empty ; selects a
          plane/face/edge (inferred) ; — ; seen
        - Reverse Z-axis : tick ; — ; — ; viewReverseZ ; placement inferred (help only; not on owner's screen)
    - **Holes** (has its own tick: no; expanded)
        - Tool orientation mode: : list, labeled ; "3+2 axis" ; other values not seen ; viewMode ; seen
        - Limit angle : tick ; off ; — ; doLimitAngle ; seen
            - Minimum angle : number box, icon only ; — ; — ; limitAngleMinimum ; placement inferred
            - Maximum angle : number box, icon only ; — ; — ; limitAngleMaximum ; placement inferred
        - Limit diameter : tick ; off ; — ; doLimitDiameter ; seen
            - Minimum diameter : number box, icon only ; — ; — ; limitDiameterMinimum ; placement inferred
            - Maximum diameter : number box, icon only ; — ; — ; limitDiameterMaximum ; placement inferred
        - Include drilled holes : tick ; on ; — ; includeDrilledHoles ; seen
        - Include bored holes : tick ; on ; — ; includeBoredHoles ; seen
        - Include through holes : tick ; on ; — ; includeThroughHoles ; seen
        - Include split holes : tick ; off (help picture) ; — ; includeSplitHoles ; seen in help only, NOT on owner's
          screen
        - Include fillets : tick ; off (help picture) ; — ; includeFillets ; seen in help only, NOT on owner's screen
    - **Ordering** (has its own tick: no; expanded)
        - Minimize tool axis changes : tick ; on ; — ; minimizeToolViewChanges ; seen
        - Minimize tool changes : tick ; on ; — ; minimizeToolChanges ; seen
        - Minimize distance : tick ; on ; — ; minimizeDistance ; seen
- **Heights** (tab 3)
    - **Heights** (has its own tick: no; expanded)
        - Clearance height: : list, labeled ; From Retract Height ; list H ; clearanceHeightMode ; seen
            - clearance offset : number box, icon only ; 10mm ; — ; clearanceHeightOffset ; seen
        - Retract height: : list, labeled ; From Stock Top ; list H ; retractHeightMode ; seen
            - retract offset : number box, icon only ; 5mm ; — ; retractHeightOffset ; seen
        - Feed height: : list, labeled ; From Top ; list H ; feedHeightMode ; seen
            - feed offset : number box, icon only ; 5mm ; — ; feedHeightOffset ; seen
        - Top: : list, labeled ; From Hole Top ; list H + From Hole Top, From Hole Bottom ; topMode ; seen
            - top offset : number box, icon only ; 0mm ; — ; topOffset ; seen
        - Bottom: : list, labeled ; From Hole Bottom ; list H + From Hole Top, From Hole Bottom ; bottomMode ; seen
            - bottom offset : number box, icon only ; 0mm ; — ; bottomOffset ; seen

### Drill
Source: both (owner's screens 185603/185840, 185900, 185920/185803, 185944; help pictures Drill_1-4).

- **Tool** (tab 1)
    - **Tool: None** (has its own tick: no; expanded)
        - Library... : button ; seen
        - Coolant: : list, labeled ; Flood ; list C ; tool_coolant ; seen
    - **Feed & Speed** (has its own tick: no; expanded)
        - Spindle speed: : number box, labeled + icon ; 5000rpm ; — ; tool_spindleSpeed ; seen
        - Surface speed: : number box, labeled + icon ; 78.5398m/min ; — ; tool_surfaceSpeed ; seen
        - Ramp spindle speed: : number box, labeled + icon ; 5000rpm ; — ; tool_rampSpindleSpeed ; seen (owner's only;
          missing in help picture)
        - Plunge feedrate: : number box, labeled + icon ; 1000mm/min ; — ; tool_feedPlunge ; seen
        - Retract feedrate: : number box, labeled + icon ; 1000mm/min ; — ; tool_feedRetract ; seen
            - Feed per revolution: : number box, labeled, indented, no icon ; 0.2mm ; — ; tool_feedPerRevolution ; seen
- **Geometry** (tab 2)
    - **Holes** (has its own tick: no; expanded)
        - holes : selection box, multi-line, with hole icon (red circles) at top left ; empty ; selects holes
          (faces/edges/points) ; — ; seen
            - move up : button (blue up arrow), left of the box ; seen
            - move down : button (blue down arrow), left of the box ; seen
        - Select same diameter : tick, indented under the box ; off ; — ; — ; seen
            - Comparison Tolerance : number box, icon only ; — ; — ; compareTolerance ; placement inferred
        - Auto-merge hole segments : tick ; off ; — ; autoMergeHoleSegments ; seen
        - Order by depth : tick ; off (owner) / on (help picture) ; — ; drill_orderByDepth ; seen
        - Optimize order : tick ; on ; — ; optimizeOrder ; seen
        - Order inside-out : tick ; off ; — ; orderInsideOut ; seen
    - **Tool Orientation** (has its own tick: yes; off, greyed, expanded on owner's screen, collapsed in help)
        - tool orientation : list ; "Use Origin & Orientation" ; list O ; viewSelection ; seen
        - origin : selection box, one line, origin icon ; empty ; — ; seen
        - orientation : selection box, one line, orientation icon ; empty ; — ; seen
        - Reverse Z-axis : tick ; — ; viewReverseZ ; placement inferred
- **Heights** (tab 3)
    - **Heights** (has its own tick: no)
        - Clearance height: list From Retract Height + offset 10mm ; Retract height: From Stock Top + 5mm ; Feed
          height: From Top + 5mm ; Top: From Hole Top + 0mm ; Bottom: From Hole Bottom + 0mm ; same block and controls
          as Drill Wizard, Heights ; seen
        - Drill tip through bottom : tick ; off ; — ; drillTipThroughBottom ; seen
            - Break-Through Depth: : number box, labeled + icon ; — ; — ; breakThroughDepth ; placement inferred
- **Cycle** (tab 4; tab tooltip/name in help: Passes; section title "Cycle")
    - **Cycle** (has its own tick: no; expanded)
        - cycle type : list (unlabeled, at top of section) ; Drilling - rapid out ; owner's values in order: Drilling
          - rapid out, Counter boring - dwell and rapid out, Chip breaking - partial retract, Deep drilling - full
          retract, Break through drilling, Guided deep drilling - gun drilling, Tapping, Left tapping, Right tapping,
          Tapping with chip breaking, Reaming - feed out, Boring - dwell and feed out, Stop boring - stop and rapid
          out, Fine boring - shift, Back-boring, Circular pocket milling, Bore milling, Thread milling, Probe ;
          cycleType ; seen
        - Fields below the list change with the cycle. Pictured (help) for Chip breaking - partial retract:
            - Pecking Depth: : number box, labeled + icon ; 2.5mm ; — ; peckingDepth ; seen
            - Pecking Depth Reduction: : number box, labeled, no icon ; 0mm ; — ; peckingDepthReduction ; seen
            - Minimum Pecking Depth: : number box, labeled, no icon ; 2.5mm ; — ; minimumPeckingDepth ; seen
            - Accumulated Pecking Depth: : number box, labeled, no icon in picture ; 25mm ; — ;
              accumulatedPeckingDepth ; seen
            - Chip Break Distance: : number box, labeled, no icon ; 0.2mm ; — ; chipBreakDistance ; seen
            - Dwell before retract : tick ; off ; — ; dwellBeforeRetract ; seen
            - Dwelling Period: : number box, labeled + icon ; 0s ; — ; dwellingPeriod ; seen
        - Other cycle fields named by the help, in page order (which cycle shows which: placement inferred):
            - Threading : list ; values not known (likely right/left hand) ; threading ; placement inferred (thread
              milling)
            - Incremental Depth: : number box, labeled ; incrementalDepth ; placement inferred
            - Pitch: : number box, labeled + icon ; pitch ; placement inferred (bore/thread milling)
            - Back Boring Distance: : number box, labeled ; backBoreDistance ; placement inferred (Back-boring)
            - Boring Shift: : number box, labeled + icon ; boringShift ; placement inferred (Fine boring, Back-boring)
            - Spindle Shift Orientation: : number box, labeled + icon ; shiftOrientation ; placement inferred (Fine
              boring, Back-boring)
            - Diameter: : number box, labeled + icon ; diameter ; placement inferred (Circular pocket milling)
            - Use multiple steps : tick ; useMultipleSteps ; placement inferred (circular/bore/thread milling)
                - Number of Steps: : number box, labeled + icon ; numberOfSteps ; placement inferred
                - Stepover: : number box, labeled + icon ; cycleStepover ; placement inferred
            - Direction: : list, labeled ; values not known (likely list D) ; cycleDirection ; placement inferred
            - Repeat pass : tick ; cycleRepeatPass ; placement inferred
        - Fields of Break through drilling, Guided deep drilling - gun drilling and Probe: not known (owner's version
          only).

### Manual NC
Source: both (owner's screen 190021; help pictures 154_ManualNCComment, 154_ManualNCDwell, ManualNCOptions).

- **Manual NC** (tab 1; the only tab)
    - **Manual NC** (has its own tick: no; expanded)
        - command : list (unlabeled) ; Comment ; values: Comment, Stop, Optional Stop, Dwell, Tool Break Control,
          Measure Tool, Start Chip Transport, Stop Chip Transport, Open Door, Close Door, Calibrate, Verify, Clean,
          Action, Print Message, Display Message, Alarm, Alert, Pass Through, Force Tool Change, Call Program ; — ;
          seen (owner and help identical)
            - for Comment: text box, one line ; seen (help)
            - for Dwell: number box, icon only (dwell clock icon) ; e.g. 3s ; seen (help)
            - for Action, Print Message, Display Message, Pass Through, Call Program: text box (placement inferred:
              they carry text)
            - for Stop, Optional Stop, Tool Break Control, Measure Tool, Start/Stop Chip Transport, Open/Close Door,
              Calibrate, Verify, Clean, Alarm, Alert, Force Tool Change: no further field (inferred)

### Probe
Source: owner's screens only (190047, 190103, 190115, 190135). The 2018 R1 help has no Probe form.

- **Tool** (tab 1)
    - **Tool: None** (has its own tick: no)
        - Library... : button ; seen
    - **Feed & Speed** (has its own tick: no)
        - Lead-in feedrate: : number box, labeled + icon (lead-in icon) ; 1000mm/min ; — ; (tool_feedEntry, by name) ;
          seen
- **Geometry** (tab 2)
    - **Geometry** (has its own tick: no)
        - Probe Surface(s): : selection box, labeled, multi-line, blue bar at left ; empty ; selects faces ; — ; seen
        - Probe Type: : list, labeled ; Z single surface ; values: X single surface, Y single surface, Z single
          surface, X pocket, X pocket with island, X web, Y pocket, Y pocket with island, Y web, X single surface
          angle, Y single surface angle, Internal corner, Outer corner, Circular bore, Circular bore with island,
          Circular boss, Rectangular pocket, Rectangular pocket with island, Rectangular boss ; — ; seen
        - Clearance: : number box, labeled, no icon ; 10mm ; — ; — ; seen
        - Overtravel: : number box, labeled, no icon ; 10mm ; — ; — ; seen
        - Further fields per probe type (e.g. widths, diameters, angles): not seen; not known.
- **Heights** (tab 3)
    - **Heights** (has its own tick: no)
        - Clearance height: : list ; From Retract Height ; list H ; seen
            - offset : number box, icon only ; 150mm ; seen
        - Retract height: : list ; From Stock Top ; list H ; seen
            - offset : number box, icon only ; 5mm ; seen
        - Bottom: : list ; From Probing Surface Top ; list H + From Probing Surface Top ; seen
            - offset : number box, icon only ; 0mm ; seen
        - (no Feed height, no Top)

### Face
Source: both (owner's screens 190226-190537; help pictures Face_1-5).

- **Tool** (tab 1)
    - **Tool: None** (has its own tick: no)
        - Library... : button ; seen
        - Coolant: : list, labeled ; Flood ; list C (values seen in 190244: Disabled, Flood, Mist, Through Tool, Air,
          Air Through Tool, Suction, Flood and Mist, Flood and Through Tool) ; tool_coolant ; seen
    - **Feed & Speed** (has its own tick: no)
        - Spindle speed: : number box, labeled + icon ; 5000rpm ; tool_spindleSpeed ; seen
        - Surface speed: : number box, labeled + icon ; 78.5398m/min ; tool_surfaceSpeed ; seen
        - Ramp spindle speed: : number box, labeled + icon ; 5000rpm ; tool_rampSpindleSpeed ; seen
        - Cutting feedrate: : number box, labeled + icon ; 1000mm/min ; tool_feedCutting ; seen
            - Feed per tooth: : number box, labeled, indented, no icon ; 0.0666667mm ; tool_feedPerTooth ; seen
        - Lead-in feedrate: : number box, labeled + icon ; 1000mm/min ; tool_feedEntry ; seen
        - Lead-out feedrate: : number box, labeled + icon ; 1000mm/min ; tool_feedExit ; seen
        - Ramp feedrate: : number box, labeled + icon ; 333.333mm/min ; tool_feedRamp ; seen
        - Plunge feedrate: : number box, labeled + icon ; 333.333mm/min ; tool_feedPlunge ; seen
            - Feed per revolution: : number box, labeled, indented, no icon ; 0.0666667mm ; tool_feedPerRevolution ;
              seen
        - (Retract feedrate, tool_feedRetract, is named by the help but not shown on any milling form picture.)
- **Geometry** (tab 2)
    - **Stock Contours** (has its own tick: yes; off; expanded on owner's screen, collapsed in help)
        - stock contours : selection box, multi-line, blue bar at left ; empty ; selects edges/sketches ; — ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
        - Chaining Tolerance : number box, icon only ; — ; chainingTolerance ; placement inferred
    - **Tool Orientation** (has its own tick: yes; off)
        - list O + origin and orientation selection boxes ; as Drill ; seen
        - Reverse Z-axis : tick ; viewReverseZ ; placement inferred
- **Heights** (tab 3)
    - **Heights** (has its own tick: no)
        - Clearance height: : list ; From Retract Height ; list H (opened in 190346: From Retract Height, From Feed
          Height, From Top, From Bottom, From Model Top, From Model Bottom, From Stock Top, From Stock Bottom, From
          Contour, From Selection, Absolute (From Origin)) ; seen
            - offset : number box, icon only ; 10mm ; seen
        - Retract height: : list ; From Stock Top ; list H ; seen
            - offset ; 5mm ; seen
        - Feed height: : list ; From Top ; list H ; seen
            - offset ; 5mm ; seen
        - Top: : list ; From Stock Top ; list H ; seen
            - offset ; 0mm ; seen
        - Bottom: : list ; From Model Top ; list H ; seen
            - offset ; 0mm ; seen
- **Passes** (tab 4)
    - **Face** (has its own tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 2d_tolerance ; seen
        - Stepover : number box, icon only ; 4.75mm ; stepover ; seen
        - Pass Direction : number box, icon only ; 0deg ; passAngle ; seen
        - Pass Extension : number box, icon only ; 0mm ; passExtension ; seen
        - Stock Offset : number box, icon only ; 0mm ; stockOffset ; seen
        - Use chip thinning : tick ; off ; — ; owner's only; seen. Fields it reveals: not known
        - Multiple depths : tick ; off ; doMultipleDepths ; seen
            - Maximum Roughing Stepdown : number box, icon only, indented ; 1mm (help) ; maximumStepdown ; seen (help)
            - Finishing step : tick, indented ; on (help) ; doFinishingStep ; seen (help)
                - Finishing Stepdown : number box, icon only ; 1mm (help) ; finishingStepdown ; seen (help)
                - Finish Feedrate : number box, icon only ; 460mm/min (help) ; finishFeedrate ; seen (help)
        - Direction: : list, labeled ; Both Ways ; Climb, Conventional, Both Ways ; direction ; seen
        - From other side : tick ; off ; fromOtherSide ; seen
        - Both sides : tick ; off ; — ; owner's only; seen
    - **Stock to Leave** (has its own tick: yes; off, collapsed)
        - Axial (Floor) Stock to Leave : number box, icon only ; — ; verticalStockToLeave ; placement inferred
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list (unlabeled) ; Preserve rapid movement ; list R (owner: 6 values incl. Always use high
          feed) ; highFeedrateMode ; seen
            - High Feedrate : number box, icon only ; — ; highFeedrate ; placement inferred (shown for values other
              than Preserve rapid movement)
        - Allow rapid retract : tick ; on ; allowRapidRetract ; seen
        - Keep tool down : tick ; on ; keepToolDown ; seen
            - Maximum Stay-Down Distance : number box, icon only (not indented) ; 25mm ; stayDownDistance ; seen
        - Extend before retract : tick ; off ; — ; owner's only; seen
    - **Leads & Transitions** (has its own tick: no)
        - Lead-in (entry) : tick ; on ; doLeadIn ; seen
            - Vertical Lead-In Radius : number box, icon only ; 0.5mm ; entry_verticalRadius ; seen
        - Lead-out (exit) : tick ; on ; doLeadOut ; seen
            - Same as lead-in : tick, indented ; on ; exit_sameAsEntry ; seen
                - Vertical Lead-Out Radius : number box, icon only ; — ; exit_verticalRadius ; placement inferred
                  (shown when Same as lead-in is off)
        - Transition method: : list, labeled ; Smooth ; No contact, Straight line, Smooth ; transitionType ; seen

### 2D Adaptive Clearing
Source: both (owner's screens 190606, 190619, 190649, 190720, 190748, 190800, 190829, 190848; help pictures
Adaptive2D_1-5).

- **Tool** (tab 1): same as Face, Tool (checked: identical fields, values and order; coolant list in 190619 identical)
  ; seen
- **Geometry** (tab 2)
    - **Model** (has its own tick: no)
        - pockets : selection box, multi-line, blue bar at left ; empty (help: Sketch3, Sketch9) ; selects
          sketches/edges/faces ; — ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
        - Machine cavities : tick (not indented) ; on (owner) / off (help) ; 2d_machineCavities ; seen
        - Chaining Tolerance : number box, icon only ; — ; chainingTolerance ; placement inferred (not pictured;
          possibly shown only with sketch selections)
    - **Stock Contours** (has its own tick: no; expanded)
        - stock contours : selection box, multi-line, no bar ; empty (help: Edge<1>) ; selects edges ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
    - **Tool Orientation** (has its own tick: yes; off) — list O + origin, orientation selection boxes ; seen ;
      Reverse Z-axis placement inferred
- **Heights** (tab 3)
    - **Heights** (has its own tick: no)
        - Clearance height: : list ; From Retract Height ; list H ; seen — offset 10mm
        - Retract height: : list ; From Stock Top ; list H ; seen — offset 5mm
        - Top: : list ; From Stock Top ; list H ; seen — offset 0mm
        - Bottom: : list ; From Contour ; list H ; seen — offset 0mm
        - (no Feed height)
- **Passes** (tab 4)
    - **2D Adaptive Clearing** (has its own tick: no)
        - Tolerance : number box, icon only ; 0.1mm ; 2d_tolerance ; seen
        - Optimal Load : number box, icon only ; 2mm ; optimalLoad ; seen
        - Minimum Cutting Radius : number box, icon only ; 0.5mm ; minimumRadius ; seen
        - Multiple depths : tick ; off ; doMultipleDepths ; seen
            - Maximum Roughing Stepdown : number box, icon only, indented ; 10mm (help) ; maximumStepdown ; seen (help)
            - Fine Stepdown : number box, icon only ; — ; fineStepdown ; placement inferred (not in help picture)
            - Wall Taper Angle : number box, icon only, indented ; 0deg (help) ; slopeAngle ; seen (help)
            - Round walls : tick (at section level in the picture) ; off (help) ; roundWalls ; seen (help); shown only
              when Multiple depths is on (inferred: absent on owner's screen with it off)
        - Use slot clearing : tick ; off ; useSlotClearing ; seen (owner's only in pictures)
            - Slot Clearing Width : number box, icon only ; — ; slotClearingWidth ; placement inferred
        - Order by depth : tick ; off ; orderByDepth ; seen
        - Direction: : list, labeled ; Climb ; Climb, Conventional ; direction ; seen
    - **Stock to Leave** (has its own tick: yes; on)
        - Radial (Wall) Stock to Leave : number box, icon only ; 0.5mm ; stockToLeave ; seen
        - Axial (Floor) Stock to Leave : number box, icon only ; 0.5mm ; verticalStockToLeave ; seen
    - **Smoothing** (has its own tick: yes; on on owner's screen, off in help)
        - Smoothing Filter Tolerance : number box, icon only ; 0.01mm ; smoothingFilterTolerance ; seen
    - **Feed Optimization** (has its own tick: yes; on on owner's screen, off in help)
        - Maximum Directional Change : number box, icon only ; 25deg ; reducedFeedChange ; seen
        - Reduced Feed Radius : number box, icon only ; 0.25mm ; reducedFeedRadius ; seen
        - Reduced Feed Distance : number box, icon only ; 1mm ; reducedFeedDistance ; seen
        - Reduced Feedrate : number box, icon only ; 250mm/min ; reducedFeedrate ; seen
        - Only inner corners : tick ; on ; reduceOnlyInnerCorners ; seen
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list ; Preserve rapid movement ; list R (6 values, 190848) ; highFeedrateMode ; seen
            - High Feedrate : number box, icon only ; highFeedrate ; placement inferred
        - Allow rapid retract : tick ; on ; allowRapidRetract ; seen
        - Maximum Stay-Down Distance : number box, icon only ; 25mm (help 50mm) ; stayDownDistance ; seen
        - Stay-down level: : list, labeled ; Least ; other values not seen ; — ; owner's only; seen
        - Lift Height : number box, icon only ; 0mm ; liftHeight ; seen
        - No-Engagement Feedrate : number box, icon only ; 1000mm/min ; noEngagementFeedrate ; seen
    - **Leads & Transitions** (has its own tick: no)
        - Lead in/out: : visible label ; seen
            - Horizontal Lead In/Out Radius : number box, icon only ; 0.5mm (help 1mm) ; leadRadius ; seen
            - Vertical Lead In/Out Radius : number box, icon only ; 0.5mm (help 1mm) ; verticalLeadRadius ; seen
        - Ramping: : list, labeled ; Helix ; Predrill, Plunge, Zig-Zag, Profile, Smooth Profile, Helix (help) ;
          rampType ; seen
            - Ramping Angle (deg) : number box, icon only ; 2deg ; rampAngle ; seen
            - (unnamed) : number box, icon only, taper-angle icon ; 0deg ; — ; owner's only; seen; name not in help
              (see Uncertain)
            - Ramp Clearance Height : number box, icon only ; 2.5mm ; rampClearanceHeight ; seen
            - Helical Ramp Diameter : number box, icon only ; 4.75mm (help 9.5mm) ; helicalRampDiameter ; seen
            - Minimum Ramp Diameter : number box, icon only ; 4.75mm (help 9.5mm) ; minimumRampDiameter ; seen
    - **Entry Position(s)** (has its own tick: yes; off; expanded on owner's screen)
        - entry positions : selection box, multi-line, point icon at left ; empty ; selects points/vertices ; seen
    - **Pre-Drilled Position(s)** (has its own tick: yes; off)
        - pre-drilled positions : selection box, multi-line, point icon ; empty ; selects points ; seen

### 2D Pocket
Source: both (owner's screens 190909, 190941(-1), 191000, 191024, 191046, 191101; help pictures Pocket2D_1-5).

- **Tool** (tab 1): same as Face, Tool (checked: identical) ; seen
- **Geometry** (tab 2)
    - **Model** (has its own tick: no)
        - pockets : selection box, multi-line, pocket-contour icon (red L) at top left ; empty (help: Sketch7,
          Sketch9) ; selects sketches/edges/faces ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
    - **Stock Contours** (has its own tick: yes; off on owner's screen with contents greyed; on in help)
        - stock contours : selection box ; empty ; seen
        - Reverse : button ; greyed ; seen
        - Tangent propagation : tick ; on, greyed ; seen
        - Propagate along Z : tick ; on, greyed ; seen
    - **Tool Orientation** (has its own tick: yes; off, collapsed) — list O, origin, orientation ; Reverse Z-axis ;
      placement inferred from other forms
    - **Rest Machining** (has its own tick: yes; off)
        - Rest Material Tool Diameter : number box, icon only ; 10mm ; restMaterialCutterDiameter ; seen
        - Rest Material Tool Corner Radius : number box, icon only ; 0mm ; restMaterialCornerRadius ; seen
        - Rest Material Stock to Leave : number box, icon only ; — ; restMaterialStockToLeave ; placement inferred
          (not on owner's screen)
    - **Wrap Toolpath** (has its own tick: yes; off) — owner's only
        - wrap selection : selection box, one line, blue bar ; empty ; selects a cylinder face or axis (inferred) ; seen
        - Wrap Radius Offset: : visible label ; field below it not visible (greyed/empty) ; seen (label only)
        - Wrap Radius: : visible label ; field not visible ; seen (label only)
- **Heights** (tab 3)
    - **Heights**: Clearance height From Retract Height 10mm ; Retract height From Stock Top 5mm ; Feed height From
      Top 5mm ; Top From Stock Top 0mm ; Bottom From Contour 0mm ; same controls as Face, Heights ; seen
- **Passes** (tab 4)
    - **2D Pocket** (has its own tick: no)
        - compensation row : two icon toggle buttons (tool left of line / tool right of line icons) + list ; first
          toggle pressed ; list "In Computer", greyed ; Compensation type values In Computer, In Control, Wear,
          Inverse Wear ; compensationType ; seen (meaning of the two toggles uncertain)
        - Tolerance : number box, icon only ; 0.1mm ; 2d_tolerance ; seen
        - Minimum Cutting Radius : number box, icon only ; 0mm ; minimumRadius ; seen
        - Passes: : visible label ; seen
            - Maximum Stepover : number box, icon only ; 4.75mm (help 9.5mm) ; pocket2d_maximumStepover ; seen
        - Allow stepover cusps : tick ; off ; allowStepoverCusps ; seen
        - Smoothing Deviation : number box, icon only ; 0.1mm ; smoothingDeviation ; seen
        - Use morphed spiral machining : tick ; off ; — ; owner's only; seen
        - Finishing passes : tick ; off ; doFinishingPasses ; seen
            - Number of Finishing Passes : number box, icon only ; numberOfFinishingStepovers ; placement inferred
            - Stepover : number box, icon only ; finishingStepover ; placement inferred
            - Finishing Smoothing Deviation : number box, icon only ; finishingSmoothingDeviation ; placement inferred
              (uncertain)
            - Leads on all Finishing Passes : tick ; leadsForAllFinishingPasses ; placement inferred
            - Finishing Overlap : number box, icon only ; finishingOverlap ; placement inferred
            - Repeat finishing pass : tick ; nullPass ; placement inferred
            - Finish Feedrate : number box, icon only ; finishFeedrate ; placement inferred
        - Compensation Radius Allowance : number box, icon only ; compensationDeltaRadius ; placement inferred (likely
          only with In Control / Wear / Inverse Wear)
        - Fragment Extension Distance : number box, icon only ; fragmentExtensionDistance ; placement inferred
          (uncertain)
        - Multiple depths : tick ; off ; doMultipleDepths ; seen
            - Maximum Roughing Stepdown : number box, icon only ; maximumStepdown ; placement inferred
            - Finishing Stepdowns : number box, icon only ; numberOfFinishingStepdowns ; placement inferred
            - Finishing Stepdown : number box, icon only ; finishingStepdown ; placement inferred
            - Wall Taper Angle : number box, icon only ; slopeAngle ; placement inferred
            - Finish Only at Final Depth : tick ; onlyFinishFinal ; placement inferred
            - Use even stepdowns : tick ; useEvenStepdowns ; placement inferred
            - Order by Depth : tick ; orderByDepth ; placement inferred
            - Order by step : tick ; orderByStep ; placement inferred (uncertain)
        - Preserve order : tick ; off ; preserveOrder ; seen
        - Both ways : tick ; off ; bothWays ; seen
    - **Stock to Leave** (has its own tick: yes; on)
        - Radial (Wall) Stock to Leave : number box, icon only ; 0.5mm ; stockToLeave ; seen
        - Axial (Floor) Stock to Leave : number box, icon only ; 0.1mm (help 0.5mm) ; verticalStockToLeave ; seen
    - **Smoothing** (has its own tick: yes; off, collapsed)
        - Smoothing Filter Tolerance : number box, icon only ; smoothingFilterTolerance ; placement inferred (seen on
          2D Adaptive)
    - **Feed Optimization** (has its own tick: yes; on on owner's screen)
        - Maximum Directional Change 25deg ; Reduced Feed Radius 0.25mm ; Reduced Feed Distance 1mm ; Reduced Feedrate
          250mm/min (number boxes, icon only) ; Only inner corners tick, on ; seen
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list ; Preserve rapid movement ; list R ; highFeedrateMode ; seen
            - High Feedrate : number box, icon only ; highFeedrate ; placement inferred
        - Allow rapid retract : tick ; on ; allowRapidRetract ; seen
        - Safe Distance : number box, icon only (not indented) ; 2mm (help 1mm) ; safeDistance ; seen
        - Keep tool down : tick ; on (owner) / off (help) ; keepToolDown ; seen
            - Maximum Stay-Down Distance : number box, icon only ; 50mm ; stayDownDistance ; seen (shown only when
              ticked: absent in help picture with it off)
        - Lift Height : number box, icon only ; 0mm ; liftHeight ; seen
    - **Leads & Transitions** (has its own tick: no)
        - Lead-in (entry) : tick ; on ; doLeadIn ; seen
            - Horizontal Lead-In Radius : number box, icon only ; 0.5mm (help 1mm) ; entry_radius ; seen
            - Lead-In Sweep Angle : number box, icon only ; 90deg ; entry_sweep ; seen
            - Linear Lead-In Length : number box, icon only ; 0.5mm (help 1mm) ; entry_distance ; seen
            - Perpendicular : tick, indented ; off ; entry_perpendicular ; seen
            - Vertical Lead-In Radius : number box, icon only ; 0.5mm (help 1mm) ; entry_verticalRadius ; seen
        - Lead-out (exit) : tick ; on ; doLeadOut ; seen
            - Same as lead-in : tick, indented ; on ; exit_sameAsEntry ; seen
                - Horizontal Lead-Out Radius ; exit_radius ; placement inferred (shown when Same as lead-in is off)
                - Lead-Out Sweep Angle ; exit_sweep ; placement inferred
                - Linear Lead-Out Distance ; exit_distance ; placement inferred
                - Perpendicular (tick) ; exit_perpendicular ; placement inferred
                - Vertical Lead-Out Radius ; exit_verticalRadius ; placement inferred
        - Ramping: : list, labeled ; Helix ; Predrill, Plunge, Zig-Zag, Profile, Smooth Profile, Helix (help) ;
          rampType ; seen
            - Ramping Angle (deg) : number box, icon only ; 2deg ; rampAngle ; seen
            - Maximum Ramp Stepdown : number box, icon only ; 10mm (help 20mm) ; maximumRampZStepdown ; seen
            - Ramp Clearance Height : number box, icon only ; 2.5mm ; rampClearanceHeight ; seen
            - Ramp Radial Clearance : number box, icon only ; 0mm ; rampRadialClearance ; seen
            - Helical Ramp Diameter : number box, icon only ; 4.75mm (help 9.5mm) ; helicalRampDiameter ; seen
            - Minimum Ramp Diameter : number box, icon only ; 4.75mm (help 9.5mm) ; minimumRampDiameter ; seen
    - **Entry Position(s)** (has its own tick: yes; off; expanded on owner's screen) — selection box with point icon ;
      seen
    - **Pre-Drilled Position(s)** (has its own tick: yes; off) — selection box ; seen in help; below the scrolled area
      on owner's screen (not seen there)

### 2D Contour
Source: help pictures only (Contour2D_1-5).

- **Tool** (tab 1): same as Face, Tool (help picture: identical fields; tool "#1 - Ø10 mm flat") ; seen
- **Geometry** (tab 2)
    - **Model** (has its own tick: no)
        - contours : selection box, multi-line, contour icon (red C) ; Edge<1> ; selects edges/sketches ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; off (picture) ; seen
        - Propagate along Z : tick ; off (picture) ; seen
        - Tangential Extension Distance : number box, icon only ; 0mm ; tangentialExtensionDistance ; seen
        - Separate tangential end extension : tick ; off ; doSeparateTangentialEndExtension ; seen
            - Tangential End Extension Distance : number box, icon only ; tangentialExtensionDistanceEnd ; placement
              inferred
    - **Stock Contours** (has its own tick: yes; off, collapsed) — selection box, Reverse, Tangent propagation,
      Propagate along Z ; placement inferred from 2D Pocket
    - **Tool Orientation** (has its own tick: yes; off) — list O / Reverse Z-axis ; placement inferred
    - **Rest Machining** (has its own tick: yes; off)
        - Rest Material Tool Diameter ; restMaterialCutterDiameter ; placement inferred
        - Rest Material Tool Corner Radius ; restMaterialCornerRadius ; placement inferred
        - Rest Material Stock to Leave ; restMaterialStockToLeave ; placement inferred
- **Heights** (tab 3)
    - **Heights**: Clearance height From Retract Height 10mm ; Retract height From Stock Top 5mm ; Feed height From
      Top 5mm ; Top From Stock Top 0mm ; Bottom From Contour 0mm ; seen
- **Passes** (tab 4)
    - **2D Contour** (has its own tick: no)
        - compensation row : two icon toggle buttons + list ; first toggle pressed ; In Computer (list enabled here) ;
          In Computer, In Control, Wear, Inverse Wear ; compensationType ; seen
        - Tolerance : number box, icon only ; 0.01mm ; 2d_tolerance ; seen
        - Minimum Cutting Radius : number box, icon only ; 0mm ; minimumRadius ; seen
        - Finishing Smoothing Deviation : number box, icon only ; 0mm ; finishingSmoothingDeviation ; seen
        - Multiple finishing passes : tick ; off ; doMultipleFinishingPasses ; seen
            - Number of Finishing Passes ; numberOfFinishingStepovers ; placement inferred
            - Stepover ; finishingStepover ; placement inferred
            - Leads on all Finishing Passes (tick) ; leadsForAllFinishingPasses ; placement inferred
        - Finishing Overlap : number box, icon only ; 0mm ; finishingOverlap ; seen (stands at section level, visible
          with the tick off)
        - Repeat finishing pass : tick ; off ; nullPass ; seen
        - Finish Feedrate : number box, icon only ; 1000mm/min ; finishFeedrate ; seen
        - Lead End Distance : number box, icon only ; 0mm ; leadEndDistance ; seen (matched by icon and order)
        - Compensation Radius Allowance ; compensationDeltaRadius ; placement inferred (likely only with In Control /
          Wear / Inverse Wear)
        - Make sharp corners (tick) ; makeSharpCorners ; placement inferred (likely only with compensation in control)
        - Outer corner mode : list (unlabeled) ; Roll around corner ; other values not known ; cornerMode ; seen
        - Roughing passes : tick ; off ; doRoughingPasses ; seen
            - Maximum Stepover ; maximumStepover ; placement inferred
            - Smoothing Deviation ; smoothingDeviation ; placement inferred
            - Number of Stepovers ; numberOfStepovers ; placement inferred
            - Fragment Extension Distance ; fragmentExtensionDistance ; placement inferred
        - Tangential Fragment Extension Distance : number box, icon only ; 25mm ; tangentialFragmentExtensionDistance
          ; seen (matched by icon; uncertain which of the two fragment-extension boxes)
        - Multiple depths : tick ; off ; doMultipleDepths ; seen
            - Maximum Roughing Stepdown, Finishing Stepdowns, Finishing Stepdown, Wall Taper Angle (number boxes, icon
              only), Finish Only at Final Depth (tick), Use even stepdowns (tick), Order by Depth (tick) ; placement
              inferred
        - Chamfer (tick) ; doChamfer ; placement inferred (not pictured; likely shown only for a chamfer-capable tool)
            - Chamfer Width ; chamferWidth ; placement inferred
            - Chamfer Tip Offset ; chamferTipOffset ; placement inferred
            - Chamfer Width (ball) ; chamferWidthBall ; placement inferred
            - Chamfer Depth (ball) ; chamferDepthBall ; placement inferred
        - Use thin wall : tick ; off ; useThinWall ; seen
            - Thin Wall Width : number box, icon only ; thinWallWidth ; placement inferred
        - Order by islands : tick ; off ; orderByIslands ; seen
        - Order by step (tick) ; orderByStep ; placement inferred (uncertain)
        - Preserve order : tick ; off ; preserveOrder ; seen
        - Both ways : tick ; off ; bothWays ; seen
    - **Stock to Leave** (has its own tick: yes; off, collapsed) — Radial (Wall), Axial (Floor) ; placement inferred
    - **Smoothing** (has its own tick: yes; off) — Smoothing Filter Tolerance ; placement inferred
    - **Feed Optimization** (has its own tick: yes; off) — as 2D Adaptive ; placement inferred
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list ; Preserve rapid movement ; list R ; seen
            - High Feedrate ; placement inferred
        - Allow rapid retract : tick ; on ; seen
        - Safe Distance : number box, icon only ; 1mm ; safeDistance ; seen
        - Keep tool down : tick ; off ; seen
            - Maximum Stay-Down Distance ; placement inferred (as 2D Pocket)
        - Lift Height : number box, icon only ; 0mm ; liftHeight ; seen
    - **Leads & Transitions** (has its own tick: no)
        - Lead-in (entry) : tick ; on ; seen
            - Horizontal Lead-In Radius 1mm ; Lead-In Sweep Angle 90deg ; Linear Lead-In Length 1mm ; Perpendicular
              (tick, indented, off) ; Vertical Lead-In Radius 1mm ; same controls as 2D Pocket ; seen
        - Lead-out (exit) : tick ; on ; seen
            - Same as lead-in : tick ; on ; seen ; lead-out fields when off: placement inferred (as 2D Pocket)
        - Ramp : tick ; off ; doRamp ; seen
            - Ramping Angle (deg) ; rampAngle ; placement inferred
            - Maximum Ramp Stepdown ; maximumRampZStepdown ; placement inferred
            - Ramp Clearance Height ; rampClearanceHeight ; placement inferred
            - Helical Ramp Diameter ; helicalRampDiameter ; placement inferred
            - Minimum Ramp Diameter ; minimumRampDiameter ; placement inferred
    - **Entry Position(s)** (has its own tick: yes; off, collapsed) ; seen
    - **Pre-Drilled Position(s)** (has its own tick: yes; off, collapsed) ; seen

### Slot
Source: help pictures only (Slot_1-5).

- **Tool** (tab 1): same as Face, Tool (identical fields) ; seen
- **Geometry** (tab 2)
    - **Model** (has its own tick: no)
        - slots : selection box, multi-line, contour icon (red C) ; Sketch5 ; selects sketches/edges (slot centre
          lines) ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
    - **Tool Orientation** (has its own tick: yes; off) ; seen (collapsed) ; contents as Face
- **Heights** (tab 3)
    - **Heights**: Clearance height From Retract Height 10mm ; Retract height From Stock Top 5mm ; Feed height From
      Top 5mm ; Top From Stock Top 0mm ; Bottom From Contour 0mm ; seen
- **Passes** (tab 4)
    - **Slot** (has its own tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 2d_tolerance ; seen
        - Repeat finishing pass : tick, indented ; off ; nullPass ; seen
        - Tangential Fragment Extension Distance : number box, icon only ; 0mm ; tangentialFragmentExtensionDistance ;
          seen
        - Multiple depths : tick ; off ; doMultipleDepths ; seen
            - Maximum Roughing Stepdown ; maximumStepdown ; placement inferred
        - Backoff Distance : number box, icon only ; 0mm ; backoffDistance ; seen
        - Preserve order : tick ; off ; preserveOrder ; seen
    - **Stock to Leave** (has its own tick: yes; off) — Axial (Floor) Stock to Leave only ; placement inferred
    - **Smoothing** (has its own tick: yes; off) — Smoothing Filter Tolerance ; placement inferred
    - **Feed Optimization** (has its own tick: yes; off) — as 2D Adaptive ; placement inferred
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list ; Preserve rapid movement ; list R ; seen
            - High Feedrate ; placement inferred
        - Allow rapid retract : tick ; on ; seen
        - Safe Distance : number box, icon only ; 1mm ; safeDistance ; seen
        - Maximum Stay-Down Distance : number box, icon only (no Keep tool down tick on this form) ; 20mm ;
          stayDownDistance ; seen
    - **Leads & Transitions** (has its own tick: no)
        - Ramping: : list, labeled ; Profile ; Predrill, Plunge, Zig-Zag, Profile, Smooth Profile, Helix (help list;
          which apply to Slot not known) ; rampType ; seen
            - Ramping Angle (deg) : number box, icon only ; 2deg ; seen
            - Maximum Ramp Stepdown : number box, icon only ; 20mm ; seen
            - Ramp Clearance Height : number box, icon only ; 2.5mm ; seen
    - **Entry Position(s)** (has its own tick: yes; off) ; seen
    - **Pre-Drilled Position(s)** (has its own tick: yes; off) ; seen

### Thread
Source: help pictures only (Thread_1-5).

- **Tool** (tab 1): same as Face, Tool (identical fields; tool "#1 - Ø10 mm form") ; seen
- **Geometry** (tab 2)
    - **Model** (has its own tick: no)
        - thread faces : selection box, multi-line, red L icon ; empty ; selects cylindrical faces/circular edges ; seen
        - Flip Side : button ; seen
        - (no Tangent propagation / Propagate along Z)
    - **Tool Orientation** (has its own tick: yes; off) ; seen
- **Heights** (tab 3)
    - **Heights**: Clearance height From Retract Height 10mm ; Retract height From Stock Top 5mm ; Top From Hole Top
      0mm ; Bottom From Hole Bottom 0mm ; no Feed height ; seen
- **Passes** (tab 4)
    - **Thread** (has its own tick: no)
        - Pitch diameter offset : number box, no icon, no label, full width ; 0mm ; pitchDiameterOffset ; seen
        - Threading hand : list (unlabeled) ; Right handed ; Left handed (inferred) ; threadingHand ; seen
        - Thread Pitch : number box, icon only ; 1mm ; threadPitch ; seen
        - Multiple passes : tick ; off ; doMultiplePasses ; seen
            - Number of Stepovers ; numberOfStepovers ; placement inferred
            - Stepover ; stepover ; placement inferred
        - Do multiple threads : tick ; off ; doMultipleThreads ; seen
            - Number of Threads ; numberOfThreads ; placement inferred
        - Compensation type: : list, labeled ; In Computer ; In Computer, In Control, Wear, Inverse Wear ;
          compensationType ; seen
        - Direction: : list, labeled ; Climb ; list D (Climb, Conventional; inferred) ; direction ; seen
        - Repeat passes : tick ; off ; nullPass (help name "Repeat finishing pass") ; seen
    - **Stock to Leave** (has its own tick: yes; off) — Radial (Wall) Stock to Leave only ; placement inferred
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list ; Preserve rapid movement ; list R ; seen
            - High Feedrate ; placement inferred
        - Safe Distance : number box, icon only ; 2mm ; safeDistance ; seen
        - (no Allow rapid retract, no Keep tool down)
    - **Leads & Transitions** (has its own tick: no)
        - Use helical leads : tick ; off ; useHelicalLeads ; seen
        - Horizontal Lead In/Out Radius : number box, icon only ; 1mm ; leadRadius ; seen
        - Linear Lead Length : number box, icon only ; 0.5mm ; leadDistance ; seen
        - Vertical Lead In/Out Radius : number box, icon only ; 1mm ; verticalLeadRadius ; seen
        - Lead to center : tick ; off ; leadToCenter ; seen
    - **Entry Position(s)** (has its own tick: yes; off) ; seen

### Circular
Source: help pictures only (Circular_1-5).

- **Tool** (tab 1): same as Face, Tool (identical fields) ; seen
- **Geometry** (tab 2)
    - **Model** (has its own tick: no)
        - faces : selection box, multi-line, red L icon ; Face<1> ; selects cylindrical faces/circular edges ; seen
        - Flip Side : button ; seen
    - **Tool Orientation** (has its own tick: yes; off) ; seen
- **Heights** (tab 3)
    - **Heights**: Clearance From Retract Height 10mm ; Retract From Stock Top 5mm ; Top From Hole Top 0mm ; Bottom
      From Hole Bottom 0mm ; no Feed height ; seen
- **Passes** (tab 4)
    - **Circular** (has its own tick: no)
        - Multiple passes : tick ; off ; doMultiplePasses ; seen
            - Number of Stepovers ; numberOfStepovers ; placement inferred
            - Stepover ; stepover ; placement inferred
        - Compensation type: : list, labeled ; In Computer ; compensation values ; compensationType ; seen
        - Multiple depths : tick ; on ; doMultipleDepths ; seen
            - Maximum Roughing Stepdown : number box, icon only, indented ; 1mm ; maximumStepdown ; seen
            - Use even stepdowns : tick, indented ; off ; useEvenStepdowns ; seen
        - Direction: : list, labeled ; Climb ; list D (inferred) ; direction ; seen
        - Repeat passes : tick ; off ; nullPass ; seen
    - **Stock to Leave** (has its own tick: yes; off) — Radial (Wall) only ; placement inferred
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - rapid mode : list ; Preserve rapid movement ; list R ; seen (High Feedrate placement inferred)
        - Safe Distance : number box, icon only ; 2mm ; seen
    - **Leads & Transitions** (has its own tick: no)
        - Horizontal Lead In/Out Radius : 1mm ; leadRadius ; seen
        - Linear Lead Length : 0.5mm ; leadDistance ; seen
        - Vertical Lead In/Out Radius : 1mm ; verticalLeadRadius ; seen
        - Lead to center : tick ; off ; seen
        - (no Use helical leads)
    - **Entry Position(s)** (has its own tick: yes; off) ; seen

### Bore
Source: help pictures only (Bore_1-5).

- **Tool** (tab 1): same as Face, Tool (identical fields) ; seen
- **Geometry** (tab 2): same as Thread, Geometry (Model box with red L icon, empty; Flip Side button; Tool Orientation
  tick section) ; seen
- **Heights** (tab 3): same as Circular, Heights (no Feed height; Top From Hole Top, Bottom From Hole Bottom) ; seen
- **Passes** (tab 4)
    - **Bore** (has its own tick: no)
        - Thread Pitch : number box, icon only (pitch icon) ; 1mm ; threadPitch ; seen
        - Multiple passes : tick ; off ; doMultiplePasses ; seen
            - Number of Stepovers ; placement inferred
            - Stepover ; placement inferred
        - Finishing passes : tick ; off ; doFinishingPasses ; seen
            - Stepover (finishing) ; finishingStepover ; placement inferred
        - Compensation type: : list, labeled ; In Computer ; bore_compensationType ; seen
        - Direction: : list, labeled ; Climb ; direction ; seen
        - Repeat passes : tick ; off ; nullPass ; seen
    - **Stock to Leave** (has its own tick: yes; off) — Radial (Wall) only ; placement inferred
- **Linking** (tab 5): same as Circular, Linking (rapid list, Safe Distance 2mm; Horizontal lead 1mm, Linear lead
  0.5mm, Vertical lead 1mm, Lead to center; Entry Position(s)) ; seen

### Trace
Source: help pictures only (Path3D_1-5).

- **Tool** (tab 1)
    - **Tool: #1 - Ø10 mm ball** (has its own tick: no) — Library... ; Coolant: list C ; seen
    - **Feed & Speed** — as Face, Tool but WITHOUT Ramp spindle speed: Spindle speed, Surface speed, Cutting feedrate
      (+ Feed per tooth), Lead-in feedrate, Lead-out feedrate, Ramp feedrate, Plunge feedrate (+ Feed per revolution)
      ; seen
- **Geometry** (tab 2)
    - **Contours** (has its own tick: no)
        - contours : selection box, multi-line, blue bar ; Sketch3 ; selects edges/sketches ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
        - Chaining Tolerance ; chainingTolerance ; placement inferred
    - **Tool Orientation** (has its own tick: yes; off) ; seen
- **Heights** (tab 3)
    - **Heights** (has its own tick: no)
        - Clearance height: : list ; From Retract Height ; seen — offset 10mm
        - Retract height: : list ; Absolute (From Origin) ; seen — offset 5mm
        - Feed height: : list ; Absolute (From Origin) ; seen — offset 5mm
        - (no Top, no Bottom)
- **Passes** (tab 4)
    - **Trace** (has its own tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 2d_tolerance ; seen
        - Compensation direction: : list, labeled ; Center ; others not known (likely Left, Right) ; compensation ; seen
        - Maximum Angle (deg) : number box, icon only ; 90deg ; maximumAngle ; seen
        - Axial Offset : number box, icon only ; 0mm ; axialOffset ; seen
        - Repeat passes : tick ; off ; nullPass ; seen
        - Pass Extension : number box, icon only ; 0mm ; passExtension ; seen
        - Axial offset passes : tick ; off ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown ; maximumStepdown ; placement inferred
            - Number of Stepdowns ; numberOfStepdowns ; placement inferred
            - Order by Depth (tick) ; orderByDepth ; placement inferred
        - Up/down milling: : list, labeled ; Don't Care ; others not known ; upDownMilling ; seen
            - Up/Down Shallow Angle ; upDownMillingShallowAngle ; placement inferred (likely shown when not Don't Care)
        - Both ways : tick ; off ; bothWays ; seen
    - **Stock to Leave** (has its own tick: yes; off) — Radial (Wall), Axial (Floor) ; placement inferred
    - **Smoothing** (has its own tick: yes; off) ; placement inferred
    - **Feed Optimization** (has its own tick: yes; off) ; placement inferred
- **Linking** (tab 5)
    - **Linking** (has its own tick: no)
        - Retraction policy: : list, labeled ; Shortest Path ; Full Retraction, Minimum Retraction, Shortest Path
          (help) ; retractionPolicy ; seen
        - rapid mode : list ; Preserve rapid movement ; list R ; seen (High Feedrate placement inferred)
        - Safe Distance : number box, icon only ; 2mm ; safeDistance ; seen
        - Keep tool down : tick ; off ; keepToolDown ; seen
            - Maximum Stay-Down Distance ; placement inferred
    - **Leads & Transitions** (has its own tick: no)
        - Lead-in (entry) : tick ; on ; seen
            - Vertical Lead-In Radius : number box, icon only ; 1mm ; entry_verticalRadius ; seen
        - Lead-out (exit) : tick ; on ; seen
            - Same as lead-in : tick ; on ; seen
                - Vertical Lead-Out Radius ; placement inferred

---

## Uncertain

1. 2D Adaptive Clearing, Linking, Ramping: the box between Ramping Angle and Ramp Clearance Height (taper-angle icon,
   0deg) has no name in the help. Owner's 190829, Leads & Transitions, 2nd box under "Helix". Probably a ramp taper
   angle.
2. 2D Adaptive Clearing, Linking: "Stay-down level:" list, only "Least" seen (190829). Other values not known.
3. 2D Pocket and 2D Contour, Passes: the two icon toggle buttons left of the compensation list (191024 top row;
   Contour2D_4 top row). Most likely compensation side (left/right) or compensation on/off; not named in the help.
4. 2D Pocket, Geometry, Wrap Toolpath (190941): what the selection box selects, and the controls of Wrap Radius Offset
   and Wrap Radius (only their labels show).
5. 2D Pocket, Geometry, Rest Machining: Rest Material Stock to Leave, named by the help but not on the owner's screen
   (190941 shows two boxes only).
6. 2D Pocket, Passes: placement of Finishing Smoothing Deviation, Compensation Radius Allowance, Fragment Extension
   Distance, Order by step.
7. 2D Contour, Passes: the 25mm box after "Roughing passes" (Contour2D_4, 3rd box from the bottom): matched by icon to
   a fragment-extension distance; taken as Tangential Fragment Extension Distance, could be Fragment Extension
   Distance.
8. 2D Contour, Passes: placement of Compensation Radius Allowance, Make sharp corners, Chamfer and its four boxes,
   Order by step; Outer corner mode values other than Roll around corner.
9. 2D Adaptive Clearing: Fine Stepdown and Slot Clearing Width placement; Round walls only seen with Multiple depths
   on (Adaptive2D_4).
10. Chaining Tolerance on Face, 2D Adaptive Clearing and Trace: not in any picture; placement in the geometry section
    inferred.
11. Drill, Geometry: Comparison Tolerance placement (under Select same diameter, inferred). Drill, Heights:
    Break-Through Depth placement (under Drill tip through bottom, inferred).
12. Drill, Cycle: which fields each cycle shows (only Chip breaking pictured, help Drill_4); the Threading and
    Direction list values; the fields of the three cycles new in the owner's version (Break through drilling, Guided
    deep drilling - gun drilling, Probe).
13. Drill Wizard, Holes: values of "Tool orientation mode:" other than 3+2 axis (184612).
14. Probe, Geometry: fields that other probe types add (only Z single surface state seen, 190103).
15. Manual NC: which commands carry a text box (only Comment and Dwell pictured in the help).
16. Face, Passes: what "Use chip thinning" and "Both sides" reveal (190422).
17. High Feedrate box on every Linking tab: never pictured; shown for list R values other than Preserve rapid movement
    (inferred).
18. Trace, Passes: Compensation direction and Up/down milling values other than Center and Don't Care.
19. Thread, Passes: Threading hand values (only Right handed seen).
20. Direction lists on Thread, Circular, Bore (only Climb seen); Pocket/Contour have no Direction list (they use Both
    ways tick).
21. Retract feedrate on milling forms: named by the help for all forms, pictured only on Drill.
22. 2D Pocket, Linking: Pre-Drilled Position(s) not reached on the owner's scrolled shot (191101); taken from the help
    picture.

## Differences between the owner's version and the help

- Drill Wizard, Holes: owner's form lacks Include split holes and Include fillets (help picture has both).
- Drill, Tool: owner's form has Ramp spindle speed; help picture does not.
- Drill, Cycle list: owner's adds Break through drilling, Guided deep drilling - gun drilling (after Deep drilling)
  and Probe (last); 19 values against the help's 16.
- Drill, Geometry: Order by depth off on owner's fresh form (help picture on; help picture is an example).
- List R: owner's adds "Always use high feed".
- Face, Passes: owner's adds Use chip thinning (after Stock Offset) and Both sides (after From other side).
- Face, Linking: owner's adds Extend before retract (after the stay-down distance).
- Face, Transition method: owner's values No contact, Straight line, Smooth; the help page lists Curve, Straight line
  (its picture shows Smooth).
- Face Direction: owner's values Climb, Conventional, Both Ways. 2D Adaptive Direction: Climb, Conventional.
- 2D Adaptive, Linking: owner's adds "Stay-down level:" list after the stay-down distance, and an extra 0deg ramp box
  after Ramping Angle.
- 2D Adaptive, Geometry: Machine cavities on (owner) vs off (help example).
- 2D Pocket, Geometry: owner's adds Wrap Toolpath section; Rest Machining shows two boxes (help names three).
- 2D Pocket, Passes: owner's adds Use morphed spiral machining (after Smoothing Deviation).
- Tool orientation (list O): owner's shows "Use Origin & Orientation" with origin and orientation boxes; help names
  Use WCS, Use Point & Plane, Use Coordinate System and a Reverse Z-axis tick.
- Help pictures label the nullPass tick "Repeat passes" on Thread, Circular, Bore and Trace, though the help page
  names it "Repeat finishing pass" (Slot/Pocket/Contour picture: "Repeat finishing pass").
- Help pages list Top/Bottom modes without From Hole Top / From Hole Bottom, while the pictures (help and owner) of
  hole forms show them.
- Probe: not in the 2018 R1 help at all.
