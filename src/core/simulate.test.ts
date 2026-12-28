import { describe, expect, it } from 'bun:test';
import { MAX_QUBITS, type GateName, type Operation } from './domain.ts';
import { simulate } from './simulate.ts';

describe('simulate', () => {
    it('simulates a Bell pair', () => {
        const operations: Operation[] = [
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
        ];
        const progress: number[] = [];
        const output = simulate({
            operations,
            qubitsQuantity: 2,
            progressIntervalMs: 0,
            onProgress: (value) => progress.push(value),
        });
        expect(output.canceled).toBe(false);
        expect(output.operationsQuantity).toBe(2);
        expect(output.simulatedOperations).toBe(2);
        expect(output.results.length).toBe(2);
        expect(output.results[0].probability).toBeCloseTo(0.5, 6);
        expect(progress[0]).toBe(0);
        expect(progress[progress.length - 1]).toBe(1);
        expect(output.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('teleports |0> so the target qubit stays fixed at 0', () => {
        const operations: Operation[] = [
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CZ', qi: [0, 2] },
        ];
        const output = simulate({ operations, qubitsQuantity: 3 });
        expect(output.results.length).toBeGreaterThan(0);
        for (const result of output.results) {
            if (result.values[2] !== undefined) {
                expect(result.values[2]).toBe(false);
            }
        }
        expect(output.results.some((result) => result.values[2] === false)).toBe(true);
    });

    it('teleports |1> so the target qubit stays fixed at 1', () => {
        const operations: Operation[] = [
            { gn: 'X', qi: [0] },
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'CZ', qi: [0, 2] },
        ];
        const output = simulate({ operations, qubitsQuantity: 3 });
        expect(output.results.length).toBeGreaterThan(0);
        expect(output.results.some((result) => result.values[2] === true)).toBe(true);
    });

    it('supports cancellation through the cooperative hook', () => {
        const operations: Operation[] = [
            { gn: 'H', qi: [0] },
            { gn: 'H', qi: [0] },
            { gn: 'H', qi: [0] },
        ];
        let checks = 0;
        const output = simulate({
            operations,
            qubitsQuantity: 1,
            shouldCancel: () => {
                checks += 1;
                return checks > 1;
            },
        });
        expect(output.canceled).toBe(true);
        expect(output.simulatedOperations).toBe(1);
        expect(output.results).toEqual([]);
    });

    it('throws on invalid operations instead of crashing', () => {
        expect(() => simulate({
            operations: [{ gn: 'NOPE' as GateName, qi: [0] }],
            qubitsQuantity: 1,
        })).toThrow();
        expect(() => simulate({
            operations: [{ gn: 'CX', qi: [0] }],
            qubitsQuantity: 2,
        })).toThrow();
        expect(() => simulate({
            operations: [{ gn: 'X', qi: [2] }],
            qubitsQuantity: 2,
        })).toThrow();
        expect(() => simulate({
            operations: [],
            qubitsQuantity: MAX_QUBITS + 1,
        })).toThrow();
    });

    it('runs an empty circuit and leaves all qubits |0>', () => {
        const output = simulate({ operations: [], qubitsQuantity: 2 });
        expect(output.results).toEqual([{ probability: 1, values: [false, false] }]);
    });
});
