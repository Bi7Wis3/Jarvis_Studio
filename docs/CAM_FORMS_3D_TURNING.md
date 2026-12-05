# CAM form layouts: 3D milling, multi-axis milling, turning

Source: help for HSMWorks 2018 R1 (pictures `PMPStrategy<Name>_<n>.png`, option lists `Strategy<Name>.html`,
parsed copy `forms.json`). Names, control kinds, order and pictured values only. Pictured values are the help's
worked examples, not fresh defaults.

Conventions used below:

- "number box, icon only" = number box with an icon at its left and no text; the name given is the tooltip name from
  the help, matched by order and icon.
- "number box, labeled" = number box with a visible text label above it (the 3D Feed & Speed boxes also carry an icon
  at their left).
- A label that stands above a list ("Direction:") is given as that list's visible label.
- "seen" = the picture shows the field; "placement inferred" = in the help list but not in the picture, placed from
  the help order and the names.
- Section header "has its own tick: yes" = check box in the title bar, contents greyed until ticked.
- List values marked "(help)" come from the help page text; "(seen)" from a picture only.
- List C/H/R/D/O are the shared lists of docs/CAM_OPTIONS.md. List H here: each height list leaves out itself and the
  heights above it, as the help gives (see Heights below).

---

## Shared parts

### S-Tool-3D: Tool tab, 3D milling and multi-axis milling (tab 1)

Confirmed identical on all 15 milling forms in scope (Adaptive3D, Pocket3D, Horizontal, Contour3D, Parallel, Scallop,
Pencil, Radial, Spiral, Ramp, Project, Morph, Flow, Swarf, MultiAxisContour). Only differences: the tool named in the
title (flat on Adaptive3D/Pocket3D/Horizontal/Contour3D, ball on the rest) and the state of Shaft & Holder
(expanded and ticked only on Pocket3D).

- **Tool** (tab 1)
    - **Tool: #1 - Ø10 mm flat** (has its own tick: no; expanded). Title shows the chosen tool.
        - Library... : button ; - ; - ; - ; seen
        - Coolant: : list ; Flood ; list C ; tool_coolant ; seen
    - **Shaft & Holder** (has its own tick: yes; collapsed and unticked on all pictures except Pocket3D, where it is
      ticked and expanded)
        - Shaft and holder mode: : list ; Pull away (Pocket3D) ; Disabled, Trimmed, Pull Away, Detect tool length,
          Fail on collision (help) ; shaftAndHolderMode ; seen
        - Use shaft : tick ; on ; - ; useShaft ; seen
            - Shaft Clearance : number box, icon only ; 1mm ; - ; shaftClearance ; seen
        - Use holder : tick ; on ; - ; useHolder ; seen
            - Holder Clearance : number box, icon only ; 5mm ; - ; holderClearance ; seen
    - **Feed & Speed** (has its own tick: no; expanded)
        - Spindle speed: : number box, labeled (with icon) ; 5000rpm ; - ; tool_spindleSpeed ; seen
        - Surface speed: : number box, labeled (with icon) ; 157.08m/min ; - ; tool_surfaceSpeed ; seen
        - Ramp spindle speed: : number box, labeled (with icon) ; 5000rpm ; - ; tool_rampSpindleSpeed ; seen
        - Cutting feedrate: : number box, labeled (with icon) ; 1000mm/min ; - ; tool_feedCutting ; seen
            - Feed per tooth: : number box, labeled, no icon, indented under Cutting feedrate ; 0.0666667mm ; - ;
              tool_feedPerTooth ; seen
        - Lead-in feedrate: : number box, labeled (with icon) ; 1000mm/min ; - ; tool_feedEntry ; seen
        - Lead-out feedrate: : number box, labeled (with icon) ; 1000mm/min ; - ; tool_feedExit ; seen
        - Ramp feedrate: : number box, labeled (with icon) ; 333.333mm/min ; - ; tool_feedRamp ; seen
        - Plunge feedrate: : number box, labeled (with icon) ; 333.333mm/min ; - ; tool_feedPlunge ; seen
        - Retract feedrate: : number box, labeled (with icon) ; - ; - ; tool_feedRetract ; placement inferred (in the
          help between Plunge feedrate and Feed per revolution; no picture shows it)
        - Feed per revolution: : number box, labeled, no icon, indented under Plunge feedrate ; 0.0666666mm ; - ;
          tool_feedPerRevolution ; seen

### S-Heights-3D: Heights tab, 3D milling (tab 3)

Confirmed identical on Adaptive3D, Pocket3D, Horizontal, Contour3D, Parallel, Scallop, Pencil, Radial, Spiral, Ramp,
Project, Morph, Flow. Swarf leaves out Top; MultiAxisContour has Clearance and Retract only (written out there).

- **Heights** (tab 3)
    - **Heights** (has its own tick: no; expanded)
        - Clearance height: : list ; From Retract Height ; From Retract Height, From Feed Height, From Top, From
          Bottom, From Model Top, From Model Bottom, From Stock Top, From Stock Bottom, From Contour, From Selection,
          Absolute (From Origin) (help) ; clearanceHeightMode ; seen
            - Clearance height reference : selection box ; - ; - ; clearanceHeightRef ; placement inferred (only for
              From Contour / From Selection)
        - Clearance height offset : number box, icon only (clearance-height icon) ; 10mm ; - ; clearanceHeightOffset ;
          seen
        - Retract height: : list ; From Stock Top ; From Top, From Bottom, From Model Top, From Model Bottom, From
          Stock Top, From Stock Bottom, From Contour, From Selection, Absolute (From Origin) (help) ;
          retractHeightMode ; seen
            - Retract height reference : selection box ; - ; - ; retractHeightRef ; placement inferred (From Contour /
              From Selection)
        - Retract height offset : number box, icon only ; 5mm ; - ; retractHeightOffset ; seen
        - Top: : list ; From Stock Top ; From Bottom, From Model Top, From Model Bottom, From Stock Top, From Stock
          Bottom, From Contour, From Selection, Absolute (From Origin) (help) ; topMode ; seen
            - Top reference : selection box ; - ; - ; topRef ; placement inferred
        - Top offset : number box, icon only ; 0mm ; - ; topOffset ; seen
        - Bottom: : list ; From Model Bottom ; From Top, From Model Top, From Model Bottom, From Stock Top, From Stock
          Bottom, From Contour, From Selection, Absolute (From Origin) (help) ; bottomMode ; seen
            - Bottom reference : selection box ; - ; - ; bottomRef ; placement inferred
        - Bottom offset : number box, icon only ; 0mm ; - ; bottomOffset ; seen
    - Note: no Feed height on any 3D, multi-axis or turning form.

### S-Geometry sections, 3D milling (tab 2)

Each form lists which of these it has and in what order. Every one was checked on each form's own picture.

- **Machining Boundary** (has its own tick: no; expanded on every picture)
    - Machining Boundary : list with icon at left (no label) ; None / Bounding Box / Silhouette / Selection (as
      pictured per form) ; None, Bounding Box, Silhouette, Selection (seen + help) ; boundaryMode ; seen
        - boundary selection box : selection box (only for Selection) ; pictured holding "Face<1>" on Adaptive3D ; - ;
          - ; seen (Adaptive3D)
            - Reverse : button ; - ; - ; - ; seen (Adaptive3D)
            - Tangent propagation : tick ; on ; - ; - ; seen (Adaptive3D)
            - Propagate along Z : tick ; on ; - ; - ; seen (Adaptive3D)
        - Silhouette Aperture : number box, icon only (distance icon) ; - ; - ; silhouetteAperture ; placement
          inferred (help puts it right after the mode; not shown on any Silhouette picture)
    - Tool Containment : list, no label (hidden when mode is None) ; Tool Outside Boundary / Tool Center on Boundary ;
      Tool Inside Boundary, Tool Center on Boundary, Tool Outside Boundary (two seen; "Inside" from help wording) ;
      boundaryContainment ; seen
    - Additional Offset : number box, icon only (distance icon) ; 0mm ; - ; boundaryOffset ; seen
    - Contact point boundary : tick ; off ; - ; boundaryConfineTool ; seen (finishing forms only)
    - Contact only : tick ; on ; - ; contactOnly ; seen (finishing forms only)
- **Stock Contours** (has its own tick: Pocket3D picture shows a tick (off, collapsed); Adaptive3D picture shows no
  tick and the section expanded) — Adaptive3D and Pocket3D only
    - stock contour selection box : selection box ; "Edge<1>" (Adaptive3D) ; - ; - ; seen
    - Reverse : button ; - ; - ; - ; seen
    - Tangent propagation : tick ; on ; - ; - ; seen
    - Propagate along Z : tick ; on ; - ; - ; seen
- **Slope** (has its own tick: yes; collapsed, unticked on all pictures)
    - From Slope Angle : number box, icon only ; - ; - ; slopeAngleFrom ; placement inferred
    - To Slope Angle : number box, icon only ; - ; - ; slopeAngleTo ; placement inferred
