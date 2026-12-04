// Forms of the display analyses (analysisView.tsx): Draft analysis, Thickness analysis and Curvature (colours or zebra
// stripes), for the part being edited. Each draws as its values change and stays on when the form closes; its
// toolbar button, clicked again, turns it off.

import { useEffect, useState } from 'react';
import { DRAFT_COLORS, DRAFT_LABELS, THICKNESS_COLORS, rainbow } from './analysis';
import { analysisOff, useAnalysis, type AnalysisKind } from './analysisView';
import { measureMesh } from './evaluateToolDefs';
import { analyseFace } from './measure';
import { meshByKey } from './meshes';
import type { P3 } from './picking';
import { useStudio } from './state';
import type { ToolDef, Values } from './toolDefs';

const css = (rgb: number[]) => `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`;
const group = (n: number, d = 1) => Number(n.toFixed(d)).toLocaleString('en-GB').replace(/,/g, ' ');

function Swatch({ rgb }: { rgb: number[] }) {
    return <span className="an-swatch" style={{ background: css(rgb) }} />;
}

function NeedsPart() {
    const editing = useStudio((s) => s.workspace === 'part' && !!s.activePart);
    return editing ? null : <p className="tb-note">Open a part to analyse it: the analysis is drawn on the part being edited.</p>;
}

/** Starts this analysis while its form is open (and keeps it on after). */
function useStart(kind: AnalysisKind, patch: () => Partial<ReturnType<typeof useAnalysis.getState>>, key: string): void {
    useEffect(() => {
        useAnalysis.setState({ kind, ...patch() });
    }, [key]);
}

const toggle = (kind: AnalysisKind): Pick<ToolDef, 'instant' | 'popupIf' | 'active'> => ({
    instant: () => analysisOff(),
    popupIf: () => useAnalysis.getState().kind !== kind,
    active: () => useAnalysis.getState().kind === kind,
});

// ---- Draft --------------------------------------------------------------------------------------------------------

const PULLS: Record<string, P3> = { top: [0, 1, 0], front: [0, 0, 1], right: [1, 0, 0] };

/** The normal of the first flat face picked on the part, in its own frame. */
async function pickedNormal(): Promise<P3 | null> {
    const s = useStudio.getState();
    const pick = s.picked.find((p) => p.kind === 'face');
    const key = pick && s.meshes.keys[pick.partId];
    const kernel = key ? await meshByKey(key) : null;
    if (!pick || !kernel) {
        return null;
    }
    const face = analyseFace(measureMesh(kernel), pick.index);
    return face.planar ? face.normal : null;
}

function DraftPanel({ values }: { values: Values }) {
    const picked = useStudio((s) => s.picked);
    const [face, setFace] = useState<P3 | null>(null);
    useEffect(() => {
        let live = true;
        if (values.pull === 'face') {
            void pickedNormal().then((n) => live && n && setFace(n));
        }
        return () => {
            live = false;
        };
    }, [values.pull, picked]);
    const base = values.pull === 'face' ? face : PULLS[String(values.pull)] ?? PULLS.top;
    const pull = base && (values.reverse === true ? base.map((v) => -v) as P3 : base);
    const angle = Math.max(0, Number(values.angle) || 0);
    useStart('draft', () => (pull ? { draft: { pull, angle, classify: values.classify !== false, steep: values.steep === true } } : {}),
        JSON.stringify([pull, angle, values.classify, values.steep]));
    const report = useAnalysis((s) => s.report.draft);
    return (
        <div className="ev">
            <NeedsPart />
            {values.pull === 'face' && !face && <p className="tb-note">Pick a flat face for the direction of pull.</p>}
            {values.classify !== false ? (
                <dl className="ev-list an-legend">
                    {(report ?? []).map((r) => (
                        <div key={r.kind}>
                            <dt><Swatch rgb={DRAFT_COLORS[r.kind]} />{DRAFT_LABELS[r.kind]}</dt>
                            <dd>{r.faces} face{r.faces === 1 ? '' : 's'}, {group(r.area)} mm²</dd>
                        </div>
                    ))}
                </dl>
            ) : (
                <p className="tb-note">
                    <Swatch rgb={[0.9, 0.25, 0.15]} /> −{angle}° and less, <Swatch rgb={[0.9, 0.8, 0.2]} /> 0°, <Swatch rgb={[0.2, 0.75, 0.3]} /> +{angle}° and more.
                </p>
            )}
        </div>
    );
}

export const draftAnalysisTool: ToolDef = {
    id: 'draft-analysis',
    label: 'Draft analysis',
    icon: 'draft-analysis',
    hint: 'colour the faces by their draft against the direction of pull',
    noApply: true,
    panel: true,
    keepOnSelect: true,
    width: 320,
    ...toggle('draft'),
    fields: () => [
        { key: 'pull', label: 'Direction of pull', kind: 'select', section: 'Analysis parameters', options: [
            { value: 'top', label: 'Normal to the Top plane (Y)' }, { value: 'front', label: 'Normal to the Front plane (Z)' },
            { value: 'right', label: 'Normal to the Right plane (X)' }, { value: 'face', label: 'Normal to a picked flat face' },
        ] },
        { key: 'reverse', label: 'Reverse direction', kind: 'check', section: 'Analysis parameters' },
        { key: 'angle', label: 'Draft angle', kind: 'number', unit: '°', step: 0.5, min: 0, max: 89, section: 'Analysis parameters' },
        { key: 'classify', label: 'Face classification', kind: 'check', section: 'Analysis parameters' },
        { key: 'steep', label: 'Find steep faces', kind: 'check', section: 'Analysis parameters', show: (v) => v.classify !== false },
    ],
    defaults: () => ({ pull: 'top', reverse: false, angle: String(useAnalysis.getState().draft.angle), classify: true, steep: false }),
    top: (api) => <DraftPanel values={api.values} />,
};

