"""Model-specific references to physical conditions in the shared scene."""
import math


def conditions_at(world, region_id):
    global_values=world["environment"]
    if region_id is None:
        return {"pressurePa":global_values["pressurePa"]["value"],
                "temperatureK":global_values["temperatureK"]["value"],
                "gravity":global_values["gravity"],"fluidDensityKgM3":None}
    region=next((item for item in world["regions"] if item["id"]==region_id),None)
    if region is None:
        raise ValueError("The experiment's environment region is missing")
    inherited=conditions_at(world,None)
    return {key:region[key] if region.get(key) is not None else value for key,value in inherited.items()}


def enabled(value,label):
    if type(value) is not bool:
        raise ValueError(f"{label} must be true or false")
    return value


def finite(value, label, low=0, *, strict=False):
    if type(value) not in (int,float) or not math.isfinite(value) or value<low or (strict and value==low):
        raise ValueError(f"{label} must be finite and {'greater than' if strict else 'at least'} {low}")
    return float(value)


def resolve_environmental_model(world, model, params):
    local=conditions_at(world,params.pop("regionId",None))
    if model=="idealGas":
        binds={"ambientPressure":"pressurePa","ambientTemperature":"temperatureK"}
        for source,target in binds.items():
            if source in params and enabled(params.pop(source),source):
                if params.get(target) is not None:
                    raise ValueError(f"Choose either {target} or the ambient binding")
                params[target]=local[target]
        fields={"pressurePa","temperatureK","volumeM3","moles"}
        if set(params)-fields or sum(params.get(key) is not None for key in fields)!=3:
            raise ValueError("An ideal gas requires exactly three state quantities, including any ambient bindings")
        for key in fields:
            if params.get(key) is not None:
                finite(params[key],key,strict=True)
        return params
    if model=="fluidStatics":
        gravity=local["gravity"]
        if "surfacePressurePa" not in params:
            params["surfacePressurePa"]=local["pressurePa"]
        if "fluidDensityKgM3" not in params:
            if local["fluidDensityKgM3"] is None:
                raise ValueError("Provide a fluid density or select a region with a fluid density")
            params["fluidDensityKgM3"]=local["fluidDensityKgM3"]
        if "gravity" not in params:
            if math.hypot(gravity[0],gravity[2])>1e-9 or gravity[1]>0:
                raise ValueError("Vertical fluid depth requires downward gravity. Supply an applicable gravity magnitude.")
            params["gravity"]=-gravity[1]
        possible={"gravity","surfacePressurePa","fluidDensityKgM3","depthM","submergedVolumeM3","objectMassKg"}
        if set(params)-possible or "depthM" not in params:
            raise ValueError("Supply supported fluid conditions with vertical depth")
        for key,value in params.items():
            finite(value,key,strict=key=="fluidDensityKgM3")
        return params
    raise ValueError("The model has no environmental bindings")