- **Rest Machining** (has its own tick: yes; ticked and expanded on Adaptive3D and Pocket3D, collapsed elsewhere)
    - Rest Material Source : list, no label ; From Job Stock (Adaptive3D) / From Previous Operation(s) (Pocket3D) ;
      From Job Stock (seen), From Operation(s), From Previous Operation(s), From Tool (help), plus a file source (help
      has "Rest material file:") ; restMaterialSource ; seen
        - Rest material file: : file field, labeled ; - ; - ; restMaterialFile ; placement inferred (file source)
        - Rest Material Operation : selection box / operation list ; - ; - ; restMaterialOperation ; placement
          inferred (From Operation(s))
        - From job stock : tick ; off (Pocket3D) ; - ; restMaterialFromJob ; seen under From Previous Operation(s)
        - Union of all Dependent Operations : tick ; - ; - ; restMaterialUnion ; placement inferred (operation sources)
        - Include all Previous Operations : tick ; - ; - ; restMaterialPrevious ; placement inferred (operation sources)
        - Rest Material Tool Diameter : number box, icon only ; - ; - ; restMaterialCutterDiameter ; placement
          inferred (From Tool; owner's 2D screen shows 10mm here)
        - Rest Material Tool Corner Radius : number box, icon only ; - ; - ; restMaterialCornerRadius ; placement
          inferred (From Tool; owner's 2D screen 0mm)
        - Rest Material Tool Taper Angle : number box, icon only ; - ; - ; restMaterialTaperAngle ; placement inferred
          (From Tool)
        - Rest Material Shoulder Length : number box, icon only ; - ; - ; restMaterialShoulderLength ; placement
          inferred (From Tool)
        - Rest Material Stock to Leave : number box, icon only ; - ; - ; restMaterialStockToLeave ; placement inferred
          (From Tool)
    - Rest material adjustment: : list ; Ignore cusps ; Ignore cusps (seen), second value not known ;
      restMaterialAdjustment ; seen
    - Rest Material Adjustment Offset : number box, icon only (distance-style icon) ; 0.5mm ; - ;
      restMaterialAdjustmentOffset ; seen
- **Tool Orientation** (has its own tick: yes; collapsed, unticked on all pictures)
    - Tool Orientation Selection : list, no label ; - ; list O (help: Use WCS, Use Point & Plane, Use Coordinate
      System) ; viewSelection ; placement inferred
        - origin / orientation selection boxes : selection boxes ; - ; - ; - ; placement inferred (per list O on the
          owner's version)
    - Reverse Z-axis : tick ; - ; - ; viewReverseZ ; placement inferred
- **Model** (has its own tick: yes; collapsed, unticked)
    - model selection box : selection box ; - ; - ; - ; placement inferred (not in the help list)
- **Check Surfaces** (has its own tick: yes; collapsed, unticked)
    - check surface selection box : selection box ; - ; - ; - ; placement inferred
    - Check Surface Clearance : number box, icon only ; - ; - ; checkSurfaceClearance ; placement inferred
    - Touch check surfaces : tick ; - ; - ; touchCheckSurface ; placement inferred

### S-Passes sections, 3D and multi-axis milling (tab 4)

- **Stock to Leave** (has its own tick: yes; ticked and expanded on Adaptive3D/Pocket3D, collapsed elsewhere)
    - Radial (Wall) Stock to Leave : number box, icon only ; 0.5mm ; - ; stockToLeave ; seen
    - Axial (Floor) Stock to Leave : number box, icon only ; 0.5mm ; - ; verticalStockToLeave ; seen
- **Fillets** (has its own tick: yes; ticked/expanded on Adaptive3D/Pocket3D)
    - Fillet Radius : number box, icon only ; 2mm ; - ; filletsCornerRadius ; seen
- **Smoothing** (has its own tick: yes; ticked/expanded on Adaptive3D/Pocket3D)
    - Smoothing Filter Tolerance : number box, icon only ; 0.01mm ; - ; smoothingFilterTolerance ; seen
- **Feed Optimization** (has its own tick: yes; collapsed, unticked on every 3D picture; contents from the owner's 2D
  Pocket screen)
    - Maximum Directional Change : number box, icon only ; 25deg (owner 2D) ; - ; reducedFeedChange ; placement inferred
    - Reduced Feed Radius : number box, icon only ; 0.25mm (owner 2D) ; - ; reducedFeedRadius ; placement inferred
    - Reduced Feed Distance : number box, icon only ; 1mm (owner 2D) ; - ; reducedFeedDistance ; placement inferred
    - Reduced Feedrate : number box, icon only ; 250mm/min (owner 2D) ; - ; reducedFeedrate ; placement inferred
    - Only inner corners : tick ; on (owner 2D) ; - ; reduceOnlyInnerCorners ; placement inferred

### S-Linking sections, 3D and multi-axis milling (tab 5)

Linking varies by form, so each form lists its own Linking fields. Common building blocks:

- Retraction policy: : list ; Shortest Path (most) / Full Retraction (Adaptive3D) ; Full Retraction, Minimum
  Retraction, Shortest Path (help) ; retractionPolicy
- second list, no label, directly under it : list ; Preserve rapid movement ; list R ; highFeedrateMode
    - High Feedrate : number box, icon only ; - ; - ; highFeedrate ; placement inferred (shown only for rapid modes
      that use a high feed; never pictured)
- Transition method: : list ; Smooth ; seen: Smooth; help gives Curve, Straight line (CAM_OPTIONS lists No contact,
  Straight line, Smooth) ; transitionType
- **Entry Position(s)** (has its own tick: yes; collapsed) : one selection box (points), not in the help lists
- **Pre-Drilled Position(s)** (has its own tick: yes; Adaptive3D shows it ticked with an icon at left and a selection
  box holding "Vertex<1>") : one selection box

### S-Tool-Turn: Tool tab, turning (tab 1)

Pictured on every turning form except Stock Transfer (which has no Tool tab). Variants:
Profile has Tool Clearance Angle Back; Face and Part have only Go to home; Profile, Profile Groove and Chamfer end
with a Tool Orientation section.

- **Tool** (tab 1)
    - **Tool: #1 - <tool name>** (has its own tick: no; expanded). Pictured names: CNMT09T308, turning grooving,
      turning threading.
        - Library... : button ; - ; - ; - ; seen
        - Coolant: : list ; Flood ; list C ; tool_coolant ; seen
        - Tool Clearance Angle Back(deg) : number box, icon only (angle icon) ; 0deg ; - ; clearanceAngle ; seen
          (Turning Profile only)
        - Machine inside : tick ; off ; - ; machineInside (help label "Machine inside (Boring)") ; seen (not on Face,
          Part)
        - Use tailstock : tick ; off ; - ; useTailstock ; seen (not on Face, Part)
        - Go to home : tick ; on ; - ; useHomePosition ; seen
    - **Feed & Speed** (has its own tick: no; expanded)
        - Use constant surface speed : tick ; off ; - ; tool_useConstantSurfaceSpeed ; seen
        - Spindle speed: : number box, labeled (turning spindle icon) ; 500rpm ; - ; tool_spindleSpeed ; seen
        - Surface speed: : number box, labeled ; - ; - ; tool_surfaceSpeed ; placement inferred (shown when Use
          constant surface speed is ticked)
        - Use feed per revolution : tick ; off ; - ; tool_useFeedPerRevolution ; seen
        - Cutting feedrate: : number box, labeled (turning icon) ; 1000mm/min ; - ; tool_feedCutting ; seen
            - Cutting feedrate per revolution : number box, labeled ; - ; - ; tool_feedCuttingRel ; placement inferred
              (replaces the mm/min box when Use feed per revolution is ticked)
        - Lead-in feedrate: : number box, labeled (turning icon) ; 1000mm/min ; - ; tool_feedEntry ; seen
            - Lead-in feedrate per revolution : number box, labeled ; - ; - ; tool_feedEntryRel ; placement inferred
              (per-revolution mode)
        - Lead-out feedrate: : number box, labeled (turning icon) ; 1000mm/min ; - ; tool_feedExit ; seen
            - Lead-out feedrate per revolution : number box, labeled ; - ; - ; tool_feedExitRel ; placement inferred
              (per-revolution mode)
    - **Tool Orientation** (has its own tick: yes; collapsed, unticked) — Profile, Profile Groove, Chamfer only
        - Tool Orientation : number box, icon only (angle) ; - ; - ; toolOrientation ; placement inferred

### S-Radii-Turn: Radii tab, turning (tab 3)

Same fields as S-Heights-3D but the tab's section is titled **Radii** and the list ids are turning_clearanceHeightMode,
turning_retractHeightMode, turning_topMode, turning_bottomMode. Pictured values identical: From Retract Height 10mm,
From Stock Top 5mm, From Stock Top 0mm, From Model Bottom 0mm. Confirmed on Profile, Profile Groove, Face, Groove, Part
(all four heights); Chamfer and Thread have no Bottom; Stock Transfer differs (written out).

- The help also lists a one-line note label at the top of the tab (about inside turning needing the clearance and
  retract radii below the bottom) on Profile, Profile Groove, Groove, Chamfer, Thread. No picture shows it ; text label
  ; placement inferred (probably shown only with Machine inside ticked).

### S-Geometry sections, turning (tab 2)

- **Confinement** (has its own tick: yes; collapsed/unticked except Thread, where it is ticked and expanded)
    - Frontside Stock Offset : number box, icon only ; 0mm (Thread) ; - ; stockOffsetFront ; seen (Thread)
    - Backside Stock Offset : number box, icon only ; 0mm (Thread) ; - ; stockOffsetBack ; seen (Thread)
    - Apply back from front : tick ; off ; - ; applyStockOffsetBackFromFront ; seen (Thread only)
- **Model** (has its own tick: yes; collapsed) : selection box ; placement inferred
- **Rest Machining** (has its own tick: yes; collapsed) — Profile, Profile Groove
    - note label (rest machining is taken from all previous operations of all dependent jobs) : text ; - ; - ; - ;
      placement inferred

### S-Passes sections, turning (tab 4)

- **Stock to Leave** (has its own tick: yes; collapsed on all pictures)
    - Radial Stock To Leave : number box, icon only ; - ; - ; turning_stockToLeave ; placement inferred
    - Axial Stock To Leave : number box, icon only ; - ; - ; turning_verticalStockToLeave ; placement inferred
- **Smoothing** (has its own tick: yes; collapsed)
    - Smoothing Filter Tolerance : number box, icon only ; - ; - ; smoothingFilterTolerance ; placement inferred

### S-Linking-Turn (tab 5)

- **Linking** (has its own tick: no; expanded)
    - Retract policy: : list ; Full Retraction / Minimum Retraction (as pictured) ; Full Retraction, Minimum
      Retraction, Shortest Path (help) ; retractionPolicy ; seen
- **Leads & Transitions** (has its own tick: no) on Profile, Profile Groove, Face (written out per form).

---

## 3D Milling

### Adaptive Clearing

- **Tool** (tab 1): S-Tool-3D, confirmed identical (Shaft & Holder collapsed, unticked).
- **Geometry** (tab 2)
    - **Machining Boundary** (has its own tick: no; expanded): as S-Geometry, pictured mode Selection with the
      boundary selection box ("Face<1>"), Reverse, Tangent propagation on, Propagate along Z on, Tool Outside
      Boundary, Additional Offset 0mm. No Contact point boundary / Contact only. Silhouette Aperture placement
      inferred.
    - **Stock Contours** (no tick visible; expanded): selection box "Edge<1>", Reverse, Tangent propagation on,
      Propagate along Z on ; seen
    - **Rest Machining** (tick: yes; ticked, expanded): Rest Material Source "From Job Stock" ; Rest material
      adjustment: "Ignore cusps" ; adjustment offset 0.5mm ; seen. Other fields as S-Geometry, placement inferred.
    - **Tool Orientation** (tick: yes; collapsed): as S-Geometry.
    - **Model** (tick: yes; collapsed): as S-Geometry.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Adaptive Clearing** (has its own tick: no; expanded)
        - Tolerance : number box, icon only ; 0.1mm ; - ; 3d_tolerance ; seen
        - Optimal Load : number box, icon only ; 4mm ; - ; optimalLoad ; seen
        - Minimum Cutting Radius : number box, icon only ; 1mm ; - ; minimumRadius ; seen
        - Maximum Roughing Stepdown : number box, icon only ; 10mm ; - ; maximumStepdown ; seen
        - Fine Stepdown : number box, icon only ; 1mm ; - ; fineStepdown ; seen
        - Machine shallow areas : tick ; off ; - ; machineShallowAreas ; seen
            - Minimum Shallow Stepdown : number box, icon only ; - ; - ; shallowMinimumStepdown ; placement inferred
            - Maximum Shallow Stepover : number box, icon only ; - ; - ; shallowStepover ; placement inferred
        - Flat area detection : tick ; off ; - ; flatAreaMachining ; seen
        - Machine cavities : tick ; on ; - ; 3d_machineCavities ; seen
        - Use slot clearing : tick ; off ; - ; useSlotClearing ; seen
            - Slot Clearing Width : number box, icon only ; - ; - ; slotClearingWidth ; placement inferred
        - Order by depth : tick ; off ; - ; orderByDepth ; seen
        - Direction: : list ; Climb ; list D (seen: Climb) ; direction ; seen
    - **Stock to Leave** (tick: yes; ticked, expanded): 0.5mm, 0.5mm ; seen
    - **Fillets** (tick: yes; ticked, expanded): 2mm ; seen
    - **Smoothing** (tick: yes; ticked, expanded): 0.01mm ; seen
    - **Feed Optimization** (tick: yes; collapsed): as S-Passes.
- **Linking** (tab 5)
    - **Linking** (has its own tick: no; expanded)
        - Retraction policy: : list ; Full Retraction ; Full Retraction, Minimum Retraction, Shortest Path ;
          retractionPolicy ; seen
        - High Feedrate Mode : list, no label ; Preserve rapid movement ; list R ; highFeedrateMode ; seen
            - High Feedrate : number box, icon only ; - ; - ; highFeedrate ; placement inferred
        - Allow rapid retract : tick ; on ; - ; allowRapidRetract ; seen
        - Maximum Stay-Down Distance : number box, icon only ; 50mm ; - ; stayDownDistance ; seen
        - Lift Height : number box, icon only ; 0mm ; - ; liftHeight ; seen
        - No-Engagement Feedrate : number box, icon only ; 1000mm/min ; - ; noEngagementFeedrate ; seen
    - **Leads & Transitions** (has its own tick: no; expanded)
        - Lead in/out: : text label ; seen
        - Horizontal Lead In/Out Radius : number box, icon only ; 1mm ; - ; leadRadius ; seen
        - Vertical Lead In/Out Radius : number box, icon only ; 1mm ; - ; verticalLeadRadius ; seen
        - Ramping: : list ; Helix ; Predrill, Plunge, Zig-Zag, Profile, Smooth Profile, Helix (help) ; rampType ; seen
        - Ramping Angle (deg) : number box, icon only ; 2deg ; - ; rampAngle ; seen
        - Ramp Clearance Height : number box, icon only ; 2.5mm ; - ; rampClearanceHeight ; seen
        - Helical Ramp Diameter : number box, icon only ; 9.5mm ; - ; helicalRampDiameter ; seen
        - Minimum Ramp Diameter : number box, icon only ; 9.5mm ; - ; minimumRampDiameter ; seen
    - **Entry Position(s)** (tick: yes; collapsed, unticked): selection box ; seen (header)
    - **Pre-Drilled Position(s)** (tick: yes; ticked, expanded): selection box with icon, "Vertex<1>" ; seen

### Pocket Clearing

- **Tool** (tab 1): S-Tool-3D, confirmed; here Shaft & Holder is ticked and expanded (Pull away, Use shaft on 1mm, Use
  holder on 5mm).
- **Geometry** (tab 2)
    - **Machining Boundary** (tick: no; expanded): mode "Bounding Box" ; containment "Tool Center on Boundary" ;
      Additional Offset 0mm ; seen. No contact ticks.
    - **Stock Contours** (tick: yes; collapsed, unticked): contents as on Adaptive Clearing ; placement inferred
    - **Rest Machining** (tick: yes; ticked, expanded): Rest Material Source "From Previous Operation(s)" ; From job
      stock (tick, off) ; Rest material adjustment: "Ignore cusps" ; adjustment offset 0.5mm ; seen. Others as
      S-Geometry, inferred.
    - **Tool Orientation** (tick: yes; collapsed); **Model** (tick: yes; collapsed): as S-Geometry.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Pocket Clearing** (tick: no; expanded)
        - Tolerance : number box, icon only ; 0.1mm ; - ; 3d_tolerance ; seen
        - Corner Deviation : number box, icon only ; 0.95mm ; - ; pocket_new_smoothingDeviation ; seen (icon nearly
          identical to the next one; matched by order)
        - Minimum Cutting Radius : number box, icon only ; 0mm ; - ; minimumRadius ; seen
        - Manual stepover : tick ; off ; - ; setStepover ; seen
            - Maximum Stepover : number box, icon only ; - ; - ; maximumStepover ; placement inferred
            - Minimum Stepover : number box, icon only ; - ; - ; minimumStepover ; placement inferred
            - Allow stepover cusps : tick ; - ; - ; allowStepoverCusps ; placement inferred
        - Maximum Roughing Stepdown : number box, icon only ; 1mm ; - ; maximumStepdown ; seen
        - Machine shallow areas : tick ; off ; - ; machineShallowAreas ; seen
            - Minimum Shallow Stepdown : number box, icon only ; - ; - ; shallowMinimumStepdown ; placement inferred
            - Maximum Shallow Stepover : number box, icon only ; - ; - ; shallowStepover ; placement inferred
        - Flat area detection : tick ; on ; - ; flatAreaMachining ; seen
        - Order by depth : tick ; off ; - ; orderByDepth ; seen
        - Direction: : list ; Climb ; list D ; direction ; seen
        - Minimum Diameter : number box, icon only ; 0mm ; - ; minimumDiameter ; seen
        - Minimum Fragment Length : number box, icon only ; - ; - ; minimumFragmentLength ; placement inferred (after
          Minimum Diameter; what reveals it unknown)
        - Fragment Extension Distance : number box, icon only ; - ; - ; fragmentExtensionDistance ; placement inferred
    - **Stock to Leave** (tick: yes; ticked): 0.5mm, 0.5mm ; seen
    - **Fillets** (tick: yes; ticked): 2mm ; seen
    - **Smoothing** (tick: yes; ticked): 0.01mm ; seen
    - **Feed Optimization** (tick: yes; collapsed): as S-Passes.
- **Linking** (tab 5)
    - **Linking** (tick: no)
        - Retraction policy: : list ; Shortest Path ; as S-Linking ; retractionPolicy ; seen
        - High Feedrate Mode : list, no label ; Preserve rapid movement ; list R ; highFeedrateMode ; seen
            - High Feedrate : number box, icon only ; - ; - ; highFeedrate ; placement inferred
        - Allow rapid retract : tick ; on ; - ; allowRapidRetract ; seen
        - Safe Distance : number box, icon only ; 2mm ; - ; safeDistance ; seen
        - Maximum Stay-Down Distance : number box, icon only ; 50mm ; - ; stayDownDistance ; seen
        - Lift Height : number box, icon only ; 0mm ; - ; liftHeight ; seen
    - **Leads & Transitions** (tick: no)
        - Lead in (entry): : text label ; seen
        - Horizontal Lead-In Radius : number box, icon only ; 1mm ; - ; entry_radius ; seen
        - Vertical Lead-In Radius : number box, icon only ; 1mm ; - ; entry_verticalRadius ; seen
        - Lead out (exit): : text label ; seen
        - Horizontal Lead-Out Radius : number box, icon only ; 1mm ; - ; exit_radius ; seen
        - Vertical Lead-Out Radius : number box, icon only ; 1mm ; - ; exit_verticalRadius ; seen
        - Ramping: : list ; Helix ; as Adaptive Clearing ; rampType ; seen
        - Ramping Angle (deg) : number box, icon only ; 2deg ; - ; rampAngle ; seen
        - Maximum Ramp Stepdown : number box, icon only ; 20mm ; - ; maximumRampZStepdown ; seen
        - Ramp Clearance Height : number box, icon only ; 1.05mm ; - ; rampClearanceHeight ; seen
        - Ramp Radial Clearance : number box, icon only ; 0mm ; - ; rampRadialClearance ; seen
        - Helical Ramp Diameter : number box, icon only ; 9.5mm ; - ; helicalRampDiameter ; seen
        - Minimum Ramp Diameter : number box, icon only ; 9.5mm ; - ; minimumRampDiameter ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; **Pre-Drilled Position(s)** (tick: yes; collapsed, unticked) ; seen

### Horizontal

- **Tool** (tab 1): S-Tool-3D, confirmed identical.
- **Geometry** (tab 2)
    - **Machining Boundary** (tick: no; expanded): mode "None" only (no containment or offset shown when None) ; seen.
      Containment, Additional Offset, Silhouette Aperture placement inferred (appear for other modes).
    - **Tool Orientation** (tick: yes; collapsed); **Model** (tick: yes; collapsed). No Slope, Rest Machining or Check
      Surfaces.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Horizontal** (tick: no; expanded)
        - Tolerance : number box, icon only ; 0.01mm ; - ; 3d_tolerance ; seen
        - Corner Deviation : number box, icon only ; 0.95mm ; - ; horizontal_new_smoothingDeviation ; seen
        - Minimum Cutting Radius : number box, icon only ; 0mm ; - ; minimumRadius ; seen
        - Manual stepover : tick ; off ; - ; setStepover ; seen
            - Maximum Stepover ; Minimum Stepover : number boxes, icon only ; Allow stepover cusps : tick ;
              maximumStepover, minimumStepover, allowStepoverCusps ; placement inferred
        - Axial offset passes : tick ; off ; - ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown : number box, icon only ; - ; - ; maximumStepdown ; placement inferred
            - Number of Stepdowns : number box, icon only ; - ; - ; numberOfStepdowns ; placement inferred
        - Order by depth : tick ; off ; - ; orderByDepth ; seen (shown with Axial offset passes off)
        - Direction: : list ; Climb ; list D ; direction ; seen
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (each tick: yes; all collapsed, unticked):
      as S-Passes.
- **Linking** (tab 5)
    - **Linking**: identical to Pocket Clearing except Safe Distance 1mm (Retraction policy Shortest Path, Preserve
      rapid movement, Allow rapid retract on, Safe Distance 1mm, Stay-Down 50mm, Lift Height 0mm) ; seen
    - **Leads & Transitions**: identical to Pocket Clearing (all values the same) ; seen ; plus at the end:
        - Allow plunging outside stock : tick ; on ; - ; allowPlungingOutsideStock ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; **Pre-Drilled Position(s)** (tick: yes; collapsed) ; seen

### Contour

- **Tool** (tab 1): S-Tool-3D, confirmed identical.
- **Geometry** (tab 2)
    - **Machining Boundary** (tick: no): mode "Silhouette" ; "Tool Outside Boundary" ; Additional Offset 0mm ; Contact
      point boundary off ; Contact only on ; seen
    - **Slope** (tick: yes; collapsed) ; **Rest Machining** (tick: yes; collapsed) ; **Tool Orientation** ; **Model**
      ; **Check Surfaces** (each tick: yes; collapsed): as S-Geometry.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Contour** (tick: no; expanded)
        - Tolerance : number box, icon only ; 0.01mm ; - ; 3d_tolerance ; seen
        - Minimum Cutting Radius : number box, icon only ; 0mm ; - ; minimumRadius ; seen
        - Repeat finishing pass : tick ; off ; - ; nullPass ; seen
        - Maximum Stepdown : number box, icon only ; 1mm ; - ; contour_new_maximumStepdown ; seen
        - Cusp Height : number box, icon only ; 0.7071mm (box shaded) ; - ; cuspHeight ; seen
        - Machine shallow areas : tick ; off ; - ; machineShallowAreas ; seen
            - Minimum Shallow Stepdown ; Maximum Shallow Stepover : number boxes, icon only ; shallowMinimumStepdown,
              shallowStepover ; placement inferred
        - Flat area detection : tick ; on ; - ; flatAreaMachining ; seen
        - Order by depth : tick ; off ; - ; orderByDepth ; seen
        - Order bottom-up : tick ; off ; - ; orderBottomUp ; seen
        - Use thin wall : tick ; off ; - ; useThinWall ; seen
            - Thin Wall Width : number box, icon only ; - ; - ; thinWallWidth ; placement inferred
        - Order by islands : tick ; off ; - ; orderByIslands ; seen
        - Direction: : list ; Climb ; Climb, Conventional (help wording "Climb milling", "Conventional milling") ;
          contour_new_direction ; seen
        - Minimum Diameter : number box, icon only ; 0mm ; - ; minimumDiameter ; seen
        - Minimum Fragment Length ; Fragment Extension Distance : number boxes, icon only ; minimumFragmentLength,
          fragmentExtensionDistance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed): as S-Passes.
- **Linking** (tab 5)
    - **Linking** (tick: no)
        - Retraction policy: : list ; Shortest Path ; retractionPolicy ; seen
        - High Feedrate Mode : list ; Preserve rapid movement ; list R ; highFeedrateMode ; seen
            - High Feedrate ; placement inferred
        - Allow rapid retract : tick ; on ; allowRapidRetract ; seen
        - Safe Distance : number box, icon only ; 2mm ; safeDistance ; seen
        - Maximum Stay-Down Distance : number box, icon only ; 50mm ; stayDownDistance ; seen
    - **Leads & Transitions** (tick: no)
        - Lead-in (entry) : tick ; on ; - ; doLeadIn ; seen
            - Horizontal Lead-In Radius : number box, icon only ; 1mm ; - ; entry_radius ; seen
            - Lead-In Sweep Angle : number box, icon only ; 90deg ; - ; entry_sweep ; seen
            - Vertical Lead-In Radius : number box, icon only ; 1mm ; - ; entry_verticalRadius ; seen
        - Lead-out (exit) : tick ; on ; - ; doLeadOut ; seen
            - Same as lead-in : tick (indented) ; on ; - ; exit_sameAsEntry ; seen
                - Horizontal Lead-Out Radius ; Lead-Out Sweep Angle ; Vertical Lead-Out Radius : number boxes, icon
                  only ; exit_radius, exit_sweep, exit_verticalRadius ; placement inferred (shown when Same as lead-in
                  is off)
        - Transition method: : list ; Smooth ; see S-Linking ; transitionType ; seen
        - Ramping: : list ; Helix ; as Adaptive Clearing ; rampType ; seen
        - Ramping Angle (deg) : number box, icon only ; 2deg ; rampAngle ; seen
        - Maximum Ramp Stepdown : number box, icon only ; 20mm ; maximumRampZStepdown ; seen
        - Ramp Clearance Height : number box, icon only ; 1.05mm ; rampClearanceHeight ; seen
        - Helical Ramp Diameter : number box, icon only ; 9.5mm ; helicalRampDiameter ; seen
        - Smooth Ramps : tick ; on ; - ; smoothRamp ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; seen. No Pre-Drilled Position(s).

### Parallel

- **Tool** (tab 1): S-Tool-3D, confirmed (ball tool).
- **Geometry** (tab 2)
    - **Machining Boundary** (tick: no): "Silhouette" ; "Tool Center on Boundary" ; 0mm ; Contact point boundary off ;
      Contact only on ; seen
    - **Slope**, **Rest Machining**, **Tool Orientation**, **Model**, **Check Surfaces** (tick: yes; collapsed): as
      S-Geometry.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Parallel** (tick: no; expanded)
        - Tolerance : number box, icon only ; 0.01mm ; - ; 3d_tolerance ; seen
        - Stepover : number box, icon only ; 5mm ; - ; stepover ; seen
        - Cusp Height : number box, icon only ; 1.46446mm (shaded) ; - ; cuspHeight ; seen
        - Machine steep areas : tick ; off ; - ; machineSteepAreas ; seen
            - Minimum Steep Stepover : number box, icon only ; - ; - ; steepMinimumStepover ; placement inferred
            - Maximum Steep Stepdown : number box, icon only ; - ; - ; steepStepdown ; placement inferred
        - Pass Direction : number box, icon only (angle) ; 0deg ; - ; passAngle ; seen
        - Add perpendicular passes : tick ; off ; - ; perpendicularPasses ; seen
        - Machine straight on : tick ; off ; - ; machineStraightOn ; seen
        - Axial offset passes : tick ; off ; - ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown : number box, icon only ; - ; maximumStepdown ; placement inferred
            - Number of Stepdowns : number box, icon only ; - ; numberOfStepdowns ; placement inferred
            - Order by Depth : tick ; - ; orderByDepth ; placement inferred (not shown while Axial offset passes is off)
        - Up/down milling: : list ; Don't Care ; Don't Care, Down Milling (help), presumably also an up-milling value
          ; upDownMilling ; seen
            - Up/Down Shallow Angle : number box, icon only ; - ; - ; upDownMillingShallowAngle ; placement inferred
              (not shown with Don't Care)
        - Direction: : list ; Both Ways ; One Way, Other Way, Both Ways (help wording) ; direction ; seen
        - Minimum Fragment Length ; Fragment Extension Distance : number boxes, icon only ; minimumFragmentLength,
          fragmentExtensionDistance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed): as S-Passes.
- **Linking** (tab 5) — block "L-Finish", reused by Scallop, Pencil, Radial, Spiral, Morph
    - **Linking** (tick: no)
        - Retraction policy: : list ; Shortest Path ; retractionPolicy ; seen
        - High Feedrate Mode : list, no label ; Preserve rapid movement ; list R ; highFeedrateMode ; seen
            - High Feedrate ; placement inferred
        - Allow rapid retract : tick ; on ; allowRapidRetract ; seen
        - Safe Distance : number box, icon only ; 2mm ; safeDistance ; seen
        - Maximum Stay-Down Distance : number box, icon only ; 50mm ; stayDownDistance ; seen
    - **Leads & Transitions** (tick: no)
        - Lead in (entry): : text label ; seen
        - Vertical Lead-In Radius : number box, icon only ; 1mm ; entry_verticalRadius ; seen
        - Lead out (exit): : text label ; seen
        - Vertical Lead-Out Radius : number box, icon only ; 1mm ; exit_verticalRadius ; seen
        - Transition method: : list ; Smooth ; see S-Linking ; transitionType ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; seen

### Scallop

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Machining Boundary** (tick: no): "Silhouette" ; "Tool Center on Boundary" ; 0mm ; Contact point boundary off ;
      Contact only on ; then:
        - Machine areas using boundaries : tick ; on ; - ; machineAreasUsingBoundaries ; seen
            - Boundary Overlap : number box, icon only (distance) ; 1mm ; - ; boundaryOverlap ; seen
            - Area Smoothing : number box, icon only (distance) ; - ; - ; areaSmoothing ; placement inferred (not
              pictured although the tick is on)
    - **Slope**, **Rest Machining**, **Tool Orientation**, **Model**, **Check Surfaces** (tick: yes; collapsed).
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Scallop** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Stepover : number box, icon only ; 5mm ; stepover ; seen
        - Cusp Height : number box, icon only ; 0.66987mm (shaded) ; cuspHeight ; seen
        - Limit number of stepovers : tick ; off ; limitNumberOfStepovers ; seen
            - Number of Stepovers : number box, icon only ; - ; numberOfStepovers ; placement inferred (seen in this
              position on Pencil)
        - Up/down milling: : list ; Don't Care ; as Parallel ; upDownMilling ; seen
            - Up/Down Shallow Angle ; placement inferred
        - Direction: : list ; Both Ways ; as Parallel ; direction ; seen
        - Inside/Outside: : list ; Don't Care ; seen: Don't Care, Outside -> In (Pencil) ; help names this a tick
          "Link from inside to outside" (linkInsideOutside) — the picture shows a list ; seen
        - Minimum Fragment Length ; Fragment Extension Distance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5): L-Finish (see Parallel), identical except Maximum Stay-Down Distance 20mm ; seen

### Pencil

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2): identical to Parallel (Silhouette, Tool Center on Boundary, 0mm, Contact point boundary off,
  Contact only on; Slope, Rest Machining, Tool Orientation, Model, Check Surfaces collapsed) ; seen
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Pencil** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Bitangency Angle : number box, icon only (angle) ; 20deg ; bitangentAngle ; seen
        - Overthickness : number box, icon only ; 0mm ; overthickness ; seen
        - Limit number of stepovers : tick ; on ; limitNumberOfStepovers ; seen
            - Number of Stepovers : number box, icon only (no unit) ; 0 ; numberOfStepovers ; seen
        - Stepover : number box, icon only ; 5mm ; stepover ; seen
        - Cusp Height : number box, icon only ; 0.66987mm (shaded) ; cuspHeight ; seen
        - Up/down milling: : list ; Don't Care ; upDownMilling ; seen
            - Up/Down Shallow Angle ; placement inferred
        - Direction: : list ; Both Ways ; direction ; seen
        - Inside/Outside: : list ; Outside -> In ; (help: tick linkInsideOutside) ; seen
        - Minimum Fragment Length ; Fragment Extension Distance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5): L-Finish, identical (stay-down 50mm) ; seen

