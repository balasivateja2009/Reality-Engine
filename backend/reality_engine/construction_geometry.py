"""Parametric shapes for construction, rendering and physical property inference."""
import math

SHAPES = {
    "box": ("Box or support", {"size": [.3, .3, .3]}),
    "sphere": ("Sphere or load", {"radius": .15}),
    "cylinder": ("Cylinder or shaft", {"radius": .08, "height": .35}),
    "cone": ("Cone", {"radius": .12, "height": .3}),
    "tube": ("Hollow tube or bushing", {"outerRadius": .11, "innerRadius": .08, "height": .25}),
    "torus": ("Ring or gasket", {"majorRadius": .15, "minorRadius": .03}),
    "spurGear": ("Spur gear", {"teeth": 24, "moduleM": .012, "widthM": .035}),
}


def validate_shape(geometry):
    kind = geometry.get("type")
    if kind=="plane":
        normal=geometry.get("normal")
        offset=geometry.get("offset",0)
        if (not isinstance(normal,list) or len(normal)!=3 or
                not all(type(value) in (float,int) and math.isfinite(value) for value in [*normal,offset]) or
                math.hypot(*normal)<1e-8):
            raise ValueError("A plane requires a finite nonzero normal and offset")
        return
    if kind not in SHAPES:
        raise ValueError("Choose a supported parametric construction shape")
    if kind == "box":
        dimensions = geometry.get("size")
        if not isinstance(dimensions, list) or len(dimensions) != 3:
            raise ValueError("Box size requires three dimensions")
    else:
        dimensions = [geometry.get(key) for key in SHAPES[kind][1] if key != "teeth"]
    if any(type(value) not in (int, float) or not 1e-6 <= value <= 1e5 for value in dimensions):
        raise ValueError("Dimensions must be finite between 1 micrometer and 100 kilometers")
    if kind == "tube" and geometry["outerRadius"] - geometry["innerRadius"] < 1e-6:
        raise ValueError("Tube wall thickness must be at least 1 micrometer")
    if kind == "torus" and geometry["minorRadius"] >= geometry["majorRadius"]:
        raise ValueError("Torus minor radius must be smaller than its major radius")
    if kind == "spurGear" and (type(geometry.get("teeth")) is not int or not 8 <= geometry["teeth"] <= 160):
        raise ValueError("Spur gear needs 8–160 integer teeth")


def tube_metrics(geometry, mass):
    validate_shape(geometry)
    outer, inner, height = (geometry[key] for key in ("outerRadius", "innerRadius", "height"))
    annulus = (outer-inner)*(outer+inner)
    volume = math.pi*annulus*height
    area = 2*math.pi*(annulus+(outer+inner)*height)
    square_sum = outer**2+inner**2
    transverse = mass*(3*square_sum+height**2)/12 if mass is not None else .01
    axial = mass*square_sum/2 if mass is not None else .01
    return volume, area, [transverse, axial, transverse]
