import { describe, expect, it } from 'bun:test';
import { ProgramStore, requiredQubits } from './store.ts';

const load = (store: ProgramStore, operations: { gn: 'H' | 'CX' | 'X'; qi: number[] }[], qubits = 2) => {
    store.loadProgram({ version: 2, qubits, operations }, true);
};

describe('ProgramStore', () => {
    it('derives required qubits', () => {
        expect(requiredQubits([])).toBe(0);
        expect(requiredQubits([{ gn: 'X', qi: [2] }])).toBe(3);
    });

    it('adds, updates, moves, and removes operations with qubit auto-growth', () => {
        const store = new ProgramStore();
        load(store, []);
        store.addOperation(0, { gn: 'H', qi: [0] });
        expect(store.getState().operations.length).toBe(1);
        expect(store.getState().qubits).toBe(2);

        store.addOperation(1, { gn: 'CX', qi: [0, 2] });
        expect(store.getState().qubits).toBe(3);

        store.updateOperation(0, { gn: 'X', qi: [0] });
        expect(store.getState().operations[0]).toEqual({ gn: 'X', qi: [0] });

        store.moveOperation(0, 1);
        expect(store.getState().operations.map((op) => op.gn)).toEqual(['CX', 'X']);

        store.removeOperation(1);
        expect(store.getState().operations.length).toBe(1);
    });

    it('complements the program and clears it', () => {
        const store = new ProgramStore();
        load(store, [
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
        ]);
        store.complement();
        expect(store.getState().operations.map((op) => op.gn)).toEqual(['H', 'CX', 'CX', 'H']);
        store.clear();
        expect(store.getState().operations).toEqual([]);
    });

    it('does not copy comments when complementing the program', () => {
        const store = new ProgramStore();
        store.loadProgram({
            version: 2,
            qubits: 2,
            operations: [
                { gn: 'COMMENT', qi: [0], text: 'note' },
                { gn: 'H', qi: [0] },
                { gn: 'COMMENT_ALL', qi: [], text: 'all' },
                { gn: 'CX', qi: [0, 1] },
            ],
        }, true);
        store.complement();
        expect(store.getState().operations.map((op) => op.gn)).toEqual([
            'COMMENT', 'H', 'COMMENT_ALL', 'CX', 'CX', 'H',
        ]);
        expect(store.getState().operations[0].text).toBe('note');
        expect(store.getState().operations[2].text).toBe('all');
    });

    it('manages qubit count and refuses to remove qubits in use', () => {
        const store = new ProgramStore();
        load(store, [{ gn: 'CX', qi: [0, 1] }], 2);
        expect(() => store.setQubits(1)).toThrow();
        store.addQubit();
        expect(store.getState().qubits).toBe(3);
        store.removeLastQubit();
        expect(store.getState().qubits).toBe(2);
        expect(() => store.removeLastQubit()).toThrow();
    });

    it('relocates an operation and changes its qubit mapping in one undo step', () => {
        const store = new ProgramStore();
        load(store, [
            { gn: 'H', qi: [0] },
            { gn: 'X', qi: [0] },
        ]);
        store.relocateOperation(1, 0, { gn: 'X', qi: [1] });
        expect(store.getState().operations).toEqual([
            { gn: 'X', qi: [1] },
            { gn: 'H', qi: [0] },
        ]);
        store.undo();
        expect(store.getState().operations).toEqual([
            { gn: 'H', qi: [0] },
            { gn: 'X', qi: [0] },
        ]);
        // No-op relocation does not add a history entry.
        store.relocateOperation(0, 0, { gn: 'H', qi: [0] });
        store.undo();
        expect(store.getState().operations).toEqual([{ gn: 'H', qi: [0] }, { gn: 'X', qi: [0] }]);
        expect(store.canUndo).toBe(false);
    });

    it('supports undo and redo snapshots', () => {
        const store = new ProgramStore();
        load(store, []);
        expect(store.canUndo).toBe(false);
        store.addOperation(0, { gn: 'H', qi: [0] });
        expect(store.canUndo).toBe(true);
        store.undo();
        expect(store.getState().operations).toEqual([]);
        expect(store.canRedo).toBe(true);
        store.redo();
        expect(store.getState().operations).toEqual([{ gn: 'H', qi: [0] }]);
        store.addOperation(1, { gn: 'X', qi: [0] });
        expect(store.canRedo).toBe(false);
    });

    it('notifies subscribers and keeps state immutable across mutations', () => {
        const store = new ProgramStore();
        const states: number[] = [];
        store.subscribe((state) => states.push(state.operations.length));
        load(store, []);
        store.addOperation(0, { gn: 'H', qi: [0] });
        const before = store.getState();
        store.addOperation(1, { gn: 'X', qi: [0] });
        expect(states).toEqual([0, 1, 2]);
        expect(before.operations.length).toBe(1);
    });

    it('reorders qubits and remaps all operations in one undo step', () => {
        const store = new ProgramStore();
        load(store, [
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 2] },
            { gn: 'X', qi: [1] },
        ], 3);
        store.moveQubit(0, 2);
        expect(store.getState().qubits).toBe(3);
        expect(store.getState().operations).toEqual([
            { gn: 'H', qi: [2] },
            { gn: 'CX', qi: [2, 1] },
            { gn: 'X', qi: [0] },
        ]);
        store.moveQubit(2, 1);
        expect(store.getState().operations).toEqual([
            { gn: 'H', qi: [1] },
            { gn: 'CX', qi: [1, 2] },
            { gn: 'X', qi: [0] },
        ]);
        store.undo();
        expect(store.getState().operations).toEqual([
            { gn: 'H', qi: [2] },
            { gn: 'CX', qi: [2, 1] },
            { gn: 'X', qi: [0] },
        ]);
        expect(() => store.moveQubit(0, 3)).toThrow();
    });

    it('removes a qubit and the operations using it, shifting higher indexes', () => {
        const store = new ProgramStore();
        load(store, [
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 2] },
            { gn: 'X', qi: [1] },
        ], 3);
        const removed = store.removeQubitAt(1);
        expect(removed).toBe(1);
        expect(store.getState().qubits).toBe(2);
        expect(store.getState().operations).toEqual([
            { gn: 'H', qi: [0] },
            { gn: 'CX', qi: [0, 1] },
        ]);
        store.undo();
        expect(store.getState().qubits).toBe(3);
        expect(store.getState().operations.length).toBe(3);
        store.removeQubitAt(0);
        store.removeQubitAt(0);
        expect(store.getState().qubits).toBe(1);
        expect(() => store.removeQubitAt(0)).toThrow();
    });

    it('rejects exceeding the maximum qubit limit', () => {
        const store = new ProgramStore();
        load(store, [], 1);
        expect(() => store.addOperation(0, { gn: 'X', qi: [20] })).toThrow();
    });
});
