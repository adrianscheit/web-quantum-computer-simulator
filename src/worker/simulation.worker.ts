/// <reference lib="webworker" />

import { simulate } from '../core/simulate.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const post = (message: WorkerResponse): void => {
    workerScope.postMessage(message);
};

workerScope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
    const request = event.data;
    if (request.type !== 'start') {
        return;
    }
    try {
        const output = simulate({
            operations: request.operations,
            qubitsQuantity: request.qubitsQuantity,
            onProgress: (progress) => post({ type: 'progress', id: request.id, progress }),
            progressIntervalMs: 250,
        });
        post({
            type: 'result',
            id: request.id,
            results: output.results,
            operationsQuantity: output.operationsQuantity,
            simulatedOperations: output.simulatedOperations,
            durationMs: output.durationMs,
            hiddenOutcomes: output.hiddenOutcomes,
            marginals: output.marginals,
        });
    } catch (error) {
        post({
            type: 'error',
            id: request.id,
            message: error instanceof Error ? error.message : String(error),
        });
    }
});
