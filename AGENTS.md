# AGENTS.md

Agent-facing guide for this repository. User-facing setup and URL/API docs are in [README.md](README.md);
do not duplicate them here.

## Stack & layout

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

## Commands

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

## Data flow & invariants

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

## Adding or changing a gate

1. Add the name to the `GateName` union in `src/app/domain.ts`.
2. Add its matrix to `src/app/lib/gates.ts` (row-major, square, size `2^colspan`); `G` derives `colspan`.
3. `gates.spec.ts` automatically verifies unitarity (`G * G† = I`) and reversibility on every basis state for all
   registered gates — no per-gate test needed unless testing gate-specific behavior.
4. Update user-facing gate lists/docs (`README.md`, app help text) if the gate set changes.

## Testing conventions

- `setup-jest.ts` calls `setupZoneTestEnv()` from `jest-preset-angular/setup-env/zone`; do not reintroduce the
  deprecated `jest-preset-angular/setup-jest` import.
- Shared test helpers live in `src/app/lib/test-utils.ts`. Never export helpers from a `*.spec.ts` file: importing
  it re-registers that file's `describe`/`it` blocks in the importing suite.
- Component specs use non-standalone `TestBed`: declare the component **and all child components used in its
  template**, and `imports: [CommonModule]` when built-in pipes are used (e.g. `view2d` uses `number`).
- `Clipboard` from `@angular/cdk/clipboard` is root-provided; component specs need no extra provider.
- Core math is well unit-tested; component specs mostly assert creation; there is no `AppComponent` spec and no
  worker test (extract worker logic into `lib/` to make it testable).

## Lint / tooling notes

- ESLint config is `.eslintrc.json` (`@angular-eslint/recommended` + `@typescript-eslint`). Angular 20's
  `prefer-standalone` and `prefer-inject` are set to **warn** (20 warnings, 0 errors) until the rework; other
  rules are errors.
- `tslint.json` was removed. Unused devDeps remain (see backlog); `ts-node` is only referenced by legacy
  `e2e/protractor.conf.js`.
- Style (`.editorconfig`): 4-space indent, single quotes, semicolons, max line length 160.
- Components use selector prefix `app-`, kebab-case; outputs have no `on` prefix (`operationIndex`, `exit`,
  `gateChange`); templates use Angular control flow (`@if`, `@for` with `track`).
- Keep simulation math in `src/app/lib/` and framework-free so it runs inside the Web Worker.

## Rework backlog (known debt, rough priority)

1. Migrate to standalone components + `bootstrapApplication` and `inject()` (clears lint warnings); update
   component specs to `imports`.
2. Split `AppComponent` (consent, JSON parsing, simulation/worker lifecycle, results UI) into services/components;
   add an `AppComponent` smoke test.
3. Encapsulate `OperationsService` mutations (currently the live array is mutated by views); prefer immutable
   operations and explicit commands (`add/move/remove/setQubit`).
4. Guard `simulate()` against invalid operations (disable button / surface errors); surface the `>32`-qubit
   worker abort to the UI instead of leaving the run stuck as "in progress".
5. Rename `propability` → `probability` with a compatibility plan for the URL callback API.
6. Extract the worker loop into a pure `lib/` function and test it directly; expand component tests beyond
   creation checks.
7. Remove dead tooling/deps (`tslint`, `codelyzer`, decide on Protractor e2e vs. Playwright; then maybe `ts-node`)
   and unused helpers (e.g. `C.new()`).
8. Unify `maxQubitsQuantity` (`environment.ts` vs. `environment.prod.ts` vs. hard-coded 32 in the worker).
