import type { Operation } from '../core/domain.ts';

export interface ExampleProgram {
    id: string;
    name: string;
    description: string;
    qubits: number;
    operations: Operation[];
}

export const EXAMPLES: readonly ExampleProgram[] = [
    {
        id: 'bell',
        name: 'Bell pair',
        description: 'Entangle qubits 0 and 1 into (|00> + |11>) / sqrt(2). '
            + 'H creates a superposition on q0, then CX entangles q0 with q1. The yellow notes are comments '
            + 'only — the simulator skips them.',
        qubits: 2,
        operations: [
            {
                gn: 'COMMENT_ALL',
                qi: [],
                text: 'Bell pair: H on q0, then CX entangles q0 with q1',
            },
            { gn: 'COMMENT', qi: [0], text: 'H -> |+>' },
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
        ],
    },
    {
        id: 'ghz',
        name: 'GHZ state',
        description: 'Entangle three qubits into (|000> + |111>) / sqrt(2). '
            + 'H puts q0 in |+>, then two CX gates spread the superposition to q1 and q2.',
        qubits: 3,
        operations: [
            {
                gn: 'COMMENT_ALL',
                qi: [],
                text: 'GHZ state: H on q0, CX q0->q1, CX q1->q2',
            },
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'CX', qi: [1, 2] },
        ],
    },
    {
        id: 'teleport',
        name: 'Teleport |1>',
        description: 'Teleport the state |1> from q0 to q2. '
            + 'The circuit prepares |1> on q0, builds a Bell pair on q1–q2 (the teleport channel), couples q0 '
            + 'to the channel (the Bell-measurement step), then applies the CX/CZ corrections so the bit ends '
            + 'up on q2. Comments explain each step; they do not affect the calculation.',
        qubits: 3,
        operations: [
            {
                gn: 'COMMENT_ALL',
                qi: [],
                text: 'Teleport |1>: X flips q0 to |1>, the bit we want to send',
            },
            { gn: 'X', qi: [0] },
            {
                gn: 'COMMENT_ALL',
                qi: [],
                text: 'Create the Bell pair (teleport channel) on q1 and q2: H on q1, then CX q1->q2',
            },
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [1, 2] },
            {
                gn: 'COMMENT_ALL',
                qi: [],
                text: 'Bell measurement step: couple q0 to the channel with CX q0->q1, then H on q0',
            },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'H', qi: [0] },
            {
                gn: 'COMMENT_ALL',
                qi: [],
                text: 'Corrections: CX q1->q2 and CZ q0->q2 fix the moved bit so q2 = |1>',
            },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CZ', qi: [0, 2] },
        ],
    },
];
