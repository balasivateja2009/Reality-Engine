"""Persistent, deterministic research protocols over shared-world evidence."""
from __future__ import annotations

import copy
import hashlib
import json
import uuid
from datetime import datetime, timezone

import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from .studies import _investigate


PROTOCOLS = {"modelInvestigation": ("fit", "validate"), "equipment": ("fuse", "digitize")}


def _stamp():
    return datetime.now(timezone.utc).isoformat()


def _number(value, lower, upper, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not lower <= value <= upper:
        raise ValueError(f"{label} must be a finite number between {lower} and {upper}")
    return float(value)


def registered_cloud_snapshot(world, key):
    if world["coordinateFrame"].get("unit") != "m" or world["coordinateFrame"].get("kind") != "world":
        raise ValueError("Fusion requires a world coordinate frame measured in meters")
    e = next((e for e in world["entities"] if e["id"] == key), None)
    if not e or e["geometry"].get("type") != "pointCloud" or e["pose"].get("frameId") != "world":
        raise ValueError(f"{key} is not a registered world-frame point cloud")
    geometry = e["geometry"]
    if geometry.get("vertexFrame") != "entity":
        raise ValueError(f"{key} needs explicit metric registration before fusion")
    points = np.asarray(geometry.get("vertices"), dtype=float)
    if points.ndim != 2 or points.shape[1] != 3 or not 4 <= len(points) <= 5000 or not np.isfinite(points).all():
        raise ValueError(f"{key} must have 4–5,000 finite metric samples")
    pose = e["pose"]
    w, x, y, z = pose["orientation"]
    placed = Rotation.from_quat([x, y, z, w]).apply(points * pose["scale"]) + pose["position"]
    if not np.isfinite(placed).all() or np.max(np.abs(placed)) > 1e6:
        raise ValueError("Clouds must stay within the metric workspace")
    evidence = e.get("provenance") or {}
    source = evidence.get("sourceDigest")
    if not isinstance(source, str) or not any(
        item.get("entityId") == key and item.get("sourceDigest") == source
        and item.get("frame", {}).get("calibrated") is True and item["frame"].get("unit") == "m"
        for item in world["evidence"] if isinstance(item, dict)
    ):
        raise ValueError(f"{key} needs registered source provenance")
    digest = hashlib.sha256(json.dumps(placed.tolist(), separators=(",", ":")).encode()).hexdigest()
    samples = placed[np.linspace(0, len(placed)-1, min(1600, len(placed)), dtype=int)]
    return {"entityId": key, "sourceDigest": source, "registrationDigest": digest,
            "sourcePointCount": len(placed), "points": samples.tolist()}


def create_workflow(session, body):
    protocol = body.get("protocol")
    if protocol not in PROTOCOLS:
        raise ValueError("Choose a supported research protocol")
    name = body.get("name")
    if not isinstance(name, str) or not name.strip() or len(name) > 100:
        raise ValueError("Enter a workflow name of 1–100 characters")
    if len(session.world["researchProjects"]) >= 16:
        raise ValueError("This world holds at most 16 research workflows")
    if protocol == "modelInvestigation":
        study = next((s for s in session.world["investigations"] if s.get("id") == body.get("studyId")
                      and s.get("operation") == "sensor"), None)
        if not study or not study["result"].get("rows"):
            raise ValueError("Choose a retained sensor study with observations")
        rows = study["result"]["rows"]
        if not 8 <= len(rows) <= 1200:
            raise ValueError("Use a sensor study containing 8–1,200 observations")
        expression, nominal = body.get("expression"), body.get("nominal")
        if not isinstance(expression, str) or not expression.strip() or len(expression) > 300:
            raise ValueError("Enter a candidate expression of up to 300 characters")
        if not isinstance(nominal, dict) or not 1 <= len(nominal) <= 6 or any(
            key in ("x", "t") or not key.isidentifier() for key in nominal
        ):
            raise ValueError("Supply 1–6 nominal parameters apart from the coordinate x")
        for value in nominal.values():
            _number(value, -1e9, 1e9, "Nominal parameter")
        inputs = {"studyId": study["id"], "inputSha256": study["inputSha256"],
                  "subjectId": study.get("subjectId"), "columns": study["result"]["columns"],
                  "pairs": copy.deepcopy(rows), "expression": expression, "nominal": nominal,
                  "tolerance": _number(body.get("tolerance"), 1e-12, 1e6, "Holdout tolerance")}
    else:
        keys = body.get("entityIds")
        if not isinstance(keys, list) or not 2 <= len(keys) <= 4 or any(not isinstance(key, str) for key in keys) or len(set(keys)) != len(keys):
            raise ValueError("Select 2–4 distinct registered clouds")
        clouds = [registered_cloud_snapshot(session.world, key) for key in keys]
        if len({cloud["sourceDigest"] for cloud in clouds}) != len(clouds):
            raise ValueError("Fusion requires distinct source evidence")
        inputs = {"clouds": clouds, "voxelM": _number(body.get("voxelM"), .0001, 1, "Voxel size"),
                  "overlapDistanceM": _number(body.get("overlapDistanceM"), .0001, 1, "Overlap distance")}
    project = {"id": uuid.uuid4().hex, "name": name.strip(), "protocol": protocol,
               "createdAt": _stamp(), "inputs": inputs, "steps": [], "status": "pending"}
    session.world["researchProjects"].append(project)
    return public_workflow(project)


def public_workflow(project):
    raw = project["inputs"]
    inputs = {key: value for key, value in raw.items() if key not in {"pairs", "clouds"}}
    if "clouds" in raw:
        inputs["clouds"] = [{k: v for k, v in item.items() if k != "points"} for item in raw["clouds"]]
    steps = [{**step, "result": {k: v for k, v in step["result"].items() if k != "sampledPoints"}}
             for step in project["steps"]]
    return {**project, "inputs": inputs, "steps": steps,
            "nextStep": PROTOCOLS[project["protocol"]][len(steps)] if len(steps) < 2 else None}


def find_workflow(world, key):
    project = next((p for p in world["researchProjects"] if p.get("id") == key), None)
    if not project:
        raise ValueError("Research workflow is not present in this world")
    return project


def _fuse(data):
    clouds = [np.asarray(c["points"], dtype=float) for c in data["clouds"]]
    distances, adjacent = [], {i: set() for i in range(len(clouds))}
    trees = [cKDTree(cloud) for cloud in clouds]
    for i, a in enumerate(clouds):
        for j in range(i+1, len(clouds)):
            ab = trees[j].query(a)[0]
            ba = trees[i].query(clouds[j])[0]
            threshold = data["overlapDistanceM"]
            overlap = min(float(np.mean(ab <= threshold)), float(np.mean(ba <= threshold)))
            distances.append({"indices": [i, j], "mutualOverlapFraction": overlap,
                              "medianDistanceM": float(np.median(np.r_[ab, ba]))})
            if overlap >= .15:
                adjacent[i].add(j)
                adjacent[j].add(i)
    reached, next_nodes = set(), [0]
    while next_nodes:
        current = next_nodes.pop()
        if current not in reached:
            reached.add(current)
            next_nodes.extend(adjacent[current] - reached)
    if len(reached) != len(clouds):
        raise ValueError("Cloud overlap is insufficient. Check registration and measurement spacing before fusing.")

    def centers(points):
        indexes = np.floor(points / data["voxelM"]).astype(np.int64)
        _, labels, counts = np.unique(indexes, axis=0, return_inverse=True, return_counts=True)
        sums = np.zeros((len(counts), 3))
        np.add.at(sums, labels, points)
        return sums / counts[:, None]

    pooled = centers(np.concatenate([centers(cluster) for cluster in clouds]))
    count = min(2400, len(pooled))
    return {"pairwise": distances, "voxelCount": len(pooled), "boundsMin": pooled.min(axis=0).tolist(),
            "boundsMax": pooled.max(axis=0).tolist(),
            "sampledPoints": pooled[np.linspace(0, len(pooled)-1, count, dtype=int)].tolist(),
            "limitations": ["Fuses registered static evidence with per-source voxel centroid weighting and up to 1,600 samples per scan.",
                            "Overlap is a compatibility check. It does not establish camera alignment or inspect missing surfaces."]}


def _validate(project):
    data = project["inputs"]
    report = project["steps"][0]["result"]
    fit = report["fit"]
    holdout = fit["holdoutRMSE"]
    accepted = fit["converged"] and fit["localJacobianFullRank"] and holdout <= data["tolerance"]
    return {"decision": "meets holdout tolerance" if accepted else "insufficient evidence or poor fit",
            "holdoutRMSE": holdout, "tolerance": data["tolerance"], "unit": data["columns"][1],
            "converged": fit["converged"], "localJacobianFullRank": fit["localJacobianFullRank"],
            "leadingNominalHypothesis": report["leadingHypothesis"],
            "competingHypotheses": report["competitiveHypotheses"],
            "recommendedMeasurement": report["recommendedMeasurement"],
            "limitations": ["The tolerance applies to a held-out subset of the supplied observations. Use separately acquired runs to check generalization.",
                            "Nominal discrepancy rankings are exploratory and cannot establish a unique physical cause."]}


def advance_workflow(session, key, expected_step):
    project = find_workflow(session.world, key)
    phase = public_workflow(project)["nextStep"]
    if phase is None or expected_step != phase:
        raise ValueError("Workflow step changed. Reopen the dossier before advancing.")
    inputs = project["inputs"]
    if phase == "fit":
        result = _investigate(inputs)
    elif phase == "validate":
        result = _validate(project)
    elif phase == "fuse":
        result = _fuse(inputs)
    else:
        cloud = project["steps"][0]["result"]
        lower, upper = np.asarray(cloud["boundsMin"]), np.asarray(cloud["boundsMax"])
        width = upper-lower
        if not np.all(width >= inputs["voxelM"]):
            raise ValueError("The samples do not resolve three dimensions at the selected voxel scale")
        result = {"shape": "axis-aligned bounding box", "sizeM": width.tolist(),
                  "positionM": ((lower+upper)*.5).tolist(),
                  "limitations": ["A bounds proxy is not recovered machinery. Occluded or unmeasured geometry may extend beyond these bounds.",
                                  "Mass, material, internal structure and functionality were not inferred."]}
    json.dumps(result, allow_nan=False)
    project["steps"].append({"name": phase, "time": _stamp(), "result": result})
    project["status"] = "ready" if len(project["steps"]) == 2 else "in progress"
    return {"project": public_workflow(project), "diagnostics": {
        "workflowId": key, "completedStep": phase, "status": project["status"],
    }}


def equipment_edit(world, key):
    project = find_workflow(world, key)
    if project["protocol"] != "equipment" or project["status"] != "ready":
        raise ValueError("Complete fusion and digitization before preparing a scene edit")
    box = project["steps"][-1]["result"]
    identifier = "equipment_" + key[:8]
    if any(e["id"] == identifier for e in world["entities"]):
        raise ValueError("This bounds proxy is already present in the world")
    return {"upsert": {"entities": [{
        "id": identifier, "name": project["name"], "isStatic": True, "kind": "reconstructed", "epistemic": "inferred",
        "pose": {"position": box["positionM"]}, "geometry": {"type": "box", "size": box["sizeM"]},
        "dynamics": {"mass": None}, "provenance": {"workflowId": key, "derivedFrom": [
            {k: v for k, v in cloud.items() if k != "points"} for cloud in project["inputs"]["clouds"]
        ]},
    }]}}, box["limitations"]
