import { C } from './c';
import { G } from './g';
import { gates } from './gates';
import { V } from './v';
import { vectorsEquals } from './test-utils';

/** Conjugate transpose (adjoint) of a gate: the inverse of any unitary gate. */
const adjoint = (g: G): G => {
    const matrix: C[] = [];
    for (let i = 0; i < g.widthAndHeight; ++i) {
        for (let j = 0; j < g.widthAndHeight; ++j) {
            const c = g.get(j, i);
            matrix.push(new C(c.r, -c.i));
        }
    }
    return new G(g.name, matrix);
};

const identityMatrix = (g: G): C[] => {
    const matrix: C[] = [];
    for (let i = 0; i < g.widthAndHeight; ++i) {
        for (let j = 0; j < g.widthAndHeight; ++j) {
            matrix.push(new C(i === j ? 1 : 0));
        }
    }
    return matrix;
};

describe('Gates tests', () => {
    it.each(gates)('%s gate is unitary (G * G† = I)', (g: G) => {
        expect(vectorsEquals(G.gatesMultiplication(g, adjoint(g)), identityMatrix(g))).toBeTruthy();
    });

    it.each(gates)('%s gate is reversible on every basis state', (g: G) => {
        const indexes = Array.from({ length: g.colspan }, (_, index) => index);
        for (let i = 0; i < g.widthAndHeight; ++i) {
            const startingVector = new V(V.newSimpleState(g.colspan, i));
            const transformed = startingVector.step(g, indexes);
            const restored = new V(transformed).step(adjoint(g), indexes);
            expect(vectorsEquals(startingVector.state, restored)).toBeTruthy();
        }
    });
});
