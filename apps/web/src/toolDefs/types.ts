// The shapes of tool definitions: fields and values, the context a form gets, the toolbar groups.

import type { ReactNode } from 'react';
import type { Feature, Part, Project, Shape } from '@jarvis/core';
import type { ToolCall } from '../preview';
import type { SketchTool } from '../sketcher';
import type { PickEntity, PickItem } from '../pickField';

export type Values = Record<string, string | boolean | string[] | PickItem[]>;
export type Result = { text: string; isError: boolean };

export interface Field {
    key: string;
    label: string;
    kind: 'number' | 'text' | 'select' | 'check' | 'multi' | 'color' | 'vec' | 'range' | 'pick';
    unit?: string;
    step?: number;
    min?: number;
    max?: number;
    options?: { value: string; label: string }[];
    /** vec fields: axis labels, stored as key0, key1, key2. */
    axes?: [string, string, string];
    show?: (v: Values) => boolean;
    /** Property manager: consecutive fields with the same section share a titled, collapsible block. */
    section?: string;
    /** pick fields (selection boxes): what a click in the view adds, and whether the box takes more than one. */
    entities?: PickEntity[];
    multi?: boolean;
    /** pick fields: only flat faces. */
    flat?: boolean;
    /** pick fields: what to click, for the empty box ("a vertex or a round edge"); else made from the entities. */
    pickWhat?: string;
    /** pick fields: a list of points on the part, each the spot clicked (`centre`: a hole's centre); see PickBox. */
    spot?: 'point' | 'centre';
    /** pick fields: why a picked item is refused, or null to take it. */
    accept?: (item: PickItem) => string | null;
    /** vec fields: once focused, a click on the part sets the value (pickField.ts). */
    pickable?: boolean;
}

export interface Ctx {
    /** The part the tools act on: the active part in the part workspace, the selection in the assembly. */
    part: Part | null;
    project: Project | null;
    /** A history item being edited: a feature, or the part's base body (feature null). */
    edit: { partId: string; feature: Feature | null } | null;
}

/** Lets a popup body change its values or run a tool call right away (nudges, presets). */
export interface PopupApi {
    values: Values;
    set: (patch: Values) => void;
    run: (call: () => Promise<Result>, close?: boolean) => void;
}

export interface UiSettings {
    grid: boolean;
    edges: boolean;
    /** Perspective in the view that is open: the sketch being drawn, else the 3D view. */
    perspective: boolean;
    showOthers: boolean;
    sketchTool: SketchTool | null;
}

export interface ToolDef {
    id: string;
    label: string;
    icon: string;
    /** Short hint added to the tooltip. */
    hint?: string;
    shortcut?: string;
    needsPart?: boolean;
    /** The open form is kept when another component is selected: it picks across components. */
    keepOnSelect?: boolean;
    /** Present but not usable yet; the text is the tooltip. */
    soon?: string;
    /** Why the tool cannot be used just now (greyed, the text in its tooltip), or null. */
    unavailable?: (ctx: Ctx) => string | null;
    /** Runs on click without a popup. */
    instant?: (ctx: Ctx) => void;
    /** For instant tools: open the popup instead when this holds. */
    popupIf?: (ctx: Ctx) => boolean;
    /** Toggle state for instant tools. */
    active?: (ctx: Ctx, settings: UiSettings) => boolean;
    fields?: (ctx: Ctx) => Field[];
    defaults?: (ctx: Ctx) => Values;
    onChange?: (key: string, v: Values, ctx: Ctx) => Values | void;
    apply?: (v: Values, ctx: Ctx) => Promise<Result>;
    applyLabel?: string;
    danger?: boolean;
    /** Keep the popup open after a successful apply and show the server's answer. */
    keepOpen?: boolean;
    /** Extra popup content above (top) or below the fields. */
    top?: (api: PopupApi, ctx: Ctx) => ReactNode;
    extra?: (api: PopupApi, ctx: Ctx) => ReactNode;
    /** Popups without an Apply button (they act immediately). */
    noApply?: boolean;
    width?: number;
    /** Feature op this tool creates and can edit. */
    op?: Feature['op'];
    /** Shape kinds this tool creates and can edit as a base body. */
    shapes?: Shape['kind'][];
    /** Opens in the property manager (left panel) in the part workspace even without `op` or `shapes`. */
    panel?: boolean;
    /** Picks sketch regions: of the sketch being edited, or of the sketch step in the `sketch` value. */
    regionPick?: 'sketcher' | 'step';
    /**
     * Live preview while the form is open: apply runs with its tool calls captured, not sent (see toolForm.tsx).
     * Only for tools whose apply makes its model-editing call synchronously and does nothing else before it.
     */
    preview?: boolean;
    /**
     * Live preview for a tool whose apply does more than one model call (the sketch finish panel): the calls to
     * preview for these values, made without side effects. Used instead of capturing apply.
     */
    previewCalls?: (v: Values, ctx: Ctx) => ToolCall[];
}

export interface ToolGroup {
    id: string;
    label: string;
    icon: string;
    tools: ToolDef[];
    /** Lower collapses into a menu first when the toolbar runs out of room; undefined never collapses. */
    collapse?: number;
    /** A shorter name for the collapsed menu's button, where the label is long. */
    short?: string;
}
