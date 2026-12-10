"""Dedicated multiphysics solvers:
- Thermodynamics & Heat Transfer (Crank-Nicolson 1D Heat PDE, Lumped Conduction/Convection/Radiation ODE, Ideal Gas Law)
- Fluids (Hydrostatic Pressure, Archimedes Buoyancy, Stokes/Turbulent Drag, Continuity Flow)
- Waves & Oscillations (CFL-checked 1D Wave PDE, Coupled/Forced Oscillators)
- Geometric Optics (Snell/Fresnel/TIR, Thin Lens, Multi-Element Optical Bench Ray Tracer)
- Electromagnetism (3D Coulomb Electrostatic Field, DOP853 Lorentz Charged-Particle Motion)
"""
from __future__ import annotations
import math
from typing import Any, Dict, List, Optional, Sequence
import numpy as np
from scipy.integrate import solve_ivp

STEFAN_BOLTZMANN = 5.670374419e-8
GAS_CONSTANT_R = 8.314462618


def solve_heat_1d(length_m: float, diffusivity_m2_s: float, duration_s: float, initial_temp_k: Sequence[float], left_temp_k: float, right_temp_k: float, steps: int = 200) -> Dict[str, Any]:
    u = np.asarray(initial_temp_k, dtype=float).copy()
    nx = len(u)
    if nx < 5 or nx > 401 or length_m <= 0 or diffusivity_m2_s <= 0 or duration_s <= 0:
        raise ValueError("Invalid heat PDE params")
    dx, dt = length_m / (nx - 1), duration_s / steps
    r = diffusivity_m2_s * dt / (dx * dx)
    m = nx - 2
    A = np.diag([1.0 + r] * m) + np.diag([-0.5 * r] * (m - 1), 1) + np.diag([-0.5 * r] * (m - 1), -1)
    B = np.diag([1.0 - r] * m) + np.diag([0.5 * r] * (m - 1), 1) + np.diag([0.5 * r] * (m - 1), -1)
    u[0], u[-1] = float(left_temp_k), float(right_temp_k)
    stride, frames = max(1, steps // 50), [{"t": 0.0, "temperatureK": u.tolist()}]
    for k in range(1, steps + 1):
        rhs = B @ u[1:-1]; rhs[0] += r * left_temp_k; rhs[-1] += r * right_temp_k
        u[1:-1] = np.linalg.solve(A, rhs)
        if k % stride == 0 or k == steps:
            frames.append({"t": k * dt, "temperatureK": u.tolist()})
    return {"equation": "dT/dt = alpha * d2T/dx2", "method": "Crank-Nicolson", "xMeters": np.linspace(0.0, length_m, nx).tolist(), "fourierNumber": r, "frames": frames}


def solve_thermal_lumped(
    mass_kg: float,
    specific_heat_j_kg_k: float,
    initial_temp_k: float,
    ambient_temp_k: float,
    area_m2: float,
    convection_h_w_m2_k: float = 10.0,
    emissivity: float = 0.0,
    heater_power_w: float = 0.0,
    duration_s: float = 60.0,
    samples: int = 121,
) -> Dict[str, Any]:
    """Lumped-capacitance thermal balance: m*c*dT/dt = P_heater - h*A*(T - T_amb) - eps*sigma*A*(T^4 - T_amb^4)."""
    if min(mass_kg, specific_heat_j_kg_k, initial_temp_k, ambient_temp_k, area_m2, duration_s) <= 0:
        raise ValueError("Mass, specific heat, Kelvin temperatures, area, and duration must be positive")
    C_th = mass_kg * specific_heat_j_kg_k

    def rhs(_t, y):
        T = max(1e-3, float(y[0]))
        q_conv = convection_h_w_m2_k * area_m2 * (T - ambient_temp_k)
        q_rad = emissivity * STEFAN_BOLTZMANN * area_m2 * (T ** 4 - ambient_temp_k ** 4)
        return [(heater_power_w - q_conv - q_rad) / C_th]

    t_eval = np.linspace(0.0, duration_s, max(2, min(1000, samples)))
    sol = solve_ivp(rhs, (0.0, duration_s), [initial_temp_k], method="RK45", t_eval=t_eval, rtol=1e-8, atol=1e-10)
    return {
        "columns": ["time_s", "temperature_K"],
        "rows": [[float(sol.t[i]), float(sol.y[0, i])] for i in range(len(sol.t))],
        "finalTemperatureK": float(sol.y[0, -1]),
        "method": "RK45 lumped-capacitance convection + Stefan-Boltzmann radiation",
        "limitations": ["Assumes spatially uniform internal temperature (Biot number < 0.1)."],
    }


def solve_ideal_gas(pressure_pa: Optional[float] = None, volume_m3: Optional[float] = None, moles: Optional[float] = None, temperature_k: Optional[float] = None) -> Dict[str, Any]:
    """Solve PV = nRT for the single missing thermodynamic state variable."""
    missing = [k for k, v in (("pressurePa", pressure_pa), ("volumeM3", volume_m3), ("moles", moles), ("temperatureK", temperature_k)) if v is None]
    if len(missing) != 1:
        raise ValueError("Provide exactly three of pressurePa, volumeM3, moles, temperatureK")
    P, V, n, T = pressure_pa, volume_m3, moles, temperature_k
    if P is None: P = n * GAS_CONSTANT_R * T / V
    elif V is None: V = n * GAS_CONSTANT_R * T / P
    elif n is None: n = P * V / (GAS_CONSTANT_R * T)
    elif T is None: T = P * V / (n * GAS_CONSTANT_R)
    if min(P, V, n, T) <= 0:
        raise ValueError("Thermodynamic state variables must be strictly positive")
    return {"pressurePa": float(P), "volumeM3": float(V), "moles": float(n), "temperatureK": float(T), "solvedFor": missing[0], "equation": "P*V = n*R*T"}


def solve_fluid_statics(
    fluid_density_kg_m3: float,
    depth_m: float,
    surface_pressure_pa: float = 101325.0,
    gravity_m_s2: float = 9.80665,
    submerged_volume_m3: Optional[float] = None,
    object_mass_kg: Optional[float] = None,
) -> Dict[str, Any]:
    """Hydrostatic pressure P = P0 + rho*g*h and Archimedes buoyancy force Fb = rho*V*g."""
    if fluid_density_kg_m3 < 0 or depth_m < 0 or gravity_m_s2 < 0:
        raise ValueError("Density, depth, and gravity must be nonnegative")
    gauge_p = fluid_density_kg_m3 * gravity_m_s2 * depth_m
    abs_p = surface_pressure_pa + gauge_p
    out: Dict[str, Any] = {"gaugePressurePa": float(gauge_p), "absolutePressurePa": float(abs_p), "equation": "P = P0 + rho*g*h"}
    if submerged_volume_m3 is not None:
        fb = fluid_density_kg_m3 * float(submerged_volume_m3) * gravity_m_s2
        out["buoyantForceN"] = float(fb)
        if object_mass_kg is not None:
            weight = float(object_mass_kg) * gravity_m_s2
            out["weightN"] = float(weight)
            out["netVerticalForceN"] = float(fb - weight)
            out["buoyancyState"] = "floats/rises" if fb > weight else ("neutral" if abs(fb - weight) < 1e-9 else "sinks")
    return out


def solve_wave_1d(length_m: float, wave_speed_m_s: float, duration_s: float, initial_displacement: Sequence[float], initial_velocity: Sequence[float] | None = None, steps: int = 400) -> Dict[str, Any]:
    u0 = np.asarray(initial_displacement, dtype=float).copy(); nx = len(u0)
    if nx < 5 or nx > 401 or length_m <= 0 or wave_speed_m_s <= 0 or duration_s <= 0:
        raise ValueError("Invalid wave PDE params")
    v0 = np.zeros(nx) if initial_velocity is None else np.asarray(initial_velocity, dtype=float)
    dx, dt = length_m / (nx - 1), duration_s / steps
    C = wave_speed_m_s * dt / dx
    if C > 1.0:
        raise ValueError(f"CFL stability violated (C={C:.4f} > 1.0)")
    u_prev = u0.copy(); u_prev[0] = u_prev[-1] = 0.0
    u_curr = np.zeros_like(u_prev)
    u_curr[1:-1] = u_prev[1:-1] + dt * v0[1:-1] + 0.5 * C * C * (u_prev[2:] - 2.0 * u_prev[1:-1] + u_prev[:-2])
    stride, frames = max(1, steps // 50), [{"t": 0.0, "displacement": u_prev.tolist()}]
    for k in range(1, steps + 1):
        if k % stride == 0 or k == steps:
            frames.append({"t": k * dt, "displacement": u_curr.tolist()})
        if k == steps:
            break
        u_next = np.zeros_like(u_curr)
        u_next[1:-1] = 2.0 * u_curr[1:-1] - u_prev[1:-1] + C * C * (u_curr[2:] - 2.0 * u_curr[1:-1] + u_curr[:-2])
        u_prev, u_curr = u_curr, u_next
    return {"equation": "u_tt = c^2 * u_xx", "courantNumber": C, "xMeters": np.linspace(0.0, length_m, nx).tolist(), "frames": frames}


def solve_optics_snell(n1: float, n2: float, incident_angle_deg: float) -> Dict[str, Any]:
    if n1 <= 0 or n2 <= 0 or not (0.0 <= incident_angle_deg <= 90.0):
        raise ValueError("Invalid optical parameters")
    th1 = math.radians(incident_angle_deg); sin2 = (n1 / n2) * math.sin(th1)
    if sin2 > 1.0:
        return {"totalInternalReflection": True, "criticalAngleDeg": math.degrees(math.asin(n2 / n1)), "refractedAngleDeg": None, "reflectance": 1.0, "transmittance": 0.0}
    th2 = math.asin(sin2); c1, c2 = math.cos(th1), math.cos(th2)
    R = 0.5 * (((n1 * c1 - n2 * c2) / (n1 * c1 + n2 * c2)) ** 2 + ((n1 * c2 - n2 * c1) / (n1 * c2 + n2 * c1)) ** 2)
    return {"totalInternalReflection": False, "refractedAngleDeg": math.degrees(th2), "reflectance": R, "transmittance": 1.0 - R}


def solve_thin_lens(focal_length_m: float, object_distance_m: float) -> Dict[str, Any]:
    if focal_length_m == 0 or object_distance_m <= 0:
        raise ValueError("Invalid lens parameters")
    inv_di = (1.0 / focal_length_m) - (1.0 / object_distance_m)
    if abs(inv_di) < 1e-12:
        return {"imageDistanceMeters": None, "magnification": None, "imageType": "at infinity"}
    di = 1.0 / inv_di
    return {"imageDistanceMeters": di, "magnification": -di / object_distance_m, "imageType": "real, inverted" if di > 0 else "virtual, upright"}


def trace_optical_bench(elements: Sequence[Dict[str, Any]], ray_fan_angles_deg: Optional[Sequence[float]] = None) -> Dict[str, Any]:
    """Paraxial ABCD geometric ray tracer along an optical bench (sources -> thin lenses -> mirrors/screens)."""
    sources = [e for e in elements if e.get("type") == "source"]
    lenses = sorted([e for e in elements if e.get("type") == "thin_lens"], key=lambda e: float(e["x"]))
    screens = sorted([e for e in elements if e.get("type") == "screen"], key=lambda e: float(e["x"]))
    if not sources:
        raise ValueError("Optical bench requires at least one light source")
    src = sources[0]
    x0, y0 = float(src.get("x", -1.0)), float(src.get("y", 0.05))
    angles = list(ray_fan_angles_deg) if ray_fan_angles_deg is not None else [float(src.get("angleDeg", 0.0)), -3.0, 3.0]
    end_x = float(screens[-1]["x"]) if screens else (float(lenses[-1]["x"]) + 1.0 if lenses else x0 + 2.0)

    rays_out = []
    screen_hits = []
    for ang in angles:
        x, y, slope = x0, y0, math.tan(math.radians(float(ang)))
        pts = [[x, y]]
        blocked = False
        for lens in lenses:
            lx = float(lens["x"])
            if lx <= x:
                continue
            y = y + slope * (lx - x)
            x = lx
            ap = float(lens.get("apertureRadiusM", 0.5))
            if abs(y) > ap:
                pts.append([x, y])
                blocked = True
                break
            f = float(lens["focalLengthM"])
            if abs(f) < 1e-12:
                raise ValueError("Lens focalLengthM cannot be zero")
            # Paraxial thin-lens deflection: theta' = theta - y/f
            slope = slope - y / f
            pts.append([x, y])
        if not blocked and end_x > x:
            y_end = y + slope * (end_x - x)
            pts.append([end_x, y_end])
            if screens:
                screen_hits.append({"angleDeg": float(ang), "screenX": end_x, "hitY": float(y_end)})
        rays_out.append({"launchAngleDeg": float(ang), "blocked": blocked, "pointsXY": pts})

    # Analytical first-lens image summary when at least one lens is present
    first_lens_summary = None
    if lenses:
        d_o = float(lenses[0]["x"]) - x0
        if d_o > 0:
            res = solve_thin_lens(float(lenses[0]["focalLengthM"]), d_o)
            first_lens_summary = {
                **res,
                "objectDistanceM": d_o,
                "imagePlaneXM": (float(lenses[0]["x"]) + res["imageDistanceMeters"]) if res["imageDistanceMeters"] is not None else None,
            }

    return {
        "schema": "rdbg.optical-bench.v1",
        "method": "Paraxial thin-lens ABCD geometric ray tracing",
        "rays": rays_out,
        "screenHits": screen_hits,
        "firstLensAnalytical": first_lens_summary,
        "limitations": ["Geometric paraxial approximation; spherical/chromatic aberrations and wave diffraction are not modeled."],
    }


def compute_coulomb_field(charges: Sequence[Dict[str, Any]], probe_point: Sequence[float]) -> Dict[str, Any]:
    k_e, r, E, V = 8.9875517923e9, np.asarray(probe_point, dtype=float), np.zeros(3), 0.0
    for c in charges:
        d = r - np.asarray(c["positionM"], dtype=float); dist = float(np.linalg.norm(d))
        if dist < 1e-12: raise ValueError("Probe coincides with charge")
        E += k_e * float(c["chargeC"]) * d / (dist ** 3); V += k_e * float(c["chargeC"]) / dist
    return {"electricFieldVM": E.tolist(), "electricFieldMagnitudeVM": float(np.linalg.norm(E)), "potentialV": float(V)}


def solve_lorentz_motion(charge_c: float, mass_kg: float, pos0: Sequence[float], vel0: Sequence[float], E_field: Sequence[float], B_field: Sequence[float], duration_s: float, samples: int = 201) -> Dict[str, Any]:
    if mass_kg <= 0 or duration_s <= 0: raise ValueError("Positive mass and duration required")
    E, B = np.asarray(E_field, dtype=float), np.asarray(B_field, dtype=float)
    y0 = np.concatenate([np.asarray(pos0, dtype=float), np.asarray(vel0, dtype=float)])
    sol = solve_ivp(lambda _t, y: np.concatenate([y[3:6], (charge_c / mass_kg) * (E + np.cross(y[3:6], B))]), (0.0, duration_s), y0, method="DOP853", t_eval=np.linspace(0.0, duration_s, max(2, min(2000, samples))), rtol=1e-9, atol=1e-11)
    return {"columns": ["time_s", "x_m", "y_m", "z_m", "vx_m_s", "vy_m_s", "vz_m_s"], "rows": [[float(sol.t[i]), *[float(sol.y[j, i]) for j in range(6)]] for i in range(len(sol.t))], "method": "DOP853"}
