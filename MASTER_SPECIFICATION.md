# Reality Engine — Master specification
Reconstructed edition for Codex, based on the previous 73-section specification. Not a verbatim recovery. Continue from the supplied repository; the existing implementation is a foundation, not a limit on the vision.

## 0. Mission
Build an integrated, immersive, editable scientific universe combining Unreal Engine, physical simulation, reconstruction, virtual laboratories and AI-assisted investigation. The world is the interface, not a dashboard. Preserve useful existing code and teammate attribution. Priorities: correctness, complete functionality and visual quality; resource efficiency; then time.

## I. Experience and visual identity
### 1. Core experience
Enter a persistent world, explore freely, construct and reconstruct objects, manipulate experiments, change physical parameters, inspect scientific results, ask AI to act, and save or branch the world. All workflows share one authoritative world model.
### 2. Entry experience
Provide a polished cinematic entry with Enter Reality, Create, Reconstruct, Open World, Virtual Laboratories, Recent Worlds and Settings. Resume saved sessions. Show meaningful loading and errors rather than decorative nonfunctional buttons.
### 3. Default world
Create a spacious, visually coherent research campus with natural terrain, sky, vegetation, paths, architecture, accessible laboratory interiors and open experiment space. Support exploration and interaction rather than a static background. Use available licensed assets and procedural generation; never purchase assets without approval.
### 4. World templates
Support outdoor campus, infinite grid, workshop, mechanical laboratory, electrical laboratory, optical laboratory, thermal laboratory, space, lunar and custom environments. Templates are editable starting states, not separate hardcoded applications.
### 5. Visual quality
Use Unreal lighting, shadows, physically based materials, reflections and appropriate environmental detail. Distinguish metal, glass, rubber, plastic, wood, concrete, water, soil, ceramic and electronic components. Use scalable quality presets. Avoid presenting generic colored primitives as finished scientific equipment.
### 6. Color and design system
Use dark neutral interface surfaces #0B1018, #151D29, #202B39; primary text #F1F5F9, secondary #94A3B8; interaction #38BDF8, scientific accent #2DD4BF, selection #60A5FA, warning #FBBF24, error #F87171, success #34D399, unknown #64748B. Preserve natural world colors. Scientific overlays: velocity cyan, acceleration amber, force orange, momentum violet, electric field blue, magnetic field purple, measured green, simulated cyan, reference white, discrepancies red/orange, uncertainty translucent amber. Include legends, units, accessible labels and contrast. Separate visual lighting from physical atmosphere settings.

## II. Navigation and manipulation
### 7. Movement
Implement first-person WASD, mouse look, jump, sprint, crouch, interaction and pause; third-person inspection, unrestricted free flight, orbit, orthographic views and teleportation. Remappable controls and clear contextual hints. Flight and inspection must not alter scientific object state accidentally.
### 8. Scale
Support appropriate scene scales from microscopic to astronomical through explicit units, coordinate frames, origin management and precision strategies. Separate camera magnification from physical size. Document numerical limits.
### 9. Selection
Single and multiple selection, outline, hierarchy, component selection, contextual menus and clear active target. Selection must correspond to real entities and remain consistent across views.
### 10. Manipulation
Grab, release, push, translate, rotate, resize, duplicate, delete, group, attach, lock, align and snap. Provide gizmos and exact numeric editing. Distinguish physical interaction from direct editing. Support undo and redo.
### 11. Construction
Provide searchable reusable assets, procedural generation, imports, reconstructed objects and mathematical geometry. Include primitives, springs, rods, pulleys, gears, bearings, pendulums, motors, generators, electrical components, lenses, mirrors, prisms, instruments, containers and supports. Components need meaningful geometry and applicable physical models.
### 12. Inspector
Expose geometry, transforms, mass, inertia, material, mechanical, thermal, electrical and optical properties, constraints, units, uncertainty and provenance. Distinguish measured, inferred, assumed, simulated and unknown values. Show which properties actually affect active models.

## III. Control reality
### 13. Environment
Edit gravity magnitude and direction, pressure, temperature, density, fluid properties, wind, friction, electric and magnetic fields, boundaries and spatial regions. Clearly distinguish active simulation parameters from descriptive metadata.
### 14. Time
Play, pause, single-step, slow down, accelerate, scrub recorded history, restore checkpoints and branch experiments. Do not claim arbitrary reverse integration is equivalent to restoring recorded state. Synchronize time and instruments.
### 15. Comparative worlds
Clone experiment state, vary parameters, run comparable branches and inspect aligned trajectories, measurements and differences. Preserve initial conditions and provenance.
### 16. Custom laws
Allow validated user-defined equations, forces, ODEs, initial and boundary conditions, material models and constraints. Check dimensions and supported domains. Label hypothetical physics separately from established physical models. Never execute arbitrary untrusted code as a formula.

