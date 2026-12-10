"""Geometric & Statistical Reconstruction Validation Metrics.
Integrates and scientifically refines metrics contributed by the Reality Reconstruction Engine
(validation-dashboard/scientific.js): symmetric Chamfer distance, symmetric Hausdorff distance,
measurement residual diagnostics, and GUM-aligned Type A + Type B combined/expanded uncertainty.
Zero hardcoded datasets or mock evidence.
"""
from __future__ import annotations
import math
from typing import Any, Dict, Optional, Sequence
import numpy as np
from scipy.spatial import cKDTree
from scipy.stats import t as student_t


def measurement_errors(measured: Sequence[float], reference: Sequence[float]) -> Dict[str, Any]:
    m = np.asarray(measured, dtype=float)
    r = np.asarray(reference, dtype=float)
    if m.ndim != 1 or r.ndim != 1 or len(m) != len(r):
        raise ValueError("Measured and reference must be 1D sequences of equal length")
    if len(m) == 0:
        raise ValueError("At least one measurement pair is required")
    if not (np.all(np.isfinite(m)) and np.all(np.isfinite(r))):
        raise ValueError("Measured and reference values must be finite")
    err = m - r
    abs_err = np.abs(err)
    span = float(np.max(r) - np.min(r))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    nrmse = rmse / span if span > 1e-15 else None
    return {
        "count": int(len(m)),
        "errors": err.tolist(),
        "mae": float(np.mean(abs_err)),
        "rmse": rmse,
        "maxAbsError": float(np.max(abs_err)),
        "bias": float(np.mean(err)),
        "normalizedRmse": nrmse,
        "limitations": ["Pointwise residual comparison assumes verified 1-to-1 correspondence and shared units."],
    }


def estimate_uncertainty(
    values: Sequence[float],
    instrument_std_uncertainty: float = 0.0,
    confidence_level: float = 0.95,
    unit: Optional[str] = None,
) -> Dict[str, Any]:
    """GUM Type A (Bessel-corrected sample standard error) + Type B instrument uncertainty."""
    arr = np.asarray(values, dtype=float)
    if arr.ndim != 1 or len(arr) == 0 or not np.all(np.isfinite(arr)):
        raise ValueError("values must be a nonempty finite 1D sequence")
    u_inst = float(instrument_std_uncertainty)
    if not math.isfinite(u_inst) or u_inst < 0:
        raise ValueError("instrument_std_uncertainty must be nonnegative finite")
    if not (0.5 <= confidence_level < 1.0):
        raise ValueError("confidence_level must be in [0.5, 1.0)")

    n = len(arr)
    mean_val = float(np.mean(arr))
    sample_std = float(np.std(arr, ddof=1)) if n > 1 else None
    type_a = float(sample_std / math.sqrt(n)) if (sample_std is not None) else 0.0
    combined = float(math.hypot(type_a, u_inst))

    if n > 1 and type_a > 0:
        k_factor = float(student_t.ppf(0.5 + 0.5 * confidence_level, df=n - 1))
        factor_basis = f"Student-t(df={n - 1}, p={confidence_level})"
    else:
        # Normal coverage factor when only Type B instrument uncertainty is present
        k_factor = 2.576 if confidence_level >= 0.99 else (1.96 if confidence_level >= 0.95 else 1.645)
        factor_basis = f"Normal approximation (p={confidence_level})"

    return {
        "count": n,
        "unit": unit or "unknown",
        "mean": mean_val,
        "sampleStandardDeviation": sample_std,
        "typeAStandardUncertainty": type_a,
        "typeBInstrumentUncertainty": u_inst,
        "combinedStandardUncertainty": combined,
        "coverageFactor": k_factor,
        "coverageBasis": factor_basis,
        "expandedUncertainty": float(k_factor * combined),
        "confidenceLevel": float(confidence_level),
        "limitations": [
            "Assumes independent repeat observations and uncorrelated Type A/B components.",
            "Does not account for unmodeled systematic bias or calibration drift.",
        ],
    }


