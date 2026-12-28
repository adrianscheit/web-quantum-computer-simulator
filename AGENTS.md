# AGENTS.md

Agent-facing guide for this repository. User-facing setup and URL/API docs are in [README.md](README.md);
do not duplicate them here.

## Rework direction (current goal)

The repo is being rewritten into a small static app:

- **Tooling:** Node/npm/Angular/Jest/Protractor → **Bun** (package manager, scripts, `bun test`, `bun build`;
  `tsc --noEmit` for typecheck; likely Biome for lint/format; Playwright for e2e; `happy-dom` for DOM tests).
- **UI:** Angular → **framework-free TypeScript + DOM + SVG** with a small explicit store and pure
  layout/render modules. No component framework.
- **Primary UX:** the 1D list + 2D table views → a **zoomable/pannable 2D circuit diagram** (horizontal qubit
  wires, time left→right, real gate symbols, drag-and-drop editing). JSON stays as import/export; a compact
  operation list/inspector is optional.
- **Engine:** framework-free typed-array simulation core in a Web Worker: `Float64Array` state/gate matrices
  with reused scratch buffers instead of `C` objects; pure testable `simulate(...)` loop; thin worker adapter.
- **Compatibility:** keep accepting legacy `Operation[]` (`{gn, qi}`) programs and legacy URL/callback behavior;
  add a versioned v2 program format and a compatibility plan for renaming `propability` → `probability`.
- **Non-goals:** backend/server simulation, accounts, anything requiring program data to leave the browser.

### Target layout (indicative)

```text
src/
  core/          framework-free: complex/typed-array engine, gate registry, circuit model + validation,
                 simulate(operations, qubits, onProgress), result calculation
  worker/        thin Web Worker wrapper (message protocol, progress throttle, cancel)
  ui/            vanilla TS: store/state, pure circuit layout, SVG renderer + pan/zoom controller,
                 gate palette, inspector, results panel, JSON/QASM dialog
  io/            program formats v1/v2, compressed share links, callback API, localStorage, QASM import/export
  main.ts
sample-api-user/ demo callback receiver
```

### Phases & next steps

0. **Spikes & baseline**
   - Verify Bun end-to-end: worker bundling (`new Worker(new URL('./worker.ts', import.meta.url))`), dev server,
     `bun build`; fallback is Bun for tooling + Vite for dev/build.
   - Generate golden fixtures from the current engine (all gates, Bell pair, teleportation, random circuits)
     so the rewrite can be verified for parity before Angular is removed.
   - Lock the MVP parity checklist: 14 gates, JSON import/export, validation, simulate/progress/cancel,
     quick result, complement, share links, callback API, localStorage consent.
1. **Core engine rewrite**
   - Typed-array complex state/matrices, pure simulation loop, validation, result aggregation.
   - Port `lib/*.spec.ts` to `bun test`; add parity tests against golden fixtures; document qubit-bit convention.
2. **App shell + circuit diagram**
   - Explicit store + undo/redo (snapshot or command stack); pure layout scheduling (time slots from qubit
     dependencies, multi-qubit spans) with testable geometry output.
   - SVG renderer (wires, gates, controls/targets/connectors), pan/zoom (wheel around cursor, drag, pinch,
     fit/reset), palette drag/drop, select/edit/delete/reorder, JSON import/export modal.
3. **Simulation UX + compatibility**
   - Worker wiring, progress/cancel, result/probability view, quick result on the circuit.
   - Legacy URL hash parsing + compressed share links; callback API with v2 `probability`;
     guard invalid operations and surface qubit-limit errors in the UI.
4. **Extras & polish**
   - Parameterized rotation gates, QASM import/export, step-through/playback, probability bars/amplitudes/
     Bloch spheres, shots/measurement, result export; keyboard/touch accessibility, optional PWA.
5. **Decommission legacy**
   - Remove Angular/Node configs and deps; switch CI to Bun (`oven-sh/setup-bun@v2`,
     `bun install --frozen-lockfile`, typecheck, `bun test`, `bun run build`, deploy);
     update README/AGENTS and delete `package-lock.json`/old tooling.

### Open decisions (resolve during spikes)

- Bun-only bundler/dev server vs Bun + Vite.
- SVG first (recommended) vs Canvas renderer; revisit only if gate counts demand it.
- Lint/format: Biome vs ESLint/Prettier; DOM tests: happy-dom + Playwright.
- Exact v2 program format (explicit qubit count, parameters, metadata) and QASM scope.
- API versioning window for `propability` → `probability` and URL/callback compatibility guarantees.
- Default max qubits/warning policy and performance target (e.g. comfortable ~20 qubits in typed arrays).

