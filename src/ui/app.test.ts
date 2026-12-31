import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { App } from './app.ts';
import { GEOMETRY, columnCenterX, qubitY } from './layout.ts';

let window: Window;

const dispatchFromHappyDom = (target: Element, event: unknown): boolean => {
    return target.dispatchEvent(event as Event);
};

const clickPointer = (target: Element, clientX: number, clientY: number): void => {
    for (const type of ['pointerdown', 'pointerup']) {
        dispatchFromHappyDom(target, new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 0,
        }));
    }
};

const clearProgram = (): void => {
    document.getElementById('btn-clear')!.click();
};

beforeAll(() => {
    window = new Window({ url: 'http://localhost/' });
    Object.assign(globalThis, {
        window: window as unknown as typeof globalThis.window,
        document: window.document,
        history: window.history,
        localStorage: window.localStorage,
        requestAnimationFrame: (() => 0) as typeof requestAnimationFrame,
        cancelAnimationFrame: (() => undefined) as typeof cancelAnimationFrame,
    });
    try {
        Object.defineProperty(globalThis, 'navigator', {
            value: window.navigator,
            configurable: true,
        });
    } catch {
        // Bun exposes a read-only navigator; the app only needs it for clipboard.
    }
});

afterAll(async () => {
    await window.happyDOM.close();
});