### Radial

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Centers** (tick: no; expanded)
        - center selection box : selection box (points), no buttons or ticks ; empty ; - ; - ; seen
    - **Machining Boundary** (tick: no): Silhouette ; Tool Center on Boundary ; 0mm ; Contact point boundary off ;
      Contact only on ; seen
    - **Slope**, **Rest Machining**, **Tool Orientation**, **Model**, **Check Surfaces** (tick: yes; collapsed).
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Radial** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Angular Step : number box, icon only (angle-style icon; help gives a stepover icon) ; 1deg ; stepAngle ; seen
        - Cusp Height : number box, icon only ; 0.15469mm (shaded) ; cuspHeight ; seen
        - Angle From : number box, icon only ; 0deg ; angleFrom ; seen
        - Angle To : number box, icon only ; 360deg ; angleTo ; seen
        - Inner Radius : number box, icon only ; 0mm ; innerRadius ; seen
        - Outer Radius : number box, icon only ; 100mm ; outerRadius ; seen
        - Axial offset passes : tick ; off ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown ; Number of Stepdowns ; Order by Depth (tick) ; placement inferred
        - Up/down milling: : list ; Don't Care ; upDownMilling ; seen
            - Up/Down Shallow Angle ; placement inferred
        - Direction: : list ; Both Ways ; direction ; seen
        - Inside/Outside: : list ; Don't Care ; (help: tick linkInsideOutside) ; seen
        - Minimum Fragment Length ; Fragment Extension Distance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5): L-Finish, identical ; seen

