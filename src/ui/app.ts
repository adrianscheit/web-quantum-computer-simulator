import { MAX_QUBITS, type GateName, type Operation, type Result } from '../core/domain.ts';
import { GATES, gatesMap } from '../core/gates.ts';
import { validateProgram, type ValidatedOperation } from '../core/validate.ts';
import { EXAMPLES } from '../io/examples.ts';
import { parseProgramJson, serializeProgram, type ProgramDocument } from '../io/program.ts';
import { buildShareUrl, decodeShareHash } from '../io/share.ts';
import { clearSavedProgram, isPersistenceEnabled, loadSavedProgram, saveProgram } from '../io/storage.ts';
import { runSimulation, type SimulationHandle } from '../worker/client.ts';
import { helpHtml } from './help.ts';
import {
    GEOMETRY, computeLayout, insertionIndexForColumn, isValidDropPoint, pointToColumn, pointToQubit, qubitY,
    type CircuitLayout, type LayoutGate,
} from './layout.ts';
import { PanZoom } from './panzoom.ts';
import { renderCircuit } from './render.ts';
import { ProgramStore, type ProgramState } from './store.ts';
import { APP_TEMPLATE, escapeHtml, qubitRoleLabel } from './template.ts';

interface SimulationResultData {
    results: Result[];
    operationsQuantity: number;
    simulatedOperations: number;
    durationMs: number;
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
    ghost?: LayoutGate;
    /** Candidate layout including the relocated gate at `targetIndex`. */
    layout?: CircuitLayout;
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

interface PlacementPreview {
    ghost: LayoutGate;
    qubits: number;
    /** Candidate layout including the preview gate at `insertIndex`. */
    layout: CircuitLayout;
    insertIndex: number;
}

interface PlacementPlan {
    ok: true;
    qubits: number;
    insertIndex: number;
    operation: Operation;
    layout: CircuitLayout;
    ghost: LayoutGate;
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
    private activeGate: GateName | undefined;
    /** Qubits chosen so far (in click order) for an armed multi-qubit gate. */
    private placementArgs: number[] = [];
    private suppressGateClick = false;
    private gateDrag: GateDragState | undefined;
    private placementPreview: PlacementPreview | undefined;
    private gateDragListeners:
        | { move: (event: PointerEvent) => void; up: (event: PointerEvent) => void; cancel: (event: PointerEvent) => void }
        | undefined;
    private simulation: SimulationState = { status: 'idle', progress: 0 };
    private simulationHandle: SimulationHandle | undefined;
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
        this.initializeProgram();
        this.updateHint();
        requestAnimationFrame(() => this.fitView());
    }

    private documentState(): ProgramDocument {
        const state = this.store.getState();
        return {
            version: 2,
            qubits: state.qubits,
            operations: state.operations.map((operation) => ({ gn: operation.gn, qi: [...operation.qi] })),
        };
    }

