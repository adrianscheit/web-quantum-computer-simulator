import { MAX_QUBITS, type GateName, type Operation } from '../core/domain.ts';
import { qubitStats } from '../core/validate.ts';

export const PROGRAM_VERSION = 2;

/** Versioned program document. Legacy `Operation[]` JSON is accepted on parse. */
export interface ProgramDocument {
    version: 2;
    qubits: number;
    operations: Operation[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const parseOperations = (value: unknown): Operation[] => {
    if (!Array.isArray(value)) {
        throw new Error('Program must contain an "operations" array');
    }
    return value.map((item, index) => {
        if (!isRecord(item)) {
            throw new Error(`Operation #${index + 1} must be an object`);
        }
        if (typeof item.gn !== 'string' || item.gn.length === 0) {
            throw new Error(`Operation #${index + 1}: "gn" must be a gate name`);
        }
        if (!Array.isArray(item.qi) || !item.qi.every((q) => typeof q === 'number' && Number.isInteger(q))) {
            throw new Error(`Operation #${index + 1}: "qi" must be an array of integers`);
        }
        if (item.text !== undefined && typeof item.text !== 'string') {
            throw new Error(`Operation #${index + 1}: "text" must be a string`);
        }
        const operation: Operation = { gn: item.gn as GateName, qi: [...item.qi] };
        if (item.text !== undefined) {
            operation.text = item.text;
        }
        return operation;
    });
};

/** Parse an already-decoded JSON value (legacy array or v2 object). */
export const parseProgramValue = (value: unknown): ProgramDocument => {
    if (Array.isArray(value)) {
        const operations = parseOperations(value);
        const { qubitsQuantity } = qubitStats(operations);
        const qubits = Math.max(1, qubitsQuantity);
        if (qubits > MAX_QUBITS) {
            throw new Error(`Program requires ${qubits} qubits, but the maximum is ${MAX_QUBITS}`);
        }
        return { version: PROGRAM_VERSION, qubits, operations };
    }
    if (isRecord(value) && value.version === PROGRAM_VERSION) {
        const declaredQubits = value.qubits;
        if (
            typeof declaredQubits !== 'number'
            || !Number.isInteger(declaredQubits)
            || declaredQubits < 1
            || declaredQubits > MAX_QUBITS
        ) {
            throw new Error(`"qubits" must be an integer from 1 to ${MAX_QUBITS}`);
        }
        return {
            version: PROGRAM_VERSION,
            qubits: declaredQubits,
            operations: parseOperations(value.operations),
        };
    }
    throw new Error('Unsupported program format: expected an array of operations or a version 2 program');
};

/** Parse JSON program text. Throws a descriptive Error on failure. */
export const parseProgramJson = (text: string): ProgramDocument => {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch (error) {
        throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    return parseProgramValue(value);
};

/** Serialize to the version-2 wire format. */
export const serializeProgram = (document: ProgramDocument, pretty: boolean = true): string => {
    const payload = {
        version: PROGRAM_VERSION,
        qubits: document.qubits,
        operations: document.operations,
    };
    return JSON.stringify(payload, null, pretty ? 2 : undefined);
};
