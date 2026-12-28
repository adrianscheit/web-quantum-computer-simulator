import { C } from './c';

/** Compare two complex vectors element-wise with a tolerance. */
export const vectorsEquals = (a: C[], b: C[], maxError: number = 0.01): boolean => {
    if (a.length !== b.length) {
        return false;
    }
    for (let i = 0; i < a.length; ++i) {
        if (Math.abs(a[i].r - b[i].r) > maxError || Math.abs(a[i].i - b[i].i) > maxError) {
            return false;
        }
    }
    return true;
};
