"""Small typed operations for the incremental construction runner."""

from dataclasses import dataclass

import jsonschema

from .composition import prepare_composition
from .world import MATERIAL_LIBRARY


def record(**fields):
    return {"type": "object", "additionalProperties": False, "required": list(fields), "properties": fields}


def choice(*items):
    return {"type": "string", "enum": list(items)}


def vector(size=3):
    return {"type": "array", "minItems": size, "maxItems": size, "items": {"type": "number"}}


ID = {"type": "string", "minLength": 1, "maxLength": 48, "pattern": "^[A-Za-z][A-Za-z0-9_-]*$"}
NUMBER = {"type": "number"}
FLAG = {"type": "boolean"}
POSITIVE = {"type": "number", "exclusiveMinimum": 0}


def items(properties, limit):
    return record(items={"type": "array", "minItems": 1, "maxItems": limit, "items": properties})


@dataclass(frozen=True)
class Tool:
    description: str
    schema: dict
    build_edit: object
    tokens: int = 480
    references: str = ""


def _entities(args):
    result = []
    for part in args["items"]:
        a, b, c = part["dimensions"]
        shape = part["shape"]
        geom = {"type": shape}
        if shape == "box":
            geom["size"] = [a, b, c]
        elif shape == "sphere":
            geom["radius"] = a
        elif shape == "tube":
            geom.update(outerRadius=a, innerRadius=b, height=c)
        else:
            geom.update(radius=a, height=b)
        entity = {"id": part["id"], "geometry": geom, "pose": {"position": part["position"]},
                  "isStatic": part["anchored"], "parentId": part["parent"] or None,
                  "material": {"preset": part["material"]}}
        if not part["anchored"] and part["mass"] > 0:
            entity["dynamics"] = {"mass": part["mass"]}
        result.append(entity)
    return {"upsert": {"entities": result}}


def _gears(args):
    return {"upsert": {"entities": [
        {"id": part["id"], "kind": "gear", "parentId": part["parent"] or None,
         "isStatic": False, "pose": {"position": part["position"]}, "material": {"preset": "steel"},
         "dynamics": {"mass": part["mass"]},
         "geometry": {"type": "spurGear", "teeth": part["teeth"], "moduleM": part["module"], "widthM": part["width"]}}
        for part in args["items"]
    ]}}


def _springs(args):
    return {"upsert": {"constraints": [
        {"id": item["id"], "type": "spring", "bodyA": item["a"], "bodyB": item["b"],
         "stiffness": item["stiffness"], "restLength": item["restLength"], "damping": item["damping"]}
        for item in args["items"]
    ]}}


def _drive_links(args):
    return {"upsert": {"constraints": [
        {"id": item["id"], "type": item["type"], "bodyA": item["a"], "bodyB": item["b"]}
        for item in args["items"]
    ]}}


def _motor(args):
    return {"upsert": {"experiments": [{"id": args["id"], "model": "rotaryDrive", "params": {
        "inputEntityId": args["input"], "constraintIds": args["links"], "durationSeconds": args["duration"],
        "inputDampingNmS": args["damping"], "samples": 64,
        "motor": {"voltageV": args["voltage"], "resistanceOhm": args["resistance"],
                  "inductanceH": args["inductance"], "constantSI": args["constant"]},
    }}]}}


def _mechanics(args):
    return {"upsert": {"experiments": [{"id": args["id"], "model": "mechanics", "params": {
        "durationSeconds": args["duration"], "stepSeconds": args["step"], "maxSamples": 100,
    }}]}}


def _optics(args):
    entities, elements = [], []
    for item in args["items"]:
        kind = item["type"]
        element = {"id": item["id"], "entityId":item["id"], "type": kind, "x": item["x"]}
        if kind == "source":
            element.update(y=item["height"], angleDeg=item["angle"])
        elif kind == "thin_lens":
            element.update(focalLengthM=item["focal"], apertureRadiusM=item["aperture"])
        else:
            element.update(heightM=item["aperture"] * 2)
        entities.append({
            "id": item["id"], "kind": "optical", "isStatic": True,
            "pose": {"position": [item["x"], 1.05, 0]},
            "geometry": {"type": "cylinder", "radius": item["aperture"], "height": .022},
            "material": {"preset": "glass" if kind == "thin_lens" else "aluminum"},
        })
        elements.append(element)
    experiment_id = args.get("experimentId") or elements[0]["id"]+"_trace"
    return {"upsert": {"entities": entities, "opticalElements": elements,
                       "experiments": [{"id": experiment_id, "model": "opticalBench", "params": {
                           "rayFanAnglesDeg": [0], "elementIds": [item["id"] for item in elements],
                       }}]}}


def _translate(args):
    return {"translateAssemblies": [{"id": args["id"], "deltaM": args["delta"]}]}


def _circuit(args):
    return {"upsert": {"circuits":[{"id":args["id"],"components":args["parts"]}],
                       "experiments":[{"id":args["experimentId"],"model":"circuitDC","circuitId":args["id"],"params":{}}]}}


def _attach_probe(args):
    item = {"id":args["id"], "type":args["type"], "targetEntityId":args["target"],
            "resolution":args["resolution"], "uncertainty":args["uncertainty"]}
    return {"upsert":{"instruments":[item]}}


def _volt_meter(args):
    return {"upsert": {"instruments":[{"id":args["id"],"type":"voltmeter","circuitId":args["circuit"],
        "targetNode":args["positive"],"referenceNode":args["negative"],"resolution":args["resolution"]}]}}


