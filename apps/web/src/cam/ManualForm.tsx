// The form of a manual NC step: one command for the program, between the operations.

import { MANUAL_COMMANDS, manualLines, type ManualOperation } from '@jarvis/core/cam';
import { useJobs, type Editing } from './camJobs';
import { Form, Section } from './camForm';
import { NumberField, SelectField, TextField } from './fields';

const LABELS: Record<typeof MANUAL_COMMANDS[number], string> = {
    comment: 'Comment', stop: 'Stop', 'optional stop': 'Optional stop', dwell: 'Dwell', 'pass through': 'Pass through',
};
const NOTES: Record<typeof MANUAL_COMMANDS[number], string> = {
    comment: 'A comment line in the program.',
    stop: 'The program waits (M0) until it is resumed at the machine. The spindle keeps running: stop it by hand if needed.',
    'optional stop': 'An M1 line: the control stops there only when its optional stop is switched on.',
    dwell: 'The machine waits for the time given (G4).',
    'pass through': 'The line goes into the program exactly as typed. It is not checked.',
};

export function ManualForm({ editing }: { editing: Editing }) {
    const op = editing.operation as ManualOperation;
    const m = op.manual;
    const put = (change: Partial<typeof m>) => useJobs.setState({ editing: { ...editing, operation: { ...op, manual: { ...m, ...change } } } });
    let lines: string[] = [];
    let error = '';
    try {
        lines = manualLines(op);
    } catch (e) {
        error = e instanceof Error ? e.message.replace(/^.*?: /, '') : String(e);
    }
    return (
        <Form name={editing.operationName} kind="Manual NC">
            <Section title="Manual NC">
                <SelectField label="Command" value={m.command} options={MANUAL_COMMANDS.map((c) => [c, LABELS[c]])} onChange={(v) => put({ command: v as typeof m.command })} />
                {m.command === 'dwell'
                    ? <NumberField label="Time" unit="s" value={m.seconds} onChange={(seconds) => put({ seconds })} />
                    : <TextField label={m.command === 'pass through' ? 'Line' : m.command === 'comment' ? 'Comment' : 'Message (optional)'} value={m.text} onChange={(text) => put({ text })} />}
                <p className="tb-note">{NOTES[m.command]}</p>
                {error ? <p className="cam-error">{error[0].toUpperCase()}{error.slice(1)}</p> : <p className="tb-note">In the program: {lines.join(' / ')}</p>}
            </Section>
        </Form>
    );
}
