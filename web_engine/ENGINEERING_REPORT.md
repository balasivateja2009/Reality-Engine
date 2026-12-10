# Reality Debugger · Engineering checkpoint

**10.7-review.1** converts the supplied 10.6 Dashboard bundle into editable source and adds traceable composition to the existing investigation interface. The review build includes 56 registered tools. No cloud deployment was performed.

## Main finding

The baseline already executes useful deterministic solvers. Its scientific bottleneck was the handoff between them. A solver accepted literal numbers and evidence IDs, but could not refer to a result from another call. A planner could copy a table into a solver, losing row-level provenance or changing values. Three successive layers of tool dispatch made the behavior harder to audit.

The review build replaces those dispatch layers with one registry-backed executor. A call can read a field of another call’s result. For example, a manual or provider plan can read two columns with asset.series and pass the returned pairs into data.analyze. The resulting report records both operations, the original hash, source rows and the dependency. A source failure blocks descendants while independent calls can finish.

## Specification audit

| Area | Status | Finding |
|---|---|---|
| Modular source, single-file deployment, regression compatibility | Implemented and tested locally | Reproducible single-module build, separate model data and third-party notices, same static URLs. |
| Composable deterministic investigation | Implemented and tested within one round | Out-of-order references, validation, bounded arguments, per-node outcomes, provenance and failure isolation. Adaptive replanning remains provider-dependent. |
| Scientific inference and model validation | Partially implemented | Fixed accidental probability interpretation of physical-density columns and removed guessed stereo focal lengths. Solver and synthetic scientific benchmarks pass. Physical validation requires observations and independent calibration. |
| Evidence, reconstruction, capture | Partially implemented | Original-table reads, file hashes and stereo kernel exercised. Browser image/video decoding, physical capture and real-world reconstruction remain unverified in this checkpoint. |
| AI and local routing | Implemented but partly unverified | Manual packet preparation and scripted provider rounds exercised. External providers and optional pretrained browser models require separate integration checks. The local router has limited intent coverage. |
| Storage and authorization | Implemented and tested on a local SQLite adapter | Request handling, pairing, resumable transfers and old-format reports exercised. Managed D1 behavior remains unverified. Shared pairing grants workspace-wide access. |
| Cross-domain units, common scenes, generalized model discovery and fault diagnosis | Partial or missing | Existing tools have local assumptions and diagnostics. End-to-end dimensional checking, common scene semantics and open-ended discovery are outstanding. |
| Reality Creation, virtual lab, independent circuit solver | Missing as integrated subsystems in the supplied baseline | Checkpoint prioritized the debugger core. |

**Storage scope.** Source-enforced limits include 4 MiB per report or direct upload, 256 KiB upload chunks, 96 MiB per resumable original and a 192 MiB logical workspace quota. These are application caps. Physical database size includes overhead. Cloudflare documents a 500 MB Free per-database limit. [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

**Verification.** All 21 Node tests passed. All 38 directly runnable 10.6 numerical catalog examples returned identical JSON. The exact 10.6 comparison also confirmed all 55 inherited tool identifiers and both embedded model payloads. The browser UI smoke test is supplied and pending because the Chromium binary was unavailable. Historical test-run summaries were not counted as executed tests.

**Continuation.** Add dimensional and coordinate-frame validation to graph edges. DEVELOPMENT_STATE.md records the precise acceptance target and pending tests. README.md gives local launch instructions and the separate review deployment configuration.