TOOLS = {
    "bodies": Tool("Create rigid bodies and optional parents. Dimensions: box xyz, sphere radius/0/0, cylinder radius/height/0, tube outerRadius/innerRadius/height. Mass 0 infers from preset.",
                   items(record(id=ID, parent={"type": "string", "maxLength": 48},
                                shape=choice("box", "sphere", "cylinder", "tube"), dimensions=vector(),
                                position=vector(), mass={"type": "number", "minimum": 0}, anchored=FLAG,
                                material=choice(*MATERIAL_LIBRARY)), 8), _entities, 1050, "entities"),
    "gears": Tool("Create movable +Y spur gears with explicit masses, positions and dimensions in SI. Use empty parent for no parent.",
                  items(record(id=ID, parent={"type": "string", "maxLength": 48}, position=vector(),
                               teeth={"type": "integer", "minimum": 8, "maximum": 160},
                               module=POSITIVE, width=POSITIVE, mass=POSITIVE), 8), _gears, 1050, "entities"),
    "springs": Tool("Connect existing bodies with elastic links. Use a and b for body IDs. stiffness in N/m, restLength in m, damping in N s/m.",
                    items(record(id=ID, a=ID, b=ID, stiffness=POSITIVE,
                                 restLength={"type": "number", "minimum": 0},
                                 damping={"type": "number", "minimum": 0}), 10), _springs, 650, "entities"),
    "driveLinks": Tool("Connect existing gears. gearMesh is external and requires equal modules, axial overlap, and pitch radii at the center spacing. shaft requires coaxial bodies.",
                       items(record(id=ID, type=choice("gearMesh", "shaft"), a=ID, b=ID), 10),
                       _drive_links, 520, "entities"),
    "motor": Tool("Bind one DC motor experiment to existing gearMesh and shaft links. Use the actual input body and link IDs. Motor constant is SI, electrical fields V, ohm, H.",
                  record(id=ID, input=ID, links={"type": "array", "minItems": 1, "maxItems": 10, "items": ID},
                         voltage=NUMBER, resistance=POSITIVE, inductance=POSITIVE, constant=POSITIVE,
                         damping={"type": "number", "minimum": 0},
                         duration={"type": "number", "minimum": .01, "maximum": 20}),
                  _motor, 480, "drive"),
    "mechanics": Tool("Bind a mechanics experiment to the current scene. Use a stable time step and SI seconds.",
                      record(id=ID, duration={"type": "number", "minimum": .01, "maximum": 20},
                             step={"type": "number", "minimum": .0005, "maximum": .05}), _mechanics, 250),
    "optics": Tool("Create aligned paraxial optical components and a named trace. Use metres and degrees. Source height is relative to rail; lens aperture is its radius; screen aperture is half its height.",
                   record(experimentId=ID, items={"type":"array","minItems":1,"maxItems":8,"items":
                          record(id=ID, type=choice("source", "thin_lens", "screen"), x=NUMBER,
                                 height=NUMBER, angle=NUMBER, focal=NUMBER, aperture=POSITIVE)}),
                   _optics, 850),
    "translate": Tool("Translate an existing assembly without changing relative placement. Use the root ID and a delta vector in metres.",
                      record(id=ID, delta=vector()), _translate, 220, "entities"),
    "dcCircuit": Tool("Create or replace a DC netlist and bind an experiment. Ground node is 0. R in ohms, V in volts, I in amperes.",
                      record(id=ID, experimentId=ID, parts={"type":"array","minItems":1,"maxItems":12,"items":
                             record(id=ID,type=choice("R","V","I"),n1={"type":"string","maxLength":32},
                                    n2={"type":"string","maxLength":32},value=NUMBER)}),
                      _circuit, 820),
    "attachProbe": Tool("Attach an instrument to an existing apparatus ID. Resolution and uncertainty are in the instrument's output units. Dynamic probes need a mechanics run.",
                         record(id=ID,target=ID,type=choice("force_sensor","accelerometer","gyroscope","thermometer","pressure_gauge"),
                                resolution={"type":"number","minimum":0},uncertainty={"type":"number","minimum":0}),
                         _attach_probe, 320, "entities"),
    "setGravity": Tool("Set the global gravity vector in m/s², Y up.",
                       record(gravity=vector()), lambda args:{"environment":args}, 200),
    "voltmeter": Tool("Connect a virtual voltmeter between two named nodes in an existing circuit.",
                      record(id=ID,circuit=ID,positive={"type":"string","maxLength":32},
                             negative={"type":"string","maxLength":32},resolution={"type":"number","minimum":0}),
                      _volt_meter, 260),
}

OUTLINE_SCHEMA = record(steps={"type": "array", "minItems": 1, "maxItems": 6,
                               "items": record(tool=choice(*TOOLS), goal={"type": "string", "maxLength": 180})},
                        note={"type": "string", "maxLength": 240})


def prepare_tool_step(world, name, arguments):
    """Validate one tool and return a draft; the source world stays intact."""
    tool = TOOLS.get(name)
    if tool is None:
        raise ValueError(f"Unknown construction tool: {name}")
    jsonschema.validate(arguments, tool.schema)
    return prepare_composition(world, tool.build_edit(arguments))


def prepare_tool_sequence(world, params):
    schema = record(steps={"type":"array","minItems":1,"maxItems":8,
                           "items":record(tool=choice(*TOOLS), args={"type":"object"})})
    jsonschema.validate(params, schema)
    changes = []
    for i, step in enumerate(params["steps"], 1):
        try:
            world, counts = prepare_tool_step(world, step["tool"], step["args"])
            changes.append({"tool": step["tool"], "changes": counts})
        except (ValueError, jsonschema.ValidationError) as exc:
            message = exc.message if isinstance(exc, jsonschema.ValidationError) else str(exc)
            raise ValueError(f"Construction step {i} ({step['tool']}): {message[:260]}") from None
    return world, changes
