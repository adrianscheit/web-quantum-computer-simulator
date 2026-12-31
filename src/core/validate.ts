import { MAX_QUBITS, type Operation } from './domain.ts';
import { gatesMap, type Gate } from './gates.ts';

export interface ValidatedOperation {
    operation: Operation;
    gate: Gate | undefined;
    error: string | undefined;
}

/** Validate qubit indexes for a gate, returning a human-readable error or undefined. */
export const validateQubitIndexes = (
    gate: Gate,
    qi: number[],
    maxQubits: number = MAX_QUBITS,
): string | undefined => {
    if (gate.allQubits) {
        return qi.length === 0 ? undefined : 'An all-qubit comment takes no qubit arguments';
    }
    if (qi.length !== gate.colspan) {
        return 'Incorrect number of qubits assigned to this gate';
    }
    if (new Set(qi).size !== qi.length) {
        return 'The same qubit is used multiple times for this gate';
    }
    for (const index of qi) {
        if (!Number.isInteger(index)) {
            return 'Qubit index is not an integer';
        }
        if (index < 0) {
            return 'Negative index of qubit';
        }
        if (index >= maxQubits) {
            return `The simulated computer cannot be bigger than ${maxQubits} qubits`;
        }
    }
    return undefined;
};

export const validateOperation = (
    operation: Operation,
    maxQubits: number = MAX_QUBITS,
): ValidatedOperation => {
    const gate = gatesMap.get(operation.gn);
    if (!gate) {
        return { operation, gate: undefined, error: 'Unknown gate' };
    }
    return { operation, gate, error: validateQubitIndexes(gate, operation.qi, maxQubits) };
};

/** Validate every operation in a program. */
export const validateProgram = (
    operations: readonly Operation[],
    maxQubits: number = MAX_QUBITS,
): ValidatedOperation[] => operations.map((operation) => validateOperation(operation, maxQubits));

/** Derived program stats: required qubit count and which qubits are used. */
export const qubitStats = (operations: readonly Operation[]): { qubitsQuantity: number; usedQubits: boolean[] } => {
    const allIndexes = new Set<number>();
    for (const operation of operations) {
        for (const qi of operation.qi) {
            allIndexes.add(qi);
        }
    }
    const qubitsQuantity = Math.max(-1, ...allIndexes) + 1;
    const usedQubits = Array<boolean>(qubitsQuantity).fill(false);
    for (const index of allIndexes) {
        if (index >= 0) {
            usedQubits[index] = true;
        }
    }
    return { qubitsQuantity, usedQubits };
};
