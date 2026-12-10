"""Bounded, read-only orchestration over the shared world and Python solvers."""
from __future__ import annotations

import copy
import hashlib
import json
import re
import time
from graphlib import CycleError, TopologicalSorter

from jsonschema import Draft202012Validator

from .quantities import convert_unit, parse_unit
from .science_capabilities import CAPABILITIES

MAX_NODES = 12
MAX_PLAN_BYTES = 72000
MAX_RESULT_BYTES = 120000
MAX_OUTPUT_BYTES = 420000
SCHEMA = "rdbg.science-graph.v1"
TOKEN = r"[A-Za-z][A-Za-z_0-9]{0,31}"
REF = re.compile(rf"({TOKEN})((?:\.[A-Za-z_][A-Za-z_0-9]{{0,79}}|\[[0-9]{{1,6}}\])*)")
PATH = re.compile(r"\.([A-Za-z_][A-Za-z_0-9]*)|\[([0-9]+)\]")


def encode(data):
    return json.dumps(data, allow_nan=False, separators=(",", ":"), sort_keys=True).encode()


def catalog():
    return {"schema": SCHEMA, "maxNodes": MAX_NODES, "tools": [tool.manifest(name) for name, tool in CAPABILITIES.items()]}


def _parse(value):
    match = REF.fullmatch(value) if isinstance(value, str) and len(value) <= 180 else None
    if not match:
        raise ValueError("Use references such as node.field[0]")
    return match[1], [key or int(index) for key, index in PATH.findall(match[2])]


def _references(value, index, parents, depth=0):
    if depth > 16:
        raise ValueError("Graph arguments cannot exceed 16 levels")
    if isinstance(value, list):
        for item in value:
            _references(item, index, parents, depth+1)
    if isinstance(value, dict):
        if "$ref" in value:
            if len(value) != 1:
                raise ValueError("A reference object must contain only $ref")
            parent, _ = _parse(value["$ref"])
            if parent not in index:
                raise ValueError(f"Unknown referenced node {parent}")
            parents.add(parent)
        else:
            for item in value.values():
                _references(item, index, parents, depth+1)


def compile_graph(plan, capabilities=CAPABILITIES):
    if not isinstance(plan, dict) or set(plan) - {"schema", "objective", "nodes", "strictUnits", "budgetMs"}:
        raise ValueError("Supply a scientific graph with objective, nodes and optional strictUnits or budgetMs")
    if plan.get("schema") != SCHEMA or len(encode(plan)) > MAX_PLAN_BYTES:
        raise ValueError(f"Use {SCHEMA} and keep the graph below {MAX_PLAN_BYTES} bytes")
    objective, nodes = plan.get("objective"), plan.get("nodes")
    if not isinstance(objective, str) or not objective.strip() or len(objective) > 600:
        raise ValueError("Provide a scientific objective of 1–600 characters")
    if not isinstance(nodes, list) or not 1 <= len(nodes) <= MAX_NODES:
        raise ValueError(f"Provide 1–{MAX_NODES} nodes")
    budget = plan.get("budgetMs", 5000)
    if type(budget) is not int or not 1 <= budget <= 15000 or type(plan.get("strictUnits", False)) is not bool:
        raise ValueError("Use a wall budget of 1–15,000 ms and a boolean strictUnits flag")
    index = {}
    for node in nodes:
        if not isinstance(node, dict) or set(node) - {"id", "tool", "args", "dependsOn", "evidenceIds", "requireVerifiedInputs"}:
            raise ValueError("A node needs id, tool and args, with optional dependencies, evidence and verification requirement")
        key, tool = node.get("id"), node.get("tool")
        if not isinstance(key, str) or not re.fullmatch(TOKEN, key) or key in index:
            raise ValueError("Node IDs must be distinct identifiers of up to 32 characters")
        if not isinstance(tool, str) or tool not in capabilities or not isinstance(node.get("args"), dict):
            raise ValueError(f"Node {key} needs a registered tool and object arguments")
        if type(node.get("requireVerifiedInputs", False)) is not bool:
            raise ValueError(f"Node {key} verification requirement must be boolean")
        for field in ("dependsOn", "evidenceIds"):
            refs = node.get(field, [])
            if not isinstance(refs, list) or len(refs) > MAX_NODES or any(not isinstance(x, str) or len(x) > 80 for x in refs):
                raise ValueError(f"Node {key} has invalid {field}")
        index[key] = node
    parents = {}
    for key, node in index.items():
        edges = set(node.get("dependsOn", []))
        _references(node["args"], index, edges)
        if edges - index.keys():
            raise ValueError(f"Node {key} depends on an unknown node")
        parents[key] = sorted(edges)
    try:
        return index, parents, list(TopologicalSorter(parents).static_order()), budget
    except CycleError as exc:
        raise ValueError("The scientific graph contains a dependency cycle") from exc


