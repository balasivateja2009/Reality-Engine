"""Contracts for existing Python science kernels used by the investigation graph.

The contract and verification-hook pattern was adapted from the independent
Reality Debugger 11.0 development by Claude (Anthropic), commissioned by the user.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np
import sympy as sp

from .composition import prepare_composition
from .debugger import diagnose_discrepancy
from .discovery import discover_dynamics
from .equations import ALLOWED_CONSTS, ALLOWED_FUNCS, check_bounded_expressions, fit_nonlinear_model, parse_safe_expression, solve_ode_system
from .solvers.multiphysics import solve_ideal_gas, solve_fluid_statics
from .validation import validate_geometry
from .prediction import check_prediction, compare_predictions, compare_recorded_models
from .workflows import registered_cloud_snapshot


def obj(properties, required=None, *, extra=False):
    return {"type": "object", "properties": properties,
            "required": list(properties) if required is None else required, "additionalProperties": extra}


def number(unit=None, **limits):
    return {"type": "number", **({"x-unit": unit} if unit else {}), **limits}


def array(item, minimum, maximum):
    return {"type": "array", "items": item, "minItems": minimum, "maxItems": maximum}


NAME = {"type": "string", "minLength": 1, "maxLength": 80}
EXPRESSION = {"type": "string", "minLength": 1, "maxLength": 200}
OBSERVATIONS = array(array(number(), 2, 2), 6, 500)
POINTS = array(array(number("m", minimum=-1e6, maximum=1e6), 3, 3), 1, 500)
PARAMETERS = {"type": "object", "minProperties": 1, "maxProperties": 6,
              "additionalProperties": number(minimum=-1e9, maximum=1e9),
              "propertyNames": {"pattern": r"^[A-Za-z_][A-Za-z_0-9]{0,31}$"}}
GAS = {key: number(unit, exclusiveMinimum=0, maximum=1e12) for key, unit in
       (("pressurePa", "Pa"), ("volumeM3", "m^3"), ("moles", "mol"), ("temperatureK", "K"))}
ENTITY_OUTPUT = obj({"name": NAME, "geometryVolumeM3": number("m^3"), "massKg": number("kg"),
                     "epistemic": NAME}, ["name", "epistemic"])
READING = obj({"value":number(),"unit":NAME,"standard":{"type":["number","null"],"minimum":0}},["value","unit"])

def prediction_input(explicit_uncertainty=False):
    reading={**READING,"required":["value","unit","standard"]} if explicit_uncertainty else READING
    return obj({"items":array(obj({"id":NAME,"predicted":reading,"measured":reading}),1,128),
                "fittedParameters":{"type":"integer","minimum":0,"maximum":128},
                "alpha":number(minimum=.0001,maximum=.25)},["items"])


@dataclass(frozen=True)
class Capability:
    purpose: str
    input: dict
    output: dict
    run: Callable
    assumptions: tuple
    output_class: str
    precondition: Callable | None = None
    requirement: str | None = None
    verify: Callable | None = None
    check: str | None = None
    evidence_key: str | None = None
    cacheable: bool = True
    version: str = "1.0"

    def manifest(self, name):
        return {"id": name, "version": self.version, "purpose": self.purpose, "input": self.input, "output": self.output,
                "assumptions": self.assumptions, "outputClass": self.output_class, "precondition": self.requirement,
                "numericalCheck": self.check, "evidenceInput": self.evidence_key, "cacheable": self.cacheable}


def _sensor(args, world):
    study = next((s for s in world["investigations"] if s.get("id") == args["studyId"] and s.get("operation") == "sensor"), None)
    rows = study["result"].get("rows") if study else None
    if not rows or not 6 <= len(rows) <= 500:
        raise ValueError("Select a retained sensor study with 6–500 observations")
    return {"pairs": rows, "unit": study["result"]["columns"][1], "sha256": study["inputSha256"]}


def _cloud(args, world):
    record = registered_cloud_snapshot(world, args["entityId"])
    points = record["points"]
    selected = np.linspace(0, len(points)-1, min(len(points), 500), dtype=int)
    return {"points": [points[i] for i in selected], "unit": "m", "sourceSha256": record["sourceDigest"],
            "registrationSha256": record["registrationDigest"]}


def _entity(args, world):
    body = next((item for item in world["entities"] if item["id"] == args["entityId"]), None)
    if not body:
        raise ValueError("Select an existing entity in this world")
    result = {"name": body["name"], "epistemic": body["epistemic"]}
    if body["geometry"].get("volumeM3") is not None:
        result["geometryVolumeM3"] = body["geometry"]["volumeM3"]
    if body["dynamics"]["mass"]["value"] is not None:
        result["massKg"] = body["dynamics"]["mass"]["value"]
    return result


def _preview_entity(args, world):
    if "registerPointClouds" in args["edit"]:
        raise ValueError("Register calibrated evidence through the existing reviewed reconstruction workflow")
    draft, _ = prepare_composition(world, args["edit"])
    return _entity(args, draft)


def _ode_pre(args):
    start, end = args["tSpan"]
    if len(args["initial"]) != len(args["rhs"]) or not 0 < abs(start-end) <= 60:
        raise ValueError("Use matching RHS and initial state counts, and a nonzero time interval up to 60 seconds")
    check_bounded_expressions(args["rhs"])
    reserved={"t",*ALLOWED_CONSTS,*ALLOWED_FUNCS,*(f"y{i}" for i in range(6))}
    if set(args.get("parameters",{})) & reserved:
        raise ValueError("Parameter names must differ from time, states, and built-in mathematical names")


def _ode(args, _world, *, method="RK45", tolerance=1e-7):
    return solve_ode_system(args["rhs"], args["initial"], args["tSpan"], parameters=args.get("parameters"),
                            samples=args.get("samples", 51),
                            method=method, rtol=tolerance, atol=tolerance/100, max_evaluations=6000)


def _check_ode(args, result):
    reference = _ode(args, None, method="DOP853", tolerance=1e-10)
    expected, actual = np.asarray(reference["rows"]), np.asarray(result["rows"])
    delta = np.abs(expected-actual)
    relative = delta / (2e-8 + 3e-6*np.abs(expected))
    return {"passed": bool(np.max(relative) <= 1), "maxScaledError": float(np.max(relative))}


def _fit_pre(args):
    check_bounded_expressions([args["expression"]])
    if set(args["initial"]) & {"x", *ALLOWED_CONSTS, *ALLOWED_FUNCS}:
        raise ValueError("Fit parameters must use distinct nonreserved names")


def _fit(args, _world):
    return fit_nonlinear_model(args["expression"], args["pairs"], args["initial"], max_evaluations=160)


def _check_fit(args, result):
    keys = list(args["initial"])
    x = sp.Symbol("x", real=True)
    model = parse_safe_expression(args["expression"], ["x", *keys])
    values = {sp.Symbol(key, real=True): result["parameters"][key] for key in keys}
    rows = np.asarray(args["pairs"])
    cut = max(len(keys)+1, int(len(rows)*.75))
    expected = sp.lambdify(x, model.subs(values), modules="numpy")(rows[cut:, 0])
    rmse = float(np.linalg.norm(expected-rows[cut:, 1]) / math.sqrt(len(rows)-cut))
    jacobian = []
    for param in values:
        derivative = sp.lambdify(x, model.diff(param).subs(values), modules="numpy")(rows[:cut, 0])
        jacobian.append(np.broadcast_to(derivative, (cut,)))
    design = np.asarray(jacobian).T
    norms = np.linalg.norm(design, axis=0)
    condition = np.linalg.cond(design/norms) if np.isfinite(design).all() and np.all(norms>0) else math.inf
    sound = math.isfinite(condition) and condition <= 1e6
    return {"passed": bool(result["converged"] and sound and math.isclose(rmse, result["holdoutRMSE"], abs_tol=1e-10, rel_tol=1e-7)),
            "recomputedHoldoutRMSE": rmse, "columnScaledJacobianCondition": float(condition) if math.isfinite(condition) else None}


def _select_models(args, world):
    pairs=args["pairs"]
    models=args["models"]
    if not np.isfinite(pairs).all() or any(b[0]<=a[0] for a,b in zip(pairs,pairs[1:])):
        raise ValueError("Use finite time series with strictly increasing timestamps")
    if len({item["id"] for item in models})!=len(models):
        raise ValueError("Give each candidate a distinct name")
    summary=[]
    for model in models:
        item={"id":model["id"],"expression":model["expression"]}
        candidate={"expression":model["expression"],"initial":model["initial"],"pairs":pairs}
        try:
            _fit_pre(candidate)
            fit=_fit(candidate,world)
            check=_check_fit(candidate,fit)
            rmse=fit["holdoutRMSE"]
            reported=[rmse,*fit["parameters"].values(),*(fit["approximateStandardErrors"] or {}).values()]
            if not all(math.isfinite(value) for value in reported):
                raise ValueError("Candidate produced a non-finite fit or holdout result")
            item.update(parameters=fit["parameters"],holdoutRMSE=rmse,
                        approximateStandardErrors=fit["approximateStandardErrors"] if check["passed"] else None,
                        numericalCheck=check,meetsHoldoutTolerance=check["passed"] and rmse<=args["tolerance"])
        except (ValueError,ArithmeticError,RuntimeError,np.linalg.LinAlgError) as error:
            item.update(meetsHoldoutTolerance=False,error=str(error)[:180])
        summary.append(item)
    passing=[item["id"] for item in summary if item["meetsHoldoutTolerance"]]
    decision="one candidate meets tolerance" if len(passing)==1 else (
             "multiple candidates meet tolerance" if passing else "no candidate meets tolerance")
    return {"candidateFits":summary,"selectedCandidate":passing[0] if len(passing)==1 else None,
            "decision":decision,"unit":args["unit"],"holdoutTolerance":args["tolerance"],
            "scope":"Selection is relative to supplied equations. The final quarter was held out. Standard errors describe a local fit, not model-form uncertainty."}


def _geometry(args, _world):
    return validate_geometry(args["reconstructedPoints"], args["referencePoints"], "m", True,
                             args.get("instrumentStdUncertainty", 0))


def _check_geometry(args, result):
    a, b = map(np.asarray, (args["reconstructedPoints"], args["referencePoints"]))
    distances = np.linalg.norm(a[:, None]-b[None, :], axis=2)
    forward, reverse = distances.min(axis=1), distances.min(axis=0)
    chamfer = float((forward.mean()+reverse.mean())/2)
    hausdorff = float(max(forward.max(), reverse.max()))
    return {"passed": math.isclose(chamfer, result["chamfer"]["chamferDistance"], abs_tol=1e-10) and
                      math.isclose(hausdorff, result["hausdorff"]["hausdorffDistance"], abs_tol=1e-10),
            "recomputedChamferM": chamfer, "recomputedHausdorffM": hausdorff}


def _gas_pre(args):
    if len(args) != 3:
        raise ValueError("Provide exactly three positive ideal-gas state quantities")


def _gas(args, _world):
    return solve_ideal_gas(*(args.get(key) for key in GAS))


def _check_gas(args, result):
    # Exact SI definitions of Avogadro's and Boltzmann's constants.
    energy = result["moles"] * 6.02214076e23 * 1.380649e-23 * result["temperatureK"]
    residual = abs(result["pressurePa"]*result["volumeM3"]-energy)/energy
    return {"passed": residual < 1e-9 and all(math.isclose(value, result[key], rel_tol=1e-12) for key, value in args.items()),
            "relativeEnergyResidual": residual}


def _fluid(args, _world):
    return solve_fluid_statics(args["fluidDensityKgM3"], args["depthM"], args.get("surfacePressurePa", 101325),
                               args.get("gravity", 9.80665), args.get("submergedVolumeM3"))


CAPABILITIES = {
    "model.discoverDynamics": Capability(
        "Discover sparse scalar governing dynamics from a uniformly sampled sensor series and test future observations",
        obj({"pairs":array(array(number(),2,2),24,500),"unit":NAME,"noiseScale":number(minimum=0)},["pairs","unit"]),
        obj({"candidate":{"type":"object"},"alternatives":{"type":"array"},"stateScale":number(),
             "unit":NAME,"holdoutSamples":{"type":"integer"},"holdoutTolerance":number(),"decision":NAME,"scope":{"type":"string"}}),
        discover_dynamics,("A scalar autonomous equation is assumed. Sparse candidates are limited to a five-term library.",),"inferred"),
    "compare.predictions": Capability(
        "Compare predictions and measurements with standard uncertainties using normalized residuals and chi-square",
        prediction_input(),
        obj({"items":array({"type":"object"},1,128),"chi2":{"type":["number","null"]},
             "degreesOfFreedom":{"type":"integer"},"pValue":{"type":["number","null"]},
             "verdict":NAME,"scope":{"type":"string"}}),compare_predictions,
        ("Errors are independent and approximately Gaussian. Model-form uncertainty is outside the supplied error budget.",),
        "calculated",verify=check_prediction,check="Recompute residual norm and chi-square tail."),
    "compare.recordedModels": Capability(
        "Compare fixed candidate equations against time-stamped observations and find their strongest separation",
        obj({"pairs":OBSERVATIONS,"unit":NAME,"measurementStandard":{"type":["number","null"],"minimum":0},
             "models":array(obj({"id":NAME,"expression":EXPRESSION,"standard":{"type":["number","null"],"minimum":0},
                 "parameters":{**PARAMETERS,"minProperties":0}},["id","expression","parameters"]),1,4)},
            ["pairs","unit","models"]),
        obj({"comparisons":array({"type":"object"},1,4),"unit":NAME,
             "strongestSeparationSeconds":{"type":["number","null"],"x-unit":"s"},"scope":{"type":"string"}}),
        compare_recorded_models,("Models are evaluated as declared, with no fitting to observations. Errors must be independent.",),
        "calculated"),
    "model.select": Capability(
        "Estimate parameters in competing scientific equations and retain candidates meeting held-out prediction tolerance",
        obj({"pairs":OBSERVATIONS,"unit":NAME,"tolerance":number(exclusiveMinimum=0),
             "models":array(obj({"id":NAME,"expression":EXPRESSION,"initial":PARAMETERS}),2,4)}),
        obj({"candidateFits":array({"type":"object"},2,4),"selectedCandidate":{"type":["string","null"]},
             "decision":NAME,"unit":NAME,"holdoutTolerance":number(),"scope":{"type":"string"}}),
        _select_models,("Independent residual checks are reported per candidate. The time-ordered holdout is internal to the supplied recording.",),
        "calculated"),
    "world.readEntity": Capability(
        "Read geometry and known mass from an authored world entity", obj({"entityId": NAME}),
        ENTITY_OUTPUT,
        _entity, ("Geometric volume describes the authored shape and does not imply internal or displaced volume.",),
        "world_state", cacheable=False),
    "world.previewEntity": Capability(
        "Check a structured world edit and read one resulting entity without applying the edit",
        obj({"entityId": NAME, "edit": {"type": "object"}}), ENTITY_OUTPUT, _preview_entity,
        ("The result depends on the proposed geometry and material. Use the reviewed world edit to apply it.",),
        "hypothetical", requirement="Uses the world composition contract. Calibrated evidence must be registered separately.", cacheable=False),
    "evidence.sensor": Capability(
        "Read retained time and observation pairs from a world sensor study", obj({"studyId": NAME}),
        obj({"pairs": {**OBSERVATIONS, "x-unitField": "unit"}, "unit": NAME, "sha256": NAME}), _sensor,
        ("Measurement unit and calibration are inherited from the acquisition record.",), "evidence",
        evidence_key="studyId", cacheable=False),
    "evidence.cloud": Capability(
        "Read up to 500 samples of registered metric geometry in world coordinates", obj({"entityId": NAME}),
        obj({"points": POINTS, "unit": NAME, "sourceSha256": NAME, "registrationSha256": NAME}), _cloud,
        ("Uses the current pose and recorded source registration. Sampling can omit surface details.",), "evidence",
        evidence_key="entityId", cacheable=False),
    "math.ode": Capability(
        "Integrate up to six first-order state equations over a bounded interval",
        obj({"rhs": array(EXPRESSION, 1, 6), "initial": array(number(), 1, 6),
             "tSpan": array(number("s", minimum=-1e5, maximum=1e5), 2, 2),
             "parameters": {"type":"object","maxProperties":8,
                            "propertyNames":{"pattern":"^[A-Za-z][A-Za-z0-9_]{0,19}$"},
                            "additionalProperties":number(minimum=-100000,maximum=100000)},
             "samples": {"type": "integer", "minimum": 2, "maximum": 101}}, ["rhs", "initial", "tSpan"]),
        obj({"rows": array(array(number(), 2, 7), 2, 101), "success": {"const": True}}, extra=True), _ode,
        ("User defines state units and dimensionally consistent derivatives. RK45 is intended for nonstiff dynamics.",), "simulated",
        _ode_pre, "Matching RHS and initial state counts, bounded equation grammar and a nonzero interval of up to 60 s.",
        _check_ode, "Compare the trajectory against tighter DOP853 integration."),
    "math.fit": Capability(
        "Fit a supplied nonlinear model and assess held-out residuals and local identifiability",
        obj({"expression": EXPRESSION, "pairs": OBSERVATIONS, "initial": PARAMETERS}),
        obj({"parameters": PARAMETERS, "holdoutRMSE": number(minimum=0), "converged": {"type": "boolean"}}, extra=True),
        _fit, ("Axis and parameter units come from the model author or source evidence. Holdout is the final quarter of the supplied order.",),
        "inferred", _fit_pre, "Bounded equation grammar, nonreserved parameter names and sufficient observations.",
        _check_fit, "Recompute holdout error and check the conditioning of the column-scaled analytic Jacobian."),
    "diagnose.discrepancy": Capability(
        "Rank discrepancy hypotheses between overlapping observations and a prediction",
        obj({key: {**OBSERVATIONS, "x-compareChannel": True} for key in ("observed", "expected")}),
        obj({"leadingHypothesis": NAME, "baselineRMSE": number(minimum=0),
             "recommendedMeasurement": {"type": "object"}}, extra=True),
        lambda p, _: diagnose_discrepancy(p["observed"], p["expected"]),
        ("Observation and prediction axes must already share units and frame. Candidate rankings cannot establish physical cause.",),
        "inferred", requirement="Expected coordinates must be distinct with at least six overlapping observations."),
    "reconstruct.validateGeometry": Capability(
        "Compare two registered metric point sets with independent verification of Chamfer and Hausdorff distances",
        obj({"reconstructedPoints": POINTS, "referencePoints": POINTS,
             "instrumentStdUncertainty": number("m", minimum=0, maximum=100)}, ["reconstructedPoints", "referencePoints"]),
        obj({"chamfer": obj({"chamferDistance": number("m", minimum=0)}, extra=True),
             "hausdorff": obj({"hausdorffDistance": number("m", minimum=0)}, extra=True)}, extra=True),
        _geometry, ("Point coordinates must already be in the same metric frame. Manual points are treated as user-asserted calibration.",),
        "computed", verify=_check_geometry, check="Recompute symmetric distances by exhaustive pairwise comparison."),
    "sim.idealGas": Capability(
        "Solve the missing state variable of an ideal gas", obj(GAS, []),
        obj({**GAS, "solvedFor": NAME}, extra=True), _gas,
        ("Equilibrium ideal gas with absolute temperature and pressure.",), "simulated", _gas_pre,
        "Exactly three state variables must be supplied.", _check_gas,
        "Verify state substitution using exact SI constants and preserve all supplied values."),
    "sim.fluidStatics": Capability(
        "Calculate hydrostatic pressure and optional buoyancy in a stationary fluid",
        obj({"fluidDensityKgM3": number("kg/m^3", minimum=0, maximum=1e6), "depthM": number("m", minimum=0, maximum=1e5),
             "surfacePressurePa": number("Pa", minimum=0, maximum=1e12), "gravity": number("m/s^2", minimum=0, maximum=1000),
             "submergedVolumeM3": number("m^3", minimum=0, maximum=1e6)}, ["fluidDensityKgM3", "depthM"]),
        obj({"gaugePressurePa": number("Pa"), "absolutePressurePa": number("Pa"), "buoyantForceN": number("N"), "equation": NAME},
            ["gaugePressurePa", "absolutePressurePa", "equation"]), _fluid,
        ("Uniform density and gravitational field. Supply actual displaced volume. Default surface pressure and gravity represent standard Earth values.",),
        "simulated"),
}
