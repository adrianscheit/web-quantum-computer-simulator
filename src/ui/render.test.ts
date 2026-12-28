import { describe, expect, it } from 'bun:test';
import type { Result } from '../core/domain.ts';
import { summarizeQubitResults } from './render.ts';

describe('qubit result summaries', () => {
    it('reads deterministic outcomes from a single row', () => {
        const results: Result[] = [{ probability: 1, values: [false, true] }];
        expect(summarizeQubitResults(results, 2)).toEqual([
            { zero: 1, one: 0 },
            { zero: 0, one: 1 },
        ]);
    });

    it('computes marginals from outcome rows without double-counting the synthetic constant row', () => {
        const results: Result[] = [
            { probability: 1, values: [undefined, undefined] },
            { probability: 0.5, values: [false, false] },
            { probability: 0.5, values: [true, true] },
        ];
        expect(summarizeQubitResults(results, 2)).toEqual([
            { zero: 0.5, one: 0.5 },
            { zero: 0.5, one: 0.5 },
        ]);
    });

    it('keeps fixed qubits at probability 1 alongside varying ones', () => {
        const results: Result[] = [
            { probability: 1, values: [true, undefined] },
            { probability: 0.25, values: [true, false] },
            { probability: 0.75, values: [true, true] },
        ];
        expect(summarizeQubitResults(results, 2)).toEqual([
            { zero: 0, one: 1 },
            { zero: 0.25, one: 0.75 },
        ]);
    });

    it('falls back to a fixed value when all outcome rows were filtered out', () => {
        const results: Result[] = [{ probability: 1, values: [false, undefined] }];
        expect(summarizeQubitResults(results, 2)).toEqual([
            { zero: 1, one: 0 },
            { zero: 0, one: 0 },
        ]);
    });
});
