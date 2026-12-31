/** All implemented gate names, in palette order. */
export const GATE_NAMES = [
    'X', 'Y', 'Z', 'H', 'SP', 'T', '√X',
    'CX', 'CY', 'CZ', 'SWAP', '√SWAP',
    'CCX', 'CSWAP',
] as const;

/** String limited to implemented gate names. */
export type GateName = (typeof GATE_NAMES)[number];

/** Single quantum operation definition (legacy v1 program shape). */
export interface Operation {
    gn: GateName;
    qi: number[];
}

/** One possible measurement outcome. */
export interface Result {
    probability: number;
    /** `undefined` marks a qubit that is not fixed across all outcomes. */
    values: (boolean | undefined)[];
}

/** Hard upper bound for simulated qubits (state space is 2^n). */
export const MAX_QUBITS = 20;

/** Results below this probability are omitted from the outcome table. */
export const MIN_RESULT_PROBABILITY = 0.001;
