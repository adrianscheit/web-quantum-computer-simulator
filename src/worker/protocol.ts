import type { Operation, Result } from '../core/domain.ts';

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
}

export interface ErrorMessage {
    type: 'error';
    id: number;
    message: string;
}

export type WorkerResponse = ProgressMessage | ResultMessage | ErrorMessage;
