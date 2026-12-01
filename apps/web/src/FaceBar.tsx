// The small toolbar beside a face or edge clicked in the assembly (SolidWorks: the context toolbar): Lay flat for a
// flat face, and Mate, which starts with what is picked.

import { useEffect } from 'react';
import { Icon } from './icons';
import { layFlat } from './layFlat';
import { useAssemblyPicks } from './mates/assemblyPicks';
import { openMateForm } from './mates/MateForm';
import { usePropertyManager } from './PropertyManager';
import { useStudio } from './state';
import './faceBar.css';

export function FaceBar() {
    const bar = useAssemblyPicks((s) => s.bar);
    const shown = useStudio((s) => !!bar && s.workspace === 'assembly' && s.mode === 'select' && s.picked.some((p) =>
        p.partId === bar.entity.partId && p.kind === bar.entity.kind && p.index === bar.entity.index));
    const formOpen = usePropertyManager((s) => s.open);
    // It goes when the view is used again.
    useEffect(() => {
        if (!bar) {
            return;
        }
        const away = (e: Event) => {
            if (!(e.target instanceof Element && e.target.closest('.face-bar'))) {
                useAssemblyPicks.setState({ bar: null });
            }
        };
        window.addEventListener('pointerdown', away, true);
        window.addEventListener('wheel', away, true);
        return () => {
            window.removeEventListener('pointerdown', away, true);
            window.removeEventListener('wheel', away, true);
        };
    }, [bar]);
    if (!bar || !shown || formOpen) {
        return null;
    }
    const close = () => useAssemblyPicks.setState({ bar: null });
    return (
        <div className="face-bar" role="toolbar" aria-label="Picked entity" style={{ left: bar.x + 14, top: bar.y - 40 }}>
            {bar.flat && (
                <button type="button" title="Turns the component so this face rests on the ground"
                    onClick={() => { close(); layFlat(bar.entity.partId, bar.flat!.point, bar.flat!.normal); }}>
                    Lay flat
                </button>
            )}
            <button type="button" title="Mate what is picked (click a face or edge on another component to pick both)" onClick={() => { close(); openMateForm(); }}>
                <Icon name="mate" size={14} /> Mate
            </button>
        </div>
    );
}
