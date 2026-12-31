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
        expect(output.hiddenOutcomes).toBe(0);
    });

    it('skips qubits without operations and fills them back as fixed 0', () => {
        // Only q2 is used; the other 19 qubits must not grow the state space but still appear in results.
        const output = simulate({ operations: [{ gn: 'H', qi: [2] }], qubitsQuantity: 20 });
        expect(output.results.length).toBe(3);
        expect(output.results.every((result) => result.values.length === 20)).toBe(true);
        // Synthetic probability-1 row for the 19 fixed qubits; only the varying q2 is undefined.
        expect(output.results[0].probability).toBe(1);
        expect(output.results[0].values[2]).toBeUndefined();
        expect(output.results[0].values.filter((value, qubit) => qubit !== 2).every((value) => value === false)).toBe(true);
        for (const result of output.results.slice(1)) {
            expect(result.probability).toBeCloseTo(0.5, 6);
            expect(result.values[2]).not.toBeUndefined();
            expect(result.values.filter((value, qubit) => qubit !== 2).every((value) => value === false)).toBe(true);
        }
        // Interior unused qubits are also skipped and fixed at 0: Bell pair across original q0 and q2.
        const interior = simulate({
            operations: [{ gn: 'H', qi: [2] }, { gn: 'CX', qi: [2, 0] }],
            qubitsQuantity: 5,
        });
        expect(interior.results.length).toBe(3);
        expect(interior.results[0]).toEqual({ probability: 1, values: [undefined, false, undefined, false, false] });
        for (const result of interior.results.slice(1)) {
            expect(result.probability).toBeCloseTo(0.5, 6);
            expect(result.values.length).toBe(5);
            expect(result.values[0]).toBe(result.values[2]);
            expect(result.values[1]).toBe(false);
            expect(result.values[3]).toBe(false);
            expect(result.values[4]).toBe(false);
        }
    });

    it('keeps fixed qubit values visible when all outcomes are filtered out', () => {
        // 11 H gates: every outcome has probability 1/2048 (~0.05%), below the threshold, so all outcome rows are hidden.
        const operations: Operation[] = Array.from({ length: 11 }, (_, qubit) => ({ gn: 'H' as const, qi: [qubit] }));
        // q11 is untouched (fixed |0>) and must still be reported as a 100% value.
        const output = simulate({ operations, qubitsQuantity: 12 });
        expect(output.hiddenOutcomes).toBe(2048);
        expect(output.results).toEqual([
            { probability: 1, values: [...new Array<undefined>(11).fill(undefined), false] },
        ]);
        // A used qubit fixed at |1> must also survive the filtering.
        const withOne = simulate({ operations: [...operations, { gn: 'X', qi: [11] }], qubitsQuantity: 12 });
        expect(withOne.hiddenOutcomes).toBe(2048);
        expect(withOne.results).toEqual([
            { probability: 1, values: [...new Array<undefined>(11).fill(undefined), true] },
        ]);
    });

    it('filters comment gates out so they never affect the state or result metadata', () => {
        const operations: Operation[] = [
            { gn: 'COMMENT_ALL', qi: [], text: 'Explain the circuit' },
            { gn: 'H', qi: [0] },
            { gn: 'COMMENT', qi: [0], text: 'H makes |+>' },
            { gn: 'CX', qi: [0, 1] },
            { gn: 'COMMENT_ALL', qi: [], text: 'Done' },
        ];
        const output = simulate({ operations, qubitsQuantity: 2 });
        expect(output.operationsQuantity).toBe(2);
        expect(output.simulatedOperations).toBe(2);
        expect(output.results.length).toBe(2);
        for (const result of output.results) {
            expect(result.probability).toBeCloseTo(0.5, 6);
        }
        // A comment alone on a qubit must not make the simulator treat that qubit as used.
        const commentedOnly = simulate({
            operations: [{ gn: 'COMMENT', qi: [4], text: 'note' }],
            qubitsQuantity: 5,
        });
        expect(commentedOnly.operationsQuantity).toBe(0);
        expect(commentedOnly.results).toEqual([{ probability: 1, values: [false, false, false, false, false] }]);
    });

    it('reports outcomes hidden by the low-probability threshold', () => {
        const operations: Operation[] = Array.from({ length: 11 }, (_, qubit) => ({ gn: 'H' as const, qi: [qubit] }));
        const output = simulate({ operations, qubitsQuantity: 11 });
        expect(output.results.length).toBe(0);
        expect(output.hiddenOutcomes).toBe(2048);
    });

    it('computes marginals over hidden outcomes so 50/50 stays visible', () => {
        const operations: Operation[] = [
            ...Array.from({ length: 11 }, (_, qubit) => ({ gn: 'H' as const, qi: [qubit] })),
            { gn: 'X', qi: [11] },
        ];
        const output = simulate({ operations, qubitsQuantity: 13 });
        // All 2048 real outcome rows are filtered out, but marginals keep the full probabilities.
        expect(output.results.length).toBe(1);
        expect(output.marginals.length).toBe(13);
        for (let qubit = 0; qubit < 13; ++qubit) {
            if (qubit < 11) {
                expect(output.marginals[qubit].zero).toBeCloseTo(0.5, 10);
                expect(output.marginals[qubit].one).toBeCloseTo(0.5, 10);
            } else if (qubit === 11) {
                expect(output.marginals[qubit].zero).toBeCloseTo(0, 10);
                expect(output.marginals[qubit].one).toBeCloseTo(1, 10);
            } else {
                // Untouched qubit stays fixed |0>.
                expect(output.marginals[qubit]).toEqual({ zero: 1, one: 0 });
            }
        }
    });
});