def chamfer_distance(source_points: Sequence[Sequence[float]], target_points: Sequence[Sequence[float]]) -> Dict[str, float]:
    """Symmetric Chamfer distance (mean nearest-neighbor Euclidean distance) for 2D or 3D point clouds."""
    src = np.asarray(source_points, dtype=float)
    tgt = np.asarray(target_points, dtype=float)
    if src.ndim != 2 or tgt.ndim != 2 or src.shape[1] != tgt.shape[1] or src.shape[1] not in (2, 3):
        raise ValueError("Point clouds must be matching Nx2 or Nx3 arrays")
    if len(src) == 0 or len(tgt) == 0:
        raise ValueError("Point clouds must be nonempty")
    if not (np.all(np.isfinite(src)) and np.all(np.isfinite(tgt))):
        raise ValueError("Point clouds must contain finite coordinates")

    d_s2t, _ = cKDTree(tgt).query(src, k=1)
    d_t2s, _ = cKDTree(src).query(tgt, k=1)
    forward = float(np.mean(d_s2t))
    reverse = float(np.mean(d_t2s))
    return {
        "chamferDistance": 0.5 * (forward + reverse),
        "forwardMeanDistance": forward,
        "reverseMeanDistance": reverse,
        "rmseSourceToTarget": float(np.sqrt(np.mean(d_s2t ** 2))),
        "rmseTargetToSource": float(np.sqrt(np.mean(d_t2s ** 2))),
    }


def hausdorff_distance(source_points: Sequence[Sequence[float]], target_points: Sequence[Sequence[float]]) -> Dict[str, float]:
    """Symmetric Hausdorff distance (worst-case nearest-neighbor deviation) for 2D or 3D point clouds."""
    src = np.asarray(source_points, dtype=float)
    tgt = np.asarray(target_points, dtype=float)
    if src.ndim != 2 or tgt.ndim != 2 or src.shape[1] != tgt.shape[1] or src.shape[1] not in (2, 3):
        raise ValueError("Point clouds must be matching Nx2 or Nx3 arrays")
    if len(src) == 0 or len(tgt) == 0:
        raise ValueError("Point clouds must be nonempty")
    d_s2t, _ = cKDTree(tgt).query(src, k=1)
    d_t2s, _ = cKDTree(src).query(tgt, k=1)
    fwd = float(np.max(d_s2t))
    rev = float(np.max(d_t2s))
    return {
        "hausdorffDistance": max(fwd, rev),
        "directedSourceToTarget": fwd,
        "directedTargetToSource": rev,
        "p95SourceToTarget": float(np.percentile(d_s2t, 95)),
        "p95TargetToSource": float(np.percentile(d_t2s, 95)),
    }


def validate_geometry(
    reconstructed_points: Sequence[Sequence[float]],
    reference_points: Sequence[Sequence[float]],
    unit: Optional[str] = None,
    calibrated: bool = False,
    instrument_std_uncertainty: float = 0.0,
) -> Dict[str, Any]:
    """Complete geometric validation report comparing reconstructed geometry against ground-truth reference."""
    cham = chamfer_distance(reconstructed_points, reference_points)
    haus = hausdorff_distance(reconstructed_points, reference_points)
    src = np.asarray(reconstructed_points, dtype=float)
    tgt = np.asarray(reference_points, dtype=float)
    d_s2t, _ = cKDTree(tgt).query(src, k=1)
    unc = estimate_uncertainty(d_s2t, instrument_std_uncertainty=instrument_std_uncertainty, unit=unit)
    return {
        "schema": "rdbg.geometry-validation.v1",
        "sourcePointCount": int(len(src)),
        "referencePointCount": int(len(tgt)),
        "dimension": int(src.shape[1]),
        "unit": unit if calibrated and unit else "uncalibrated_units",
        "calibrated": bool(calibrated),
        "chamfer": cham,
        "hausdorff": haus,
        "surfaceErrorUncertainty": unc,
        "limitations": [
            "Chamfer and Hausdorff distances require both point sets to be registered in the same coordinate frame and units.",
            "Uncalibrated clouds yield relative geometric discrepancies, not physical meter accuracy." if not calibrated else "Metric validity depends on independent calibration of both source and reference frames.",
        ],
    }