## IV. Interface
### 17. Layout
Make the 3D viewport dominant. Minimal HUD by default; compact top controls for world, save, undo, simulation and settings; contextual tools, dockable inspector and searchable hierarchy; expandable timeline and AI input. Fullscreen and immersive modes. Scientific panels should appear when relevant, not permanently obscure the world.
### 18. Interaction quality
Every visible control must perform its advertised action or clearly indicate unavailability. Include shortcuts, tooltips, progress, cancellation, validation errors and recoverable failures. Support keyboard and mouse navigation and responsive layouts.
### 19. Scientific overlays
Render vectors, fields, trajectories, center of mass, axes, measurement annotations, temperature, pressure, stress, waves, rays, energy and uncertainty where supported by real computed data. Include units, scales and legends. Do not fabricate fields for visual effect.

## V. Reality creation
### 20. Natural-language creation
Translate open-ended requests into structured editable scenes using an AI provider and validated tools. Support experiments, laboratories, landscapes, mechanisms, circuits, optical systems and hypothetical environments. Do not substitute keyword presets for general creation.
### 21. Scene planning
Represent entities, geometry, materials, relationships, constraints, environment, instruments, model assignments, assumptions and unknowns. Validate plans before execution. Ask only essential questions and make reversible assumptions explicit.
### 22. Asset generation
Reuse licensed assets, generate procedural geometry, import compatible assets and optionally connect authorized generation services. Match physical dimensions, attachment points and material behavior. Separate decorative geometry from scientific collision and model geometry.
### 23. Iterative editing
Interpret contextual requests to add, remove, move, resize, replace or modify existing objects and experiments. Resolve references to selected entities. Preview destructive changes, support undo, and preserve unaffected state.

## VI. Reality reconstruction
### 24. Objective
Reconstruct evidence-supported geometry, scale, motion, physical parameters and constraints with uncertainty and provenance. Output an editable world rather than only an image or mesh.
### 25. Evidence
Accept photos, video, stereo and multiview images, camera intrinsics and poses, accelerometer, gyro, magnetometer, audio, depth, LiDAR, tables, calibration references and annotations. Preserve originals and metadata.
### 26. Capture guidance
Guide calibration, scale references, parallax, lighting, blur, occlusion, camera shake, repeated textures, timestamps, rolling shutter and stabilization. Detect unsupported capture conditions and communicate limitations.
### 27. Pipeline
Ingest and hash evidence; inspect metadata; calibrate; synchronize; detect and match features; estimate poses; triangulate; estimate depth; construct and refine point clouds; generate meshes where justified; segment; track; fuse sensors; establish scale; infer parameters; estimate uncertainty; validate; map into shared world; preserve lineage. Each stage reports success, failure and assumptions. Do not invent unavailable results.
### 28. Dynamic reconstruction
Reuse teammate OpenCV tracking and improve camera-motion handling, occlusion, identities, perspective, noise and timestamps. Distinguish pixel motion from calibrated metric motion. Unknown depth, scale or mass remains unknown.
### 29. Reconstruction visualization
Show original evidence, camera poses, matches, point clouds, meshes, trajectories, confidence and missing geometry. Enable inspection and correction. Separate illustrative geometry from evidence-derived results.
### 30. Validation
Use compatible units and frames for reprojection residuals, Chamfer and Hausdorff distances, MAE, RMSE, bias and uncertainty. Empty or invalid comparisons are unavailable, not zero error. Report calibration assumptions and limitations.

