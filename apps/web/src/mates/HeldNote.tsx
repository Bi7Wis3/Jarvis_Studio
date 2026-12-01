// Says in the Move and Rotate forms which mates hold the component and are suppressed when it is moved.

import { useStudio } from '../state';
import { holdingMatesOf } from './mateAnalysis';

export function HeldNote({ partId }: { partId: string }) {
    const history = useStudio((s) => s.history);
    const held = history ? holdingMatesOf(history.parts, history.assembly, partId) : [];
    if (!held.length) {
        return null;
    }
    return (
        <div className="tb-note" role="status">
            Mates hold this component in place. Moving or turning it suppresses them: {held.map((m) => m.name ?? m.id).join(', ')}.
            Unsuppress them in the Mates folder to put it back.
        </div>
    );
}
