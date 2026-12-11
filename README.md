# Reality Engine 12.0

Reality Engine is an interactive browser workspace for building physical systems, reconstructing supported geometry and motion from evidence, and testing predictions against measurements. Personal World uses one authoritative Python world, scientific backend and evidence journal. The browser release is functional within the scopes documented below. The full original specification remains partially implemented.

## Run the Personal World

Use 64-bit Python 3.10 or later and a browser with WebGL 2. Node.js and npm are required for building from source. The portable browser archive includes the pinned Three.js renderer and runs without Node.js.

```powershell
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt
npm.cmd ci --prefix preview
$env:REALITY_ENGINE_WORLD_DIR = Join-Path (Get-Location) '.reality-engine-worlds'
./.venv/Scripts/python.exe scripts/run_backend.py --port 8776
```

Open Personal World, then use the world menu to create components and plots or open an editable example. Attach calibrated photographs, video, WAV or CSV data for the supported evidence workflows. Saved worlds and recoverable drafts stay in the configured local directory. [Open Personal World](http://127.0.0.1:8776/world/) · [Controls and supported workflows](docs/PERSONAL_WORLD.md)

For optional AI, open **World → Assistant settings** and test both the connection and actual inference. The app supports Ollama, loopback Chat Completions, and opt-in hosted OpenAI. Model files and credentials are separate from the repository. Supported manual workflows and reference programs run without a model.

## Run the tests

```powershell
$env:PYTHONPATH = 'backend'
$env:REALITY_ENGINE_WORLD_DIR = Join-Path (Get-Location) 'artifacts/test-worlds'
./.venv/Scripts/python.exe -m unittest discover -s tests -q
npm.cmd --prefix web_engine test
```

The source release includes generated input evidence and separately stored ground truth under `verification/`. Recreate them and run the browser acceptance harness using the [evidence and verification guide](docs/INTEGRATION_EVIDENCE.md). The [demonstration sequence](docs/SUBMISSION.md) exercises creation, simulation, reconstruction and investigation.

Build both archives with `./.venv/Scripts/python.exe scripts/package_browser.py --source`. For the portable bundle, extract it to a new directory and follow the included `RUN_BROWSER.txt`. [Architecture](docs/ARCHITECTURE.md) · [Attribution and licensing](THIRD_PARTY_NOTICES.md)

## Scope and native checkpoint

The browser supports editable parametric geometry, calibrated sparse reconstruction, recorded planar motion, declared scientific models and evidence-based hypothesis comparison. Dense and uncalibrated metric reconstruction, unrestricted equation discovery, general autonomous construction and unique component-level fault identification remain open.

The Unreal Engine 5.8 implementation remains in `unreal/RealityEngine`. Native development uses the Unreal-supported MSVC x64 toolchain and Windows SDK 10.0.22621.0. The Windows setup script can run individual stages. Application Control still prevents Unreal Build Tool from loading its generated rules assembly on the verification host. [Engineering report](ENGINEERING_REPORT.md) · [Requirement coverage](docs/REQUIREMENTS_MATRIX.md) · [Development state](DEVELOPMENT_STATE.md)
