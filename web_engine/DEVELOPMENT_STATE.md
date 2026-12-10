# Development state · 2026-12-09

**Version** 10.8-dev.1 (unverified build/test execution pending external Node.js 24+ run).  
**Objective** Extend the 10.7-review.1 Reality Debugger core into an integrated Reality Engine with dimensional/coordinate-frame graph contracts, a shared typed physical scene (`rdbg.scene.v1`), Reality Creation, deterministic physics simulation, an independent MNA electrical circuit solver, generalized discrepancy diagnosis, and interactive Virtual Laboratories.

## Checkpoints implemented in 10.8-dev.1 (pending external test execution)

| Subsystem | Implemented capabilities | Status |
|---|---|---|
| Quantity, Unit & Coordinate-Frame Core (`src/science/quantities.js`) | SI 7-base dimensional analysis, SI prefixes, compound units, affine temperatures (`degC`/`degF`/`K`), explicit pixel-vs-SI separation, `rdParseColumnUnit`, calibrated 3D rigid frame transforms (`units.convert`, `frame.transform`). | Implemented; tests written (`tests/quantities.test.mjs`), **unverified** (not yet executed). |
| Graph Boundary Contracts (`src/investigation/contracts.js`, `src/investigation/graph.js`, `src/science/table-and-image-tools.js`) | `asset.series` emits `seriesMetadata` with explicit declared or `unknown` units and coordinate frame. Graph edges propagate derived units into `data.analyze` and `data.densityMoments`, auto-convert compatible time units (e.g. `ms` -> `s`) into `data.resample`, and reject incompatible dimensions or uncalibrated pixels. Legacy direct tool outputs remain untouched for 10.6 parity. | Implemented; **unverified**. |
| Universal Physical World & Reality Creation (`src/science/world.js`) | Shared typed `rdbg.scene.v1` schema with explicit `measured`/`inferred`/`assumed`/`unknown` epistemic tags, natural-language-to-scene Reality Creation (`scene.create`), reconstruction-to-scene conversion (`scene.fromReconstruction`), RK4 Newtonian/spring/drag/pendulum/contact simulator (`scene.simulate`), and Three.js / Unreal Engine descriptor export (`scene.exportAdapter`). | Implemented; tests written (`tests/world.test.mjs`), **unverified**. |
| Independent Circuit Solver (`src/science/circuits.js`) | Modified Nodal Analysis (MNA) for arbitrary netlists (`R`, `C`, `L`, `V`, `I`, Shockley diode `D`, `VCVS`): DC operating point with Newton-Raphson and KCL residual verification (`circuit.solveDC`), AC complex phasor Bode sweep (`circuit.solveAC`), implicit Backward Euler transient simulation (`circuit.solveTransient`), and 3D scene synchronization (`circuit.toScene`). | Implemented; tests written (`tests/circuits.test.mjs`), **unverified**. |
| Generalized Discrepancy Diagnosis (`src/science/diagnosis.js`) | Hypothesis comparison across noise, constant offset, scale error, affine calibration, linear drift, and nonlinear divergence with BIC parsimony, Durbin-Watson autocorrelation, ambiguity detection, and optimal next-measurement recommendation (`diagnose.discrepancy`, `scene.compareObservation`). | Implemented; tests written (`tests/diagnosis.test.mjs`), **unverified**. |
| Virtual Laboratories & UI Workbench (`src/web/lab.js`, `src/web/index.html`, `src/web/styles.css`) | Progressive-disclosure tabs preserving the default Reality Debugger view while adding Virtual Lab & Reality Creation (3D projected canvas viewport, yaw/pitch/time controls, JSON editor, energy/trajectory plots, CSV/JSON/Unreal export) and Circuit Lab (2D schematic canvas, netlist editor, DC/AC/Transient MNA controls, Bode/waveform plots, 3D scene sync). | Implemented; **unverified** in browser. |

## Architecture decisions preserved

- All 15 static routes in `build-manifest.json` and all 56 prior catalog tools remain intact; new science modules are bundled into `/engine.js` and `src/web/lab.js` into `/app.js`, requiring no changes to `src/worker/routes.js`, D1 storage, or authentication.
- Legacy direct calls (`RDEngine.run(...)`) retain their exact 10.6/10.7 JSON shapes so `tests/legacy-compare.mjs` parity is preserved.

## Known defects, limitations and unverified capabilities

- **All 10.8-dev.1 builds and tests are unverified** because this authoring environment lacked a Node.js runtime and Chromium browser.
- Physics simulation (`scene.simulate`) models point-mass/rigid-particle translation, springs, drag, distance constraints, and plane contacts; full 3D rotational inertia tensors, rigid-body-to-rigid-body collisions, and deformable meshes are not yet implemented.
- Natural-language Reality Creation (`scene.create`) uses deterministic parameter extraction for mechanics templates (projectile, gravity/contact, mass-spring, pendulum) plus full JSON scene editing; arbitrary open-ended multi-physics scene synthesis still requires optional AI orchestration calling `scene.create` with structured JSON.
- Circuit transient solver uses first-order implicit Backward Euler; high-Q resonant circuits require small `stepSeconds`.
- Real Cloudflare D1, external AI providers, browser camera/sensor capture, and Chromium E2E UI smoke tests remain unverified.

## Next implementation objective

1. Run `npm test`, `node tests/legacy-compare.mjs`, and `python tests/browser_smoke.py` in Node.js 24+ to verify all existing 21 tests plus the 4 new test suites (`quantities`, `world`, `circuits`, `diagnosis`).
2. Extend dimensional & coordinate-frame boundary contracts to `asset.stereo` -> `scene.fromReconstruction` -> `scene.simulate` and `asset.acquisitionSeries` -> `data.resample`.
3. Add interactive parameter sweeps and real-vs-virtual overlay plotting directly inside the Virtual Lab UI.
