import { MAX_QUBITS, type Operation, type QubitMarginals, type Result } from './domain.ts';
import { gatesMap } from './gates.ts';
import { applyGate, calcMarginals, calcResultsDetailed, emptyState, newState, type StateVector } from './state.ts';
import { validateOperation } from './validate.ts';

export interface SimulationOptions {
    operations: readonly Operation[];
    qubitsQuantity: number;
    /** Called with progress in [0, 1] (throttled). */
    onProgress?: (progress: number) => void;
    /** Minimum interval between progress callbacks in milliseconds (default 300). */
    progressIntervalMs?: number;
    /** Optional cooperative cancellation hook (checked before each operation). */
    shouldCancel?: () => boolean;
    /** Injectable clock for deterministic tests. */
    now?: () => number;
}

export interface SimulationOutput {
    results: Result[];
    operationsQuantity: number;
    simulatedOperations: number;
    canceled: boolean;
    durationMs: number;
    /** Non-zero outcomes omitted from `results` because they are below the probability threshold. */
    hiddenOutcomes: number;
    /** Per-qubit marginals over all outcomes, including the hidden low-probability ones. */
    marginals: QubitMarginals[];
}

/**
 * Pure simulation loop: applies operations into ping-pong typed-array buffers.
 * Throws on invalid programs (unknown gate, bad qubit indexes) rather than crashing the worker.
 */
export const simulate = (options: SimulationOptions): SimulationOutput => {
    const { operations, qubitsQuantity } = options;
    const now = options.now ?? (() => Date.now());
    const progressInterval = options.progressIntervalMs ?? 300;
    const startTime = now();
    // Comment gates are notes only: strip them before validating/simulating so they never touch
    // the state vector and their qubits do not count as used.
    const activeOperations = operations.filter((operation) => !gatesMap.get(operation.gn)?.comment);
    const total = activeOperations.length;

    if (!Number.isInteger(qubitsQuantity) || qubitsQuantity < 0 || qubitsQuantity > MAX_QUBITS) {
        throw new Error(`Cannot simulate ${qubitsQuantity} qubits (allowed: 0..${MAX_QUBITS})`);
    }
    for (let i = 0; i < total; ++i) {
        const validated = validateOperation(activeOperations[i], qubitsQuantity);
        if (validated.error) {
            throw new Error(`Operation #${i + 1} (${activeOperations[i].gn}) is invalid: ${validated.error}`);
        }
    }

    // Only simulate qubits that are actually touched by an operation. Compact them into
    // 0..compactQubits-1 (preserving ascending original order) and expand the results back
    // afterwards, filling untouched qubits with their fixed |0> value. This avoids allocating
    // and iterating over unused trailing and interior qubits.
    const used = new Array<boolean>(qubitsQuantity).fill(false);
    for (const operation of activeOperations) {
        for (const qi of operation.qi) {
            used[qi] = true;
        }
    }
    const compactIndex = new Map<number, number>();
    for (let qubit = 0; qubit < used.length; ++qubit) {
        if (used[qubit]) {
            compactIndex.set(qubit, compactIndex.size);
        }
    }
    const compactQubits = compactIndex.size;
    const compactOperations: Operation[] = activeOperations.map((operation) => ({
        gn: operation.gn,
        qi: operation.qi.map((qi) => compactIndex.get(qi)!),
    }));

    let state: StateVector = newState(compactQubits);
    let scratch: StateVector = emptyState(compactQubits);
    let lastProgressTime = startTime;
    options.onProgress?.(0);

    let completed = 0;
    for (let i = 0; i < total; ++i) {
        if (options.shouldCancel?.()) {
            return {
                results: [],
                operationsQuantity: total,
                simulatedOperations: completed,
                canceled: true,
                durationMs: now() - startTime,
                hiddenOutcomes: 0,
                marginals: [],
            };
        }
        const operation = compactOperations[i];
        const gate = gatesMap.get(operation.gn)!;
        applyGate(gate, operation.qi, state, scratch);
        const previous = state;
        state = scratch;
        scratch = previous;
        completed = i + 1;
        if (progressInterval <= 0) {
            options.onProgress?.(completed / total);
        } else {
            const currentTime = now();
            if (currentTime - lastProgressTime >= progressInterval) {
                options.onProgress?.(completed / total);
                lastProgressTime = currentTime;
            }
        }
    }

    // Expand rows to the full qubit width before computing results so untouched qubits (always |0>)
    // are detected as fixed values and still show up in the synthetic probability-1 row.
    const expandValues = (values: readonly (boolean | undefined)[]): (boolean | undefined)[] => {
        const expanded: (boolean | undefined)[] = new Array(qubitsQuantity).fill(false);
        for (const [original, compact] of compactIndex) {
            expanded[original] = values[compact];
        }
        return expanded;
    };
    const summary = calcResultsDetailed(state, compactQubits, undefined, expandValues);
    // Marginals cover ALL outcomes (including those hidden by the threshold) so the diagram can
    // show e.g. 50/50 for qubits whose outcome rows were filtered out.
    const compactMarginals = calcMarginals(state, compactQubits);
    const marginals: QubitMarginals[] = [];
    for (let qubit = 0; qubit < qubitsQuantity; ++qubit) {
        const compact = compactIndex.get(qubit);
        marginals.push(compact === undefined ? { zero: 1, one: 0 } : compactMarginals[compact]);
    }
    options.onProgress?.(1);
    return {
        results: summary.results,
        operationsQuantity: total,
        simulatedOperations: completed,
        canceled: false,
        durationMs: now() - startTime,
        hiddenOutcomes: summary.hiddenOutcomes,
        marginals,
    };
};
