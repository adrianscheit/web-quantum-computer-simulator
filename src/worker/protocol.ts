import type { Operation, QubitMarginals, Result } from '../core/domain.ts';

export interface SimulationStartRequest {
    type: 'start';
    id: number;
    operations: Operation[];
    qubitsQuantity: number;
}

export type WorkerRequest = SimulationStartRequest;

export interface ProgressMessage {
    type: 'progress';
    id: number;
    progress: number;
}

export interface ResultMessage {
    type: 'result';
    id: number;
    results: Result[];
    operationsQuantity: number;
    simulatedOperations: number;
    durationMs: number;
    hiddenOutcomes: number;
    /** Per-qubit marginals over all outcomes, including hidden low-probability ones. */
    marginals: QubitMarginals[];
}

export interface ErrorMessage {
    type: 'error';
    id: number;
    message: string;
}

export type WorkerResponse = ProgressMessage | ResultMessage | ErrorMessage;