### Spiral

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2): identical to Radial (Centers selection box, then Machining Boundary Silhouette / Tool Center
  on Boundary / 0mm / Contact point boundary off / Contact only on, then Slope, Rest Machining, Tool Orientation,
  Model, Check Surfaces collapsed) ; seen
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Spiral** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Stepover : number box, icon only ; 5mm ; stepover ; seen
        - Cusp Height : number box, icon only ; 1.46446mm (shaded) ; cuspHeight ; seen
        - Clockwise : tick ; off ; clockwise ; seen
        - Spiral mode: : list ; Spiral ; Spiral, Spiral with Circles, Concentric Circles (help) ; spiralMode ; seen
        - Inner Radius : number box, icon only ; 0mm ; innerRadius ; seen
        - Outer Radius : number box, icon only ; 100mm ; outerRadius ; seen
        - Axial offset passes : tick ; off ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown ; Number of Stepdowns ; Order by Depth (tick) ; placement inferred
        - Up/down milling: : list ; Don't Care ; upDownMilling ; seen
            - Up/Down Shallow Angle ; placement inferred
        - Direction: : list ; Both Ways ; direction ; seen
        - Inside/Outside: : list ; Don't Care ; (help: tick linkInsideOutside) ; seen
        - Minimum Fragment Length ; Fragment Extension Distance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5): L-Finish, identical ; seen

