"""Universal Physical World (rdbg.scene.v3 with v2 migration), World Templates,
Multi-Region Physics Zones, Experiment Branching, Undo/Redo Session, and Renderer Adapters."""
from __future__ import annotations
import copy
import json
import math
import uuid
from typing import Any, Dict, List, Optional
import numpy as np
from .quantities import make_frame, make_quantity, EPISTEMIC_STATES
from .construction_geometry import tube_metrics

WORLD_TEMPLATES = (
    "empty_grid", "modern_lab", "outdoor", "workshop",
    "electrical_lab", "optical_lab", "space", "lunar", "custom"
)

MATERIAL_LIBRARY: Dict[str, Dict[str, Any]] = {
    "steel": {"density": 7850.0, "restitution": 0.65, "friction": 0.25, "thermalConductivity": 50.0, "specificHeat": 490.0, "emissivity": 0.3, "metallic": 0.92, "roughness": 0.28, "color": "#94A3B8"},
    "aluminum": {"density": 2700.0, "restitution": 0.60, "friction": 0.30, "thermalConductivity": 205.0, "specificHeat": 900.0, "emissivity": 0.09, "metallic": 0.90, "roughness": 0.32, "color": "#CBD5E1"},
    "copper": {"density": 8960.0, "restitution": 0.55, "friction": 0.35, "thermalConductivity": 401.0, "specificHeat": 385.0, "emissivity": 0.07, "metallic": 0.95, "roughness": 0.24, "color": "#D97706"},
    "glass": {"density": 2500.0, "restitution": 0.50, "friction": 0.15, "thermalConductivity": 1.05, "specificHeat": 840.0, "refractiveIndex": 1.52, "opacity": 0.35, "metallic": 0.05, "roughness": 0.06, "color": "#BAE6FD"},
    "rubber": {"density": 1150.0, "restitution": 0.88, "friction": 0.85, "thermalConductivity": 0.16, "specificHeat": 2000.0, "metallic": 0.0, "roughness": 0.85, "color": "#334155"},
    "wood": {"density": 650.0, "restitution": 0.45, "friction": 0.45, "thermalConductivity": 0.15, "specificHeat": 1700.0, "metallic": 0.0, "roughness": 0.72, "color": "#A16207"},
    "concrete": {"density": 2400.0, "restitution": 0.35, "friction": 0.65, "thermalConductivity": 1.7, "specificHeat": 880.0, "metallic": 0.0, "roughness": 0.90, "color": "#475569"},
    "plastic": {"density": 1050.0, "restitution": 0.70, "friction": 0.35, "thermalConductivity": 0.20, "specificHeat": 1400.0, "metallic": 0.0, "roughness": 0.42, "color": "#38BDF8"},
    "water": {"density": 998.2, "restitution": 0.0, "friction": 0.01, "thermalConductivity": 0.60, "specificHeat": 4184.0, "refractiveIndex": 1.333, "opacity": 0.45, "metallic": 0.0, "roughness": 0.08, "color": "#0284C7"},
    "ceramic": {"density": 2300.0, "restitution": 0.40, "friction": 0.40, "thermalConductivity": 1.5, "specificHeat": 850.0, "metallic": 0.0, "roughness": 0.35, "color": "#E2E8F0"},
    "stone": {"density": 2650.0, "restitution": 0.30, "friction": 0.70, "thermalConductivity": 2.5, "specificHeat": 800.0, "metallic": 0.0, "roughness": 0.88, "color": "#64748B"},
}


def _q(val: Any, unit: Optional[str], epistemic: str = "assumed") -> Dict[str, Any]:
    if isinstance(val, dict) and val.get("schema") == "rdbg.quantity.v1":
        return val
    return make_quantity(val, unit, epistemic="unknown" if val is None else epistemic)


def compute_geometry_metrics(geom: Dict[str, Any], mass_kg: Optional[float]) -> Dict[str, Any]:
    """Compute volume (m^3), surface area (m^2), and principal inertia tensor diagonal [Ixx, Iyy, Izz] (kg*m^2)."""
    gtype = geom.get("type", "sphere")
    vol, area = None, None
    inertia = [0.01, 0.01, 0.01]
    m = float(mass_kg) if (mass_kg is not None and mass_kg > 0) else None
    if gtype == "sphere":
        r = max(1e-6, float(geom.get("radius", 0.15)))
        vol = (4.0 / 3.0) * math.pi * (r ** 3)
        area = 4.0 * math.pi * (r ** 2)
        if m is not None:
            i_val = 0.4 * m * (r ** 2)
            inertia = [i_val, i_val, i_val]
    elif gtype == "box":
        sx, sy, sz = [max(1e-6, float(x)) for x in geom.get("size", [0.3, 0.3, 0.3])]
        vol = sx * sy * sz
        area = 2.0 * (sx * sy + sy * sz + sz * sx)
        if m is not None:
            inertia = [m * (sy * sy + sz * sz) / 12.0, m * (sx * sx + sz * sz) / 12.0, m * (sx * sx + sy * sy) / 12.0]
    elif gtype == "cylinder":
        r = max(1e-6, float(geom.get("radius", 0.12)))
        h = max(1e-6, float(geom.get("height", 0.4)))
        vol = math.pi * r * r * h
        area = 2.0 * math.pi * r * (r + h)
        if m is not None:
            iy = 0.5 * m * r * r
            ix = m * (3.0 * r * r + h * h) / 12.0
            inertia = [ix, iy, ix]
    elif gtype == "cone":
        r,h=float(geom["radius"]),float(geom["height"])
        vol=math.pi*r*r*h/3
        area=math.pi*r*(r+math.hypot(r,h))
        if m is not None:
            # Uniform solid cone, about its centre of mass.
            ix=3*m*r*r/20+3*m*h*h/80
            inertia=[ix,3*m*r*r/10,ix]
    elif gtype == "tube":
        vol, area, inertia = tube_metrics(geom, m)
    elif gtype == "torus":
        R = max(1e-5, float(geom.get("majorRadius", 0.25)))
        r = max(1e-6, float(geom.get("minorRadius", 0.06)))
        vol = 2.0 * (math.pi ** 2) * R * (r ** 2)
        area = 4.0 * (math.pi ** 2) * R * r
        if m is not None:
            inertia = [m * (0.5 * R * R + 0.625 * r * r), m * (R * R + 0.75 * r * r), m * (0.5 * R * R + 0.625 * r * r)]
    elif gtype == "spurGear" and m is not None:
        # Explicit mass with a solid pitch-disk approximation for inertia.
        r = float(geom["moduleM"]) * int(geom["teeth"]) / 2
        h = float(geom["widthM"])
        transverse = m * (3 * r * r + h * h) / 12
        inertia = [transverse, m * r * r / 2, transverse]
    return {"volumeM3": vol, "surfaceAreaM2": area, "inertiaDiagonalKgM2": inertia}


