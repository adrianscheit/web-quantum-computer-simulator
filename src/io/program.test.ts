import { describe, expect, it } from 'bun:test';
import { MAX_QUBITS } from '../core/domain.ts';
import { parseProgramJson, parseProgramValue, serializeProgram } from './program.ts';
import { buildShareUrl, decodeShareHash, encodeShareHash } from './share.ts';

describe('program format', () => {
    it('parses legacy Operation[] and derives qubit count', () => {
        const program = parseProgramJson('[{"gn":"H","qi":[0]},{"gn":"CX","qi":[0,1]}]');
        expect(program.version).toBe(2);
        expect(program.qubits).toBe(2);
        expect(program.operations).toEqual([
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
        ]);
    });

    it('parses and round-trips v2 documents', () => {
        const document = {
            version: 2 as const,
            qubits: 3,
            operations: [{ gn: 'CCX' as const, qi: [0, 1, 2] }],
        };
        const text = serializeProgram(document);
        expect(parseProgramJson(text)).toEqual(document);
        expect(parseProgramValue(JSON.parse(serializeProgram(document, false)))).toEqual(document);
    });

    it('parses and serializes comment text', () => {
        const document = {
            version: 2 as const,
            qubits: 2,
            operations: [
                { gn: 'COMMENT_ALL' as const, qi: [], text: 'spans all qubits' },
                { gn: 'COMMENT' as const, qi: [1], text: 'note on q1' },
            ],
        };
        expect(parseProgramJson(serializeProgram(document))).toEqual(document);
        expect(() => parseProgramValue([{ gn: 'COMMENT', qi: [0], text: 42 }])).toThrow('"text" must be a string');
    });

    it('accepts legacy programs with an unknown gate (validated later in the UI)', () => {
        const program = parseProgramValue([{ gn: 'NOPE', qi: [0] }]);
        expect(String(program.operations[0].gn)).toBe('NOPE');
    });

    it('rejects malformed programs with descriptive errors', () => {
        expect(() => parseProgramJson('not json')).toThrow('Invalid JSON');
        expect(() => parseProgramValue({ version: 2, qubits: 1 })).toThrow();
        expect(() => parseProgramValue([{ gn: 'H' }])).toThrow();
        expect(() => parseProgramValue([{ gn: 'X', qi: [0.5] }])).toThrow();
        expect(() => parseProgramValue({ version: 2, qubits: 0, operations: [] })).toThrow();
        expect(() => parseProgramValue({ version: 2, qubits: MAX_QUBITS + 1, operations: [] })).toThrow();
        expect(() => parseProgramValue([{ gn: 'X', qi: [MAX_QUBITS] }])).toThrow();
        expect(() => parseProgramValue({ version: 3, qubits: 1, operations: [] })).toThrow();
    });
});

describe('share links', () => {
    it('encodes and decodes a program through the URL hash', () => {
        const document = {
            version: 2 as const,
            qubits: 2,
            operations: [{ gn: '√X' as const, qi: [0] }],
        };
        const hash = encodeShareHash(document);
        expect(hash.startsWith('#p=')).toBe(true);
        expect(decodeShareHash(hash)).toEqual(document);
        expect(buildShareUrl(document, 'https://example.test/app/#old')).toBe(`https://example.test/app/${hash}`);
    });

    it('does not auto-run legacy program hashes or foreign hashes', () => {
        expect(decodeShareHash('#[{"gn":"H","qi":[0]}]')).toBeUndefined();
        expect(decodeShareHash('')).toBeUndefined();
        expect(decodeShareHash('#p=!!!not-base64!!!')).toBeUndefined();
    });
});