### Ramp

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Machining Boundary** (tick: no): Silhouette ; Tool Outside Boundary ; 0mm ; Contact point boundary off ;
      Contact only on ; seen
    - **Slope** ; **Tool Orientation** ; **Model** (tick: yes; collapsed). No Rest Machining, no Check Surfaces.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Ramp** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Minimum Cutting Radius : number box, icon only ; 0mm ; minimumRadius ; seen
        - Maximum Roughing Stepdown : number box, icon only ; 1mm ; maximumStepdown ; seen
        - Direction: : list ; Climb ; list D ; direction ; seen
    - **Stock to Leave** ; **Smoothing** ; **Feed Optimization** (tick: yes; collapsed). No Fillets.
- **Linking** (tab 5)
    - **Linking** (tick: no)
        - Retraction policy: : list ; Shortest Path ; retractionPolicy ; seen
        - High Feedrate Mode : list ; Preserve rapid movement ; list R ; highFeedrateMode ; seen
            - High Feedrate ; placement inferred
        - Safe Distance : number box, icon only ; 2mm ; safeDistance ; seen
        - Maximum Stay-Down Distance : number box, icon only ; 50mm ; stayDownDistance ; seen
        - (no Allow rapid retract on this form)
    - **Leads & Transitions** (tick: no)
        - Lead in (entry): label ; Horizontal Lead-In Radius 1mm (entry_radius) ; Vertical Lead-In Radius 1mm
          (entry_verticalRadius) ; seen
        - Lead out (exit): label ; Horizontal Lead-Out Radius 1mm (exit_radius) ; Vertical Lead-Out Radius 1mm
          (exit_verticalRadius) ; seen
        - Ramping: : list ; Helix ; as Adaptive Clearing ; rampType ; seen
        - Ramping Angle (deg) 2deg ; Maximum Ramp Stepdown 20mm ; Ramp Clearance Height 1.05mm ; Helical Ramp Diameter
          2.5mm : number boxes, icon only ; rampAngle, maximumRampZStepdown, rampClearanceHeight, helicalRampDiameter
          ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; seen

### Project

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Contours** (tick: no; expanded)
        - contour selection box : selection box (blue bar at left) ; "Sketch3" ; - ; - ; seen
        - Reverse : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
        - Chaining Tolerance : number box, icon only ; - ; - ; chainingTolerance ; placement inferred (first in the
          help list; not pictured)
    - **Machining Boundary** (tick: no): Silhouette ; Tool Center on Boundary ; 0mm ; Contact point boundary off ;
      Contact only on ; seen
    - **Slope**, **Rest Machining**, **Tool Orientation**, **Model**, **Check Surfaces** (tick: yes; collapsed).
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Project** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Axial Offset : number box, icon only (floor stock icon) ; 0mm ; axialOffset ; seen
        - Axial offset passes : tick ; off ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown ; Number of Stepdowns ; Order by Depth (tick) ; placement inferred
        - Up/down milling: : list ; Don't Care ; upDownMilling ; seen
            - Up/Down Shallow Angle ; placement inferred
        - Direction: : list ; Both Ways ; direction ; seen
        - Minimum Fragment Length ; Fragment Extension Distance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5): L-Finish without Transition method (Shortest Path, Preserve rapid movement, Allow rapid retract
  on, Safe Distance 2mm, Stay-Down 50mm; Lead in (entry): Vertical Lead-In Radius 1mm; Lead out (exit): Vertical
  Lead-Out Radius 1mm; Entry Position(s) collapsed) ; seen

### Morph

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2): identical to Project (Contours selection box "Sketch4", Reverse, Tangent propagation on,
  Propagate along Z on, Chaining Tolerance inferred; Machining Boundary Silhouette / Tool Center on Boundary / 0mm /
  Contact point boundary off / Contact only on; Slope, Rest Machining, Tool Orientation, Model, Check Surfaces
  collapsed) ; seen
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Morph** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Use stepover : tick ; on ; useStepover ; seen
            - Maximum Stepover : number box, icon only (stepover icon) ; 1mm ; maximumStepover ; seen
            - Number of Stepovers : number box, icon only ; - ; numberOfStepovers ; placement inferred (probably in
              place of Maximum Stepover when Use stepover is off)
        - Number of Offset Stepovers : number box, icon only (no unit) ; 0 ; numberOfOffsetStepovers ; seen (match
          uncertain, see end)
        - Contour Offset : number box, icon only (distance) ; 0mm ; offset ; seen
        - Morph mode: : list ; Simple ; seen: Simple ; morphMode ; seen
        - Pass Extension : number box, icon only ; 0mm ; passExtension ; seen
        - Axial offset passes : tick ; off ; doAxialOffsetPasses ; seen
            - Maximum Roughing Stepdown ; Number of Stepdowns ; Order by Depth (tick) ; placement inferred
        - Up/down milling: : list ; Don't Care ; upDownMilling ; seen
            - Up/Down Shallow Angle ; placement inferred
        - Direction: : list ; Both Ways ; direction ; seen
        - Minimum Fragment Length ; Fragment Extension Distance ; placement inferred
    - **Stock to Leave**, **Fillets**, **Smoothing**, **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5): L-Finish, identical ; seen

### Flow

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Faces** (tick: no; expanded)
        - face selection box : selection box (blue bar) ; "Face<1>" ; - ; - ; seen
        - Flip : button ; seen
        - Tangent propagation : tick ; on ; seen
        - Propagate along Z : tick ; on ; seen
        - Chaining Tolerance : number box, icon only ; - ; chainingTolerance ; placement inferred
    - **Tool Orientation** ; **Model** (tick: yes; collapsed). No Machining Boundary.
