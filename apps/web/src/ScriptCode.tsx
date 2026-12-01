// The code of a body Jarvis wrote as a script, shown and editable in its form.

import { createElement, type ReactNode } from 'react';

export function ScriptCode({ code, set }: { code: string; set: (code: string) => void }): ReactNode {
    return createElement('details', { className: 'tb-script' },
        createElement('summary', null, 'Code'),
        createElement('p', { className: 'tb-note' },
            'This body is written as code. Change the dimensions above, or the code here; ask Jarvis to rebuild it '
            + 'from sketches and features to edit it step by step.'),
        createElement('textarea', {
            value: code,
            spellCheck: false,
            rows: 14,
            onChange: (e: { target: { value: string } }) => set(e.target.value),
        }));
}