// ---- Thickness ----------------------------------------------------------------------------------------------------

function ThicknessPanel({ values }: { values: Values }) {
    const target = Math.max(0.01, Number(values.target) || 1);
    const thin = values.mode !== 'thick';
    useStart('thickness', () => ({ thickness: { target, thin } }), JSON.stringify([target, thin]));
    const report = useAnalysis((s) => s.report.thickness);
    return (
        <div className="ev">
            <NeedsPart />
            {report && (
                <>
                    <dl className="ev-list an-legend">
                        {report.ranges.map((r, i) => (
                            <div key={i}>
                                <dt><Swatch rgb={THICKNESS_COLORS[i]} />{group(r.from, 2)} to {group(r.to, 2)} mm</dt>
                                <dd>{r.faces} face{r.faces === 1 ? '' : 's'}, {group(r.area)} mm²</dd>
                            </div>
                        ))}
                    </dl>
                    <p className="tb-note ev-small">
                        Thinnest wall {group(report.min, 2)} mm, thickest {group(report.max, 2)} mm. Each face counts in its most
                        critical range; grey is {thin ? 'at or over' : 'at or under'} the target. Read from the tessellated surface.
                    </p>
                </>
            )}
        </div>
    );
}

export const thicknessAnalysisTool: ToolDef = {
    id: 'thickness-analysis',
    label: 'Thickness analysis',
    icon: 'thickness-analysis',
    hint: 'colour the walls thinner (or thicker) than a target thickness',
    noApply: true,
    panel: true,
    width: 320,
    ...toggle('thickness'),
    fields: () => [
        { key: 'target', label: 'Target thickness', kind: 'number', unit: 'mm', step: 0.1, min: 0.01, section: 'Analysis parameters' },
        { key: 'mode', label: 'Show', kind: 'select', section: 'Analysis parameters', options: [
            { value: 'thin', label: 'Thin regions' }, { value: 'thick', label: 'Thick regions' },
        ] },
    ],
    defaults: () => ({ target: String(useAnalysis.getState().thickness.target), mode: useAnalysis.getState().thickness.thin ? 'thin' : 'thick' }),
    top: (api) => <ThicknessPanel values={api.values} />,
};

// ---- Curvature and zebra stripes ------------------------------------------------------------------------------------

function CurvaturePanel({ values }: { values: Values }) {
    const zebra = values.mode === 'zebra';
    const stripes = Math.min(60, Math.max(2, Math.round(Number(values.stripes) || 12)));
    useEffect(() => {
        useAnalysis.setState({ kind: zebra ? 'zebra' : 'curvature', zebra: { stripes, direction: values.direction === 'vertical' ? 'vertical' : 'horizontal' } });
    }, [zebra, stripes, values.direction]);
    const report = useAnalysis((s) => s.report.curvature);
    return (
        <div className="ev">
            <NeedsPart />
            {!zebra && report && (
                <p className="tb-note">
                    <Swatch rgb={rainbow(0)} /> flat <Swatch rgb={rainbow(0.5)} /> <Swatch rgb={rainbow(1)} /> tightest:{' '}
                    {Number.isFinite(report.minRadius) ? `radius ${group(report.minRadius, 2)} mm` : 'all flat'} (≈, from the tessellation).
                </p>
            )}
            {zebra && <p className="tb-note">Stripes that run on smoothly across an edge show a tangent and curvature continuous join; a kink or step shows a break.</p>}
        </div>
    );
}

export const curvatureTool: ToolDef = {
    id: 'curvature',
    label: 'Curvature',
    icon: 'curvature',
    hint: 'colour the faces by curvature, or show zebra stripes',
    noApply: true,
    panel: true,
    width: 320,
    instant: () => analysisOff(),
    popupIf: () => !['curvature', 'zebra'].includes(useAnalysis.getState().kind ?? ''),
    active: () => ['curvature', 'zebra'].includes(useAnalysis.getState().kind ?? ''),
    fields: () => [
        { key: 'mode', label: 'Show', kind: 'select', options: [{ value: 'curvature', label: 'Curvature colours' }, { value: 'zebra', label: 'Zebra stripes' }] },
        { key: 'stripes', label: 'Number of stripes', kind: 'number', step: 1, min: 2, max: 60, show: (v) => v.mode === 'zebra' },
        { key: 'direction', label: 'Stripes', kind: 'select', show: (v) => v.mode === 'zebra', options: [
            { value: 'horizontal', label: 'Horizontal' }, { value: 'vertical', label: 'Vertical' },
        ] },
    ],
    defaults: () => ({ mode: 'curvature', stripes: String(useAnalysis.getState().zebra.stripes), direction: useAnalysis.getState().zebra.direction }),
    top: (api) => <CurvaturePanel values={api.values} />,
};

export const analysisTools: ToolDef[] = [draftAnalysisTool, thicknessAnalysisTool, curvatureTool];
