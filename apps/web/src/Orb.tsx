import { useEffect, useId, useRef, useState } from 'react';
import { level } from './audio';
import { useCadDisplay } from './kernelActivity';
import { useStudio } from './state';
import './kernelActivity.css';
import './orbBusy.css';

/** Steps of a build shown as separate segments of the outer ring; longer histories fill it as one arc. */
const MAX_SEGMENTS = 48;
const MAX_PIPS = 6;
/** Blades of the reactor ring and sparks round the core, both shown while a request is being worked on. */
const BLADES = 10;
const SPARKS = 3;

/** Whole seconds since the running request was sent, or null when none is running. */
function useElapsed(): number | null {
    const at = useStudio((s) => s.activity.find((a) => a.state === 'running')?.at ?? null);
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (at === null) {
            return;
        }
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [at]);
    return at === null ? null : Math.max(0, Math.floor((now - at) / 1000));
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * The assistant's presence: rings that idle and pulse with the voice. While a request runs, ripples leave a beating
 * core and sparks orbit it (thinking), or a reactor ring of blades turns (working, with a tool). The CAD kernel's
 * work shows on the outside: a ring that fills step by step, the tick ring chasing while it builds, a sweep while it
 * meshes, slow dots for jobs waiting, a flash when a result lands and a red pulse when a build fails.
 */
export function Orb() {
    const status = useStudio((s) => s.status);
    const speaking = useStudio((s) => s.speaking);
    const detail = useStudio((s) => s.detail);
    const connected = useStudio((s) => s.connected);
    const cad = useCadDisplay();
    const elapsed = useElapsed();
    const ref = useRef<HTMLDivElement>(null);
    const id = useId().replace(/:/g, '');

    useEffect(() => {
        let frame = 0;
        let smooth = 0;
        const tick = () => {
            smooth += (level() - smooth) * 0.25;
            ref.current?.style.setProperty('--level', smooth.toFixed(3));
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, []);

    const state = !connected ? 'offline' : speaking ? 'speaking' : status;
    const assistant = { offline: 'Offline', idle: 'Online', thinking: 'Thinking', working: 'Working', speaking: 'Speaking' }[state];
    const look = connected ? cad.look : 'idle';
    // Kept while Jarvis speaks, so the animation does not stop for every sentence said mid-request.
    const busy = connected && (status === 'thinking' || status === 'working') ? `busy busy-${status}` : '';
    const label = look === 'idle' || !cad.caption ? assistant
        : state === 'idle' ? cad.caption : `${assistant} · ${cad.caption.toLowerCase()}`;
    const caption = busy && elapsed !== null ? `${label} ${clock(elapsed)}` : label;
    const line = look !== 'idle' ? cad.line : busy && status === 'working' ? detail?.replace(/_/g, ' ') : undefined;
    const steps = cad.steps;
    const segmented = !!steps && steps.count <= MAX_SEGMENTS;
    // In step units (pathLength = count): the gap between segments, and the dash pattern of the segmented ring.
    const count = steps?.count ?? 1;
    const gap = segmented ? Math.min(0.3, 6 / count) : 0;
    const pips = Math.min(cad.queued, MAX_PIPS);
    return (
        <div
            ref={ref}
            className={`orb ${state} ${busy} cad-${look}`}
            aria-label={`Jarvis is ${label.toLowerCase()}${line ? `: ${line}` : ''}`}
        >
            <span className="sweep" aria-hidden="true" />
            <svg viewBox="0 0 200 200" aria-hidden="true">
                <defs>
                    <mask id={`${id}-seg`} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200">
                        <circle cx="100" cy="100" r="86" fill="none" stroke="#fff" strokeWidth="8" pathLength={count}
                            strokeDasharray={gap ? `${1 - gap} ${gap}` : undefined} strokeDashoffset={-gap / 2} />
                    </mask>
                    <mask id={`${id}-chase`} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200">
                        <circle className="chase-window" cx="100" cy="100" r="78" fill="none" stroke="#fff" strokeWidth="12"
                            strokeDasharray="70 420" />
                    </mask>
                </defs>
                <circle className="halo" cx="100" cy="100" r="92" />
                <g className="cad-ring" transform="rotate(-90 100 100)" mask={`url(#${id}-seg)`}>
                    <circle className="cad-track" cx="100" cy="100" r="86" />
                    {steps && (
                        <>
                            <circle className="cad-fill" cx="100" cy="100" r="86" pathLength={count}
                                style={{ strokeDasharray: `${steps.done} ${count + 1}` }} />
                            {steps.done < count && (
                                <circle className="cad-now" cx="100" cy="100" r="86" pathLength={count}
                                    strokeDasharray={`1 ${count + 1}`} strokeDashoffset={-steps.done} />
                            )}
                        </>
                    )}
                </g>
                <g className="tick-ring">
                    <circle className="ring ticks" cx="100" cy="100" r="78" />
                    <circle className="ring ticks-lit" cx="100" cy="100" r="78" mask={`url(#${id}-chase)`} />
                </g>
                <circle className="ring arc-a" cx="100" cy="100" r="66" />
                <circle className="ring arc-b" cx="100" cy="100" r="56" />
                <circle className="core" cx="100" cy="100" r="24" />
                <g className="busy-ripples">
                    {[0, 1, 2].map((i) => (
                        <circle key={i} cx="100" cy="100" r="50" style={{ animationDelay: `${i * -0.7}s` }} />
                    ))}
                </g>
                <g className="busy-reactor">
                    <circle cx="100" cy="100" r="40" pathLength={BLADES} strokeDasharray="0.68 0.32" />
                </g>
                <g className="busy-sparks">
                    {Array.from({ length: SPARKS }, (_, i) => (
                        <circle key={i} cx="100" cy={100 - 34 - i * 6} r={3.2 - i * 0.5}
                            style={{ animationDuration: `${1.3 + i * 0.6}s`, animationDelay: `${i * -0.45}s` }} />
                    ))}
                </g>
                <circle className="busy-heart" cx="100" cy="100" r="9" />
                {pips > 0 && (
                    <g className="pips">
                        {Array.from({ length: pips }, (_, i) => (
                            <circle key={i} cx={100 + 97 * Math.sin((i * 16 * Math.PI) / 180)} cy={100 - 97 * Math.cos((i * 16 * Math.PI) / 180)} r="2.4" />
                        ))}
                    </g>
                )}
            </svg>
            <span className="name">J.A.R.V.I.S.</span>
            <span className="caption">{caption}</span>
            {line && <span className="cad-line" title={line}>{line}</span>}
        </div>
    );
}
