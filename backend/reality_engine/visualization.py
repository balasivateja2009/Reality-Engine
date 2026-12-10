"""Bounded scientific views in mathematical coordinates, separate from rigid bodies."""
import numpy as np
import sympy as sp
from scipy.constants import electron_mass, elementary_charge, hbar
from jsonschema import validate

from .equations import check_bounded_expressions, parse_safe_expression


_RANGE = {"type":"array","minItems":2,"maxItems":2,"items":{"type":"number","minimum":-10000,"maximum":10000}}
_PARAMETERS = {"type":"object","maxProperties":8,
               "propertyNames":{"pattern":"^[A-Za-z][A-Za-z0-9_]{0,19}$"},
               "additionalProperties":{"type":"number","minimum":-100000,"maximum":100000}}
_EXPRESSION = {"type":"string","minLength":1,"maxLength":200}
VIEW_SCHEMA = {"type":"object","additionalProperties":False,"required":["id","name","model"],"properties":{
    "id":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"},
    "name":{"type":"string","minLength":1,"maxLength":100},
    "model":{"enum":["function","surface","parametric","infiniteWell","phasePortrait"]},
    "expression":_EXPRESSION, "coordinates":{"type":"array","minItems":3,"maxItems":3,"items":_EXPRESSION},
    "domain":_RANGE,"secondDomain":_RANGE,"parameters":_PARAMETERS,
    "widthNm":{"type":"number","minimum":.01,"maximum":1000},
    "massElectron":{"type":"number","minimum":.01,"maximum":10000},
    "state":{"type":"integer","minimum":1,"maximum":12},
    "rhs":{"type":"array","minItems":2,"maxItems":2,"items":_EXPRESSION},
    "initial":_RANGE,
    "axes":{"type":"array","minItems":2,"maxItems":2,
            "items":{"type":"string","minLength":1,"maxLength":36}},
}}
FIELDS = {
    "function": {"expression", "domain", "parameters"},
    "surface": {"expression", "domain", "secondDomain", "parameters"},
    "parametric": {"coordinates", "domain", "parameters"},
    "infiniteWell": {"widthNm", "massElectron", "state"},
    "phasePortrait": {"rhs","initial","domain","axes","parameters"},
}


def compute_view(view):
    validate(view, VIEW_SCHEMA)
    model = view["model"]
    fields = FIELDS[model]
    required = fields - {"parameters"}
    if not required <= view.keys() or view.keys() - {"name","id","model"} - fields:
        raise ValueError(f"{model} view requires {', '.join(sorted(required))}")
    out = {"id":view["id"],"name":view["name"],"model":model}
    if model == "phasePortrait":
        from .science_graph import SCHEMA, run_graph

        if view["domain"][1] <= view["domain"][0]:
            raise ValueError("The phase portrait time interval must increase")
        args={"rhs":view["rhs"],"initial":view["initial"],"tSpan":view["domain"],
              "parameters":view.get("parameters",{}),"samples":101}
        report=run_graph({"schema":SCHEMA,"objective":view["name"],"nodes":[
            {"id":"trajectory","tool":"math.ode","args":args}]},{})
        trajectory=report["nodes"][0]
        if trajectory["status"]!="verified":
            raise ValueError(trajectory.get("error",{}).get("message","The phase trajectory did not pass the numerical cross-check"))
        return {**out,"columns":view["axes"],"rows":[row[1:] for row in trajectory["result"]["rows"]],
                "verification":trajectory["verification"],
                "scope":"One trajectory from the supplied initial state. Axis units and equation dimensional consistency are supplied by the model author."}
    if model == "infiniteWell":
        n, length_nm, mass = view["state"], view["widthNm"], view["massElectron"]
        x = np.linspace(0,length_nm,161)
        psi = np.sqrt(2/length_nm)*np.sin(n*np.pi*x/length_nm)
        psi[[0,-1]] = 0
        levels = np.arange(1, max(n,4)+1)
        energies = hbar**2*np.pi**2*levels**2/(2*mass*electron_mass*(length_nm*1e-9)**2*elementary_charge)
        return {**out, "columns":["Position (nm)","Wavefunction (nm⁻½)","Probability density (nm⁻¹)"],
                "rows":np.column_stack((x,psi,psi**2)).tolist(),
                "levelsEV":energies.tolist(),"state":n,
                "scope":"Stationary state in a one-dimensional infinite well. Measurements have probabilities described by the density."}
    domain = view["domain"]
    if not domain[0] < domain[1] or (model=="surface" and not view["secondDomain"][0] < view["secondDomain"][1]):
        raise ValueError("Plot intervals must increase")
    variables = {"function":["x"],"surface":["x","y"],"parametric":["t"]}[model]
    params = view.get("parameters",{})
    if set(params)&{"x","y","t","pi","e"}:
        raise ValueError("Parameter names must differ from plot variables and mathematical constants")
    expressions = view["coordinates"] if model=="parametric" else [view["expression"]]
    check_bounded_expressions(expressions)
    names = [*variables,*params]
    symbols = [sp.Symbol(key,real=True) for key in names]
    grid = np.linspace(*domain,49 if model=="surface" else 161)
    coordinates = [grid]
    if model == "surface":
        coordinates = list(np.meshgrid(grid,np.linspace(*view["secondDomain"],49)))
    values = []
    for expr in expressions:
        function = sp.lambdify(symbols,parse_safe_expression(expr,names),modules="numpy")
        with np.errstate(all="ignore"):
            samples = np.broadcast_to(function(*coordinates,*params.values()),coordinates[0].shape)
        if np.iscomplexobj(samples) or not np.isfinite(samples).all() or np.max(np.abs(samples)) > 1e8:
            raise ValueError("Choose a bounded interval where the expression is real and finite")
        values.append(samples)
    if model == "surface":
        points = np.stack((*coordinates,values[0]),axis=-1).reshape(-1,3)
        return {**out,"points":points.tolist(),"width":49,"height":49,"columns":["x","y","f(x, y)"]}
    if model == "parametric":
        return {**out,"points":np.column_stack(values).tolist(),"columns":["x(t)","y(t)","z(t)"]}
    return {**out,"rows":np.column_stack((grid,values[0])).tolist(),"columns":["x","f(x)"]}
