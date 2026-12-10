"""Interactive DC devices resolved to the existing circuit solver."""
from collections import defaultdict, deque

from .solvers.circuits import parse_netlist, solve_circuit_dc


def _adapt(parts, check_open=False):
    mapped = []
    for part in parts:
        kind = part.get("type")
        if kind == "SW" and type(part.get("closed")) is not bool:
            raise ValueError("Switch state must be open or closed")
        if kind in {"SW","LAMP"}:
            value = part.get("value")
            if type(value) not in (float,int) or not 1e-6 <= value <= 1e12:
                raise ValueError("Switch on-resistance and lamp resistance must be positive finite ohms")
            if kind == "SW" and not (part["closed"] or check_open):
                continue
            part = {**part,"type":"R"}
        mapped.append(part)
    return mapped


def validate_devices(parts, entities):
    mapped, _, _ = parse_netlist(_adapt(parts, check_open=True))
    if len({part["id"] for part in mapped}) != len(mapped):
        raise ValueError("Circuit contains duplicate component IDs")
    bound = [part["entityId"] for part in parts if part.get("entityId")]
    if not set(bound).issubset(entities) or len(bound) != len(set(bound)):
        raise ValueError("Circuit devices require distinct existing mounts")


def solve_devices(parts):
    if not any(part.get("type") in {"SW","LAMP"} for part in parts):
        return solve_circuit_dc(parts)
    active = _adapt(parts)
    adjacency = defaultdict(set)
    for part in active:
        a,b = str(part["n1"]),str(part["n2"])
        if part["type"]!="I":
            adjacency[a].add(b)
            adjacency[b].add(a)
    reachable = {"0"}
    remaining = deque(["0"])
    while remaining:
        for node in adjacency[remaining.popleft()]-reachable:
            reachable.add(node)
            remaining.append(node)
    connected = [part for part in active if str(part["n1"]) in reachable and str(part["n2"]) in reachable]
    floating = [part for part in active if part not in connected]
    if any(part["type"] not in {"R","C"} for part in floating):
        raise ValueError("The interactive DC circuit contains a source or nonlinear device without a ground reference")
    result = solve_circuit_dc(connected) if connected else {"nodeVoltages":{"0":0},"branchCurrents":{},"powerWatts":{},"kclMaxResidualAmps":0}
    result["devices"] = [
        {"id":part["id"],"entityId":part.get("entityId"),"type":part["type"],
         **({"closed":part["closed"]} if part["type"]=="SW" else {}),
         "currentA":result["branchCurrents"].get(part["id"],0.0),
         "powerW":result["powerWatts"].get(part["id"],0.0)}
        for part in parts if part["type"] in {"SW","LAMP"}
    ]
    result["floatingNodes"] = sorted({str(part[key]) for part in floating for key in ("n1","n2")})
    result["scope"] = "A closed switch has the specified on-resistance. Lamp brightness follows simulated resistive power. Filament heating and transients are outside this model."
    return result
