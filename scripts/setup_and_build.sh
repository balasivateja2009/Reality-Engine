#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "=== Reality Engine 11.0 Automated Setup & Build ==="
python3 -m pip install -q -r "$ROOT/requirements.txt"
echo "[1/4] Executing scientific, reconstruction, circuit & bridge test suite..."
PYTHONPATH="$ROOT/backend" python3 -m unittest discover -s "$ROOT/tests" -v
if [ -n "${UE5_ROOT:-}" ] && [ -d "$UE5_ROOT" ]; then
  echo "[2/4] Generating Unreal Engine level assets headless..."
  "$UE5_ROOT/Engine/Binaries/Linux/UnrealEditor-Cmd" "$ROOT/unreal/RealityEngine/RealityEngine.uproject" -ExecutePythonScript="$ROOT/unreal/RealityEngine/Content/Python/generate_project_assets.py" -unattended -nop4 -nosplash
  echo "[3/4] Compiling RealityEngine C++ project..."
  "$UE5_ROOT/Engine/Build/BatchFiles/Linux/Build.sh" RealityEngineEditor Linux Development "$ROOT/unreal/RealityEngine/RealityEngine.uproject" -waitmutex
  echo "[4/4] Launching backend + Unreal Engine..."
  python3 "$ROOT/scripts/run_backend.py" &
  BPID=$!; trap "kill $BPID 2>/dev/null || true" EXIT
  "$UE5_ROOT/Engine/Binaries/Linux/UnrealEditor" "$ROOT/unreal/RealityEngine/RealityEngine.uproject" -game
else
  echo "[INFO] UE5_ROOT not set. Scientific backend verified."
  echo "       Starting backend on http://127.0.0.1:8765 — open preview/index.html in any browser."
  python3 "$ROOT/scripts/run_backend.py"
fi
