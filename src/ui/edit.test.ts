import { describe, expect, it } from 'bun:test';
import {
    rewireConnection,
    rewriteDraggedOperation,
    sameOperation,
    shiftOperation,
} from './edit.ts';

describe('drag edit helpers', () => {
    it('compares operations by gate and qubit arguments', () => {
        expect(sameOperation({ gn: 'CX', qi: [0, 1] }, { gn: 'CX', qi: [0, 1] })).toBe(true);
        expect(sameOperation({ gn: 'CX', qi: [0, 1] }, { gn: 'CX', qi: [1, 0] })).toBe(false);
        expect(sameOperation({ gn: 'CX', qi: [0, 1] }, { gn: 'CZ', qi: [0, 1] })).toBe(false);
        expect(sameOperation({ gn: 'CX', qi: [0, 1] }, { gn: 'CX', qi: [0] })).toBe(false);
    });

    it('rewires a connection to an unused row', () => {
        expect(rewireConnection([0, 2], 1, 1)).toEqual([0, 1]);
        expect(rewireConnection([0, 2], 0, 1)).toEqual([1, 2]);
    });

    it('swaps connections when the target row belongs to another argument of the same gate', () => {
        expect(rewireConnection([0, 1], 1, 0)).toEqual([1, 0]);
        expect(rewireConnection([0, 2, 3], 2, 0)).toEqual([3, 2, 0]);
        // Dragging onto its own row is a no-op.
        expect(rewireConnection([0, 1], 1, 1)).toEqual([0, 1]);
        // Out-of-range argument leaves the operation unchanged.
        expect(rewireConnection([0, 1], 5, 0)).toEqual([0, 1]);
    });

    it('shifts a whole gate within the available qubits', () => {
        expect(shiftOperation({ gn: 'CX', qi: [0, 1] }, 1, 3)).toEqual({ gn: 'CX', qi: [1, 2] });
        expect(shiftOperation({ gn: 'CX', qi: [0, 1] }, 2, 3)).toEqual({ gn: 'CX', qi: [1, 2] });
        expect(shiftOperation({ gn: 'CX', qi: [1, 2] }, -2, 3)).toEqual({ gn: 'CX', qi: [0, 1] });
        expect(shiftOperation({ gn: 'H', qi: [1] }, -1, 2)).toEqual({ gn: 'H', qi: [0] });
    });

    it('swaps on vertical multi-qubit connection drags and shifts otherwise', () => {
        // Vertical drag of the target of CX(0, 2) onto the control row swaps the roles.
        expect(rewriteDraggedOperation({
            original: { gn: 'CX', qi: [0, 2] },
            targetRow: 0,
            startRow: 2,
            qubits: 3,
            verticalOnly: true,
            argumentIndex: 1,
        })).toEqual({ gn: 'CX', qi: [2, 0] });

        // Vertical drag onto a free row rewires only the grabbed connection.
        expect(rewriteDraggedOperation({
            original: { gn: 'CX', qi: [0, 2] },
            targetRow: 1,
            startRow: 2,
            qubits: 3,
            verticalOnly: true,
            argumentIndex: 1,
        })).toEqual({ gn: 'CX', qi: [0, 1] });

        // Horizontal drag moves the whole gate regardless of the grabbed argument.
        expect(rewriteDraggedOperation({
            original: { gn: 'CX', qi: [0, 2] },
            targetRow: 2,
            startRow: 2,
            qubits: 3,
            verticalOnly: false,
            argumentIndex: 1,
        })).toEqual({ gn: 'CX', qi: [0, 2] });

        // Single-qubit vertical drag shifts the gate.
        expect(rewriteDraggedOperation({
            original: { gn: 'H', qi: [0] },
            targetRow: 1,
            startRow: 0,
            qubits: 2,
            verticalOnly: true,
        })).toEqual({ gn: 'H', qi: [1] });
    });
});
