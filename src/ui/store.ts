import { cloneOperation, MAX_QUBITS, type Operation } from '../core/domain.ts';
import { gatesMap } from '../core/gates.ts';
import type { ProgramDocument } from '../io/program.ts';

export interface ProgramState {
    qubits: number;
    operations: Operation[];
}

export type StoreListener = (state: ProgramState) => void;

const cloneState = (state: ProgramState): ProgramState => ({
    qubits: state.qubits,
    operations: state.operations.map(cloneOperation),
});

/** Highest qubit index referenced by operations + 1, or 0 for an empty program. */
export const requiredQubits = (operations: readonly Operation[]): number => {
    let max = -1;
    for (const operation of operations) {
        for (const qi of operation.qi) {
            if (Number.isInteger(qi)) {
                max = Math.max(max, qi);
            }
        }
    }
    return max + 1;
};

const assertQubitCount = (qubits: number): void => {
    if (!Number.isInteger(qubits) || qubits < 1 || qubits > MAX_QUBITS) {
        throw new Error(`Qubit count must be an integer from 1 to ${MAX_QUBITS}`);
    }
};

const assertOperations = (operations: Operation[]): void => {
    if (requiredQubits(operations) > MAX_QUBITS) {
        throw new Error(`Cannot use more than ${MAX_QUBITS} qubits`);
    }
};

/**
 * Immutable-ish program store with snapshot undo/redo.
 * State objects are never mutated in place; listeners receive the new state.
 */
export class ProgramStore {
    private state: ProgramState = { qubits: 2, operations: [] };
    private undoStack: ProgramState[] = [];
    private redoStack: ProgramState[] = [];
    private readonly listeners = new Set<StoreListener>();

    constructor(private readonly maxHistory: number = 100) { }

    getState(): ProgramState {
        return this.state;
    }