- **Heights** (tab 3): S-Heights-3D, confirmed identical.
- **Passes** (tab 4)
    - **Flow** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 3d_tolerance ; seen
        - Flow mode : list ; - ; - ; flowMode ; placement inferred (listed before Cutting mode in the help; not
          pictured)
        - Cutting mode : list with icon at left, no label ; Turn when impossible ; seen: Turn when impossible ;
          flow_cuttingMode ; seen
        - Isometric direction: : list ; Along U ; seen: Along U ; isoDirection ; seen
        - Number of Stepovers : number box, icon only (no unit) ; 5 ; numberOfStepovers ; seen
        - Pass Direction : number box, icon only (angle) ; - ; passAngle ; placement inferred (probably for a
          non-isometric direction)
        - Direction: : list ; Both Ways ; direction ; seen
        - Tangential Fragment Extension Distance : number box, icon only ; 0mm ; tangentialFragmentExtensionDistance ;
          seen
    - **Use Multi-Axis** (has its own tick: yes; collapsed, unticked)
        - Forward Tilt ; Sideways Tilt ; Minimum Tilt ; Maximum Tilt ; Maximum Fan Distance ; Maximum Segment Length ;
          Maximum Tool Axis Sweep : number boxes, icon only ; forwardTilt, sidewaysTilt, minimumTilt, maximumTilt,
          fanDistance, maximumSegmentLength, maximumToolAxisSweep ; placement inferred (help order; icons as on
          Multi-Axis Contour)
    - **Stock to Leave** ; **Smoothing** ; **Feed Optimization** (tick: yes; collapsed). No Fillets.
- **Linking** (tab 5)
    - **Linking** (tick: no): Shortest Path ; Preserve rapid movement (High Feedrate inferred) ; Allow rapid retract
      on ; Safe Distance 2mm ; Maximum Stay-Down Distance 20mm ; seen
    - **Leads & Transitions** (tick: no): Lead in (entry): Horizontal Lead-In Radius 1mm, Vertical Lead-In Radius 1mm
      ; Lead out (exit): Horizontal Lead-Out Radius 1mm, Vertical Lead-Out Radius 1mm ; Transition method: Smooth ;
      seen
    - **Entry Position(s)** (tick: yes; collapsed) ; seen

---

## Multi-Axis Milling

### Swarf

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Geometry** (tick: no; expanded)
        - Machining geometry : list, no label ; Surface driven (Automatic) ; seen: Surface driven (Automatic) ;
          swarfMode ; seen
        - geometry selection box : selection box (blue bar) ; Face<1>, Face<2>, Face<3>, Face<4> ; - ; - ; seen
        - Reverse : button ; seen
        - Machine other side : tick ; off ; otherSide (help label "Other side") ; seen
        - Flip top-bottom : tick ; on ; flipTopBottom ; seen
        - Chaining Tolerance : number box, icon only ; - ; chainingTolerance ; placement inferred (probably for
          contour-driven modes)
        - Synchronization points: : list ; - ; - ; syncMode ; placement inferred (help places it here; probably
          contour-driven modes)
    - **Tool Orientation** ; **Model** (tick: yes; collapsed).
- **Heights** (tab 3)
    - **Heights** (tick: no): Clearance height: From Retract Height, 10mm ; Retract height: From Stock Top, 5mm ;
      Bottom: From Model Bottom, 0mm ; seen. No Top. Lists and reference boxes as S-Heights-3D.
- **Passes** (tab 4)
    - **Swarf** (tick: no)
        - Tolerance : number box, icon only ; 0.1mm ; 5x_tolerance ; seen
        - Cutting mode : list with icon, no label ; Single Pass ; seen: Single Pass ; swarf5d_cuttingMode ; seen
            - Manual stepdowns : tick ; - ; manualStepdowns ; placement inferred (help order; probably shown for a
              multi-depth cutting mode)
                - Number of Stepdowns : number box, icon only ; numberOfStepdowns ; placement inferred
            - Maximum Roughing Stepdown : number box, icon only ; maximumStepdown ; placement inferred
        - Multiple passes : tick ; off ; doMultiplePasses ; seen
            - Number of Stepovers : number box, icon only ; numberOfStepovers ; placement inferred
            - Maximum Stepover : number box, icon only ; maximumStepover ; placement inferred
        - Stock Thickness : number box, icon only ; 0mm ; stockHeight ; seen
        - Tool Offset : number box, icon only ; 0mm ; toolOffset ; seen
        - Minimize axial motion : tick ; off ; minimizeAxialMotion ; seen
        - Along stock : tick ; off ; alongStock ; seen
        - Pass Overlap : number box, icon only ; 0mm ; passOverlap ; seen
        - Sideways Tilt : number box, icon only ; - ; sidewaysTilt ; placement inferred (in the help between Pass
          Overlap and Fan Distance; not pictured)
        - Maximum Fan Distance : number box, icon only ; 50mm ; fanDistance ; seen
        - Maximum Segment Length : number box, icon only ; 5mm ; maximumSegmentLength ; seen
        - Maximum Tool Axis Sweep : number box, icon only ; 5deg ; maximumToolAxisSweep ; seen
        - Repeat finishing pass : tick ; off ; nullPass ; seen
            - Number of Stepovers (second instance in the help) : number box, icon only ; numberOfStepovers ;
              placement inferred
        - Both ways : tick ; off ; bothWays ; seen
        - Tangential Fragment Extension Distance : number box, icon only ; 0mm ; tangentialFragmentExtensionDistance ;
          seen
    - **Stock to Leave** ; **Feed Optimization** (tick: yes; collapsed). No Fillets, no Smoothing.
- **Linking** (tab 5)
    - **Linking** (tick: no): Retraction policy: Shortest Path ; Preserve rapid movement (High Feedrate inferred) ;
      Allow rapid retract on ; Safe Distance 2mm ; Maximum Stay-Down Distance 50mm ; seen
    - **Leads & Transitions** (tick: no)
        - Lead-in (entry) : tick ; on ; doLeadIn ; seen
            - Horizontal Lead-In Radius : number box, icon only ; 1mm ; entry_radius ; seen
            - Lead-In Sweep Angle : number box, icon only ; 90deg ; entry_sweep ; seen
            - Linear Lead-In Length : number box, icon only (distance) ; 0mm ; entry_distance ; seen
            - Perpendicular : tick (indented) ; off ; entry_perpendicular ; seen
        - Lead-out (exit) : tick ; on ; doLeadOut ; seen
            - Same as lead-in : tick (indented) ; on ; exit_sameAsEntry ; seen
                - Horizontal Lead-Out Radius ; Lead-Out Sweep Angle ; Linear Lead-Out Distance : number boxes ;
                  Perpendicular : tick ; exit_radius, exit_sweep, exit_distance, exit_perpendicular ; placement
                  inferred (shown when Same as lead-in is off)
        - Ramping Angle (deg) : number box, icon only (no "Ramping:" label) ; 2deg ; rampAngle ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; seen

### Multi-Axis Contour

- **Tool** (tab 1): S-Tool-3D, confirmed (ball).
- **Geometry** (tab 2)
    - **Contours** (tick: no; expanded): selection box "Sketch3" (blue bar) ; Reverse ; Tangent propagation on ;
      Propagate along Z on ; seen ; Chaining Tolerance (chainingTolerance) placement inferred
    - **Tool Orientation** ; **Model** (tick: yes; collapsed).
- **Heights** (tab 3)
    - **Heights** (tick: no): Clearance height: From Retract Height, 10mm ; Retract height: From Stock Top, 5mm ;
      seen. No Top or Bottom.
- **Passes** (tab 4)
    - **Multi-Axis Contour** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; 5x_tolerance ; seen
        - Cutting mode : list with icon, no label ; Trim impossible ; seen: Trim impossible ;
          multiAxisContour_cuttingMode ; seen
        - Compensation direction: : list ; Center ; seen: Center ; compensation ; seen
        - Axial Offset : number box, icon only ; 0mm ; axialOffset ; seen
        - Pass Overlap : number box, icon only ; 0mm ; passOverlap ; seen
        - Forward Tilt : number box, icon only ; 0deg ; forwardTilt ; seen
        - Sideways Tilt : number box, icon only ; 0deg ; sidewaysTilt ; seen
        - Minimum Tilt : number box, icon only ; 0deg ; minimumTilt ; seen
        - Maximum Tilt : number box, icon only ; 180deg ; maximumTilt ; seen
        - Maximum Fan Distance : number box, icon only ; 0mm ; fanDistance ; seen
        - Maximum Segment Length : number box, icon only ; 5mm ; maximumSegmentLength ; seen
        - Maximum Tool Axis Sweep : number box, icon only ; 5deg ; maximumToolAxisSweep ; seen
        - Repeat finishing pass : tick ; off ; nullPass ; seen
        - Both ways : tick ; off ; bothWays ; seen
        - Tangential Fragment Extension Distance : number box, icon only ; 0mm ; tangentialFragmentExtensionDistance ;
          seen
    - **Stock to Leave** ; **Feed Optimization** (tick: yes; collapsed).
- **Linking** (tab 5)
    - **Linking** (tick: no): Retraction policy: Shortest Path ; Preserve rapid movement (High Feedrate inferred) ;
      Safe Distance 2mm ; seen. No Allow rapid retract, no Stay-Down.
    - **Leads & Transitions** (tick: no): Lead in (entry): Horizontal Lead-In Radius 1mm (entry_radius) ; Lead out
      (exit): Horizontal Lead-Out Radius 1mm (exit_radius) ; Transition method: Smooth ; seen
    - **Entry Position(s)** (tick: yes; collapsed) ; seen

---

## Turning

### Turning Profile

- **Tool** (tab 1): S-Tool-Turn, confirmed: tool CNMT09T308 ; Coolant Flood ; Tool Clearance Angle Back 0deg ; Machine
  inside off ; Use tailstock off ; Go to home on ; Feed & Speed as shared ; Tool Orientation section (tick,
  collapsed).
- **Geometry** (tab 2): **Confinement** (tick: yes; collapsed: Frontside Stock Offset, Backside Stock Offset,
  inferred) ; **Model** (tick: yes; collapsed) ; **Rest Machining** (tick: yes; collapsed, note label inferred) ; seen
  (headers)
