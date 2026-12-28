import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { App } from './app.ts';
import { GEOMETRY, qubitY } from './layout.ts';

let window: Window;

const dispatchFromHappyDom = (target: Element, event: unknown): void => {
    target.dispatchEvent(event as Event);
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

        expect(document.querySelectorAll('#gate-select option').length).toBe(15);
        expect(document.querySelectorAll('#world .gate').length).toBe(0);
        expect(document.querySelectorAll('#world line.wire').length).toBe(2);
        expect(document.getElementById('qubit-label')?.textContent).toBe('Qubits: 2');
        expect(document.getElementById('inspector')?.hidden).toBe(true);
        expect(document.getElementById('results')?.hidden).toBe(true);
    });

    it('places a gate by clicking a wire, edits it, deletes it, and undoes', () => {
        document.body.innerHTML = '<div id="app"></div>';
        const root = document.getElementById('app')!;
        new App(root);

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
        expect(inspector.textContent).toContain('Operation #1');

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

        expect(document.querySelectorAll('#world .gate').length).toBe(2);
        expect(document.getElementById('menu-dropdown')!.hidden).toBe(true);
        expect(document.querySelectorAll('#world line.wire').length).toBe(2);
    });
});
