# Web Quantum Computer Simulator

A browser-only quantum circuit simulator. A program is a list of quantum gates applied to qubits; the state
vector is simulated locally in a Web Worker, so no program or result data is sent to a server.

Deployment is automated to GitHub Pages by the CI workflow in `.github/workflows/pipeline.yml`.

## Project direction

The project is being rewritten as a small static app:

- **Bun** for tooling (package management, tests, build) instead of Node/npm.
- **Framework-free TypeScript + SVG** instead of Angular.
- A **zoomable/pannable 2D circuit diagram** as the primary editor, replacing the current 1D list and 2D table
  views (JSON stays available for import/export).
- A typed-array simulation core in a Web Worker for better performance at higher qubit counts.

The current Angular implementation is the behavioral reference for feature parity. Legacy program JSON
(`{gn, qi}`), share links, and callback behavior will remain accepted, with a versioned `probability` results
field planned. See [AGENTS.md](AGENTS.md) for the target architecture, phases, open decisions, and invariants.

## Features (current implementation)

- Gate set: `X`, `Y`, `Z`, `H`, `SP` (phase S), `T`, `CX`, `CY`, `CZ`, `SWAP`, `CCX` (Toffoli), `√X`, `√SWAP`, `CSWAP`.
- Operation list (1D) and circuit table (2D) program editors.
- JSON program editor, shareable links, and opt-in `localStorage` persistence.
- Web Worker simulation with progress reporting and cancellation, plus a result table showing probabilities.
- "Complement the program" shortcut that appends the reverse sequence of operations.
- Automation URL API: pass a program (and an optional callback) in the URL hash to run it automatically.

## Quick start (current implementation)

Requires Node.js 20+ (CI uses 20.x). The rewrite moves tooling to Bun (see [AGENTS.md](AGENTS.md)).

```bash
npm ci
npm start          # dev server on http://localhost:4200/
npm test           # Jest unit tests
npm run lint       # ESLint (runs with --fix)
npm run build      # production build into dist/
```

The production build uses base href `/web-quantum-computer-simulator/` (see `package.json`).

`npm run e2e` is a legacy Protractor target and is not part of CI. `npm run d` is a personal release helper
(pull, lint, test, build, commit, push) — do not run it unless you intend to commit and push.

## Program format

A program is a JSON array of operations:

```ts
interface Operation {
  gn: GateName;  // gate name, e.g. "X", "H", "CX"
  qi: number[];  // 0-based qubit indices in the gate's argument order
}
```

Example: `[{"gn":"H","qi":[0]},{"gn":"CX","qi":[0,1]}]` prepares a Bell pair on qubits 0 and 1.
All qubits start in `|0>`; the simulator sizes itself to the highest qubit index + 1. For multi-qubit gates,
`qi` order matches the gate's input order (e.g. for `CX`, `qi[0]` is the control and `qi[1]` is the target).

## Automation / URL API

Open:

```text
<origin>/#<URI-encoded program JSON>#<callback URL>
```

The two parts are separated by `#` characters (both URI-encoded when needed):

- Program JSON — required.
- Callback URL — optional. When the simulation finishes, the app sends a `GET` request to
  `<callback URL><URI-encoded JSON results>`. The receiving server must allow the page origin (CORS).

The results payload is an array of objects shaped `{ "propability": number, "values": (boolean | null)[] }`
(the field name is currently spelled `propability` in the legacy API; a versioned `probability` field is planned
with the rewrite). `values` uses `null`/empty for qubits that are not fixed across all outcomes.

`sample-api-user/index.js` is a minimal callback server on port 12345 that prints incoming results.

## Internals & contributing

See [AGENTS.md](AGENTS.md) for the rework direction/phases, current architecture, data flow,
coding/testing conventions, and legacy debt.

## License

See the "Legal" section in the app for conditions and third-party licenses. The repository's `package.json`
declares `UNLICENSED`.

