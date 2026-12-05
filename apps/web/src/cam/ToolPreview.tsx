// The tool drawn from its own numbers (outline.ts), redrawn as values change; the dimension in hand is marked.
// The wheel zooms about the pointer, dragging pans, a double-click shows the whole tool again.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isTurning, millOutline, num, str, turnOutline, type CamTool, type Point, type ToolHolder, holderProfile } from '@jarvis/core/cam';

/** A half profile mirrored about the axis, as SVG points with height going up. */
const mirrored = (half: Point[]): string =>
    [...half, ...[...half].reverse().map(([r, h]) => [-r, h] as Point)].map(([x, y]) => `${x},${-y}`).join(' ');

const points = (p: Point[]): string => p.map(([x, y]) => `${x},${y}`).join(' ');

type Box = [number, number, number, number];

/** An SVG whose view can be zoomed and panned. The view is kept as fractions of the box, so it follows a tool being edited. */
function PanZoom({ box, label, children }: { box: Box; label: string; children: ReactNode }) {
    const ref = useRef<SVGSVGElement>(null);
    const [view, setView] = useState({ k: 1, fx: 0, fy: 0 });
    const [bx, by, bw, bh] = box;
    const shown: Box = [bx + view.fx * bw, by + view.fy * bh, bw / view.k, bh / view.k];
    const latest = useRef({ box, view });
    latest.current = { box, view };
    const drag = useRef<{ x: number; y: number } | null>(null);
    useEffect(() => {
        const svg = ref.current;
        if (!svg) {
            return;
        }
        // Not passive: the page must not scroll while the preview zooms.
        const wheel = (event: WheelEvent) => {
            const ctm = svg.getScreenCTM();
            if (!ctm) {
                return;
            }
            event.preventDefault();
            const { box: [x0, y0, w0, h0], view: v } = latest.current;
            const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
            const k = Math.min(400, Math.max(0.2, v.k * Math.exp(-event.deltaY * 0.0015)));
            const ratio = v.k / k;
            const x = at.x - (at.x - (x0 + v.fx * w0)) * ratio;
            const y = at.y - (at.y - (y0 + v.fy * h0)) * ratio;
            setView({ k, fx: (x - x0) / w0, fy: (y - y0) / h0 });
        };
        svg.addEventListener('wheel', wheel, { passive: false });
        return () => svg.removeEventListener('wheel', wheel);
    }, []);
    return (
        <svg ref={ref} className="cam-preview" viewBox={shown.join(' ')} role="img" aria-label={label}
            onPointerDown={(e) => {
                drag.current = { x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
                const from = drag.current;
                const ctm = ref.current?.getScreenCTM();
                if (!from || !ctm) {
                    return;
                }
                const dx = (e.clientX - from.x) / ctm.a;
                const dy = (e.clientY - from.y) / ctm.d;
                drag.current = { x: e.clientX, y: e.clientY };
                setView((v) => ({ ...v, fx: v.fx - dx / bw, fy: v.fy - dy / bh }));
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            onDoubleClick={() => setView({ k: 1, fx: 0, fy: 0 })}>
            <title>Scroll to zoom, drag to pan, double-click to fit</title>
            {children}
        </svg>
    );
}

/** Lengths measured from the tip, and diameters. */
const LENGTHS = new Set(['flute-length', 'shoulder-length', 'body-length']);

export function ToolPreview({ tool, highlight }: { tool: CamTool; highlight?: string | null }) {
    if (isTurning(tool.type)) {
        const o = turnOutline(tool)!;
        const angle = num(tool.turningSetup, 'tool-angle');
        const all = [...o.insert, ...o.holder];
        // A square view around the tip, so turning the tool keeps it in sight.
        const reach = Math.max(...all.map((p) => Math.hypot(p[0], p[1])), 1) * 1.08;
        const box: Box = angle % 360 === 0
            ? (() => {
                const xs = all.map((p) => p[0]);
                const ys = all.map((p) => p[1]);
                const pad = Math.max(Math.max(...ys) - Math.min(...ys), 1) * 0.06;
                return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + pad * 2, Math.max(...ys) - Math.min(...ys) + pad * 2] as Box;
            })()
            : [-reach, -reach, reach * 2, reach * 2];
        return (
            <PanZoom box={box} label="Tool preview">
                <g transform={`rotate(${angle})`}>
                    <polygon className="cam-shank" points={points(o.holder)} />
                    <polygon className={`cam-insert${highlight ? ' hot' : ''}`} points={points(o.insert)} />
                    {!str(tool.insert, 'shape').startsWith('groove') && (
                        <circle className="cam-hole" cx={o.insert.reduce((s, p) => s + p[0], 0) / o.insert.length}
                            cy={o.insert.reduce((s, p) => s + p[1], 0) / o.insert.length} r={num(tool.insert, 'diameter') * 0.16} />
                    )}
                </g>
                {/* The tool tip: a dot of fixed size on screen, whatever the size of the tool or the zoom. */}
                <line className="cam-tip" x1={0} y1={0} x2={0} y2={0} />
            </PanZoom>
        );
    }
    const o = millOutline(tool);
    const radius = Math.max(o.radius, 0.5);
    const height = Math.max(o.height, 1);
    const pad = height * 0.05;
    const mark = highlight && LENGTHS.has(highlight) ? num(tool.body, highlight) : null;
    const wide = highlight === 'diameter' ? num(tool.body, 'diameter') / 2
        : highlight === 'shaft-diameter' ? num(tool.body, 'shaft-diameter') / 2 : null;
    return (
        <PanZoom box={[-radius - pad, -height - pad, (radius + pad) * 2, height + pad * 2]} label="Tool preview">
            {o.holder.length > 0 && <polygon className="cam-holder" points={mirrored(o.holder)} />}
            <polygon className="cam-shaft" points={mirrored(o.shaft)} />
            <polygon className="cam-cutter" points={mirrored(o.cutter)} />
            <line className="cam-axis" x1={0} x2={0} y1={pad} y2={-height - pad} />
            {mark !== null && [0, mark].map((h) => <line key={h} className="cam-mark" x1={-radius - pad} x2={radius + pad} y1={-h} y2={-h} />)}
            {wide !== null && [-wide, wide].map((x) => <line key={x} className="cam-mark" x1={x} x2={x} y1={pad} y2={-height - pad} />)}
        </PanZoom>
    );
}

export function HolderPreview({ holder }: { holder: ToolHolder }) {
    const p = holderProfile(holder, 0);
    const radius = Math.max(...p.map((q) => q[0]), 1);
    const height = Math.max(...p.map((q) => q[1]), 1);
    const pad = Math.max(radius, height) * 0.08;
    return (
        <PanZoom box={[-radius - pad, -height - pad, (radius + pad) * 2, height + pad * 2]} label="Holder preview">
            <polygon className="cam-holder" points={mirrored(p)} />
        </PanZoom>
    );
}