- **Radii** (tab 3): S-Radii-Turn, confirmed identical (four heights).
- **Passes** (tab 4)
    - **Turning Profile** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Pass Direction : number box, icon only (angle) ; - ; passAngle ; placement inferred (help puts it here; not
          pictured)
        - Allow grooving : tick ; on ; allowGrooving ; seen
        - Roughing passes : tick ; on ; doRoughingPasses ; seen
            - Maximum Roughing Stepdown : number box, icon only ; 1mm ; maximumStepdown ; seen
            - Roughing Overlap : number box, icon only ; 0.5mm ; roughingOverlap ; seen
        - Finishing passes : tick ; on ; doFinishingPasses ; seen
            - Number of Stepovers : number box, icon only (no unit) ; 1 ; numberOfStepovers ; seen
            - Maximum Stepover : number box, icon only ; 1mm ; maximumStepover ; seen
        - Compensation Type : list, no label ; In Computer ; In Computer, In Control, Wear, Inverse Wear ;
          compensationType ; seen
        - Repeat finishing pass : tick ; off ; nullPass ; seen
        - Direction: : list ; Front to Back ; seen: Front to Back ; direction ; seen
    - **Stock to Leave** ; **Smoothing** (tick: yes; collapsed): as S-Passes turning.
- **Linking** (tab 5)
    - **Linking** (tick: no)
        - Retract policy: : list ; Minimum Retraction ; Full Retraction, Minimum Retraction, Shortest Path (help) ;
          retractionPolicy ; seen
        - Safe Distance : number box, icon only ; 2mm ; safeDistance ; seen
    - **Leads & Transitions** (tick: no)
        - Lead mode: : list ; Fail ; seen: Fail ; leadMode ; seen
        - Lead-in (entry) : tick ; on ; doLeadIn ; seen
            - Linear Lead-In Angle : number box, icon only ; 45deg ; entry_angle ; seen
            - Linear Lead-In Length : number box, icon only (distance) ; 2mm ; entry_distance ; seen
            - Horizontal Lead-In Radius : number box, icon only ; 0mm ; entry_radius ; seen
            - Lead-In Extension : number box, icon only (distance) ; 0mm ; entry_extension ; seen
        - Lead-out (exit) : tick ; on ; doLeadOut ; seen
            - Same as lead-in : tick (indented) ; on ; exit_sameAsEntry ; seen
                - Linear Lead-Out Angle ; Linear Lead-Out Distance ; Horizontal Lead-Out Radius ; Lead-Out Extension :
                  number boxes, icon only ; exit_angle, exit_distance, exit_radius, exit_extension ; placement
                  inferred
        - Use fixed lead direction : tick ; off ; useFixedLeads ; seen

### Turning Profile Groove

- **Tool** (tab 1): S-Tool-Turn, confirmed: tool "turning grooving" ; Coolant Flood ; Machine inside off ; Use
  tailstock off ; Go to home on (no clearance angle) ; Feed & Speed as shared ; Tool Orientation (tick, collapsed).
- **Geometry** (tab 2): **Confinement**, **Model**, **Rest Machining** (tick: yes; collapsed), as Turning Profile ; seen
- **Radii** (tab 3): S-Radii-Turn, confirmed identical.
- **Passes** (tab 4)
    - **Turning Profile Groove** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Roughing passes : tick ; on ; doRoughingPasses ; seen
            - Maximum Grooving Stepover : number box, icon only ; 1mm ; maximumGrooveStepover ; seen
            - Backoff Distance : number box, icon only ; 1mm ; backoffDistance ; seen
        - Use pecking : tick ; off ; usePecking ; seen
            - Pecking Depth : number box, icon only ; - ; peck ; placement inferred
            - Pecking Retract : number box, icon only ; - ; peckRetract ; placement inferred
        - Finishing passes : tick ; on ; doFinishingPasses ; seen
            - Number of Stepovers : number box, icon only ; 1 ; numberOfStepovers ; seen
            - Maximum Stepover : number box, icon only ; 1mm ; maximumStepover ; seen
        - Compensation Type : list, no label ; In Computer ; In Computer, In Control, Wear, Inverse Wear ;
          compensationType ; seen
        - Repeat finishing pass : tick ; off ; nullPass ; seen
        - Direction: : list ; Front to Back ; direction ; seen
        - Up/Down Direction: : list ; Up and down ; seen: Up and down ; upDownDirection ; seen
    - **Stock to Leave** ; **Smoothing** (tick: yes; collapsed).
- **Linking** (tab 5)
    - **Linking** (tick: no): Retract policy: Minimum Retraction ; Safe Distance 2mm ; seen
    - **Leads & Transitions** (tick: no): same as Turning Profile but without Lead mode: Lead-in (entry) on → 45deg,
      2mm, 0mm, 0mm ; Lead-out (exit) on → Same as lead-in on ; Use fixed lead direction off ; seen

### Turning Face

- **Tool** (tab 1): S-Tool-Turn variant: tool CNMT09T308 ; Library... ; Coolant Flood ; Go to home on (no Machine
  inside, no Use tailstock) ; Feed & Speed as shared ; no Tool Orientation section ; seen
- **Geometry** (tab 2): **Confinement** (tick: yes; collapsed; Frontside Stock Offset only, inferred) ; **Model**
  (tick: yes; collapsed) ; seen
- **Radii** (tab 3): S-Radii-Turn, confirmed identical.
- **Passes** (tab 4)
    - **Turning Face** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Multiple passes : tick ; off ; doMultiplePasses ; seen
            - Number of Stepovers : number box, icon only ; numberOfStepovers ; placement inferred
            - Stepover : number box, icon only ; stepover ; placement inferred
            - Finishing passes : tick ; doFinishingPasses ; placement inferred (not pictured with Multiple passes off)
                - Stepover : number box, icon only ; finishingStepover ; placement inferred
                - Multiple Finishing Passes : tick ; doMultipleFinishingPasses ; placement inferred
                    - Number of Finishing Passes : number box, icon only ; numberOfFinishingStepovers ; placement
                      inferred
        - Compensation Type : list, no label ; In Computer ; In Computer, In Control, Wear, Inverse Wear ;
          compensationType ; seen
    - No other sections.
- **Linking** (tab 5)
    - **Linking** (tick: no): Retract policy: Full Retraction ; seen. No Safe Distance.
    - **Leads & Transitions** (tick: no)
        - Lead-in (entry) : tick ; on ; doLeadIn ; seen
            - Linear Lead-In Angle 45deg ; Linear Lead-In Length 2mm ; Horizontal Lead-In Radius 0mm : number boxes,
              icon only ; entry_angle, entry_distance, entry_radius ; seen
        - Lead-out (exit) : tick ; on ; doLeadOut ; seen
            - Same as lead-in : tick ; on ; exit_sameAsEntry ; seen
                - Linear Lead-Out Angle ; Linear Lead-Out Distance ; Horizontal Lead-Out Radius ; exit_angle,
                  exit_distance, exit_radius ; placement inferred

### Turning Single Groove

- **Tool** (tab 1): S-Tool-Turn: tool "turning grooving" ; Coolant Flood ; Machine inside off ; Use tailstock off ; Go
  to home on ; Feed & Speed as shared ; no Tool Orientation section ; seen
- **Geometry** (tab 2)
    - **Grooves** (tick: no; expanded)
        - groove selection box : selection box (pink bar = edges) ; "Edge<1>" ; - ; - ; seen
        - Side alignment: : list ; Middle ; seen: Middle ; sideAlignment ; seen
        - Tip alignment: : list ; Tip ; seen: Tip ; tipAlignment ; seen
- **Radii** (tab 3): S-Radii-Turn, confirmed identical.
- **Passes** (tab 4)
    - **Turning Single Groove** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Use pecking : tick ; off ; usePecking ; seen
            - Pecking Depth : number box, icon only ; peck ; placement inferred
            - Pecking Retract : number box, icon only ; peckRetract ; placement inferred
    - **Stock to Leave** (tick: yes; collapsed)
        - Radial Stock To Leave : number box, icon only ; turning_stockToLeave ; placement inferred (only this one on
          this form)
- **Linking** (tab 5)
    - **Linking** (tick: no): Retract policy: Full Retraction ; seen. Nothing else.

### Turning Chamfer

- **Tool** (tab 1): S-Tool-Turn: tool CNMT09T308 ; Coolant Flood ; Machine inside off ; Use tailstock off ; Go to home
  on ; Feed & Speed as shared ; **Tool Orientation** (tick, collapsed) ; seen
- **Geometry** (tab 2)
    - **Chamfers** (tick: no; expanded)
        - chamfer selection box : selection box (pink bar = edges) ; "Edge<1>" ; seen
        - Flip : button ; seen
- **Radii** (tab 3): S-Radii-Turn without Bottom (Clearance From Retract Height 10mm ; Retract From Stock Top 5mm ;
  Top From Stock Top 0mm) ; seen
- **Passes** (tab 4)
    - **Turning Chamfer** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Chamfer Width : number box, icon only ; 1mm ; chamferWidth ; seen
        - Chamfer Angle : number box, icon only ; 45deg ; chamferAngle ; seen
        - Chamfer Extension : number box, icon only (distance) ; 1mm ; chamferExtension ; seen
    - Radial Stock To Leave ; Axial Stock To Leave (turning_stockToLeave, turning_verticalStockToLeave) : in the help,
      but no Stock to Leave section in the picture ; placement inferred (probably a collapsed Stock to Leave section
      below)
- **Linking** (tab 5)
    - **Linking** (tick: no): Retract policy: Full Retraction ; seen

### Turning Part

- **Tool** (tab 1): S-Tool-Turn variant as Turning Face: tool "turning grooving" ; Coolant Flood ; Go to home on ;
  Feed & Speed as shared ; no Tool Orientation ; seen
- **Geometry** (tab 2): **Confinement** (tick: yes; collapsed; Backside Stock Offset only, inferred) ; **Model**
  (tick: yes; collapsed) ; seen
- **Radii** (tab 3): S-Radii-Turn, confirmed identical (four heights).
- **Passes** (tab 4)
    - **Turning Part** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Use pecking : tick ; off ; usePecking ; seen
            - Pecking Depth ; Pecking Retract : number boxes, icon only ; peck, peckRetract ; placement inferred
        - Transfer stock : tick ; off ; transferStock ; seen
        - Compensation Type : list, no label ; In Computer ; In Computer, In Control, Wear, Inverse Wear ;
          compensationType ; seen
