"""Reality Creation: general natural-language world construction & context-aware incremental editing."""
from __future__ import annotations
import math
import re
from typing import Any, Dict, List, Optional, Tuple
from .world import build_world_template, normalize_world, WorldSession


def _extract(text: str, pattern: str, default: float) -> Tuple[float, bool]:
    m = re.search(pattern, text, re.IGNORECASE)
    if not m:
        return default, False
    try:
        return float(m.group(1)), True
    except ValueError:
        return default, False


def _word_count(low: str) -> int:
    words = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6}
    for k, v in words.items():
        if re.search(rf"\b{k}\b", low):
            return v
    m = re.search(r"\b([2-6])\s+(?:different\s+)?(?:pendulums?|springs?|planets?|masses?|balls?|spheres?|lenses?)\b", low)
    return int(m.group(1)) if m else 1


def create_world_from_prompt(description: str) -> Dict[str, Any]:
    text = str(description or "").strip()
    if not text:
        raise ValueError("Provide a natural-language physical description")
    low = text.lower()

    g_val, _ = _extract(low, r"gravity\s*(?:=|of|is)?\s*([+-]?\d+(?:\.\d+)?)", 9.80665)
    grav_y = 0.0 if re.search(r"\b(zero gravity|microgravity|no gravity|weightless|g\s*=\s*0)\b", low) else (-1.62 if "moon" in low or "lunar" in low else (-3.721 if "mars" in low else -abs(g_val)))
    mass, _ = _extract(low, r"(?:mass|m)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)\s*(?:kg)?", 1.0)
    if mass == 1.0:
        m_pre, ok_pre = _extract(low, r"(\d+(?:\.\d+)?)\s*kg\b", 1.0)
        if ok_pre:
            mass = m_pre
    height, h_exp = _extract(low, r"(?:height|dropped from|elevation|at y\s*=)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)", 5.0)
    speed, s_exp = _extract(low, r"(?:velocity|speed|v0|launched at)\s*(?:=|of|is)?\s*([+-]?\d+(?:\.\d+)?)", 0.0)
    angle_deg, _ = _extract(low, r"(?:angle|at)\s*(?:=|of)?\s*(\d+(?:\.\d+)?)\s*(?:deg|degrees|°)", 45.0)
    stiffness, _ = _extract(low, r"(?:spring constant|stiffness|k)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)", 16.0)
    damping, _ = _extract(low, r"(?:damping|drag|c)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)", 0.0)
    length, _ = _extract(low, r"(?:length|rod|string|L)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)", 1.0)
    restitution, _ = _extract(low, r"(?:restitution|bounce|elasticity)\s*(?:=|of|is)?\s*(0(?:\.\d+)?|1(?:\.0+)?)", 0.8)

    # Solar system / orbital mechanics
    if re.search(r"\b(solar system|orbit|orbital|planets?|planetary)\b", low):
        w = build_world_template("space")
        w["description"] = text
        return w

    # Optical bench laboratory
    if re.search(r"\b(optical bench|laser|lens|lenses|prism|mirror|optics)\b", low):
        w = build_world_template("optical_lab")
        w["description"] = text
        count = _word_count(low)
        if count >= 2:
            w["entities"].append({"id": "lens_2", "name": "Second Convex Lens (f=0.35 m)", "kind": "optical", "isStatic": True, "geometry": {"type": "cylinder", "radius": 0.14, "height": 0.03}, "pose": {"position": [0.35, 1.05, 0.0]}, "material": {"preset": "glass"}})
            w["opticalElements"].insert(-1, {"id": "lens_2", "type": "thin_lens", "x": 0.35, "focalLengthM": 0.35, "apertureRadiusM": 0.14})
        return normalize_world(w)

    # Multi-pendulum or single pendulum laboratory
    if re.search(r"\bpendulums?\b", low):
        n_pend = _word_count(low)
        theta = math.radians(_extract(low, r"(?:angle|released from|theta)\s*(?:=|of)?\s*([+-]?\d+(?:\.\d+)?)\s*(?:deg|degrees|°)", 30.0)[0])
        entities: List[Dict[str, Any]] = [
            {"id": "ground", "name": "Lab Floor", "kind": "surface", "isStatic": True, "geometry": {"type": "plane", "normal": [0, 1, 0], "offset": 0}, "material": {"preset": "concrete"}}
        ]
        constraints: List[Dict[str, Any]] = []
        colors = ["#38BDF8", "#2DD4BF", "#FBBF24", "#A78BFA", "#FB7185", "#34D399"]
        for i in range(n_pend):
            L = length * (1.0 + 0.4 * i) if n_pend > 1 else length
            z_off = (i - 0.5 * (n_pend - 1)) * 0.9
            pid, bid = (f"pivot_{i+1}", f"bob_{i+1}") if n_pend > 1 else ("pivot", "bob")
            piv_y = max(2.5, L + 0.6)
            entities.append({"id": pid, "name": f"Pivot {i+1}", "kind": "surface", "isStatic": True, "geometry": {"type": "sphere", "radius": 0.06}, "pose": {"position": [0.0, piv_y, z_off]}, "material": {"preset": "steel"}})
            entities.append({"id": bid, "name": f"Pendulum Bob {i+1}", "kind": "pendulum", "geometry": {"type": "sphere", "radius": 0.12}, "pose": {"position": [L * math.sin(theta), piv_y - L * math.cos(theta), z_off]}, "dynamics": {"mass": mass * (1.0 + 0.25 * i), "velocity": [0.0, 0.0, 0.0], "linearDrag": damping}, "material": {"preset": "copper", "color": colors[i % len(colors)]}})
            constraints.append({"id": f"rod_{i+1}", "type": "distance", "bodyA": pid, "bodyB": bid, "length": L})
        return normalize_world({
            "name": f"{n_pend}-Pendulum Laboratory" if n_pend > 1 else "Planar Pendulum Lab",
            "template": "modern_lab", "description": text,
            "environment": {"gravity": [0.0, grav_y, 0.0]},
            "entities": entities, "constraints": constraints,
            "equations": [{"name": "Nonlinear Pendulum", "expression": "theta_tt + (c/m)*theta_t + (g/L)*sin(theta) = 0", "parameters": {"g": abs(grav_y), "L": length, "m": mass, "c": damping}}],
        })

    # Mass-spring oscillator
    if re.search(r"\b(spring|harmonic|oscillator)\b", low):
        x0, _ = _extract(low, r"(?:stretched|compressed|displacement|amplitude|x0)\s*(?:=|of|by)?\s*([+-]?\d+(?:\.\d+)?)", 1.0)
        return normalize_world({
            "name": "Mass-Spring Oscillator", "template": "modern_lab", "description": text,
            "environment": {"gravity": [0.0, grav_y if "vertical" in low else 0.0, 0.0]},
            "entities": [
                {"id": "anchor", "name": "Fixed Anchor", "kind": "surface", "isStatic": True, "geometry": {"type": "box", "size": [0.25, 0.25, 0.25]}, "pose": {"position": [0.0, 0.0, 0.0]}, "material": {"preset": "steel"}},
                {"id": "mass_1", "name": "Oscillating Mass", "kind": "rigidBody", "geometry": {"type": "box", "size": [0.35, 0.35, 0.35]}, "pose": {"position": [x0, 0.0, 0.0]}, "dynamics": {"mass": mass, "velocity": [speed, 0.0, 0.0], "linearDrag": damping}, "material": {"preset": "aluminum", "color": "#2DD4BF"}},
            ],
            "constraints": [{"id": "spring_1", "type": "spring", "bodyA": "anchor", "bodyB": "mass_1", "stiffness": stiffness, "restLength": 0.0, "damping": damping}],
            "equations": [{"name": "Harmonic Oscillator", "expression": "m*x_tt + c*x_t + k*x = 0", "parameters": {"m": mass, "k": stiffness, "c": damping}}],
        })

    # Electrical circuit workbench
    if re.search(r"\b(circuit|resistor|capacitor|inductor|diode|rc filter|rlc)\b", low):
        R_val, _ = _extract(low, r"(\d+(?:\.\d+)?)\s*(?:ohm|Ω)", 1000.0)
        V_val, _ = _extract(low, r"(\d+(?:\.\d+)?)\s*(?:v|volt|volts)\b", 5.0)
        w = build_world_template("electrical_lab")
        w["description"] = text
        w["circuits"][0]["components"] = [
            {"id": "V1", "type": "V", "n1": "in", "n2": "0", "value": V_val, "ac": 1.0, "waveform": "step"},
            {"id": "R1", "type": "R", "n1": "in", "n2": "out", "value": R_val},
            {"id": "C1", "type": "C", "n1": "out", "n2": "0", "value": 1e-6} if ("capacitor" in low or "rc" in low) else {"id": "R2", "type": "R", "n1": "out", "n2": "0", "value": R_val},
        ]
        return normalize_world(w)

    # Collision workshop
    if re.search(r"\b(collision|collide|billiard|momentum)\b", low):
        w = build_world_template("workshop")
        w["description"] = text
        return w

    # Vacuum chamber / buoyancy fluid tank
    if re.search(r"\b(vacuum chamber|water tank|buoyancy|fluid)\b", low):
        is_water = bool(re.search(r"\b(water|buoyancy|fluid)\b", low))
        return normalize_world({
            "name": "Fluid Buoyancy Tank Lab" if is_water else "Vacuum Chamber Lab",
            "template": "modern_lab", "description": text,
            "environment": {"gravity": [0.0, grav_y, 0.0]},
            "regions": [{
                "id": "tank_1" if is_water else "vac_1",
                "name": "Water Tank" if is_water else "Vacuum Chamber",
                "kind": "fluid_tank" if is_water else "vacuum_chamber",
                "boundsMin": [-1.5, 0.0, -1.5], "boundsMax": [1.5, 3.0, 1.5],
                "fluidDensityKgM3": 998.2 if is_water else 0.0,
                "pressurePa": 101325.0 if is_water else 0.01,
            }],
            "entities": [
                {"id": "ground", "name": "Floor", "kind": "surface", "isStatic": True, "geometry": {"type": "plane", "normal": [0, 1, 0], "offset": 0}, "material": {"preset": "concrete"}},
                {"id": "sample_1", "name": "Test Sphere", "kind": "rigidBody", "geometry": {"type": "sphere", "radius": 0.2}, "pose": {"position": [0.0, 1.8, 0.0]}, "dynamics": {"mass": 12.0 if is_water else mass, "velocity": [0, 0, 0]}, "material": {"preset": "wood" if is_water else "steel"}},
            ],
        })

    # General projectile / gravity mechanics
    is_proj = bool(re.search(r"\b(projectile|launch|throw|cannon|trajectory|angle)\b", low))
    v0 = 12.0 if (is_proj and not s_exp) else speed
    rad = math.radians(angle_deg)
    vx, vy = (v0 * math.cos(rad), v0 * math.sin(rad)) if is_proj else (speed, 0.0)
    entities = [] if re.search(r"\b(no floor|no ground|space|free space)\b", low) else [{"id": "ground", "name": "Laboratory Floor", "kind": "surface", "isStatic": True, "geometry": {"type": "plane", "normal": [0, 1, 0], "offset": 0}, "material": {"preset": "concrete", "restitution": restitution}}]
    entities.append({"id": "body_1", "name": "Projectile" if is_proj else "Test Body", "kind": "rigidBody", "geometry": {"type": "box" if re.search(r"\b(box|block|cube)\b", low) else "sphere", "radius": 0.15, "size": [0.3, 0.3, 0.3]}, "pose": {"position": [0.0, 0.15 if (is_proj and not h_exp) else height, 0.0]}, "dynamics": {"mass": mass, "velocity": [vx, vy, 0.0], "linearDrag": damping}, "material": {"preset": "aluminum", "restitution": restitution, "color": "#38BDF8"}})
    return normalize_world({"name": "Projectile Laboratory" if is_proj else "Mechanics Laboratory", "template": "outdoor" if is_proj else "modern_lab", "description": text, "environment": {"gravity": [0.0, grav_y, 0.0]}, "entities": entities})


