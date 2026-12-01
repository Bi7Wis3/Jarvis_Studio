// What Jarvis says the moment a request arrives, before the model has answered, so the user knows it was received.
// Canned on purpose: a model at high effort can think for minutes before its first words.

const OPENINGS = ['Got it, sir.', 'Very good, sir.', 'Understood, sir.', 'Right away, sir.'];

export function acknowledgement(turn: number, images: number, queued: boolean): string {
    const opening = OPENINGS[(turn - 1) % OPENINGS.length];
    const seen = images === 0 ? '' : images === 1 ? ' I have your picture.' : ` I have your ${images} pictures.`;
    const next = queued ? 'I will take that up when I have finished the current task.' : 'One moment while I think it over.';
    return `${opening}${seen} ${next}`;
}
