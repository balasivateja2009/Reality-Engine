"""Deterministic 3D Rigid-Body & Multi-Physics Mechanics Solver.
Supports:
- RK4 translational & rotational dynamics (principal inertia tensor, torques, angular momentum, quaternion integration)
- Elastic/inelastic sphere-to-sphere body collisions & plane contacts
- Optional N-body Newtonian gravitation (solar systems / planetary models)
- Multi-region spatial environmental overrides (vacuum chambers, fluid tanks with Archimedes buoyancy & viscous drag)
- Safe AST-validated custom user-defined force laws (distinguishing established vs hypothetical physics)
- Synchronized experiment branch comparison
"""
from __future__ import annotations
import math
from typing import Any, Dict, List, Optional
import numpy as np
import sympy as sp
from ..equations import parse_safe_expression
from ..world import normalize_world


def _quat_mul(q1: np.ndarray, q2: np.ndarray) -> np.ndarray:
    w1, x1, y1, z1 = q1
    w2, x2, y2, z2 = q2
    return np.array([
        w1*w2 - x1*x2 - y1*y2 - z1*z2,
        w1*x2 + x1*w2 + y1*z2 - z1*y2,
        w1*y2 - x1*z2 + y1*w2 + z1*x2,
        w1*z2 + x1*y2 - y1*x2 + z1*w2,
    ], dtype=float)


def _integrate_quat(q: np.ndarray, omega: np.ndarray, dt: float) -> np.ndarray:
    dq = 0.5 * _quat_mul(q, np.array([0.0, omega[0], omega[1], omega[2]]))
    q_next = q + dt * dq
    n = float(np.linalg.norm(q_next))
    return q_next / n if n > 1e-12 else np.array([1.0, 0.0, 0.0, 0.0])