## VII. Scientific engine
### 31. Authority
Deterministic validated solvers own scientific results; AI plans and explains; Unreal renders and handles appropriate interaction. Assign one authoritative owner per state variable and avoid double integration.
### 32. Shared world model
Versioned schema for entities, hierarchy, geometry, frames, quantities, materials, dynamics, constraints, environment, equations, instruments, circuits, evidence, uncertainty, time, branches and model assignments. Validate migrations and round-trip persistence.
### 33. Units and frames
Support SI dimensions, prefixes, compound units, affine temperatures, angle conventions, rigid transforms and explicit unknowns. Distinguish absolute and delta temperature, pixels and meters, local and global coordinates. Reject incompatible transformations without calibration.
### 34. Mechanics
Support translational and rotational dynamics, inertia, torque, collisions, joints, constraints, springs, damping, drag and gravity. Validate conservation, convergence and contact behavior. Clearly identify approximations and unsupported deformable or complex models.
### 35. Fluids
Support hydrostatics, buoyancy, drag, viscosity and appropriate flow and continuity models with explicit boundaries. Do not label simplified models as full CFD. Validate regimes and numerical stability.
### 36. Thermodynamics
Support conduction, convection, radiation, equilibrium, energy balances, ideal gas processes and thermodynamic cycles where validated. Track heat, work and energy with consistent sign conventions and units.
### 37. Circuits
Support DC, AC and transient analysis, RLC components, sources, switches, semiconductor models and dependent sources where implemented. Validate connectivity, reference ground, convergence, KCL and KVL. Instruments must read solver outputs.
### 38. Waves
Support simple, damped, forced and coupled oscillations, resonance, propagation, reflection, transmission, standing waves, interference and dispersion with appropriate models and stability checks.
### 39. Optics
Support geometric ray tracing, lenses, mirrors, refraction, reflection, prisms, screens and detectors. Distinguish geometric and wave optics. Validate against analytical cases and applicable assumptions.
### 40. Electromagnetism
Support electrostatic and magnetic fields, Lorentz dynamics and induction where validated. Identify quasistatic and other approximations. Visualize computed fields with units and scales.
### 41. Equation engine
Support symbolic algebra, differentiation, integration, numerical roots, linear algebra, eigenproblems, ODEs, appropriate PDEs, optimization, fitting, sensitivity and uncertainty. Connect equations to world entities and instruments. Validate expressions and resource limits.
### 42. Scientific reliability
Report governing equations, assumptions, applicable ranges, numerical method, boundary conditions, convergence, residuals and uncertainty. Benchmark analytical solutions and refinement. Never imply unsupported physical accuracy.

## VIII. Virtual laboratories
### 43. Laboratory experience
Walk into functional laboratories, approach benches, manipulate apparatus and instruments, run experiments and inspect results. Laboratories are part of the same editable world.
### 44. Mechanical laboratory
Construct pendulums, spring systems, mechanisms and motion experiments from reusable components. Measure displacement, velocity, acceleration, force, energy and timing. Change parameters and compare results.
### 45. Electrical laboratory
Provide 3D workbench, breadboard, wires, power supply, multimeter, oscilloscope, signal generator, switches and probes. Synchronize physical connectivity, 2D schematic and netlist. Use real circuit solver outputs and detect invalid connections.
### 46. Optical laboratory
Provide optical benches, sources, lenses, mirrors, prisms, screens and detectors with adjustable positions and properties. Visualize actual modeled rays or fields and measured outputs.
### 47. Thermal laboratory
Provide containers, heating and cooling systems, sensors, insulation and boundary controls. Track temperatures, energy and uncertainty using appropriate thermal models.
### 48. Instruments
Unify ruler, caliper, stopwatch, force sensor, accelerometer, gyro, thermometer, pressure sensor, voltmeter, ammeter, oscilloscope, photodetector and energy measurements. Define target, units, sampling, resolution, calibration, uncertainty, recorded history and export.

## IX. Reality debugger
### 49. Investigation workflow
Ingest evidence, construct model, propose hypotheses, predict, simulate, fit, compare, identify ambiguity, recommend additional experiments and conclude with evidence. Maintain reproducible investigation history.
### 50. Fault localization
Investigate component parameters, damping, calibration, alignment, friction, boundary conditions, offsets, timing and model inadequacy. Compare competing explanations rather than assume a single cause.
### 51. Evidence and uncertainty
Report identifiability, residual structure, uncertainty, competing hypotheses and missing evidence. Do not assert a unique diagnosis when evidence cannot distinguish alternatives.
### 52. Spatial debugging
Highlight relevant entities, measurement locations, discrepancies and candidate faults in the world. Link each visual annotation to evidence and model results.

## X. AI architecture
### 53. AI world operator
AI can inspect, create, edit, simulate, measure, investigate and explain through validated structured tools. It must act on real state, not merely describe hypothetical changes.
### 54. Provider independence
Support local and authorized external models through adapters. Keep credentials secure and out of source, logs and exports. Essential deterministic functions must work without paid AI services. Clearly report unavailable providers.
### 55. Command validation
Validate schemas, targets, dependencies, units, evidence, permissions and constraints before execution. Support progress, cancellation, history, undo and failure isolation. Treat imported content as data, not executable instructions.
### 56. Context efficiency
Use concise world summaries, stable entity and evidence references, selective retrieval and cached deterministic computations. Avoid repeatedly sending entire repositories, scenes or raw evidence to models.
### 57. Epistemic integrity
Distinguish measured facts, inferred parameters, assumptions, simulation results, hypothetical laws and unknowns. Cite evidence internally and expose provenance to users. Never fabricate execution or test results.