- **Linking** (tab 5)
    - **Linking** (tick: no): Retract policy: Full Retraction ; seen

### Turning Thread

- **Tool** (tab 1): S-Tool-Turn: tool "turning threading" ; Coolant Flood ; Machine inside off ; Use tailstock off ;
  Go to home on ; Feed & Speed as shared ; no Tool Orientation ; seen
- **Geometry** (tab 2)
    - **Confinement** (has its own tick: yes; ticked, expanded)
        - Frontside Stock Offset : number box, icon only ; 0mm ; stockOffsetFront ; seen
        - Backside Stock Offset : number box, icon only ; 0mm ; stockOffsetBack ; seen
        - Apply back from front : tick ; off ; applyStockOffsetBackFromFront ; seen
    - **Threads** (tick: no; expanded)
        - thread selection box : selection box (pink bar) ; empty ; seen
- **Radii** (tab 3): S-Radii-Turn without Bottom (From Retract Height 10mm ; From Stock Top 5mm ; From Stock Top 0mm)
  ; seen
- **Passes** (tab 4)
    - **Turning Thread** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Thread Type: : list ; Right handed ; seen: Right handed ; threadingHand ; seen
        - Thread Depth : number box, icon only (distance) ; 1mm ; threadDepth ; seen
        - Number of Stepdowns : number box, icon only (no unit) ; 5 ; numberOfStepdowns ; seen
        - Thread Pitch : number box, icon only ; 2mm ; threadPitch ; seen
        - Do multiple threads : tick ; off ; doMultipleThreads ; seen
            - Number of Threads : number box (no icon in the help, so probably labeled) ; - ; numberOfThreads ;
              placement inferred
        - Infeed Mode: : list ; Constant Infeed ; seen: Constant Infeed ; infeedMode ; seen
        - Infeed Angle : number box, icon only ; 0deg ; infeedAngle ; seen
        - Fade thread end : tick ; on ; fadeThreadEnd ; seen
        - Spring pass : tick ; off ; nullPass (help label "Repeat finishing pass") ; seen
        - Use cycle : tick ; off ; useCycle ; seen
- **Linking** (tab 5)
    - **Linking** (tick: no): Retract policy: Full Retraction ; seen

### Turning Secondary Spindle Chuck / Return (help: Turning Stock Transfer; 3 tabs)

The 2018 R1 help names this form Turning Stock Transfer; its tabs are Geometry, Radii, Passes (no Tool, no Linking).

- **Geometry** (tab 1)
    - **Confinement** (tick: yes; collapsed)
        - Frontside Stock Offset : number box, icon only ; - ; stockOffsetFront ; placement inferred
    - **Model** (tick: yes; collapsed) ; seen (header)
- **Radii** (tab 2)
    - **Radii** (tick: no; expanded)
        - Clearance height: : list ; From Top ; list H as turning_clearanceHeightMode ; seen
        - Clearance height offset : number box, icon only ; 10mm ; clearanceHeightOffset ; seen
        - Top: : list ; From Model Top ; list H as turning_topMode ; seen
        - Top offset : number box, icon only ; 0mm ; topOffset ; seen
        - reference selection boxes (clearanceHeightRef, topRef) ; placement inferred
- **Passes** (tab 3)
    - **Turning Stock Transfer** (tick: no)
        - Tolerance : number box, icon only ; 0.01mm ; turning_tolerance ; seen
        - Stock in Chuck : number box, icon only (distance) ; 10mm ; chuckStock ; seen
        - Eject Stock : number box, icon only (distance) ; 0mm ; ejectStock ; seen

---

## Uncertain

1. Retract feedrate (tool_feedRetract), every 3D/multi-axis Tool tab (e.g. PMPStrategyAdaptive3D_1.png, Feed & Speed,
   between Plunge feedrate and Feed per revolution): in the help, but no picture shows it. It may be missing from the
   form or only shown in some cases.
2. Silhouette Aperture (silhouetteAperture), Machining Boundary on every 3D Geometry tab: never pictured, even with
   Silhouette selected (PMPStrategyContour3D_2.png). Placement and what reveals it unknown.
3. Tool Containment values: only "Tool Outside Boundary" and "Tool Center on Boundary" pictured; "Tool Inside
   Boundary" is inferred from the help wording.
4. Stock Contours tick: PMPStrategyAdaptive3D_2.png shows the header with no tick (expanded);
   PMPStrategyPocket3D_2.png shows a tick (off, collapsed).
5. Rest Material Source values: picture shows "From Job Stock" (PMPStrategyAdaptive3D_2.png), which the help list does
   not name; the help names From Operation(s), From Previous Operation(s), From Tool, plus a rest material file. Exact
   full list and which fields each value shows are inferred.
6. Rest material adjustment: only "Ignore cusps" known; the other value(s) unknown.
7. Tool Orientation section contents (all forms): collapsed on every picture; help gives list values Use WCS / Use
   Point & Plane / Use Coordinate System plus Reverse Z-axis; the owner's version shows "Use Origin & Orientation"
   with two selection boxes.
8. Corner Deviation vs Minimum Cutting Radius, PMPStrategyPocket3D_4.png and PMPStrategyHorizontal_4.png, rows 2 and 3
   of the main section: both icons look nearly the same; matched by help order (0.95mm = Corner Deviation, 0mm =
   Minimum Cutting Radius).
9. Minimum Fragment Length / Fragment Extension Distance on Pocket3D, Contour3D, Parallel, Scallop, Pencil, Radial,
   Spiral, Project, Morph (Passes main section, end): never pictured; what reveals them unknown.
10. Inside/Outside on Scallop, Pencil, Radial, Spiral (PMPStrategyScallop_4.png etc., bottom of main section):
    pictured as a list (Don't Care, Outside -> In seen), but the help names a tick "Link from inside to outside"
    (linkInsideOutside). Other list values (probably an inside-to-outside value) unknown.
11. Up/down milling: only Don't Care pictured; help names Don't Care and Down Milling; a third value is likely but not
    seen. Up/Down Shallow Angle placement (under the list) inferred.
12. Direction list values on finishing forms (Both Ways pictured): help text mentions One Way, Other Way, Both Ways;
    whether Climb/Conventional also appear is unknown.
13. Transition method: pictured "Smooth"; help lists Curve and Straight line; CAM_OPTIONS lists No contact, Straight
    line, Smooth. Full list on the owner's version not confirmed.
14. Area Smoothing (areaSmoothing), PMPStrategyScallop_2.png, Machining Boundary under "Machine areas using
    boundaries": not pictured although the tick is on.
15. Morph, PMPStrategyMorph_4.png, rows 3 and 4 (1mm with a stepover icon, "0" with a number-of-stepovers icon):
    matched as Maximum Stepover and Number of Offset Stepovers; the "0" could instead be Number of Stepovers. The help
    gives Maximum Stepover a different icon than the one pictured.
16. Chaining Tolerance (chainingTolerance) on Project, Morph, Flow, Swarf, Multi-Axis Contour Geometry tabs: never
    pictured; placed in the selection section, inferred.
17. Flow mode (flowMode), PMPStrategyFlow_4.png, between Tolerance and Cutting mode: not pictured; values unknown.
    Flow Pass Direction (passAngle) also not pictured.
18. Use Multi-Axis section contents (PMPStrategyFlow_4.png, collapsed): tilt / fan / segment / sweep fields inferred
    from the help order.
19. Swarf Geometry (PMPStrategySwarf_2.png): Chaining Tolerance and "Synchronization points:" list not pictured;
    probably shown for other Machining geometry values. Machining geometry values other than "Surface driven
    (Automatic)" unknown.
20. Swarf Passes (PMPStrategySwarf_4.png): Manual stepdowns / Number of Stepdowns / Maximum Roughing Stepdown not
    pictured (probably tied to a Cutting mode value); Sideways Tilt not pictured between Pass Overlap (0mm) and
    Maximum Fan Distance (50mm); the second Number of Stepovers in the help (between Repeat finishing pass and Both
    ways) placed under Repeat finishing pass, inferred.
21. Cutting mode values (Flow "Turn when impossible", Swarf "Single Pass", Multi-Axis Contour "Trim impossible") and
    Compensation direction (only "Center" seen): full lists unknown.
22. Turning Profile Pass Direction (passAngle), PMPStrategyTurningProfile_4.png, between Tolerance and Allow grooving:
    not pictured.
23. Turning Profile / Profile Groove Compensation Type list: pictured at section level after the finishing fields;
    whether it is nested under Finishing passes is not clear from the picture.
24. Turning Face Passes (PMPStrategyTurningFace_4.png): Finishing passes, its Stepover, Multiple Finishing Passes and
    Number of Finishing Passes are not pictured; nesting under Multiple passes is inferred.
25. Turning Chamfer (PMPStrategyTurningChamfer_4.png): help lists Radial and Axial Stock To Leave, but the picture
    shows no Stock to Leave section.
26. Turning Feed & Speed: Surface speed and the three per-revolution feedrates are not pictured; inferred to replace
    the spindle speed / mm/min boxes when their ticks are set (or to appear beside them).
27. Turning Tool Orientation section content (toolOrientation angle) and Confinement content on Profile, Profile
    Groove, Face, Part, Stock Transfer: collapsed in the pictures; Face = front offset only, Part = back offset only,
    Stock Transfer = front offset only, per the help lists.
28. Turning lists with only one value seen: Lead mode (Fail), Direction (Front to Back), Up/Down Direction (Up and
    down), Side alignment (Middle), Tip alignment (Tip), Thread Type (Right handed), Infeed Mode (Constant Infeed),
    Morph mode (Simple), Isometric direction (Along U).
29. Turning Thread "Spring pass" (PMPStrategyTurningThread_4.png, after Fade thread end): matched to help's "Repeat
    finishing pass" (nullPass) by position; label differs.
30. Number of Threads (numberOfThreads), Turning Thread: control kind (labeled box vs icon box) unknown; not pictured.
31. Inside-turning note label on the Radii tab (Profile, Profile Groove, Groove, Chamfer, Thread): in the help, not
    pictured; when it shows is unknown.
32. Form name: the task names "Turning Secondary Spindle Chuck / Return"; the 2018 R1 help only has "Turning Stock
    Transfer" (3 tabs). The owner's 2018 R3 may split or rename it.
