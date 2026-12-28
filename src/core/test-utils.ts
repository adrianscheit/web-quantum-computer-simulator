import type { StateVector } from './state.ts';

export const stateEquals = (a: StateVector, b: StateVector, maxError: number = 1e-3): boolean => {
    if (a.re.length !== b.re.length) {
        return false;
    }
    for (let i = 0; i < a.re.length; ++i) {
        if (Math.abs(a.re[i] - b.re[i]) > maxError || Math.abs(a.im[i] - b.im[i]) > maxError) {
            return false;
        }
    }
    return true;
};

export const matrixEquals = (
    a: { re: Float64Array; im: Float64Array },
    b: { re: Float64Array; im: Float64Array },
    maxError: number = 1e-4,
): boolean => {
    if (a.re.length !== b.re.length) {
        return false;
    }
    for (let i = 0; i < a.re.length; ++i) {
        if (Math.abs(a.re[i] - b.re[i]) > maxError || Math.abs(a.im[i] - b.im[i]) > maxError) {
            return false;
        }
    }
    return true;
};
