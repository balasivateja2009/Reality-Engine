# Reality Engine requirement matrix

December 11, 2026. Sections follow the [master specification](../MASTER_SPECIFICATION.md), including mission §0.

**Verified** means a named check exercised the stated capability. **Partial** means some pieces exist and the full section is open. **Unverified** means source is present and execution evidence is pending. **Blocked** means verification or delivery depends on an unresolved technical prerequisite. **Pending** means implementation is still required. A backend test covers only its named backend behavior.

The realism extension updates the existing 74 sections. Chrome acceptance ran from the portable bundle and covers the named workflows, including reproduction of saved contact scenes, scale-aware relative photo reconstruction and scalar dynamics discovery. Fusion operates on registered metric point clouds of stationary equipment. General functional equipment conversion, heterogeneous fusion and open-ended autonomous investigation remain incomplete. Native runtime verification remains blocked.

| § | Requirement | Status | Evidence and outstanding work |
|---:|---|---|---|
| 0 | Integrated scientific universe | Partial | Shared engine and Unreal checkpoint exist. Complete product integration is open. |
| 1 | Core experience | Partial | Python operations and native interaction source exist. Verify the complete native journey. |
| 2 | Entry and resume | Partial | Personal World opens empty. Named save, recovery of an unnamed world and reattachment to its persisted draft are tested. Automatic restore is optional through Open world. |
| 3 | Research campus | Partial | Personal World includes an editable scientific sandbox example. The original immersive campus and its first-person flows remain in the compatibility workspace. Native acceptance remains. |
| 4 | Editable templates | Partial | Test verifies nine backend templates. Native environments and separate thermal/mechanical template experiences are open. |
| 5 | Visual quality | Partial | Native daylight, shadows and material tint source. Realistic assets, texture and material coverage, and scalable quality remain. |
| 6 | Design and scientific colors | Partial | Palette and separate atmosphere fields exist. Native legends, contrast and accessibility remain. |
| 7 | Movement | Partial | Personal World supports orbit, pan, zoom and keyboard exploration. Dedicated first-person flight remains in the compatibility workspace. Native and orthographic inspection remain. |
| 8 | World scale | Partial | SI quantities and frame conversion tested. Precision strategy and extreme-scale view modes remain. |
| 9 | Selection | Partial | Browser has scene picking, outlines and a searchable hierarchy. Multi-selection and native verification remain. |
| 10 | Manipulation | Partial | Personal World supports drag relocation, rotation, contextual resizing, assembly links and undo/redo. Physics-driven grabbing and wider precision/native acceptance remain. |
| 11 | Construction assets | Partial | Personal World directly authors editable parametric primitives, gears, rings and tubes. Body properties and hierarchy use shared validated edits. Richer apparatus and geometry imports remain. |
| 12 | Inspector | Partial | Selected position, mass and simulated readings in source. Full component, provenance and uncertainty presentation remains. |
| 13 | Environment | Partial | The empty grid is visual only. Explicit plane elevation, slope, friction and restitution author physical ground. Gravity, temperature, pressure, relative wind and regions bind to applicable models. Broader fields remain. |
| 14 | Time and history | Partial | Browser supports play, pause, step and scrub of recorded motion. Saved authored state and reviewed activity persist. Simulated-state branching remains open. |
| 15 | Comparative worlds | Partial | Browser creates gravity branches and compares trajectories via Studies. General branch visualization and native verification remain. |
| 16 | User-defined laws | Partial | Studies assigns validated hypothetical force expressions to selected bodies. Dimensional checking and general model authoring remain. |
| 17 | Viewport layout | Partial | Browser default uses an in-world objective bar, evidence, project menu and contextual panels. Timing controls appear for supported systems. Native layout remains unverified. |
| 18 | Interaction quality | Partial | Browser verifies undo, ordinary controls and clear draft review. Tasks support cooperative cancellation. Broader keyboard traversal and accessibility testing remain. |
| 19 | Scientific overlays | Partial | Native solver vectors, trajectories and distance-link source. Fields, legends, units on overlays and uncertainty views remain. |
| 20 | Natural-language creation | Partial | Live CPU inference completed independently checked pressure and explicit ground objectives. It failed the calibration bob and multi-stage drop bench. Reliable autonomous construction remains open. |
| 21 | Scene planning | Partial | A model proposes ordered stages and receives one operation contract at a time. Typed execution, targeted feedback, bounded calls, checkpoint resume and stale-review protection are tested. Complex planning remains partial. |
| 22 | Asset generation | Partial | Procedural site source and reusable Unreal meshes. Physically appropriate assets, imports and attachment metadata remain. |
| 23 | Iterative editing | Partial | Scenario G and bridge test verify offline selection edits. Preview, contextual multi-edit and fuller undo UX remain. |
| 24 | Evidence-based reconstruction | Partial | Measured proxies, calibrated stereo, CPU multi-view points, sphere fitting and scaled recorded paths are integrated. Uncalibrated metric geometry and complete equipment function recovery remain open. |
| 25 | Evidence inputs | Partial | Personal World retains images, video, WAV and CSV by digest and binds them to studies or spatial outputs. Calibration files provide declared measurement context. Heterogeneous fusion remains open. |
| 26 | Capture guidance | Partial | Image orientation, supplied intrinsics, pose consistency, overlap, camera translation and unknown scale have diagnostics. Automated calibration acquisition and guided native capture remain. |
| 27 | Reconstruction pipeline | Partial | Calibrated relative pose recovery with two views withholds metric points until baseline is known. Known metric poses and registered scan fusion remain available. Dense meshing and heterogeneous fusion remain open. |
| 28 | Dynamic reconstruction | Partial | OpenCV estimates small camera translation and replays calibrated planar tracks in Personal World. Moving-camera synthetic checks compare against separate truth. General 3D motion and nontranslational camera recovery remain open. |
| 29 | Evidence visualization | Partial | Editable registered points, placed video paths, image measurements and sphere fits are visible with source lineage. Full mesh editing and dense physical recovery remain. |
| 30 | Reconstruction validation | Partial | Independent synthetic ground truth verifies metric depth, track correction and fitted radius. Reprojection and residuals expose internal consistency. Field accuracy and spatial uncertainty remain open. |
| 31 | Scientific authority | Verified | HTTP integration and scientific graphs reuse the shared Python solvers, world state and evidence journal. Unreal playback execution is pending. |
| 32 | Shared schema | Partial | Versioned world, evidence, native adapter and scientific graphs remain authoritative. Linked study hashes cover retained history; anchored audit detects truncation. Independent upstream schema is documented. |
| 33 | Units and frames | Partial | Typed program and graph references reject incompatible dimensions, and agent pressure calls require explicit boundary pressure and gravity. Dimensional analysis of arbitrary equations remains open. |
| 34 | Mechanics | Partial | Bullet primitive contact verifies resting contact, rebound and conservation with a numerical tolerance. The analytic solver retains springs and custom forces. Solid gear engagement, general contact constraints and complex colliders remain. |
| 35 | Fluids | Partial | Browser calculates hydrostatic pressure and buoyant force. General flow simulation, boundaries and regime tools remain. |
| 36 | Thermodynamics | Partial | Circuit-bound lumped heating is verified against loaded DC and independent thermal balance, with a calibration limit. General thermodynamics, nonlinearity and spatial heat transport remain open. |
| 37 | Circuits | Partial | World-bound switch and lamp update the DC model. Bounded terminal graphs compile to the canonical solver and pass an analytical power and KCL check. Transient switching and thermal lamps remain. |
| 38 | Waves | Partial | Browser runs and plots the fixed-end one-dimensional wave model. General propagation and dispersion remain. |
| 39 | Optics | Partial | Named traces can bind groups of aligned optical entities. Moving a linked lens along X updates traced readings. Nonparaxial and off-axis models remain. |
| 40 | Electromagnetism | Partial | Browser integrates Lorentz motion in uniform fields and displays the path in the scene. Induction and generalized fields remain. |
| 41 | Equations | Partial | Shared solvers cover DC-to-lumped-heat feedback, bounded motor and mechanism coupling, and typed transfer of results between models. Broader coupled-field dynamics remain open. |
| 42 | Scientific reliability | Partial | Numerical verification covers geometry, ODEs, fit conditioning, gas closure and normalized prediction residuals. Candidate failures are isolated. Broader independent numerical and physical checks remain. |
| 43 | Walk-in labs | Partial | Walkable lab and collaboration with the shared world in native source. Verify runtime and add interactive instruments. |
| 44 | Mechanical laboratory | Partial | Pendulum and instrument tests pass. Native distance links and mechanics controls are unverified. Reusable apparatus construction remains. |
| 45 | Electrical laboratory | Partial | Backend circuits and instruments pass scenario C. Native breadboard wiring and synchronized schematic remain. |
| 46 | Optical laboratory | Partial | Python scenario D passes. Standalone Unreal ray actor exists in source. Full bench editing and integration remain. |
| 47 | Thermal laboratory | Partial | Studies runs thermal and electrothermal experiments with report and plotting. Physical bench instrumentation and advanced models remain. |
| 48 | Instruments | Partial | Studies reads configured world instruments and exports tabular results. Full calibration, authoring and spatial instrument UX remain. |
| 49 | Investigation workflow | Partial | Personal World fits candidates, checks predictions with stated uncertainty and discovers low-order scalar dynamics with an integrated holdout. Evidence lineage and journal persist. Open-ended discovery remains partial. |
| 50 | Fault localization | Partial | The engine reports discrepancy hypotheses, largest residual time and strongest candidate separation in the measured domain. Unique component-level fault diagnosis remains unverified. |
| 51 | Evidence and uncertainty | Partial | Evidence-linked comparisons use standard uncertainties, unit conversion and an undetermined outcome when scales are missing. Fitted standard errors are local; nonlinear and correlated uncertainty propagation remains open. |
| 52 | Spatial debugging | Partial | Browser inspector projects observed heights onto the simulated path, and Studies links runs to world entities. General annotated fault localization and native support remain. |
| 53 | AI world operator | Partial | Prior live CPU pressure objective passed. A new live model reached prediction comparison and paused for clarification. Complete autonomous construction and investigation remain partial. |
| 54 | Provider independence | Partial | Ollama and OpenAI share the typed execution boundary. A loopback Chat Completions adapter has protocol fixture coverage. Native tools failed on the tested CPU model, while constrained JSON produced one checked live result. The 9B CUDA runner remains intermittently unavailable. |
| 55 | Command validation | Partial | Canonical schemas and units guard direct and referenced args. The agent must supply explicit fluid boundary values, and reviews expose solver inputs and computed results. Generic intended-meaning verification remains partial. |
| 56 | Context efficiency | Partial | The model sees a compact world and a limited relevant operation set. Scientific graphs cache identical normalized calculations within one run. Cross-run caching remains. |
| 57 | Epistemic integrity | Partial | Evidence lineage, explicit assumptions, measured-versus-calculated distinction and retained study integrity are tested. A statistical consistency verdict does not establish physical truth or a unique cause. |
| 58 | Unreal primary frontend | Blocked | Windows Application Control prevents C++ compilation and all native runtime verification. |
| 59 | Scientific backend | Verified | 80 Python tests pass, including calibrated multi-view, video stabilization, WAV analysis, hypothesis checks, journal integrity and inherited solvers. |
| 60 | Synchronization | Partial | HTTP contract returns an atomic world snapshot with solver response. Streaming, runtime reconnect and cross-client reconciliation remain. |
| 61 | Browser frontend | Partial | Chrome exercises calibration upload, multi-view placement, recorded motion, audio, model comparison and existing Personal World controls. Broader device and subsystem coverage remain. |
| 62 | Performance | Blocked | RTX 5060 identified. Native frame pacing, quality/LOD and memory profiling require a runnable build. |
| 63 | Persistence | Partial | Named saves, draft recovery and retained-study digests are tested. Independently anchored hashes detect tail removal. Portable workspace history transfer remains open. |
| 64 | Interoperability | Partial | Scientific graphs export JSON with verification and evidence links. Studies exports JSON and CSV and ingests stereo, WAV and sensor channels. Original media archival and wider geometry formats remain. |
| 65 | End-to-end native experience | Blocked | No native build or screenshots. Need app launch, complete user journey and corrections. |
| 66 | Acceptance A–H | Partial | Backend acceptance checks for A–H pass. Recreate them through integrated native workflows and verify general scenario G. |
| 67 | Verification | Partial | 80 Python and 35 inherited web tests, isolated upstream suites and Chrome acceptance are recorded. New live prediction planning stopped for clarification. Native acceptance remains blocked. |
| 68 | Preserve existing work | Verified | Audited Reality Debugger 11.2 and both reconstruction archives, retained attribution and re-ran inherited regressions. Native checkpoint remains intact. |
| 69 | Development priorities | Partial | Native-first incremental checkpoint completed in source, with user-facing quality acceptance deferred by the build blocker. |
| 70 | Autonomy and boundaries | Verified | Inspected host and assets, installed dependencies with authorization, diagnosed enforced Application Control, and kept policy in place. |
| 71 | Deliverables | Partial | Complete source, portable browser, generated inputs, separately packaged ground truth, generation script, screenshots and test reports are available. Native packaging remains blocked. |
| 72 | Completion standard | Blocked | Full product and native acceptance have yet to be demonstrated. |
| 73 | Development loop | Partial | Audit, source changes, build attempts, backend runtime verification, and checkpoint recorded. Repeat native runtime loop after code-integrity clearance. |

The supplemental **reverse engineering and real equipment conversion** requirement has a functionally verified subset. A spring force–extension study fits stiffness, previews editable apparatus and creates a mechanics experiment. Registered static scans support an editable bounds proxy with source lineage. Recorded sensor observations support fitting a supplied model with a tolerance check. General component recognition, multi-domain parameter recovery and inference of functional assemblies remain open.
