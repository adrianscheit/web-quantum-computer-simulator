import { MAX_QUBITS, type Operation } from '../core/domain.ts';
import { gatesMap, type Gate } from '../core/gates.ts';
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
 * Schedule gates into columns (time slots). Disjoint gates may share a column (safe: they commute),
 * but a multi-qubit gate reserves every row between its first and last qubit so its connector never
 * overlaps another gate in the same column. Dependent operations are pushed to the next column.
 */
export const computeLayout = (operations: readonly Operation[], qubits: number): CircuitLayout => {
    const lastColumn = new Array<number>(qubits).fill(-1);
    const gates: LayoutGate[] = [];
    let maxColumn = -1;

    operations.forEach((operation, opIndex) => {
        const validated = validateOperation(operation, MAX_QUBITS);
        const rows = operation.qi.filter((qi) => Number.isInteger(qi) && qi >= 0 && qi < qubits);
        let column = 0;
        if (rows.length > 0) {
            const spanStart = Math.min(...rows);
            const spanEnd = Math.max(...rows);
            for (let row = spanStart; row <= spanEnd; ++row) {
                column = Math.max(column, lastColumn[row] + 1);
            }
            for (let row = spanStart; row <= spanEnd; ++row) {
                lastColumn[row] = Math.max(lastColumn[row], column);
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

/**
 * Time column for a world-space x coordinate. Points left of the first column map to `-1`,
 * which `insertionIndexForColumn` resolves to the beginning of the circuit (before all gates).
 */
export const pointToColumn = (worldX: number): number =>
    worldX < GEOMETRY.left
        ? -1
        : Math.floor((worldX - GEOMETRY.left) / GEOMETRY.columnWidth);

/** Insertion index for a click at `column`: before the first gate scheduled later. */
export const insertionIndexForColumn = (layout: CircuitLayout, column: number): number => {
    const found = layout.gates.find((gate) => gate.column > column);
    return found ? found.opIndex : layout.gates.length;
};

export interface MoveTarget {
    targetIndex: number;
    ghost: LayoutGate;
    /** Candidate layout including the relocated gate at `targetIndex`. */
    layout: CircuitLayout;
}

/**
 * Choose where to insert `targetOperation` (removed from `fromIndex`) so the reflowed layout
 * column is closest to `targetColumn`; ties prefer positions closer to the original index.
 */
export const findMoveTarget = (
    operations: readonly Operation[],
    qubits: number,
    fromIndex: number,
    targetOperation: Operation,
    targetColumn: number,
): MoveTarget => {
    const remaining = operations.filter((_, index) => index !== fromIndex);
    let bestIndex = Math.min(fromIndex, remaining.length);
    let bestDiff = Number.POSITIVE_INFINITY;
    let bestGhost: LayoutGate | undefined;
    let bestLayout: CircuitLayout | undefined;
    for (let candidateIndex = 0; candidateIndex <= remaining.length; ++candidateIndex) {
        const candidate = [...remaining];
        candidate.splice(candidateIndex, 0, targetOperation);
        const layout = computeLayout(candidate, qubits);
        const candidateGate = layout.gates[candidateIndex];
        if (!candidateGate) {
            continue;
        }
        const diff = Math.abs(candidateGate.column - targetColumn);
        const closerToOriginal = Math.abs(candidateIndex - fromIndex) < Math.abs(bestIndex - fromIndex);
        if (diff < bestDiff || (diff === bestDiff && closerToOriginal)) {
            bestDiff = diff;
            bestIndex = candidateIndex;
            bestGhost = candidateGate;
            bestLayout = layout;
        }
    }
    if (!bestGhost || !bestLayout) {
        const candidate = [...remaining];
        candidate.splice(bestIndex, 0, targetOperation);
        bestLayout = computeLayout(candidate, qubits);
        bestGhost = bestLayout.gates[bestIndex] ?? {
            opIndex: bestIndex,
            column: targetColumn,
            operation: targetOperation,
            gate: gatesMap.get(targetOperation.gn),
            error: undefined,
        };
    }
    return { targetIndex: bestIndex, ghost: bestGhost, layout: bestLayout };
};