def _from_result(value, source, target, path):
    unit = target.get("x-unit")
    source_unit = source.get("x-unit")
    if unit:
        if not source_unit:
            raise ValueError(f"{path} requires a reference with a declared {unit} output unit")
        return convert_unit(value, source_unit, unit)
    if source_unit and target.get("type") == "number":
        raise ValueError(f"{path} has no unit contract for a {source_unit} reference")
    if isinstance(value, list) and "items" in target:
        return [_from_result(item, source.get("items", {}), target["items"], f"{path}[{i}]")
                for i, item in enumerate(value)]
    if isinstance(value, dict) and "properties" in target:
        return {key: _from_result(item, source.get("properties", {}).get(key, {}),
                                  target["properties"].get(key, {}), f"{path}.{key}") for key, item in value.items()}
    return copy.deepcopy(value)


def _value(value, schema, trusted, strict, assumptions, path, channels):
    expected_unit = schema.get("x-unit")
    if isinstance(value, dict) and "$ref" in value:
        node, steps = _parse(value["$ref"])
        root, source_schema = trusted[node]
        current = root
        for step in steps:
            if isinstance(step, int) and isinstance(current, list) and step < len(current):
                current = current[step]
                source_schema = source_schema.get("items", {})
            elif isinstance(step, str) and isinstance(current, dict) and step in current:
                current = current[step]
                source_schema = source_schema.get("properties", {}).get(step, {})
            else:
                raise ValueError(f"Result reference {value['$ref']} has no such path")
        if schema.get("x-compareChannel") and source_schema.get("x-unitField"):
            channels.append(root[source_schema["x-unitField"]])
        return _from_result(current, source_schema, schema, path)
    if expected_unit and isinstance(value, dict) and set(value) == {"value", "unit"}:
        if type(value["value"]) not in (float, int) or not isinstance(value["unit"], str) or len(value["unit"]) > 40:
            raise ValueError(f"{path} needs a numeric value and a unit")
        return convert_unit(value["value"], value["unit"], expected_unit)
    if expected_unit and type(value) in (float, int):
        if strict:
            raise ValueError(f"{path} requires an explicit unit convertible to {expected_unit}")
        field = re.sub(r"\[[0-9]+\]", "[]", path)
        assumption = f"{field} treated as {expected_unit}"
        if assumption not in assumptions:
            assumptions.append(assumption)
    if isinstance(value, dict):
        properties = schema.get("properties", {})
        additional = schema.get("additionalProperties", {})
        return {key: _value(item, properties.get(key, additional if isinstance(additional, dict) else {}),
                            trusted, strict, assumptions, f"{path}.{key}", channels) for key, item in value.items()}
    if isinstance(value, list):
        return [_value(item, schema.get("items", {}), trusted, strict, assumptions, f"{path}[{i}]", channels)
                for i, item in enumerate(value)]
    return value


def _check_contract(value, schema):
    error = next(Draft202012Validator(schema).iter_errors(value), None)
    if error:
        raise ValueError(f"{error.json_path}: {error.message[:200]}")


def _evidence_links(node, args, tool, parents):
    evidence = node.get("evidenceIds", [])
    if tool.evidence_key:
        if evidence != [args[tool.evidence_key]]:
            raise ValueError(f"Evidence reader requires evidenceIds containing its exact {tool.evidence_key}")
    elif evidence:
        raise ValueError("Read evidence in a dedicated evidence node and reference its result")
    return sorted(set(evidence).union(*(parent.get("provenance", {}).get("evidenceIds", []) for parent in parents)))


