import {
    cloneOperation, MAX_QUBITS, MIN_RESULT_PROBABILITY, type GateName, type Operation, type QubitMarginals, type Result,
} from '../core/domain.ts';
import { GATES, gatesMap, type Gate } from '../core/gates.ts';
import { validateProgram, type ValidatedOperation } from '../core/validate.ts';
import { EXAMPLES } from '../io/examples.ts';
import { parseProgramJson, serializeProgram, type ProgramDocument } from '../io/program.ts';
import { buildShareUrl, decodeShareHash } from '../io/share.ts';
import { clearSavedProgram, isPersistenceEnabled, loadSavedProgram, saveProgram } from '../io/storage.ts';
import { runSimulation, type SimulationHandle } from '../worker/client.ts';
import { sameOperation, rewriteDraggedOperation } from './edit.ts';
import { helpHtml } from './help.ts';
import {
    GEOMETRY, boundaryCenterX, columnCenterX, computeLayout, findMoveTarget, insertionIndexForColumn, isValidDropPoint,
    previewBoundaryColumn, pointToColumn, pointToQubit, qubitY, type CircuitLayout, type LayoutGate,
} from './layout.ts';
import { PanZoom } from './panzoom.ts';
import { renderCircuit, type GhostPreview } from './render.ts';
import { ProgramStore, type ProgramState } from './store.ts';
import { APP_TEMPLATE, escapeHtml, qubitRoleLabel } from './template.ts';

interface SimulationResultData {
    results: Result[];
    operationsQuantity: number;
    simulatedOperations: number;
    durationMs: number;
    hiddenOutcomes: number;
    marginals: QubitMarginals[];
    qubitsQuantity: number;
    usedQubits: boolean[];
}

type SimulationStatus = 'idle' | 'running' | 'done' | 'error' | 'canceled';

interface SimulationState {
    status: SimulationStatus;
    progress: number;
    result?: SimulationResultData;
    error?: string;
}

interface GateDragPreview {
    targetIndex: number;
    operation: Operation;
    /** Ghost drawn between columns without reflowing the circuit. */
    ghost?: LayoutGate;
    x?: number;
    remove?: boolean;
}

interface GateDragState {
    pointerId: number;
    fromIndex: number;
    startClientX: number;
    startClientY: number;
    startWorldX: number;
    startWorldY: number;
    startColumn: number;
    startQubitRow: number;
    /** Multi-qubit gate: argument whose connection is under the pointer at drag start. */
    dragArgIndex?: number;
    original: Operation;
    qubits: number;
    moved: boolean;
    preview?: GateDragPreview;
}

interface QubitDragState {
    pointerId: number;
    from: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    target?: number;
    remove?: boolean;
}

interface PlacementPreview {
    ghost: LayoutGate;
    qubits: number;
    insertIndex: number;
    x: number;
}

interface PlacementPlan {
    ok: true;
    qubits: number;
    insertIndex: number;
    operation: Operation;
    ghost: LayoutGate;
    x: number;
}

type PlacementAttempt = PlacementPlan | { ok: false; error: string } | undefined;

const byId = <T extends Element = HTMLElement>(id: string): T => {
    const element = document.getElementById(id);
    if (!element) {
        throw new Error(`Missing element #${id}`);
    }
    return element as unknown as T;
};

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const samePreview = (a: GateDragPreview, b: GateDragPreview): boolean =>
    a.targetIndex === b.targetIndex
    && a.remove === b.remove
    && a.x === b.x
    && sameOperation(a.operation, b.operation);

const formatProbability = (probability: number): string => {
    const percent = probability * 100;
    const text = percent >= 10 ? percent.toFixed(1) : percent.toFixed(2);
    return `${text.replace(/\.0+$/u, '').replace(/(\.\d*?)0+$/u, '$1')}%`;
};

export class App {
    private readonly store = new ProgramStore();
    private readonly svg: SVGSVGElement;
    private readonly world: SVGGElement;
    private readonly panZoom: PanZoom;
    private selectedIndex: number | undefined;
    /** Qubit row selected for the qubit panel (mutually exclusive with `selectedIndex`). */
    private selectedQubit: number | undefined;
    private activeGate: GateName | undefined;
    /** Qubits chosen so far (in click order) for an armed multi-qubit gate. */
    private placementArgs: number[] = [];
    private suppressGateClick = false;
    private gateDrag: GateDragState | undefined;
    private qubitDrag: QubitDragState | undefined;
    private qubitDragListeners:
        | { move: (event: PointerEvent) => void; up: (event: PointerEvent) => void; cancel: (event: PointerEvent) => void }
        | undefined;
    private placementPreview: PlacementPreview | undefined;
    private gateDragListeners:
        | { move: (event: PointerEvent) => void; up: (event: PointerEvent) => void; cancel: (event: PointerEvent) => void }
        | undefined;
    private simulation: SimulationState = { status: 'idle', progress: 0 };
    private simulationHandle: SimulationHandle | undefined;
    /** Incremented on every program mutation so stale results can be dropped. */
    private programRevision = 0;
    /** Program revision the displayed results were computed from. */
    private resultRevision = -1;
    private persistEnabled = isPersistenceEnabled();
    private toastTimer: number | undefined;
    private layout: CircuitLayout | undefined;

    constructor(root: HTMLElement) {
        root.innerHTML = APP_TEMPLATE;
        this.svg = byId<SVGSVGElement>('circuit');
        this.world = byId<SVGGElement>('world');
        this.buildGatePicker();
        this.buildExamples();
        this.panZoom = new PanZoom(this.svg, this.world, {
            onBackgroundClick: (clientX, clientY) => this.handleBackgroundClick(clientX, clientY),
        });
        this.bindEvents();
        this.store.subscribe(() => this.handleStoreChange());
        const autoSimulate = this.initializeProgram();
        this.updateHint();
        requestAnimationFrame(() => this.fitView());
        if (autoSimulate && this.canUseWorker()) {
            this.simulate();
        }
    }

    private canUseWorker(): boolean {
        return typeof window !== 'undefined'
            && typeof (window as unknown as { Worker?: unknown }).Worker === 'function';
    }

    private documentState(): ProgramDocument {
        const state = this.store.getState();
        return {
            version: 2,
            qubits: state.qubits,
            operations: state.operations.map(cloneOperation),
        };
    }

    private buildGatePicker(): void {
        const select = byId<HTMLSelectElement>('gate-select');
        select.replaceChildren();
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Place gate…';
        select.append(placeholder);
        const groups: Array<{ label: string; match: (gate: Gate) => boolean }> = [
            { label: 'Single-qubit', match: (gate) => gate.colspan === 1 && !gate.comment },
            { label: 'Two-qubit', match: (gate) => gate.colspan === 2 && !gate.comment },
            { label: 'Three-qubit', match: (gate) => gate.colspan === 3 && !gate.comment },
            { label: 'Comments (no effect)', match: (gate) => gate.comment === true },
        ];
        for (const group of groups) {
            const optgroup = document.createElement('optgroup');
            optgroup.label = group.label;
            for (const gate of GATES.filter(group.match)) {
                const option = document.createElement('option');
                option.value = gate.name;
                option.textContent = `${gate.name} — ${gate.desc}`;
                option.title = `${gate.desc} (${gate.allQubits ? 'all qubits' : `${gate.colspan} qubit${gate.colspan === 1 ? '' : 's'}`})`;
                optgroup.append(option);
            }
            if (optgroup.children.length > 0) {
                select.append(optgroup);
            }
        }
    }

