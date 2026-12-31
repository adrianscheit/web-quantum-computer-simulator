import { describe, expect, it } from 'bun:test';
import { gatesMap } from './gates.ts';
import {
    applyGate, calcMarginals, calcResults, calcResultsDetailed, emptyState, getQubitsValues, newState, setBits, takeBits,
} from './state.ts';
import { stateEquals } from './test-utils.ts';

const gateState = (qubits: number, basis: number) => {
    const state = newState(qubits);
    state.re.fill(0);
    state.re[basis] = 1;
    return state;
};

describe('state helpers', () => {
    it('initializes |0...0>', () => {
        const state = newState(3);
        expect(state.re.length).toBe(8);
        expect(state.re[0]).toBe(1);
        expect(state.im.every((value) => value === 0)).toBe(true);
    });

    it('maps basis indexes to qubit values (qubit 0 is LSB)', () => {
        expect(getQubitsValues(0, 1)).toEqual([false]);
        expect(getQubitsValues(1, 1)).toEqual([true]);
        expect(getQubitsValues(0, 2)).toEqual([false, false]);
        expect(getQubitsValues(1, 2)).toEqual([true, false]);
        expect(getQubitsValues(2, 2)).toEqual([false, true]);
        expect(getQubitsValues(3, 2)).toEqual([true, true]);
    });

    it('takeBits matches legacy ordering', () => {
        expect(takeBits(0, [8, 5])).toBe(0);
        expect(takeBits(1, [0])).toBe(1);
        expect(takeBits(1, [1])).toBe(0);
        expect(takeBits(1, [0, 1])).toBe(2);
        expect(takeBits(1, [1, 0])).toBe(1);
        expect(takeBits(2, [0, 1])).toBe(1);
        expect(takeBits(2, [1, 0])).toBe(2);
        expect(takeBits(64, [6, 5])).toBe(2);
    });

    it('setBits matches legacy ordering', () => {
        expect(setBits(64, [2, 0], 0)).toBe(64);
        expect(setBits(64, [2, 0], 1)).toBe(65);
        expect(setBits(64, [2, 0], 2)).toBe(68);
        expect(setBits(64, [2, 0], 3)).toBe(69);
        expect(setBits(14, [3, 2, 1], 8)).toBe(0);
        expect(setBits(16, [4, 3], 1)).toBe(8);
    });
});

describe('applyGate', () => {
    it('applies X on a single qubit', () => {
        const x = gatesMap.get('X')!;
        const out = applyGate(x, [0], gateState(1, 0), emptyState(1));
        expect(stateEquals(out, gateState(1, 1))).toBe(true);
        const back = applyGate(x, [0], out, emptyState(1));
        expect(stateEquals(back, gateState(1, 0))).toBe(true);
    });

    it('applies CX with control/target ordering', () => {
        const cx = gatesMap.get('CX')!;
        expect(stateEquals(applyGate(cx, [0, 1], gateState(2, 0), emptyState(2)), gateState(2, 0))).toBe(true);
        expect(stateEquals(applyGate(cx, [0, 1], gateState(2, 1), emptyState(2)), gateState(2, 3))).toBe(true);
        expect(stateEquals(applyGate(cx, [0, 1], gateState(2, 2), emptyState(2)), gateState(2, 2))).toBe(true);
    });

    it('creates a Bell pair and computes probabilities', () => {
        const h = gatesMap.get('H')!;
        const cx = gatesMap.get('CX')!;
        let state = newState(2);
        state = applyGate(h, [0], state, emptyState(2));
        state = applyGate(cx, [0, 1], state, emptyState(2));
        const results = calcResults(state, 2);
        expect(results.length).toBe(2);
        for (const result of results) {
            expect(result.probability).toBeCloseTo(0.5, 6);
        }
        const values = results.map((result) => result.values.map((value) => (value ? '1' : '0')).join(''));
        expect(new Set(values)).toEqual(new Set(['00', '11']));
    });

    it('is unitary on H then H', () => {
        const h = gatesMap.get('H')!;
        const once = applyGate(h, [0], gateState(1, 0), emptyState(1));
        const twice = applyGate(h, [0], once, emptyState(1));
        expect(stateEquals(twice, gateState(1, 0))).toBe(true);
    });
});

describe('calcResults', () => {
    it('single basis outcome', () => {
        expect(calcResults(newState(1), 1)).toEqual([{ probability: 1, values: [false] }]);
        expect(calcResults(gateState(1, 1), 1)).toEqual([{ probability: 1, values: [true] }]);
    });

    it('drops outcomes at or below the threshold and counts hidden outcomes', () => {
        const state = newState(2);
        state.re.fill(0);
        state.re[0] = 1;
        state.re[3] = 0.05;
        const detailed = calcResultsDetailed(state, 2, 0.02);
        expect(detailed.results.length).toBe(1);
        expect(detailed.results[0].probability).toBe(1);
        expect(detailed.results[0].values).toEqual([false, false]);
        expect(detailed.hiddenOutcomes).toBe(1);
        // The lowered default threshold keeps this 0.25% outcome visible.
        expect(calcResults(state, 2).length).toBe(2);
    });

    it('prepends a synthetic probability-1 row for constant qubits', () => {
        const state = newState(2);
        state.re.fill(0);
        state.re[1] = Math.SQRT1_2;
        state.re[3] = Math.SQRT1_2;
        const results = calcResults(state, 2);
        expect(results[0]).toEqual({ probability: 1, values: [true, undefined] });
        expect(results.length).toBe(3);
    });

    it('detects constant qubits from expanded rows even when all outcomes are filtered out', () => {
        const state = newState(1);
        state.re.fill(0);
        state.re[0] = Math.SQRT1_2;
        state.re[1] = Math.SQRT1_2;
        const detailed = calcResultsDetailed(state, 1, 0.6, (values) => [...values, false]);
        expect(detailed.results).toEqual([{ probability: 1, values: [undefined, false] }]);
        expect(detailed.hiddenOutcomes).toBe(2);
    });
});

describe('calcMarginals', () => {
    it('reports fixed qubits from a basis state', () => {
        expect(calcMarginals(newState(2), 2)).toEqual([
            { zero: 1, one: 0 },
            { zero: 1, one: 0 },
        ]);
        expect(calcMarginals(gateState(2, 1), 2)).toEqual([
            { zero: 0, one: 1 },
            { zero: 1, one: 0 },
        ]);
    });

    it('reports 50/50 marginals for a Bell pair', () => {
        const h = gatesMap.get('H')!;
        const cx = gatesMap.get('CX')!;
        let state = newState(2);
        state = applyGate(h, [0], state, emptyState(2));
        state = applyGate(cx, [0, 1], state, emptyState(2));
        for (const marginal of calcMarginals(state, 2)) {
            expect(marginal.zero).toBeCloseTo(0.5, 10);
            expect(marginal.one).toBeCloseTo(0.5, 10);
        }
    });

    it('includes outcomes below the results threshold in the marginals', () => {
        const state = newState(11);
        state.re.fill(Math.SQRT1_2 ** 11);
        const marginals = calcMarginals(state, 11);
        expect(marginals.length).toBe(11);
        for (const marginal of marginals) {
            expect(marginal.zero).toBeCloseTo(0.5, 10);
            expect(marginal.one).toBeCloseTo(0.5, 10);
        }
    });
});
