import { MAX_QUBITS, type Operation } from '../core/domain.ts';
import type { Gate } from '../core/gates.ts';
import { validateOperation } from '../core/validate.ts';

/** Shared diagram geometry (world coordinates, before pan/zoom). */
export const GEOMETRY = {
    left: 92,
    top: 72,
    rowHeight: 64,
    columnWidth: 86,
    gateSize: 46,
    rightPadding: 120,
    bottomPadding: 88,
    minWidth: 720,
} as const;

export interface LayoutGate {
    opIndex: number;
    column: number;
    operation: Operation;
    gate: Gate | undefined;
    error: string | undefined;
}

export interface CircuitLayout {
    qubits: number;
    columns: number;
    gates: LayoutGate[];
    width: number;
    height: number;
}

/**
 * Schedule gates into columns (time slots). Operations on disjoint qubits may share a column;
 * dependent operations on the same qubit are pushed to the next column. Semantically safe because
 * gates on disjoint qubits commute.
 */
export const computeLayout = (operations: readonly Operation[], qubits: number): CircuitLayout => {
    const lastColumn = new Array<number>(qubits).fill(-1);
    const gates: LayoutGate[] = [];
    let maxColumn = -1;

    operations.forEach((operation, opIndex) => {
        const validated = validateOperation(operation, MAX_QUBITS);
        let column = 0;
        for (const qi of operation.qi) {
            if (Number.isInteger(qi) && qi >= 0 && qi < qubits) {
                column = Math.max(column, lastColumn[qi] + 1);
            }
        }
        for (const qi of operation.qi) {
            if (Number.isInteger(qi) && qi >= 0 && qi < qubits) {
                lastColumn[qi] = Math.max(lastColumn[qi], column);
            }
        }
        maxColumn = Math.max(maxColumn, column);
        gates.push({
            opIndex,
            column,
            operation,
            gate: validated.gate,
            error: validated.error,
        });
    });

    const columns = maxColumn + 1;
    const width = Math.max(
        GEOMETRY.minWidth,
        GEOMETRY.left + columns * GEOMETRY.columnWidth + GEOMETRY.rightPadding,
    );
    const height = Math.max(
        GEOMETRY.top + qubits * GEOMETRY.rowHeight + GEOMETRY.bottomPadding,
        GEOMETRY.top + GEOMETRY.rowHeight + GEOMETRY.bottomPadding,
    );
    return { qubits, columns, gates, width, height };
};

export const qubitY = (qubit: number): number => GEOMETRY.top + qubit * GEOMETRY.rowHeight;

export const columnCenterX = (column: number): number =>
    GEOMETRY.left + column * GEOMETRY.columnWidth + GEOMETRY.columnWidth / 2;

export const wireStartX = (): number => GEOMETRY.left - 18;

export const wireEndX = (layout: CircuitLayout): number =>
    Math.max(GEOMETRY.left + layout.columns * GEOMETRY.columnWidth + 20, layout.width - 24);

/**
 * Whether a world-space point is a valid drop target for a gate: on an existing qubit row and
 * horizontally within the circuit's wire area. Points outside this region remove a dragged gate.
 */
export const isValidDropPoint = (layout: CircuitLayout, worldX: number, worldY: number): boolean => {
    const row = Math.round((worldY - GEOMETRY.top) / GEOMETRY.rowHeight);
    if (row < 0 || row >= layout.qubits) {
        return false;
    }
    return worldX >= wireStartX() && worldX <= layout.width;
};

/** Clamped qubit row for a world-space y coordinate. */
export const pointToQubit = (worldY: number, qubits: number): number => {
    const raw = Math.round((worldY - GEOMETRY.top) / GEOMETRY.rowHeight);
    return Math.min(Math.max(raw, 0), Math.max(0, qubits - 1));
};

/** Non-negative time column for a world-space x coordinate. */
export const pointToColumn = (worldX: number): number =>
    Math.max(0, Math.floor((worldX - GEOMETRY.left) / GEOMETRY.columnWidth));

/** Insertion index for a click at `column`: before the first gate scheduled later. */
export const insertionIndexForColumn = (layout: CircuitLayout, column: number): number => {
    const found = layout.gates.find((gate) => gate.column > column);
    return found ? found.opIndex : layout.gates.length;
};

/**
 * Contiguous qubit assignment for a k-qubit gate dropped/clicked at `row`.
 * Returns an empty array when there are not enough qubits.
 */
export const qiForGateAtRow = (colspan: number, row: number, qubits: number): number[] => {
    if (colspan < 1 || colspan > qubits) {
        return [];
    }
    const start = Math.min(Math.max(row, 0), qubits - colspan);
    return Array.from({ length: colspan }, (_, offset) => start + offset);
};