def normalize_entity(raw: Dict[str, Any], index: int = 0) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError("Entity must be an object")
    eid = str(raw.get("id") or f"entity_{index + 1}").strip()
    kind = raw.get("kind", "rigidBody")
    valid_kinds = (
        "rigidBody", "particle", "spring", "pendulum", "surface", "circuit",
        "instrument", "optical", "thermal", "fluidVolume", "celestial",
        "gear", "pulley", "motor", "reconstructed", "trackedObject", "custom"
    )
    if kind not in valid_kinds:
        kind = "rigidBody"
    is_static = bool(raw.get("isStatic", kind in ("surface", "fluidVolume")))
    epistemic = raw.get("epistemic", "measured" if kind in ("reconstructed", "trackedObject") else "assumed")
    if epistemic not in EPISTEMIC_STATES:
        epistemic = "unknown"

    pose_raw = raw.get("pose") or {}
    pos = np.asarray(pose_raw.get("position", [0.0, 0.0, 0.0]), dtype=float)
    ori = np.asarray(pose_raw.get("orientation", [1.0, 0.0, 0.0, 0.0]), dtype=float)
    scale = np.asarray(pose_raw.get("scale", [1.0, 1.0, 1.0]), dtype=float)
    if pos.shape != (3,) or ori.shape != (4,) or scale.shape != (3,):
        raise ValueError(f"Entity {eid} has invalid pose vectors")
    onorm = float(np.linalg.norm(ori))
    ori = (ori / onorm) if onorm > 1e-12 else np.array([1.0, 0.0, 0.0, 0.0])

    geom = dict(raw.get("geometry") or {"type": "sphere", "radius": 0.15})
    dyn_raw = raw.get("dynamics") or {}
    mass_raw = dyn_raw.get("mass", raw.get("mass", None if (is_static or kind in ("reconstructed", "trackedObject")) else 1.0))
    mass_q = _q(mass_raw, "kg", epistemic)
    if not is_static and mass_q["value"] is not None and mass_q["value"] <= 0:
        raise ValueError(f"Entity {eid} requires positive finite mass")

    mat_raw = dict(raw.get("material") or {})
    preset_name = str(mat_raw.get("preset", "")).lower()
    preset = MATERIAL_LIBRARY.get(preset_name, {})

    def mat_val(k, fallback):
        if k in mat_raw:
            return mat_raw[k]
        if k in preset:
            return preset[k]
        return fallback

    metrics = compute_geometry_metrics(geom, mass_q["value"])
    inertia_diag = dyn_raw.get("inertiaDiagonalKgM2") or metrics["inertiaDiagonalKgM2"]
    restitution=_q(mat_val("restitution", None if kind in ("reconstructed", "trackedObject") else .8),"1",epistemic)
    override=dyn_raw.get("restitutionOverride")
    if restitution["value"] is not None and not 0<=restitution["value"]<=1:
        raise ValueError("Material restitution must be between zero and one")
    if override is not None and (type(override) not in (int,float) or not 0<=override<=1):
        raise ValueError("Object restitution must be between zero and one")
    if "collisionEnabled" in raw and type(raw["collisionEnabled"]) is not bool:
        raise ValueError("Collision participation must be true or false")
    aerodynamic=(dyn_raw.get("dragCoefficient"),dyn_raw.get("referenceAreaM2"))
    if any(value is not None for value in aerodynamic) and not all(
        type(value) in (int,float) and math.isfinite(value) and value>=0 for value in aerodynamic
    ):
        raise ValueError("Specify both a nonnegative drag coefficient and a reference area in m²")

    return {
        "id": eid,
        "name": str(raw.get("name") or eid).strip(),
        "parentId": raw.get("parentId"),
        "kind": kind,
        "isStatic": is_static,
        **({"collisionEnabled":raw["collisionEnabled"]} if "collisionEnabled" in raw else {}),
        "locked": bool(raw.get("locked", False)),
        "geometry": {**geom, "volumeM3": metrics["volumeM3"], "surfaceAreaM2": metrics["surfaceAreaM2"]},
        "pose": {
            "position": pos.tolist(),
            "orientation": ori.tolist(),
            "scale": scale.tolist(),
            "frameId": pose_raw.get("frameId", "world"),
        },
        "material": {
            "preset": preset_name or None,
            "density": _q(mat_val("density", None), "kg/m^3", epistemic),
            "restitution": restitution,
            "friction": _q(mat_val("friction", None if kind in ("reconstructed", "trackedObject") else 0.15), "1", epistemic),
            "thermalConductivity": _q(mat_val("thermalConductivity", None), "W/(m*K)", epistemic),
            "specificHeat": _q(mat_val("specificHeat", None), "J/(kg*K)", epistemic),
            "emissivity": _q(mat_val("emissivity", None), "1", epistemic),
            "refractiveIndex": _q(mat_val("refractiveIndex", None), "1", epistemic),
            "metallic": float(mat_val("metallic", 0.15)),
            "roughness": float(mat_val("roughness", 0.45)),
            "opacity": float(mat_val("opacity", 1.0)),
            "color": str(mat_val("color", "#38BDF8")),
        },
        "dynamics": {
            "mass": mass_q,
            **({"restitutionOverride":override} if override is not None else {}),
            **(dict(zip(("dragCoefficient","referenceAreaM2"),aerodynamic)) if aerodynamic[0] is not None else {}),
            "inertiaDiagonalKgM2": [float(v) for v in inertia_diag],
            "velocity": np.asarray(dyn_raw.get("velocity", [0.0, 0.0, 0.0]), dtype=float).tolist(),
            "angularVelocity": np.asarray(dyn_raw.get("angularVelocity", [0.0, 0.0, 0.0]), dtype=float).tolist(),
            "appliedForce": np.asarray(dyn_raw.get("appliedForce", [0.0, 0.0, 0.0]), dtype=float).tolist(),
            "appliedTorque": np.asarray(dyn_raw.get("appliedTorque", [0.0, 0.0, 0.0]), dtype=float).tolist(),
            "linearDrag": _q(dyn_raw.get("linearDrag", 0.0), "kg/s", epistemic),
            "quadraticDrag": _q(dyn_raw.get("quadraticDrag", 0.0), "kg/m", epistemic),
            "angularDamping": _q(dyn_raw.get("angularDamping", 0.0), "N*m*s", epistemic),
            "charge": _q(dyn_raw.get("charge", 0.0), "C", epistemic),
            "temperatureK": _q(dyn_raw.get("temperatureK", 293.15), "K", epistemic),
        },
        "trajectory": raw.get("trajectory"),
        "epistemic": epistemic,
        "provenance": raw.get("provenance"),
    }


