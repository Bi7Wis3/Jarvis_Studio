// Stopping a build that is no longer wanted. A build runs synchronously in the worker, so the worker cannot be told
// by message: the kernel writes the job's id into a shared cell, and the build looks at it before every step. The
// steps built so far stay in the prefix cache, so the same history started again goes on from where it stopped.

/** Thrown inside the worker by a build whose job was asked to stop. */
export class CadCancelled extends Error {
    constructor() {
        super('the build was stopped: its result was no longer wanted');
        this.name = 'CadCancelled';
    }
}

/** The id of the job asked to stop, shared between the kernel and its worker (0: none; job ids start at 1). */
export class CancelFlag {
    private readonly cell: Int32Array;

    constructor(readonly buffer: SharedArrayBuffer = new SharedArrayBuffer(4)) {
        this.cell = new Int32Array(buffer);
    }

    ask(id: number): void {
        Atomics.store(this.cell, 0, id);
    }

    asked(id: number): boolean {
        return Atomics.load(this.cell, 0) === id;
    }
}
