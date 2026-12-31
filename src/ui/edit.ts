import { cloneOperation, type Operation } from '../core/domain.ts';

export interface DragRewrite {
    original: Operation;
    /** Qubit row under the pointer. */
    targetRow: number;
    /** Qubit row under the pointer when the drag started. */
    startRow: number;
    qubits: number;
    /** True when the drag stayed in the same time column. */
    verticalOnly: boolean;
    /** Argument whose connection was grabbed at drag start (multi-qubit gates only). */
    argumentIndex?: number;
}

export const sameOperation = (a: Operation, b: Operation): boolean =>
    a.gn === b.gn
    && a.text === b.text
    && a.qi.length === b.qi.length
    && a.qi.every((value, index) => value === b.qi[index]);

/**
 * Rewire one connection (argument) of a multi-qubit gate to `row`. When `row` is already used by
 * another argument of the same gate, the two connections swap qubits instead of collapsing.
 */
export const rewireConnection = (qi: readonly number[], argumentIndex: number, row: number): number[] => {
    const next = [...qi];
    if (argumentIndex < 0 || argumentIndex >= next.length) {
        return next;
    }
    const occupant = next.findIndex((value, index) => index !== argumentIndex && value === row);
    if (occupant !== -1) {
        next[occupant] = next[argumentIndex];
    }
    next[argumentIndex] = row;
    return next;
};

/** Move every qubit of an operation by `delta`, clamped so all rows stay within `0..qubits-1`. */
export const shiftOperation = (operation: Operation, delta: number, qubits: number): Operation => {
    let shift = delta;
    if (operation.qi.length > 0) {
        const min = Math.min(...operation.qi);
        const max = Math.max(...operation.qi);
        shift = Math.min(Math.max(shift, -min), Math.max(0, qubits - 1 - max));
    }
    const next = cloneOperation(operation);
    next.qi = operation.qi.map((value) => value + shift);
    return next;
};

/**
 * Operation produced by dragging a gate:
 * - a vertical drag of one connection of a multi-qubit gate rewires (or swaps) that connection;
 * - any other drag moves the whole gate vertically, clamped to the available qubits.
 */
export const rewriteDraggedOperation = (rewrite: DragRewrite): Operation => {
    const { original, targetRow, startRow, qubits, verticalOnly, argumentIndex } = rewrite;
    if (verticalOnly && original.qi.length > 1 && argumentIndex !== undefined) {
        const next = cloneOperation(original);
        next.qi = rewireConnection(original.qi, argumentIndex, targetRow);
        return next;
    }
    return shiftOperation(original, targetRow - startRow, qubits);
};