def run_graph(plan, world, cancelled=lambda: False, *, capabilities=CAPABILITIES, clock=time.monotonic):
    index, dependencies, order, budget = compile_graph(plan, capabilities)
    started = clock()
    records, trusted, cache = {}, {}, {}
    output_bytes = 0
    for key in order:
        node, edges = index[key], dependencies[key]
        tool = capabilities[node["tool"]]
        record = {"id": key, "tool": node["tool"], "version": tool.version, "dependsOn": edges}
        records[key] = record
        if cancelled() or (clock()-started)*1000 >= budget:
            record.update(status="cancelled" if cancelled() else "budget_exhausted")
            continue
        blocked = [edge for edge in edges if edge not in trusted or (
            node.get("requireVerifiedInputs") and records[edge]["status"] != "verified"
        )]
        if blocked:
            record.update(status="blocked", reason="Required upstream result unavailable: "+", ".join(blocked))
            continue
        assumptions = list(tool.assumptions)
        phase = "input_contract"
        tick = clock()
        try:
            channels = []
            args = _value(node["args"], tool.input, trusted, plan.get("strictUnits", False), assumptions, "args", channels)
            if len(channels) > 1:
                specs = [parse_unit(unit) for unit in channels]
                if any(item.status != "declared" for item in specs) or any(
                    (item.dim, item.kind, item.scale, item.offset, item.pixel_power, item.time_power) !=
                    (specs[0].dim, specs[0].kind, specs[0].scale, specs[0].offset, specs[0].pixel_power, specs[0].time_power)
                    for item in specs[1:]
                ):
                    raise ValueError("Referenced observation channels require matching declared units")
            args_bytes = encode(args)
            if len(args_bytes) > MAX_PLAN_BYTES:
                raise ValueError("Resolved arguments exceed the node input budget")
            _check_contract(args, tool.input)
            phase = "evidence"
            evidence = _evidence_links(node, args, tool, [records[edge] for edge in edges])
            phase = "precondition"
            if tool.precondition:
                tool.precondition(args)
            cache_key = (node["tool"], tool.version, args_bytes) if tool.cacheable else None
            cached = cache_key is not None and cache_key in cache
            phase = "execution"
            if cached:
                result, verification = cache[cache_key]
            else:
                result = tool.run(args, world)
                if cancelled() or (clock()-started)*1000 >= budget:
                    record.update(status="cancelled" if cancelled() else "budget_exhausted")
                    continue
                phase = "output_contract"
                _check_contract(result, tool.output)
                size = len(encode(result))
                if size > MAX_RESULT_BYTES:
                    raise ValueError("Node result exceeds the output budget")
                verification = None
                if tool.verify:
                    try:
                        verification = tool.verify(args, result)
                        encode(verification)
                    except Exception as exc:
                        verification = {"passed": False, "diagnostic": str(exc)[:220]}
            size = len(encode(result))
            if output_bytes+size > MAX_OUTPUT_BYTES:
                record.update(status="budget_exhausted", reason="Graph result budget exhausted")
                continue
            if cancelled() or (clock()-started)*1000 >= budget:
                record.update(status="cancelled" if cancelled() else "budget_exhausted")
                continue
            output_bytes += size
            status = "verified" if verification and verification.get("passed") is True else (
                "verification_failed" if tool.verify else "unverified")
            record.update(status=status, result=result, verification=verification,
                          provenance={"class": tool.output_class, "evidenceIds": evidence, "assumptions": assumptions,
                                      "inputSha256": hashlib.sha256(args_bytes).hexdigest(), "cached": cached})
            if status != "verification_failed":
                trusted[key] = (result, tool.output)
                if cache_key is not None and not cached:
                    cache[cache_key] = (result, verification)
        except Exception as exc:
            record.update(status="failed", error={"stage": phase, "message": str(exc)[:330]})
        finally:
            record["elapsedMs"] = round((clock()-tick)*1000, 2)
    statuses = [record["status"] for record in records.values()]
    status = ("cancelled" if "cancelled" in statuses else "budget_exhausted" if "budget_exhausted" in statuses else
              "complete" if len(trusted) == len(records) else "partial" if trusted else "failed")
    return {"schema": "rdbg.science-run.v1", "objective": plan["objective"], "status": status, "nodes": list(records.values()),
            "elapsedMs": round((clock()-started)*1000, 2),
            "verificationScope": "Numerical checks apply to the declared models and inputs. They do not establish physical validity."}
