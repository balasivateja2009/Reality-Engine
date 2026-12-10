"""Construct validated, atomic assemblies in the shared world frame."""
import copy
import hashlib
import json
import math
from collections import Counter

import jsonschema
import numpy as np
from scipy.spatial.transform import Rotation

from .construction_geometry import validate_shape
from .quantities import make_quantity, transform_points_3d
from .circuit_devices import validate_devices
from .electrothermal import heating_inputs
from .visualization import compute_view
from .physical_bindings import resolve_environmental_model
from .solvers.assemblies import arm_inputs, drive_inputs
from .world import MATERIAL_LIBRARY, WorldSession, compute_geometry_metrics, normalize_world, world_optical_elements


COLLECTIONS = {
    "entities": 512, "constraints": 512, "circuits": 32, "opticalElements": 64,
    "equations": 64, "instruments": 128, "regions": 32, "experiments": 32, "visualizations": 24,
}
VECTOR3 = {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "number"}}
EDIT_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "minProperties": 1,
    "properties": {
        "name": {"type": "string", "minLength": 1, "maxLength": 120},
        "description": {"type": "string", "maxLength": 2000},
        "environment": {"type": "object", "additionalProperties": False, "properties": {
            "gravity": VECTOR3, "windVelocityMS": VECTOR3, "electricField": VECTOR3, "magneticField": VECTOR3,
            "temperatureK": {"type": "number", "exclusiveMinimum": 0},
            **{key: {"type": "number", "minimum": 0} for key in ("pressurePa", "airDensityKgM3", "ambientFriction")},
        }},
        "physicalLaws": {"type": "object", "additionalProperties": False, "properties": {
            **{key: {"type": "boolean"} for key in ("nBodyGravity", "enableBodyCollisions", "enableRotationalDynamics")},
            "gravitationalConstant": {"type": "number", "exclusiveMinimum": 0},
        }},
        "upsert": {"type": "object", "additionalProperties": False, "properties": {
            group: {"type": "array", "maxItems": limit, "items": {
                "type": "object", "required": ["id"],
                "properties": {"id": {"type": "string", "pattern": "^[A-Za-z0-9_-]{1,64}$"}},
            }} for group, limit in COLLECTIONS.items()
        }},
        "remove": {"type": "object", "additionalProperties": False, "properties": {
            group: {"type": "array", "maxItems": limit, "uniqueItems": True, "items": {"type": "string"}}
            for group, limit in COLLECTIONS.items()
        }},
        "translateAssemblies": {"type": "array", "maxItems": 32, "items": {
            "type": "object", "additionalProperties": False, "required": ["id", "deltaM"],
            "properties": {"id": {"type": "string"}, "deltaM": {
                "type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "number"},
            }},
        }},
        "setAssemblyPoses": {"type": "array", "maxItems": 32, "items": {
            "type": "object", "additionalProperties": False, "required": ["id", "position", "orientation"],
            "properties": {"id": {"type": "string"}, "position": VECTOR3, "orientation": {
                "type": "array", "minItems": 4, "maxItems": 4, "items": {"type": "number"},
            }},
        }},
        "cropPointClouds": {"type": "array", "maxItems": 4, "items": {
            "type": "object", "additionalProperties": False, "required": ["id", "boundsMin", "boundsMax"],
            "properties": {"id": {"type": "string"}, "boundsMin": VECTOR3, "boundsMax": VECTOR3},
        }},
        "registerPointClouds": {"type": "array", "maxItems": 4, "items": {
            "type": "object", "additionalProperties": False, "required": ["id", "frame", "points"],
            "properties": {
                "id": {"type": "string", "pattern": "^[A-Za-z0-9_-]{1,64}$"},
                "name": {"type": "string", "maxLength": 120},
                "parentId": {"type": "string"},
                "frame": {"type": "object", "required": ["id", "unit", "calibrated", "origin", "rotation"],
                          "properties": {"unit": {"const": "m"}, "calibrated": {"const": True}}},
                "points": {"type": "array", "minItems": 1, "maxItems": 5000, "items": {
                    "type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "number"},
                }},
            },
        }},
        "patterns": {"type": "array", "maxItems": 16, "items": {
            "type": "object", "additionalProperties": False,
            "required": ["idPrefix", "count", "stepM", "prototype"],
            "properties": {
                "idPrefix": {"type": "string", "pattern": "^[A-Za-z0-9_-]{1,56}$"},
                "count": {"type": "integer", "minimum": 1, "maximum": 64},
                "stepM": {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "number"}},
                "prototype": {"type": "object", "required": ["geometry", "pose"]},
            },
        }},
    },
}


