# Web Quantum Computer Simulator

A lightweight, browser-only quantum circuit simulator. The whole UI is a full-screen, zoomable/pannable SVG
circuit diagram with a minimal top toolbar (gate selector + simulation/edit actions + menu). Framework-free
TypeScript + DOM + SVG, built and tested with **Bun**. The state-vector simulation runs locally in a Web
Worker — no program or result data is sent to a server.

Deployment to GitHub Pages is automated by `.github/workflows/pipeline.yml` (`bun install --frozen-lockfile`,
typecheck, tests, build, deploy `dist/`).

## Features

- **Full-screen circuit diagram**: horizontal qubit wires, time left → right, real gate symbols (controls,
  targets, swap crosses, spanning multi-qubit connectors).
- **Editing**: choose a gate from the **Gate** dropdown in the top bar, then hover a wire to preview the
  snapped position and click to place it. Multi-qubit gates require one click per qubit argument in click
  order (e.g. `CX`: control first, target second). Drag a placed gate to move it in time or to other qubits
  (with a live preview; dropping it outside the circuit removes it). Dragging one connection of a multi-qubit
  gate up/down rewires it, and dropping it onto another connection of the same gate swaps those two qubits.
  Drag a qubit label onto another row to reorder/renumber qubits (all operations are remapped), or drop it
  outside the qubit rows to remove that qubit and any gates using it. Click a gate to change its type/qubits
  or delete it. Right-click on the circuit cancels placement/selection like `Esc`.
- **Pan & zoom**: drag the background to pan, wheel/pinch to zoom, `Fit` (or `0`) to reset, `+`/`-` to zoom.
- **Undo/redo**, complement (append the reversed program), clear, add/remove qubits, example circuits.
- **Gate set**: `X`, `Y`, `Z`, `H`, `SP` (phase S), `T`, `√X`, `CX`, `CY`, `CZ`, `SWAP`, `√SWAP`, `CCX`
  (Toffoli), `CSWAP`, plus non-simulated **comments**: `COMMENT` (yellow sticky note on one qubit) and
  `COMMENT_ALL` (tall yellow note spanning every qubit with text rotated 90°). Click a comment to edit its text
  in the inspector; comments are skipped by the simulator and never affect the results.
- **Simulation**: typed-array (`Float64Array`) engine in a module Web Worker with throttled progress and
  cancellation. Up to **20 qubits** (state space `2^n`); qubits with no operations are skipped and their fixed
  `|0>` values are filled back into the results. The Bell pair example (`H` + `CX`) is loaded and simulated
  on startup by default.
- **Wire state labels**: every qubit wire starts at `0 →` and, after a simulation, ends with that qubit's
  outcome and probability (`→ 0 (100%)`, `→ 1 (100%)`, or `→ 0/1 (50% / 50%)`). Editing the circuit drops
  the displayed results.
- **Results**: probability table with qubit values; low-probability outcomes are hidden (< 0.1%) with a note
  showing how many were hidden, and qubits fixed across all outcomes get a synthetic 100% row.
- **Save / Open program files** in the versioned v2 JSON format; legacy `Operation[]` JSON is still accepted.
- **Share links** encode the program in the URL hash; opening one loads the circuit into the editor.
- **Opt-in localStorage persistence** via Menu → “Remember program in this browser” (uncheck to remove).

## Security change: URL automation removed

The legacy URL automation API has been **removed** for security reasons:

- Opening a URL never auto-runs a simulation and never sends results anywhere.
- The callback URL API was removed (no external requests are ever made from the app).
- A share link (`#p=<base64url program>`) only decodes and loads the program into the editor; the user must
  explicitly press Simulate. Foreign or legacy hashes are ignored.

All computation stays in the browser. Local persistence is off unless the user opts in.

## Quick start

Requires [Bun](https://bun.sh/) (CI uses the latest release). No Node/npm/Angular tooling is required.

```bash
bun install
bun run dev        # dev server on http://localhost:3000/
bun test           # bun test unit + DOM smoke tests
bun run typecheck  # tsc --noEmit
bun run build      # production build into dist/ (relative asset paths for GitHub Pages)
bun run preview    # serve dist/ on http://localhost:3000/
bun run e2e        # Playwright E2E against dev + production preview servers
bun run check      # typecheck + unit tests + build
```

One-time browser install for local E2E: `bunx --bun playwright install chromium`. Playwright E2E is also run
in CI.

`bun run d` is a personal release helper (pull, check, commit, push) — do not run it unless you intend to
commit and push.

## Program format

Version 2 (authoritative, exported by the app):

```ts
interface ProgramDocument {
  version: 2;
  qubits: number;              // 1..20, explicit circuit size
  operations: Operation[];
}

interface Operation {
  gn: GateName;                // e.g. "H", "CX", "COMMENT", "COMMENT_ALL"
  qi: number[];                // 0-based qubits in the gate's argument order ([] for COMMENT_ALL)
  text?: string;               // comment text (only used by comment gates)
}
```

Example: `{"version":2,"qubits":2,"operations":[{"gn":"H","qi":[0]},{"gn":"CX","qi":[0,1]}]}` prepares a Bell
pair. All qubits start in `|0>`; for multi-qubit gates `qi` order matches the gate's input order (for `CX`,
`qi[0]` is the control and `qi[1]` is the target; `qi[0]` is the least-significant bit in basis indexes).
Comment gates are stored like any other operation with an optional `text` field: `COMMENT` uses one qubit in `qi`,
and `COMMENT_ALL` uses `qi: []` and spans the whole circuit. Legacy JSON arrays of `{gn, qi}` are accepted on
import and sized to the highest qubit + 1. Built-in examples (Bell pair, GHZ, Teleport |1>) include comment notes
explaining the circuit.

## Share links

`#p=<base64url(compact v2 JSON)>` — generated by `Share` (copied to the clipboard). On page load the program is
decoded into the editor and the hash is cleared; it never auto-simulates or calls external URLs.

## Project layout

```text
src/
  core/      framework-free typed-array engine: gates, state vector, validation, pure simulate(), result calc
  worker/    message protocol, thin Web Worker adapter, main-thread client
  ui/        store (undo/redo), pure layout, SVG renderer, pan/zoom controller, app shell, template/help
  io/        v1/v2 program parsing, share-link hashing, opt-in localStorage, examples
  main.ts    entry point
  dev-server.ts  dev (Bun HTML bundling) and preview servers
scripts/build.ts  builds app + worker into dist/
e2e/app.e2e.ts    Playwright end-to-end tests (menu, gate selection, drag & drop, simulation)
playwright.config.ts  runs tests against dev server and built preview server
```

## License

See the “Legal” section in the app. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND. The
repository's `package.json` declares `UNLICENSED`.
