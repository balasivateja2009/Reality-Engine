# Reproducing the integration evidence

Start the portable application with the instructions in `RUN_BROWSER.txt`, or start the source checkout with the [Personal World guide](PERSONAL_WORLD.md). The Python requirements are shared by the solver, reconstruction and evidence generator.

```powershell
./.venv/Scripts/python.exe scripts/generate_integration_evidence.py --archives
$env:PYTHONPATH = 'backend'
$env:REALITY_ENGINE_WORLD_DIR = Join-Path (Get-Location) 'artifacts/integration-regression-worlds'
./.venv/Scripts/python.exe -m unittest discover -s tests -q
npm.cmd --prefix web_engine test
./.venv/Scripts/python.exe scripts/package_browser.py --source
```

`integration-evidence.zip` contains inputs. `integration-ground-truth.zip` contains independent evaluation answers. The application and reconstruction algorithms never open the ground-truth directory. Tests generate both sets separately and access ground truth only after the application returns.

The source archive also retains both collections under `verification/evidence` and `verification/ground-truth`. To regenerate those source-tree copies, run `scripts/generate_integration_evidence.py --output verification` with the project Python interpreter.

| Inputs | How to use them |
|---|---|
| `view-0.png` through `view-2.png` and `calibration.json` | Attach all images, choose **Reconstruct calibrated views** from an image, then select the calibration file. The schema uses `intrinsics: [fx, fy, cx, cy]` in original pixels, `centerM` in world metres, a proper `cameraToWorld` rotation, and OpenCV distortion coefficients. Exact file names identify the views. |
| `contradictory-calibration.json` and `primitive-silhouettes-unknown-scale.png` | The first declares zero baseline and must be rejected. The second supplies appearance with no calibrated metric dimensions. |
| `fixed-camera.avi` and `moving-camera.avi` | Open **Track movement**, supply a planar scale of `0.004` m/px, and analyze. The moving clip requires **Stabilize small camera translations** for metric placement. **Play recorded motion** follows the observed planar path. |
| `sensor.csv` and `contradictory-sensor.csv` | Open **Compare predictions**. For a fixed candidate use `a*exp(-k*x)+b`, with `a=1.87,k=.61,b=.184`, declared prediction uncertainty 0 V and measurement standard uncertainty 0.025 V. The biased recording disagrees. Alternatively enter two candidate equations with starting coefficients and a holdout tolerance. |
| `apparatus-tone.wav` | Attach the PCM recording and inspect its spectrum and dominant frequency. The amplitude is relative to digital full scale. |
| `electrical-apparatus.png` and `optical-rail.png` | Synthetic front views for evidence inspection and annotation. Connectivity, constitutive values and scale require independent measurements. |

The photographs are synthetic rendered fixtures. The calibrated scene includes layered geometry, camera translation and rotation, noise and occlusion. Video translation stabilization assumes a textured static background and does not identify any full camera trajectory. A recovered point cloud or fitted body remains an estimate. Numerical and held-out checks cannot establish unobserved material, mass or functional behavior.

The complete source archive includes the browser test harness. With a separate disposable backend and Chrome DevTools endpoint, set `REALITY_SMOKE_PERSONAL=1`, `REALITY_SMOKE_INTEGRATION=1`, `REALITY_SMOKE_URL` and `REALITY_SMOKE_CDP_PORT`, then run `node preview/smoke.mjs`. Browser screenshots appear in `artifacts`.

An optional trial with the existing isolated local model uses `scripts/verify_live_programs.py --only 4 --endpoint http://127.0.0.1:11505 --model qwen3:0.6b --output-mode structured`. A model trial verifies external planning separately from deterministic application execution.
