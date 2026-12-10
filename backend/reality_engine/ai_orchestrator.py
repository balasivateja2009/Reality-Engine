"""Provider-independent AI orchestration layer with JSON-Schema validation, compact world context,
multi-step dependency tracking, and deterministic offline fallback."""
from __future__ import annotations
import json
import copy
import os
import uuid
from pathlib import Path
from typing import Any, Dict, Optional
import jsonschema

from .creation import create_world_from_prompt, modify_world_from_prompt
from .composition import compose, experiment_call, prepare_composition, world_digest
from .circuit_devices import solve_devices
from .electrothermal import simulate_heating
from .visualization import compute_view
from .construction_tools import TOOLS, choice, record, prepare_tool_sequence
from .planner_contract import PLANNER_ACTIONS, PLANNER_INSTRUCTIONS
from .providers import Connection
from .debugger import diagnose_discrepancy, compare_world_observation
from .equations import solve_ode_system, fit_nonlinear_model, symbolic_analyze
from .instruments import sample_instrument
from .reconstruction import reconstruction_to_world, analyze_video_tracking, tracking_to_world
from .scene_evidence import annotate_media, measured_proxy, media_record, summarize_media
from .science_graph import catalog as science_catalog, compile_graph, run_graph
from .studies import record_run
from .validation import validate_geometry
from .solvers.assemblies import simulate_rotary_drive, simulate_serial_arm
from .solvers.contact import simulate_contact
from .solvers import (
    simulate_mechanics, compare_experiment_branches,
    solve_circuit_dc, solve_circuit_ac, solve_circuit_transient,
    solve_heat_1d, solve_thermal_lumped, solve_ideal_gas, solve_fluid_statics,
    solve_wave_1d, solve_optics_snell, trace_optical_bench, solve_lorentz_motion,
)
from .world import WorldSession, summarize_world_for_ai, world_optical_elements
from .workflows import advance_workflow, find_workflow, public_workflow

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "schemas" / "rdbg.ai-command.v1.schema.json"


def validate_ai_envelope(envelope: Dict[str, Any]) -> Dict[str, Any]:
    with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
        jsonschema.validate(instance=envelope, schema=json.load(f))
    return envelope