def modify_world_from_prompt(session: WorldSession, instruction: str) -> Dict[str, Any]:
    """Selection-aware and context-aware incremental world editing without rebuilding the entire world."""
    low = str(instruction or "").strip().lower()
    if not low:
        raise ValueError("Provide a modification instruction")
    changes: List[str] = []

    def resolve_target() -> Optional[Dict[str, Any]]:
        if session.selected_ids:
            e = next((x for x in session.world["entities"] if x["id"] == session.selected_ids[0]), None)
            if e:
                return e
        return next((x for x in session.world["entities"] if not x["isStatic"]), None)

    # Branching
    if re.search(r"\bbranch\b", low):
        if "moon" in low or "lunar" in low:
            session.create_branch("Lunar Gravity", env_patch={"gravity": [0.0, -1.62, 0.0]})
            changes.append("Created experiment branch 'Lunar Gravity' (g = -1.62 m/s^2)")
        elif "zero" in low:
            session.create_branch("Zero Gravity", env_patch={"gravity": [0.0, 0.0, 0.0]})
            changes.append("Created experiment branch 'Zero Gravity' (g = 0 m/s^2)")
        elif "mars" in low:
            session.create_branch("Martian Gravity", env_patch={"gravity": [0.0, -3.721, 0.0]})
            changes.append("Created experiment branch 'Martian Gravity' (g = -3.721 m/s^2)")

    # Environmental edits (only if not purely a branch creation)
    if not changes:
        if re.search(r"\b(moon gravity|lunar gravity)\b", low):
            session.set_environment({"gravity": [0.0, -1.62, 0.0]}); changes.append("Set gravity to lunar (-1.62 m/s^2)")
        elif re.search(r"\b(mars gravity|martian gravity)\b", low):
            session.set_environment({"gravity": [0.0, -3.721, 0.0]}); changes.append("Set gravity to Martian (-3.721 m/s^2)")
        elif re.search(r"\b(zero gravity|microgravity|disable gravity)\b", low):
            session.set_environment({"gravity": [0.0, 0.0, 0.0]}); changes.append("Set gravity to 0 m/s^2")
        else:
            g_val, g_ok = _extract(low, r"(?:set|change)?\s*gravity\s*(?:to|=)\s*([+-]?\d+(?:\.\d+)?)", 9.80665)
            if g_ok:
                session.set_environment({"gravity": [0.0, -abs(g_val), 0.0]}); changes.append(f"Set gravity to {-abs(g_val)} m/s^2")

    t_val, t_ok = _extract(low, r"(?:set|change)?\s*temperature\s*(?:to|=)\s*([+-]?\d+(?:\.\d+)?)", 293.15)
    if t_ok:
        session.set_environment({"temperatureK": t_val}); changes.append(f"Set temperature to {t_val} K")

    # Relative mass & damping edits ("double its mass", "halve mass", "reduce damping")
    target = resolve_target()
    if target and re.search(r"\bdouble\b.*\bmass\b", low):
        cur_m = float(target["dynamics"]["mass"]["value"] or 1.0)
        session.update_entity(target["id"], {"dynamics": {"mass": cur_m * 2.0}})
        changes.append(f"Doubled {target['id']} mass to {cur_m * 2.0} kg")
    elif target and re.search(r"\b(halve|half)\b.*\bmass\b", low):
        cur_m = float(target["dynamics"]["mass"]["value"] or 1.0)
        session.update_entity(target["id"], {"dynamics": {"mass": cur_m * 0.5}})
        changes.append(f"Halved {target['id']} mass to {cur_m * 0.5} kg")
    else:
        m_upd, m_ok = _extract(low, r"(?:set|change)\s*mass\s*(?:to|=)\s*(\d+(?:\.\d+)?)", 1.0)
        if m_ok and target:
            session.update_entity(target["id"], {"dynamics": {"mass": m_upd}})
            changes.append(f"Updated {target['id']} mass to {m_upd} kg")

    if target and re.search(r"\b(reduce|halve|lower)\b.*\bdamping\b", low):
        cur_d = float(target["dynamics"]["linearDrag"]["value"] or 0.1)
        session.update_entity(target["id"], {"dynamics": {"linearDrag": cur_d * 0.5}})
        changes.append(f"Reduced {target['id']} damping to {cur_d * 0.5} kg/s")

    # Relative translation ("move left/right/up/down")
    if target and re.search(r"\bmove\b", low):
        dist_m, _ = _extract(low, r"by\s*(\d+(?:\.\d+)?)", 1.0)
        pos = list(target["pose"]["position"])
        moved = False
        if "left" in low: pos[0] -= dist_m; moved = True
        elif "right" in low: pos[0] += dist_m; moved = True
        elif "up" in low: pos[1] += dist_m; moved = True
        elif "down" in low: pos[1] -= dist_m; moved = True
        if moved:
            session.update_entity(target["id"], {"pose": {"position": pos}})
            changes.append(f"Moved {target['id']} to {[round(v, 3) for v in pos]} m")

    # Add virtual sensor / instrument ("add an accelerometer", "attach voltmeter")
    if re.search(r"\b(add|attach|place)\b", low) and re.search(r"\b(accelerometer|force sensor|gyroscope|thermometer|pressure gauge|voltmeter|oscilloscope|energy monitor|sensor)\b", low):
        itype = "accelerometer"
        for k in ("accelerometer", "gyroscope", "thermometer", "voltmeter", "oscilloscope"):
            if k in low: itype = k; break
        if "force sensor" in low: itype = "force_sensor"
        elif "pressure gauge" in low: itype = "pressure_gauge"
        elif "energy monitor" in low: itype = "energy_monitor"
        inst = session.add_instrument({"type": itype, "targetEntityId": target["id"] if target else None})
        changes.append(f"Attached virtual {itype} ({inst['id']})")

    # Spawn entity
    if re.search(r"\b(add|spawn|place)\b", low) and re.search(r"\b(sphere|ball|box|block|cube|cylinder|mass)\b", low):
        m_val, _ = _extract(low, r"(\d+(?:\.\d+)?)\s*kg", 1.0)
        y_val, _ = _extract(low, r"(?:height|at y\s*=)\s*(\d+(?:\.\d+)?)", 3.0)
        shape = "box" if re.search(r"\b(box|block|cube)\b", low) else ("cylinder" if "cylinder" in low else "sphere")
        ent = session.add_entity({"name": f"Added {shape.title()}", "kind": "rigidBody", "geometry": {"type": shape, "radius": 0.15, "size": [0.3, 0.3, 0.3], "height": 0.4}, "pose": {"position": [len(session.world["entities"]) * 0.5, y_val, 0.0]}, "dynamics": {"mass": m_val, "velocity": [0.0, 0.0, 0.0]}, "material": {"preset": "steel", "color": "#FBBF24"}})
        changes.append(f"Added entity {ent['id']} ({shape}, {m_val} kg)")

    if not changes:
        raise ValueError("No supported incremental modification recognized in prompt")
    return {"world": session.world, "changes": changes}
