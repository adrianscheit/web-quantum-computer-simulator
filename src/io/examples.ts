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
        description: 'Entangle qubits 0 and 1 into (|00> + |11>) / sqrt(2).',
        qubits: 2,
        operations: [
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
        ],
    },
    {
        id: 'ghz',
        name: 'GHZ state',
        description: 'Entangle three qubits into (|000> + |111>) / sqrt(2).',
        qubits: 3,
        operations: [
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'CX', qi: [1, 2] },
        ],
    },
    {
        id: 'teleport-0',
        name: 'Teleport |0>',
        description: 'Teleport |0> from qubit 0 to qubit 2.',
        qubits: 3,
        operations: [
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CZ', qi: [0, 2] },
        ],
    },
    {
        id: 'teleport-1',
        name: 'Teleport |1>',
        description: 'Teleport |1> from qubit 0 to qubit 2.',
        qubits: 3,
        operations: [
            { gn: 'X', qi: [0] },
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CZ', qi: [0, 2] },
        ],
    },
];