### Success criteria

- Static build hosted on GitHub Pages with no Angular/Node runtime tooling left in the repo.
- Engine parity with current behavior within tolerance; `bun test` green; Playwright covers pan/zoom,
  gate add/edit/delete, simulation run, and share link.
- Circuit diagram usable with mouse, touch, and keyboard; validation/progress/cancel/errors visible.
- Hot simulation loop allocates no per-amplitude objects; qubit limits consistent between UI and worker.
- Legacy programs/links/API remain accepted or have a documented migration path.

## Current implementation (pre-rework — parity reference)

> The sections below describe the existing Angular app being replaced. Keep its behavior and invariants in
> mind for parity and compatibility until the rewrite lands.

### Stack & layout

- Angular 20, NgModule-based (`AppModule`), components are `standalone: false` (standalone/inject migration pending).
- TypeScript 5.8 strict + `strictTemplates`; RxJS 7; zone.js; `@angular/cdk` only for `Clipboard`.
- Tests: Jest 29 + `jest-preset-angular` 14 via `@angular-builders/jest`.
- Build: `@angular-devkit/build-angular:application`; Web Worker compiled with `tsconfig.worker.json`.
- CI (`.github/workflows/pipeline.yml`): `npm ci` → `npm test` → `npm run build` → deploy `dist/` to GitHub Pages.
  Because CI uses `npm ci`, keep `package.json` and `package-lock.json` in sync.

```text
src/app/
  domain.ts                     Shared types: GateName union, Operation, Result, StepperData, Gate2DView
  lib/                          Framework-free simulation core (runs in UI and worker)
    c.ts                        Complex arithmetic (in-place mutation; used as matrix/vector cell)
    g.ts                        Gate: row-major C[] matrix, widthAndHeight, colspan, validation, matrix multiply
    gates.ts                    Gate registry: `gates` array + `gatesMap` keyed by GateName
    v.ts                        State vector: bit helpers, step(gate, qi), calcResults()
    test-utils.ts               vectorsEquals() shared by specs
  stepper.worker.ts             Web Worker simulation loop
  services/
    operations.service.ts       Source of truth for Operation[]; emits `operationsChange`
    validated-operations.service.ts  Derived on each change: validatedOperations, qubitsQuantity, usedQubits
  app.component.*               Root page: layout, JSON editor, consent/localStorage, simulation orchestration
  view1d/                       Operation list view
  view2d/ + view2d/gate/        2D circuit table view and cell
  operation/                    Operation edit dialog
  gate-select/ + default-gate/  Gate picker; gate-view/ gate preview
  sample-code/                  Copy-to-clipboard code snippet (uses CDK Clipboard)
  link/                         External link helper
  utils/utils.ts                eventTargetValue(event)
sample-api-user/index.js        Demo callback receiver for the URL API
```

### Commands (current Angular app)

These apply until the rewrite switches scripts/CI to Bun (see phases above).

| Goal | Command |
| --- | --- |
| Full test suite (CI-style) | `npx jest --ci` (fast, non-watch) |
| Single test file | `npx jest src/app/lib/v.spec.ts` |
| Tests via Angular builder | `npm test` |
| Lint | `npm run lint` (runs `ng lint --fix`; `.eslintrc.json`) |
| Production build | `npm run build` |
| Dev server | `npm start` |

Do not run `npm run d` unless the user explicitly wants a commit + push. `npm run e2e` is legacy Protractor
and not exercised by CI.

### Data flow & invariants

- **Operations are the source of truth.** `OperationsService` exposes its live internal array through
  `operations`; several components mutate it in place (`OperationComponent.close`, `View2dComponent.addQubitBefore`
  / `deleteQubit`) and then call `emitChange()`. Nothing reacts until `emitChange()` is called.
- `operationsChange` subscribers (set up in constructors, root lifetime, no unsubscribe): `AppComponent` (resets
  results/quickResult, re-serializes `programJson`), `ValidatedOperationsService` (recomputes stats/validation),
  `View2dComponent` (rebuilds `programGUI`).
- **Validation** (`ValidatedOperation`): looks up gate in `gatesMap`, then `G.validateQubitIndexes` checks
  `qi.length === colspan`, uniqueness, integer, `>= 0`, `< environment.maxQubitsQuantity`. Invalid operations are
  kept in the list and highlighted. `AppComponent.simulate()` does **not** reject invalid operations, while the
  worker assumes every gate exists (`gates[i]!`) — fix before extending simulation.
