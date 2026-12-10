"""World-linked scientific workbench operations and bounded evidence analysis."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import uuid
import wave
from datetime import datetime, timezone

import numpy as np
import sympy as sp
from .equations import fit_nonlinear_model, parse_safe_expression
from .debugger import diagnose_discrepancy
from .electrothermal import integrate_resistor
from .journal import seal_study
from .reconstruction import reconstruct_stereo


SOLVER_ACTIONS = {
    "math.symbolic", "math.ode", "math.fit",
    "diagnose.discrepancy", "diagnose.compareWorld", "reconstruct.validateGeometry",
    "sim.mechanics", "sim.circuitDC", "sim.circuitAC", "sim.circuitTransient",
    "sim.optics", "sim.opticalBench", "sim.thermalLumped", "sim.heat1D", "sim.idealGas",
    "sim.wave1D", "sim.electromagnetism", "sim.fluidStatics", "instruments.sample", "world.compareBranches",
    "world.runExperiment",
}
EVIDENCE_ACTIONS = {"stereo", "audio", "sensor", "fitSpring", "investigateModel", "configureForce", "createBranch", "electrothermal"}


def _binary(encoded, label, maximum):
    if not isinstance(encoded, str) or len(encoded) > (maximum + 2) // 3 * 4:
        raise ValueError(f"{label} exceeds the permitted data size")
    data = base64.b64decode(encoded, validate=True)
    if len(data) > maximum:
        raise ValueError(f"{label} exceeds the permitted data size")
    return data


def _hash(data):
    return hashlib.sha256(data).hexdigest()


def stereo_report(params):
    width, height = params["width"], params["height"]
    if type(width) is not int or type(height) is not int or not (12 <= width <= 800 and 8 <= height <= 600):
        raise ValueError("Use equal, rectified images at 12–800 pixels wide and 8–600 high")
    disparity = params.get("maxDisparity", 32)
    stride = params.get("stride", 6)
    if type(disparity) is not int or not 3 <= disparity <= min(64, width - 7):
        raise ValueError("Disparity must be 3–64 pixels and fit within the image")
    if type(stride) is not int or not 4 <= stride <= 24:
        raise ValueError("Sample stride must be 4–24 pixels")
    if math.ceil(width/stride) * math.ceil(height/stride) * disparity > 400000:
        raise ValueError("Increase the sample stride or narrow the disparity range for this image size")
    buffers = [_binary(params[key], key, width * height) for key in ("left", "right")]
    if any(len(b) != width * height for b in buffers):
        raise ValueError("Grayscale byte count does not match the image dimensions")
    left, right = [np.frombuffer(item, dtype=np.uint8).reshape(height, width) for item in buffers]
    result = reconstruct_stereo(left, right, params["calibration"], max_disparity=disparity, stride=stride)
    coordinates = [point["pointMeters"] for point in result.pop("points")]
    indices = np.linspace(0, len(coordinates)-1, min(2400, len(coordinates)), dtype=int)
    return {**result, "sampledPoints": [coordinates[i] for i in indices], "sourceFrame": "left rectified camera",
            "grayscaleSha256": [_hash(b) for b in buffers], "limitations": [
                "Sparse block matching requires rectified imagery, texture and valid camera calibration.",
                "Metric camera-frame points need a supplied rigid registration before placement in the world.",
            ]}


def audio_report(params):
    raw = _binary(params["wav"], "PCM WAV audio", 4 * 1024 * 1024)
    with wave.open(io.BytesIO(raw)) as stream:
        channels, rate = stream.getnchannels(), stream.getframerate()
        if stream.getsampwidth() != 2 or not 1 <= channels <= 2 or not 1000 <= rate <= 96000:
            raise ValueError("Use mono or stereo uncompressed 16-bit PCM WAV audio")
        signal = np.frombuffer(stream.readframes(stream.getnframes()), dtype="<i2").reshape(-1, channels) / 32768.0
    if len(signal) < 32:
        raise ValueError("Audio must contain at least 32 samples")
    mono = signal.mean(axis=1)
    centered = mono - mono.mean()
    window = np.hanning(len(mono))
    spectrum = np.abs(np.fft.rfft(centered * window)) * 2 / window.sum()
    freq = np.fft.rfftfreq(len(mono), 1 / rate)
    peaks = np.flatnonzero((spectrum[1:-1] > spectrum[:-2]) & (spectrum[1:-1] >= spectrum[2:])) + 1
    peaks = sorted(peaks, key=lambda i: spectrum[i], reverse=True)[:8]
    # Report the strongest bins per block for a bounded plot without hiding narrow peaks.
    stride = max(1, math.ceil(len(freq) / 400))
    plotted = [start + int(np.argmax(spectrum[start:start+stride])) for start in range(0, len(freq), stride)]
    rms = float(np.sqrt(np.mean(centered**2)))
    return {"sampleRateHz": rate, "channels": channels, "durationSeconds": len(mono)/rate,
            "acRmsFullScale": rms, "frequencyResolutionHz": rate/len(mono),
            "dominantFrequencyHz": float(freq[peaks[0]]) if peaks and rms > 1e-8 else None,
            "columns": ["frequency_Hz", "amplitude_full_scale"],
            "rows": [[float(freq[i]), float(spectrum[i])] for i in plotted],
            "evidenceSha256": _hash(raw), "limitations": [
                "Amplitude is relative to digital full scale. Sound pressure requires microphone calibration.",
                "Spectrum characterizes the recording; it does not determine source geometry or a unique fault.",
            ]}


def _pairs(value, label, minimum=2):
    arr = np.asarray(value, dtype=float)
    if arr.ndim != 2 or arr.shape[1] != 2 or not minimum <= len(arr) <= 5000 or not np.isfinite(arr).all():
        raise ValueError(f"{label} requires {minimum}–5,000 finite numeric pairs")
    return arr


def sensor_report(params):
    rows = _pairs(params["rows"], "Sensor recording")
    delta = np.diff(rows[:, 0])
    if np.any(delta <= 0):
        raise ValueError("Sensor timestamps must increase strictly and use seconds")
    units = str(params["unit"]).strip()
    if not units or len(units) > 24:
        raise ValueError("Declare a sensor unit")
    values = rows[:, 1]
    return {"columns": ["time_s", units], "rows": rows.tolist(), "sampleCount": len(rows),
            "medianIntervalSeconds": float(np.median(delta)), "mean": float(values.mean()),
            "sampleStandardDeviation": float(values.std(ddof=1)), "min": float(values.min()), "max": float(values.max()),
            "limitations": ["Statistics describe this supplied channel and its declared units; no missing axes or calibration were inferred."]}


def _spring_fit(params):
    rows = _pairs(params["rows"], "Spring force and extension", minimum=6)
    mass, rest = float(params["massKg"]), float(params["restLengthM"])
    origin = np.asarray(params["anchorM"], dtype=float)
    if min(mass, rest) <= 0 or origin.shape != (3,) or not np.isfinite(origin).all():
        raise ValueError("Provide a positive measured load mass, unloaded length and a finite world anchor")
    x, f = rows.T
    if np.any(x < 0):
        raise ValueError("This tension test expects nonnegative extension relative to the unloaded length")
    if np.ptp(x) < 1e-7:
        raise ValueError("Use several distinct measured extensions to identify a spring constant")
    design = np.column_stack([x, np.ones(len(x))])
    # Retain the intercept as a diagnostic rather than silently absorbing preload into stiffness.
    k, intercept = np.linalg.lstsq(design, f, rcond=None)[0]
    if k <= 0:
        raise ValueError("The observations do not support a positive linear stiffness")
    residual = f - (k * x + intercept)
    sigma = float(np.sqrt(np.dot(residual, residual) / (len(x)-2) / np.sum((x-x.mean())**2)))
    return {"stiffnessNPerM": float(k), "fitInterceptN": float(intercept),
            "stiffnessStandardErrorNPerM": sigma, "rmseN": float(np.sqrt(np.mean(residual**2))),
            "columns": ["extension_m", "measured_N", "fitted_N"],
            "rows": [[float(a), float(b), float(k*a+intercept)] for a, b in rows],
            "limitations": ["Quasi-static linear fit. The intercept is reported as a preload or zero-offset candidate and is not applied to the spring.",
                            "Damping and geometry of the real spring are unknown. Virtual geometry is illustrative."]}


def _investigate(params):
    rows = _pairs(params["pairs"], "Observations", minimum=8)
    nominal = params["nominal"]
    expression = params["expression"]
    fit = fit_nonlinear_model(expression, rows, nominal)
    keys = list(nominal)
    expr = parse_safe_expression(expression, ["x", *keys])
    fn = sp.lambdify([sp.Symbol(k, real=True) for k in ("x", *keys)], expr, modules="numpy")
    x = rows[:, 0]
    predicted = np.broadcast_to(fn(x, *[nominal[k] for k in keys]), x.shape)
    revised = np.broadcast_to(fn(x, *[fit["parameters"][k] for k in keys]), x.shape)
    _, distinct = np.unique(x, return_index=True)
    if len(distinct) < 2:
        raise ValueError("Model investigation needs at least two distinct observation coordinates")
    diagnosis = diagnose_discrepancy(rows, np.column_stack([x[distinct], predicted[distinct]]))
    return {**diagnosis, "fit": fit, "columns": ["coordinate", "observed", "nominal", "fitted"],
            "rows": np.column_stack([x, rows[:, 1], predicted, revised]).tolist(),
            "limitations": ["Fits the supplied candidate model and checks held-out error and nominal discrepancies.",
                            "An improved fit does not identify a unique physical cause or establish the candidate model."]}


def _electrothermal(world, params, subject):
    fields = ("voltageV", "resistanceOhm", "temperatureCoefficient", "referenceTempK",
              "initialTempK", "heatLossWPerK", "durationSeconds")
    voltage, resistance, alpha, reference, initial, loss, duration = map(float, (params[k] for k in fields))
    ambient = world["environment"]["temperatureK"]["value"]
    if subject:
        entity = next(e for e in world["entities"] if e["id"] == subject)
        mass = entity["dynamics"]["mass"]["value"]
        capacity = entity["material"]["specificHeat"]["value"]
    else:
        mass, capacity = float(params["massKg"]), float(params["specificHeat"])
    if not all(v is not None and math.isfinite(v) and v > 0 for v in
               (resistance, reference, ambient, initial, mass, capacity, duration)):
        raise ValueError("Positive temperatures, resistance, mass, heat capacity and duration are required. Check selected body properties.")
    if not all(math.isfinite(v) for v in (voltage, alpha, loss)) or alpha < 0 or loss < 0 or 1 + alpha*(min(initial, ambient)-reference) <= 0:
        raise ValueError("Use nonnegative coefficients and positive resistance across the initial-to-ambient interval")

    samples,_=integrate_resistor(voltage=voltage,series=0,resistance=resistance,coefficient=alpha,
                                reference=reference,initial=initial,ambient=ambient,loss=loss,
                                capacity=mass*capacity,duration=duration)
    rows=[row[:4] for row in samples]
    return {"columns": ["time_s","temperature_K","resistance_ohm","current_A"], "rows": rows,
            "finalTemperatureK": rows[-1][1], "finalCurrentA": rows[-1][3], "ambientTemperatureK": ambient,
            "limitations": ["Ideal fixed-voltage source, spatially uniform temperature, linear resistance and heat-loss laws.",
                            "Uses selected body mass and specific heat when linked. Validity outside the material's calibrated temperature range is unverified."]}


def spring_edit(study):
    """Materialize a previously recorded fit without trusting client-supplied results."""
    data, fit = study["inputs"], study["result"]
    root = "spring_" + study["id"][:8]
    origin, rest, mass = data["anchorM"], data["restLengthM"], data["massKg"]
    provenance = {"studyId": study["id"], "model": "quasi-static linear spring fit"}
    return {"upsert": {"entities": [
        {"id": root+"_anchor", "name": "Measured spring mount", "isStatic": True, "geometry": {"type": "box", "size": [.15,.15,.15]},
         "pose": {"position": origin}, "provenance": provenance},
        {"id": root+"_load", "name": "Measured spring load", "parentId": root+"_anchor",
         "geometry": {"type": "sphere", "radius": .09},
         "pose": {"position": [origin[0]+rest, origin[1], origin[2]]},
         "dynamics": {"mass": mass}, "provenance": provenance},
    ], "constraints": [{"id": root+"_coupling", "type": "spring", "bodyA": root+"_anchor", "bodyB": root+"_load",
                        "stiffness": fit["stiffnessNPerM"], "restLength": rest, "damping": 0,
                        "provenance": {**provenance, "damping": "unknown; ideal model uses zero damping"}}],
        "experiments": [{"id": root+"_run", "name": "Fitted spring model", "model": "mechanics",
                         "params": {"durationSeconds": 3, "stepSeconds": .005}}]}}


def _bounded(params):
    for key, upper in (("durationSeconds", 180), ("steps", 600), ("samples", 600), ("maxSamples", 600)):
        if key in params and not 0 < float(params[key]) <= upper:
            raise ValueError(f"{key} must be positive and no greater than {upper}")
    if "tSpan" in params and (len(params["tSpan"]) != 2 or abs(params["tSpan"][1]-params["tSpan"][0]) > 180):
        raise ValueError("Use two time bounds spanning no more than 180 seconds")
    if "stepSeconds" in params and (float(params["stepSeconds"]) < .0001 or
            float(params.get("durationSeconds", 5)) / float(params["stepSeconds"]) > 12000):
        raise ValueError("Increase the time step or shorten the run to at most 12,000 solver steps")
    if len(json.dumps(params, allow_nan=False)) > 350000:
        raise ValueError("Study parameters exceed the 350 kB budget")


def run_study(orchestrator, operation, params, subject=None):
    if operation not in SOLVER_ACTIONS | EVIDENCE_ACTIONS or not isinstance(params, dict):
        raise ValueError("Choose a supported study operation and valid inputs")
    if subject and subject not in {e["id"] for e in orchestrator.session.world["entities"]}:
        raise ValueError("The linked apparatus is no longer present")
    if operation == "stereo":
        result = stereo_report(params)
    elif operation == "audio":
        result = audio_report(params)
    elif operation == "sensor":
        _bounded(params)
        result = sensor_report(params)
    elif operation == "fitSpring":
        _bounded(params)
        result = _spring_fit(params)
    elif operation == "investigateModel":
        _bounded(params)
        result = _investigate(params)
    elif operation == "configureForce":
        if not subject:
            raise ValueError("Select a world entity before assigning a custom force")
        allowed = ["t", "x", "y", "z", "vx", "vy", "vz", "m", "r"]
        force = {k: str(params[k]) for k in ("fx", "fy", "fz")}
        for expression in force.values():
            parse_safe_expression(expression, allowed)
        previous = orchestrator.session.world["physicalLaws"]["customForceExpressions"]
        updated = [entry for entry in previous if entry.get("targetId") != subject]
        if len(updated) >= 16:
            raise ValueError("The world can store at most 16 custom forces")
        orchestrator.session.set_physical_law({"mode": "hypothetical",
            "customForceExpressions": [*updated, {**force, "targetId": subject, "name": "Study force"}]})
        result = {"subjectId": subject, "mode": "hypothetical", "limitations": [
            "Expressions produce force in newtons. Dimensional consistency is the author's responsibility.",
            "Run mechanics to evaluate the force. A valid expression can still be singular outside its domain."]}
    elif operation == "createBranch":
        branch = str(params["name"])
        gravity_y = float(params["gY"])
        orchestrator.session.create_branch(branch, {"gravity": [0, gravity_y, 0]})
        result = {"branch": branch, "gravityY": gravity_y}
    elif operation == "electrothermal":
        _bounded(params)
        result = _electrothermal(orchestrator.session.world, params, subject)
    else:
        _bounded(params)
        result = orchestrator._dispatch(operation, params)
    return record_run(orchestrator.session, operation, params, result, subject)


def record_run(session, operation, params, result, subject=None):
    raw_inputs = json.dumps(params, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()
    if operation in {"stereo", "audio"}:
        retained = {k: v for k, v in params.items() if k not in {"left", "right", "wav"}}
    else:
        retained = params if len(raw_inputs) <= 52000 else {"inputsOmitted": "Large input set; download full run to retain the original."}
    if operation == "fitSpring":
        retained = {**retained, **{key: params[key] for key in ("anchorM", "restLengthM", "massKg")}}
    encoded_result = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
    saved_result = result if len(encoded_result) <= 175000 else {
        "outputOmitted": "Large result; download full run to retain samples.",
        **{k: v for k, v in result.items() if isinstance(v, (str, float, int, bool))},
    }
    if operation == "scientificGraph" and "outputOmitted" in saved_result:
        saved_result["nodes"] = [{key: node[key] for key in (
            "id", "tool", "status", "dependsOn", "verification", "provenance", "error"
        ) if key in node} for node in result["nodes"]]
    study = {"id": uuid.uuid4().hex, "operation": operation, "subjectId": subject,
             "time": datetime.now(timezone.utc).isoformat(), "inputs": retained,
             "inputSha256": _hash(raw_inputs), "result": saved_result}
    study=seal_study(study,session.world["investigations"])
    session.record_study(study)
    return {"study": study, "result": result}