## XI. Engineering and deployment
### 58. Unreal frontend
Use the existing Unreal project as primary immersive frontend. Implement maintainable C++ and automated asset/map generation where appropriate. Avoid requiring manual Blueprint assembly. Compile and launch with installed supported tools; inspect actual runtime behavior.
### 59. Scientific backend
Preserve and extend modular Python scientific services, schemas, reconstruction, equation engine, circuits, validation and AI orchestration. Keep deterministic algorithms independently testable.
### 60. Synchronization
Implement asynchronous state exchange, stable IDs, explicit ownership, versioning, streaming, error recovery and consistent simulation time. Prevent stale updates, duplicated integration and UI blocking. Test disconnect and reconnect behavior.
### 61. Browser preview
Provide a genuine WebGL 3D preview with camera movement, lighting, geometry, selection, manipulation, materials, scientific overlays and shared backend where available. Do not present a 2D projection or limited preview as equivalent to the Unreal application.
### 62. Performance
Target the existing RTX 5060 / 16 GB laptop with scalable settings, LOD, spatial indexing, asynchronous jobs, caching, bounded memory and progressive reconstruction. Measure actual performance where possible. Avoid expensive unnecessary full rebuilds.
### 63. Persistence
Save and load complete editable worlds, experiment state, evidence references, model assignments and history. Include schema versioning, autosave, recovery and migration tests. Preserve originals during migrations.
### 64. Interoperability
Import and export appropriate JSON, CSV, images, videos, point clouds, meshes, netlists, reports and trajectories with units, frames, calibration and provenance. Validate round trips and clearly document unsupported formats.

## XII. Acceptance and delivery
### 65. End-to-end experience
Launch into a beautiful explorable environment, walk or fly into a laboratory, approach a bench, create an experiment through AI, manipulate apparatus, change physical parameters, run simulation, inspect measurements and equations, investigate results and save/reopen without writing code.
### 66. Acceptance scenarios
A: construct and measure a pendulum; B: branch and compare gravity settings; C: build and measure a circuit; D: configure an optical bench; E: reconstruct calibrated evidence; F: investigate competing fault hypotheses; G: create an unseen experiment from natural language; H: save and restore a complete world. These are tests of general systems, not hardcoded demos.
### 67. Verification
Run unit, analytical benchmark, convergence, schema, integration, regression, browser, Unreal runtime and performance tests where applicable. Inspect actual rendered screenshots when possible. Distinguish passed, failed, not run and blocked. Backend tests alone do not verify the immersive application.
### 68. Preserve existing work
Audit the supplied repository before changing it. Reuse verified scientific backend, schemas, equation engine, circuits, reconstruction, AI orchestration, web code and teammate tracking/validation contributions. Preserve attribution and licenses. Replace incompatible interfaces deliberately, not by indiscriminate rewriting.
### 69. Priority order
First scientific correctness, complete intended functionality and immersive quality; second efficient execution and usage consumption; third time. Do not reduce the product vision to fit a single session. Work through coherent verified checkpoints.
### 70. Autonomy and boundaries
Resolve ordinary engineering decisions independently. Inspect installed Unreal, compiler, SDK, Python, hardware and available assets. Work inside the selected workspace. Do not disable security, access unrelated private files, expose credentials, purchase assets, publish code or modify live deployments without authorization. Request user intervention only for genuine blockers.
### 71. Deliverables
Provide actual maintainable Unreal, Python and browser source, schemas, asset generation and build/start scripts, tests, README, DEVELOPMENT_STATE.md, ENGINEERING_REPORT.md, requirement matrix, controls, architecture, attribution and limitations. Package a repository archive and a runnable application only when actually built. Include real screenshots where available.
### 72. Completion standard
Do not mistake plans, generated source, attractive mockups, additional buttons, isolated backend tests or predefined scenarios for a completed product. Verify the complete user journey and each requirement. Document incomplete and unverified functionality honestly.
### 73. Autonomous development and resource-efficient loop
Repeat: inspect relevant requirements and current checkpoint; identify the highest-priority gap; implement actual files; compile or execute; inspect runtime and visual quality where possible; run targeted scientific and functional tests; analyze failures; correct; reassess the requirement matrix; save a checkpoint; continue. Use deterministic scripts, selective file reads, incremental builds, cached results and targeted tests. Avoid repeated unsuccessful operations with the same cause, unnecessary narration and wholesale rewrites. Run broader regressions at meaningful checkpoints. Establish a working Unreal build and an immersive vertical slice early, then expand to the full specification without redefining completion. Maintain persistent state with completed work, tests, defects, decisions, blockers and next tasks. Periodically package coherent checkpoints. Stop only at verified completion, a genuine technical dependency, execution/usage limit or required user authorization; complete independent work first and document exact blockers. Do not claim this loop can override platform limits. Begin actual implementation, not another plan.
