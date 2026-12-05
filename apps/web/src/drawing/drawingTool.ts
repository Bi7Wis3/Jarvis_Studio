// The drawing tool in use: its options (set in its left-panel form) and what has been picked on the sheet so far.

import { create } from 'zustand';
import type {
    DetailStyle, DimRef, DisplayStyle, DrawingOrientation, GtolSymbol, HatchPattern, MaterialCondition, P2, SheetSizeId,
    SurfaceFinishSymbol,
} from '@jarvis/core/drawing';

export interface DrawingToolOptions {
    // New drawing, Standard 3 view, Model view
    name: string;
    source: string;
    size: SheetSizeId;
    portrait: boolean;
    customWidth: number;
    customHeight: number;
    projection: 'first' | 'third';
    views: 'standard3' | 'standard3iso' | 'front' | 'none';
    style: DisplayStyle;
    centerMarks: boolean;
    autoScale: boolean;
    scale: [number, number];
    orientation: DrawingOrientation;
    // Section view
    sectionLine: 'horizontal' | 'vertical' | 'auxiliary';
    partial: boolean;
    slice: boolean;
    depthOn: boolean;
    depth: number;
    hatchPattern: HatchPattern;
    hatchScale: number;
    hatchAngle: number;
    emphasize: boolean;
    // Detail view
    detailStyle: DetailStyle;
    detailOutline: 'full' | 'none';
    detailFactor: number;
    // Note
    noteText: string;
    noteLeader: boolean;
    noteBorder: 'none' | 'box' | 'circle';
    noteHeight: number;
    // Geometric tolerance
    gtolSymbol: GtolSymbol;
    gtolDiameter: boolean;
    gtolTolerance: string;
    gtolMaterial: MaterialCondition;
    gtolDatums: string;
    gtolLeader: boolean;
    // Datum feature
    datumLabel: string;
    datumFilled: boolean;
    // Surface finish
    finishSymbol: SurfaceFinishSymbol;
    finishRoughness: string;
    finishMethod: string;
    finishLay: 'none' | '=' | '⊥' | 'X' | 'M' | 'C' | 'R' | 'P';
    finishAllAround: boolean;
    finishLeader: boolean;
    // Center mark
    markExtended: boolean;
}

export const DEFAULT_TOOL_OPTIONS: DrawingToolOptions = {
    name: '',
    source: '',
    size: 'A3',
    portrait: false,
    customWidth: 420,
    customHeight: 297,
    projection: 'first',
    views: 'standard3iso',
    style: 'hiddenRemoved',
    centerMarks: true,
    autoScale: true,
    scale: [1, 1],
    orientation: 'front',
    sectionLine: 'horizontal',
    partial: false,
    slice: false,
    depthOn: false,
    depth: 10,
    hatchPattern: 'ansi31',
    hatchScale: 1,
    hatchAngle: 0,
    emphasize: false,
    detailStyle: 'perStandard',
    detailOutline: 'full',
    detailFactor: 2,
    noteText: 'Note',
    noteLeader: false,
    noteBorder: 'none',
    noteHeight: 3.5,
    gtolSymbol: 'position',
    gtolDiameter: true,
    gtolTolerance: '0.1',
    gtolMaterial: 'none',
    gtolDatums: 'A',
    gtolLeader: true,
    datumLabel: 'A',
    datumFilled: true,
    finishSymbol: 'required',
    finishRoughness: 'Ra 1.6',
    finishMethod: '',
    finishLay: 'none',
    finishAllAround: false,
    finishLeader: false,
    markExtended: true,
};

export interface DrawingPicks {
    /** The view the tool works on (parent of a new derived view, view of an annotation). */
    view: string | null;
    /** Points clicked in that view, in its coordinates (cutting line ends, detail circle centre). */
    points: P2[];
    /** Model entities picked for a dimension or centerline. */
    refs: DimRef[];
    /** Where a leader or datum attaches (view coordinates when `view` is set, else sheet coordinates). */
    attach: P2 | null;
}

const NO_PICKS: DrawingPicks = { view: null, points: [], refs: [], attach: null };

export const useDrawingTool = create<{ options: DrawingToolOptions; picks: DrawingPicks }>(() => ({
    options: { ...DEFAULT_TOOL_OPTIONS },
    picks: { ...NO_PICKS },
}));

export function setToolOptions(change: Partial<DrawingToolOptions>): void {
    useDrawingTool.setState((s) => ({ options: { ...s.options, ...change } }));
}

export function setPicks(change: Partial<DrawingPicks>): void {
    useDrawingTool.setState((s) => ({ picks: { ...s.picks, ...change } }));
}

export function clearPicks(): void {
    useDrawingTool.setState({ picks: { ...NO_PICKS } });
}
