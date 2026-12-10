"""Unified Virtual Instrument Architecture.
All instrument readings are derived from actual deterministic simulations or world state—never fabricated.
Supports: ruler, caliper, stopwatch, force_sensor, accelerometer, gyroscope, thermometer,
pressure_gauge, voltmeter, ammeter, oscilloscope, photodetector, energy_monitor.
"""
from __future__ import annotations
import csv
import io
import math
from typing import Any, Dict, List, Optional
from .solvers.circuits import solve_circuit_dc, solve_circuit_transient
from .circuit_devices import solve_devices
from .solvers.multiphysics import trace_optical_bench
from .world import normalize_world, world_optical_elements


def _quantize(val: float, resolution: float) -> float:
    if resolution and resolution > 0:
        return round(val / resolution) * resolution
    return float(val)


def sample_instrument(
    instrument: Dict[str, Any],
    world_spec: Dict[str, Any],
    sim_result: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    w = normalize_world(world_spec)
    itype = str(instrument.get("type", "probe")).lower()
    res = float(instrument.get("resolution", 1e-4))
    unc = float(instrument.get("uncertainty", 0.0))
    tid = instrument.get("targetEntityId")
    tnode = instrument.get("targetNode")

    # Electrical instruments
    if itype in ("voltmeter", "ammeter", "oscilloscope"):
        if not w["circuits"]:
            raise ValueError(f"Instrument {itype} requires an active circuit in the world")
        circuit_id = instrument.get("circuitId")
        circuit = next((item for item in w["circuits"] if item.get("id")==circuit_id), None) if circuit_id else w["circuits"][0]
        if not circuit:
            raise ValueError("The selected meter circuit is no longer present")
        comps = circuit["components"]
        if itype == "voltmeter":
            dc = solve_devices(comps)
            node = tnode or next((n for n in dc["nodeVoltages"] if n != "0"), "0")
            reference = instrument.get("referenceNode", "0")
            if node not in dc["nodeVoltages"] or reference not in dc["nodeVoltages"]:
                raise ValueError("Both meter terminals must be nodes on the selected circuit")
            val = _quantize(dc["nodeVoltages"][node]-dc["nodeVoltages"][reference], res)
            return {"instrumentId": instrument.get("id"), "type": itype, "target": node, "referenceNode": reference,
                    "value": val, "unit": "V", "uncertainty": unc, "epistemic": "simulated", "kclResidualAmps": dc["kclMaxResidualAmps"]}
        if itype == "ammeter":
            dc = solve_devices(comps)
            cid = tid or next(iter(dc["branchCurrents"]))
            val = _quantize(dc["branchCurrents"][cid], res)
            return {"instrumentId": instrument.get("id"), "type": itype, "target": cid, "value": val, "unit": "A", "uncertainty": unc, "epistemic": "simulated"}
        if itype == "oscilloscope":
            dur = float(instrument.get("durationSeconds", 0.005))
            dt = float(instrument.get("stepSeconds", 0.0001))
            tr = solve_circuit_transient(comps, dur, dt)
            col = f"V_{tnode}_V" if tnode and f"V_{tnode}_V" in tr["columns"] else tr["columns"][1]
            cidx = tr["columns"].index(col)
            samples = [[r[0], _quantize(r[cidx], res)] for r in tr["rows"]]
            return {"instrumentId": instrument.get("id"), "type": itype, "target": col, "columns": ["time_s", col], "samples": samples, "unit": "V", "uncertainty": unc, "epistemic": "simulated"}

    # Optical photodetector
    if itype == "photodetector":
        if not w["opticalElements"]:
            raise ValueError("Photodetector requires opticalElements on the optical bench")
        opt = trace_optical_bench(world_optical_elements(w))
        hits = opt["screenHits"]
        return {
            "instrumentId": instrument.get("id"), "type": itype, "unit": "m",
            "hitCount": len(hits),
            "meanHitYM": float(sum(h["hitY"] for h in hits) / len(hits)) if hits else None,
            "firstLensAnalytical": opt["firstLensAnalytical"],
            "epistemic": "simulated",
        }

    # Environmental static instruments
    if itype == "thermometer":
        ent = next((e for e in w["entities"] if e["id"] == tid), None) if tid else None
        temp_k = ent["dynamics"]["temperatureK"]["value"] if ent else w["environment"]["temperatureK"]["value"]
        return {"instrumentId": instrument.get("id"), "type": itype, "value": _quantize(float(temp_k), res), "unit": "K", "uncertainty": unc, "epistemic": "simulated"}
    if itype == "pressure_gauge":
        p_pa = w["environment"]["pressurePa"]["value"]
        entity = next((e for e in w["entities"] if e["id"] == tid), None)
        pos = entity["pose"]["position"] if entity else instrument.get("position") or [0, 0, 0]
        for reg in w["regions"]:
            lo, hi = reg["boundsMin"], reg["boundsMax"]
            if lo[0] <= pos[0] <= hi[0] and lo[1] <= pos[1] <= hi[1] and lo[2] <= pos[2] <= hi[2] and reg.get("pressurePa") is not None:
                p_pa = reg["pressurePa"]
                break
        return {"instrumentId": instrument.get("id"), "type": itype, "value": _quantize(float(p_pa), res), "unit": "Pa", "uncertainty": unc, "epistemic": "simulated"}

    # Geometric distance instruments
    if itype in ("ruler", "caliper"):
        id_a = instrument.get("targetEntityId")
        id_b = instrument.get("secondEntityId")
        ea = next((e for e in w["entities"] if e["id"] == id_a), None)
        eb = next((e for e in w["entities"] if e["id"] == id_b), None)
        if ea and eb:
            d = math.dist(ea["pose"]["position"], eb["pose"]["position"])
            return {"instrumentId": instrument.get("id"), "type": itype, "value": _quantize(d, res), "unit": "m", "uncertainty": unc, "epistemic": "measured" if ea["epistemic"] == "measured" else "simulated"}
        if ea and ea["geometry"].get("radius"):
            return {"instrumentId": instrument.get("id"), "type": itype, "value": _quantize(2.0 * float(ea["geometry"]["radius"]), res), "unit": "m", "uncertainty": unc, "epistemic": "simulated"}
        raise ValueError("Ruler/Caliper requires valid target entity(ies)")

    # Time-series mechanical instruments require simulation states
    if not sim_result or not sim_result.get("temporalStates"):
        raise ValueError(f"Instrument {itype} requires a mechanics run for the current world state")
    states = sim_result["temporalStates"]
    if itype == "energy_monitor":
        samples = [[st["t"], _quantize(st["energy"]["kinetic"], res), _quantize(st["energy"]["potential"], res), _quantize(st["energy"]["total"], res)] for st in states]
        return {"instrumentId": instrument.get("id"), "type": itype, "columns": ["time_s", "ke_J", "pe_J", "total_J"], "samples": samples, "unit": "J", "uncertainty": unc, "epistemic": "simulated"}
    if itype == "stopwatch":
        return {"instrumentId": instrument.get("id"), "type": itype, "elapsedSeconds": _quantize(float(states[-1]["t"] - states[0]["t"]), res), "unit": "s", "uncertainty": unc, "epistemic": "simulated"}

    target_id = tid or sim_result.get("primaryEntityId")
    samples = []
    unit = "m"
    cols = ["time_s", "x", "y", "z", "magnitude"]
    for st in states:
        ent = next((x for x in st["entities"] if x["id"] == target_id), None)
        if not ent:
            continue
        if itype == "accelerometer":
            vec = ent.get("acceleration"); unit = "m/s^2"
        elif itype == "force_sensor":
            vec = ent.get("force"); unit = "N"
        elif itype == "gyroscope":
            vec = ent.get("angularVelocity"); unit = "rad/s"
        else:
            vec = ent.get("position"); unit = "m"
        if vec is None:
            raise ValueError(f"The selected simulation does not provide {itype} readings")
        mag = math.hypot(*vec)
        samples.append([st["t"], *[_quantize(v, res) for v in vec], _quantize(mag, res)])
    if not samples:
        raise ValueError("The target has no recorded samples in this simulation")
    return {"instrumentId": instrument.get("id"), "type": itype, "targetEntityId": target_id, "columns": cols, "samples": samples, "unit": unit, "uncertainty": unc, "epistemic": "simulated"}


def export_samples_csv(columns: List[str], rows: List[List[Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(columns)
    for r in rows:
        writer.writerow(r)
    return buf.getvalue()
