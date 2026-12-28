import { MAX_QUBITS, type Operation, type Result } from './domain.ts';
import { gatesMap } from './gates.ts';
import { applyGate, calcResults, emptyState, newState, type StateVector } from './state.ts';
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
    const total = operations.length;

    if (!Number.isInteger(qubitsQuantity) || qubitsQuantity < 0 || qubitsQuantity > MAX_QUBITS) {
        throw new Error(`Cannot simulate ${qubitsQuantity} qubits (allowed: 0..${MAX_QUBITS})`);
    }
    for (let i = 0; i < total; ++i) {
        const validated = validateOperation(operations[i], qubitsQuantity);
        if (validated.error) {
            throw new Error(`Operation #${i + 1} (${operations[i].gn}) is invalid: ${validated.error}`);
        }
    }

    let state: StateVector = newState(qubitsQuantity);
    let scratch: StateVector = emptyState(qubitsQuantity);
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
            };
        }
        const operation = operations[i];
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

    const results = calcResults(state, qubitsQuantity);
    options.onProgress?.(1);
    return {
        results,
        operationsQuantity: total,
        simulatedOperations: completed,
        canceled: false,
        durationMs: now() - startTime,
    };
};