describe('App DOM smoke tests', () => {
    it('mounts the full-screen diagram with gate picker, wires, and toolbar', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);

        expect(document.querySelectorAll('#gate-select option').length).toBe(17);
        const gates = [...document.querySelectorAll('#world .gate')];
        expect(gates.map((gate) => gate.getAttribute('data-gate'))).toEqual(['COMMENT_ALL', 'COMMENT', 'H', 'CX']);
        expect(document.querySelectorAll('#world line.wire').length).toBe(2);
        expect(document.querySelectorAll('#world [data-qubit-index]').length).toBe(2);
        const inputLabels = [...document.querySelectorAll('#world .io-label.input-label')];
        expect(inputLabels.map((label) => label.textContent)).toEqual(['0 →', '0 →']);
        expect(document.querySelectorAll('#world .io-label.output-label').length).toBe(0);
        expect(document.getElementById('qubit-label')?.textContent).toBe('Qubits: 2');
        expect(document.getElementById('inspector')?.hidden).toBe(true);
        expect(document.getElementById('results')?.hidden).toBe(true);
    });

    it('loads the Bell example and auto-simulates it by default', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;

        class AutoWorker {
            static instances: AutoWorker[] = [];
            listeners: Record<string, Array<(event: unknown) => void>> = {};
            posted: Array<{ id: number; type: string; operations: unknown[]; qubitsQuantity: number }> = [];
            terminated = false;
            constructor() {
                AutoWorker.instances.push(this);
            }
            addEventListener(type: string, listener: (event: unknown) => void): void {
                (this.listeners[type] ??= []).push(listener);
            }
            postMessage(message: unknown): void {
                this.posted.push(message as { id: number; type: string; operations: unknown[]; qubitsQuantity: number });
            }
            terminate(): void {
                this.terminated = true;
            }
            emit(type: string, data: unknown): void {
                for (const listener of this.listeners[type] ?? []) {
                    listener({ data });
                }
            }
        }

        const previousWorker = (globalThis as { Worker?: unknown }).Worker;
        const windowWithWorker = window as unknown as { Worker?: unknown };
        const previousWindowWorker = windowWithWorker.Worker;
        (globalThis as { Worker?: unknown }).Worker = AutoWorker;
        windowWithWorker.Worker = AutoWorker;
        try {
            new App(root);
            expect(AutoWorker.instances.length).toBe(1);
            const worker = AutoWorker.instances[0];
            expect(worker.posted[0].type).toBe('start');
            expect(worker.posted[0].qubitsQuantity).toBe(2);
            expect(worker.posted[0].operations).toEqual([
                { gn: 'H', qi: [0] },
                { gn: 'CX', qi: [0, 1] },
            ]);
            expect(document.getElementById('sim-overlay')!.hidden).toBe(false);

            worker.emit('message', {
                type: 'result',
                id: worker.posted[0].id,
                results: [
                    { probability: 0.5, values: [false, false] },
                    { probability: 0.5, values: [true, true] },
                ],
                operationsQuantity: 2,
                simulatedOperations: 2,
                durationMs: 1,
                hiddenOutcomes: 0,
                marginals: [
                    { zero: 0.5, one: 0.5 },
                    { zero: 0.5, one: 0.5 },
                ],
            });
            expect(document.getElementById('sim-overlay')!.hidden).toBe(true);
            const results = document.getElementById('results')!;
            expect(results.hidden).toBe(false);
            expect(results.textContent).toContain('50%');
            expect(document.getElementById('btn-simulate')!.hidden).toBe(true);
        } finally {
            (globalThis as { Worker?: unknown }).Worker = previousWorker;
            windowWithWorker.Worker = previousWindowWorker;
        }
    });

    it('places a gate by clicking a wire, edits it, deletes it, and undoes', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'H';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        expect(gateSelect.value).toBe('H');
        expect(document.getElementById('hint')!.textContent).toContain('Placing H');

        const svg = document.getElementById('circuit')!;
        clickPointer(svg, GEOMETRY.left + GEOMETRY.columnWidth / 2, qubitY(0));

        expect(document.querySelectorAll('#world .gate').length).toBe(1);
        expect(document.querySelector('#world .gate')?.getAttribute('data-gate')).toBe('H');
        const inspector = document.getElementById('inspector')!;
        expect(inspector.hidden).toBe(false);
        expect(inspector.textContent).not.toContain('Operation #');
        expect(inspector.querySelector('[data-action="move-left"], [data-action="move-right"]')).toBeNull();

        // Change the gate type through the inspector.
        const inspectorGateSelect = inspector.querySelector<HTMLSelectElement>('select[data-field="gate"]')!;
        inspectorGateSelect.value = 'X';
        dispatchFromHappyDom(inspectorGateSelect, new window.Event('change', { bubbles: true }));
        expect(document.querySelector('#world .gate')?.getAttribute('data-gate')).toBe('X');

        // Delete and undo using toolbar buttons.
        inspector.querySelector<HTMLButtonElement>('[data-action="delete"]')!.click();
        expect(document.querySelectorAll('#world .gate').length).toBe(0);
        expect(inspector.hidden).toBe(true);

        dispatchFromHappyDom(
            document.getElementById('btn-undo')!,
            new window.MouseEvent('click', { bubbles: true }),
        );
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
        expect(document.querySelector('#world .gate')?.getAttribute('data-gate')).toBe('X');
    });

    it('previews and highlights the target position while a gate is armed for click placement', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'H';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        expect(document.querySelectorAll('#world .gate').length).toBe(0);

        const svg = document.getElementById('circuit')!;
        dispatchFromHappyDom(svg, new window.MouseEvent('pointermove', {
            bubbles: true,
            clientX: columnCenterX(1),
            clientY: qubitY(1),
        }));
        const ghost = document.querySelector('#world .gate.ghost.placement');
        expect(ghost?.getAttribute('data-gate')).toBe('H');
        expect(ghost?.getAttribute('data-op-index')).toBeNull();

        // Leaving the diagram removes the preview.
        dispatchFromHappyDom(svg, new window.Event('pointerleave'));
        expect(document.querySelector('#world .gate.ghost.placement')).toBeNull();

        // Hovering again and clicking places a real, selected gate and clears the preview.
        dispatchFromHappyDom(svg, new window.MouseEvent('pointermove', {
            bubbles: true,
            clientX: columnCenterX(1),
            clientY: qubitY(1),
        }));
        expect(document.querySelector('#world .gate.ghost.placement')).not.toBeNull();
        clickPointer(svg, columnCenterX(1), qubitY(1));
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
        expect(document.querySelector('#world .gate.ghost.placement')).toBeNull();
        expect(document.querySelector('#world .gate.selected')).not.toBeNull();
        expect(document.getElementById('inspector')!.hidden).toBe(false);
    });

    it('assigns multi-qubit arguments in click order and right-click cancels like Esc', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const svg = document.getElementById('circuit')!;
        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'CX';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));

        // First click only assigns the first argument (control = q1); no gate is added yet.
        clickPointer(svg, columnCenterX(0), qubitY(1));
        expect(document.querySelectorAll('#world .gate').length).toBe(0);
        expect(document.getElementById('hint')!.textContent).toContain('selected: q1');

        // Right-click on the editor cancels the armed placement like Esc (and suppresses the browser menu).
        const contextMenu = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
        const notCanceled = dispatchFromHappyDom(svg, contextMenu);
        expect(notCanceled).toBe(false);
        expect(gateSelect.value).toBe('');
        expect(document.getElementById('hint')!.textContent).not.toContain('Placing');

        // Clicking after cancel does not place anything because no gate is armed.
        clickPointer(svg, columnCenterX(0), qubitY(0));
        expect(document.querySelectorAll('#world .gate').length).toBe(0);

        // Arm CX again and click q1 then q0: argument order follows the click order, not row order.
        gateSelect.value = 'CX';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        clickPointer(svg, columnCenterX(0), qubitY(1));
        expect(document.querySelectorAll('#world .gate').length).toBe(0);
        clickPointer(svg, columnCenterX(0), qubitY(0));
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
        expect(document.querySelector('#world .gate')?.getAttribute('data-gate')).toBe('CX');
        const inspector = document.getElementById('inspector')!;
        expect(inspector.hidden).toBe(false);
        const arg0 = inspector.querySelector<HTMLSelectElement>('select[data-field="qi"][data-arg="0"]')!;
        const arg1 = inspector.querySelector<HTMLSelectElement>('select[data-field="qi"][data-arg="1"]')!;
        expect(arg0.value).toBe('1');
        expect(arg1.value).toBe('0');

        // Right-click clears the armed gate first, then clears the selection (same cascade as Escape).
        dispatchFromHappyDom(svg, new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
        expect(gateSelect.value).toBe('');
        expect(inspector.hidden).toBe(false);
        dispatchFromHappyDom(svg, new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
        expect(inspector.hidden).toBe(true);
    });

    it('shows a placement preview between existing gates without reflowing them', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const svg = document.getElementById('circuit')!;
        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'H';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        clickPointer(svg, columnCenterX(0), qubitY(0));
        clickPointer(svg, columnCenterX(1), qubitY(0));
        expect(document.querySelectorAll('#world .gate').length).toBe(2);

        gateSelect.value = 'X';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        // Point at column 0: the insertion index is between the two existing H gates.
        dispatchFromHappyDom(svg, new window.MouseEvent('pointermove', {
            bubbles: true,
            clientX: columnCenterX(0),
            clientY: qubitY(0),
        }));

        const ghost = document.querySelector('#world .gate.ghost.placement')!;
        expect(ghost).not.toBeNull();
        expect(ghost.getAttribute('data-gate')).toBe('X');
        const centerX = (gate: Element): number =>
            Number(gate.querySelector('rect')?.getAttribute('x')) + GEOMETRY.gateSize / 2;
        // Preview ghost sits on the boundary between the two columns.
        expect(centerX(ghost)).toBe(GEOMETRY.left + GEOMETRY.columnWidth);
        // Existing gates keep their committed positions while hovering.
        const existingCenters = [...document.querySelectorAll('#world .gate:not(.ghost)')].map(centerX);
        expect(existingCenters).toEqual([columnCenterX(0), columnCenterX(1)]);

        // Committing the placement reflows the circuit at the insertion point.
        clickPointer(svg, columnCenterX(0), qubitY(0));
        const committed = [...document.querySelectorAll('#world .gate:not(.ghost)')].map(centerX);
        expect(committed).toEqual([columnCenterX(0), columnCenterX(1), columnCenterX(2)]);
        expect([...document.querySelectorAll('#world .gate')].map((gate) => gate.getAttribute('data-gate')))
            .toEqual(['H', 'X', 'H']);
    });

    it('removes a dragged gate when dropped outside any valid place and can undo it', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const svg = document.getElementById('circuit')!;
        svg.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 2000, width: 2000, height: 2000,
            toJSON: () => ({}),
        }) as DOMRect;

        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'H';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        clickPointer(svg, columnCenterX(0), qubitY(0));
        expect(document.querySelectorAll('#world .gate').length).toBe(1);

        const gateEl = document.querySelector('#world .gate[data-op-index="0"]')!;
        const pointer = (type: string, clientX: number, clientY: number): unknown =>
            new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 7 });
        const dispatchOnWindow = (event: unknown): void => {
            dispatchFromHappyDom(window as unknown as Element, event);
        };
        dispatchFromHappyDom(gateEl, pointer('pointerdown', columnCenterX(0), qubitY(0)));
        // Move above the top wire, which is outside any valid drop target.
        dispatchOnWindow(pointer('pointermove', columnCenterX(0), 0));
        expect(document.querySelector('#world .gate.removing')).not.toBeNull();
        expect(document.querySelector('#world .gate.ghost')).toBeNull();
        expect(document.getElementById('hint')!.textContent).toContain('Release outside the circuit to remove');

        dispatchOnWindow(pointer('pointerup', columnCenterX(0), 0));
        expect(document.querySelectorAll('#world .gate').length).toBe(0);
        expect(document.getElementById('hint')!.classList.contains('danger')).toBe(false);

        dispatchFromHappyDom(
            document.getElementById('btn-undo')!,
            new window.MouseEvent('click', { bubbles: true }),
        );
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
    });

    it('places a new gate before the first gate when clicking left of the circuit grid', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const svg = document.getElementById('circuit')!;
        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'H';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        clickPointer(svg, columnCenterX(0), qubitY(0));
        clickPointer(svg, columnCenterX(1), qubitY(0));
        expect(document.querySelectorAll('#world .gate').length).toBe(2);

        gateSelect.value = 'X';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        const beforeStartX = GEOMETRY.left - 10;
        dispatchFromHappyDom(svg, new window.MouseEvent('pointermove', {
            bubbles: true,
            clientX: beforeStartX,
            clientY: qubitY(0),
        }));
        expect(document.querySelector('#world .gate.ghost.placement')).not.toBeNull();
        clickPointer(svg, beforeStartX, qubitY(0));

        const gates = [...document.querySelectorAll('#world .gate')];
        expect(gates.map((gate) => gate.getAttribute('data-gate'))).toEqual(['X', 'H', 'H']);
        expect(gates[0].classList.contains('selected')).toBe(true);
        expect(gates[0].classList.contains('ghost')).toBe(false);
    });

    it('rewires one connection of a multi-qubit gate on a vertical-only drag', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const svg = document.getElementById('circuit')!;
        svg.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 2000, width: 2000, height: 2000,
            toJSON: () => ({}),
        }) as DOMRect;

        dispatchFromHappyDom(
            document.getElementById('btn-add-qubit')!,
            new window.MouseEvent('click', { bubbles: true }),
        );
        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'CX';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        clickPointer(svg, columnCenterX(0), qubitY(0));
        clickPointer(svg, columnCenterX(0), qubitY(2));
        expect(document.querySelectorAll('#world .gate').length).toBe(1);

        const gateEl = document.querySelector('#world .gate[data-op-index="0"]')!;
        const pointer = (type: string, clientX: number, clientY: number): unknown =>
            new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 9 });
        const dispatchOnWindow = (event: unknown): void => {
            dispatchFromHappyDom(window as unknown as Element, event);
        };
        // Grab the target connection (q2) and drag it vertically to q1 without changing columns.
        dispatchFromHappyDom(gateEl, pointer('pointerdown', columnCenterX(0), qubitY(2)));
        dispatchOnWindow(pointer('pointermove', columnCenterX(0), qubitY(1)));
        dispatchOnWindow(pointer('pointerup', columnCenterX(0), qubitY(1)));

        const inspector = document.getElementById('inspector')!;
        expect(inspector.querySelector<HTMLSelectElement>('select[data-field="qi"][data-arg="0"]')?.value).toBe('0');
        expect(inspector.querySelector<HTMLSelectElement>('select[data-field="qi"][data-arg="1"]')?.value).toBe('1');
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
    });

    it('swaps two connections when a multi-qubit connection is dropped on another connection', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);
        clearProgram();

        const svg = document.getElementById('circuit')!;
        svg.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 2000, width: 2000, height: 2000,
            toJSON: () => ({}),
        }) as DOMRect;

        dispatchFromHappyDom(
            document.getElementById('btn-add-qubit')!,
            new window.MouseEvent('click', { bubbles: true }),
        );
        const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
        gateSelect.value = 'CX';
        dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
        clickPointer(svg, columnCenterX(0), qubitY(0));
        clickPointer(svg, columnCenterX(0), qubitY(2));
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
        expect(document.querySelector('#world .gate title')?.textContent).toContain('on q0, q2');

        const gateEl = document.querySelector('#world .gate[data-op-index="0"]')!;
        const pointer = (type: string, clientX: number, clientY: number): unknown =>
            new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 11 });
        const dispatchOnWindow = (event: unknown): void => {
            dispatchFromHappyDom(window as unknown as Element, event);
        };
        // Grab the target connection (q2) and drop it onto the control row (q0) in the same column.
        dispatchFromHappyDom(gateEl, pointer('pointerdown', columnCenterX(0), qubitY(2)));
        dispatchOnWindow(pointer('pointermove', columnCenterX(0), qubitY(0)));
        expect(document.querySelector('#world .gate.ghost title')?.textContent).toContain('on q2, q0');
        dispatchOnWindow(pointer('pointerup', columnCenterX(0), qubitY(0)));
        expect(document.querySelector('#world .gate title')?.textContent).toContain('on q2, q0');

        const inspector = document.getElementById('inspector')!;
        const selectedArg = (argument: number): string | undefined =>
            inspector.querySelector(`select[data-field="qi"][data-arg="${argument}"] option[selected]`)?.getAttribute('value')
            ?? undefined;
        expect(selectedArg(0)).toBe('2');
        expect(selectedArg(1)).toBe('0');
        expect(document.querySelectorAll('#world .gate').length).toBe(1);

        // The swap is one undo step.
        dispatchFromHappyDom(
            document.getElementById('btn-undo')!,
            new window.MouseEvent('click', { bubbles: true }),
        );
        expect(document.querySelectorAll('#world .gate').length).toBe(1);
        expect(document.querySelector('#world .gate title')?.textContent).toContain('on q0, q2');
    });

    it('drags qubit labels to reorder qubits and drops outside to remove a qubit', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);

        const svg = document.getElementById('circuit')!;
        svg.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 2000, width: 2000, height: 2000,
            toJSON: () => ({}),
        }) as DOMRect;

        const pointer = (type: string, clientX: number, clientY: number, pointerId: number): unknown =>
            new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId });
        const dispatchOnWindow = (event: unknown): void => {
            dispatchFromHappyDom(window as unknown as Element, event);
        };
        const titles = (): string[] =>
            [...document.querySelectorAll('#world .gate:not([data-gate="COMMENT"]):not([data-gate="COMMENT_ALL"]) title')]
                .map((title) => title.textContent ?? '');
        expect(titles()[0]).toContain('on q0');
        expect(titles()[1]).toContain('on q0, q1');

        // Drag q0 down onto the q1 row: qubits reorder (q0 -> q1, old q1 -> q0) and gates follow.
        const handle0 = document.querySelector('#world [data-qubit-index="0"]')!;
        dispatchFromHappyDom(handle0, pointer('pointerdown', 20, qubitY(0), 21));
        dispatchOnWindow(pointer('pointermove', 20, qubitY(1), 21));
        expect(document.getElementById('hint')!.textContent).toContain('Moving q0 to q1');
        expect(document.querySelector('#world .wire.qubit-drop-target')).not.toBeNull();
        expect(document.querySelector('#world .qubit-label.qubit-ghost')?.textContent).toBe('q0');
        dispatchOnWindow(pointer('pointerup', 20, qubitY(1), 21));
        expect(titles()[0]).toContain('on q1');
        expect(titles()[1]).toContain('on q1, q0');

        // Undo restores the original qubit order in one step.
        dispatchFromHappyDom(document.getElementById('btn-undo')!, new window.MouseEvent('click', { bubbles: true }));
        expect(titles()[0]).toContain('on q0');
        expect(titles()[1]).toContain('on q0, q1');

        // Drag q1 above the qubit rows: removes q1 and the gates using it.
        const handle1 = document.querySelector('#world [data-qubit-index="1"]')!;
        dispatchFromHappyDom(handle1, pointer('pointerdown', 20, qubitY(1), 23));
        dispatchOnWindow(pointer('pointermove', 20, qubitY(0) - GEOMETRY.rowHeight, 23));
        expect(document.getElementById('hint')!.classList.contains('danger')).toBe(true);
        dispatchOnWindow(pointer('pointerup', 20, qubitY(0) - GEOMETRY.rowHeight, 23));
        expect(document.getElementById('qubit-label')!.textContent).toBe('Qubits: 1');
        expect(document.querySelectorAll('#world line.wire').length).toBe(1);
        const remaining = titles();
        expect(remaining.length).toBe(1);
        expect(remaining[0]).toContain('H');
        expect(remaining[0]).toContain('on q0');

        // Removing a qubit is undoable too.
        dispatchFromHappyDom(document.getElementById('btn-undo')!, new window.MouseEvent('click', { bubbles: true }));
        expect(document.getElementById('qubit-label')!.textContent).toBe('Qubits: 2');
        expect(titles().length).toBe(2);
    });

    it('selects a qubit on click, shows qubit info in the panel, and deletes it with undo', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);

        const svg = document.getElementById('circuit')!;
        svg.getBoundingClientRect = () => ({
            x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 2000, width: 2000, height: 2000,
            toJSON: () => ({}),
        }) as DOMRect;
        const pointer = (type: string, clientX: number, clientY: number): unknown =>
            new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 31 });
        const dispatchOnWindow = (event: unknown): void => {
            dispatchFromHappyDom(window as unknown as Element, event);
        };

        // Click (no drag) on the q1 label opens the qubit panel.
        const handle1 = document.querySelector('#world [data-qubit-index="1"]')!;
        dispatchFromHappyDom(handle1, pointer('pointerdown', 20, qubitY(1)));
        dispatchOnWindow(pointer('pointerup', 20, qubitY(1)));

        const inspector = document.getElementById('inspector')!;
        expect(inspector.hidden).toBe(false);
        expect(inspector.textContent).toContain('Qubit');
        expect(inspector.textContent).toContain('q1');
        expect(inspector.textContent).toContain('Row 2 of 2');
        expect(inspector.textContent).toContain('CX');
        expect(document.querySelector('#world .qubit-label.selected')?.textContent).toBe('q1');
        expect(document.querySelector('#world .qubit-handle.selected .qubit-handle-ring')).not.toBeNull();
        expect(document.querySelector('#world line.wire.qubit-selected')).not.toBeNull();

        // Selecting a gate replaces the qubit panel and clears the qubit highlight.
        const gateEl = document.querySelector('#world .gate[data-gate="H"]')!;
        dispatchFromHappyDom(gateEl, new window.MouseEvent('click', { bubbles: true }));
        expect(inspector.textContent).toContain('Gate');
        expect(inspector.querySelector('select[data-field="gate"]')).not.toBeNull();
        expect(document.querySelector('#world .qubit-label.selected')).toBeNull();

        // Click q1 again and use the panel's delete button.
        const handleAgain = document.querySelector('#world [data-qubit-index="1"]')!;
        dispatchFromHappyDom(handleAgain, pointer('pointerdown', 20, qubitY(1)));
        dispatchOnWindow(pointer('pointerup', 20, qubitY(1)));
        inspector.querySelector<HTMLButtonElement>('[data-action="delete-qubit"]')!.click();
        expect(document.getElementById('qubit-label')!.textContent).toBe('Qubits: 1');
        expect(inspector.hidden).toBe(true);
        expect([...document.querySelectorAll('#world .gate')].map((gate) => gate.getAttribute('data-gate')))
            .toEqual(['COMMENT_ALL', 'COMMENT', 'H']);

        // Deleting from the panel is one undo step.
        dispatchFromHappyDom(document.getElementById('btn-undo')!, new window.MouseEvent('click', { bubbles: true }));
        expect(document.getElementById('qubit-label')!.textContent).toBe('Qubits: 2');
        expect([...document.querySelectorAll('#world .gate')].map((gate) => gate.getAttribute('data-gate')))
            .toEqual(['COMMENT_ALL', 'COMMENT', 'H', 'CX']);
    });

    it('shows many hidden very-low-probability outcomes as a note in results', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;

        class NoteWorker {
            static instances: NoteWorker[] = [];
            listeners: Record<string, Array<(event: unknown) => void>> = {};
            posted: Array<{ id: number }> = [];
            constructor() {
                NoteWorker.instances.push(this);
            }
            addEventListener(type: string, listener: (event: unknown) => void): void {
                (this.listeners[type] ??= []).push(listener);
            }
            postMessage(message: unknown): void {
                this.posted.push(message as { id: number });
            }
            terminate(): void { /* no-op */ }
            emit(type: string, data: unknown): void {
                for (const listener of this.listeners[type] ?? []) {
                    listener({ data });
                }
            }
        }

        const previousWorker = (globalThis as { Worker?: unknown }).Worker;
        (globalThis as { Worker?: unknown }).Worker = NoteWorker;
        try {
            new App(root);
            clearProgram();
            document.getElementById('btn-simulate')!.click();
            const worker = NoteWorker.instances[0];
            worker.emit('message', {
                type: 'result',
                id: worker.posted[0].id,
                results: [{ probability: 1, values: [false, false] }],
                operationsQuantity: 0,
                simulatedOperations: 0,
                durationMs: 1,
                hiddenOutcomes: 37,
                marginals: [
                    { zero: 1, one: 0 },
                    { zero: 1, one: 0 },
                ],
            });
            const results = document.getElementById('results')!;
            expect(results.textContent).toContain('37 more possible outcomes');
            expect(results.textContent).toContain('0.1%');
        } finally {
            (globalThis as { Worker?: unknown }).Worker = previousWorker;
        }
    });

    it('shows the Simulate button in the editor, blocks with a cancelable dialog, and hides it for fresh results', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;

        class FakeWorker {
            static instances: FakeWorker[] = [];
            listeners: Record<string, Array<(event: unknown) => void>> = {};
            posted: Array<{ id: number }> = [];
            terminated = false;
            constructor() {
                FakeWorker.instances.push(this);
            }
            addEventListener(type: string, listener: (event: unknown) => void): void {
                (this.listeners[type] ??= []).push(listener);
            }
            postMessage(message: unknown): void {
                this.posted.push(message as { id: number });
            }
            terminate(): void {
                this.terminated = true;
            }
            emit(type: string, data: unknown): void {
                for (const listener of this.listeners[type] ?? []) {
                    listener({ data });
                }
            }
        }

        const previousWorker = (globalThis as { Worker?: unknown }).Worker;
        (globalThis as { Worker?: unknown }).Worker = FakeWorker;
        try {
            new App(root);
            const simulateButton = document.getElementById('btn-simulate') as HTMLButtonElement;
            const overlay = document.getElementById('sim-overlay')!;
            expect(simulateButton.parentElement?.classList.contains('stage')).toBe(true);
            expect(simulateButton.hidden).toBe(false);
            expect(overlay.hidden).toBe(true);

            // Load an example and start a simulation: the editor is blocked by the progress dialog.
            dispatchFromHappyDom(
                document.getElementById('btn-menu')!,
                new window.MouseEvent('click', { bubbles: true }),
            );
            document.querySelector<HTMLButtonElement>('[data-example="bell"]')!.click();
            simulateButton.click();
            expect(overlay.hidden).toBe(false);
            expect(simulateButton.hidden).toBe(true);
            expect(FakeWorker.instances.length).toBe(1);
            const worker = FakeWorker.instances[0];

            // Cancel via the dialog button ends the block and shows the button again.
            dispatchFromHappyDom(
                document.getElementById('btn-cancel-sim')!,
                new window.MouseEvent('click', { bubbles: true }),
            );
            expect(overlay.hidden).toBe(true);
            expect(worker.terminated).toBe(true);
            expect(document.getElementById('results')!.hidden).toBe(false);
            expect(simulateButton.hidden).toBe(false);

            // Run again and deliver a result: fresh results hide the button.
            simulateButton.click();
            const activeWorker = FakeWorker.instances[1];
            activeWorker.emit('message', {
                type: 'result',
                id: activeWorker.posted[0].id,
                results: [{ probability: 1, values: [false, false] }],
                operationsQuantity: 2,
                simulatedOperations: 2,
                durationMs: 1,
                hiddenOutcomes: 0,
                marginals: [
                    { zero: 1, one: 0 },
                    { zero: 1, one: 0 },
                ],
            });
            expect(overlay.hidden).toBe(true);
            expect(document.getElementById('results')!.hidden).toBe(false);
            expect(document.getElementById('results')!.textContent).toContain('Results');
            expect(simulateButton.hidden).toBe(true);
            // Wire ends show the per-qubit result with probabilities.
            const outputLabels = [...document.querySelectorAll('#world .io-label.output-label')];
            expect(outputLabels.map((label) => label.textContent)).toEqual(['→ 0 (100%)', '→ 0 (100%)']);

            // Editing the program drops the results and brings the button back.
            dispatchFromHappyDom(
                document.getElementById('btn-undo')!,
                new window.MouseEvent('click', { bubbles: true }),
            );
            expect(document.getElementById('results')!.hidden).toBe(true);
            expect(document.querySelectorAll('#world .io-label.output-label').length).toBe(0);
            expect(simulateButton.hidden).toBe(false);
        } finally {
            (globalThis as { Worker?: unknown }).Worker = previousWorker;
        }
    });

    it('loads an example from the menu', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);

        dispatchFromHappyDom(
            document.getElementById('btn-menu')!,
            new window.MouseEvent('click', { bubbles: true }),
        );
        expect(document.getElementById('menu-dropdown')!.hidden).toBe(false);
        document.querySelector<HTMLButtonElement>('[data-example="bell"]')!.click();

        const gates = [...document.querySelectorAll('#world .gate')];
        expect(gates.map((gate) => gate.getAttribute('data-gate'))).toEqual(['COMMENT_ALL', 'COMMENT', 'H', 'CX']);
        expect(document.getElementById('menu-dropdown')!.hidden).toBe(true);
        expect(document.querySelectorAll('#world line.wire').length).toBe(2);
    });

    it('places comment gates, edits their text, and skips them when simulating', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;

        class CommentWorker {
            static instances: CommentWorker[] = [];
            listeners: Record<string, Array<(event: unknown) => void>> = {};
            posted: Array<{ id: number; operations: unknown[] }> = [];
            constructor() {
                CommentWorker.instances.push(this);
            }
            addEventListener(type: string, listener: (event: unknown) => void): void {
                (this.listeners[type] ??= []).push(listener);
            }
            postMessage(message: unknown): void {
                this.posted.push(message as { id: number; operations: unknown[] });
            }
            terminate(): void { /* no-op */ }
        }

        const previousWorker = (globalThis as { Worker?: unknown }).Worker;
        (globalThis as { Worker?: unknown }).Worker = CommentWorker;
        try {
            new App(root);
            clearProgram();

            const svg = document.getElementById('circuit')!;
            const gateSelect = document.getElementById('gate-select') as HTMLSelectElement;
            gateSelect.value = 'COMMENT';
            dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
            clickPointer(svg, columnCenterX(0), qubitY(0));

            const note = document.querySelector('#world .gate[data-gate="COMMENT"]');
            expect(note).not.toBeNull();
            expect(note?.querySelector('rect')?.getAttribute('fill')).toBe('#fef08a');
            const inspector = document.getElementById('inspector')!;
            const textInput = inspector.querySelector<HTMLInputElement>('input[data-field="text"]')!;
            expect(textInput.value).toBe('Comment');
            textInput.value = 'First note';
            dispatchFromHappyDom(textInput, new window.Event('change', { bubbles: true }));
            const updatedNote = document.querySelector('#world .gate[data-gate="COMMENT"]');
            expect(updatedNote?.querySelector('title')?.textContent).toContain('First note');

            gateSelect.value = 'COMMENT_ALL';
            dispatchFromHappyDom(gateSelect, new window.Event('change', { bubbles: true }));
            clickPointer(svg, columnCenterX(1), qubitY(1));
            const tallNote = document.querySelector('#world .gate[data-gate="COMMENT_ALL"]');
            expect(tallNote).not.toBeNull();
            expect(tallNote?.querySelector('text')?.getAttribute('transform')).toContain('rotate(-90');
            expect(inspector.querySelector('select[data-field="qi"]')).toBeNull();

            // Comments are stripped before reaching the simulation worker.
            dispatchFromHappyDom(
                document.getElementById('btn-simulate')!,
                new window.MouseEvent('click', { bubbles: true }),
            );
            expect(CommentWorker.instances.length).toBe(1);
            expect(CommentWorker.instances[0].posted[0].operations).toEqual([]);
        } finally {
            (globalThis as { Worker?: unknown }).Worker = previousWorker;
        }
    });
});