    private buildExamples(): void {
        const list = byId('example-list');
        list.replaceChildren();
        for (const example of EXAMPLES) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'dropdown-item';
            button.dataset.example = example.id;
            button.title = example.description;
            button.textContent = example.name;
            list.append(button);
        }
    }

    /** Loads a shared/saved program or the default Bell example. Returns true for the default example. */
    private initializeProgram(): boolean {
        const hash = window.location.hash;
        const shared = decodeShareHash(hash);
        let loaded = false;
        let autoSimulate = false;
        if (shared) {
            try {
                this.store.loadProgram(shared, true);
                history.replaceState(null, '', window.location.pathname + window.location.search);
                this.showToast('Loaded shared circuit');
                loaded = true;
            } catch (error) {
                this.showToast(`Invalid share link: ${errorMessage(error)}`);
            }
        }
        if (!loaded && this.persistEnabled) {
            const saved = loadSavedProgram();
            if (saved) {
                try {
                    this.store.loadProgram(parseProgramJson(saved), true);
                    loaded = true;
                } catch {
                    clearSavedProgram();
                    this.persistEnabled = false;
                }
            }
        }
        if (!loaded) {
            const example = EXAMPLES.find((item) => item.id === 'bell') ?? EXAMPLES[0];
            if (example) {
                try {
                    this.store.loadProgram({
                        version: 2,
                        qubits: example.qubits,
                        operations: example.operations.map(cloneOperation),
                    }, true);
                    autoSimulate = true;
                } catch {
                    // Keep the empty default program if the example somehow fails to load.
                }
            }
        }
        byId<HTMLInputElement>('chk-persist').checked = this.persistEnabled;
        this.renderAll();
        return autoSimulate;
    }

    private handleStoreChange(): void {
        this.programRevision += 1;
        // Any program change invalidates displayed results; drop them rather than showing stale data.
        if (this.simulation.status !== 'idle' && this.simulation.status !== 'running') {
            this.simulation = { status: 'idle', progress: 0 };
            this.resultRevision = -1;
        }
        const state = this.store.getState();
        this.placementPreview = undefined;
        if (this.selectedIndex !== undefined && this.selectedIndex >= state.operations.length) {
            this.selectedIndex = undefined;
        }
        if (this.selectedQubit !== undefined && this.selectedQubit >= state.qubits) {
            this.selectedQubit = undefined;
        }
        if (this.persistEnabled) {
            saveProgram(serializeProgram(this.documentState(), false));
        }
        this.renderAll();
    }

    private renderAll(): void {
        const state = this.store.getState();
        const baseLayout = computeLayout(state.operations, state.qubits);
        this.layout = baseLayout;
        const placement = this.activeGate ? this.placementPreview : undefined;
        const dragPreview = this.gateDrag?.preview;
        let ghost: GhostPreview | undefined;
        if (placement) {
            ghost = { gate: placement.ghost, x: placement.x, placement: true };
        } else if (dragPreview && !dragPreview.remove && dragPreview.ghost) {
            ghost = { gate: dragPreview.ghost, x: dragPreview.x };
        }
        // A placement can grow the qubit count; extra rows are drawn as dashed preview wires
        // without reflowing any existing gate.
        const previewQubits = placement ? Math.max(state.qubits, placement.qubits) : state.qubits;
        const displayLayout = previewQubits === state.qubits
            ? baseLayout
            : computeLayout(state.operations, previewQubits);
        const freshResult = this.isResultsFresh() ? this.simulation.result : undefined;
        this.svg.classList.toggle('placement-active', this.activeGate !== undefined);
        renderCircuit(this.world, displayLayout, {
            selectedIndex: this.selectedIndex,
            selectedQubit: this.selectedQubit,
            drag: dragPreview
                ? { fromIndex: this.gateDrag?.fromIndex ?? dragPreview.targetIndex, remove: dragPreview.remove }
                : undefined,
            ghost,
            baseQubits: state.qubits,
            qubitResults: freshResult ? freshResult.marginals : undefined,
            qubitDrag: this.qubitDrag?.moved
                ? { from: this.qubitDrag.from, to: this.qubitDrag.target, remove: this.qubitDrag.remove }
                : undefined,
        });
        this.renderToolbar(state);
        this.renderGatePicker();
        this.updateHint();
        this.renderInspector(state);
        this.renderResults();
        this.renderSimulationDialog();
    }

    /** True when the displayed results were computed from the current program. */
    private isResultsFresh(): boolean {
        return this.simulation.status === 'done'
            && this.simulation.result !== undefined
            && this.resultRevision === this.programRevision;
    }

    private renderToolbar(state: ProgramState): void {
        const simulateButton = byId<HTMLButtonElement>('btn-simulate');
        const running = this.simulation.status === 'running';
        simulateButton.disabled = running;
        // The button is only offered when no up-to-date results are on screen.
        simulateButton.hidden = running || this.isResultsFresh();
        const simulateLabel = simulateButton.querySelector('.btn-label');
        if (simulateLabel) {
            simulateLabel.textContent = 'Simulate';
        }
        byId('qubit-label').textContent = `Qubits: ${state.qubits}`;
        byId<HTMLButtonElement>('btn-undo').disabled = !this.store.canUndo;
        byId<HTMLButtonElement>('btn-redo').disabled = !this.store.canRedo;
        byId<HTMLButtonElement>('btn-complement').disabled = state.operations.length === 0;
        byId<HTMLButtonElement>('btn-add-qubit').disabled = state.qubits >= MAX_QUBITS;
        byId<HTMLButtonElement>('btn-remove-qubit').disabled = state.qubits <= 1;
    }

    private renderGatePicker(): void {
        const select = byId<HTMLSelectElement>('gate-select');
        select.value = this.activeGate ?? '';
    }

    private updateHint(): void {
        const hint = byId('hint');
        hint.classList.remove('danger');
        if (this.qubitDrag?.moved) {
            if (this.qubitDrag.remove) {
                hint.textContent = `Release outside the qubit rows to remove q${this.qubitDrag.from} — move back onto a row to keep it.`;
                hint.classList.add('active', 'danger');
            } else {
                const target = this.qubitDrag.target ?? this.qubitDrag.from;
                hint.textContent = `Moving q${this.qubitDrag.from} to q${target} — release outside the qubit rows to remove it.`;
                hint.classList.add('active');
            }
        } else if (this.gateDrag?.preview?.remove) {
            hint.textContent = 'Release outside the circuit to remove this gate — move back onto a wire to keep it.';
            hint.classList.add('active', 'danger');
        } else if (this.gateDrag && this.gateDrag.original.qi.length > 1) {
            hint.textContent = 'Drag a connection up/down to rewire or swap it with another connection, '
                + 'or left/right to move the whole gate. Release outside the circuit to remove it.';
            hint.classList.add('active');
        } else if (this.activeGate) {
            const gate = gatesMap.get(this.activeGate);
            const pending = this.placementArgs.length;
            const total = gate?.colspan ?? 1;
            const role = qubitRoleLabel(gate?.name, pending);
            const chosen = this.placementArgs.map((qubit) => `q${qubit}`).join(', ');
            const step = total > 1
                ? ` — click the ${role} wire (${pending + 1}/${total}${chosen ? `; selected: ${chosen}` : ''}).`
                : ' — click a wire to place it.';
            hint.textContent = `Placing ${this.activeGate}${gate ? ` (${gate.desc})` : ''}${step} `
                + 'Right-click or Esc to cancel.';
            hint.classList.add('active');
        } else {
            hint.textContent = 'Choose a gate above, then click a wire to place it (multi-qubit gates: click '
                + 'each qubit in order). Drag gates or qubit labels to move them (drag off the circuit to '
                + 'delete) · drag background to pan · scroll to zoom.';
            hint.classList.remove('active');
        }
    }

    private fitView(attempt: number = 0): void {
        const rect = this.svg.getBoundingClientRect();
        if ((rect.width < 20 || rect.height < 20) && attempt < 5) {
            requestAnimationFrame(() => this.fitView(attempt + 1));
            return;
        }
        const state = this.store.getState();
        const layout = computeLayout(state.operations, state.qubits);
        this.layout = layout;
        this.panZoom.fit(layout.width, layout.height);
    }

    private renderInspector(state: ProgramState): void {
        const panel = byId('inspector');
        if (this.selectedQubit !== undefined) {
            if (this.selectedQubit >= state.qubits) {
                this.selectedQubit = undefined;
            } else {
                this.renderQubitInspector(panel, state, this.selectedQubit);
                return;
            }
        }
        if (this.selectedIndex === undefined || !state.operations[this.selectedIndex]) {
            panel.hidden = true;
            panel.replaceChildren();
            return;
        }
        const index = this.selectedIndex;
        const operation = state.operations[index];
        const validated = validateProgram([operation], state.qubits)[0];
        const gate = validated.gate;
        const gateOptions = [
            ...(gate ? [] : [`<option value="${escapeHtml(operation.gn)}" selected>${escapeHtml(operation.gn)} (unknown)</option>`]),
            ...GATES.map((item) =>
                `<option value="${escapeHtml(item.name)}"${item.name === operation.gn ? ' selected' : ''}>`
                + `${escapeHtml(item.name)} — ${escapeHtml(item.desc)}</option>`),
        ].join('');
        const argumentCount = gate ? (gate.allQubits ? 0 : gate.colspan) : operation.qi.length;
        const rows = Array.from({ length: argumentCount }, (_, argumentIndex) => {
            const current = operation.qi[argumentIndex];
            const options: string[] = [];
            if (current !== undefined && (current < 0 || current >= state.qubits)) {
                options.push(`<option value="${current}" selected>q${current} (out of range)</option>`);
            }
            for (let qubit = 0; qubit < state.qubits; ++qubit) {
                options.push(`<option value="${qubit}"${current === qubit ? ' selected' : ''}>q${qubit}</option>`);
            }
            return `<label class="field"><span>${escapeHtml(qubitRoleLabel(gate?.name, argumentIndex))}</span>`
                + `<select data-field="qi" data-arg="${argumentIndex}">${options.join('')}</select></label>`;
        }).join('');
        const commentField = gate?.comment
            ? `<label class="field"><span>Text</span><input type="text" data-field="text" maxlength="400"`
                + ` value="${escapeHtml(operation.text ?? '')}"></label>`
            : '';
        const error = validated.error
            ? `<p class="error-text">${escapeHtml(validated.error)}</p>`
            : '';
        panel.hidden = false;
        panel.innerHTML = `
            <div class="panel-head">
                <strong>${gate?.comment ? 'Comment' : 'Gate'}</strong>
                <button type="button" class="icon-btn" data-action="close" aria-label="Close">✕</button>
            </div>
            <label class="field"><span>Type</span><select data-field="gate">${gateOptions}</select></label>
            ${commentField}
            ${rows}
            ${error}
            <div class="row-buttons">
                <button type="button" data-action="delete" class="danger">Delete</button>
            </div>
        `;
    }

    private renderQubitInspector(panel: HTMLElement, state: ProgramState, index: number): void {
        const gateNames = state.operations
            .filter((operation) => operation.qi.includes(index))
            .map((operation) => operation.gn);
        const usedText = gateNames.length > 0
            ? `${gateNames.length} gate${gateNames.length === 1 ? '' : 's'} (${gateNames.join(', ')})`
            : 'No gates';
        const marginal = this.isResultsFresh() ? this.simulation.result?.marginals[index] : undefined;
        const outcomeField = marginal
            ? `<div class="field"><span>Output</span><span class="qubit-value">0: ${formatProbability(marginal.zero)}`
                + ` · 1: ${formatProbability(marginal.one)}</span></div>`
            : '';
        const deleteDisabled = state.qubits <= 1 ? ' disabled' : '';
        panel.hidden = false;
        panel.innerHTML = `
            <div class="panel-head">
                <strong>Qubit</strong>
                <button type="button" class="icon-btn" data-action="close" aria-label="Close">✕</button>
            </div>
            <div class="field"><span>Name</span><span class="qubit-value">q${index}</span></div>
            <div class="field"><span>Position</span><span class="qubit-value">Row ${index + 1} of ${state.qubits}</span></div>
            <div class="field"><span>Used by</span><span class="qubit-value">${escapeHtml(usedText)}</span></div>
            ${outcomeField}
            <div class="row-buttons">
                <button type="button" data-action="delete-qubit" class="danger"${deleteDisabled}>Delete qubit</button>
            </div>
        `;
    }

    private renderResults(): void {
        const panel = byId('results');
        const simulation = this.simulation;
        if (simulation.status === 'idle' || simulation.status === 'running') {
            panel.hidden = true;
            panel.replaceChildren();
            panel.classList.remove('shifted');
            return;
        }
        panel.hidden = false;
        // Keep the panel clear of the bottom-right Simulate button when it is also visible.
        panel.classList.toggle('shifted', !this.isResultsFresh());
        if (simulation.status === 'error') {
            panel.innerHTML = `
                <div class="panel-head"><strong>Simulation error</strong>
                    <button type="button" class="icon-btn" data-action="close-results" aria-label="Close">✕</button>
                </div>
                <p class="error-text">${escapeHtml(simulation.error ?? 'Unknown error')}</p>
            `;
            return;
        }
        if (simulation.status === 'canceled') {
            panel.innerHTML = `
                <div class="panel-head"><strong>Simulation canceled</strong>
                    <button type="button" class="icon-btn" data-action="close-results" aria-label="Close">✕</button>
                </div>
            `;
            return;
        }
        const data = simulation.result;
        if (!data) {
            panel.hidden = true;
            return;
        }
        const headerCells = data.usedQubits
            .map((used, qubit) => `<th class="${used ? '' : 'gray'}">q${qubit}</th>`)
            .join('');
        const bodyRows = data.results.map((row) => {
            const constant = row.probability >= 1 && data.results.length > 1;
            const cells = row.values
                .map((value) => `<td>${value === undefined ? '' : value ? '1' : '0'}</td>`)
                .join('');
            return `<tr${constant ? ' title="Qubits fixed across all outcomes"' : ''}>`
                + `<td>${formatProbability(row.probability)}</td>${cells}</tr>`;
        }).join('');
        const opLabel = `${data.operationsQuantity} op${data.operationsQuantity === 1 ? '' : 's'}`;
        const qubitLabel = `${data.qubitsQuantity} qubit${data.qubitsQuantity === 1 ? '' : 's'}`;
        const hiddenOutcomes = data.hiddenOutcomes ?? 0;
        const hiddenNote = hiddenOutcomes > 0
            ? `<p class="muted results-note">There are ${hiddenOutcomes} more possible outcome${hiddenOutcomes === 1 ? '' : 's'} `
                + `with very low probability (below ${formatProbability(MIN_RESULT_PROBABILITY)}); `
                + `they are hidden from the table.</p>`
            : '';
        panel.innerHTML = `
            <div class="panel-head">
                <strong>Results</strong>
                <span class="muted">${opLabel} · ${data.durationMs} ms · ${qubitLabel}</span>
                <button type="button" class="icon-btn" data-action="close-results" aria-label="Close">✕</button>
            </div>
            <div class="table-scroll">
                <table>
                    <thead><tr><th>Prob.</th>${headerCells}</tr></thead>
                    <tbody>${bodyRows || '<tr><td class="muted">No outcomes</td></tr>'}</tbody>
                </table>
            </div>
            ${hiddenNote}
        `;
    }

    private renderSimulationDialog(): void {
        const overlay = byId('sim-overlay');
        const running = this.simulation.status === 'running';
        overlay.hidden = !running;
        if (!running) {
            return;
        }
        const percent = Math.max(0, Math.min(100, this.simulation.progress * 100));
        byId<HTMLElement>('sim-progress-bar').style.width = `${percent.toFixed(1)}%`;
        byId('sim-progress-text').textContent = `Running… ${percent.toFixed(0)}%`;
    }

    private bindEvents(): void {
        const onClick = (id: string, handler: () => void): void => {
            byId(id).addEventListener('click', handler);
        };

        onClick('btn-simulate', () => this.simulate());
        onClick('btn-cancel-sim', () => this.cancelSimulation());
        onClick('btn-complement', () => {
            this.closeMenu();
            this.selectedIndex = undefined;
            this.selectedQubit = undefined;
            this.attempt(() => this.store.complement());
        });
        onClick('btn-undo', () => this.undo());
        onClick('btn-redo', () => this.redo());
        onClick('btn-add-qubit', () => this.attempt(() => this.store.addQubit()));
        onClick('btn-remove-qubit', () => this.attempt(() => this.store.removeLastQubit()));
        onClick('btn-fit', () => this.fitView());
        onClick('btn-save', () => this.saveProgramFile());
        onClick('btn-open', () => this.openProgramFile());
        onClick('btn-share', () => void this.share());
        onClick('btn-menu-save', () => this.saveProgramFile());
        onClick('btn-menu-open', () => this.openProgramFile());
        onClick('btn-menu-share', () => void this.share());
        onClick('btn-menu', () => this.toggleMenu());
        onClick('btn-clear', () => {
            this.closeMenu();
            this.selectedIndex = undefined;
            this.selectedQubit = undefined;
            this.attempt(() => this.store.clear());
        });
        onClick('btn-help', () => {
            this.closeMenu();
            this.openModal('Help & legal', helpHtml());
        });
        onClick('modal-close', () => this.closeModal());

        document.addEventListener('click', (event) => {
            const target = event.target as Element | null;
            if (!target?.closest('.menu-wrapper')) {
                this.closeMenu();
            }
        });
        byId('modal').addEventListener('click', (event) => {
            if (event.target === byId('modal')) {
                this.closeModal();
            }
        });
        byId('example-list').addEventListener('click', (event) => {
            const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-example]');
            const id = button?.dataset.example;
            if (id) {
                this.loadExample(id);
            }
        });
        byId<HTMLInputElement>('file-open').addEventListener('change', (event) => {
            void this.handleOpenFile(event);
        });
        byId<HTMLInputElement>('chk-persist').addEventListener('change', (event) => {
            const checkbox = event.target as HTMLInputElement;
            this.persistEnabled = checkbox.checked;
            if (this.persistEnabled) {
                saveProgram(serializeProgram(this.documentState(), false));
                this.showToast('Program will be remembered in this browser');
            } else {
                clearSavedProgram();
                this.showToast('Saved program removed from this browser');
            }
        });
        this.bindDiagramEvents();
        window.addEventListener('keydown', (event) => this.handleKeydown(event));
    }

    private bindDiagramEvents(): void {
        const gateSelect = byId<HTMLSelectElement>('gate-select');
        gateSelect.addEventListener('change', () => {
            const value = gateSelect.value;
            this.activeGate = value ? (value as GateName) : undefined;
            this.placementArgs = [];
            this.placementPreview = undefined;
            this.renderAll();
        });

        this.svg.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            this.handleEscape();
        });

        this.svg.addEventListener('click', (event) => {
            if (this.suppressGateClick) {
                this.suppressGateClick = false;
                return;
            }
            const target = event.target as Element | null;
            const gateEl = target?.closest('[data-op-index]');
            if (!gateEl) {
                return;
            }
            const index = Number(gateEl.getAttribute('data-op-index'));
            if (!Number.isInteger(index)) {
                return;
            }
            this.selectedIndex = index;
            this.selectedQubit = undefined;
            this.activeGate = undefined;
            this.placementArgs = [];
            this.placementPreview = undefined;
            this.renderAll();
        });
        this.svg.addEventListener('pointerdown', (event) => this.handleGatePointerDown(event));
        this.svg.addEventListener('pointerdown', (event) => this.handleQubitPointerDown(event));
        this.svg.addEventListener('pointermove', (event) => this.handlePlacementHover(event));
        this.svg.addEventListener('pointerleave', () => this.clearPlacementPreview());

        byId('inspector').addEventListener('click', (event) => {
            const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-action]');
            const action = button?.dataset.action;
            if (!action) {
                return;
            }
            if (action === 'close') {
                this.selectedIndex = undefined;
                this.selectedQubit = undefined;
                this.renderAll();
                return;
            }
            if (action === 'delete') {
                if (this.selectedIndex !== undefined) {
                    this.deleteSelected();
                }
                return;
            }
            if (action === 'delete-qubit') {
                if (this.selectedQubit !== undefined) {
                    this.deleteSelectedQubit();
                }
            }
        });
        byId('inspector').addEventListener('change', (event) => this.handleInspectorChange(event));
        byId('results').addEventListener('click', (event) => {
            const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-action]');
            const action = button?.dataset.action;
            if (action === 'close-results') {
                this.simulation = { status: 'idle', progress: 0 };
                this.resultRevision = -1;
                this.renderAll();
            }
        });
    }

    private attempt(action: () => void): boolean {
        try {
            action();
            return true;
        } catch (error) {
            this.showToast(errorMessage(error));
            return false;
        }
    }

    private handleBackgroundClick(clientX: number, clientY: number): void {
        if (!this.activeGate) {
            if (this.selectedIndex !== undefined || this.selectedQubit !== undefined) {
                this.selectedIndex = undefined;
                this.selectedQubit = undefined;
                this.renderAll();
            }
            return;
        }
        const point = this.panZoom.screenToWorld(clientX, clientY);
        this.handlePlacementClick(this.activeGate, point.x, point.y);
    }

    /** Each click assigns the next qubit argument of an armed gate, in click order. */
    private handlePlacementClick(gateName: GateName, worldX: number, worldY: number): void {
        const gate = gatesMap.get(gateName);
        if (!gate) {
            return;
        }
        const state = this.store.getState();
        if (gate.allQubits) {
            // An all-qubit comment spans the whole circuit and takes one click, no qubit argument.
            this.placeGateAt(gate.name, worldX, worldY, []);
            return;
        }
        const qubits = Math.max(state.qubits, gate.colspan);
        if (qubits > MAX_QUBITS) {
            this.showToast(`Maximum is ${MAX_QUBITS} qubits`);
            return;
        }
        const row = pointToQubit(worldY, qubits);
        if (this.placementArgs.includes(row)) {
            this.showToast(`q${row} is already selected for ${gate.name}; choose another qubit`);
            return;
        }
        const qi = [...this.placementArgs, row];
        if (qi.length < gate.colspan) {
            this.placementArgs = qi;
            this.placementPreview = undefined;
            this.renderAll();
            return;
        }
        this.placementArgs = [];
        this.placeGateAt(gate.name, worldX, worldY, qi);
    }

    private clearPlacementPreview(): void {
        if (!this.placementPreview) {
            return;
        }
        this.placementPreview = undefined;
        this.renderAll();
    }

    private handlePlacementHover(event: PointerEvent): void {
        if (!this.activeGate || this.gateDrag) {
            return;
        }
        const gate = gatesMap.get(this.activeGate);
        if (!gate) {
            return;
        }
        const target = event.target as Element | null;
        if (target?.closest('[data-op-index]')) {
            this.clearPlacementPreview();
            return;
        }
        const state = this.store.getState();
        const qubits = Math.max(state.qubits, gate.colspan);
        if (qubits > MAX_QUBITS) {
            this.clearPlacementPreview();
            return;
        }
        const point = this.panZoom.screenToWorld(event.clientX, event.clientY);
        let qi: number[];
        if (gate.allQubits) {
            qi = [];
        } else {
            const row = pointToQubit(point.y, qubits);
            if (this.placementArgs.includes(row)) {
                this.clearPlacementPreview();
                return;
            }
            qi = [...this.placementArgs, row];
        }
        const plan = this.planPlacement(this.activeGate, point.x, point.y, qi);
        if (!plan || !plan.ok) {
            this.clearPlacementPreview();
            return;
        }
        const previous = this.placementPreview;
        const next: PlacementPreview = {
            ghost: plan.ghost,
            qubits: plan.qubits,
            insertIndex: plan.insertIndex,
            x: plan.x,
        };
        const changed = !previous
            || previous.qubits !== next.qubits
            || previous.insertIndex !== next.insertIndex
            || previous.x !== next.x
            || !sameOperation(previous.ghost.operation, next.ghost.operation);
        if (!changed) {
            return;
        }
        this.placementPreview = next;
        this.renderAll();
    }

    /** Resolve a placement preview/commit for `gateName` with the given (possibly partial) qubit order. */
    private planPlacement(
        gateName: GateName,
        worldX: number,
        worldY: number,
        qi: number[],
    ): PlacementAttempt {
        const gate = gatesMap.get(gateName);
        if (!gate) {
            return undefined;
        }
        const state = this.store.getState();
        const qubits = Math.max(state.qubits, gate.allQubits ? 0 : gate.colspan);
        if (qubits > MAX_QUBITS) {
            return { ok: false, error: `Maximum is ${MAX_QUBITS} qubits` };
        }
        if (gate.allQubits) {
            if (qi.length !== 0) {
                return { ok: false, error: `${gate.name} takes no qubit arguments` };
            }
        } else {
            if (qi.length < 1 || qi.length > gate.colspan) {
                return { ok: false, error: `${gate.name} requires ${gate.colspan} qubits` };
            }
            if (new Set(qi).size !== qi.length) {
                return { ok: false, error: 'The same qubit is used multiple times for this gate' };
            }
            for (const qubit of qi) {
                if (!Number.isInteger(qubit) || qubit < 0 || qubit >= qubits) {
                    return { ok: false, error: `Qubit q${qubit} is out of range` };
                }
            }
        }
        const layout = computeLayout(state.operations, state.qubits);
        const column = pointToColumn(worldX);
        const insertIndex = insertionIndexForColumn(layout, column);
        const operation: Operation = { gn: gate.name, qi: [...qi] };
        if (gate.comment) {
            operation.text = 'Comment';
        }
        const boundaryColumn = previewBoundaryColumn(layout, insertIndex);
        const ghost: LayoutGate = {
            opIndex: insertIndex,
            column: boundaryColumn,
            operation,
            gate,
            error: undefined,
        };
        return { ok: true, qubits, insertIndex, operation, ghost, x: boundaryCenterX(boundaryColumn) };
    }

    private placeGateAt(gateName: GateName, worldX: number, worldY: number, qi: number[]): void {
        const plan = this.planPlacement(gateName, worldX, worldY, qi);
        if (!plan) {
            return;
        }
        if (!plan.ok) {
            this.showToast(plan.error);
            return;
        }
        this.placementPreview = undefined;
        const added = this.attempt(() => this.store.addOperation(plan.insertIndex, plan.operation));
        if (!added) {
            this.renderAll();
            return;
        }
        this.selectedIndex = plan.insertIndex;
        this.selectedQubit = undefined;
        this.renderAll();
    }

    private handleGatePointerDown(event: PointerEvent): void {
        if (event.button !== 0 || this.gateDrag || this.qubitDrag) {
            return;
        }
        const target = event.target as Element | null;
        const gateEl = target?.closest('[data-op-index]');
        if (!gateEl) {
            return;
        }
        const index = Number(gateEl.getAttribute('data-op-index'));
        if (!Number.isInteger(index)) {
            return;
        }
        const state = this.store.getState();
        const operation = state.operations[index];
        if (!operation) {
            return;
        }
        const layout = this.layout ?? computeLayout(state.operations, state.qubits);
        const layoutGate = layout.gates[index];
        if (!layoutGate) {
            return;
        }
        const world = this.panZoom.screenToWorld(event.clientX, event.clientY);
        let dragArgIndex: number | undefined;
        if (operation.qi.length > 1) {
            let bestDistance = Number.POSITIVE_INFINITY;
            operation.qi.forEach((qi, argumentIndex) => {
                const distance = Math.abs(world.y - qubitY(qi));
                if (distance < bestDistance) {
                    bestDistance = distance;
                    dragArgIndex = argumentIndex;
                }
            });
        }
        this.activeGate = undefined;
        this.placementArgs = [];
        this.placementPreview = undefined;
        this.gateDrag = {
            pointerId: event.pointerId,
            fromIndex: index,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startWorldX: world.x,
            startWorldY: world.y,
            startColumn: layoutGate.column,
            startQubitRow: pointToQubit(world.y, state.qubits),
            dragArgIndex,
            original: cloneOperation(operation),
            qubits: state.qubits,
            moved: false,
        };
        const move = (moveEvent: PointerEvent): void => this.handleGatePointerMove(moveEvent);
        const up = (upEvent: PointerEvent): void => this.finishGateDrag(upEvent, false);
        const cancel = (cancelEvent: PointerEvent): void => this.finishGateDrag(cancelEvent, true);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        this.gateDragListeners = { move, up, cancel };
        this.svg.classList.add('dragging-active');
    }

    private isPointInsideSvg(clientX: number, clientY: number): boolean {
        const rect = this.svg.getBoundingClientRect();
        return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    }

    private handleGatePointerMove(event: PointerEvent): void {
        const drag = this.gateDrag;
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }
        const dx = event.clientX - drag.startClientX;
        const dy = event.clientY - drag.startClientY;
        if (!drag.moved && Math.hypot(dx, dy) < 5) {
            return;
        }
        drag.moved = true;
        const state = this.store.getState();
        const qubits = state.qubits;
        const world = this.panZoom.screenToWorld(event.clientX, event.clientY);
        const layout = this.layout ?? computeLayout(state.operations, qubits);
        const validDrop = this.isPointInsideSvg(event.clientX, event.clientY)
            && isValidDropPoint(layout, world.x, world.y);
        const previous = drag.preview;
        let preview: GateDragPreview;
        if (!validDrop) {
            preview = { targetIndex: drag.fromIndex, operation: drag.original, remove: true };
        } else {
            const targetRow = pointToQubit(world.y, qubits);
            const targetColumn = Math.max(
                0,
                drag.startColumn + Math.round((world.x - drag.startWorldX) / GEOMETRY.columnWidth),
            );
            const verticalOnly = targetColumn === drag.startColumn;
            const operation = rewriteDraggedOperation({
                original: drag.original,
                targetRow,
                startRow: drag.startQubitRow,
                qubits,
                verticalOnly,
                argumentIndex: drag.dragArgIndex,
            });
            const gate = gatesMap.get(operation.gn);
            if (verticalOnly) {
                // Staying in the same time slot: rewire/swap in place, never reorder.
                const baseGate = layout.gates[drag.fromIndex];
                const column = baseGate?.column ?? 0;
                preview = {
                    targetIndex: drag.fromIndex,
                    operation,
                    ghost: {
                        opIndex: drag.fromIndex,
                        column,
                        operation,
                        gate,
                        error: undefined,
                    },
                    x: baseGate ? columnCenterX(baseGate.column) : undefined,
                };
            } else {
                const targetIndex = findMoveTarget(state.operations, qubits, drag.fromIndex, operation, targetColumn);
                const boundaryColumn = previewBoundaryColumn(layout, targetIndex, drag.fromIndex);
                preview = {
                    targetIndex,
                    operation,
                    ghost: {
                        opIndex: targetIndex,
                        column: boundaryColumn,
                        operation,
                        gate,
                        error: undefined,
                    },
                    x: boundaryCenterX(boundaryColumn),
                };
            }
        }
        if (previous && samePreview(previous, preview)) {
            return;
        }
        drag.preview = preview;
        this.renderAll();
    }

    private finishGateDrag(event: PointerEvent, canceled: boolean): void {
        const drag = this.gateDrag;
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }
        this.detachGateDragListeners();
        this.gateDrag = undefined;
        if (canceled || !drag.moved) {
            if (drag.moved) {
                this.renderAll();
            }
            return;
        }
        this.suppressGateClick = true;
        window.setTimeout(() => {
            this.suppressGateClick = false;
        }, 0);
        if (drag.preview?.remove) {
            const gateName = drag.original.gn;
            this.selectedIndex = undefined;
            this.selectedQubit = undefined;
            if (this.attempt(() => this.store.removeOperation(drag.fromIndex))) {
                this.showToast(`Removed ${gateName} — dropped outside the circuit`);
            }
            this.renderAll();
            return;
        }
        const targetIndex = drag.preview?.targetIndex ?? drag.fromIndex;
        const operation = drag.preview?.operation ?? drag.original;
        this.selectedIndex = targetIndex;
        this.selectedQubit = undefined;
        const moved = this.attempt(() => this.store.relocateOperation(drag.fromIndex, targetIndex, operation));
        if (!moved) {
            this.selectedIndex = drag.fromIndex;
        }
        this.renderAll();
    }

    private detachGateDragListeners(): void {
        if (!this.gateDragListeners) {
            return;
        }
        const { move, up, cancel } = this.gateDragListeners;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        this.gateDragListeners = undefined;
        this.svg.classList.remove('dragging-active');
    }

    private handleQubitPointerDown(event: PointerEvent): void {
        if (event.button !== 0 || this.gateDrag || this.qubitDrag) {
            return;
        }
        const target = event.target as Element | null;
        const handle = target?.closest('[data-qubit-index]');
        if (!handle) {
            return;
        }
        const from = Number(handle.getAttribute('data-qubit-index'));
        const state = this.store.getState();
        if (!Number.isInteger(from) || from < 0 || from >= state.qubits) {
            return;
        }
        this.activeGate = undefined;
        this.placementArgs = [];
        this.placementPreview = undefined;
        this.qubitDrag = {
            pointerId: event.pointerId,
            from,
            startClientX: event.clientX,
            startClientY: event.clientY,
            moved: false,
        };
        this.renderAll();
        const move = (moveEvent: PointerEvent): void => this.handleQubitPointerMove(moveEvent);
        const up = (upEvent: PointerEvent): void => this.finishQubitDrag(upEvent, false);
        const cancel = (cancelEvent: PointerEvent): void => this.finishQubitDrag(cancelEvent, true);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        this.qubitDragListeners = { move, up, cancel };
        this.svg.classList.add('dragging-active');
    }

    private handleQubitPointerMove(event: PointerEvent): void {
        const drag = this.qubitDrag;
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }
        const dx = event.clientX - drag.startClientX;
        const dy = event.clientY - drag.startClientY;
        if (!drag.moved && Math.hypot(dx, dy) < 5) {
            return;
        }
        drag.moved = true;
        const state = this.store.getState();
        const world = this.panZoom.screenToWorld(event.clientX, event.clientY);
        const rawRow = Math.round((world.y - GEOMETRY.top) / GEOMETRY.rowHeight);
        const valid = this.isPointInsideSvg(event.clientX, event.clientY)
            && rawRow >= 0
            && rawRow < state.qubits;
        const previous = { target: drag.target, remove: drag.remove };
        if (valid) {
            drag.target = rawRow;
            drag.remove = false;
        } else {
            drag.target = undefined;
            drag.remove = true;
        }
        if (previous.target === drag.target && previous.remove === drag.remove) {
            return;
        }
        this.renderAll();
    }

    private finishQubitDrag(event: PointerEvent, canceled: boolean): void {
        const drag = this.qubitDrag;
        if (!drag || event.pointerId !== drag.pointerId) {
            return;
        }
        this.detachQubitDragListeners();
        this.qubitDrag = undefined;
        if (canceled) {
            if (drag.moved) {
                this.renderAll();
            }
            return;
        }
        if (!drag.moved) {
            // A click on the qubit label selects the qubit for the inspector panel.
            this.selectQubit(drag.from);
            return;
        }
        if (drag.remove) {
            const removedOps = this.store.getState().operations.filter((operation) => operation.qi.includes(drag.from)).length;
            this.selectedIndex = undefined;
            this.selectedQubit = undefined;
            if (this.attempt(() => {
                this.store.removeQubitAt(drag.from);
            })) {
                const opsNote = removedOps > 0
                    ? ` and removed ${removedOps} gate${removedOps === 1 ? '' : 's'} using it`
                    : '';
                this.showToast(`Removed q${drag.from}${opsNote} — dropped outside the qubit rows`);
            }
        } else if (drag.target !== undefined && drag.target !== drag.from) {
            const target = drag.target;
            this.selectedIndex = undefined;
            // Follow the dragged qubit to its new row.
            this.selectedQubit = this.selectedQubit === drag.from ? target : undefined;
            this.attempt(() => this.store.moveQubit(drag.from, target));
        }
        this.renderAll();
    }

    private selectQubit(index: number): void {
        this.selectedQubit = index;
        this.selectedIndex = undefined;
        this.activeGate = undefined;
        this.placementArgs = [];
        this.placementPreview = undefined;
        this.renderAll();
    }

    private detachQubitDragListeners(): void {
        if (!this.qubitDragListeners) {
            return;
        }
        const { move, up, cancel } = this.qubitDragListeners;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        this.qubitDragListeners = undefined;
        this.svg.classList.remove('dragging-active');
    }

    private handleInspectorChange(event: Event): void {
        const target = event.target as HTMLSelectElement | HTMLInputElement | null;
        if (!target?.dataset.field || this.selectedIndex === undefined) {
            return;
        }
        const state = this.store.getState();
        const index = this.selectedIndex;
        const operation = state.operations[index];
        if (!operation) {
            return;
        }
        if (target.dataset.field === 'gate') {
            const newGate = gatesMap.get(target.value as GateName);
            if (!newGate) {
                return;
            }
            const qi: number[] = [];
            if (!newGate.allQubits) {
                for (let argument = 0; argument < newGate.colspan; ++argument) {
                    const existing = operation.qi[argument];
                    if (existing !== undefined) {
                        qi.push(existing);
                        continue;
                    }
                    let candidate = 0;
                    while (qi.includes(candidate)) {
                        candidate += 1;
                    }
                    qi.push(candidate);
                }
            }
            const next: Operation = { gn: newGate.name, qi };
            if (newGate.comment) {
                next.text = operation.text ?? 'Comment';
            }
            this.attempt(() => this.store.updateOperation(index, next));
        } else if (target.dataset.field === 'text') {
            const next = cloneOperation(operation);
            next.text = target.value;
            this.attempt(() => this.store.updateOperation(index, next));
        } else if (target.dataset.field === 'qi') {
            const argument = Number(target.dataset.arg);
            if (!Number.isInteger(argument) || argument < 0) {
                return;
            }
            const next = cloneOperation(operation);
            while (next.qi.length <= argument) {
                next.qi.push(0);
            }
            next.qi[argument] = Number(target.value);
            this.attempt(() => this.store.updateOperation(index, next));
        }
    }

    private deleteSelected(): void {
        if (this.selectedIndex === undefined) {
            return;
        }
        const index = this.selectedIndex;
        this.selectedIndex = undefined;
        this.attempt(() => this.store.removeOperation(index));
    }

    private deleteSelectedQubit(): void {
        if (this.selectedQubit === undefined) {
            return;
        }
        const index = this.selectedQubit;
        const removedOps = this.store.getState().operations.filter((operation) => operation.qi.includes(index)).length;
        this.selectedQubit = undefined;
        if (this.attempt(() => {
            this.store.removeQubitAt(index);
        })) {
            const opsNote = removedOps > 0
                ? ` and removed ${removedOps} gate${removedOps === 1 ? '' : 's'} using it`
                : '';
            this.showToast(`Removed q${index}${opsNote}`);
        }
    }

    private undo(): void {
        if (!this.store.canUndo) {
            return;
        }
        this.selectedIndex = undefined;
        this.selectedQubit = undefined;
        this.store.undo();
    }

    private redo(): void {
        if (!this.store.canRedo) {
            return;
        }
        this.selectedIndex = undefined;
        this.selectedQubit = undefined;
        this.store.redo();
    }

    private loadExample(id: string): void {
        this.closeMenu();
        const example = EXAMPLES.find((item) => item.id === id);
        if (!example) {
            return;
        }
        this.simulationHandle?.cancel();
        this.simulationHandle = undefined;
        this.simulation = { status: 'idle', progress: 0 };
        this.resultRevision = -1;
        this.selectedIndex = undefined;
        this.selectedQubit = undefined;
        this.activeGate = undefined;
        this.placementArgs = [];
        this.placementPreview = undefined;
        const loaded = this.attempt(() => this.store.loadProgram({
            version: 2,
            qubits: example.qubits,
            operations: example.operations.map(cloneOperation),
        }));
        if (!loaded) {
            return;
        }
        this.renderAll();
        requestAnimationFrame(() => this.fitView());
        this.showToast(`Loaded example: ${example.name}`);
    }

    private showToast(message: string): void {
        const toast = byId('toast');
        toast.textContent = message;
        toast.hidden = false;
        toast.classList.add('visible');
        if (this.toastTimer !== undefined) {
            window.clearTimeout(this.toastTimer);
        }
        this.toastTimer = window.setTimeout(() => {
            toast.hidden = true;
            toast.classList.remove('visible');
            this.toastTimer = undefined;
        }, 3200);
    }

    private toggleMenu(open?: boolean): void {
        const dropdown = byId('menu-dropdown');
        const button = byId('btn-menu');
        const next = open ?? dropdown.hidden;
        dropdown.hidden = !next;
        button.setAttribute('aria-expanded', String(next));
    }

    private closeMenu(): void {
        this.toggleMenu(false);
    }

    private openModal(title: string, html: string): void {
        byId('modal-title').textContent = title;
        byId('modal-body').innerHTML = html;
        byId('modal').hidden = false;
    }

    private closeModal(): void {
        byId('modal').hidden = true;
        byId('modal-body').replaceChildren();
    }

    private simulate(): void {
        if (this.simulation.status === 'running') {
            return;
        }
        const state = this.store.getState();
        const validated: ValidatedOperation[] = validateProgram(state.operations, state.qubits);
        const invalidIndex = validated.findIndex((item) => item.error !== undefined);
        if (invalidIndex !== -1) {
            const error = validated[invalidIndex].error ?? 'Invalid operation';
            this.selectedIndex = invalidIndex;
            this.simulation = {
                status: 'error',
                progress: 0,
                error: `Operation #${invalidIndex + 1}: ${error}`,
            };
            this.renderAll();
            return;
        }
        const qubitsQuantity = state.qubits;
        const usedQubits = Array<boolean>(qubitsQuantity).fill(false);
        const operations: Operation[] = [];
        for (const operation of state.operations) {
            // Comment gates are notes only: skip them so they do not mark qubits as used and
            // never reach the simulation worker.
            if (gatesMap.get(operation.gn)?.comment) {
                continue;
            }
            for (const qi of operation.qi) {
                if (qi >= 0 && qi < qubitsQuantity) {
                    usedQubits[qi] = true;
                }
            }
            operations.push(cloneOperation(operation));
        }
        const revisionAtStart = this.programRevision;
        this.simulation = { status: 'running', progress: 0 };
        this.renderAll();
        this.simulationHandle = runSimulation(operations, qubitsQuantity, {
            onProgress: (progress) => {
                if (this.simulation.status !== 'running') {
                    return;
                }
                this.simulation = { status: 'running', progress };
                this.renderSimulationDialog();
            },
            onResult: (result) => {
                this.simulationHandle = undefined;
                if (this.programRevision !== revisionAtStart) {
                    // The program changed while simulating; drop the now-stale result.
                    this.resultRevision = -1;
                    this.simulation = { status: 'idle', progress: 0 };
                    this.renderAll();
                    return;
                }
                this.resultRevision = revisionAtStart;
                this.simulation = {
                    status: 'done',
                    progress: 1,
                    result: { ...result, qubitsQuantity, usedQubits },
                };
                this.renderAll();
            },
            onError: (message) => {
                this.simulationHandle = undefined;
                this.simulation = { status: 'error', progress: 0, error: message };
                this.renderAll();
            },
        });
    }

    private cancelSimulation(): void {
        if (this.simulation.status !== 'running') {
            return;
        }
        this.simulationHandle?.cancel();
        this.simulationHandle = undefined;
        this.simulation = { status: 'canceled', progress: 0 };
        this.renderAll();
    }

    private applyProgramDocument(program: ProgramDocument): void {
        this.simulationHandle?.cancel();
        this.simulationHandle = undefined;
        this.simulation = { status: 'idle', progress: 0 };
        this.resultRevision = -1;
        this.selectedIndex = undefined;
        this.selectedQubit = undefined;
        this.activeGate = undefined;
        this.placementArgs = [];
        this.placementPreview = undefined;
        this.store.loadProgram(program);
        this.renderAll();
        requestAnimationFrame(() => this.fitView());
    }

    private saveProgramFile(): void {
        this.closeMenu();
        const json = serializeProgram(this.documentState(), true);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'quantum-circuit.json';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
        this.showToast('Saved quantum-circuit.json');
    }

    private openProgramFile(): void {
        this.closeMenu();
        const input = byId<HTMLInputElement>('file-open');
        input.value = '';
        input.click();
    }

    private async handleOpenFile(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) {
            return;
        }
        try {
            const program = parseProgramJson(await file.text());
            this.applyProgramDocument(program);
            this.showToast(`Opened ${file.name}`);
        } catch (error) {
            this.showToast(`Could not open file: ${errorMessage(error)}`);
        } finally {
            input.value = '';
        }
    }

    private async share(): Promise<void> {
        this.closeMenu();
        const url = buildShareUrl(this.documentState(), window.location.href);
        const copied = await this.copyText(url);
        if (copied) {
            this.showToast('Share link copied — opening it only loads the circuit, never runs it');
        } else {
            this.openModal('Share link', `
                <p>Copy this link (it only loads the circuit into the editor):</p>
                <textarea class="json-text" spellcheck="false">${escapeHtml(url)}</textarea>
            `);
        }
    }

    private async copyText(text: string): Promise<boolean> {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                return true;
            }
        } catch {
            // Fall through to the legacy copy path.
        }
        try {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.append(textarea);
            textarea.select();
            const copied = document.execCommand('copy');
            textarea.remove();
            return copied;
        } catch {
            return false;
        }
    }

    private handleEscape(): void {
        if (this.simulation.status === 'running') {
            this.cancelSimulation();
            return;
        }
        if (!byId('modal').hidden) {
            this.closeModal();
            return;
        }
        if (!byId('menu-dropdown').hidden) {
            this.closeMenu();
            return;
        }
        if (this.activeGate || this.placementArgs.length > 0) {
            this.activeGate = undefined;
            this.placementArgs = [];
            this.placementPreview = undefined;
            this.renderAll();
            return;
        }
        if (this.selectedIndex !== undefined || this.selectedQubit !== undefined) {
            this.selectedIndex = undefined;
            this.selectedQubit = undefined;
            this.renderAll();
        }
    }

    private handleKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            this.handleEscape();
            return;
        }
        // The editor is blocked while a simulation is in progress (only Cancel/Esc work).
        if (this.simulation.status === 'running') {
            return;
        }
        if (!byId('modal').hidden) {
            return;
        }
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
            || target.tagName === 'SELECT' || target.isContentEditable)) {
            return;
        }
        const mod = event.ctrlKey || event.metaKey;
        if (mod && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            if (event.shiftKey) {
                this.redo();
            } else {
                this.undo();
            }
            return;
        }
        if (mod && event.key.toLowerCase() === 'y') {
            event.preventDefault();
            this.redo();
            return;
        }
        if (mod && event.key === 'Enter') {
            event.preventDefault();
            this.simulate();
            return;
        }
        if (event.key === 'Delete' || event.key === 'Backspace') {
            if (this.selectedIndex !== undefined) {
                event.preventDefault();
                this.deleteSelected();
            } else if (this.selectedQubit !== undefined) {
                event.preventDefault();
                this.deleteSelectedQubit();
            }
            return;
        }
        if (event.key === '+' || event.key === '=') {
            this.panZoom.zoomIn();
            return;
        }
        if (event.key === '-' || event.key === '_') {
            this.panZoom.zoomOut();
            return;
        }
        if (event.key === '0') {
            this.fitView();
        }
    }
}
