"""Reality Debugger: generalized discrepancy diagnosis, hypothesis comparison & experiment design."""
from __future__ import annotations
import math
from typing import Any, Dict, List, Sequence
import numpy as np
from .solvers.mechanics import simulate_mechanics

def _dw(res: np.ndarray) -> float:
    den = float(np.dot(res, res))
    return 2.0 if den < 1e-24 else float(np.sum(np.diff(res) ** 2) / den)

def diagnose_discrepancy(observed: Sequence[Sequence[float]], expected: Sequence[Sequence[float]]) -> Dict[str, Any]:
    obs, exp = np.asarray(observed, dtype=float), np.asarray(expected, dtype=float)
    if obs.ndim != 2 or obs.shape[1] != 2 or exp.ndim != 2 or exp.shape[1] != 2: raise ValueError("observed and expected must be Nx2")
    obs, exp = obs[np.argsort(obs[:, 0])], exp[np.argsort(exp[:, 0])]
    if np.any(np.diff(exp[:, 0]) <= 0): raise ValueError("Expected independent variable must strictly increase")
    obs = obs[(obs[:, 0] >= exp[0, 0] - 1e-9) & (obs[:, 0] <= exp[-1, 0] + 1e-9)]
    if len(obs) < 6: raise ValueError("At least 6 overlapping points required")
    xs, y_obs = obs[:, 0], obs[:, 1]
    y_exp = np.interp(xs, exp[:, 0], exp[:, 1])
    raw_res = y_obs - y_exp
    n, x0, span = len(xs), float(xs[0]), max(1e-12, float(xs[-1] - xs[0]))
    z = (xs - x0) / span
    train = np.arange(n) % 4 != 3; test = ~train
    dw, base_rmse = _dw(raw_res), float(np.sqrt(np.mean(raw_res ** 2)))
    candidates = []
    y_scale = max(1.0, float(np.var(y_obs)))
    mse_floor = 1e-8 * y_scale
    def add_hyp(hid, label, pred, k, params, interp):
        res_all = y_obs - pred
        mse = max(mse_floor, float(np.dot(res_all, res_all)) / n)
        candidates.append({"id": hid, "label": label, "kParams": k, "parameters": params, "trainRMSE": float(np.sqrt(np.mean((y_obs[train] - pred[train]) ** 2))), "holdoutRMSE": float(np.sqrt(np.mean((y_obs[test] - pred[test]) ** 2))), "bic": float(n * math.log(mse) + k * math.log(n)), "residualDurbinWatson": _dw(res_all), "interpretation": interp, "_pred": pred})
    add_hyp("nominal_noise", "Nominal model (zero-mean random noise)", y_exp, 0, [], "Residuals consistent with random measurement noise.")
    off = float(np.mean(raw_res[train]))
    add_hyp("constant_offset", "Systematic additive offset / zero-point bias", y_exp + off, 1, [off], f"Constant additive bias {off:.5g}.")
    denom = float(np.dot(y_exp[train], y_exp[train]))
    if denom > 1e-20:
        sc = float(np.dot(y_exp[train], y_obs[train]) / denom)
        add_hyp("scale_calibration", "Multiplicative scale / gain error", sc * y_exp, 1, [sc], f"Multiplicative gain factor {sc:.5g}.")
    for hid, label, X, k, interp in [
        ("affine_calibration", "Combined scale + offset discrepancy", np.column_stack([np.ones(n), y_exp]), 2, "Combined zero-point offset and gain mismatch."),
        ("linear_drift", "Coordinate/time-dependent linear drift", np.column_stack([np.ones(n), z, y_exp]), 3, "Linear residual growth across coordinate domain."),
        ("nonlinear_divergence", "Nonlinear / unmodeled dynamics divergence", np.column_stack([np.ones(n), z, z ** 2, y_exp]), 4, "Curved residual suggests unmodeled damping or nonlinearity."),
    ]:
        try:
            c, *_ = np.linalg.lstsq(X[train], y_obs[train], rcond=None)
            add_hyp(hid, label, X @ c, k, [float(v) for v in c], interp)
        except np.linalg.LinAlgError: pass
    candidates.sort(key=lambda h: h["bic"])
    best = candidates[0]
    comp = [h for h in candidates if h["bic"] <= best["bic"] + 4.0 or h["holdoutRMSE"] <= best["holdoutRMSE"] * 1.12]
    rec = {"suggestedCoordinate": float(xs[-1] + 0.25 * span), "reason": "Extend observation domain or add independent calibration."}
    if len(comp) >= 2:
        diffs = np.abs(comp[0]["_pred"] - comp[1]["_pred"])
        idx_max = int(np.argmax(diffs)); max_sep = float(diffs[idx_max])
        rec = {"distinguishes": [comp[0]["id"], comp[1]["id"]], "maxInDomainSeparation": max_sep, "suggestedCoordinate": float(xs[-1] + 0.5 * span) if max_sep < base_rmse * 0.2 else float(xs[idx_max]), "reason": f"Greatest separation between {comp[0]['id']} and {comp[1]['id']} occurs near x={xs[idx_max]:.4g}."}
    return {"observedCount": n, "baselineRMSE": base_rmse, "residualAutocorrelationDW": dw, "structuredDiscrepancyDetected": bool(dw < 1.3 or dw > 2.7 or best["id"] != "nominal_noise"), "ambiguous": len(comp) > 1, "leadingHypothesis": best["id"], "competitiveHypotheses": [h["id"] for h in comp], "hypotheses": [{k: v for k, v in h.items() if k != "_pred"} for h in candidates], "recommendedMeasurement": rec}

def compare_world_observation(world_spec: Dict[str, Any], observed: Sequence[Sequence[float]], duration_seconds: float, step_seconds: float = 0.01, axis: str = "y") -> Dict[str, Any]:
    axis_idx = {"x": 1, "y": 2, "z": 3}.get(axis)
    if axis_idx is None: raise ValueError('axis must be "x", "y", or "z"')
    sim = simulate_mechanics(world_spec, duration_seconds=duration_seconds, step_seconds=step_seconds, max_samples=500)
    return {"worldId": sim["worldId"], "primaryEntityId": sim["primaryEntityId"], "axis": axis, "simulationDiagnostics": sim["diagnostics"], "diagnosis": diagnose_discrepancy(observed, [[r[0], r[axis_idx]] for r in sim["rows"]])}
