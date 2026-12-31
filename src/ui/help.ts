import { MAX_QUBITS, MIN_RESULT_PROBABILITY } from '../core/domain.ts';
import { GATES } from '../core/gates.ts';
import { escapeHtml } from './template.ts';

export const helpHtml = (): string => {
    const minPercent = `${MIN_RESULT_PROBABILITY * 100}%`;
    const gateRows = GATES.map((gate) =>
        `<tr><td><strong>${escapeHtml(gate.name)}</strong></td><td>${escapeHtml(gate.desc)}</td>`
        + `<td>${gate.colspan}</td></tr>`,
    ).join('');

    return `
<h3>Quick start</h3>
<ul>
  <li>Choose a gate from the <strong>Gate</strong> dropdown in the top bar, then hover a wire to preview the
  snapped position and click to place it. Multi-qubit gates take one click per qubit argument, in click order
  (for <code>CX</code>, first the control, then the target).</li>
  <li>Drag a placed gate to move it in time or to another qubit; drop it outside the circuit to remove it.
  Click it to edit its gate type/qubit arguments or delete it. Drag a qubit label (left of the wires) onto another
  row to reorder/renumber qubits; drop it outside the rows to remove that qubit (operations using it are removed too).</li>
  <li>Use <strong>Save</strong> to download the program as a JSON file and <strong>Open</strong> to load one from disk.</li>
  <li>Drag the background to pan, use the mouse wheel / pinch to zoom, and press <kbd>Fit</kbd> to reset the view.</li>
  <li>Press <kbd>Simulate</kbd> (bottom-right of the editor) to run the circuit locally in a Web Worker; a cancelable progress dialog blocks the editor while it runs, and results appear in the results panel.</li>
  <li>All qubits start in |0&gt; (shown as <code>0 →</code> at the left of each wire). After simulating, each wire ends with its outcome and probability; editing the circuit clears those results. Results below ${minPercent} probability are hidden, with a note in the results panel telling you how many very-low-probability outcomes were hidden; qubits fixed across all outcomes are shown in a 100% row.</li>
  <li>The simulator supports up to ${MAX_QUBITS} qubits; the state space grows as 2<sup>n</sup>.</li>
  <li><strong>Comments</strong> are yellow sticky notes for explaining a circuit: <code>COMMENT</code> sits on one qubit
  and <code>COMMENT_ALL</code> spans every qubit (vertical note with rotated text). Click a comment to edit its text
  in the inspector. Comments never affect the calculation and are skipped by the simulator.</li>
</ul>
<h3>Shortcuts</h3>
<ul>
  <li><kbd>Ctrl/⌘+Enter</kbd> simulate · <kbd>Ctrl/⌘+Z</kbd> undo · <kbd>Ctrl/⌘+Shift+Z</kbd> redo</li>
  <li><kbd>Delete</kbd> remove selected gate · <kbd>Esc</kbd> or right-click on the circuit cancels placement / clears selection</li>
  <li><kbd>+</kbd>/<kbd>−</kbd> zoom · <kbd>0</kbd> fit</li>
</ul>
<h3>Gates</h3>
<table class="help-table">
  <thead><tr><th>Name</th><th>Description</th><th>Qubits</th></tr></thead>
  <tbody>${gateRows}</tbody>
</table>
<h3>Privacy &amp; security</h3>
<p>
  Everything runs in your browser. Programs are never uploaded to a server. The only network activity is
  loading this static page. Share links encode the program in the URL hash and only load it into the editor —
  they never auto-run simulations or call external URLs. Local persistence is opt-in via the Menu and can be
  removed at any time by unchecking “Remember program in this browser”.
</p>
<h3>Legal</h3>
<p>
  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND. The author takes no responsibility for
  anything, including correctness of calculations or external links. The software is free to use under the
  repository's UNLICENSED terms. For scientific work, please reference this project.
</p>
<p>
  Helpful background: <a href="https://en.wikipedia.org/wiki/Quantum_logic_gate" target="_blank" rel="noopener noreferrer">Quantum logic gate (Wikipedia)</a>.
</p>
`;
};
