/** All implemented gate names, in palette order. */
export const GATE_NAMES = [
    'X', 'Y', 'Z', 'H', 'SP', 'T', '√X',
    'CX', 'CY', 'CZ', 'SWAP', '√SWAP',
    'CCX', 'CSWAP',
    'COMMENT', 'COMMENT_ALL',
] as const;

/** String limited to implemented gate names. */
export type GateName = (typeof GATE_NAMES)[number];

/** Single quantum operation definition (legacy v1 program shape). */
export interface Operation {
    gn: GateName;
    qi: number[];
    /** Note text for comment gates; ignored by the simulator. */
    text?: string;
}

/** Shallow-copy an operation, preserving optional comment text. */
export const cloneOperation = (operation: Operation): Operation => {
    const clone: Operation = { gn: operation.gn, qi: [...operation.qi] };
    if (operation.text !== undefined) {
        clone.text = operation.text;
    }
    return clone;
};

/** One possible measurement outcome. */
export interface Result {
    probability: number;
    /** `undefined` marks a qubit that is not fixed across all outcomes. */
    values: (boolean | undefined)[];
}

/** Marginal measurement probabilities for one qubit (zero + one = 1 for normalized states). */
export interface QubitMarginals {
    zero: number;
    one: number;
}

/** Hard upper bound for simulated qubits (state space is 2^n). */
export const MAX_QUBITS = 20;

/** Results below this probability are omitted from the outcome table. */
export const MIN_RESULT_PROBABILITY = 0.001;
