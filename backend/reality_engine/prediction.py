"""Uncertainty-aware comparison adapted from Claude's Reality Debugger 11.2."""
import math

import numpy as np
import sympy as sp
from scipy.special import gammaincc
from scipy.stats import chi2

from .quantities import convert_unit
from .equations import ALLOWED_CONSTS, ALLOWED_FUNCS, check_bounded_expressions, parse_real_expression


def compare_predictions(args, _world):
    rows=[]
    for item in args["items"]:
        observed,predicted=item["measured"],item["predicted"]
        unit=observed["unit"]
        p=convert_unit(predicted["value"],predicted["unit"],unit)
        residual=observed["value"]-p
        sigma=None
        if observed.get("standard") is not None and predicted.get("standard") is not None:
            source=predicted["unit"]
            # Uncertainties are intervals even when readings have an affine unit.
            spread=convert_unit(predicted["standard"],source,unit)-convert_unit(0,source,unit)
            sigma=math.hypot(observed["standard"],spread)
        z=residual/sigma if sigma else None
        if not math.isfinite(residual) or (z is not None and (not math.isfinite(z) or abs(z)>1e140)):
            raise ValueError("Residual or uncertainty is outside the numerical range")
        rows.append({"id":item["id"],"unit":unit,"residual":residual,"combinedStandard":sigma,"z":z})
    if len({row["id"] for row in rows})!=len(rows):
        raise ValueError("Comparison rows require unique identifiers")
    z=[row["z"] for row in rows if row["z"] is not None]
    score=math.fsum(value**2 for value in z) if z else None
    degrees=len(z)-args.get("fittedParameters",0)
    p=float(chi2.sf(score,degrees)) if len(z)==len(rows) and degrees>0 else None
    alpha=args.get("alpha",.01)
    verdict="undetermined" if p is None else "inconsistent" if p<alpha else "consistent_within_uncertainty"
    return {"items":rows,"chi2":score,"degreesOfFreedom":degrees,"pValue":p,"verdict":verdict,
            "scope":"Assumes independent, approximately Gaussian standard uncertainties. Consistency does not validate the model or identify a fault."}


def check_prediction(_args, result):
    z=[row["z"] for row in result["items"] if row["z"] is not None]
    if not z:
        return {"passed":result["chi2"] is None and result["pValue"] is None}
    score=math.hypot(*z)**2
    p=result["pValue"]
    tail=float(gammaincc(result["degreesOfFreedom"]/2,score/2)) if p is not None else None
    return {"passed":math.isclose(score,result["chi2"],rel_tol=1e-12) and
            (p is None or math.isclose(p,tail,rel_tol=1e-10,abs_tol=1e-12)),
            "recomputedChi2":score}


def compare_recorded_models(args, world):
    data=np.asarray(args["pairs"],dtype=float)
    times,values=data.T
    if not np.isfinite(data).all() or np.any(np.diff(times)<=0):
        raise ValueError("Comparison requires finite observations at strictly increasing times")
    if len({item["id"] for item in args["models"]})!=len(args["models"]):
        raise ValueError("Give each candidate a distinct name")
    comparisons=[]
    predictions=[]
    units=args["unit"]
    for model in args["models"]:
        parameters=model["parameters"]
        if set(parameters)&{"x",*ALLOWED_CONSTS,*ALLOWED_FUNCS}:
            raise ValueError("Use x for time and distinct parameter names")
        names=["x",*parameters]
        check_bounded_expressions([model["expression"]])
        expression=parse_real_expression(model["expression"],names)
        fn=sp.lambdify([sp.Symbol(name,real=True) for name in names],expression,modules="numpy")
        with np.errstate(all="ignore"):
            expected=np.broadcast_to(fn(times,*parameters.values()),times.shape)
        if np.iscomplexobj(expected) or not np.isfinite(expected).all():
            raise ValueError(f"{model['id']} is undefined or non-real on the observed time range")
        result=compare_predictions({"items":[{"id":str(i),
            "predicted":{"value":float(p),"unit":units,"standard":model.get("standard")},
            "measured":{"value":float(y),"unit":units,"standard":args.get("measurementStandard")}}
            for i,(p,y) in enumerate(zip(expected,values))]},world)
        worst=max(result.pop("items"),key=lambda row:abs(row["residual"]))
        result.update(id=model["id"],worstTimeSeconds=float(times[int(worst["id"])]),worstResidual=worst["residual"])
        comparisons.append(result)
        predictions.append(expected)
    at=None
    if len(predictions)>1:
        spread=np.ptp(np.asarray(predictions),axis=0)
        if np.max(spread)>1e-12:
            at=float(times[np.argmax(spread)])
    return {"comparisons":comparisons,"unit":units,"strongestSeparationSeconds":at,
            "scope":"Candidate coefficients are treated as fixed. If estimated from these readings, use independent validation data. The largest residual is not proof of a localized physical fault."}