class AIOrchestrator:
    def __init__(self, session: WorldSession, planner_adapters=None):
        self.session = session
        self.planner_adapters = dict(planner_adapters or {})
        self.last_simulation: Optional[Dict[str, Any]] = None
        self.simulation_digest = None

    def _mechanics_digest(self):
        world = self.session.world
        return world_digest({key:world[key] for key in ("id","environment","physicalLaws","regions","entities","constraints")})

    def current_simulation(self):
        if self.last_simulation is not None and self.simulation_digest == self._mechanics_digest():
            return self.last_simulation
        return None

    def provider_capabilities(self) -> Dict[str, Any]:
        return {
            "offline": {"available": True, "external": False, "description": "Deterministic planner, multiphysics solvers, MNA circuits, optical bench, OpenCV tracking & validation"},
            "openai": {"available": bool(os.environ.get("OPENAI_API_KEY")), "external": True, "model": os.environ.get("OPENAI_MODEL", "gpt-4o-mini")},
            "anthropic": {"available": bool(os.environ.get("ANTHROPIC_API_KEY")), "external": True, "model": os.environ.get("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest")},
            "gemini": {"available": bool(os.environ.get("GEMINI_API_KEY")), "external": True, "model": os.environ.get("GEMINI_MODEL", "gemini-2.0-flash")},
            "ollama": {"available": bool(os.environ.get("OLLAMA_HOST")), "external": False, "model": os.environ.get("OLLAMA_MODEL", "qwen2.5:7b")},
            "local-chat": {"available": False, "external": False, "description": "Configurable local Chat Completions server"},
            **{name: {"available": True, "model": name} for name in self.planner_adapters},
        }

    def world_context(self) -> Dict[str, Any]:
        context = summarize_world_for_ai(self.session.world, self.session.selected_ids)
        context["attachedEvidence"] = [summarize_media(record) for record in self.session.world["evidence"]
                                        if record.get("kind")=="media"][-4:]
        context["visualizations"] = self.session.world["visualizations"]
        context["recentObjectives"] = [item.get("objective","") for item in self.session.world["activity"][-3:]]
        for item in context["researchWorkflows"]:
            project = public_workflow(find_workflow(self.session.world, item["id"]))
            item["nextStep"] = project["nextStep"]
            if project["steps"]:
                result = project["steps"][-1]["result"]
                item["latestResult"] = {key: result[key] for key in (
                    "decision", "holdoutRMSE", "tolerance", "leadingHypothesis", "recommendedMeasurement",
                    "sizeM", "voxelCount",
                ) if key in result}
        return context

    def plan_offline(self, prompt: str) -> Dict[str, Any]:
        low, req_id = prompt.lower().strip(), uuid.uuid4().hex[:12]
        mod_cues = ("set gravity", "change gravity", "moon gravity", "mars gravity", "zero gravity", "add a ", "add an ", "attach ", "spawn ", "set mass", "double ", "halve ", "reduce damping", "move ", "set temperature", "branch ")
        if any(k in low for k in mod_cues):
            return validate_ai_envelope({
                "schema": "rdbg.ai-command.v1", "requestId": req_id,
                "summary": "Incremental selection/context-aware world modification",
                "commands": [
                    {"id": "mod1", "action": "world.modify", "params": {"instruction": prompt}},
                    {"id": "sim1", "action": "sim.mechanics", "params": {"durationSeconds": 4.0, "stepSeconds": 0.01}, "dependsOn": ["mod1"]},
                ],
            })
        return validate_ai_envelope({
            "schema": "rdbg.ai-command.v1", "requestId": req_id,
            "summary": "Construct physical world and execute deterministic solver",
            "commands": [
                {"id": "c1", "action": "world.create", "params": {"description": prompt}},
                {"id": "s1", "action": "sim.mechanics", "params": {"durationSeconds": 4.0, "stepSeconds": 0.01}, "dependsOn": ["c1"]},
            ],
        })

    def plan_with_provider(self, prompt: str, provider: str = "offline", *, connection=None, feedback=None,
                           include_science=False, evidence_frames=()) -> Dict[str, Any]:
        """Generate a structured plan using a selected provider."""
        if provider == "offline":
            return self.plan_offline(prompt)
        if not prompt.strip() or len(prompt) > 12000:
            raise ValueError("Provide an instruction of at most 12,000 characters")
        sys_prompt = PLANNER_INSTRUCTIONS
        context = {"objective": prompt, "worldSummary": self.world_context(), "priorExecutionFeedback": feedback}
        images = []
        if evidence_frames:
            if not isinstance(evidence_frames,list) or len(evidence_frames)>3:
                raise ValueError("Choose up to three attached frames for a planning request")
            for choice in evidence_frames:
                if not isinstance(choice,dict) or set(choice)!={"id","frame"} or type(choice["frame"]) is not int:
                    raise ValueError("Select a known frame from an attached file")
                media=media_record(self.session.world,choice["id"])
                if not 0<=choice["frame"]<len(media["frames"]):
                    raise ValueError("The selected evidence frame is not available")
                images.append(media["frames"][choice["frame"]]["previewJpeg"])
            context["providedFramesInOrder"]=evidence_frames
            sys_prompt+=" Treat visible components and relationships as hypotheses. Do not estimate metric dimensions from an uncalibrated image."
        if include_science:
            context["scientificCapabilities"] = science_catalog()
            context["scientificEvidence"] = {
                "sensors": [{key: item.get(key) for key in ("id", "subjectId", "inputSha256")}
                            for item in self.session.world["investigations"] if item.get("operation") == "sensor"
                            and item.get("result", {}).get("rows")],
                "registeredClouds": [{"id": item["entityId"], "sourceDigest": item["sourceDigest"]}
                                     for item in self.session.world["evidence"][:24]
                                     if isinstance(item, dict) and {"entityId", "sourceDigest"} <= item.keys()
                                     and item.get("frame", {}).get("calibrated") is True],
            }
        user_payload = json.dumps(context)
        try:
            if provider in self.planner_adapters:
                raw = self.planner_adapters[provider](sys_prompt, user_payload)
            else:
                schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
                schema["properties"].pop("baseWorldDigest", None)
                fields = schema["properties"]["commands"]["items"]["properties"]
                fields["action"]["enum"] = sorted(PLANNER_ACTIONS)
                fields["params"]["additionalProperties"] = True
                model = Connection(provider, connection)
                raw = model.plan(sys_prompt, user_payload, schema, image_frames=images) if images else model.plan(sys_prompt,user_payload,schema)
            return self.validate_planner_output(raw)
        except jsonschema.ValidationError as exc:
            raise ValueError(f"Plan schema rejected at {exc.json_path}: {exc.message[:280]}") from None

    def validate_planner_output(self, envelope, *, user_supplied=False):
        validate_ai_envelope(envelope)
        seen = set()
        draft = self.session.world
        composed = False
        advanced = set()
        graph_reviewed = False
        for command in envelope["commands"]:
            action = command["action"]
            if action not in PLANNER_ACTIONS:
                raise ValueError(f"Planner action {action} is outside the composition and experiment tools")
            if command["id"] in seen or not set(command.get("dependsOn", [])).issubset(seen):
                raise ValueError("Plan IDs must be unique and dependencies must precede their commands")
            seen.add(command["id"])
            if action in {"world.compose", "world.construct"}:
                if composed:
                    raise ValueError("Use one atomic world composition per plan")
                if action == "world.compose" and not user_supplied and command["params"].get("registerPointClouds"):
                    raise ValueError("Registration requires user-supplied calibrated evidence")
                prepare = prepare_composition if action == "world.compose" else prepare_tool_sequence
                draft, _ = prepare(draft, command["params"])
                composed = True
            if action == "world.runExperiment":
                self.resolve_experiment(draft, command["params"])
            if action == "math.visualize" and not any(item["id"]==command["params"].get("id") for item in draft["visualizations"]):
                raise ValueError("The mathematical view must exist before it is shown")
            if action == "reconstruct.annotate":
                draft=copy.deepcopy(draft)
                params=command["params"]
                annotations=annotate_media(draft,params)
                media_record(draft,params["evidenceId"])["annotations"]=annotations
            if action == "reconstruct.measuredProxy":
                if composed:
                    raise ValueError("Use one atomic world composition per plan")
                draft,_=prepare_composition(draft,measured_proxy(draft,command["params"]))
                composed=True
            if action == "science.runGraph":
                if graph_reviewed:
                    raise ValueError("Review one scientific graph per plan")
                compile_graph(command["params"])
                graph_reviewed = True
            if action == "workflow.advance":
                p = command["params"]
                if set(p) != {"workflowId", "expectedStep"} or not isinstance(p.get("workflowId"), str):
                    raise ValueError("Workflow advance requires a workflowId and expectedStep")
                if p["workflowId"] in advanced:
                    raise ValueError("Use one advance per research workflow in a reviewed plan")
                current = public_workflow(find_workflow(draft, p["workflowId"]))
                if current["nextStep"] is None or current["nextStep"] != p["expectedStep"]:
                    raise ValueError("Workflow next step does not match the requested operation")
                advanced.add(p["workflowId"])
        return {**envelope, "baseWorldDigest": world_digest(self.session.world)}

    def plan_increment(self, prompt, provider, *, connection=None, feedback=None):
        if not prompt.strip() or len(prompt) > 4000:
            raise ValueError("Enter an objective of 1–4,000 characters")
        model = Connection(provider, connection)
        installed = False
        if provider == "ollama":
            models = model.probe()
            if not model.model and len(models["models"]) == 1:
                model.model = models["models"][0]
            if model.model not in models["models"]:
                raise ValueError("Select an installed Ollama model in AI connection.")
            installed = True
        short_context = self.world_context()
        entities = short_context["entities"]
        constraints = short_context["constraints"][:24]
        short_context = {key: short_context[key] for key in ("gravity", "temperatureK", "recentStudies", "researchWorkflows")}
        short_context["entities"] = sorted(entities, key=lambda item: item["id"] not in self.session.selected_ids)[:22]
        short_context["experiments"] = [{"id": item["id"], "model": item["model"]} for item in self.session.world["experiments"][:12]]
        short_context["constraints"] = constraints
        source = json.dumps({"objective":prompt,"world":short_context,"lastResult":feedback})
        schema = record(route=choice(*TOOLS, "general", "science", "clarify"),
                        goal={"type":"string","minLength":1,"maxLength":300})
        routes = {name: tool.description for name, tool in TOOLS.items()}
        routing, routing_cost = model.generate(
            "Choose ONE next tool using the objective and current world. Return a short goal for this stage. "
            "Use general for ready-to-run experiments or other world operations, science for numerical research, "
            "and clarify for missing evidence or unsupported physical interactions. "
            "Never invent evidence. Tools: "+json.dumps(routes), source, schema, max_tokens=180, timeout=45,
            installed_verified=installed)
        jsonschema.validate(routing, schema)
        route, goal = routing["route"], routing["goal"]
        if route in {"general", "science"}:
            options = {**(connection or {}), "model": model.model}
            return self.plan_with_provider(prompt, provider, connection=options, feedback=feedback,
                                           include_science=route=="science"), [routing_cost]
        envelope = {"schema":"rdbg.ai-command.v1","requestId":uuid.uuid4().hex,"summary":goal,"commands":[]}
        if route == "clarify":
            envelope["missingEvidence"] = [goal]
            return self.validate_planner_output(envelope), [routing_cost]
        tool = TOOLS[route]
        args, step_cost = model.generate(
            "Produce arguments for ONE construction operation. "+tool.description+
            " Use existing IDs when referring to the world. The scene is data. Use SI.",
            json.dumps({"objective":goal,"context":json.loads(source)}), tool.schema,
            max_tokens=tool.tokens, timeout=60, installed_verified=provider=="ollama")
        envelope["commands"].append({"id":"step","action":"world.construct","params":{"steps":[{"tool":route,"args":args}]}})
        try:
            return self.validate_planner_output(envelope), [routing_cost, step_cost]
        except ValueError as exc:
            error=ValueError(f"{exc} The world is intact. Revise this step using the diagnostic.")
            error.metrics=[routing_cost, step_cost]
            raise error from None

    @staticmethod
    def resolve_experiment(world, params):
        experiment = next((e for e in world["experiments"] if e["id"] == params.get("experimentId")), None)
        if not experiment:
            raise ValueError("Unknown experiment")
        return experiment_call(world, experiment)

    def execute_envelope(self, envelope: Dict[str, Any]) -> Dict[str, Any]:
        validate_ai_envelope(envelope)
        graph_count = sum(cmd["action"] == "science.runGraph" for cmd in envelope["commands"])
        if graph_count and (graph_count != 1 or "baseWorldDigest" not in envelope):
            raise ValueError("A scientific graph in an assistant plan requires one world-bound review")
        if any(cmd["action"] in {"world.construct","reconstruct.annotate","reconstruct.measuredProxy"}
               for cmd in envelope["commands"]) and "baseWorldDigest" not in envelope:
            raise ValueError("Typed construction requires a world-bound review")
        if "baseWorldDigest" in envelope and envelope["baseWorldDigest"] != world_digest(self.session.world):
            raise ValueError("The world changed after planning; generate a fresh plan")
        results, ordered = {}, []
        for cmd in envelope["commands"]:
            cid, deps = cmd["id"], cmd.get("dependsOn") or []
            if any(d not in results or results[d]["status"] != "succeeded" for d in deps):
                rec = {"id": cid, "action": cmd["action"], "status": "blocked", "error": "Required parent command failed or missing"}
            else:
                try:
                    rec = {"id": cid, "action": cmd["action"], "status": "succeeded", "result": self._dispatch(cmd["action"], cmd["params"])}
                except Exception as exc:
                    rec = {"id": cid, "action": cmd["action"], "status": "failed", "error": str(exc)}
            results[cid] = rec
            ordered.append(rec)
        if envelope.get("objective") and ordered and "baseWorldDigest" in envelope:
            entry={"id":envelope["requestId"],"objective":envelope["objective"],"summary":envelope["summary"][:400],
                   "stages":[{"action":item["action"],"status":item["status"],
                              **({"error":item["error"][:300]} if item.get("error") else {})} for item in ordered]}
            self.session.world["activity"]=[*self.session.world["activity"],entry][-24:]
        return {"requestId": envelope["requestId"], "summary": envelope["summary"], "results": ordered, "worldId": self.session.world["id"]}

    def _dispatch(self, action: str, p: Dict[str, Any]) -> Any:
        if action == "reconstruct.annotate":
            annotations=annotate_media(self.session.world,p)
            self.session._snapshot("reconstruct.annotate")
            record=media_record(self.session.world,p["evidenceId"])
            record["annotations"]=annotations
            return {"evidence":summarize_media(record)}
        if action == "reconstruct.measuredProxy":
            self.last_simulation=None
            result=compose(self.session,measured_proxy(self.session.world,p))
            return {"changes":result["changes"],"createdEntityIds":[p["id"]]}
        if action == "world.construct":
            before = {item["id"] for item in self.session.world["entities"]}
            draft, changes = prepare_tool_sequence(self.session.world, p)
            selected = self.session.selected_ids
            self.session.replace_world(draft, "world.construct")
            known = {item["id"] for item in draft["entities"]}
            self.session.selected_ids = [key for key in selected if key in known]
            self.last_simulation = None
            return {"changes": changes, "createdEntityIds": sorted(known-before)}
        if action == "science.runGraph":
            result = {**run_graph(p, self.session.world), "worldDigest": world_digest(self.session.world)}
            recorded = record_run(self.session, "scientificGraph", p, result)
            return {**recorded, "diagnostics": {
                "studyId": recorded["study"]["id"], "status": result["status"],
                "nodes": [{"id": node["id"], "status": node["status"],
                           "verification": node.get("verification"), "error": node.get("error")}
                          for node in result["nodes"]],
            }}
        if action == "workflow.advance":
            if set(p) != {"workflowId", "expectedStep"}:
                raise ValueError("Workflow advance requires a workflowId and expectedStep")
            return advance_workflow(self.session, p["workflowId"], p["expectedStep"])
        if action == "world.compose":
            result = compose(self.session, p)
            self.last_simulation = None
            return result
        if action == "world.runExperiment":
            return self._dispatch(*self.resolve_experiment(self.session.world, p))
        if action == "world.create":
            return {"world": self.session.replace_world(create_world_from_prompt(p["description"]), label="ai.world.create")}
        if action == "world.loadTemplate":
            return {"world": self.session.load_template(p["template"])}
        if action == "world.modify":
            return modify_world_from_prompt(self.session, p["instruction"])
        if action == "world.addEntity":
            return self.session.add_entity(p)
        if action == "world.updateEntity":
            return self.session.update_entity(p["entityId"], p["patch"])
        if action == "world.removeEntity":
            self.session.remove_entity(p["entityId"]); return {"removed": p["entityId"]}
        if action == "world.setEnvironment":
            return self.session.set_environment(p)
        if action == "world.addRegion":
            return self.session.add_region(p)
        if action == "world.setPhysicalLaw":
            return self.session.set_physical_law(p)
        if action == "world.addConstraint":
            return self.session.add_constraint(p)
        if action == "world.addInstrument":
            return self.session.add_instrument(p)
        if action == "world.branch":
            return self.session.create_branch(p["name"], p.get("envPatch"), p.get("lawPatch"))
        if action == "world.compareBranches":
            return compare_experiment_branches(self.session.world, p.get("durationSeconds", 4.0), p.get("stepSeconds", 0.01), p.get("branchNames"))
        if action == "sim.mechanics":
            if any(link.get("type") in {"gearMesh", "shaft"} for link in self.session.world["constraints"]):
                raise ValueError("Free-body mechanics does not enforce fixed-axis gear relationships; run a rotaryDrive experiment.")
            self.last_simulation = simulate_mechanics(self.session.world, p.get("durationSeconds", 5.0), p.get("stepSeconds", 0.01), p.get("maxSamples", 250))
            self.simulation_digest = self._mechanics_digest()
            return self.last_simulation
        if action == "sim.solidContact":
            return simulate_contact(self.session.world,p.get("durationSeconds",3),p.get("stepSeconds",.004))
        if action == "sim.rotaryDrive":
            self.last_simulation = None
            return simulate_rotary_drive(self.session.world, p["experiment"])
        if action == "sim.serialArm":
            self.last_simulation = None
            return simulate_serial_arm(self.session.world, p["experiment"])
        if action == "sim.circuitDC":
            return solve_devices(p["components"])
        if action == "sim.circuitHeating":
            return simulate_heating(self.session.world,p["experiment"])
        if action == "sim.circuitAC":
            return solve_circuit_ac(p["components"], p["frequenciesHz"])
        if action == "sim.circuitTransient":
            return solve_circuit_transient(p["components"], p["durationSeconds"], p["stepSeconds"], p.get("initialNodeVoltages"))
        if action == "sim.heat1D":
            return solve_heat_1d(p["lengthMeters"], p["diffusivity"], p["durationSeconds"], p["initialTempK"], p["leftTempK"], p["rightTempK"], p.get("steps", 200))
        if action == "sim.thermalLumped":
            return solve_thermal_lumped(p["massKg"], p["specificHeat"], p["initialTempK"], p["ambientTempK"], p["areaM2"], p.get("convectionH", 10.0), p.get("emissivity", 0.0), p.get("heaterPowerW", 0.0), p.get("durationSeconds", 60.0))
        if action == "sim.idealGas":
            return solve_ideal_gas(p.get("pressurePa"), p.get("volumeM3"), p.get("moles"), p.get("temperatureK"))
        if action == "sim.fluidStatics":
            return solve_fluid_statics(p["fluidDensityKgM3"], p["depthM"], p.get("surfacePressurePa", 101325.0), p.get("gravity", 9.80665), p.get("submergedVolumeM3"), p.get("objectMassKg"))
        if action == "sim.wave1D":
            return solve_wave_1d(p["lengthMeters"], p["waveSpeed"], p["durationSeconds"], p["initialDisplacement"], p.get("initialVelocity"), p.get("steps", 400))
        if action == "sim.optics":
            return solve_optics_snell(p["n1"], p["n2"], p["incidentAngleDeg"])
        if action == "sim.opticalBench":
            elems = p.get("elements") or world_optical_elements(self.session.world)
            return trace_optical_bench(elems, p.get("rayFanAnglesDeg"))
        if action == "sim.electromagnetism":
            return solve_lorentz_motion(p["chargeC"], p["massKg"], p["pos0"], p["vel0"], p["E"], p["B"], p["durationSeconds"], p.get("samples", 201))
        if action == "instruments.sample":
            inst = p.get("instrument") or next((i for i in self.session.world["instruments"] if i["id"] == p.get("instrumentId")), None)
            if not inst:
                raise ValueError("Specify instrument object or valid instrumentId")
            return sample_instrument(inst, self.session.world, self.current_simulation())
        if action == "math.ode":
            return solve_ode_system(p["rhs"], p["initial"], p["tSpan"], p.get("parameters"), p.get("samples", 201), p.get("method", "RK45"))
        if action == "math.fit":
            return fit_nonlinear_model(p["expression"], p["pairs"], p["initial"], p.get("bounds"))
        if action == "math.symbolic":
            return symbolic_analyze(p["expression"], p.get("variable", "x"), p.get("variables"), p.get("at"))
        if action == "math.visualize":
            view = next((item for item in self.session.world["visualizations"] if item["id"]==p.get("id")),None)
            if view is None:
                raise ValueError("Choose an existing mathematical view")
            return compute_view(view)
        if action == "reconstruct.videoTrack":
            tr = analyze_video_tracking(p["videoPath"], p.get("frameStride", 3), p.get("maxDistancePx", 80.0), p.get("maxMissedFrames", 8), p.get("metersPerPixel"))
            if p.get("loadIntoWorld", True):
                wres = tracking_to_world(tr, p.get("name", "Tracked Video Scene"))
                self.session.replace_world(wres["world"], label="ai.reconstruct.videoTrack")
                tr["worldConversion"] = wres
            return tr
        if action == "reconstruct.validateGeometry":
            return validate_geometry(p["reconstructedPoints"], p["referencePoints"], p.get("unit"), p.get("calibrated", False), p.get("instrumentStdUncertainty", 0.0))
        if action == "reconstruct.toWorld":
            res = reconstruction_to_world(p["points"], p.get("calibrated", False), p.get("name", "Reconstructed Object"))
            self.session.replace_world(res["world"], label="ai.reconstruct.toWorld")
            return res
        if action == "diagnose.discrepancy":
            return diagnose_discrepancy(p["observed"], p["expected"])
        if action == "diagnose.compareWorld":
            return compare_world_observation(self.session.world, p["observed"], p["durationSeconds"], p.get("stepSeconds", 0.01), p.get("axis", "y"))
        raise ValueError(f"Unsupported action: {action}")