def normalize_region(raw: Dict[str, Any], index: int = 0) -> Dict[str, Any]:
    """Spatial environmental override region (e.g., vacuum chamber, water tank, magnetic field zone)."""
    bmin = np.asarray(raw.get("boundsMin", [-1.0, 0.0, -1.0]), dtype=float)
    bmax = np.asarray(raw.get("boundsMax", [1.0, 2.0, 1.0]), dtype=float)
    if bmin.shape != (3,) or bmax.shape != (3,) or not (np.isfinite(bmin).all() and np.isfinite(bmax).all()) or np.any(bmax <= bmin):
        raise ValueError("Region requires valid 3D boundsMin < boundsMax")
    for key in ("gravity", "windVelocityMS", "electricField", "magneticField"):
        if raw.get(key) is not None:
            vector = np.asarray(raw[key], dtype=float)
            if vector.shape != (3,) or not np.isfinite(vector).all():
                raise ValueError(f"Region {key} must contain three finite components")
    for key in ("fluidDensityKgM3", "fluidViscosityPaS", "pressurePa", "temperatureK"):
        if raw.get(key) is not None:
            value = float(raw[key])
            if not math.isfinite(value) or value < 0 or (key == "temperatureK" and value == 0):
                raise ValueError(f"Region {key} has an invalid physical value")
    return {
        "id": str(raw.get("id") or f"region_{index + 1}"),
        "name": str(raw.get("name") or f"Region {index + 1}"),
        "kind": str(raw.get("kind", "custom")),  # vacuum_chamber | fluid_tank | field_zone | custom
        "boundsMin": bmin.tolist(),
        "boundsMax": bmax.tolist(),
        "gravity": raw.get("gravity"),  # optional [gx, gy, gz] override
        "fluidDensityKgM3": float(raw["fluidDensityKgM3"]) if raw.get("fluidDensityKgM3") is not None else None,
        "fluidViscosityPaS": float(raw["fluidViscosityPaS"]) if raw.get("fluidViscosityPaS") is not None else None,
        "pressurePa": float(raw["pressurePa"]) if raw.get("pressurePa") is not None else None,
        "temperatureK": float(raw["temperatureK"]) if raw.get("temperatureK") is not None else None,
        "windVelocityMS": raw.get("windVelocityMS"),
        "electricField": raw.get("electricField"),
        "magneticField": raw.get("magneticField"),
        "color": str(raw.get("color", "#38BDF8")),
    }


def migrate_v2_to_v3(spec: Dict[str, Any]) -> Dict[str, Any]:
    """Lossless schema migration from rdbg.scene.v2 (Reality Engine 11.0) to rdbg.scene.v3."""
    out = copy.deepcopy(spec)
    out["schema"] = "rdbg.scene.v3"
    out.setdefault("template", "custom")
    out.setdefault("regions", [])
    out.setdefault("opticalElements", [])
    out.setdefault("branches", {})
    out.setdefault("atmosphereVisuals", {
        "timeOfDayHours": 10.5,
        "sunElevationDeg": 42.0,
        "sunAzimuthDeg": 35.0,
        "fogDensity": 0.0,
        "cloudCoverage": 0.25,
        "exposure": 1.0,
        "linkedToPhysicalAtmosphere": False,
        "note": "Visual atmosphere is independent of simulated airDensityKgM3 and pressurePa unless explicitly linked.",
    })
    out.setdefault("physicalLaws", {
        "mode": "established",  # "established" | "hypothetical"
        "nBodyGravity": False,
        "gravitationalConstant": 6.67430e-11,
        "enableBodyCollisions": True,
        "enableRotationalDynamics": True,
        "customForceExpressions": [],
    })
    return out


