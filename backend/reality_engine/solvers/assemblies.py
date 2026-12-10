"""Explicit reduced-order models for fixed-axis drives and serial joint motion."""
import math
from collections import defaultdict, deque

import numpy as np
from scipy.integrate import solve_ivp
from scipy.spatial.transform import Rotation


def _scalar(value, label, minimum=None):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} requires a finite number")
    if minimum is not None and value < minimum:
        raise ValueError(f"{label} must be at least {minimum}")
    return float(value)


def _times(params):
    duration = _scalar(params.get("durationSeconds", 2), "durationSeconds", .001)
    samples = params.get("samples", 120)
    if duration > 120 or isinstance(samples, bool) or not isinstance(samples, int) or not 2 <= samples <= 400:
        raise ValueError("Use a duration of at most 120 seconds and 2–400 samples")
    return np.linspace(0, duration, samples)


def _rotation(entity):
    w, x, y, z = entity["pose"]["orientation"]
    return Rotation.from_quat([x, y, z, w])


def _pose(entity, rotation, position=None, omega=None):
    x, y, z, w = rotation.as_quat()
    result = {"id": entity["id"], "position": entity["pose"]["position"] if position is None else position.tolist(),
              "orientation": [float(w), float(x), float(y), float(z)]}
    if omega is not None:
        result.update(velocity=[0, 0, 0], angularVelocity=list(omega))
    return result


def drive_inputs(world, experiment):
    params = experiment.get("params", {})
    _times(params)
    ids = params.get("constraintIds")
    if not isinstance(ids, list) or not ids or len(ids) > 48 or len(set(ids)) != len(ids):
        raise ValueError("A rotary drive requires 1–48 distinct relationship IDs")
    entities = {e["id"]: e for e in world["entities"]}
    links = {c["id"]: c for c in world["constraints"]}
    graph = defaultdict(list)
    for key in ids:
        edge = links.get(key, {})
        a, b = edge.get("bodyA"), edge.get("bodyB")
        if a == b or a not in entities or b not in entities or edge.get("type") not in {"gearMesh", "shaft"}:
            raise ValueError(f"Drive relationship {key} must be a gear mesh or shaft between existing bodies")
        ga, gb = entities[a]["geometry"], entities[b]["geometry"]
        delta = np.asarray(entities[b]["pose"]["position"]) - entities[a]["pose"]["position"]
        spacing = float(np.hypot(delta[0], delta[2]))
        ratio = 1.0
        if edge["type"] == "gearMesh":
            if ga["type"] != "spurGear" or gb["type"] != "spurGear":
                raise ValueError(f"Drive relationship {key} requires spur gears")
            module = ga["moduleM"]
            if not math.isclose(module, gb["moduleM"], rel_tol=1e-9):
                raise ValueError(f"Gear mesh {key} requires matching modules")
            pitch_sum = module * (ga["teeth"] + gb["teeth"]) / 2
            if not math.isclose(spacing, pitch_sum, rel_tol=.02, abs_tol=1e-6):
                raise ValueError(f"Gear mesh {key} center spacing must match the pitch radii")
            if abs(delta[1]) >= (ga["widthM"] + gb["widthM"]) / 2:
                raise ValueError(f"Gear mesh {key} has no axial overlap")
            ratio = -ga["teeth"] / gb["teeth"]
        elif spacing > 1e-6:
            raise ValueError(f"Shaft {key} requires coaxial components")
        graph[a].append((b, ratio))
        graph[b].append((a, 1 / ratio))
    motor_id = params.get("inputEntityId")
    if motor_id not in graph:
        raise ValueError("Select a motor input entity on the drive graph")
    factors = {motor_id: 1.0}
    queue = deque([motor_id])
    while queue:
        head = queue.popleft()
        for neighbor, ratio in graph[head]:
            candidate = factors[head] * ratio
            if neighbor in factors:
                if not math.isclose(factors[neighbor], candidate, rel_tol=1e-8):
                    raise ValueError("Drive contains an inconsistent gear ratio loop")
            else:
                factors[neighbor] = candidate
                queue.append(neighbor)
    if len(factors) != len(graph):
        raise ValueError("Drive relationships must form one connected graph")
    if any(e["isStatic"] or not np.allclose(_rotation(e).apply([0, 1, 0]), [0, 1, 0], atol=1e-7)
           for e in (entities[key] for key in factors)):
        raise ValueError("Drive bodies must be movable and aligned with world +Y")
    motor = params.get("motor", {})
    _scalar(motor.get("resistanceOhm"), "resistanceOhm", 1e-8)
    _scalar(motor.get("inductanceH"), "inductanceH", 1e-8)
    _scalar(motor.get("constantSI"), "motor constantSI", 1e-8)
    _scalar(motor.get("voltageV"), "voltageV")
    return params, entities, factors


