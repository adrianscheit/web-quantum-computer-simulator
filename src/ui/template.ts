import type { GateName } from '../core/domain.ts';

export const escapeHtml = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/** Human-friendly label for each gate argument (e.g. CX control/target). */
export const qubitRoleLabel = (gateName: GateName | undefined, index: number): string => {
    switch (gateName) {
        case 'CX':
        case 'CY':
        case 'CZ':
            return index === 0 ? 'Control' : 'Target';
        case 'CCX':
            return index < 2 ? `Control ${index + 1}` : 'Target';
        case 'CSWAP':
            return index === 0 ? 'Control' : `Swap ${index === 1 ? 'A' : 'B'}`;
        case 'SWAP':
        case '√SWAP':
            return index === 0 ? 'Swap A' : 'Swap B';
        case 'COMMENT':
            return 'Qubit';
        case 'COMMENT_ALL':
            return 'All qubits';
        default:
            return 'Qubit';
    }
};

export const APP_TEMPLATE = `
<div class="app-shell">
  <header class="topbar">
    <div class="brand" title="Quantum Circuit Simulator">
      <span class="brand-mark" aria-hidden="true">⚛</span>
      <span class="brand-text">Quantum Circuit Simulator</span>
    </div>
    <div class="toolbar">
      <label class="gate-picker" title="Select a gate, then click a wire to place it">
        <span class="picker-label">Gate</span>
        <select id="gate-select" aria-label="Gate to place"></select>
      </label>
      <div class="qubit-control" title="Number of qubits">
        <button id="btn-remove-qubit" aria-label="Remove last qubit" title="Remove last qubit">−</button>
        <span id="qubit-label">Qubits: 2</span>
        <button id="btn-add-qubit" aria-label="Add qubit" title="Add qubit">+</button>
      </div>
      <button id="btn-undo" title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
      <button id="btn-redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
      <button id="btn-fit" title="Fit circuit to view (0)" aria-label="Fit circuit to view">Fit</button>
      <button id="btn-save" class="hide-small" title="Save program as a JSON file">Save</button>
      <button id="btn-open" class="hide-small" title="Open a program JSON file">Open</button>
      <button id="btn-share" class="hide-small" title="Copy share link">Share</button>
      <div class="menu-wrapper">
        <button id="btn-menu" aria-haspopup="true" aria-expanded="false">Menu ▾</button>
        <div id="menu-dropdown" class="dropdown" hidden>
          <button id="btn-complement" class="dropdown-item">Complement program</button>
          <button id="btn-clear" class="dropdown-item">Clear circuit</button>
          <div class="dropdown-label">Examples</div>
          <div id="example-list"></div>
          <hr>
          <button id="btn-menu-save" class="dropdown-item">Save program…</button>
          <button id="btn-menu-open" class="dropdown-item">Open program…</button>
          <button id="btn-menu-share" class="dropdown-item">Copy share link</button>
          <hr>
          <label class="dropdown-check">
            <input type="checkbox" id="chk-persist">
            <span>Remember program in this browser</span>
          </label>
          <hr>
          <button id="btn-help" class="dropdown-item">Help &amp; legal</button>
        </div>
      </div>
    </div>
  </header>
  <main class="stage">
    <svg id="circuit" role="application" aria-label="Quantum circuit diagram">
      <g id="world"></g>
    </svg>
    <div id="hint" class="hint">Choose a gate above, then click a wire to place it. Drag gates to move them.</div>
    <div id="toast" class="toast" hidden></div>
    <aside id="inspector" class="panel inspector" hidden></aside>
    <section id="results" class="panel results" hidden></section>
    <button id="btn-simulate" class="simulate-btn primary" title="Run simulation (Ctrl+Enter)" aria-label="Simulate">
      <span aria-hidden="true">▶</span><span class="btn-label">Simulate</span>
    </button>
    <div id="sim-overlay" class="sim-overlay" hidden role="dialog" aria-modal="true" aria-label="Simulation in progress">
      <div class="sim-dialog">
        <strong>Simulating…</strong>
        <div class="progress-track"><div id="sim-progress-bar" class="progress-bar"></div></div>
        <p id="sim-progress-text" class="muted">Running… 0%</p>
        <button type="button" id="btn-cancel-sim" class="danger">Cancel simulation</button>
      </div>
    </div>
  </main>
  <input type="file" id="file-open" accept=".json,application/json" hidden>
  <div id="modal" class="modal-backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <h2 id="modal-title"></h2>
        <button id="modal-close" class="icon-btn" aria-label="Close">✕</button>
      </div>
      <div id="modal-body" class="modal-body"></div>
    </div>
  </div>
</div>
`;