def normalize_world(spec: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    spec = copy.deepcopy(spec or {})
    if spec.get("schema") in (None, "rdbg.scene.v1", "rdbg.scene.v2"):
        spec = migrate_v2_to_v3(spec)
    calibrated = spec.get("calibrated", True)
    frame = make_frame(spec.get("coordinateFrame") or {
        "id": "world", "kind": "world", "unit": "m",
        "calibrated": bool(calibrated), "epistemic": "assumed" if calibrated else "unknown"
    })
    env_raw = spec.get("environment") or {}
    grav = np.asarray(env_raw.get("gravity", [0.0, -9.80665, 0.0]), dtype=float)
    if grav.shape != (3,) or not np.all(np.isfinite(grav)):
        raise ValueError("Environment gravity must be 3 finite numbers")

    entities = [normalize_entity(e, i) for i, e in enumerate(spec.get("entities", []))]
    if len(entities) > 512:
        raise ValueError("World exceeds 512 entity limit")
    regions = [normalize_region(r, i) for i, r in enumerate(spec.get("regions", []))]
    constraints = [{"id": c.get("id") or f"constraint_{i + 1}", **c} for i, c in enumerate(spec.get("constraints", []))]
    template = spec.get("template", "modern_lab")
    if template not in WORLD_TEMPLATES:
        template = "custom"

    laws = dict(spec.get("physicalLaws") or {})
    laws_norm = {
        "mode": "hypothetical" if laws.get("mode") == "hypothetical" else "established",
        "nBodyGravity": bool(laws.get("nBodyGravity", False)),
        "gravitationalConstant": float(laws.get("gravitationalConstant", 6.67430e-11)),
        "enableBodyCollisions": bool(laws.get("enableBodyCollisions", True)),
        "enableRotationalDynamics": bool(laws.get("enableRotationalDynamics", True)),
        "customForceExpressions": list(laws.get("customForceExpressions", []))[:16],
    }

    vis = dict(spec.get("atmosphereVisuals") or {})
    vis_norm = {
        "timeOfDayHours": float(vis.get("timeOfDayHours", 10.5)),
        "sunElevationDeg": float(vis.get("sunElevationDeg", 42.0)),
        "sunAzimuthDeg": float(vis.get("sunAzimuthDeg", 35.0)),
        "fogDensity": float(vis.get("fogDensity", 0.0)),
        "cloudCoverage": float(vis.get("cloudCoverage", 0.25)),
        "exposure": float(vis.get("exposure", 1.0)),
        "linkedToPhysicalAtmosphere": bool(vis.get("linkedToPhysicalAtmosphere", False)),
    }

    return {
        "schema": "rdbg.scene.v3",
        "id": str(spec.get("id") or f"world_{uuid.uuid4().hex[:10]}"),
        "name": str(spec.get("name") or "Reality Engine World"),
        "template": template,
        "description": str(spec.get("description") or ""),
        "coordinateFrame": frame,
        "environment": {
            "gravity": grav.tolist(),
            "temperatureK": _q(env_raw.get("temperatureK", 293.15), "K", "assumed"),
            "pressurePa": _q(env_raw.get("pressurePa", 101325.0), "Pa", "assumed"),
            "airDensityKgM3": _q(env_raw.get("airDensityKgM3", 1.225), "kg/m^3", "assumed"),
            "windVelocityMS": list(env_raw.get("windVelocityMS", [0.0, 0.0, 0.0])),
            "ambientFriction": _q(env_raw.get("ambientFriction", 0.15), "1", "assumed"),
            "electricField": env_raw.get("electricField"),
            "magneticField": env_raw.get("magneticField"),
            "activelySimulated": ["gravity", "airDensityKgM3", "windVelocityMS", "electricField", "magneticField", "regions"],
            "descriptiveMetadata": ["pressurePa (used in ideal gas / hydrostatics solvers)"],
        },
        "atmosphereVisuals": vis_norm,
        "regions": regions,
        "physicalLaws": laws_norm,
        "entities": entities,
        "constraints": constraints,
        "equations": list(spec.get("equations", []))[:64],
        "circuits": list(spec.get("circuits", []))[:32],
        "opticalElements": list(spec.get("opticalElements", []))[:64],
        "instruments": list(spec.get("instruments", []))[:128],
        "experiments": list(spec.get("experiments", []))[:32],
        "visualizations": list(spec.get("visualizations", []))[:24],
        "activity": list(spec.get("activity", []))[-24:],
        "branches": dict(spec.get("branches", {})),
        "temporalStates": list(spec.get("temporalStates", [])),
        "evidence": list(spec.get("evidence", [])),
        "investigations": list(spec.get("investigations", []))[-12:],
        "researchProjects": list(spec.get("researchProjects", []))[-16:],
    }


def build_world_template(template_name: str) -> Dict[str, Any]:
    """Construct any of the 9 starting world templates from the master specification."""
    t = str(template_name or "modern_lab").strip().lower()
    floor = {"id": "ground", "name": "Ground Surface", "kind": "surface", "isStatic": True, "geometry": {"type": "plane", "normal": [0, 1, 0], "offset": 0}, "material": {"preset": "concrete", "restitution": 0.6}}

    if t == "empty_grid":
        return normalize_world({"name": "Infinite Grid Workspace", "template": "empty_grid",
                                "description": "Empty workspace with a visual reference grid.", "entities": []})
    if t == "space":
        return normalize_world({
            "name": "Orbital Space Environment", "template": "space",
            "description": "Zero-gravity N-body orbital mechanics sandbox (scaled gravitational constant for interactive planetary dynamics).",
            "environment": {"gravity": [0.0, 0.0, 0.0], "pressurePa": 0.0, "airDensityKgM3": 0.0, "temperatureK": 2.725},
            "atmosphereVisuals": {"timeOfDayHours": 0.0, "sunElevationDeg": 15.0, "fogDensity": 0.0, "cloudCoverage": 0.0},
            "physicalLaws": {"mode": "established", "nBodyGravity": True, "gravitationalConstant": 1.0, "enableBodyCollisions": True},
            "entities": [
                {"id": "star_1", "name": "Central Star", "kind": "celestial", "isStatic": False, "geometry": {"type": "sphere", "radius": 0.55}, "pose": {"position": [0.0, 0.0, 0.0]}, "dynamics": {"mass": 50.0, "velocity": [0.0, 0.0, 0.0]}, "material": {"color": "#FBBF24", "roughness": 0.2}},
                {"id": "planet_1", "name": "Inner Planet", "kind": "celestial", "isStatic": False, "geometry": {"type": "sphere", "radius": 0.22}, "pose": {"position": [3.5, 0.0, 0.0]}, "dynamics": {"mass": 0.5, "velocity": [0.0, 0.0, math.sqrt(50.0 / 3.5)]}, "material": {"color": "#38BDF8"}},
                {"id": "planet_2", "name": "Outer Planet", "kind": "celestial", "isStatic": False, "geometry": {"type": "sphere", "radius": 0.28}, "pose": {"position": [6.0, 0.0, 0.0]}, "dynamics": {"mass": 1.0, "velocity": [0.0, 0.0, math.sqrt(50.0 / 6.0)]}, "material": {"color": "#2DD4BF"}},
            ],
        })
    if t == "lunar":
        return normalize_world({
            "name": "Lunar Surface Laboratory", "template": "lunar",
            "description": "Low-gravity vacuum lunar surface (g = 1.62 m/s^2, P = 0 Pa).",
            "environment": {"gravity": [0.0, -1.62, 0.0], "pressurePa": 0.0, "airDensityKgM3": 0.0, "temperatureK": 250.0},
            "atmosphereVisuals": {"timeOfDayHours": 8.0, "sunElevationDeg": 22.0, "fogDensity": 0.0, "cloudCoverage": 0.0},
            "entities": [
                {**floor, "name": "Lunar Regolith", "material": {"preset": "stone", "color": "#64748B", "restitution": 0.4}},
                {"id": "hammer", "name": "Steel Hammer", "kind": "rigidBody", "geometry": {"type": "box", "size": [0.25, 0.12, 0.12]}, "pose": {"position": [-0.8, 3.5, 0.0]}, "dynamics": {"mass": 1.32, "velocity": [0, 0, 0]}, "material": {"preset": "steel"}},
                {"id": "feather", "name": "Test Mass B", "kind": "rigidBody", "geometry": {"type": "sphere", "radius": 0.1}, "pose": {"position": [0.8, 3.5, 0.0]}, "dynamics": {"mass": 0.03, "velocity": [0, 0, 0]}, "material": {"preset": "ceramic"}},
            ],
        })
    if t == "electrical_lab":
        return normalize_world({
            "name": "3D Electrical Laboratory", "template": "electrical_lab",
            "description": "Interactive 3D electronics workbench with synchronized netlist, MNA solver, and virtual instruments.",
            "entities": [
                floor,
                {"id": "workbench", "name": "Electronics Workbench", "kind": "surface", "isStatic": True, "geometry": {"type": "box", "size": [2.4, 0.08, 1.2]}, "pose": {"position": [0.0, 0.85, 0.0]}, "material": {"preset": "wood"}},
                {"id": "breadboard", "name": "Solderless Breadboard", "kind": "circuit", "isStatic": True, "geometry": {"type": "box", "size": [0.45, 0.03, 0.25]}, "pose": {"position": [0.0, 0.91, 0.0]}, "material": {"preset": "ceramic"}},
            ],
            "circuits": [{"id": "circuit_main", "components": [
                {"id": "V1", "type": "V", "n1": "in", "n2": "0", "value": 5.0, "ac": 1.0, "waveform": "step"},
                {"id": "R1", "type": "R", "n1": "in", "n2": "out", "value": 1000.0},
                {"id": "C1", "type": "C", "n1": "out", "n2": "0", "value": 1e-6},
            ]}],
            "instruments": [
                {"id": "voltmeter_1", "type": "voltmeter", "targetNode": "out", "quantity": "voltage", "unit": "V", "position": [0.55, 0.96, 0.0]},
                {"id": "oscilloscope_1", "type": "oscilloscope", "targetNode": "out", "quantity": "voltage", "unit": "V", "position": [-0.65, 1.02, 0.0]},
            ],
        })
    if t == "optical_lab":
        return normalize_world({
            "name": "3D Optical Bench Laboratory", "template": "optical_lab",
            "description": "Precision optical bench with laser source, thin lenses, screen, and geometric ray solver.",
            "entities": [
                floor,
                {"id": "optical_rail", "name": "Optical Bench Rail", "kind": "surface", "isStatic": True, "geometry": {"type": "box", "size": [3.0, 0.08, 0.35]}, "pose": {"position": [0.0, 0.85, 0.0]}, "material": {"preset": "aluminum"}},
                {"id": "laser_1", "name": "He-Ne Laser (632.8 nm)", "kind": "optical", "isStatic": True, "geometry": {"type": "cylinder", "radius": 0.05, "height": 0.25}, "pose": {"position": [-1.2, 1.05, 0.0]}, "material": {"preset": "steel", "color": "#F87171"}},
                {"id": "lens_1", "name": "Convex Lens (f=0.4 m)", "kind": "optical", "isStatic": True, "geometry": {"type": "cylinder", "radius": 0.14, "height": 0.03}, "pose": {"position": [-0.3, 1.05, 0.0]}, "material": {"preset": "glass"}},
                {"id": "screen_1", "name": "Detector Screen", "kind": "optical", "isStatic": True, "geometry": {"type": "box", "size": [0.04, 0.45, 0.45]}, "pose": {"position": [1.0, 1.05, 0.0]}, "material": {"preset": "ceramic"}},
            ],
            "opticalElements": [
                {"id": "laser_1", "type": "source", "x": -1.2, "y": 0.08, "angleDeg": 0.0, "wavelengthNm": 632.8},
                {"id": "lens_1", "type": "thin_lens", "x": -0.3, "focalLengthM": 0.4, "apertureRadiusM": 0.14},
                {"id": "screen_1", "type": "screen", "x": 1.0, "heightM": 0.45},
            ],
            "instruments": [{"id": "photodetector_1", "type": "photodetector", "targetEntityId": "screen_1", "quantity": "image_height", "unit": "m", "position": [1.0, 1.05, 0.0]}],
        })
    if t == "workshop":
        return normalize_world({
            "name": "Engineering Mechanics Workshop", "template": "workshop",
            "description": "Coupled mechanics workshop with colliding rigid bodies and spring-damper bench.",
            "entities": [
                floor,
                {"id": "ball_a", "name": "Steel Sphere A", "kind": "rigidBody", "geometry": {"type": "sphere", "radius": 0.2}, "pose": {"position": [-1.8, 0.2, 0.0]}, "dynamics": {"mass": 2.0, "velocity": [3.5, 0.0, 0.0]}, "material": {"preset": "steel"}},
                {"id": "ball_b", "name": "Rubber Sphere B", "kind": "rigidBody", "geometry": {"type": "sphere", "radius": 0.2}, "pose": {"position": [0.2, 0.2, 0.0]}, "dynamics": {"mass": 1.0, "velocity": [0.0, 0.0, 0.0]}, "material": {"preset": "rubber", "color": "#2DD4BF"}},
            ],
        })
    if t == "outdoor":
        return normalize_world({
            "name": "Outdoor Proving Ground", "template": "outdoor",
            "description": "Expansive natural outdoor sandbox with atmospheric drag, wind, and ballistics range.",
            "environment": {"gravity": [0.0, -9.80665, 0.0], "airDensityKgM3": 1.225, "windVelocityMS": [-0.5, 0.0, 0.0]},
            "atmosphereVisuals": {"timeOfDayHours": 14.0, "sunElevationDeg": 55.0, "cloudCoverage": 0.35},
            "entities": [
                {**floor, "name": "Terrain Floor", "material": {"preset": "stone", "color": "#3B4A3E", "restitution": 0.55}},
                {"id": "projectile_1", "name": "Test Projectile", "kind": "rigidBody", "geometry": {"type": "sphere", "radius": 0.18}, "pose": {"position": [-3.0, 0.5, 0.0]}, "dynamics": {"mass": 1.5, "velocity": [8.5, 9.5, 0.0], "quadraticDrag": 0.04}, "material": {"preset": "aluminum", "color": "#38BDF8"}},
            ],
        })

    # Default: modern_lab (spacious scientific sandbox with vacuum chamber region + pendulum + free space)
    return normalize_world({
        "name": "Modern Scientific Sandbox", "template": "modern_lab",
        "description": "Spacious open scientific laboratory with a multi-region vacuum chamber, planar pendulum apparatus, and open floor space.",
        "regions": [
            {"id": "vacuum_chamber", "name": "Vacuum Chamber", "kind": "vacuum_chamber", "boundsMin": [2.2, 0.0, -1.2], "boundsMax": [4.2, 2.6, 1.2], "fluidDensityKgM3": 0.0, "pressurePa": 0.01, "color": "#38BDF8"}
        ],
        "entities": [
            floor,
            {"id": "pivot_1", "name": "Pendulum Pivot", "kind": "surface", "isStatic": True, "geometry": {"type": "sphere", "radius": 0.07}, "pose": {"position": [-1.2, 2.6, 0.0]}, "material": {"preset": "steel"}},
            {"id": "bob_1", "name": "Brass Pendulum Bob", "kind": "pendulum", "geometry": {"type": "sphere", "radius": 0.16}, "pose": {"position": [-1.2 + 1.6 * math.sin(0.55), 2.6 - 1.6 * math.cos(0.55), 0.0]}, "dynamics": {"mass": 2.0, "velocity": [0.0, 0.0, 0.0], "linearDrag": 0.02}, "material": {"preset": "copper"}},
            {"id": "vac_drop", "name": "Vacuum Test Sphere", "kind": "rigidBody", "geometry": {"type": "sphere", "radius": 0.14}, "pose": {"position": [3.2, 2.2, 0.0]}, "dynamics": {"mass": 0.5, "velocity": [0.0, 0.0, 0.0]}, "material": {"preset": "plastic", "color": "#2DD4BF"}},
        ],
        "constraints": [{"id": "rod_1", "type": "distance", "bodyA": "pivot_1", "bodyB": "bob_1", "length": 1.6}],
        "instruments": [{"id": "accel_1", "type": "accelerometer", "targetEntityId": "bob_1", "quantity": "acceleration", "unit": "m/s^2", "position": [-1.2, 0.2, 0.0]}],
    })


def world_optical_elements(world: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Resolve mounts along the X rail used by the paraxial model."""
    entities = {item["id"]: item for item in world["entities"] if item["kind"] == "optical"}
    result = []
    for element in world["opticalElements"]:
        key = element.get("entityId", element.get("id"))
        mount = entities.get(key)
        if mount is None:
            if "entityId" in element:
                raise ValueError(f"Missing optical mount {key}")
            result.append(element)
            continue
        pose = mount["pose"]
        x, y, z = pose["position"]
        if pose["frameId"] != "world" or not (math.isclose(y, 1.05, abs_tol=1e-7) and abs(z)<1e-7
                and np.allclose(pose["orientation"][1:], [0, 0, 0], atol=1e-7)):
            raise ValueError(f"Optical mount {key} must stay aligned on the X rail at y=1.05 m, z=0 m")
        result.append({**element, "x": x})
    return result


def export_unreal_adapter(world: Dict[str, Any]) -> Dict[str, Any]:
    """Convert right-handed Y-up meters (rdbg.scene.v3) to Unreal Engine left-handed Z-up centimeters."""
    w = normalize_world(world)
    g = w["environment"]["gravity"]
    return {
        "schema": "rdbg.unreal-adapter.v3",
        "worldId": w["id"],
        "worldName": w["name"],
        "template": w["template"],
        "coordinateConvention": "Unreal Engine left-handed Z-up centimeters (x_ue=x*100, y_ue=-z*100, z_ue=y*100)",
        "gravityCmS2": [g[0] * 100.0, -g[2] * 100.0, g[1] * 100.0],
        "atmosphereVisuals": w["atmosphereVisuals"],
        "regions": w["regions"],
        "actors": [
            {
                "actorId": e["id"],
                "label": e["name"],
                "kind": e["kind"],
                "mobility": "Static" if e["isStatic"] else "Movable",
                "locationCm": [e["pose"]["position"][0] * 100.0, -e["pose"]["position"][2] * 100.0, e["pose"]["position"][1] * 100.0],
                "orientationQuat": e["pose"]["orientation"],
                "scale": e["pose"]["scale"],
                "geometry": e["geometry"],
                "material": {
                    "preset": e["material"]["preset"],
                    "color": e["material"]["color"],
                    "metallic": e["material"]["metallic"],
                    "roughness": e["material"]["roughness"],
                    "opacity": e["material"]["opacity"],
                },
                "physics": {
                    "simulatePhysics": not e["isStatic"],
                    "massKg": e["dynamics"]["mass"]["value"],
                    "massEpistemic": e["dynamics"]["mass"]["epistemic"],
                    "velocityCmS": [e["dynamics"]["velocity"][0] * 100.0, -e["dynamics"]["velocity"][2] * 100.0, e["dynamics"]["velocity"][1] * 100.0],
                },
                "epistemic": e["epistemic"],
            }
            for e in w["entities"]
        ],
        "constraints": w["constraints"],
        "opticalElements": w["opticalElements"],
        "instruments": w["instruments"],
        "circuits": w["circuits"],
    }


def summarize_world_for_ai(world: Dict[str, Any], selected_ids: Optional[List[str]] = None) -> Dict[str, Any]:
    """Compact context-efficient scene summary for AI reasoning (avoids dumping huge point clouds or histories)."""
    w = normalize_world(world)
    return {
        "worldId": w["id"],
        "name": w["name"],
        "template": w["template"],
        "selectedEntityIds": list(selected_ids or []),
        "gravity": w["environment"]["gravity"],
        "temperatureK": w["environment"]["temperatureK"]["value"],
        "pressurePa": w["environment"]["pressurePa"]["value"],
        "physicalLaws": w["physicalLaws"],
        "regionCount": len(w["regions"]),
        "entities": [
            {
                "id": e["id"], "name": e["name"], "kind": e["kind"], "isStatic": e["isStatic"],
                "positionM": [round(v, 4) for v in e["pose"]["position"]],
                "parentId": e["parentId"], "locked": e["locked"],
                "geometry": {k: v for k, v in e["geometry"].items() if k in
                             {"type", "size", "radius", "height", "outerRadius", "innerRadius", "majorRadius", "minorRadius", "teeth", "moduleM", "widthM"}},
                "materialPreset": e["material"]["preset"],
                "massKg": e["dynamics"]["mass"]["value"], "massEpistemic": e["dynamics"]["mass"]["epistemic"],
                "epistemic": e["epistemic"],
            }
            for e in w["entities"]
        ],
        "constraints": [{"id": c["id"], "type": c.get("type"), "bodyA": c.get("bodyA"), "bodyB": c.get("bodyB")} for c in w["constraints"]],
        "circuitCount": len(w["circuits"]),
        "opticalElementCount": len(w["opticalElements"]),
        "instrumentCount": len(w["instruments"]),
        "circuits": [{"id": c.get("id"), "components": c.get("components", [])[:32]} for c in w["circuits"]],
        "opticalElements": w["opticalElements"],
        "experiments": w["experiments"],
        "evidenceCount": len(w["evidence"]),
        "recentStudies": [
            {"id": study.get("id"), "operation": study.get("operation"), "subjectId": study.get("subjectId"),
             "inputSha256": study.get("inputSha256")}
            for study in w["investigations"][-6:] if isinstance(study, dict)
        ],
        "researchWorkflows": [
            {"id": p.get("id"), "name": p.get("name"), "protocol": p.get("protocol"),
             "stepCount": len(p.get("steps", [])), "status": p.get("status")}
            for p in w["researchProjects"] if isinstance(p, dict)
        ],
        "branches": list(w["branches"].keys()),
    }


class WorldSession:
    """Transactional runtime world state with Undo/Redo, Selection, Experiment Branching & Persistence."""

    def __init__(self, initial_world: Optional[Dict[str, Any]] = None, max_history: int = 100):
        self.world = normalize_world(initial_world) if initial_world else build_world_template("modern_lab")
        self.selected_ids: List[str] = []
        self._undo: List[Dict[str, Any]] = []
        self._redo: List[Dict[str, Any]] = []
        self._max_history = max_history
        self.history_log: List[Dict[str, Any]] = []

    def _snapshot(self, label: str) -> None:
        self._undo.append(copy.deepcopy(self.world))
        if len(self._undo) > self._max_history:
            self._undo.pop(0)
        self._redo.clear()
        self.history_log.append({"action": label, "worldId": self.world["id"], "entityCount": len(self.world["entities"])})

    def record_study(self, study: Dict[str, Any]) -> None:
        self.world["investigations"] = [*self.world.get("investigations", []), copy.deepcopy(study)][-12:]

    def replace_world(self, spec: Dict[str, Any], label: str = "replace_world") -> Dict[str, Any]:
        self._snapshot(label)
        self.world = normalize_world(spec)
        self.selected_ids = []
        return self.world

    def load_template(self, template_name: str) -> Dict[str, Any]:
        return self.replace_world(build_world_template(template_name), label=f"load_template:{template_name}")

    def add_entity(self, raw_entity: Dict[str, Any]) -> Dict[str, Any]:
        self._snapshot(f"add_entity:{raw_entity.get('id', 'new')}")
        ent = normalize_entity(raw_entity, len(self.world["entities"]))
        if any(e["id"] == ent["id"] for e in self.world["entities"]):
            ent["id"] = f"{ent['id']}_{uuid.uuid4().hex[:4]}"
        self.world["entities"].append(ent)
        return ent

    def update_entity(self, entity_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        idx = next((i for i, e in enumerate(self.world["entities"]) if e["id"] == entity_id), -1)
        if idx < 0:
            raise KeyError(f"Entity not found: {entity_id}")
        self._snapshot(f"update_entity:{entity_id}")
        merged = copy.deepcopy(self.world["entities"][idx])
        for k, v in patch.items():
            if k in ("pose", "material", "dynamics", "geometry") and isinstance(v, dict):
                merged[k].update(v)
            else:
                merged[k] = v
        self.world["entities"][idx] = normalize_entity(merged, idx)
        return self.world["entities"][idx]

    def remove_entity(self, entity_id: str) -> None:
        idx = next((i for i, e in enumerate(self.world["entities"]) if e["id"] == entity_id), -1)
        if idx < 0:
            raise KeyError(f"Entity not found: {entity_id}")
        self._snapshot(f"remove_entity:{entity_id}")
        self.world["entities"].pop(idx)
        self.world["constraints"] = [c for c in self.world["constraints"] if c.get("bodyA") != entity_id and c.get("bodyB") != entity_id]
        self.selected_ids = [s for s in self.selected_ids if s != entity_id]

    def set_environment(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        self._snapshot("set_environment")
        merged = copy.deepcopy(self.world)
        merged["environment"].update(patch)
        self.world = normalize_world(merged)
        return self.world["environment"]

    def add_region(self, raw_region: Dict[str, Any]) -> Dict[str, Any]:
        self._snapshot("add_region")
        reg = normalize_region(raw_region, len(self.world["regions"]))
        self.world["regions"].append(reg)
        return reg

    def set_physical_law(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        self._snapshot("set_physical_law")
        merged = copy.deepcopy(self.world)
        merged["physicalLaws"].update(patch)
        self.world = normalize_world(merged)
        return self.world["physicalLaws"]

    def add_constraint(self, constraint: Dict[str, Any]) -> Dict[str, Any]:
        self._snapshot("add_constraint")
        c = {"id": constraint.get("id") or f"constraint_{len(self.world['constraints']) + 1}", **constraint}
        self.world["constraints"].append(c)
        return c

    def add_instrument(self, instrument: Dict[str, Any]) -> Dict[str, Any]:
        self._snapshot("add_instrument")
        inst = {
            "id": instrument.get("id") or f"inst_{len(self.world['instruments']) + 1}",
            "type": instrument.get("type", "probe"),
            "targetEntityId": instrument.get("targetEntityId"),
            "targetNode": instrument.get("targetNode"),
            "quantity": instrument.get("quantity", "position"),
            "unit": instrument.get("unit", "m"),
            "samplingHz": float(instrument.get("samplingHz", 50.0)),
            "resolution": float(instrument.get("resolution", 1e-4)),
            "uncertainty": float(instrument.get("uncertainty", 0.0)),
            "position": instrument.get("position", [0.0, 0.0, 0.0]),
        }
        self.world["instruments"].append(inst)
        return inst

    def create_branch(self, branch_name: str, env_patch: Optional[Dict[str, Any]] = None, law_patch: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Create an experiment branch preserving baseline initial conditions and applying controlled deltas."""
        bname = str(branch_name).strip()
        if not bname:
            raise ValueError("Branch name required")
        self._snapshot(f"create_branch:{bname}")
        branch_world = copy.deepcopy(self.world)
        branch_world["branches"] = {}
        branch_world["name"] = f"{self.world['name']} · {bname}"
        if env_patch:
            branch_world["environment"].update(env_patch)
        if law_patch:
            branch_world["physicalLaws"].update(law_patch)
        branch_world = normalize_world(branch_world)
        self.world["branches"][bname] = {
            "name": bname,
            "envPatch": env_patch or {},
            "lawPatch": law_patch or {},
            "world": branch_world,
        }
        return self.world["branches"][bname]

    def undo(self) -> bool:
        if not self._undo:
            return False
        self._redo.append(copy.deepcopy(self.world))
        self.world = self._undo.pop()
        return True

    def redo(self) -> bool:
        if not self._redo:
            return False
        self._undo.append(copy.deepcopy(self.world))
        self.world = self._redo.pop()
        return True

    def save_json(self) -> str:
        return json.dumps(self.world, indent=2)

    def load_json(self, raw: str) -> Dict[str, Any]:
        return self.replace_world(json.loads(raw), label="load_json")