    private buildGatePicker(): void {
        const select = byId<HTMLSelectElement>('gate-select');
        select.replaceChildren();
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Place gate…';
        select.append(placeholder);
        const groups: Array<{ label: string; colspan: number }> = [
            { label: 'Single-qubit', colspan: 1 },
            { label: 'Two-qubit', colspan: 2 },
            { label: 'Three-qubit', colspan: 3 },
        ];
        for (const group of groups) {
            const optgroup = document.createElement('optgroup');
            optgroup.label = group.label;
            for (const gate of GATES.filter((item) => item.colspan === group.colspan)) {
                const option = document.createElement('option');
                option.value = gate.name;
                option.textContent = `${gate.name} — ${gate.desc}`;
                option.title = `${gate.desc} (${gate.colspan} qubit${gate.colspan === 1 ? '' : 's'})`;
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

    private initializeProgram(): void {
        const hash = window.location.hash;
        const shared = decodeShareHash(hash);
        if (shared) {
            try {
                this.store.loadProgram(shared, true);
                history.replaceState(null, '', window.location.pathname + window.location.search);
                this.showToast('Loaded shared circuit');
            } catch (error) {
                this.showToast(`Invalid share link: ${errorMessage(error)}`);
            }
        } else if (this.persistEnabled) {
            const saved = loadSavedProgram();
            if (saved) {
                try {
                    this.store.loadProgram(parseProgramJson(saved), true);
                } catch {
                    clearSavedProgram();
                    this.persistEnabled = false;
                }
            }
        }
        byId<HTMLInputElement>('chk-persist').checked = this.persistEnabled;
        this.renderAll();
    }

    private handleStoreChange(): void {
        if (this.simulation.status === 'done' || this.simulation.status === 'error'
            || this.simulation.status === 'canceled') {
            this.simulation = { status: 'idle', progress: 0 };
        }
        const state = this.store.getState();
        this.placementPreview = undefined;
        if (this.selectedIndex !== undefined && this.selectedIndex >= state.operations.length) {
            this.selectedIndex = undefined;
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
        if (placement) {
            const selectedIndex = this.selectedIndex === undefined
                ? undefined
                : this.selectedIndex >= placement.insertIndex
                    ? this.selectedIndex + 1
                    : this.selectedIndex;
            renderCircuit(this.world, placement.layout, {
                selectedIndex,
                ghost: { index: placement.insertIndex, placement: true },
                baseQubits: state.qubits,
            });
        } else if (dragPreview && !dragPreview.remove && dragPreview.layout) {
            renderCircuit(this.world, dragPreview.layout, {
                ghost: { index: dragPreview.targetIndex, placement: false },
            });
        } else {
            renderCircuit(this.world, baseLayout, {
                selectedIndex: this.selectedIndex,
                drag: dragPreview
                    ? { fromIndex: this.gateDrag?.fromIndex ?? dragPreview.targetIndex, remove: dragPreview.remove }
                    : undefined,
            });
        }
        this.renderToolbar(state);
        this.renderGatePicker();
        this.updateHint();
        this.renderInspector(state);
        this.renderResults();
    }

    private renderToolbar(state: ProgramState): void {
        const simulateButton = byId<HTMLButtonElement>('btn-simulate');
        simulateButton.disabled = this.simulation.status === 'running';
        const simulateLabel = simulateButton.querySelector('.btn-label');
        if (simulateLabel) {
            simulateLabel.textContent = this.simulation.status === 'running' ? 'Running…' : 'Simulate';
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
        if (this.gateDrag?.preview?.remove) {
            hint.textContent = 'Release outside the circuit to remove this gate — move back onto a wire to keep it.';
            hint.classList.add('active', 'danger');
        } else if (this.gateDrag && this.gateDrag.original.qi.length > 1) {
            hint.textContent = 'Drag a connection up/down to rewire it, or left/right to move the whole gate. '
                + 'Release outside the circuit to remove it.';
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
                + 'each qubit in order). Drag gates to move them (drag off the circuit to delete) · drag '
                + 'background to pan · scroll to zoom.';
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
        const argumentCount = gate ? gate.colspan : operation.qi.length;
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
        const error = validated.error
            ? `<p class="error-text">${escapeHtml(validated.error)}</p>`
            : '';
        panel.hidden = false;
        panel.innerHTML = `
            <div class="panel-head">
                <strong>Operation #${index + 1}</strong>
                <button type="button" class="icon-btn" data-action="close" aria-label="Close">✕</button>
            </div>
            <label class="field"><span>Gate</span><select data-field="gate">${gateOptions}</select></label>
            ${rows}
            ${error}
            <div class="row-buttons">
                <button type="button" data-action="move-left"${index === 0 ? ' disabled' : ''}>← Earlier</button>
                <button type="button" data-action="move-right"${index === state.operations.length - 1 ? ' disabled' : ''}>Later →</button>
                <button type="button" data-action="delete" class="danger">Delete</button>
            </div>
        `;
    }

    private renderResults(): void {
        const panel = byId('results');
        const simulation = this.simulation;
        if (simulation.status === 'idle') {
            panel.hidden = true;
            panel.replaceChildren();
            return;
        }
        panel.hidden = false;
        if (simulation.status === 'running') {
            const percent = Math.max(0, Math.min(100, simulation.progress * 100));
            panel.innerHTML = `
                <div class="panel-head"><strong>Simulation</strong></div>
                <div class="progress-track"><div class="progress-bar" style="width:${percent.toFixed(1)}%"></div></div>
                <p class="muted">Running… ${percent.toFixed(0)}%</p>
                <button type="button" data-action="cancel-sim" class="danger">Cancel</button>
            `;
            return;
        }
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
        `;
    }

    private bindEvents(): void {
        const onClick = (id: string, handler: () => void): void => {
            byId(id).addEventListener('click', handler);
        };

        onClick('btn-simulate', () => this.simulate());
        onClick('btn-complement', () => {
            this.closeMenu();
            this.selectedIndex = undefined;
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
            this.activeGate = undefined;
            this.placementArgs = [];
            this.placementPreview = undefined;
            this.renderAll();
        });
        this.svg.addEventListener('pointerdown', (event) => this.handleGatePointerDown(event));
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
                this.renderAll();
                return;
            }
            if (this.selectedIndex === undefined) {
                return;
            }
            if (action === 'delete') {
                this.deleteSelected();
            } else if (action === 'move-left') {
                this.moveSelected(-1);
            } else if (action === 'move-right') {
                this.moveSelected(1);
            }
        });
        byId('inspector').addEventListener('change', (event) => this.handleInspectorChange(event));
        byId('results').addEventListener('click', (event) => {
            const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-action]');
            const action = button?.dataset.action;
            if (action === 'cancel-sim') {
                this.cancelSimulation();
            } else if (action === 'close-results') {
                this.simulation = { status: 'idle', progress: 0 };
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
            if (this.selectedIndex !== undefined) {
                this.selectedIndex = undefined;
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
        const row = pointToQubit(point.y, qubits);
        if (this.placementArgs.includes(row)) {
            this.clearPlacementPreview();
            return;
        }
        const plan = this.planPlacement(this.activeGate, point.x, point.y, [...this.placementArgs, row]);
        if (!plan || !plan.ok) {
            this.clearPlacementPreview();
            return;
        }
        const previous = this.placementPreview;
        const next: PlacementPreview = {
            ghost: plan.ghost,
            qubits: plan.qubits,
            layout: plan.layout,
            insertIndex: plan.insertIndex,
        };
        const changed = !previous
            || previous.qubits !== next.qubits
            || previous.insertIndex !== next.insertIndex
            || previous.ghost.column !== next.ghost.column
            || previous.ghost.operation.gn !== next.ghost.operation.gn
            || previous.ghost.operation.qi.length !== next.ghost.operation.qi.length
            || previous.ghost.operation.qi.some((value, index) => value !== next.ghost.operation.qi[index]);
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
        const qubits = Math.max(state.qubits, gate.colspan);
        if (qubits > MAX_QUBITS) {
            return { ok: false, error: `Maximum is ${MAX_QUBITS} qubits` };
        }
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
        const layout = computeLayout(state.operations, state.qubits);
        const column = pointToColumn(worldX);
        const insertIndex = insertionIndexForColumn(layout, column);
        const operation: Operation = { gn: gate.name, qi: [...qi] };
        const candidate = [...state.operations.slice(0, insertIndex), operation, ...state.operations.slice(insertIndex)];
        const candidateLayout = computeLayout(candidate, qubits);
        const candidateGate = candidateLayout.gates[insertIndex];
        const ghost: LayoutGate = candidateGate ?? {
            opIndex: insertIndex,
            column,
            operation,
            gate,
            error: undefined,
        };
        return { ok: true, qubits, insertIndex, operation, layout: candidateLayout, ghost };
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
        this.renderAll();
    }

    private findMoveTarget(
        operations: readonly Operation[],
        qubits: number,
        fromIndex: number,
        targetOperation: Operation,
        targetColumn: number,
    ): { targetIndex: number; ghost: LayoutGate; layout: CircuitLayout } {
        const remaining = operations.filter((_, index) => index !== fromIndex);
        let bestIndex = Math.min(fromIndex, remaining.length);
        let bestDiff = Number.POSITIVE_INFINITY;
        let bestGhost: LayoutGate | undefined;
        let bestLayout: CircuitLayout | undefined;
        for (let candidateIndex = 0; candidateIndex <= remaining.length; ++candidateIndex) {
            const candidate = [...remaining];
            candidate.splice(candidateIndex, 0, targetOperation);
            const layout = computeLayout(candidate, qubits);
            const candidateGate = layout.gates[candidateIndex];
            if (!candidateGate) {
                continue;
            }
            const diff = Math.abs(candidateGate.column - targetColumn);
            const closerToOriginal = Math.abs(candidateIndex - fromIndex) < Math.abs(bestIndex - fromIndex);
            if (diff < bestDiff || (diff === bestDiff && closerToOriginal)) {
                bestDiff = diff;
                bestIndex = candidateIndex;
                bestGhost = candidateGate;
                bestLayout = layout;
            }
        }
        if (!bestGhost || !bestLayout) {
            const candidate = [...remaining];
            candidate.splice(bestIndex, 0, targetOperation);
            bestLayout = computeLayout(candidate, qubits);
            bestGhost = bestLayout.gates[bestIndex] ?? {
                opIndex: bestIndex,
                column: targetColumn,
                operation: targetOperation,
                gate: gatesMap.get(targetOperation.gn),
                error: undefined,
            };
        }
        return { targetIndex: bestIndex, ghost: bestGhost, layout: bestLayout };
    }

    private handleGatePointerDown(event: PointerEvent): void {
        if (event.button !== 0 || this.gateDrag) {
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
            original: { gn: operation.gn, qi: [...operation.qi] },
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
        let targetIndex: number;
        let operation: Operation;
        let ghost: LayoutGate | undefined;
        let previewLayout: CircuitLayout | undefined;
        let remove = false;
        if (!validDrop) {
            targetIndex = drag.fromIndex;
            operation = drag.original;
            remove = true;
        } else {
            const currentRow = pointToQubit(world.y, qubits);
            const targetColumn = Math.max(
                0,
                drag.startColumn + Math.round((world.x - drag.startWorldX) / GEOMETRY.columnWidth),
            );
            const verticalOnly = targetColumn === drag.startColumn;
            if (verticalOnly && drag.original.qi.length > 1 && drag.dragArgIndex !== undefined) {
                // Dragging a multi-qubit connection vertically rewires only that connection.
                const qi = [...drag.original.qi];
                const takenByOther = drag.original.qi.some(
                    (value, argumentIndex) => argumentIndex !== drag.dragArgIndex && value === currentRow,
                );
                if (!takenByOther) {
                    qi[drag.dragArgIndex] = currentRow;
                }
                operation = { gn: drag.original.gn, qi };
            } else {
                let shift = currentRow - drag.startQubitRow;
                if (drag.original.qi.length > 0) {
                    const minQi = Math.min(...drag.original.qi);
                    const maxQi = Math.max(...drag.original.qi);
                    shift = Math.min(Math.max(shift, -minQi), Math.max(0, qubits - 1 - maxQi));
                }
                operation = {
                    gn: drag.original.gn,
                    qi: drag.original.qi.map((qi) => qi + shift),
                };
            }
            const target = this.findMoveTarget(state.operations, qubits, drag.fromIndex, operation, targetColumn);
            targetIndex = target.targetIndex;
            ghost = target.ghost;
            previewLayout = target.layout;
        }
        const changed = !previous
            || previous.targetIndex !== targetIndex
            || previous.remove !== remove
            || previous.ghost?.column !== ghost?.column
            || previous.operation.gn !== operation.gn
            || previous.operation.qi.length !== operation.qi.length
            || previous.operation.qi.some((value, qiIndex) => value !== operation.qi[qiIndex]);
        drag.preview = { targetIndex, operation, ghost, layout: previewLayout, remove };
        if (changed) {
            this.renderAll();
        }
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
            if (this.attempt(() => this.store.removeOperation(drag.fromIndex))) {
                this.showToast(`Removed ${gateName} — dropped outside the circuit`);
            }
            this.renderAll();
            return;
        }
        const targetIndex = drag.preview?.targetIndex ?? drag.fromIndex;
        const operation = drag.preview?.operation ?? drag.original;
        this.selectedIndex = targetIndex;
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
    }

    private handleInspectorChange(event: Event): void {
        const target = event.target as HTMLSelectElement | null;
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
            this.attempt(() => this.store.updateOperation(index, { gn: newGate.name, qi }));
        } else if (target.dataset.field === 'qi') {
            const argument = Number(target.dataset.arg);
            if (!Number.isInteger(argument) || argument < 0) {
                return;
            }
            const qi = [...operation.qi];
            while (qi.length <= argument) {
                qi.push(0);
            }
            qi[argument] = Number(target.value);
            this.attempt(() => this.store.updateOperation(index, { gn: operation.gn, qi }));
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

    private moveSelected(delta: number): void {
        if (this.selectedIndex === undefined) {
            return;
        }
        const from = this.selectedIndex;
        const to = from + delta;
        const length = this.store.getState().operations.length;
        if (to < 0 || to >= length) {
            return;
        }
        const previous = this.selectedIndex;
        this.selectedIndex = to;
        if (!this.attempt(() => this.store.moveOperation(from, to))) {
            this.selectedIndex = previous;
        }
    }

    private undo(): void {
        if (!this.store.canUndo) {
            return;
        }
        this.selectedIndex = undefined;
        this.store.undo();
    }

    private redo(): void {
        if (!this.store.canRedo) {
            return;
        }
        this.selectedIndex = undefined;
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
        this.selectedIndex = undefined;
        this.activeGate = undefined;
        this.placementArgs = [];
        this.placementPreview = undefined;
        const loaded = this.attempt(() => this.store.loadProgram({
            version: 2,
            qubits: example.qubits,
            operations: example.operations.map((operation) => ({ gn: operation.gn, qi: [...operation.qi] })),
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
        for (const operation of state.operations) {
            for (const qi of operation.qi) {
                if (qi >= 0 && qi < qubitsQuantity) {
                    usedQubits[qi] = true;
                }
            }
        }
        const operations: Operation[] = state.operations.map((operation) => ({
            gn: operation.gn,
            qi: [...operation.qi],
        }));
        this.simulation = { status: 'running', progress: 0 };
        this.renderAll();
        this.simulationHandle = runSimulation(operations, qubitsQuantity, {
            onProgress: (progress) => {
                if (this.simulation.status !== 'running') {
                    return;
                }
                this.simulation = { status: 'running', progress };
                this.renderResults();
            },
            onResult: (result) => {
                this.simulationHandle = undefined;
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
        this.selectedIndex = undefined;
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
        if (this.selectedIndex !== undefined) {
            this.selectedIndex = undefined;
            this.renderAll();
        }
    }

    private handleKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            this.handleEscape();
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
            }
            return;
        }
        if (event.key === 'ArrowLeft' && this.selectedIndex !== undefined) {
            event.preventDefault();
            this.moveSelected(-1);
            return;
        }
        if (event.key === 'ArrowRight' && this.selectedIndex !== undefined) {
            event.preventDefault();
            this.moveSelected(1);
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
