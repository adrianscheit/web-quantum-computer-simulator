# AGENTS.md

Agent-facing guide for this repository. User-facing setup and program-format docs live in [README.md](README.md);
do not duplicate them here.

## Stack

- **Runtime/tooling:** Bun (package manager, `bun test`, `bun run dev`, `bun run build`, `bun run preview`),
  latest TypeScript with `tsc --noEmit`. No Node/npm/Angular/Jest/ESLint/Protractor tooling remains.
- **UI:** framework-free TypeScript + DOM + SVG. No component framework or runtime dependencies.
- **Tests:** `bun test` (unit + happy-dom DOM smoke tests) and Playwright E2E (`bun run e2e`) against both the
  dev server and the built preview server.
- **Simulation:** typed-array (`Float64Array`) state/gate matrices, ping-pong scratch buffers, pure
  `simulate()` loop; thin module Web Worker (`src/worker/`).
- **Deploy:** GitHub Pages via `.github/workflows/pipeline.yml` using `oven-sh/setup-bun@v2`. `dist/` is
  built with relative asset paths (`./chunk-*.js`) so it works under the repo subpath.
- **Code style (`.editorconfig`):** 4-space indent, single quotes, semicolons, max line length 160.

## Commands

| Goal | Command |
| --- | --- |
| Install | `bun install` (CI: `bun install --frozen-lockfile`) |
| Dev server | `bun run dev` (http://localhost:3000/) |
| Tests | `bun test` |
| E2E tests | `bun run e2e` (one-time: `bunx --bun playwright install chromium`) |
| Typecheck | `bun run typecheck` |
| Production build | `bun run build` |
| Preview build | `bun run preview` |
| Full check | `bun run check` |

Do not run `bun run d` unless the user explicitly wants a commit + push.

## Architecture & invariants

```text
src/
  core/
    domain.ts      GateName union, GATE_NAMES order, Operation, Result { probability, values }, MAX_QUBITS=20
    gates.ts       Gate registry (split re/im typed arrays), matrixMultiply, adjoint, GATES/gatesMap
    state.ts       takeBits/setBits/applyGate, newState/emptyState, getQubitsValues, calcResults, calcMarginals
    validate.ts    validateQubitIndexes/validateOperation/validateProgram/qubitStats
    simulate.ts    pure simulate({operations, qubitsQuantity, onProgress, shouldCancel, ...})
  worker/
    protocol.ts    WorkerRequest/WorkerResponse message types
    simulation.worker.ts  message adapter around simulate()
    client.ts      runSimulation() -> { cancel() }; worker URL is ./simulation.worker.js
  ui/
    store.ts       ProgramStore: immutable snapshots + undo/redo, qubit auto-growth, max qubit guard
    layout.ts      pure scheduling into columns + geometry/point helpers + findMoveTarget
    edit.ts        pure drag-edit helpers: connection rewire/swap, clamped gate shift, operation equality
    render.ts      SVG renderer (wires, gate symbols, control dots/targets/connectors, selections/errors)
    panzoom.ts     pointer drag pan, wheel/pinch zoom around cursor, fit, background click
    template.ts    app HTML template, escapeHtml, qubitRoleLabel
    help.ts        Help/Legal modal content
    app.ts         App orchestrator: DOM refs, events, inspector, results, modals, share, persistence, keys
  io/
    program.ts     parse v1 `Operation[]` and v2 `{version, qubits, operations}`, serialize v2
    share.ts       #p=<base64url(v2)> encode/decode; load-only (no auto-run/callback)
    storage.ts     opt-in localStorage helper (key `program`)
    examples.ts    Bell pair, GHZ, Teleport |1> (comment notes explain each step)
  main.ts          mounts App into #app
  dev-server.ts    dev server (Bun HTML bundling + worker route) and static preview server
scripts/build.ts   Bun.build app HTML + separate simulation.worker.js into dist/
```

- **Qubit/bit convention (parity-critical):** `takeBits` folds `qi` in argument order (first arg is the most
  significant local bit); `setBits` writes local index low bit into the last `qi` entry. `values[0]` is qubit 0
  (LSB). Keep this identical to the legacy Angular engine.
- **`calcResults` parity:** drops zero amplitudes, prepends a synthetic probability-1 row with `undefined` for
  non-constant qubits when multiple outcomes exist, filters `<= MIN_RESULT_PROBABILITY` (0.001), sorts descending,
  and reports how many non-zero outcomes were hidden by the threshold. `calcResultsDetailed` accepts an
  optional `expandValues` mapper (`simulate()` passes its compaction expander) so constant detection runs on
  full-width rows and untouched `|0>` qubits stay visible as fixed values even when every outcome row is filtered
  out. Field renamed from legacy `propability` to `probability` (no results API remains).
- **Qubit marginals:** `calcMarginals(state, qubitsQuantity)` sums per-qubit zero/one probabilities over ALL
  amplitudes, ignoring the results threshold. `simulate()` expands them to full qubit width (untouched qubits
  `{ zero: 1, one: 0 }`) and returns `marginals: QubitMarginals[]` through the worker protocol; the circuit
  diagram's output labels render these directly, so qubits that are 50/50 across many filtered-out outcomes
  (e.g. 11 H gates) still show accurate percentages instead of `→ 0/1`.
- **Comments:** `COMMENT` (one qubit, yellow sticky note box) and `COMMENT_ALL` (`qi: []`, tall yellow note
  spanning every qubit with text rotated 90°) are rendered from `operation.text` (optional string, preserved by
  `cloneOperation`, store/edit helpers, and v2 JSON). They carry `comment: true` in `gatesMap` (plus
  `allQubits: true` for `COMMENT_ALL`), reserve all rows in layout when `allQubits`, and are stripped before
  validation/simulation in `simulate()` and in `app.simulate()` (so they never mark qubits as used). The
  inspector edits their text via `data-field="text"`.
- **Unused qubits:** `simulate()` compacts only qubits referenced by operations into a dense index space
  (ascending original order), simulates that smaller state, and expands result rows back to the full
  `qubitsQuantity` with untouched qubits fixed at `false` (|0>). Trailing and interior unused qubits are both
  skipped.
- **`simulate()` validates first:** unknown gates, wrong qubit counts, duplicate/negative/out-of-range qubits,
  and `qubitsQuantity > MAX_QUBITS` throw descriptive errors. The UI validates before starting a worker and
  selects/shows the offending operation; the worker also catches and posts an `error` message.
- **Hot loop allocations:** `applyGate` writes into a reused `StateVector`; `simulate()` ping-pongs two
  buffers. Do not introduce per-amplitude objects in `core/`.
- **Worker build:** `scripts/build.ts` emits `dist/simulation.worker.js` next to the app bundle. `client.ts`
  resolves it with `new URL('simulation.worker.js', document.baseURI)` (do **not** use `import.meta.url` — Bun's
  dev server rewrites it to a `file://` source path and the browser blocks the Worker with a security error).
  The dev server serves the bundled worker at `/simulation.worker.js` (and `/_bun/client/simulation.worker.js`
  as an alias). Keep these in sync when changing build/dev scripts. E2E runs simulation in both dev and
  preview modes to guard this.
- **Store:** operations are immutable snapshots with snapshot undo/redo (max 100). Mutations throw on invalid
  index/qubit limits; `app.ts` wraps them in `attempt()` and toasts errors. Adding/updating an operation
  auto-grows `qubits` (never shrinks). Removing the last qubit is refused while in use.
- **Layout:** gates are scheduled into columns; disjoint-qubit gates may share a column (safe: they commute),
  but a multi-qubit gate reserves every row between its first and last qubit so connectors never overlap
  another gate in the same column. Click/drop placement uses `pointToColumn`/`pointToQubit` and inserts before
  the first gate scheduled in a later column; points left of `GEOMETRY.left` map to column `-1` so placing at
  the beginning of a wire inserts before all existing gates. Multi-qubit gate placement takes one click per
  argument in click order (no auto-contiguous assignment); while armed, the circuit is rendered in its
  committed layout and the ghost is drawn on the column boundary just before the next gate (or after all
  gates) via `previewBoundaryColumn`/`boundaryCenterX`, so previews never reflow existing gates. The
  reflow happens once when the operation is committed.
- **Startup:** on a fresh load with no share hash and no saved program, the Bell example (`H` + `CX`) is loaded
  (reset undo history) and simulated once automatically when `window.Worker` is available. Shared links and
  saved programs still load without auto-running.
- **Security decision:** the legacy URL auto-simulation and callback API are **removed**. Never reintroduce
  auto-running a hash program or making outbound requests. Share links `#p=` only load into the editor and the
  hash is cleared with `history.replaceState`. Persistence is opt-in via the menu checkbox; unchecking clears
  localStorage.
- **Qubit rows:** each real qubit has a `.qubit-handle` (`data-qubit-index`) over the left label area; PanZoom
  ignores it. The handle draws a visible `.qubit-handle-ring` circle behind the qubit label (so it is obvious
  where to click/drag) and wraps the label text; `.qubit-handle.selected`/`.dragging`/`.removing`/`.drop-target`
  style the ring. Dragging a qubit onto another row reorders/renumbers qubits via `ProgramStore.moveQubit` (all
  operation `qi` remapped, one undo step); dropping it outside the rows removes that qubit via
  `ProgramStore.removeQubitAt` (drops operations using it and shifts higher indexes). Clicking a qubit label
  (pointerdown/up without drag) selects that qubit (`selectedQubit`, mutually exclusive with gate
  `selectedIndex`), highlights its wire/label (`.wire.qubit-selected`, `.qubit-label.selected`) and opens the
  same `#inspector` panel with qubit info (name, row, gates using it, output marginals when results are fresh)
  and a Delete qubit button (`data-action="delete-qubit"`, disabled for the last qubit). The inspector has no
  operation-number header or move-earlier/later buttons.
- **Rendering/UI:** SVG world group is transformed by `PanZoom`; `renderCircuit` replaces only world children
  and preserves the transform. Gate groups carry `data-op-index` for click selection. The top bar has a
  `<select id="gate-select">` (no side palette); choosing a gate sets `activeGate`, and while armed a hover
  pointermove renders a snapped placement ghost (`.gate.ghost.placement`) on the column boundary just before
  the next gate it would be inserted before, while existing gates stay at their committed positions (partial
  argument selections render as partial gate symbols). Hovering an existing gate
  hides it; background pointerup without drag triggers placing the next argument when active. Existing gates
  are dragged via pointer events on the gate (`handleGatePointerDown` + window pointermove/up listeners) and
  relocated in one undo step with `ProgramStore.relocateOperation`; a ghost gate previews the insertion
  boundary between columns without reflowing the rest of the circuit (the original stays dimmed as
  `.dragging`). For a multi-qubit gate, a vertical-only drag (no left/right column change)
  rewires only the grabbed connection (nearest argument row at drag start) to the pointer row; dropping it on a
  row already used by another argument of the same gate swaps those two connections instead of collapsing. A
  vertical-only drag keeps the gate's operation index (same time slot) and previews in place; moving left/right
  relocates the whole gate via `findMoveTarget`, which searches candidate insertion positions and picks the
  layout column closest to the dragged time slot. Dropping outside any valid place (`isValidDropPoint`: off the
  qubit rows, left of the wires, right of the circuit, or outside the SVG) marks the original `.removing` and
  removes the gate in one undo step. Save/Open toolbar and menu buttons download/load the versioned program JSON
  as a file (`quantum-circuit.json`) instead of using a JSON edit dialog. Right-click (`contextmenu`) on the SVG
  cancels like `Esc` (closes
  menu/modal, disarms placement, clears selection) and suppresses the browser context menu. All user/JSON-derived
  strings inserted into HTML must be escaped with `escapeHtml`; SVG text uses `textContent`. The top bar wraps
  (`flex-wrap`) instead of scrolling horizontally, keeping the Menu button and its dropdown always visible;
  panels live inside `.stage` so they never overlap a wrapped top bar.

## Adding or changing a gate

1. Add the name to `GATE_NAMES` in `src/core/domain.ts` (picker/export order).
2. Define it in `src/core/gates.ts` (row-major square matrix, size `2^colspan`; `defineGate` validates).
3. If it is multi-qubit, add its symbol to `appendMultiGateShapes` in `src/ui/render.ts` and role labels in
   `qubitRoleLabel` (`src/ui/template.ts`), plus examples/help if appropriate. Special non-simulated gates
   (like `COMMENT`/`COMMENT_ALL`) use gate options (`comment`, `allQubits`) and special-case rendering/placement.
4. `src/core/gates.test.ts` automatically verifies unitarity and basis-state reversibility for all registered
   gates.

## Testing conventions

- Imports include `.ts` extensions (`allowImportingTsExtensions`); `verbatimModuleSyntax` is on (use `import
  type` for types).
- Core math, scheduling, store, and IO are pure and run under `bun test` directly.
- DOM tests (`src/ui/app.test.ts`) use `happy-dom`: create a `Window`, assign `document`/`window`/`history`/
  `localStorage`/`requestAnimationFrame` globals (no-op rAF for deterministic coordinates), mount a fresh
  `<div id="app">` per test, and close the window in `afterAll`. They cover mount/render (which loads the default
  Bell example), gate-picker placement via pointer events (background click), inspector edits, delete/undo,
  qubit drag reorder/removal, and examples; they do not start a real Worker (auto-simulation is gated on
  `window.Worker`, and tests that need simulation install a fake Worker on both `globalThis` and `window`).
- Playwright E2E (`e2e/app.e2e.ts`, `playwright.config.ts`, `testMatch: '**/*.e2e.ts'` so `bun test` ignores it)
  runs two projects: `dev-chromium` (Bun dev server)
  and `preview-chromium` (build + static preview). It verifies the menu stays in-viewport/unclipped on desktop
  and narrow screens, gate selection + placement, gate drag & drop (qubit change and reordering in one undo
  step), and a real worker simulation (50/50 Bell pair, no page errors). Run the CLI via
  `bunx --bun playwright test` (package script `bun run e2e`); plain `node`/`bunx playwright` may not work in
  restricted environments. WebServer `env` only sets `PORT`; keep `PORT` support in `src/dev-server.ts`.
- Shared helpers live in `src/core/test-utils.ts`; never export helpers from `*.test.ts`.

## Known limitations / next steps

- No QASM import/export, parameterized rotations, step-through/playback, Bloch spheres, or shots yet.
- Placement assigns contiguous qubit blocks; arbitrary mappings are done through the inspector.
- Pan/zoom is not covered by automated tests (only indirectly via mount); add controller math tests if changing
  pinch/zoom logic.
- `src/worker/client.ts` has no unit test; the pure `simulate()` loop and message protocol are the tested core.


