# Reality Engine 12.0 — System Architecture

## Immersive browser frontend

The local Python service serves the Three.js campus at `/world/`. Both Unreal and the browser use the same Python session, physics and reconstruction services. Browser placement posts an existing validated `world.updateEntity` command. The viewport reads the authoritative scene, draws solver playback and traces, and provides contextual tools. The campus scenery and walking collision are presentation geometry, outside the scientific contact model. The existing root browser preview and historical web review bundle remain available.

## Native checkpoint

Unreal Engine 5.8 renders the campus and shared scientific entities. The viewport owns camera movement, hit testing, and playback presentation. Runtime edits submit validated command envelopes to the backend. The `adapter=unreal` request option returns an authoritative viewport snapshot with the corresponding execution results in one HTTP response. The service scopes selection supplied with a prompt to that request.

The bridge converts meters in the shared Y-up basis to Unreal centimeters. It reads initial transforms, shape dimensions, constraints and selected physical properties. Simulated poses, vectors, and time samples come from the backend. The campus shell and furnishings use Unreal collision for navigation. Their contact geometry has yet to be integrated into the deterministic scientific model.

This transport provides asynchronous HTTP commands and snapshots. Native streaming, full cross-client reconciliation, and verified recovery remain open. See the [engineering report](../ENGINEERING_REPORT.md) for the current compilation blocker.

## Architectural Boundaries
1. **Shared Physical World (`schemas/rdbg.scene.v3.schema.json`, `backend/reality_engine/world.py`)**
   - Single renderer-independent source of truth shared across Unreal Engine 5.4+, WebGL2 browser preview, deterministic solvers, virtual instruments, and AI orchestration.
   - Backward-compatible `migrate_v2_to_v3()` upgrades saved 11.0 worlds cleanly.
   - Explicitly separates **visual atmosphere** (`atmosphereVisuals`) from **simulated environment** (`environment` + spatial `regions`) and tags every quantity with epistemic state (`measured`, `inferred`, `assumed`, `simulated`, `unknown`).

2. **Deterministic Scientific Engine (`backend/reality_engine/`)**
   - `quantities.py`: 7-base SI dimensions `[L,M,T,I,Theta,N,J]`, prefixes, compound units, affine temperatures, strict pixel-vs-SI isolation, calibrated 3D rigid frame transforms.
   - `equations.py`: AST-allowlisted SymPy symbolic engine, SciPy `solve_ivp` ODEs, `least_squares` parameter estimation with Jacobian identifiability.
   - `solvers/mechanics.py`: RK4 translational & 3D rotational rigid-body solver (inertia tensors, quaternion orientation, applied forces/torques, sphere-sphere collisions with constrained-pair exclusion, plane contacts, optional N-body Newtonian gravity, multi-region buoyancy/drag, safe AST custom force laws, and experiment branch comparison).
   - `solvers/circuits.py`: Independent Modified Nodal Analysis (DC + Newton-Raphson Shockley diodes + KCL residual verification, AC complex phasor Bode sweep, implicit Backward Euler transient).
   - `solvers/multiphysics.py`: Crank-Nicolson 1D heat PDE, lumped-capacitance conduction/convection/radiation ODE, ideal gas law, hydrostatics/buoyancy, CFL-checked 1D wave PDE, Snell/Fresnel/TIR optics, thin lens, paraxial ABCD optical bench ray tracer, Coulomb field, and DOP853 Lorentz charged-particle solver.
   - `instruments.py`: Unified virtual instrument sampler deriving readings strictly from actual simulated or world state (ruler, caliper, stopwatch, force sensor, accelerometer, gyroscope, thermometer, pressure gauge, voltmeter, ammeter, oscilloscope, photodetector, energy monitor) + CSV export.
   - `reconstruction.py` & `validation.py`: Calibrated stereo, ray triangulation, integrated teammate OpenCV MOG2 video tracking & `CentroidTracker`, and KD-tree Chamfer/Hausdorff/GUM Type A+B uncertainty validation.
   - `persistence.py`: Atomic `.rdbg.json` world save/load with overwrite safeguards and autosave recovery.

3. **Provider-Independent AI Orchestrator (`backend/reality_engine/ai_orchestrator.py`)**
   - Validates all command graphs against `schemas/rdbg.ai-command.v1.schema.json`.
   - Uses compact scene summaries (`summarize_world_for_ai`) to conserve AI context.
   - Supports offline deterministic planning plus optional OpenAI, Anthropic, Gemini, and Ollama providers.

4. **Frontends**
   - **Primary Immersive 3D Frontend (`unreal/RealityEngine/`)**: Modular UE 5.8 C++ source with startup menu, minimal HUD, expandable Slate tools, navigation, campus and laboratory geometry, and scientific overlays. The inherited optical and circuit actors remain available as source modules.
   - **Interactive WebGL2 3D Browser Preview (`preview/index.html`)**: Zero-dependency WebGL2 PBR-lit 3D sandbox with Startup Screen, unified workspace layout, raycast selection, WASD/Orbit camera, scientific overlays, branch comparison, Circuit Lab, Optical Bench, Reconstruction Validation, and live HTTP sync with `127.0.0.1:8765`.
