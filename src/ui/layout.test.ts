import { describe, expect, it } from 'bun:test';
import type { Operation } from '../core/domain.ts';
import {
    GEOMETRY,
    columnCenterX,
    computeLayout,
    insertionIndexForColumn,
    isValidDropPoint,
    pointToColumn,
    pointToQubit,
    qiForGateAtRow,
    qubitY,
} from './layout.ts';

describe('circuit layout', () => {
    it('schedules disjoint gates in the same column and dependent gates later', () => {
        const operations: Operation[] = [
            { gn: 'H', qi: [0] },
            { gn: 'X', qi: [1] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'H', qi: [0] },
        ];
        const layout = computeLayout(operations, 2);
        expect(layout.gates.map((gate) => gate.column)).toEqual([0, 0, 1, 2]);
        expect(layout.columns).toBe(3);
        expect(layout.width).toBeGreaterThan(GEOMETRY.minWidth - 1);
        expect(layout.height).toBeGreaterThan(GEOMETRY.top + 2 * GEOMETRY.rowHeight);
    });

    it('starts later operations on unused qubits at column 0', () => {
        const layout = computeLayout([
            { gn: 'H', qi: [0] },
            { gn: 'H', qi: [0] },
            { gn: 'H', qi: [1] },
        ], 2);
        expect(layout.gates.map((gate) => gate.column)).toEqual([0, 1, 0]);
        expect(layout.columns).toBe(2);
    });

    it('flags validation errors while still laying out operations', () => {
        const layout = computeLayout([{ gn: 'CX', qi: [0, 0] }], 2);
        expect(layout.gates.length).toBe(1);
        expect(layout.gates[0].error).toContain('same qubit');
    });

    it('maps world coordinates to qubit rows and time columns', () => {
        expect(pointToQubit(qubitY(0), 3)).toBe(0);
        expect(pointToQubit(qubitY(2), 3)).toBe(2);
        expect(pointToQubit(qubitY(99), 3)).toBe(2);
        expect(pointToQubit(qubitY(-5), 3)).toBe(0);

        expect(pointToColumn(0)).toBe(0);
        expect(pointToColumn(GEOMETRY.left + GEOMETRY.columnWidth * 2.5)).toBe(2);
        expect(columnCenterX(1) - columnCenterX(0)).toBe(GEOMETRY.columnWidth);
    });

    it('computes insertion indexes from columns', () => {
        const layout = computeLayout([
            { gn: 'H', qi: [0] },
            { gn: 'H', qi: [0] },
        ], 1);
        expect(insertionIndexForColumn(layout, 0)).toBe(1);
        expect(insertionIndexForColumn(layout, 1)).toBe(2);
        expect(insertionIndexForColumn(layout, 5)).toBe(2);
    });

    it('assigns contiguous qubit arguments for placed gates', () => {
        expect(qiForGateAtRow(1, 1, 3)).toEqual([1]);
        expect(qiForGateAtRow(2, 1, 3)).toEqual([1, 2]);
        expect(qiForGateAtRow(2, 2, 3)).toEqual([1, 2]);
        expect(qiForGateAtRow(3, 2, 3)).toEqual([0, 1, 2]);
        expect(qiForGateAtRow(2, 0, 1)).toEqual([]);
    });

    it('recognizes only points inside the circuit grid as valid drop targets', () => {
        const layout = computeLayout([], 2);
        expect(isValidDropPoint(layout, GEOMETRY.left, qubitY(0))).toBe(true);
        expect(isValidDropPoint(layout, GEOMETRY.left, qubitY(1))).toBe(true);
        expect(isValidDropPoint(layout, layout.width, qubitY(1))).toBe(true);
        // Above the first wire and below the last wire.
        expect(isValidDropPoint(layout, GEOMETRY.left, qubitY(0) - GEOMETRY.rowHeight)).toBe(false);
        expect(isValidDropPoint(layout, GEOMETRY.left, qubitY(2))).toBe(false);
        // Left of the wires / right of the circuit.
        expect(isValidDropPoint(layout, 10, qubitY(0))).toBe(false);
        expect(isValidDropPoint(layout, layout.width + 10, qubitY(0))).toBe(false);
    });
});
