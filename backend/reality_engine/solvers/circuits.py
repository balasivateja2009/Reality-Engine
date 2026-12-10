"""Independent Modified Nodal Analysis (MNA) Circuit Solver (DC, AC Phasor, Transient)."""
from __future__ import annotations
import math
from typing import Any, Dict, List, Sequence, Tuple
import numpy as np

def parse_netlist(components: Sequence[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[str], Dict[str, int]]:
    if not components or len(components) > 256: raise ValueError("Netlist requires 1–256 components")
    nodes_set, parsed = set(), []
    for idx, c in enumerate(components):
        ctype = str(c.get("type", "")).upper()
        if ctype not in ("R", "C", "L", "V", "I", "D", "VCVS"): raise ValueError(f"Unsupported component type: {ctype}")
        cid = str(c.get("id") or f"{ctype}{idx + 1}").strip()
        n1, n2 = str(c.get("n1", c.get("from", ""))).strip(), str(c.get("n2", c.get("to", ""))).strip()
        if not n1 or not n2 or n1 == n2: raise ValueError(f"Component {cid} requires two distinct node names")
        nodes_set.update((n1, n2))
        item: Dict[str, Any] = {"id": cid, "type": ctype, "n1": n1, "n2": n2}
        if ctype in ("R", "C", "L"):
            val = float(c["value"])
            if not math.isfinite(val) or val <= 0: raise ValueError(f"{cid} requires positive finite value")
            item["value"] = val
        elif ctype in ("V", "I"):
            item.update(value=float(c.get("value", c.get("dc", 0.0))), ac=float(c.get("ac", 1.0 if ctype == "V" else 0.0)), acPhaseDeg=float(c.get("acPhaseDeg", 0.0)), waveform=str(c.get("waveform", "dc")), amplitude=float(c.get("amplitude", c.get("value", 0.0))), frequencyHz=float(c.get("frequencyHz", 1000.0)), delaySeconds=float(c.get("delaySeconds", 0.0)))
        elif ctype == "D":
            item.update(Is=float(c.get("Is", 1e-12)), n=float(c.get("n", 1.0)), Vt=float(c.get("Vt", 0.02585)))
        elif ctype == "VCVS":
            item.update(ctrl1=str(c["ctrl1"]).strip(), ctrl2=str(c["ctrl2"]).strip(), gain=float(c.get("gain", 1.0)))
            nodes_set.update((item["ctrl1"], item["ctrl2"]))
        parsed.append(item)
    if "0" not in nodes_set: raise ValueError('Circuit requires an explicit ground reference node "0"')
    nodes = sorted(n for n in nodes_set if n != "0")
    return parsed, nodes, {n: i for i, n in enumerate(nodes)}

def _source_at(c, t):
    wf = c["waveform"]
    if wf == "sine": return c["value"] + c["amplitude"] * math.sin(2.0 * math.pi * c["frequencyHz"] * t)
    if wf == "step": return c["value"] if t >= c["delaySeconds"] else 0.0
    if wf == "pulse":
        p = 1.0 / c["frequencyHz"] if c["frequencyHz"] > 0 else 1.0
        return c["value"] if (t >= c["delaySeconds"] and ((t - c["delaySeconds"]) % p) < 0.5 * p) else 0.0
    return c["value"]

def solve_circuit_dc(components: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    comps, nodes, node_idx = parse_netlist(components)
    vs = [c for c in comps if c["type"] in ("V", "VCVS", "L")]
    N, dim = len(nodes), len(nodes) + len(vs)
    has_nl = any(c["type"] == "D" for c in comps)
    x, iterations = np.zeros(dim), 0
    idx = lambda n: -1 if n == "0" else node_idx[n]
    for it in range(100 if has_nl else 1):
        iterations = it + 1
        A, b = np.zeros((dim, dim)), np.zeros(dim)
        if has_nl:
            for i in range(N): A[i, i] += 1e-15
        def sg(n1, n2, g):
            i, j = idx(n1), idx(n2)
            if i >= 0: A[i, i] += g
            if j >= 0: A[j, j] += g
            if i >= 0 and j >= 0: A[i, j] -= g; A[j, i] -= g
        def si(n1, n2, cur):
            i, j = idx(n1), idx(n2)
            if i >= 0: b[i] -= cur
            if j >= 0: b[j] += cur
        for c in comps:
            if c["type"] == "R": sg(c["n1"], c["n2"], 1.0 / c["value"])
            elif c["type"] == "I": si(c["n1"], c["n2"], c["value"])
            elif c["type"] == "D":
                i1, i2 = idx(c["n1"]), idx(c["n2"])
                vd = max(-5.0, min(0.95, (x[i1] if i1 >= 0 else 0.0) - (x[i2] if i2 >= 0 else 0.0)))
                nvt = c["n"] * c["Vt"]; et = math.exp(vd / nvt)
                idv, gd = c["Is"] * (et - 1.0), max(1e-12, (c["Is"] / nvt) * et)
                sg(c["n1"], c["n2"], gd); si(c["n1"], c["n2"], idv - gd * vd)
        for k, c in enumerate(vs):
            row, i1, i2 = N + k, idx(c["n1"]), idx(c["n2"])
            if i1 >= 0: A[i1, row] += 1.0; A[row, i1] += 1.0
            if i2 >= 0: A[i2, row] -= 1.0; A[row, i2] -= 1.0
            if c["type"] == "V": b[row] = c["value"]
            elif c["type"] == "VCVS":
                c1, c2 = idx(c["ctrl1"]), idx(c["ctrl2"])
                if c1 >= 0: A[row, c1] -= c["gain"]
                if c2 >= 0: A[row, c2] += c["gain"]
        try:
            nx = np.linalg.solve(A, b)
        except np.linalg.LinAlgError:
            for i in range(N): A[i, i] += 1e-12
            nx = np.linalg.solve(A, b)
        diff = float(np.max(np.abs(nx - x)))
        x = x + 0.5 * (nx - x) if (has_nl and diff > 0.25) else nx
        if not has_nl or diff < 1e-10: break
        if it == 99: raise RuntimeError("Nonlinear DC circuit solver did not converge")
    voltages = {"0": 0.0, **{n: float(x[i]) for i, n in enumerate(nodes)}}
    currents, powers, kcl, v_idx = {}, {}, {n: 0.0 for n in nodes}, 0
    for c in comps:
        dv = voltages[c["n1"]] - voltages[c["n2"]]
        if c["type"] == "R": cur = dv / c["value"]
        elif c["type"] == "C": cur = 0.0
        elif c["type"] == "I": cur = c["value"]
        elif c["type"] == "D": cur = c["Is"] * (math.exp(max(-5.0, min(0.95, dv)) / (c["n"] * c["Vt"])) - 1.0)
        else: cur = float(x[N + v_idx]); v_idx += 1
        currents[c["id"]], powers[c["id"]] = float(cur), float(dv * cur)
        if c["n1"] != "0": kcl[c["n1"]] += cur
        if c["n2"] != "0": kcl[c["n2"]] -= cur
    return {"nodeVoltages": voltages, "branchCurrents": currents, "powerWatts": powers, "kclMaxResidualAmps": float(max((abs(v) for v in kcl.values()), default=0.0)), "iterations": iterations}

def solve_circuit_ac(components: Sequence[Dict[str, Any]], frequencies_hz: Sequence[float]) -> Dict[str, Any]:
    comps, nodes, node_idx = parse_netlist(components)
    if any(c["type"] == "D" for c in comps): raise ValueError("AC sweep requires linear components")
    freqs = [float(f) for f in frequencies_hz]
    if not freqs or any(f <= 0 or not math.isfinite(f) for f in freqs): raise ValueError("Positive frequencies required")
    vs = [c for c in comps if c["type"] in ("V", "VCVS")]
    N, dim, idx = len(nodes), len(nodes) + len(vs), lambda n: -1 if n == "0" else node_idx[n]
    out = {n: [] for n in nodes}
    for f in freqs:
        w = 2.0 * math.pi * f
        A, b = np.zeros((dim, dim), dtype=np.complex128), np.zeros(dim, dtype=np.complex128)
        for i in range(N): A[i, i] += 1e-12
        def sy(n1, n2, y):
            i, j = idx(n1), idx(n2)
            if i >= 0: A[i, i] += y
            if j >= 0: A[j, j] += y
            if i >= 0 and j >= 0: A[i, j] -= y; A[j, i] -= y
        for c in comps:
            if c["type"] == "R": sy(c["n1"], c["n2"], 1.0 / c["value"])
            elif c["type"] == "C": sy(c["n1"], c["n2"], 1j * w * c["value"])
            elif c["type"] == "L": sy(c["n1"], c["n2"], 1.0 / (1j * w * c["value"]))
            elif c["type"] == "I":
                ph = math.radians(c["acPhaseDeg"]); cur = c["ac"] * (math.cos(ph) + 1j * math.sin(ph))
                i, j = idx(c["n1"]), idx(c["n2"])
                if i >= 0: b[i] -= cur
                if j >= 0: b[j] += cur
        for k, c in enumerate(vs):
            row, i1, i2 = N + k, idx(c["n1"]), idx(c["n2"])
            if i1 >= 0: A[i1, row] += 1.0; A[row, i1] += 1.0
            if i2 >= 0: A[i2, row] -= 1.0; A[row, i2] -= 1.0
            if c["type"] == "V":
                ph = math.radians(c["acPhaseDeg"]); b[row] = c["ac"] * (math.cos(ph) + 1j * math.sin(ph))
            elif c["type"] == "VCVS":
                c1, c2 = idx(c["ctrl1"]), idx(c["ctrl2"])
                if c1 >= 0: A[row, c1] -= c["gain"]
                if c2 >= 0: A[row, c2] += c["gain"]
        sol = np.linalg.solve(A, b)
        for i, n in enumerate(nodes):
            mag = float(abs(sol[i]))
            out[n].append({"frequencyHz": f, "magnitudeV": mag, "magnitudeDB": float(20.0 * math.log10(max(1e-15, mag))), "phaseDeg": float(math.degrees(math.atan2(sol[i].imag, sol[i].real)))})
    return {"frequenciesHz": freqs, "nodes": out}

def solve_circuit_transient(components: Sequence[Dict[str, Any]], duration_seconds: float, step_seconds: float, initial_node_voltages: Dict[str, float] | None = None) -> Dict[str, Any]:
    comps, nodes, node_idx = parse_netlist(components)
    duration, dt = float(duration_seconds), float(step_seconds)
    steps = int(math.ceil(duration / dt))
    if steps < 1 or steps > 5000: raise ValueError("Transient simulation requires 1–5000 steps")
    vs = [c for c in comps if c["type"] in ("V", "VCVS")]
    N, dim, idx = len(nodes), len(nodes) + len(vs), lambda n: -1 if n == "0" else node_idx[n]
    v_prev = np.zeros(N)
    if initial_node_voltages:
        for k, val in initial_node_voltages.items():
            if k in node_idx: v_prev[node_idx[k]] = float(val)
    iL_prev = {c["id"]: 0.0 for c in comps if c["type"] == "L"}
    rows = [[0.0, *v_prev.tolist()]]
    for step in range(1, steps + 1):
        t = step * dt
        A, b = np.zeros((dim, dim)), np.zeros(dim)
        for i in range(N): A[i, i] += 1e-12
        def sg(n1, n2, g):
            i, j = idx(n1), idx(n2)
            if i >= 0: A[i, i] += g
            if j >= 0: A[j, j] += g
            if i >= 0 and j >= 0: A[i, j] -= g; A[j, i] -= g
        def si(n1, n2, cur):
            i, j = idx(n1), idx(n2)
            if i >= 0: b[i] -= cur
            if j >= 0: b[j] += cur
        for c in comps:
            if c["type"] == "R": sg(c["n1"], c["n2"], 1.0 / c["value"])
            elif c["type"] == "I": si(c["n1"], c["n2"], _source_at(c, t))
            elif c["type"] == "C":
                g_eq = c["value"] / dt
                i1, i2 = idx(c["n1"]), idx(c["n2"])
                vp = (v_prev[i1] if i1 >= 0 else 0.0) - (v_prev[i2] if i2 >= 0 else 0.0)
                sg(c["n1"], c["n2"], g_eq); si(c["n1"], c["n2"], -g_eq * vp)
            elif c["type"] == "L":
                sg(c["n1"], c["n2"], dt / c["value"]); si(c["n1"], c["n2"], iL_prev[c["id"]])
            elif c["type"] == "D":
                i1, i2 = idx(c["n1"]), idx(c["n2"])
                vd = max(-5.0, min(0.95, (v_prev[i1] if i1 >= 0 else 0.0) - (v_prev[i2] if i2 >= 0 else 0.0)))
                nvt = c["n"] * c["Vt"]; et = math.exp(vd / nvt)
                idv, gd = c["Is"] * (et - 1.0), max(1e-12, (c["Is"] / nvt) * et)
                sg(c["n1"], c["n2"], gd); si(c["n1"], c["n2"], idv - gd * vd)
        for k, c in enumerate(vs):
            row, i1, i2 = N + k, idx(c["n1"]), idx(c["n2"])
            if i1 >= 0: A[i1, row] += 1.0; A[row, i1] += 1.0
            if i2 >= 0: A[i2, row] -= 1.0; A[row, i2] -= 1.0
            if c["type"] == "V": b[row] = _source_at(c, t)
            elif c["type"] == "VCVS":
                c1, c2 = idx(c["ctrl1"]), idx(c["ctrl2"])
                if c1 >= 0: A[row, c1] -= c["gain"]
                if c2 >= 0: A[row, c2] += c["gain"]
        v_prev = np.linalg.solve(A, b)[:N]
        for c in comps:
            if c["type"] == "L":
                i1, i2 = idx(c["n1"]), idx(c["n2"])
                iL_prev[c["id"]] += (dt / c["value"]) * ((v_prev[i1] if i1 >= 0 else 0.0) - (v_prev[i2] if i2 >= 0 else 0.0))
        rows.append([t, *v_prev.tolist()])
    return {"columns": ["time_s", *[f"V_{n}_V" for n in nodes]], "rows": rows, "steps": steps, "stepSeconds": dt}
