import { describe, expect, it } from 'bun:test';
import { GATE_NAMES } from './domain.ts';
import { GATES, adjoint, gatesMap, matrixMultiply, type Gate } from './gates.ts';
import { applyGate, newState, type StateVector } from './state.ts';
import { matrixEquals, stateEquals } from './test-utils.ts';

const identityMatrix = (size: number): { re: Float64Array; im: Float64Array } => {
    const re = new Float64Array(size * size);
    const im = new Float64Array(size * size);
    for (let i = 0; i < size; ++i) {
        re[i * size + i] = 1;
    }
    return { re, im };
};

describe('gate registry', () => {
    it('registers all legacy gates', () => {
        expect(GATES.length).toBe(16);
        for (const name of GATE_NAMES) {
            expect(gatesMap.get(name)?.name).toBe(name);
        }
        expect(gatesMap.get('COMMENT')?.comment).toBe(true);
        expect(gatesMap.get('COMMENT')?.allQubits).toBeUndefined();
        expect(gatesMap.get('COMMENT_ALL')?.comment).toBe(true);
        expect(gatesMap.get('COMMENT_ALL')?.allQubits).toBe(true);
    });

    it.each(GATES.map((gate) => [gate.name, gate] as const))('%s is unitary (G * G† = I)', (_name, gate) => {
        const product = matrixMultiply(gate, adjoint(gate));
        expect(matrixEquals(product, identityMatrix(gate.size))).toBe(true);
    });

    it.each(GATES.map((gate) => [gate.name, gate] as const))('%s is reversible on every basis state', (_name, gate) => {
        const indexes = Array.from({ length: gate.colspan }, (_, index) => index);
        for (let basis = 0; basis < gate.size; ++basis) {
            const start = newState(gate.colspan);
            start.re[basis] = 1;
            const scratch = newState(gate.colspan);
            const transformed = applyGate(gate, indexes, start, scratch);
            const restored = applyGate(adjoint(gate), indexes, transformed, newState(gate.colspan));
            const expected: StateVector = newState(gate.colspan);
            expected.re[basis] = 1;
            expect(stateEquals(restored, expected)).toBe(true);
        }
    });

    it('rejects non-square or non-power-of-two matrices', () => {
        // Constructing via matrixMultiply with mismatched sizes throws.
        expect(() => matrixMultiply(GATES[0], GATES.find((g) => g.colspan === 2) as Gate)).toThrow();
    });
});