    get canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    get canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    subscribe(listener: StoreListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    loadProgram(document: ProgramDocument, resetHistory: boolean = false): void {
        assertQubitCount(document.qubits);
        const operations = document.operations.map(cloneOperation);
        assertOperations(operations);
        const next: ProgramState = { qubits: document.qubits, operations };
        if (resetHistory) {
            this.undoStack = [];
            this.redoStack = [];
            this.state = next;
            this.emit();
            return;
        }
        this.commit(next);
    }

    addOperation(index: number, operation: Operation): void {
        const operations = [...this.state.operations];
        if (index < 0 || index > operations.length) {
            throw new Error(`Invalid operation index: ${index}`);
        }
        operations.splice(index, 0, cloneOperation(operation));
        assertOperations(operations);
        const qubits = Math.max(this.state.qubits, requiredQubits(operations));
        this.commit({ qubits, operations });
    }

    updateOperation(index: number, operation: Operation): void {
        if (index < 0 || index >= this.state.operations.length) {
            throw new Error(`Invalid operation index: ${index}`);
        }
        const operations = [...this.state.operations];
        operations[index] = cloneOperation(operation);
        assertOperations(operations);
        const qubits = Math.max(this.state.qubits, requiredQubits(operations));
        assertQubitCount(qubits);
        this.commit({ qubits, operations });
    }

    removeOperation(index: number): void {
        if (index < 0 || index >= this.state.operations.length) {
            throw new Error(`Invalid operation index: ${index}`);
        }
        const operations = [...this.state.operations];
        operations.splice(index, 1);
        this.commit({ qubits: this.state.qubits, operations });
    }

    moveOperation(from: number, to: number): void {
        const length = this.state.operations.length;
        if (from < 0 || from >= length || to < 0 || to >= length) {
            throw new Error(`Invalid move: ${from} -> ${to}`);
        }
        if (from === to) {
            return;
        }
        const operations = [...this.state.operations];
        const [operation] = operations.splice(from, 1);
        operations.splice(to, 0, operation);
        this.commit({ qubits: this.state.qubits, operations });
    }

    /** Move an operation to a new position and replace its qubit/gate data in a single undo step. */
    relocateOperation(from: number, to: number, operation: Operation): void {
        const length = this.state.operations.length;
        if (from < 0 || from >= length || to < 0 || to >= length) {
            throw new Error(`Invalid move: ${from} -> ${to}`);
        }
        const existing = this.state.operations[from];
        const next = cloneOperation(operation);
        if (
            from === to
            && existing.gn === next.gn
            && existing.text === next.text
            && existing.qi.length === next.qi.length
            && existing.qi.every((value, index) => value === next.qi[index])
        ) {
            return;
        }
        const operations = [...this.state.operations];
        operations.splice(from, 1);
        operations.splice(to, 0, next);
        assertOperations(operations);
        const qubits = Math.max(this.state.qubits, requiredQubits(operations));
        assertQubitCount(qubits);
        this.commit({ qubits, operations });
    }

    /** Append the reversed program (self-inverse circuit shortcut from the legacy app); comments are not copied. */
    complement(): void {
        const reversed = [...this.state.operations]
            .reverse()
            .filter((operation) => !gatesMap.get(operation.gn)?.comment)
            .map(cloneOperation);
        this.commit({ qubits: this.state.qubits, operations: [...this.state.operations, ...reversed] });
    }

    clear(): void {
        this.commit({ qubits: this.state.qubits, operations: [] });
    }

    setQubits(qubits: number): void {
        assertQubitCount(qubits);
        const needed = requiredQubits(this.state.operations);
        if (needed > qubits) {
            throw new Error(`Qubit ${qubits} and above are in use by operations`);
        }
        this.commit({ qubits, operations: this.state.operations });
    }

    addQubit(): void {
        this.setQubits(this.state.qubits + 1);
    }

    removeLastQubit(): void {
        if (this.state.qubits <= 1) {
            throw new Error('At least one qubit is required');
        }
        const last = this.state.qubits - 1;
        const used = this.state.operations.some((operation) => operation.qi.includes(last));
        if (used) {
            throw new Error(`Qubit ${last} is in use; delete its operations first`);
        }
        this.commit({ qubits: last, operations: this.state.operations });
    }

    /**
     * Reorder qubits: move the qubit at `from` to row `to`, shifting the qubits in between,
     * and remap every operation's qubit indexes accordingly in one undo step.
     */
    moveQubit(from: number, to: number): void {
        const { qubits, operations } = this.state;
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= qubits || to >= qubits) {
            throw new Error(`Invalid qubit move: ${from} -> ${to}`);
        }
        if (from === to) {
            return;
        }
        const remap = (qubit: number): number => {
            if (qubit === from) {
                return to;
            }
            if (from < to) {
                return qubit > from && qubit <= to ? qubit - 1 : qubit;
            }
            return qubit >= to && qubit < from ? qubit + 1 : qubit;
        };
        const nextOperations = operations.map((operation) => {
            const next = cloneOperation(operation);
            next.qi = operation.qi.map(remap);
            return next;
        });
        this.commit({ qubits, operations: nextOperations });
    }

    /**
     * Remove the qubit at `index`, dropping operations that use it and shifting higher qubit
     * indexes down by one. Returns the number of removed operations (in one undo step).
     */
    removeQubitAt(index: number): number {
        const { qubits, operations } = this.state;
        if (qubits <= 1) {
            throw new Error('At least one qubit is required');
        }
        if (!Number.isInteger(index) || index < 0 || index >= qubits) {
            throw new Error(`Invalid qubit index: ${index}`);
        }
        const removed = operations.filter((operation) => operation.qi.includes(index)).length;
        const nextOperations = operations
            .filter((operation) => !operation.qi.includes(index))
            .map((operation) => {
                const next = cloneOperation(operation);
                next.qi = operation.qi.map((qubit) => (qubit > index ? qubit - 1 : qubit));
                return next;
            });
        this.commit({ qubits: qubits - 1, operations: nextOperations });
        return removed;
    }

    undo(): void {
        const previous = this.undoStack.pop();
        if (!previous) {
            return;
        }
        this.redoStack.push(cloneState(this.state));
        this.state = previous;
        this.emit();
    }

    redo(): void {
        const next = this.redoStack.pop();
        if (!next) {
            return;
        }
        this.undoStack.push(cloneState(this.state));
        this.state = next;
        this.emit();
    }

    private commit(next: ProgramState): void {
        this.undoStack.push(cloneState(this.state));
        if (this.undoStack.length > this.maxHistory) {
            this.undoStack.shift();
        }
        this.redoStack = [];
        this.state = cloneState(next);
        this.emit();
    }

    private emit(): void {
        for (const listener of [...this.listeners]) {
            listener(this.state);
        }
    }
}
