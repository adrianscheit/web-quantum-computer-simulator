import { describe, expect, it } from 'bun:test';
import type { Operation } from '../core/domain.ts';
import {
    GEOMETRY,
    boundaryCenterX,
    columnCenterX,
    computeLayout,
    findMoveTarget,
    insertionIndexForColumn,
    isValidDropPoint,
    pointToColumn,
    pointToQubit,
    previewBoundaryColumn,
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

        expect(pointToColumn(0)).toBe(-1);
        expect(pointToColumn(GEOMETRY.left - 1)).toBe(-1);
        expect(pointToColumn(GEOMETRY.left)).toBe(0);
        expect(pointToColumn(GEOMETRY.left + GEOMETRY.columnWidth * 2.5)).toBe(2);
        expect(columnCenterX(1) - columnCenterX(0)).toBe(GEOMETRY.columnWidth);
    });

    it('computes insertion indexes from columns', () => {
        const layout = computeLayout([
            { gn: 'H', qi: [0] },
            { gn: 'H', qi: [0] },
        ], 1);
        expect(insertionIndexForColumn(layout, -1)).toBe(0);
        expect(insertionIndexForColumn(layout, 0)).toBe(1);
        expect(insertionIndexForColumn(layout, 1)).toBe(2);
        expect(insertionIndexForColumn(layout, 5)).toBe(2);
    });

    it('reserves intermediate rows for spanning gates so connectors never overlap a shared column', () => {
        const gateThenMiddle: Operation[] = [
            { gn: 'CX', qi: [0, 2] },
            { gn: 'H', qi: [1] },
        ];
        expect(computeLayout(gateThenMiddle, 3).gates.map((gate) => gate.column)).toEqual([0, 1]);

        const middleThenGate: Operation[] = [
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [0, 2] },
        ];
        expect(computeLayout(middleThenGate, 3).gates.map((gate) => gate.column)).toEqual([0, 1]);

        // Spans that do not overlap any row can still share a column.
        const disjoint: Operation[] = [
            { gn: 'CX', qi: [0, 1] },
            { gn: 'CX', qi: [2, 3] },
        ];
        expect(computeLayout(disjoint, 4).gates.map((gate) => gate.column)).toEqual([0, 0]);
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

    it('finds the insertion position whose reflowed column is closest to the target column', () => {
        const operations: Operation[] = [
            { gn: 'H', qi: [0] },
            { gn: 'X', qi: [0] },
        ];
        expect(findMoveTarget(operations, 1, 1, { gn: 'X', qi: [0] }, 0)).toBe(0);

        // Ties prefer keeping the gate closer to its original index.
        const disjoint: Operation[] = [
            { gn: 'H', qi: [0] },
            { gn: 'X', qi: [1] },
        ];
        expect(findMoveTarget(disjoint, 2, 0, { gn: 'H', qi: [0] }, 0)).toBe(0);
    });

    it('places an unreflowed preview ghost on the boundary before the next gate', () => {
        const layout = computeLayout([
            { gn: 'H', qi: [0] },
            { gn: 'X', qi: [0] },
        ], 1);
        expect(previewBoundaryColumn(layout, 0)).toBe(0);
        expect(previewBoundaryColumn(layout, 1)).toBe(1);
        expect(previewBoundaryColumn(layout, 2)).toBe(layout.columns);
        // Moving the second gate: its own column is excluded, so index 1 lands after the first.
        expect(previewBoundaryColumn(layout, 1, 1)).toBe(layout.columns);
        expect(previewBoundaryColumn(layout, 0, 1)).toBe(0);
        expect(boundaryCenterX(1)).toBe(GEOMETRY.left + GEOMETRY.columnWidth);
        // Never draws left of the wire start.
        expect(boundaryCenterX(0)).toBe(GEOMETRY.left + GEOMETRY.gateSize / 2);
    });
});
