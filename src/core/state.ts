import { type QubitMarginals, type Result, MIN_RESULT_PROBABILITY } from './domain.ts';
import type { Gate } from './gates.ts';

/** State vector stored as split real/imaginary arrays. */
export interface StateVector {
    re: Float64Array;
    im: Float64Array;
}

/**
 * Extract gate-local basis index `oj` from global basis index `index`.
 * Qubit order follows the gate's argument order (first argument is the most significant local bit).
 */
export const takeBits = (index: number, qi: number[]): number => {
    let result = 0;
    for (const qubit of qi) {
        result <<= 1;
        if (index & (1 << qubit)) {
            result |= 1;
        }
    }
    return result;
};

/** Replace the bits at `qi` in `source` with the local basis index `oj`. */
export const setBits = (source: number, qi: number[], oj: number): number => {
    for (let i = qi.length - 1; i >= 0; --i, oj >>= 1) {
        if (oj & 1) {
            source |= 1 << qi[i];
        } else {
            source &= ~(1 << qi[i]);
        }
    }
    return source;
};

/** All-qubits-|0> state vector. */
export const newState = (qubitsQuantity: number): StateVector => {
    if (!Number.isInteger(qubitsQuantity) || qubitsQuantity < 0) {
        throw new Error(`Invalid qubit quantity: ${qubitsQuantity}`);
    }
    const size = 1 << qubitsQuantity;
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    re[0] = 1;
    return { re, im };
};

/** Zero-filled state vector with the same shape as `qubitsQuantity`. */
export const emptyState = (qubitsQuantity: number): StateVector => {
    const size = 1 << qubitsQuantity;
    return { re: new Float64Array(size), im: new Float64Array(size) };
};

/** Qubit values for a basis index; `values[0]` is qubit 0 (LSB). */
export const getQubitsValues = (stateIndex: number, qubitsQuantity: number): boolean[] => {
    const values: boolean[] = [];
    let index = stateIndex;
    for (let i = 0; i < qubitsQuantity; ++i) {
        values.push(Boolean(index & 1));
        index >>= 1;
    }
    return values;
};

/**
 * Apply `gate` on qubits `qi` from `input` into `output` (reused scratch buffer).
 * `input` and `output` must not alias. No per-amplitude allocations occur.
 */
export const applyGate = (gate: Gate, qi: number[], input: StateVector, output: StateVector): StateVector => {
    const length = input.re.length;
    const size = gate.size;
    const gateRe = gate.re;
    const gateIm = gate.im;
    for (let i = 0; i < length; ++i) {
        const oi = takeBits(i, qi);
        const gateRowOffset = oi * size;
        let sumRe = 0;
        let sumIm = 0;
        for (let oj = 0; oj < size; ++oj) {
            const j = setBits(i, qi, oj);
            const gr = gateRe[gateRowOffset + oj];
            const gi = gateIm[gateRowOffset + oj];
            const br = input.re[j];
            const bi = input.im[j];
            sumRe += br * gr - bi * gi;
            sumIm += br * gi + bi * gr;
        }
        output.re[i] = sumRe;
        output.im[i] = sumIm;
    }
    return output;
};

/**
 * Aggregate measurement outcomes from a state vector.
 * Preserves legacy behavior: drops zero-probability states, prepends a synthetic probability-1
 * row holding qubits that are constant across all outcomes, filters <= threshold, sorts descending.
 * Also reports how many non-zero outcomes were hidden by the threshold.
 * `expandValues` maps a state-vector row to full-program qubit values before constant detection, so
 * qubits that are not part of `state` (e.g. unused |0> qubits) still count as fixed constants.
 */
export const calcResultsDetailed = (
    state: StateVector,
    qubitsQuantity: number,
    minProbability: number = MIN_RESULT_PROBABILITY,
    expandValues?: (values: readonly (boolean | undefined)[]) => (boolean | undefined)[],
): { results: Result[]; hiddenOutcomes: number } => {
    const expand = expandValues ?? ((values: readonly (boolean | undefined)[]) => [...values]);
    const allResults: Result[] = [];
    for (let i = 0; i < state.re.length; ++i) {
        const probability = state.re[i] * state.re[i] + state.im[i] * state.im[i];
        if (probability) {
            allResults.push({ probability, values: expand(getQubitsValues(i, qubitsQuantity)) });
        }
    }
    const hiddenOutcomes = allResults.filter((result) => result.probability <= minProbability).length;
    if (allResults.length > 1) {
        const constantValues: (boolean | undefined)[] = [...allResults[0].values];
        for (let i = 0; i < constantValues.length; ++i) {
            for (let j = 1; j < allResults.length; ++j) {
                if (allResults[j].values[i] !== constantValues[i]) {
                    constantValues[i] = undefined;
                    break;
                }
            }
        }
        if (constantValues.some((value) => value !== undefined)) {
            allResults.unshift({ probability: 1, values: constantValues });
        }
    }
    return {
        results: allResults
            .filter((result) => result.probability > minProbability)
            .sort((a, b) => b.probability - a.probability),
        hiddenOutcomes,
    };
};

/** Aggregate measurement outcomes as a sorted list (see `calcResultsDetailed`). */
export const calcResults = (
    state: StateVector,
    qubitsQuantity: number,
    minProbability: number = MIN_RESULT_PROBABILITY,
): Result[] => calcResultsDetailed(state, qubitsQuantity, minProbability).results;

/**
 * Per-qubit marginal measurement probabilities summed over ALL non-zero amplitudes.
 * Unlike `calcResults` this ignores the low-probability threshold, so qubits that are 50/50 only
 * across many tiny outcomes (e.g. 11 H gates) still report accurate marginals.
 */
export const calcMarginals = (state: StateVector, qubitsQuantity: number): QubitMarginals[] => {
    const total = state.re.length;
    const marginals: QubitMarginals[] = [];
    for (let qubit = 0; qubit < qubitsQuantity; ++qubit) {
        const step = 1 << qubit;
        let zero = 0;
        let one = 0;
        for (let base = 0; base < total; base += step << 1) {
            for (let offset = 0; offset < step; ++offset) {
                const lo = base + offset;
                const hi = lo + step;
                const loRe = state.re[lo];
                const loIm = state.im[lo];
                zero += loRe * loRe + loIm * loIm;
                const hiRe = state.re[hi];
                const hiIm = state.im[hi];
                one += hiRe * hiRe + hiIm * hiIm;
            }
        }
        marginals.push({ zero, one });
    }
    return marginals;
};
