"""Compile explicit component-terminal wiring to the authoritative DC netlist."""
from .construction_tools import ID, NUMBER, POSITIVE, choice, record


PIN = record(part=ID, terminal=choice("a", "b"))
PARTS = [
    record(id=ID, mount=ID, type=choice("source"), volts=NUMBER),
    record(id=ID, mount=ID, type=choice("resistor"), ohms=POSITIVE),
    record(id=ID, mount=ID, type=choice("lamp"), ohms=POSITIVE),
    record(id=ID, mount=ID, type=choice("switch"), closed={"type":"boolean"}),
]
TERMINAL_CIRCUIT = record(
    id=ID,
    experimentId=ID,
    ground=PIN,
    parts={"type":"array","minItems":2,"maxItems":16,"items":{"oneOf":PARTS}},
    wires={"type":"array","minItems":1,"maxItems":48,"items":record(a=PIN,b=PIN)},
)


def terminal_edit(args):
    parts = args["parts"]
    identifiers = [part["id"] for part in parts]
    if len(set(identifiers)) != len(parts):
        raise ValueError("Use distinct part IDs")
    terminals = {(key, pin) for key in identifiers for pin in ("a", "b")}
    parent = {pin:pin for pin in terminals}

    def root(pin):
        while parent[pin] != pin:
            pin = parent[pin]
        return pin

    def key(value):
        pin = value["part"],value["terminal"]
        if pin not in terminals:
            raise ValueError(f"Wire references unknown part {value['part']}")
        return pin

    for wire in args["wires"]:
        a,b = sorted((root(key(wire["a"])), root(key(wire["b"]))))
        parent[b] = a
    zero = root(key(args["ground"]))
    groups = sorted({root(pin) for pin in terminals}-{zero})
    node = {zero:"0", **{pin:f"junction_{i}" for i,pin in enumerate(groups,1)}}
    output = []
    for part in parts:
        name = part["id"]
        n1,n2 = (node[root((name,pin))] for pin in ("a","b"))
        if n1==n2:
            raise ValueError(f"Both terminals of {name} were joined by wires. Keep them on distinct electrical junctions.")
        kind = part["type"]
        item = {"id":name,"entityId":part["mount"],"n1":n1,"n2":n2,
                "type":{"source":"V","resistor":"R","lamp":"LAMP","switch":"SW"}[kind]}
        if kind=="switch":
            item.update(closed=part["closed"],value=.01)
        else:
            item["value"] = part["volts"] if kind=="source" else part["ohms"]
        output.append(item)
    return {"upsert":{"circuits":[{"id":args["id"],"components":output}],
        "experiments":[{"id":args["experimentId"],"model":"circuitDC","circuitId":args["id"]}]}}