def world_digest(world):
    return hashlib.sha256(json.dumps(world, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _positive(value, label, *, allow_zero=False):
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite SI number")
    if value < 0 or (value == 0 and not allow_zero):
        raise ValueError(f"{label} must be {'nonnegative' if allow_zero else 'positive'}")


def _assembly_edits(entities, edit, summary):
    chains = {}
    for key, entity in entities.items():
        chain = {key}
        parent = entity.get("parentId")
        while parent is not None:
            if parent not in entities or parent in chain:
                raise ValueError(f"Invalid hierarchy for {key}: missing parent or cycle")
            chain.add(parent)
            parent = entities[parent].get("parentId")
        chains[key] = chain
    moves = edit.get("translateAssemblies", [])
    for move in moves:
        if move["id"] not in entities:
            raise ValueError("Assembly translation references an unknown entity")
        for key, entity in entities.items():
            if move["id"] in chains[key]:
                if entity.get("locked") or entity["pose"].get("frameId", "world") != "world":
                    raise ValueError("Cannot translate a locked or unregistered assembly member")
                pose = entity["pose"]
                pose["position"] = [p+d for p,d in zip(pose["position"], move["deltaM"], strict=True)]
                summary["translated"] += 1
    placed = set()
    for move in edit.get("setAssemblyPoses", []):
        root = entities.get(move["id"])
        if root is None:
            raise ValueError("Assembly transform references an unknown entity")
        members = [key for key, chain in chains.items() if root["id"] in chain]
        if placed.intersection(members):
            raise ValueError("Assembly transforms cannot address overlapping groups")
        placed.update(members)
        origin = np.asarray(root["pose"]["position"])
        target = _rotation(move["orientation"])
        delta = target * _rotation(root["pose"]["orientation"]).inv()
        for key in members:
            entity = entities[key]
            pose = entity["pose"]
            geom = entity["geometry"]
            if (entity.get("locked") or pose.get("frameId", "world") != "world" or geom["type"] == "plane"
                or (geom["type"] == "pointCloud" and geom.get("vertexFrame") != "entity")):
                raise ValueError("Assembly contains a locked, unregistered or immovable construction member")
            xyz = delta.apply(np.asarray(pose["position"])-origin) + move["position"]
            x, y, z, w = (delta * _rotation(pose["orientation"])).as_quat()
            pose.update(position=xyz.tolist(), orientation=[float(w), float(x), float(y), float(z)])
            summary["transformed"] += 1


def _rotation(quaternion):
    values = np.asarray(quaternion, dtype=float)
    norm = float(np.linalg.norm(values))
    if values.shape != (4,) or not 1e-9 <= norm <= 1e9:
        raise ValueError("Provide a finite nonzero quaternion as [w,x,y,z]")
    return Rotation.from_quat(values[[1, 2, 3, 0]]/norm)


def _crop_clouds(draft, entities, crops, summary):
    seen = set()
    for crop in crops:
        key = crop["id"]
        entity = entities.get(key)
        if not entity or entity.get("locked") or key in seen:
            raise ValueError("Choose a distinct unlocked registered point cloud")
        seen.add(key)
        geom = entity["geometry"]
        source = (entity.get("provenance") or {}).get("sourceDigest")
        if (geom.get("type") != "pointCloud" or geom.get("vertexFrame") != "entity" or not source or
            not any(item.get("entityId") == key and item.get("sourceDigest") == source for item in draft["evidence"])):
            raise ValueError("Cropping requires original registered source evidence")
        lower, upper = np.asarray(crop["boundsMin"]), np.asarray(crop["boundsMax"])
        if np.any(upper <= lower):
            raise ValueError("Crop upper bounds must exceed lower bounds along every axis")
        points = np.asarray(geom["vertices"])
        kept = points[np.all((points >= lower) & (points <= upper), axis=1)]
        if len(kept) < 3:
            raise ValueError("The crop must retain at least three samples")
        low, high = kept.min(axis=0), kept.max(axis=0)
        geom.update(vertices=kept.tolist(), boundingBox={"min": low.tolist(), "max": high.tolist(), "size": (high-low).tolist()})
        entity["provenance"]["crop"] = {"boundsMin": lower.tolist(), "boundsMax": upper.tolist(),
                                        "retainedSamples": len(kept), "priorSamples": len(points)}
        summary["cropped"] += 1


def _patch_entity(previous, patch):
    if previous.get("locked") and (set(patch) != {"id", "locked"} or patch["locked"] is not False):
        raise ValueError(f"Entity {patch['id']} is locked")
    result = {**previous, **patch}
    for key in ("geometry", "pose", "material", "dynamics"):
        if key in patch:
            if not isinstance(patch[key], dict):
                raise ValueError(f"{patch['id']}.{key} must be an object")
            source = previous.get(key, {})
            if key == "geometry" and "type" in patch[key] and patch[key]["type"] != source.get("type"):
                source = {}
            if key == "material" and "preset" in patch[key] and patch[key]["preset"] != source.get("preset"):
                source = {}
            result[key] = {**source, **patch[key]}
    if "geometry" in patch or not previous:
        validate_shape(result.get("geometry", {}))
        if result["geometry"].get("type")=="plane" and result.get("isStatic") is not True:
            raise ValueError("A collision plane must be fixed")
    if "pose" in patch or not previous:
        pose = result.get("pose", {})
        if pose.get("frameId", "world") != "world":
            raise ValueError("Composition requires world-frame poses; register evidence before editing its pose")
        if pose.get("scale", [1, 1, 1]) != [1, 1, 1]:
            raise ValueError("Set physical size through geometry dimensions rather than visual scale")
        if not previous and "position" not in pose:
            raise ValueError("A new entity requires its world-frame position in meters")
    if result.get("isStatic") is not True:
        dynamics = result.setdefault("dynamics", {})
        mass = dynamics.get("mass")
        inferred = isinstance(mass, dict) and (mass.get("provenance") or {}).get("method") == "nominal preset density × solid primitive volume"
        if (not previous and "mass" not in dynamics) or (
            inferred and ("geometry" in patch or "material" in patch) and "mass" not in patch.get("dynamics", {})
        ):
            dynamics = result["dynamics"] = dynamics.copy()
            material = result.get("material", {})
            density = material.get("density",MATERIAL_LIBRARY.get(material.get("preset"),{}).get("density"))
            if isinstance(density,dict):
                if density.get("unit")!="kg/m^3":
                    raise ValueError("Specify material density in kg/m^3")
                density=density.get("value")
            volume = compute_geometry_metrics(result["geometry"], None)["volumeM3"]
            if density is None or volume is None:
                raise ValueError("Provide a mass or select a known material preset for a movable body")
            _positive(density,"material density")
            dynamics["mass"] = make_quantity(density * volume, "kg", "inferred",
                                             provenance={"method": "nominal preset density × solid primitive volume",
                                                         "densitySource": "material state" if "density" in material else "nominal preset"})
        if not previous or "mass" in patch.get("dynamics", {}):
            mass = dynamics.get("mass")
            if isinstance(mass, dict) and (mass.get("schema") != "rdbg.quantity.v1" or mass.get("unit") != "kg"):
                raise ValueError("Mass quantities must declare the quantity schema and kg")
            _positive(mass.get("value") if isinstance(mass, dict) else mass, "mass")
    if "geometry" in patch or "material" in patch or "mass" in patch.get("dynamics", {}):
        dynamics = result.get("dynamics", {}).copy()
        if "inertiaDiagonalKgM2" not in patch.get("dynamics", {}):
            dynamics.pop("inertiaDiagonalKgM2", None)
        result["dynamics"] = dynamics
    return result


def prepare_composition(world, edit):
    json.dumps(edit, allow_nan=False)
    jsonschema.validate(edit, EDIT_SCHEMA)
    if world["coordinateFrame"]["unit"] != "m" or world["coordinateFrame"]["kind"] != "world":
        raise ValueError("Composition requires a metric world coordinate frame")
    if edit.get("patterns"):
        edit = copy.deepcopy(edit)
        updates = edit.setdefault("upsert", {}).setdefault("entities", [])
        for pattern in edit["patterns"]:
            prototype = pattern["prototype"]
            origin = prototype["pose"].get("position", [])
            if len(origin) != 3:
                raise ValueError("Pattern prototype requires a three-dimensional world position")
            for index in range(pattern["count"]):
                entity = copy.deepcopy(prototype)
                entity["id"] = f"{pattern['idPrefix']}_{index+1}"
                entity["pose"]["position"] = [p + index*d for p, d in zip(origin, pattern["stepM"])]
                updates.append(entity)
        jsonschema.validate(edit, EDIT_SCHEMA)
    draft = copy.deepcopy(world)
    summary = Counter()
    revised_constraints = set()
    for group, limit in COLLECTIONS.items():
        old = draft[group]
        entries = {item.get("id"): item for item in old if item.get("id")}
        anonymous = [item for item in old if not item.get("id")]
        if len(entries) + len(anonymous) != len(old):
            raise ValueError(f"Existing {group} contains duplicate IDs")
        updates = edit.get("upsert", {}).get(group, [])
        removals = set(edit.get("remove", {}).get(group, []))
        ids = [item["id"] for item in updates]
        if len(set(ids)) != len(ids) or removals.intersection(ids):
            raise ValueError(f"Conflicting edits in {group}")
        for key in removals:
            if key not in entries:
                raise ValueError(f"Unknown {group} ID: {key}")
            if group == "entities" and entries[key].get("locked"):
                raise ValueError(f"Entity {key} is locked")
            entries.pop(key)
            summary["removed"] += 1
        for item in updates:
            key = item["id"]
            previous = entries.get(key, {})
            if group=="experiments" and "params" in item and previous and item.get("model",previous.get("model"))==previous.get("model"):
                if isinstance(item["params"],dict) and isinstance(previous.get("params"),dict):
                    item={**item,"params":{**previous["params"],**item["params"]}}
            entries[key] = _patch_entity(previous, item) if group == "entities" else {**previous, **item}
            summary["updated" if previous else "added"] += 1
        if group == "constraints":
            revised_constraints.update(ids)
        draft[group] = [*entries.values(), *anonymous]
        if len(draft[group]) > limit:
            raise ValueError(f"{group} exceeds limit of {limit}")

    entities = {entity["id"]: entity for entity in draft["entities"]}
    for cloud in edit.get("registerPointClouds", []):
        key, frame, points = cloud["id"], cloud["frame"], cloud["points"]
        if key in entities:
            raise ValueError(f"Point cloud ID {key} is already in use")
        if len(entities) >= COLLECTIONS["entities"] or len(draft["evidence"]) >= 64:
            raise ValueError("World entity or registered evidence budget exceeded")
        placed = transform_points_3d(points, frame, draft["coordinateFrame"])["points"]
        centroid = [sum(axis) / len(placed) for axis in zip(*placed)]
        local = [[v - c for v, c in zip(point, centroid)] for point in placed]
        axes = list(zip(*local))
        mins, maxs = [min(axis) for axis in axes], [max(axis) for axis in axes]
        digest = world_digest({"frame": frame, "points": points})
        entity = {"id": key, "name": cloud.get("name", key), "parentId": cloud.get("parentId"),
                  "kind": "reconstructed", "isStatic": True, "epistemic": "inferred",
                  "pose": {"position": centroid},
                  "geometry": {"type": "pointCloud", "vertices": local, "vertexFrame": "entity",
                               "boundingBox": {"min": mins, "max": maxs,
                                               "size": [b - a for a, b in zip(mins, maxs)]}},
                  "dynamics": {"mass": None},
                  "provenance": {"source": "user-supplied calibrated points", "sourceDigest": digest}}
        draft["evidence"].append({"entityId": key, "sourceDigest": digest, "frame": frame, "points": points})
        draft["entities"].append(entity)
        entities[key] = entity
        summary["registered"] += 1
    # Normalize newly authored poses before applying group operations to a common representation.
    if edit.get("setAssemblyPoses"):
        for entity in entities.values():
            pose = entity.setdefault("pose", {})
            pose.setdefault("position", [0, 0, 0])
            pose.setdefault("orientation", [1, 0, 0, 0])
    _assembly_edits(entities, edit, summary)
    _crop_clouds(draft, entities, edit.get("cropPointClouds", []), summary)
    for link in draft["constraints"]:
        a, b = link.get("bodyA"), link.get("bodyB")
        if a == b or a not in entities or b not in entities:
            raise ValueError(f"Constraint {link.get('id')} requires two distinct existing bodies")
        if link.get("id") in revised_constraints:
            kind = link.get("type")
            if kind == "distance":
                _positive(link.get("length"), "distance length")
            elif kind == "spring":
                _positive(link.get("stiffness"), "spring stiffness")
                _positive(link.get("restLength"), "spring rest length", allow_zero=True)
                _positive(link.get("damping", 0), "spring damping", allow_zero=True)
            elif kind == "gearMesh":
                ga, gb = entities[a]["geometry"], entities[b]["geometry"]
                if ga["type"] != "spurGear" or gb["type"] != "spurGear":
                    raise ValueError("Gear mesh requires two spur gear components")
                if not math.isclose(ga["moduleM"], gb["moduleM"], rel_tol=1e-9):
                    raise ValueError("Meshing gears must have a shared module")
            elif kind == "shaft":
                pass
            else:
                raise ValueError("Supported relationships are distance, spring, gearMesh and shaft")
    for instrument in draft["instruments"]:
        target = instrument.get("targetEntityId")
        if target and target not in entities and instrument.get("type") != "ammeter":
            raise ValueError(f"Instrument {instrument.get('id')} has a missing target")
        if instrument.get("secondEntityId") and instrument["secondEntityId"] not in entities:
            raise ValueError(f"Instrument {instrument.get('id')} has a missing second target")
        for key in ("resolution", "uncertainty"):
            if key in instrument:
                _positive(instrument[key], f"Instrument {key}", allow_zero=True)
        if instrument.get("circuitId"):
            selected_circuit = next((item for item in draft["circuits"] if item["id"]==instrument["circuitId"]), None)
            if not selected_circuit:
                raise ValueError(f"Instrument {instrument.get('id')} has a missing circuit")
            if instrument.get("type") == "voltmeter":
                nodes = {str(part.get(key)) for part in selected_circuit["components"] for key in ("n1", "n2")}
                if any(instrument.get(key, "0") not in nodes for key in ("targetNode", "referenceNode")):
                    raise ValueError(f"Instrument {instrument.get('id')} has a missing terminal")
    for circuit in edit.get("upsert", {}).get("circuits", []):
        current = next(c for c in draft["circuits"] if c["id"] == circuit["id"])
        validate_devices(current.get("components", []), entities)
    for circuit in draft["circuits"]:
        if any(part.get("entityId") and part["entityId"] not in entities for part in circuit["components"]):
            raise ValueError(f"Circuit {circuit['id']} has a missing device mount")
    for optic in edit.get("upsert", {}).get("opticalElements", []):
        current = next(e for e in draft["opticalElements"] if e["id"] == optic["id"])
        kind = current.get("type")
        if kind not in {"source", "thin_lens", "screen"}:
            raise ValueError("The paraxial optical bench supports sources, thin lenses and screens")
        for field in ("x", *({"thin_lens": ("focalLengthM",), "source": (), "screen": ()}[kind])):
            if not isinstance(current.get(field), (float, int)) or isinstance(current[field], bool):
                raise ValueError(f"Optical element {optic['id']} requires numeric {field} in meters")
        if kind == "thin_lens" and current["focalLengthM"] == 0:
            raise ValueError("Thin-lens focal length must be nonzero")
    for field in ("name", "description"):
        if field in edit:
            draft[field] = edit[field]
    for field in ("environment", "physicalLaws"):
        if field in edit:
            draft[field].update(edit[field])
    if "gravitationalConstant" in edit.get("physicalLaws", {}) and edit["physicalLaws"]["gravitationalConstant"] != 6.67430e-11:
        draft["physicalLaws"]["mode"] = "hypothetical"
    draft["temporalStates"] = []
    normalized = normalize_world(draft)
    world_optical_elements(normalized)
    for view in edit.get("upsert", {}).get("visualizations", []):
        compute_view(next(item for item in normalized["visualizations"] if item["id"]==view["id"]))
    for experiment in normalized["experiments"]:
        experiment_call(normalized, experiment)
    json.dumps(normalized, allow_nan=False)
    return normalized, dict(summary)


def compose(session: WorldSession, edit):
    world, summary = prepare_composition(session.world, edit)
    selection = {entity["id"] for entity in world["entities"]}
    previous = session.selected_ids
    session.replace_world(world, "world.compose")
    session.selected_ids = [key for key in previous if key in selection]
    return {"world": session.world, "changes": summary}


def experiment_call(world, experiment):
    """Resolve model inputs against the current world rather than a copied scene."""
    model = experiment.get("model")
    params = copy.deepcopy(experiment.get("params", {}))
    if not isinstance(params, dict):
        raise ValueError("Experiment params must be an object")
    if model == "mechanics":
        return "sim.mechanics", params
    if model == "solidContact":
        return "sim.solidContact", params
    if model == "rotaryDrive":
        drive_inputs(world, experiment)
        return "sim.rotaryDrive", {"experiment": experiment}
    if model == "serialArm":
        arm_inputs(world, experiment)
        return "sim.serialArm", {"experiment": experiment}
    if model == "opticalBench":
        elements = world_optical_elements(world)
        if not elements:
            raise ValueError("An optical experiment requires optical elements")
        ids = params.get("elementIds")
        if ids is not None:
            known = {item["id"]:item for item in elements}
            if (not isinstance(ids, list) or not ids or len(ids)>64 or any(
                not isinstance(key, str) or key not in known for key in ids
            ) or len(set(ids))!=len(ids)):
                raise ValueError("An optical experiment requires distinct, existing element IDs")
            elements = [known[key] for key in ids]
        if not any(item["type"]=="source" for item in elements):
            raise ValueError("An optical experiment requires a light source")
        return "sim.opticalBench", {"elements": elements, "rayFanAnglesDeg": params.get("rayFanAnglesDeg")}
    if model == "circuitDC":
        circuit = next((c for c in world["circuits"] if c.get("id") == experiment.get("circuitId")), None)
        if not circuit:
            raise ValueError("Circuit experiment references a missing circuit")
        return "sim.circuitDC", {"components": circuit["components"]}
    if model == "visualization":
        view = next((item for item in world["visualizations"] if item["id"]==experiment.get("viewId")),None)
        if view is None:
            raise ValueError("The experiment references a missing scientific view")
        return "math.visualize", {"id":view["id"]}
    if model in {"fluidStatics","idealGas"}:
        return "sim."+model,resolve_environmental_model(world,model,params)
    if model == "circuitHeating":
        heating_inputs(world,experiment)
        return "sim.circuitHeating", {"experiment":experiment}
    if model == "thermalLumped":
        entity = next((e for e in world["entities"] if e["id"] == experiment.get("entityId")), None)
        if not entity:
            raise ValueError("Thermal experiment references a missing entity")
        for key in ("initialTempK", "convectionH"):
            _positive(params.get(key), key, allow_zero=key == "convectionH")
        params.update(massKg=entity["dynamics"]["mass"]["value"],
                      specificHeat=entity["material"]["specificHeat"]["value"],
                      areaM2=entity["geometry"]["surfaceAreaM2"],
                      ambientTempK=world["environment"]["temperatureK"]["value"])
        for key in ("massKg", "specificHeat", "areaM2", "ambientTempK"):
            _positive(params[key], key)
        return "sim.thermalLumped", params
    raise ValueError(f"Unsupported experiment model: {model}")