- **Simulation:** each run creates a Worker (`new Worker(new URL('./stepper.worker', import.meta.url))`) and posts
  `StepperData`. Worker starts from `V.newSimpleState(qubitsQuantity)` (all `|0>`), alternates two buffers while
  applying `state.step(gate, qi, resultState)`, posts progress at most every ~300 ms, then sets
  `progress = 1`, `results = state.calcResults()`, `endTime`. `calcResults` drops zero-amplitude basis states,
  filters probabilities `<= 0.02`, prepends a synthetic probability-1 row for qubits that stay constant across all
  outcomes, and sorts descending.
- **Qubit limits:** `environment.maxQubitsQuantity` is `20` in dev and `32` in prod; the worker independently
  aborts (logs `console.error`, posts nothing) when `qubitsQuantity > 32`. State space is `2^n`; above ~16 qubits
  is noticeably slow. `V.takeBits`/`setBits` define the qubit-index→matrix-bit convention; multi-qubit gate `qi`
  order is significant.
- **Callback:** on completion `AppComponent` does an `HttpClient.get(callback + encodeURIComponent(JSON.stringify(results)))`;
  CORS is the callback server's responsibility. URL-hash parsing happens in `AppComponent.ngOnInit` (see README).
- **Persistence:** `localStorage` key `program` is written only after the user accepts the on-page consent
  (`cookies` getter/setter); `beforeunload` persists when consent is set.
- **Public JSON field `Result.propability`** is a typo baked into the results/callback API. Do not rename without
  a backward-compatible migration.

### Adding or changing a gate

1. Add the name to the `GateName` union in `src/app/domain.ts`.
2. Add its matrix to `src/app/lib/gates.ts` (row-major, square, size `2^colspan`); `G` derives `colspan`.
3. `gates.spec.ts` automatically verifies unitarity (`G * G† = I`) and reversibility on every basis state for all
   registered gates — no per-gate test needed unless testing gate-specific behavior.
4. Update user-facing gate lists/docs (`README.md`, app help text) if the gate set changes.

### Testing conventions

- `setup-jest.ts` calls `setupZoneTestEnv()` from `jest-preset-angular/setup-env/zone`; do not reintroduce the
  deprecated `jest-preset-angular/setup-jest` import.
- Shared test helpers live in `src/app/lib/test-utils.ts`. Never export helpers from a `*.spec.ts` file: importing
  it re-registers that file's `describe`/`it` blocks in the importing suite.
- Component specs use non-standalone `TestBed`: declare the component **and all child components used in its
  template**, and `imports: [CommonModule]` when built-in pipes are used (e.g. `view2d` uses `number`).
- `Clipboard` from `@angular/cdk/clipboard` is root-provided; component specs need no extra provider.
- Core math is well unit-tested; component specs mostly assert creation; there is no `AppComponent` spec and no
  worker test (extract worker logic into `lib/` to make it testable).

### Lint / tooling notes

- ESLint config is `.eslintrc.json` (`@angular-eslint/recommended` + `@typescript-eslint`). Angular 20's
  `prefer-standalone` and `prefer-inject` are set to **warn** (20 warnings, 0 errors) until the rework; other
  rules are errors.
- `tslint.json` was removed. Unused devDeps remain (see backlog); `ts-node` is only referenced by legacy
  `e2e/protractor.conf.js`.
- Style (`.editorconfig`): 4-space indent, single quotes, semicolons, max line length 160.
- Components use selector prefix `app-`, kebab-case; outputs have no `on` prefix (`operationIndex`, `exit`,
  `gateChange`); templates use Angular control flow (`@if`, `@for` with `track`).
- Keep simulation math in `src/app/lib/` and framework-free so it runs inside the Web Worker.

### Legacy debt to resolve or remove during the rewrite

- `AppComponent.simulate()` accepts invalid operations; the worker assumes valid gates (`gates[i]!`). Guard
  before simulating in the new UI.
- Worker aborts silently when `qubitsQuantity > 32` (logs only, posts no result, UI stays "in progress");
  surface errors as a proper UI state.
- `OperationsService` exposes a live mutable array mutated by views; replace with an immutable store + commands.
- `Result.propability` typo is part of the legacy API; migrate deliberately (see open decisions).
- `environment.maxQubitsQuantity` (dev 20 / prod 32) diverges from the worker's hard-coded 32; unify.
- Dead/legacy tooling and deps: tslint/codelyzer, Protractor/e2e, ts-node, unused helpers (e.g. `C.new()`);
  there is no `AppComponent` spec and no worker test.
- Duplicated/noisy UI: 1D/2D views and repeated Simulate/Complement buttons — replaced by the new circuit UI.