def simulate_rotary_drive(world, experiment):
    params, entities, factors = drive_inputs(world, experiment)
    inertia = sum(entities[key]["dynamics"]["inertiaDiagonalKgM2"][1] * ratio**2 for key, ratio in factors.items())
    if not math.isfinite(inertia) or inertia <= 1e-12:
        raise ValueError("A rotary drive needs positive reflected inertia")
    motor = params["motor"]
    r, l, k, supply = (float(motor[x]) for x in ("resistanceOhm", "inductanceH", "constantSI", "voltageV"))
    damping = _scalar(params.get("inputDampingNmS", 0), "inputDampingNmS", 0)
    times = _times(params)

    def rate(_, state):
        current, speed, _ = state
        return [(supply - r*current - k*speed)/l, (k*current - damping*speed)/inertia, speed]

    out = solve_ivp(rate, (0, float(times[-1])), [0, 0, 0], method="Radau", t_eval=times,
                    rtol=1e-8, atol=1e-10)
    if not out.success:
        raise ValueError("Rotary drive integration failed: " + out.message)
    frames = []
    for i, t in enumerate(times):
        current, speed, angle = out.y[:, i]
        frames.append({"t": float(t), "currentA": float(current), "inputSpeedRadS": float(speed),
                       "entities": [_pose(entities[key], Rotation.from_rotvec([0, angle*ratio, 0])*_rotation(entities[key]),
                                          omega=[0, float(speed*ratio), 0]) for key, ratio in factors.items()]})
    return {"temporalStates": frames, "ratios": factors,
            "diagnostics": {"reflectedInertiaKgM2": inertia, "finalCurrentA": float(out.y[0, -1]),
                            "finalInputSpeedRadS": float(out.y[1, -1])},
            "limitations": ["Fixed parallel shafts and ideal gear ratios; no contact, tooth stress, backlash or brush dynamics.",
                            "Spur gear inertia uses a solid pitch disk unless an explicit inertia is supplied."]}


def arm_inputs(world, experiment):
    params = experiment.get("params", {})
    _times(params)
    entities = {e["id"]: e for e in world["entities"]}
    chain = params.get("joints")
    if not isinstance(chain, list) or not chain or len(chain) > 16:
        raise ValueError("A serial arm requires 1–16 joints")
    previous = None
    ids = set()
    for joint in chain:
        key = joint.get("entityId")
        if key not in entities or key in ids or (previous is not None and entities[key]["parentId"] != previous):
            raise ValueError("Serial joints must reference unique entities in parent-to-child order")
        ids.add(key)
        for name in ("axis", "pivotM"):
            v = np.asarray(joint.get(name), dtype=float)
            if v.shape != (3,) or not np.all(np.isfinite(v)) or (name == "axis" and np.linalg.norm(v) < 1e-9):
                raise ValueError(f"Joint {key} needs a valid {name} vector")
        _scalar(joint.get("angleRad"), "angleRad")
        previous = key
    return params, entities, chain


def simulate_serial_arm(world, experiment):
    params, entities, chain = arm_inputs(world, experiment)
    times = _times(params)
    frames = []
    for time in times:
        transform, shift = Rotation.identity(), np.zeros(3)
        poses = []
        for joint in chain:
            entity = entities[joint["entityId"]]
            pivot = np.asarray(joint["pivotM"])
            axis = np.asarray(joint["axis"], dtype=float)
            angle = joint["angleRad"] * (time / times[-1])
            turn = Rotation.from_rotvec(axis * (angle / np.linalg.norm(axis)))
            shift = shift + transform.apply(pivot - turn.apply(pivot))
            transform = transform * turn
            poses.append(_pose(entity, transform * _rotation(entity),
                               transform.apply(entity["pose"]["position"]) + shift))
        frames.append({"t": float(time), "entities": poses})
    return {"temporalStates": frames, "diagnostics": {"jointCount": len(chain), "model": "prescribed serial kinematics"},
            "limitations": ["Prescribed angular motion; no dynamics, contact, torque or joint-load prediction."]}
