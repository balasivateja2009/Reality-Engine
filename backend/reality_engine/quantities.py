"""Universal scientific quantities, SI dimensional analysis, unit conversion & 3D coordinate frames."""
from __future__ import annotations
import math
import re
from dataclasses import dataclass
from typing import Any, Dict, Optional, Sequence, Tuple
import numpy as np

DIM_NAMES = ("L", "M", "T", "I", "Theta", "N", "J")
EPISTEMIC_STATES = ("measured", "inferred", "assumed", "simulated", "unknown")

UNIT_BASE: Dict[str, Dict[str, Any]] = {
    "1": {"dim": (0, 0, 0, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "dimensionless": {"dim": (0, 0, 0, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "rad": {"dim": (0, 0, 0, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "deg": {"dim": (0, 0, 0, 0, 0, 0, 0), "scale": math.pi / 180.0, "offset": 0.0, "kind": "si"},
    "°": {"dim": (0, 0, 0, 0, 0, 0, 0), "scale": math.pi / 180.0, "offset": 0.0, "kind": "si"},
    "%": {"dim": (0, 0, 0, 0, 0, 0, 0), "scale": 0.01, "offset": 0.0, "kind": "si"},
    "px": {"dim": None, "scale": 1.0, "offset": 0.0, "kind": "pixel", "calibrated": False},
    "pixel": {"dim": None, "scale": 1.0, "offset": 0.0, "kind": "pixel", "calibrated": False},
    "pixels": {"dim": None, "scale": 1.0, "offset": 0.0, "kind": "pixel", "calibrated": False},
    "m": {"dim": (1, 0, 0, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "in": {"dim": (1, 0, 0, 0, 0, 0, 0), "scale": 0.0254, "offset": 0.0, "kind": "si"},
    "ft": {"dim": (1, 0, 0, 0, 0, 0, 0), "scale": 0.3048, "offset": 0.0, "kind": "si"},
    "g": {"dim": (0, 1, 0, 0, 0, 0, 0), "scale": 1e-3, "offset": 0.0, "kind": "si"},
    "kg": {"dim": (0, 1, 0, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "s": {"dim": (0, 0, 1, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "min": {"dim": (0, 0, 1, 0, 0, 0, 0), "scale": 60.0, "offset": 0.0, "kind": "si"},
    "h": {"dim": (0, 0, 1, 0, 0, 0, 0), "scale": 3600.0, "offset": 0.0, "kind": "si"},
    "hr": {"dim": (0, 0, 1, 0, 0, 0, 0), "scale": 3600.0, "offset": 0.0, "kind": "si"},
    "A": {"dim": (0, 0, 0, 1, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "C": {"dim": (0, 0, 1, 1, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "V": {"dim": (2, 1, -3, -1, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "Ohm": {"dim": (2, 1, -3, -2, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "ohm": {"dim": (2, 1, -3, -2, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "Ω": {"dim": (2, 1, -3, -2, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "F": {"dim": (-2, -1, 4, 2, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "H": {"dim": (2, 1, -2, -2, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "T": {"dim": (0, 1, -2, -1, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "K": {"dim": (0, 0, 0, 0, 1, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "degC": {"dim": (0, 0, 0, 0, 1, 0, 0), "scale": 1.0, "offset": 273.15, "kind": "si", "affine": True},
    "°C": {"dim": (0, 0, 0, 0, 1, 0, 0), "scale": 1.0, "offset": 273.15, "kind": "si", "affine": True},
    "degF": {"dim": (0, 0, 0, 0, 1, 0, 0), "scale": 5.0 / 9.0, "offset": 273.15 - 32.0 * 5.0 / 9.0, "kind": "si", "affine": True},
    "°F": {"dim": (0, 0, 0, 0, 1, 0, 0), "scale": 5.0 / 9.0, "offset": 273.15 - 32.0 * 5.0 / 9.0, "kind": "si", "affine": True},
    "mol": {"dim": (0, 0, 0, 0, 0, 1, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "cd": {"dim": (0, 0, 0, 0, 0, 0, 1), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "Hz": {"dim": (0, 0, -1, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "N": {"dim": (1, 1, -2, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "Pa": {"dim": (-1, 1, -2, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "atm": {"dim": (-1, 1, -2, 0, 0, 0, 0), "scale": 101325.0, "offset": 0.0, "kind": "si"},
    "bar": {"dim": (-1, 1, -2, 0, 0, 0, 0), "scale": 1e5, "offset": 0.0, "kind": "si"},
    "J": {"dim": (2, 1, -2, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
    "W": {"dim": (2, 1, -3, 0, 0, 0, 0), "scale": 1.0, "offset": 0.0, "kind": "si"},
}
PREFIXES = {"G": 1e9, "M": 1e6, "k": 1e3, "c": 1e-2, "d": 1e-1, "m": 1e-3, "u": 1e-6, "µ": 1e-6, "μ": 1e-6, "n": 1e-9, "p": 1e-12}
PREFIXABLE = {"m", "g", "s", "A", "V", "Ohm", "ohm", "Ω", "F", "H", "Hz", "N", "Pa", "J", "W", "C", "T", "mol", "rad"}

@dataclass(frozen=True)
class UnitSpec:
    status: str
    symbol: Optional[str]
    dim: Optional[Tuple[int, ...]]
    scale: Optional[float]
    offset: float = 0.0
    affine: bool = False
    kind: str = "unknown"
    calibrated: bool = False
    pixel_power: int = 0
    time_power: int = 0

def _lookup_atomic(tok: str) -> Optional[Dict[str, Any]]:
    if tok in UNIT_BASE:
        return UNIT_BASE[tok]
    if len(tok) >= 2 and tok[0] in PREFIXES and tok[1:] in PREFIXABLE and tok[1:] in UNIT_BASE:
        base = UNIT_BASE[tok[1:]]
        return {**base, "scale": base["scale"] * PREFIXES[tok[0]]}
    return None

def parse_unit(raw: Optional[str]) -> UnitSpec:
    if raw is None or str(raw).strip() in ("", "unknown"):
        return UnitSpec("unknown", None, None, None, kind="unknown", calibrated=False)
    norm = re.sub(r"\s+", "", str(raw).strip().replace("²", "^2").replace("³", "^3").replace("⁻¹", "^-1").replace("⁻²", "^-2").replace("·", "*"))
    direct = _lookup_atomic(norm)
    if direct:
        return UnitSpec("declared", norm, direct["dim"], direct["scale"], direct.get("offset", 0.0), bool(direct.get("affine", False)), direct["kind"], direct.get("calibrated", True), 1 if direct["kind"] == "pixel" else 0, direct["dim"][2] if direct["dim"] else 0)
    parts = re.split(r"([*/])", norm)
    sign, dim, scale, has_pixel, pixel_power = 1, [0] * 7, 1.0, False, 0
    for tok in parts:
        if not tok: continue
        if tok == "*": sign = 1; continue
        if tok == "/": sign = -1; continue
        m = re.match(r"^([A-Za-zΩ°µμ%]+)(?:\^([+-]?\d+)|([+-]?\d+))?$", tok)
        if not m: return UnitSpec("unknown", raw, None, None, kind="unknown", calibrated=False)
        exp = int(m.group(2) if m.group(2) is not None else (m.group(3) if m.group(3) is not None else 1)) * sign
        if abs(exp) > 8: return UnitSpec("unknown", raw, None, None, kind="unknown", calibrated=False)
        u = _lookup_atomic(m.group(1))
        if not u or u.get("affine"): return UnitSpec("unknown", raw, None, None, kind="unknown", calibrated=False)
        if u["kind"] == "pixel":
            has_pixel = True; pixel_power += exp
        else:
            for k in range(7): dim[k] += u["dim"][k] * exp
            scale *= u["scale"] ** exp
        sign = 1
    return UnitSpec("declared", norm, None if has_pixel else tuple(dim), scale, 0.0, False, "pixel" if has_pixel else "si", not has_pixel, pixel_power, dim[2])

def convert_unit(value: float, from_unit: str, to_unit: str) -> float:
    if not math.isfinite(value): raise ValueError("Value must be finite")
    u_from, u_to = parse_unit(from_unit), parse_unit(to_unit)
    if u_from.status != "declared" or u_to.status != "declared":
        raise ValueError("Both source and target units must be explicitly declared")
    if u_from.kind == "pixel" or u_to.kind == "pixel":
        if u_from.kind != u_to.kind:
            raise ValueError("Cannot convert between uncalibrated pixels and SI physical units without calibration")
        if u_from.pixel_power != u_to.pixel_power or u_from.time_power != u_to.time_power:
            raise ValueError("Incompatible pixel-space dimensions")
        return float(value * u_from.scale / u_to.scale)
    if u_from.dim != u_to.dim:
        raise ValueError(f"Incompatible physical dimensions: cannot convert {u_from.symbol} to {u_to.symbol}")
    return float((value * u_from.scale + u_from.offset - u_to.offset) / u_to.scale)

def make_quantity(value: Optional[float], unit: Optional[str], epistemic: str = "assumed", uncertainty: Optional[float] = None, provenance: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if epistemic not in EPISTEMIC_STATES: raise ValueError(f"Invalid epistemic state: {epistemic}")
    u = parse_unit(unit)
    if value is not None and not math.isfinite(value): raise ValueError("Quantity value must be finite")
    if uncertainty is not None and (not math.isfinite(uncertainty) or uncertainty < 0): raise ValueError("Uncertainty must be nonnegative finite")
    return {"schema": "rdbg.quantity.v1", "value": None if value is None else float(value), "unit": u.symbol, "dimension": list(u.dim) if u.dim is not None else None, "unitStatus": u.status, "uncertainty": None if uncertainty is None else float(uncertainty), "epistemic": epistemic, "provenance": provenance}

def validate_rotation_matrix(R: Sequence[Sequence[float]]) -> np.ndarray:
    M = np.asarray(R, dtype=float)
    if M.shape != (3, 3) or not np.all(np.isfinite(M)): raise ValueError("Rotation matrix must be finite 3x3")
    if not np.allclose(M.T @ M, np.eye(3), atol=1e-4): raise ValueError("Rotation matrix is not orthonormal")
    if np.linalg.det(M) < 0.999: raise ValueError("Rotation matrix must be right-handed (det = +1)")
    return M

def make_frame(spec: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    spec = spec or {}
    kind = spec.get("kind", "world")
    if kind not in ("world", "camera", "body", "image", "local", "unknown"): kind = "unknown"
    calibrated = bool(spec.get("calibrated", False))
    origin = np.asarray(spec.get("origin", [0.0, 0.0, 0.0]), dtype=float)
    if origin.shape != (3,) or not np.all(np.isfinite(origin)): raise ValueError("Frame origin must be 3 finite numbers")
    R = validate_rotation_matrix(spec.get("rotation", np.eye(3)))
    u = parse_unit(spec.get("unit", "px" if kind == "image" else ("m" if calibrated else None)))
    return {"schema": "rdbg.frame.v1", "id": str(spec.get("id") or "world").strip(), "kind": kind, "parentFrameId": spec.get("parentFrameId"), "origin": origin.tolist(), "rotation": R.tolist(), "unit": u.symbol, "unitStatus": u.status, "calibrated": calibrated, "epistemic": spec.get("epistemic", "assumed" if calibrated else "unknown")}

def transform_points_3d(points: Sequence[Sequence[float]], from_frame: Dict[str, Any], to_frame: Dict[str, Any]) -> Dict[str, Any]:
    ff, tf = make_frame(from_frame), make_frame(to_frame)
    if not ff["calibrated"] or not tf["calibrated"]: raise ValueError("Cannot transform 3D points across uncalibrated coordinate frames")
    if ff["kind"] == "image" or tf["kind"] == "image": raise ValueError("2D image frames require camera intrinsics and depth")
    if (ff["parentFrameId"] or "world") != (tf["parentFrameId"] or "world"): raise ValueError("Frames do not share a common parent reference frame")
    uf, ut = parse_unit(ff["unit"] or "m"), parse_unit(tf["unit"] or "m")
    if uf.dim != (1, 0, 0, 0, 0, 0, 0) or ut.dim != (1, 0, 0, 0, 0, 0, 0): raise ValueError("3D spatial frames must use length units")
    pts = np.asarray(points, dtype=float)
    if pts.ndim != 2 or pts.shape[1] != 3 or not np.all(np.isfinite(pts)): raise ValueError("Points must be Nx3 finite coordinates")
    Rf, of = np.asarray(ff["rotation"], dtype=float), np.asarray(ff["origin"], dtype=float) * uf.scale
    Rt, ot = np.asarray(tf["rotation"], dtype=float), np.asarray(tf["origin"], dtype=float) * ut.scale
    world_m = (pts * uf.scale) @ Rf.T + of
    return {"points": (((world_m - ot) @ Rt) / ut.scale).tolist(), "fromFrameId": ff["id"], "toFrameId": tf["id"], "unit": ut.symbol}
