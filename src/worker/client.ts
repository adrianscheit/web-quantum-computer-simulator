import { cloneOperation, type Operation, type QubitMarginals, type Result } from '../core/domain.ts';
import type { WorkerResponse } from './protocol.ts';

export interface SimulationHandlers {
    onProgress(progress: number): void;
    onResult(result: {
        results: Result[];
        operationsQuantity: number;
        simulatedOperations: number;
        durationMs: number;
        hiddenOutcomes: number;
        marginals: QubitMarginals[];
    }): void;
    onError(message: string): void;
}

export interface SimulationHandle {
    cancel(): void;
}

let nextId = 1;

/** Start a simulation in a module Web Worker. Cancellation terminates the worker. */
export const runSimulation = (
    operations: readonly Operation[],
    qubitsQuantity: number,
    handlers: SimulationHandlers,
): SimulationHandle => {
    const id = nextId++;
    // Resolve against the document base URL so both the built app and the dev server work,
    // including when deployed under a GitHub Pages subpath.
    const workerUrl = new URL('simulation.worker.js', document.baseURI).href;
    const worker = new Worker(workerUrl, { type: 'module' });
    let finished = false;

    const cleanup = (): void => {
        if (finished) {
            return;
        }
        finished = true;
        worker.terminate();
    };

    worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
        const message = event.data;
        if (finished || message.id !== id) {
            return;
        }
        switch (message.type) {
            case 'progress':
                handlers.onProgress(message.progress);
                break;
            case 'result':
                cleanup();
                handlers.onResult(message);
                break;
            case 'error':
                cleanup();
                handlers.onError(message.message);
                break;
        }
    });
    worker.addEventListener('error', () => {
        cleanup();
        handlers.onError('Simulation worker failed to start or crashed');
    });
    worker.postMessage({
        type: 'start',
        id,
        operations: operations.map(cloneOperation),
        qubitsQuantity,
    });
    return {
        cancel: () => {
            cleanup();
        },
    };
};