def _compile_custom_forces(expr_specs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    allowed = ["t", "x", "y", "z", "vx", "vy", "vz", "m", "r"]
    sym_args = [sp.Symbol(k, real=True) for k in allowed]
    compiled = []
    for spec in expr_specs:
        fx = sp.lambdify(sym_args, parse_safe_expression(str(spec.get("fx", "0")), allowed), modules="numpy")
        fy = sp.lambdify(sym_args, parse_safe_expression(str(spec.get("fy", "0")), allowed), modules="numpy")
        fz = sp.lambdify(sym_args, parse_safe_expression(str(spec.get("fz", "0")), allowed), modules="numpy")
        compiled.append({"name": spec.get("name", "Custom Force"), "targetId": spec.get("targetId"), "fx": fx, "fy": fy, "fz": fz})
    return compiled


def _region_at(pos: np.ndarray, regions: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    for reg in regions:
        lo, hi = reg["boundsMin"], reg["boundsMax"]
        if lo[0] <= pos[0] <= hi[0] and lo[1] <= pos[1] <= hi[1] and lo[2] <= pos[2] <= hi[2]:
            return reg
    return None


def simulate_mechanics(
    world_spec: Dict[str, Any],
    duration_seconds: float = 5.0,
    step_seconds: float = 0.01,
    max_samples: int = 250,
) -> Dict[str, Any]:
    world = normalize_world(world_spec)
    duration, dt = float(duration_seconds), float(step_seconds)
    if duration <= 0 or dt <= 0:
        raise ValueError("duration_seconds and step_seconds must be positive")
    steps = int(math.ceil(duration / dt))
    if steps > 10000:
        raise ValueError("Simulation exceeds 10,000 step budget; increase step_seconds or shorten duration")
    stride = max(1, int(math.ceil(steps / max(2, min(1000, int(max_samples))))))

    env = world["environment"]
    laws = world["physicalLaws"]
    regions = world["regions"]
    g_default = np.asarray(env["gravity"], dtype=float)
    air_rho_default = float(env["airDensityKgM3"]["value"] or 0.0)
    wind_default = np.asarray(env.get("windVelocityMS", [0.0, 0.0, 0.0]), dtype=float)
    E_default = np.asarray(env["electricField"], dtype=float) if env.get("electricField") else np.zeros(3)
    B_default = np.asarray(env["magneticField"], dtype=float) if env.get("magneticField") else np.zeros(3)
    nbody = bool(laws.get("nBodyGravity", False))
    G_const = float(laws.get("gravitationalConstant", 6.67430e-11))
    do_collisions = bool(laws.get("enableBodyCollisions", True))
    do_rotation = bool(laws.get("enableRotationalDynamics", True))
    custom_forces = _compile_custom_forces(laws.get("customForceExpressions") or [])

    bodies, planes = [], []
    for e in world["entities"]:
        geom = e["geometry"]
        restoration=e["dynamics"].get("restitutionOverride",e["material"]["restitution"]["value"])
        restoration=.8 if restoration is None else restoration
        if geom.get("type") == "plane":
            n = np.asarray(geom.get("normal", [0.0, 1.0, 0.0]), dtype=float)
            if e.get("collisionEnabled",True):
                planes.append({"normal": n / max(1e-12, float(np.linalg.norm(n))), "offset": float(geom.get("offset", 0.0)), "restitution": restoration, "friction": float(e["material"]["friction"]["value"] or 0.15)})
            continue
        is_static = bool(e["isStatic"])
        mass = float("inf") if is_static else float(e["dynamics"]["mass"]["value"] or 1.0)
        radius = float(geom.get("radius", 0.15)) if geom.get("type") == "sphere" else float((geom.get("size", [0.3, 0.3, 0.3])[1]) * 0.5)
        if geom.get("type") == "tube":
            radius = math.hypot(geom["outerRadius"], geom["height"]/2)
        vol = float(geom.get("volumeM3") or ((4.0 / 3.0) * math.pi * radius ** 3))
        inertia = np.asarray(e["dynamics"].get("inertiaDiagonalKgM2", [0.01, 0.01, 0.01]), dtype=float)
        inertia = np.maximum(inertia, 1e-6)
        bodies.append({
            "id": e["id"], "is_static": is_static, "mass": mass, "inertia": inertia, "volume": vol,
            "pos": np.asarray(e["pose"]["position"], dtype=float),
            "quat": np.asarray(e["pose"]["orientation"], dtype=float),
            "vel": np.asarray(e["dynamics"]["velocity"], dtype=float),
            "omega": np.asarray(e["dynamics"]["angularVelocity"], dtype=float),
            "applied_force": np.asarray(e["dynamics"]["appliedForce"], dtype=float),
            "applied_torque": np.asarray(e["dynamics"]["appliedTorque"], dtype=float),
            "drag1": float(e["dynamics"]["linearDrag"]["value"] or 0.0),
            "drag2": float(e["dynamics"]["quadraticDrag"]["value"] or 0.0),
            "dragArea":e["dynamics"].get("dragCoefficient",0)*e["dynamics"].get("referenceAreaM2",0),
            "ang_damp": float(e["dynamics"]["angularDamping"]["value"] or 0.0),
            "charge": float(e["dynamics"]["charge"]["value"] or 0.0),
            "restitution": restoration,
            "radius": radius,
        })

    id_to_idx = {b["id"]: i for i, b in enumerate(bodies)}
    springs = [c for c in world["constraints"] if c.get("type") == "spring"]
    rods = [c for c in world["constraints"] if c.get("type") == "distance"]
    constrained_pairs = set()
    for c in springs + rods:
        ia, ib = id_to_idx.get(c.get("bodyA")), id_to_idx.get(c.get("bodyB"))
        if ia is not None and ib is not None:
            constrained_pairs.add((min(ia, ib), max(ia, ib)))

    nb = len(bodies)
    pos = np.array([b["pos"] for b in bodies], dtype=float) if nb else np.zeros((0, 3))
    vel = np.array([b["vel"] for b in bodies], dtype=float) if nb else np.zeros((0, 3))
    quat = np.array([b["quat"] for b in bodies], dtype=float) if nb else np.zeros((0, 4))
    omega = np.array([b["omega"] for b in bodies], dtype=float) if nb else np.zeros((0, 3))

    def compute_acc(t_now: float, P: np.ndarray, V: np.ndarray) -> np.ndarray:
        acc = np.zeros_like(P)
        for i, b in enumerate(bodies):
            if b["is_static"]:
                continue
            reg = _region_at(P[i], regions)
            g_loc = np.asarray(reg["gravity"], dtype=float) if (reg and reg.get("gravity") is not None) else g_default
            rho_loc = float(reg["fluidDensityKgM3"]) if (reg and reg.get("fluidDensityKgM3") is not None) else air_rho_default
            wind_loc = np.asarray(reg["windVelocityMS"], dtype=float) if (reg and reg.get("windVelocityMS") is not None) else wind_default
            E_loc = np.asarray(reg["electricField"], dtype=float) if (reg and reg.get("electricField") is not None) else E_default
            B_loc = np.asarray(reg["magneticField"], dtype=float) if (reg and reg.get("magneticField") is not None) else B_default

            v_rel = V[i] - wind_loc
            speed = float(np.linalg.norm(v_rel))
            # Drag (explicit linear/quadratic + region fluid drag if inside fluid tank)
            f_drag = -(b["drag1"]+(b["drag2"]+.5*rho_loc*b["dragArea"])*speed)*v_rel
            # Archimedes buoyancy in dense fluid regions
            f_buoy = -rho_loc * b["volume"] * g_loc if (reg and reg.get("fluidDensityKgM3") is not None and reg["fluidDensityKgM3"] > 0) else np.zeros(3)
            # Lorentz EM force
            f_em = b["charge"] * (E_loc + np.cross(V[i], B_loc)) if b["charge"] != 0.0 else np.zeros(3)
            # Custom AST force laws
            f_custom = np.zeros(3)
            if custom_forces:
                r_mag = float(np.linalg.norm(P[i]))
                for cf in custom_forces:
                    if cf["targetId"] and cf["targetId"] != b["id"]:
                        continue
                    args = (t_now, P[i][0], P[i][1], P[i][2], V[i][0], V[i][1], V[i][2], b["mass"], r_mag)
                    f_custom += np.array([float(cf["fx"](*args)), float(cf["fy"](*args)), float(cf["fz"](*args))])

            acc[i] = g_loc + (b["applied_force"] + f_drag + f_buoy + f_em + f_custom) / b["mass"]

        # Optional N-body Newtonian gravity (softened for numerical stability)
        if nbody and nb >= 2:
            for i in range(nb):
                for j in range(i + 1, nb):
                    d = P[j] - P[i]
                    r2 = float(np.dot(d, d)) + 1e-6
                    inv_r3 = 1.0 / (r2 * math.sqrt(r2))
                    if not bodies[i]["is_static"] and math.isfinite(bodies[j]["mass"]):
                        acc[i] += G_const * bodies[j]["mass"] * d * inv_r3
                    if not bodies[j]["is_static"] and math.isfinite(bodies[i]["mass"]):
                        acc[j] -= G_const * bodies[i]["mass"] * d * inv_r3

        # Springs
        for s in springs:
            ia, ib = id_to_idx.get(s.get("bodyA")), id_to_idx.get(s.get("bodyB"))
            if ia is None or ib is None:
                continue
            d = P[ib] - P[ia]
            dist = float(np.linalg.norm(d))
            dir_v = d / dist if dist > 1e-12 else np.array([1.0, 0.0, 0.0])
            f_vec = (-float(s.get("stiffness", 10.0)) * (dist - float(s.get("restLength", 0.0))) - float(s.get("damping", 0.0)) * float(np.dot(V[ib] - V[ia], dir_v))) * dir_v
            if not bodies[ib]["is_static"]: acc[ib] += f_vec / bodies[ib]["mass"]
            if not bodies[ia]["is_static"]: acc[ia] -= f_vec / bodies[ia]["mass"]

        # Rigid distance constraints (Lagrange multiplier)
        for rod in rods:
            ia, ib = id_to_idx.get(rod.get("bodyA")), id_to_idx.get(rod.get("bodyB"))
            if ia is None or ib is None or bodies[ib]["is_static"]:
                continue
            r = P[ib] - P[ia]
            r2 = float(np.dot(r, r))
            if r2 < 1e-12:
                continue
            lam = -(float(np.dot(acc[ib] - acc[ia], r)) + float(np.dot(V[ib] - V[ia], V[ib] - V[ia]))) / r2
            acc[ib] += lam * r
        return acc

    def energy_and_momentum(P: np.ndarray, V: np.ndarray, W: np.ndarray) -> Dict[str, Any]:
        ke_trans, ke_rot, pe = 0.0, 0.0, 0.0
        lin_p = np.zeros(3)
        ang_l = np.zeros(3)
        for i, b in enumerate(bodies):
            if b["is_static"]:
                continue
            ke_trans += 0.5 * b["mass"] * float(np.dot(V[i], V[i]))
            ke_rot += 0.5 * float(np.dot(b["inertia"] * W[i], W[i]))
            pe -= b["mass"] * float(np.dot(g_default, P[i]))
            lin_p += b["mass"] * V[i]
            ang_l += np.cross(P[i], b["mass"] * V[i]) + b["inertia"] * W[i]
        if nbody and nb >= 2:
            for i in range(nb):
                for j in range(i + 1, nb):
                    if math.isfinite(bodies[i]["mass"]) and math.isfinite(bodies[j]["mass"]):
                        pe -= G_const * bodies[i]["mass"] * bodies[j]["mass"] / math.sqrt(float(np.dot(P[j] - P[i], P[j] - P[i])) + 1e-6)
        for s in springs:
            ia, ib = id_to_idx.get(s.get("bodyA")), id_to_idx.get(s.get("bodyB"))
            if ia is not None and ib is not None:
                pe += 0.5 * float(s.get("stiffness", 10.0)) * (float(np.linalg.norm(P[ib] - P[ia])) - float(s.get("restLength", 0.0))) ** 2
        return {"kinetic": ke_trans + ke_rot, "kineticTranslational": ke_trans, "kineticRotational": ke_rot, "potential": pe, "total": ke_trans + ke_rot + pe, "linearMomentum": lin_p.tolist(), "angularMomentum": ang_l.tolist()}

    e0 = energy_and_momentum(pos, vel, omega)
    min_e, max_e, contacts, body_collisions = e0["total"], e0["total"], 0, 0
    acc0 = compute_acc(0.0, pos, vel) if nb else np.zeros((0, 3))

    def pack_state(t_val: float, en: Dict[str, Any], acc_cur: np.ndarray) -> Dict[str, Any]:
        return {
            "t": t_val,
            "energy": en,
            "entities": [
                {
                    "id": b["id"],
                    "position": pos[i].tolist(),
                    "orientation": quat[i].tolist(),
                    "velocity": vel[i].tolist(),
                    "angularVelocity": omega[i].tolist(),
                    "acceleration": acc_cur[i].tolist(),
                    "force": (b["mass"] * acc_cur[i]).tolist() if not b["is_static"] else [0.0, 0.0, 0.0],
                }
                for i, b in enumerate(bodies)
            ],
        }

    states = [pack_state(0.0, e0, acc0)]

    for step in range(1, steps + 1):
        t_prev = (step - 1) * dt
        t = step * dt
        acc_cur = np.zeros_like(pos)
        if nb:
            a1 = compute_acc(t_prev, pos, vel)
            p2, v2 = pos + 0.5 * dt * vel, vel + 0.5 * dt * a1
            a2 = compute_acc(t_prev + 0.5 * dt, p2, v2)
            p3, v3 = pos + 0.5 * dt * v2, vel + 0.5 * dt * a2
            a3 = compute_acc(t_prev + 0.5 * dt, p3, v3)
            p4, v4 = pos + dt * v3, vel + dt * a3
            a4 = compute_acc(t, p4, v4)
            acc_cur = a1

            for i, b in enumerate(bodies):
                if b["is_static"]:
                    continue
                pos[i] += (dt / 6.0) * (vel[i] + 2.0 * v2[i] + 2.0 * v3[i] + v4[i])
                vel[i] += (dt / 6.0) * (a1[i] + 2.0 * a2[i] + 2.0 * a3[i] + a4[i])
                if do_rotation:
                    alpha = (b["applied_torque"] - b["ang_damp"] * omega[i]) / b["inertia"]
                    omega[i] += dt * alpha
                    quat[i] = _integrate_quat(quat[i], omega[i], dt)

            # Rigid distance rod projection
            for rod in rods:
                ia, ib = id_to_idx.get(rod.get("bodyA")), id_to_idx.get(rod.get("bodyB"))
                if ia is None or ib is None or bodies[ib]["is_static"]:
                    continue
                r = pos[ib] - pos[ia]
                dist = float(np.linalg.norm(r))
                if dist > 1e-12:
                    d_hat = r / dist
                    pos[ib] = pos[ia] + d_hat * float(rod.get("length", 1.0))
                    vel[ib] -= float(np.dot(vel[ib], d_hat)) * d_hat

            # Body-to-body sphere collision impulse resolution
            if do_collisions and nb >= 2:
                for i in range(nb):
                    for j in range(i + 1, nb):
                        if (i, j) in constrained_pairs or (bodies[i]["is_static"] and bodies[j]["is_static"]):
                            continue
                        d = pos[j] - pos[i]
                        dist = float(np.linalg.norm(d))
                        min_d = bodies[i]["radius"] + bodies[j]["radius"]
                        if 1e-12 < dist < min_d:
                            n = d / dist
                            overlap = min_d - dist
                            inv_mi = 0.0 if bodies[i]["is_static"] else 1.0 / bodies[i]["mass"]
                            inv_mj = 0.0 if bodies[j]["is_static"] else 1.0 / bodies[j]["mass"]
                            inv_sum = inv_mi + inv_mj
                            if inv_sum <= 0:
                                continue
                            pos[i] -= n * overlap * (inv_mi / inv_sum)
                            pos[j] += n * overlap * (inv_mj / inv_sum)
                            vn = float(np.dot(vel[j] - vel[i], n))
                            if vn < 0.0:
                                e_c = min(bodies[i]["restitution"], bodies[j]["restitution"])
                                j_imp = -(1.0 + e_c) * vn / inv_sum
                                vel[i] -= j_imp * inv_mi * n
                                vel[j] += j_imp * inv_mj * n
                                body_collisions += 1

            # Plane contact resolution
            for i, b in enumerate(bodies):
                if b["is_static"]:
                    continue
                for pl in planes:
                    sd = float(np.dot(pos[i], pl["normal"])) - pl["offset"] - b["radius"]
                    if sd < 0.0:
                        pos[i] -= sd * pl["normal"]
                        vn = float(np.dot(vel[i], pl["normal"]))
                        if vn < 0.0:
                            vel[i] -= (1.0 + min(b["restitution"], pl["restitution"])) * vn * pl["normal"]
                            contacts += 1

        if step % stride == 0 or step == steps:
            en = energy_and_momentum(pos, vel, omega)
            min_e, max_e = min(min_e, en["total"]), max(max_e, en["total"])
            states.append(pack_state(t, en, acc_cur))

    primary = next((b for b in bodies if not b["is_static"]), bodies[0] if bodies else None)
    rows = []
    if primary:
        pid = primary["id"]
        for st in states:
            ent = next(x for x in st["entities"] if x["id"] == pid)
            rows.append([st["t"], *ent["position"], *ent["velocity"]])

    return {
        "worldId": world["id"],
        "physicalLawMode": laws["mode"],
        "method": "RK4 rigid-body translational/rotational solver with collisions, constraints & multi-region fields",
        "stepSeconds": dt,
        "steps": steps,
        "primaryEntityId": primary["id"] if primary else None,
        "columns": ["time_s", "x_m", "y_m", "z_m", "vx_m_s", "vy_m_s", "vz_m_s"],
        "rows": rows,
        "temporalStates": states,
        "diagnostics": {
            "initialEnergyJ": e0["total"],
            "finalEnergyJ": states[-1]["energy"]["total"],
            "maxEnergyDriftJ": max_e - min_e,
            "initialLinearMomentum": e0["linearMomentum"],
            "finalLinearMomentum": states[-1]["energy"]["linearMomentum"],
            "planeContacts": contacts,
            "bodyCollisions": body_collisions,
        },
        "limitations": [
            "Body-to-body collisions use bounding spheres; arbitrary non-convex mesh-mesh contact is not modeled.",
            "Custom force expressions are evaluated explicitly under stated law mode (established vs hypothetical).",
        ],
    }


def compare_experiment_branches(
    base_world: Dict[str, Any],
    duration_seconds: float = 4.0,
    step_seconds: float = 0.01,
    branch_names: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Simulate the base world and selected branches on identical timestamps and compute trajectory differences."""
    w = normalize_world(base_world)
    base_sim = simulate_mechanics(w, duration_seconds=duration_seconds, step_seconds=step_seconds, max_samples=200)
    targets = branch_names if branch_names else list(w["branches"].keys())
    if not targets:
        raise ValueError("No experiment branches exist on this world; create a branch first")

    branch_results = {}
    for bname in targets:
        if bname not in w["branches"]:
            raise KeyError(f"Unknown branch: {bname}")
        bsim = simulate_mechanics(w["branches"][bname]["world"], duration_seconds=duration_seconds, step_seconds=step_seconds, max_samples=200)
        # Compute Euclidean position divergence on primary entity
        b_rows = np.asarray(base_sim["rows"], dtype=float)
        c_rows = np.asarray(bsim["rows"], dtype=float)
        n = min(len(b_rows), len(c_rows))
        diffs = np.linalg.norm(c_rows[:n, 1:4] - b_rows[:n, 1:4], axis=1) if n else np.array([0.0])
        branch_results[bname] = {
            "worldName": w["branches"][bname]["world"]["name"],
            "envPatch": w["branches"][bname]["envPatch"],
            "maxPositionDifferenceMeters": float(np.max(diffs)),
            "finalPositionDifferenceMeters": float(diffs[-1]),
            "finalEnergyDiffJ": float(bsim["diagnostics"]["finalEnergyJ"] - base_sim["diagnostics"]["finalEnergyJ"]),
            "rows": bsim["rows"],
        }

    return {
        "schema": "rdbg.branch-comparison.v1",
        "baseWorldId": w["id"],
        "primaryEntityId": base_sim["primaryEntityId"],
        "baseRows": base_sim["rows"],
        "branches": branch_results,
    }
