import type { GateName } from './domain.ts';

/** Quantum gate with a square row-major matrix stored as split real/imaginary typed arrays. */
export interface Gate {
    readonly name: GateName;
    readonly desc: string;
    /** Number of qubits the gate acts on. */
    readonly colspan: number;
    /** Matrix width/height: 2^colspan. */
    readonly size: number;
    readonly color: string;
    readonly re: Float64Array;
    readonly im: Float64Array;
}

type Entry = readonly [real: number, imag?: number];

const identityOf = (size: number): Entry[][] => {
    const rows: Entry[][] = [];
    for (let i = 0; i < size; ++i) {
        const row: Entry[] = [];
        for (let j = 0; j < size; ++j) {
            row.push([i === j ? 1 : 0, 0]);
        }
        rows.push(row);
    }
    return rows;
};

const single = (a: Entry, b: Entry, c: Entry, d: Entry): Entry[][] => [
    [a, b],
    [c, d],
];

const defineGate = (name: GateName, desc: string, rows: Entry[][], color?: string): Gate => {
    const size = rows.length;
    const colspan = Math.log2(size);
    if (!Number.isInteger(colspan) || size !== rows[0]?.length) {
        throw new Error(`The gate ${name} is invalid: matrix must be square with size 2^n, got ${size}`);
    }
    const re = new Float64Array(size * size);
    const im = new Float64Array(size * size);
    for (let i = 0; i < size; ++i) {
        for (let j = 0; j < size; ++j) {
            const [r, imPart = 0] = rows[i][j];
            re[i * size + j] = r;
            im[i * size + j] = imPart;
        }
    }
    const colors = ['#e2e8f0', '#bfdbfe', '#bbf7d0', '#fde68a'];
    return {
        name,
        desc,
        colspan,
        size,
        color: color ?? colors[colspan] ?? '#fecaca',
        re,
        im,
    };
};

const s = Math.SQRT1_2;

const X = defineGate('X', 'Pauli-X', single([0], [1], [1], [0]));
const Y = defineGate('Y', 'Pauli-Y', single([0], [0, -1], [0, 1], [0]));
const Z = defineGate('Z', 'Pauli-Z', single([1], [0], [0], [-1]));
const H = defineGate('H', 'Hadamard', single([s], [s], [s], [-s]));
const SP = defineGate('SP', 'Phase S', single([1], [0], [0], [0, 1]));
const T = defineGate('T', 'T (pi/8)', single([1], [0], [0], [s, s]));
const SQRT_X = defineGate(
    '√X',
    'Square root of Pauli-X',
    single([0.5, 0.5], [0.5, -0.5], [0.5, -0.5], [0.5, 0.5]),
);

const CX = defineGate('CX', 'Controlled NOT', [
    [[1], [0], [0], [0]],
    [[0], [1], [0], [0]],
    [[0], [0], [0], [1]],
    [[0], [0], [1], [0]],
]);
const CY = defineGate('CY', 'Controlled Y', [
    [[1], [0], [0], [0]],
    [[0], [1], [0], [0]],
    [[0], [0], [0], [0, -1]],
    [[0], [0], [0, 1], [0]],
]);
const CZ = defineGate('CZ', 'Controlled Z', [
    [[1], [0], [0], [0]],
    [[0], [1], [0], [0]],
    [[0], [0], [1], [0]],
    [[0], [0], [0], [-1]],
]);
const SWAP = defineGate('SWAP', 'SWAP', [
    [[1], [0], [0], [0]],
    [[0], [0], [1], [0]],
    [[0], [1], [0], [0]],
    [[0], [0], [0], [1]],
]);
const SQRT_SWAP = defineGate('√SWAP', 'Square root of SWAP', [
    [[1], [0], [0], [0]],
    [[0], [0.5, 0.5], [0.5, -0.5], [0]],
    [[0], [0.5, -0.5], [0.5, 0.5], [0]],
    [[0], [0], [0], [1]],
]);

const CCX_ROWS = identityOf(8);
// X on the last qubit when both controls are set.
CCX_ROWS[6] = [[0], [0], [0], [0], [0], [0], [0], [1]];
CCX_ROWS[7] = [[0], [0], [0], [0], [0], [0], [1], [0]];
const CCX = defineGate('CCX', 'Toffoli (CCX)', CCX_ROWS);

const CSWAP_ROWS = identityOf(8);
// Swap the last two qubits when the first control qubit is set.
CSWAP_ROWS[5] = [[0], [0], [0], [0], [0], [0], [1], [0]];
CSWAP_ROWS[6] = [[0], [0], [0], [0], [0], [1], [0], [0]];
const CSWAP = defineGate('CSWAP', 'Controlled SWAP', CSWAP_ROWS);

/** All gates in palette order. */
export const GATES: readonly Gate[] = [
    X, Y, Z, H, SP, T, SQRT_X,
    CX, CY, CZ, SWAP, SQRT_SWAP,
    CCX, CSWAP,
];

/** Gate name -> gate definition. */
export const gatesMap: ReadonlyMap<GateName, Gate> = new Map(GATES.map((gate) => [gate.name, gate]));

/** Adjoint (conjugate transpose); equals the inverse for any unitary gate. */
export const matrixMultiply = (left: Gate, right: Gate): { re: Float64Array; im: Float64Array } => {
    if (left.size !== right.size) {
        throw new Error('Different matrix sizes to multiply');
    }
    const size = left.size;
    const re = new Float64Array(size * size);
    const im = new Float64Array(size * size);
    for (let i = 0; i < size; ++i) {
        for (let j = 0; j < size; ++j) {
            let sumRe = 0;
            let sumIm = 0;
            for (let k = 0; k < size; ++k) {
                const ar = left.re[i * size + k];
                const ai = left.im[i * size + k];
                const br = right.re[k * size + j];
                const bi = right.im[k * size + j];
                sumRe += ar * br - ai * bi;
                sumIm += ar * bi + ai * br;
            }
            re[i * size + j] = sumRe;
            im[i * size + j] = sumIm;
        }
    }
    return { re, im };
};

export const adjoint = (gate: Gate): Gate => {
    const size = gate.size;
    const re = new Float64Array(size * size);
    const im = new Float64Array(size * size);
    for (let i = 0; i < size; ++i) {
        for (let j = 0; j < size; ++j) {
            re[i * size + j] = gate.re[j * size + i];
            im[i * size + j] = -gate.im[j * size + i];
        }
    }
    return { ...gate, re, im };
};
