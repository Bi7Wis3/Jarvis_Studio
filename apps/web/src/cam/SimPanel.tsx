// The left panel in simulation mode: the player, what is shown, the readouts, the operations and the checks.

import { useMemo, useState, type ReactNode } from 'react';
import { TurnSimulation, type Collision } from '@jarvis/core/cam';
import { NumberField, SelectField } from './fields';
import {
    canCompare, comparison, jumpToMove, pause, play, seek, setColour, setSpeed, setTolerance, setToolpathShown, setToolShown, simActions, SPEEDS, step,
    stepOperation, toEnd, toStart, useSim, type AnySimulation, type StockColour, type ToolpathShown, type ToolShown,
} from './simState';
import { COMPARE_COLOURS, OPERATION_COLOURS } from './SimView';
import './cam.css';
import './sim.css';

const mm = (v: number, places = 4) => Number.isFinite(v) ? Number(v.toFixed(places)).toString() : '-';

/** Seconds as m:ss or h:mm:ss, with tenths below a minute. */
export function clock(seconds: number): string {
    const s = Math.max(0, seconds);
    if (s < 60) {
        return `${s.toFixed(1)} s`;
    }
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rest = Math.floor(s % 60).toString().padStart(2, '0');
    return h ? `${h}:${m.toString().padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

const distance = (v: number) => v >= 1000 ? `${mm(v / 1000, 3)} m` : `${mm(v, 1)} mm`;

function Section({ title, children }: { title: string; children?: ReactNode }) {
    const [open, setOpen] = useState(true);
    return (
        <section className="cam-section">
            <div className="cam-sec-head">
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{title}<i>{open ? '▴' : '▾'}</i></button>
            </div>
            {open && <fieldset>{children}</fieldset>}
        </section>
    );
}

const ICONS: Record<string, ReactNode> = {
    start: <><path d="M2.5 2.5v9" /><path d="M8 2.5 3.5 7 8 11.5zM12.5 2.5 8 7l4.5 4.5z" /></>,
    backOp: <path d="M7 2.5 2.5 7 7 11.5zM11.5 2.5 7 7l4.5 4.5z" />,
    back: <path d="M9.5 2.5 4 7l5.5 4.5z" />,
    play: <path d="M4 2.5 11.5 7 4 11.5z" />,
    pause: <path d="M4 2.5h2v9H4zM8 2.5h2v9H8z" />,
    forward: <path d="M4.5 2.5 10 7l-5.5 4.5z" />,
    forwardOp: <path d="M2.5 2.5 7 7l-4.5 4.5zM7 2.5l4.5 4.5L7 11.5z" />,
    end: <><path d="M1.5 2.5 6 7l-4.5 4.5zM6 2.5l4.5 4.5L6 11.5z" /><path d="M11.5 2.5v9" /></>,
};

function PlayerButton({ icon, title, onClick, disabled }: { icon: string; title: string; onClick: () => void; disabled?: boolean }) {
    return (
        <button type="button" className="sim-button" title={title} aria-label={title} onClick={onClick} disabled={disabled}>
            <svg viewBox="0 0 14 14" width="14" height="14" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round">{ICONS[icon]}</svg>
        </button>
    );
}

/** Cutting and rapid distance done before each timeline move. */
function useDistances(sim: AnySimulation | null) {
    return useMemo(() => {
        if (!sim) {
            return null;
        }
        const n = sim.moves.length;
        const cut = new Float64Array(n + 1);
        const rapid = new Float64Array(n + 1);
        sim.moves.forEach((m, i) => {
            const len = m.entry || m.kind === 'dwell' ? 0 : m.length;
            cut[i + 1] = cut[i] + (m.kind === 'rapid' ? 0 : len);
            rapid[i + 1] = rapid[i] + (m.kind === 'rapid' ? len : 0);
        });
        return { cut, rapid };
    }, [sim]);
}

/** Simulation mode's form for the left panel. Reads and drives the simulation store. */
const CLASH: Record<Collision['kind'], string> = {
    'rapid into stock': 'Rapid into the stock', 'deeper than the flutes': 'Deeper than the flutes',
    'shaft into stock': 'Shaft into the stock', 'holder into stock': 'Holder into the stock',
};

export function SimPanel() {
    const { sim, error, jobName, position, playing, speed, colour, tool, toolpath, model, turnProfile, tolerance } = useSim();
    const comparable = canCompare({ model, turnProfile });
    const done = useDistances(sim);

    const head = (
        <>
            <div className="cam-pm-head"><b>Simulation</b><span>{jobName}</span></div>
            <div className="cam-ok-row">
                <button type="button" className="cam-cancel" title="Close the simulation" aria-label="Close the simulation" onClick={simActions.close}>✕</button>
            </div>
        </>
    );
    if (!sim || !done) {
        return (
            <div className="cam-form sim-panel">
                {head}
                <p className="cam-error">{error ?? 'There is nothing to simulate.'}</p>
            </div>
        );
    }

    const n = sim.moves.length;
    const total = sim.totalTime;
    const { index, fraction } = sim.position;
    const move = sim.currentMove();
    const opIndex = sim.operationAt(index);
    const op = opIndex >= 0 ? sim.operations[opIndex] : null;
    const at = sim.toolPosition();
    const part = (arr: Float64Array) => index >= n ? arr[n] : arr[index] + (arr[index + 1] - arr[index]) * fraction;
    const feed = !move ? '-' : move.kind === 'dwell' ? 'Dwell' : move.rapid ? `Rapid (taken as ${mm(sim.rapidRate, 0)} mm/min)` : `${mm(move.feed ?? 0, 1)} mm/min`;
    const compared = comparable ? comparison() : null;
    const collisions = sim.collisions;
    const atEnd = index >= n;
    // Turning: X is a radius, Z along the spindle; there is no Y.
    const lathe = sim instanceof TurnSimulation;
    const where = (x: number, y: number) => lathe ? `X ${mm(x, 3)} Z ${mm(y, 3)}` : `X ${mm(x, 3)} Y ${mm(y, 3)}`;

    return (
        <div className="cam-form sim-panel">
            {head}
            <div className="cam-form-body">
                <div className="sim-player">
                    <PlayerButton icon="start" title="To the start" onClick={toStart} disabled={!n} />
                    <PlayerButton icon="backOp" title="Back one operation" onClick={() => stepOperation(-1)} disabled={!n} />
                    <PlayerButton icon="back" title="Back one move" onClick={() => step(-1)} disabled={!n} />
                    {playing
                        ? <PlayerButton icon="pause" title="Pause" onClick={pause} />
                        : <PlayerButton icon="play" title="Play" onClick={play} disabled={!n} />}
                    <PlayerButton icon="forward" title="Forward one move" onClick={() => step(1)} disabled={!n || atEnd} />
                    <PlayerButton icon="forwardOp" title="Forward one operation" onClick={() => stepOperation(1)} disabled={!n || atEnd} />
                    <PlayerButton icon="end" title="To the end" onClick={toEnd} disabled={!n || atEnd} />
                </div>
                <input className="sim-timeline" type="range" min={0} max={total || 0} step="any" value={Math.min(position, total)}
                    aria-label="Time line" disabled={!n} onPointerDown={pause} onChange={(e) => seek(Number(e.target.value))} />
                <div className="sim-times"><span>{clock(position)}</span><span>{clock(total)}</span></div>
                <SelectField label="Speed" value={String(speed)} onChange={(v) => setSpeed(Number(v))}
                    options={SPEEDS.map((s) => [String(s), `${s}x`])} />

                <Section title="Display">
                    <SelectField label="Stock colour" value={colour} onChange={(v) => setColour(v as StockColour)}
                        options={[['plain', 'One colour'], ['operation', 'By operation'], ...(comparable ? [['compare', 'Compared with the part']] as [string, string][] : [])]} />
                    {colour === 'compare' && (
                        <div className="sim-legend">
                            <span><i style={{ background: COMPARE_COLOURS.toSize }} />To size</span>
                            <span><i style={{ background: COMPARE_COLOURS.rest }} />Material left</span>
                            <span><i style={{ background: COMPARE_COLOURS.gouge }} />Gouge</span>
                        </div>
                    )}
                    <SelectField label="Tool" value={tool} onChange={(v) => setToolShown(v as ToolShown)}
                        options={[['see-through', 'See-through'], ['solid', 'Solid'], ['hidden', 'Hidden']]} />
                    <SelectField label="Toolpath" value={toolpath} onChange={(v) => setToolpathShown(v as ToolpathShown)}
                        options={[['whole', 'Whole'], ['done', 'Up to the tool'], ['none', 'Hidden']]} />
                </Section>

                <Section title="Readouts">
                    <dl className="sim-readouts">
                        <dt>{lathe ? 'X (radius)' : 'X'}</dt><dd>{at ? mm(at[0]) : '-'} mm</dd>
                        {!lathe && <><dt>Y</dt><dd>{at ? mm(at[1]) : '-'} mm</dd></>}
                        <dt>Z</dt><dd>{at ? mm(at[2]) : '-'} mm</dd>
                        <dt>Feedrate</dt><dd>{feed}</dd>
                        <dt>Spindle speed</dt><dd>{op?.rpm ? `${mm(op.rpm, 0)} rpm` : '-'}</dd>
                        <dt>Operation</dt><dd>{op ? `${opIndex + 1} of ${sim.operations.length}: ${op.name}` : '-'}</dd>
                        <dt>Move</dt><dd>{move ? `${Math.min(index + 1, n)} of ${n} (${move.moveIndex + 1} in this operation)` : '-'}</dd>
                        <dt>Time</dt><dd>{clock(position)} of {clock(total)}</dd>
                        <dt>Cutting distance</dt><dd>{distance(part(done.cut))} of {distance(sim.totals.cuttingDistance)}</dd>
                        <dt>Rapid distance</dt><dd>{distance(part(done.rapid))} of {distance(sim.totals.rapidDistance)}</dd>
                    </dl>
                    <p className="cam-note">{lathe ? 'Lathe coordinates: Z from the part\'s front face, X a radius from the spindle centre line.' : 'Machining coordinates.'} Rapid time is taken at {mm(sim.rapidRate, 0)} mm/min; the machine's own rapid rate may differ.</p>
                </Section>

                <Section title="Operations">
                    {sim.operations.map((o, k) => (
                        <button key={o.id} type="button" className={`sim-row${k === opIndex ? ' on' : ''}`} disabled={o.endMove <= o.firstMove}
                            title="Go to the start of this operation" onClick={() => jumpToMove(o.firstMove)}>
                            {colour === 'operation' && <i className="sim-swatch" style={{ background: OPERATION_COLOURS[k % OPERATION_COLOURS.length] }} />}
                            <span>{o.name}</span>
                            <em>{o.error ?? `${clock(o.time)}, ${distance(o.cuttingDistance)} cutting`}</em>
                        </button>
                    ))}
                    <p className="cam-note">In all: {clock(sim.totals.time)}: {clock(sim.totals.cuttingTime)} cutting, {clock(sim.totals.rapidTime)} rapid
                        {sim.totals.dwellTime > 0 ? `, ${clock(sim.totals.dwellTime)} dwell` : ''}.</p>
                </Section>

                <Section title="Checks">
                    {collisions.length === 0
                        ? <p className="cam-note">{lathe ? 'No rapid into the stock and no holder in the stock' : 'No rapid into the stock, no cut deeper than the flutes and no shaft or holder in the stock'} {atEnd ? 'in the program' : 'so far'}.</p>
                        : collisions.slice(0, 300).map((c) => (
                            <button key={`${c.kind}:${c.move}`} type="button" className="sim-row sim-clash" title="Go to this move" onClick={() => jumpToMove(c.move)}>
                                <span>{CLASH[c.kind]}</span>
                                <em>{sim.operations[c.operation]?.name}, move {c.move + 1}: {mm(c.depth, 3)} mm at {lathe ? where(c.at[0], c.at[2]) : where(c.at[0], c.at[1])}</em>
                            </button>
                        ))}
                    {collisions.length > 300 && <p className="cam-note">And {collisions.length - 300} more.</p>}
                    {sim.collisionsCapped && <p className="cam-note">Only the first {collisions.length} are kept.</p>}
                    {!atEnd && <p className="cam-note">Checks cover the program up to the furthest point played; go to the end to check all of it.</p>}
                    {lathe
                        ? <p className="cam-note">The insert cuts with its nose radius and its two edges; the holder (or boring bar, or grooving blade) is checked against the bar from the library's holder sizes and does not cut. Thread passes are not cut into the bar: a thread is a helix, which the turned bar cannot show. The chuck and the tailstock are not known.</p>
                        : <p className="cam-note">The shaft is checked where it is thicker than the cutter, and the holder when the tool has one in the library, against the stock every few cells of travel. The part's fixture and clamps are not known.</p>}
                    {compared ? (
                        <>
                            <dl className="sim-readouts">
                                <dt>Gouges</dt><dd>{compared.gougeCells ? `${compared.gougeCells} ${lathe ? 'slices' : 'cells'}` : 'None'}</dd>
                                {compared.deepest && <><dt>Deepest gouge</dt><dd>{mm(compared.deepest.depth, 4)} mm at {where(compared.deepest.x, compared.deepest.y)}</dd></>}
                                <dt>Material left</dt><dd>{mm(compared.restVolume, 3)} mm³</dd>
                            </dl>
                            <NumberField label="Tolerance" unit="mm" value={tolerance} onChange={setTolerance} />
                        </>
                    ) : (
                        <p className="cam-note">Comparing the stock with the part needs the part's mesh, which is not loaded.</p>
                    )}
                    {lathe
                        ? <p className="cam-note">The bar is modelled as rings in slices {mm(sim.cellSize, 4)} mm long, each cut exactly at its middle, so shapes along Z are accurate to about a slice and radii to far less. Only the part's length is compared; the facing stock in front and the bar in the chuck are not.</p>
                        : <p className="cam-note">The stock is modelled on a grid of {mm(sim.cellSize, 4)} mm cells, so shapes and checks are accurate to about that size.</p>}
                </Section>
            </div>
        </div>
    );
}
