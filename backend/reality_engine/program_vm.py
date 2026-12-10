"""Bounded, declarative scientific programs over the existing world and solvers."""
from __future__ import annotations

import copy
import json
import math
import re
from dataclasses import dataclass
from typing import Callable

import jsonschema

from .ai_orchestrator import AIOrchestrator
from .composition import EDIT_SCHEMA
from .construction_tools import ID, TOOLS, choice, prepare_tool_step, record
from .scene_evidence import ANNOTATION_SCHEMA, MEASURED_PROXY_SCHEMA
from .primitive_fit import fit_sphere
from .science_capabilities import CAPABILITIES, prediction_input
from .science_graph import SCHEMA as GRAPH_SCHEMA, _value, run_graph
from .terminal_circuits import TERMINAL_CIRCUIT, terminal_edit
from .visualization import VIEW_SCHEMA
from .workflows import advance_workflow, create_workflow, equipment_edit, registered_cloud_snapshot
from .world import WorldSession

VERSION = "rdbg.program.v1"
MAX_STEPS = 20
MAX_ARGUMENT_BYTES = 72_000
MAX_RESULT_BYTES = 260_000
OBJECT = {"type":"object"}
RECORD_ID = {"type":"string","pattern":"^[0-9a-f]{32}$"}


def encode(value):
    return json.dumps(value,sort_keys=True,separators=(",",":"),allow_nan=False).encode("utf-8")


class OperationError(ValueError):
    def __init__(self, category, message, path=None):
        super().__init__(message)
        self.category = category
        self.path = path

    def report(self):
        return {"category":self.category,"message":str(self)[:420],**({"path":self.path} if self.path else {})}


@dataclass(frozen=True)
class Operation:
    purpose: str
    schema: dict
    execute: Callable
    effect: str = "read"
    output: dict | None = None
    notes: tuple = ()
    verify: str | None = None
    agent_required: tuple = ()
    agent_schema: dict | None = None

    def model_input(self):
        if self.agent_schema is not None:
            return self.agent_schema
        return {**self.schema,"required":list(self.agent_required)} if self.agent_required else self.schema

    def contract(self, key):
        return {"id":key,"version":1,"purpose":self.purpose,"input":self.schema,"output":self.output or OBJECT,
                "effect":self.effect,"preconditions":list(self.notes),"verification": self.verify,
                **({"agentInput":self.model_input()} if self.agent_required or self.agent_schema else {}),
                "errors":["argument_schema","precondition","unsupported","numerical","budget"],
                "argumentByteLimit":MAX_ARGUMENT_BYTES,"resultByteLimit":MAX_RESULT_BYTES}


def action(name):
    def execute(engine, args, stop):
        envelope = {"schema":"rdbg.ai-command.v1","requestId":"operation","summary":name,
                    "commands":[{"id":"step","action":name,"params":args}]}
        engine.validate_planner_output(envelope)
        result = engine._dispatch(name,args)
        if name=="world.compose":
            return {"changes":result["changes"]}
        return result
    return execute


def construction(name):
    def build(engine,args,stop):
        before={entity["id"] for entity in engine.session.world["entities"]}
        draft,changes=prepare_tool_step(engine.session.world,name,args)
        engine.session.replace_world(draft,name)
        engine.last_simulation=None
        return {"changes":changes,"createdEntityIds":sorted({item["id"] for item in draft["entities"]}-before)}
    return build


def inspect_world(engine,args,stop):
    context=engine.world_context()
    world=engine.session.world
    return {"worldId":world["id"],"name":world["name"],"units":"SI, world Y up",
            "entities":context["entities"][:18],"constraints":context["constraints"][:18],
            "experiments":[{"id":item["id"],"model":item["model"]} for item in world["experiments"][:16]],
            "circuits":[{"id":item["id"],"parts":[{"id":part["id"],"type":part["type"],
                "n1":part["n1"],"n2":part["n2"]} for part in item["components"][:16]]} for item in world["circuits"][:6]],
            "instruments":[{"id":item["id"],"type":item["type"]} for item in world["instruments"][:14]],
            "mathematicalViews":[{"id":item["id"],"model":item["model"]} for item in world["visualizations"][:14]],
            "evidence":[{"id":item.get("id"),"name":item.get("name"),"entityId":item.get("entityId"),
                         "digest":item.get("sourceDigest"),"studyId":item.get("studyId")} for item in world["evidence"][-12:]],
            "recentStudies":context["recentStudies"],"researchWorkflows":context["researchWorkflows"][:8],
            "gravity":context["gravity"],"temperatureK":context["temperatureK"]}


def scientific(name):
    def execute(engine,args,stop):
        report=run_graph({"schema":GRAPH_SCHEMA,"objective":name,
                          "nodes":[{"id":"result","tool":name,"args":args}]},engine.session.world,stop)
        item=report["nodes"][0]
        if item["status"] in {"failed","blocked","verification_failed","budget_exhausted","cancelled"}:
            error=item.get("error",{})
            category="argument_schema" if error.get("stage")=="input_contract" else "numerical"
            if item["status"] in {"budget_exhausted","cancelled"}:
                category=item["status"]
            raise OperationError(category,error.get("message") or item.get("reason") or item["status"].replace("_"," "))
        applied={key:value for key,value in args.items() if type(value) in (int,float,bool,str)}
        return {**item["result"],"appliedInputs":applied,"verification":item.get("verification"),
                "provenance":item.get("provenance")}
    return execute


def graph(engine,args,stop):
    result=run_graph(args,engine.session.world,stop)
    if result["status"] in {"failed","cancelled","budget_exhausted"}:
        failed=next((item for item in result["nodes"] if item.get("error")),None)
        raise OperationError("numerical",failed["error"]["message"] if failed else result["status"])
    from .studies import record_run
    return record_run(engine.session,"scientificGraph",args,result)["result"]


def compile_circuit(engine,args,stop):
    return action("world.compose")(engine,terminal_edit(args),stop)


def create_view(engine,args,stop):
    return action("world.compose")(engine,{"upsert":{"visualizations":[args]}},stop)


def define_experiment(engine,args,stop):
    return action("world.compose")(engine,{"upsert":{"experiments":[args]}},stop)


def define_function(engine,args,stop):
    create_view(engine,{"model":"function",**args},stop)
    return action("math.visualize")(engine,{"id":args["id"]},stop)


def add_ground(engine,args,stop):
    slope=math.radians(args["slopeDegrees"])
    entity={"id":args["id"],"name":args["name"],"isStatic":True,"kind":"surface",
            "geometry":{"type":"plane","normal":[-math.sin(slope),math.cos(slope),0],"offset":0},
            "pose":{"position":[0,args["elevationM"],0]},
            "material":{"preset":"concrete","friction":args["friction"],"restitution":args["restitution"]}}
    return action("world.compose")(engine,{"upsert":{"entities":[entity]}},stop)


def set_drag(engine,args,stop):
    return action("world.compose")(engine,{"upsert":{"entities":[{"id":args["id"],"dynamics":{
        "dragCoefficient":args["dragCoefficient"],"referenceAreaM2":args["referenceAreaM2"],
        "linearDrag":args["linearDragKgS"]}}]}},stop)


def bind_circuit_heating(engine,args,stop):
    settings=dict(args)
    experiment={key:settings.pop(key) for key in ("id","name","circuitId")}
    return define_experiment(engine,{**experiment,"model":"circuitHeating","params":settings},stop)


def open_investigation(engine,args,stop):
    project=create_workflow(engine.session,{"protocol":"modelInvestigation",**args})
    return {"workflowId":project["id"],"nextStep":project["nextStep"]}


def open_digitization(engine,args,stop):
    project=create_workflow(engine.session,{"protocol":"equipment",**args})
    return {"workflowId":project["id"],"nextStep":project["nextStep"]}


def advance_research(engine,args,stop):
    project=advance_workflow(engine.session,args["workflowId"],args["expectedStep"])["project"]
    return {"workflowId":project["id"],"nextStep":project["nextStep"],
            "research":project["steps"][-1]["result"]}


def place_digitized_equipment(engine,args,stop):
    edit,limitations=equipment_edit(engine.session.world,args["workflowId"])
    return {**action("world.compose")(engine,edit,stop),"limitations":limitations}


def fit_sphere_object(engine,args,stop):
    cloud=registered_cloud_snapshot(engine.session.world,args["cloudId"])
    if any(item["id"]==args["id"] for item in engine.session.world["entities"]):
        raise ValueError("Choose a new ID for the fitted sphere")
    result=fit_sphere(cloud["points"],args["toleranceM"])
    action("world.compose")(engine,{"upsert":{"entities":[{"id":args["id"],"name":args["name"],
        "geometry":{"type":"sphere","radius":result["radiusM"]},"pose":{"position":result["centerM"]},
        "kind":"reconstructed","isStatic":True,"epistemic":"inferred","dynamics":{"mass":None},
        "provenance":{"source":"held-out metric sphere fit","cloudId":cloud["entityId"],
                      "sourceDigest":cloud["sourceDigest"],"shapeFit":result}}]}},stop)
    return {"entityId":args["id"],**result}


OPERATIONS = {
    "inspect_world": Operation("Read the draft's exact current IDs, models, evidence and selected physical conditions.",record(),inspect_world),
    "edit_world": Operation("Edit shared entities, properties, relationships, models, environment or mathematical views.",
                            EDIT_SCHEMA,action("world.compose"),"draft",record(changes=OBJECT),
                            ("Use metre/kilogram/second units. Existing evidence registration needs a calibrated user pathway.",)),
    "wire_circuit": Operation("Join electrical terminals in a DC network; the engine assigns junction names.",
                              TERMINAL_CIRCUIT,compile_circuit,"draft",record(changes=OBJECT),
                              ("Create each mount first. Switch: 0.01 Ω when closed and open circuit when off. Lamp: fixed resistance.",)),
    "define_view": Operation("Associate a mathematical expression or supported quantum state with an editable view.",
                              VIEW_SCHEMA,create_view,"draft",record(changes=OBJECT)),
    "define_function": Operation("Create and compute an editable function plot y=f(x) from an expression, domain and coefficients.",
        record(**{key:VIEW_SCHEMA["properties"][key] for key in ("id","name","expression","domain","parameters")}),
        define_function,"draft"),
    "bind_circuit_heating": Operation("Bind an electrical resistor to a lumped thermal experiment in its DC circuit.",
        record(id=ID,name=VIEW_SCHEMA["properties"]["name"],circuitId=ID,resistorId=ID,
               referenceTempK={"type":"number","minimum":1,"maximum":5000,"x-unit":"K"},
               initialTempK={"type":"number","minimum":1,"maximum":5000,"x-unit":"K"},
               maxTemperatureK={"type":"number","minimum":1,"maximum":5000,"x-unit":"K"},
               temperatureCoefficient={"type":"number","minimum":0},heatLossWPerK={"type":"number","minimum":0},
               durationSeconds={"type":"number","exclusiveMinimum":0,"maximum":3600,"x-unit":"s"}),
        bind_circuit_heating,"draft",record(changes=OBJECT),
        notes=("Resistor requires a mounted body with known mass and specific heat. The authored resistance is at the stated reference temperature.",)),
    "define_experiment": Operation("Bind a named experiment to physical objects, equations or explicitly applicable world conditions.",
        {"type":"object","required":["id","model","params"],"additionalProperties":False,"properties":{
            "id":ID,"name":{"type":"string","maxLength":100},"entityId":ID,"circuitId":ID,"viewId":ID,
            "model":choice("mechanics","solidContact","rotaryDrive","serialArm","thermalLumped","idealGas","fluidStatics","opticalBench","circuitDC","circuitHeating","visualization"),
            "params":OBJECT}},define_experiment,"draft",record(changes=OBJECT),
        ("The gas model accepts ambientPressure/ambientTemperature plus other state variables. Fluid depth requires vertical gravity and an explicit or regional density.",)),
    "run_experiment": Operation("Run a named model on the current draft.",record(experimentId=ID),
                                action("world.runExperiment"),notes=("Uses current world entities and model bindings.",)),
    "simulate_contact": Operation("Run solid primitive contacts, stacking and bouncing in the current world.",
        record(durationSeconds={"type":"number","exclusiveMinimum":0,"maximum":30,"x-unit":"s"},
               stepSeconds={"type":"number","exclusiveMinimum":0,"maximum":.008,"x-unit":"s"}),
        action("sim.solidContact")),
    "add_ground": Operation("Create an explicit physical ground or inclined plane, separate from the visual grid.",
        record(id=ID,name=VIEW_SCHEMA["properties"]["name"],elevationM={"type":"number","x-unit":"m"},
               slopeDegrees={"type":"number","exclusiveMinimum":-90,"exclusiveMaximum":90,
                             "description":"Use zero for a flat horizontal ground."},
               friction={"type":"number","minimum":0,"maximum":1},
               restitution={"type":"number","minimum":0,"maximum":1}),add_ground,"draft"),
    "set_drag": Operation("Set a body's drag coefficient, reference area and linear drag.",
        record(id=ID,dragCoefficient={"type":"number","minimum":0},referenceAreaM2={"type":"number","minimum":0,"x-unit":"m^2"},
               linearDragKgS={"type":"number","minimum":0,"x-unit":"kg/s"}),set_drag,"draft"),
    "show_view": Operation("Compute a saved mathematical visualization.",record(id=ID),action("math.visualize")),
    "sample_instrument": Operation("Read an existing probe or meter from its bound model.",record(instrumentId=ID),
                                   action("instruments.sample"),notes=("Motion probes require a recent mechanics result from this draft.",)),
    "run_science_graph": Operation("Run the typed scientific dependency graph with evidence and numerical checks.",
                                   OBJECT,graph,"draft",notes=("Use rdbg.science-graph.v1 and discover numerical capabilities first.",)),
    "annotate_evidence": Operation("Record image regions and proposed relationships for attached evidence.",
                                   ANNOTATION_SCHEMA,action("reconstruct.annotate"),"draft",
                                   notes=("Image annotations are hypotheses. They do not establish dimensions or material.",)),
    "place_measured_proxy": Operation("Place an editable evidence-linked box using independent measurements.",
                                       MEASURED_PROXY_SCHEMA,action("reconstruct.measuredProxy"),"draft",
                                       notes=("Annotate the component first. Use independently supplied dimensions.",)),
    "start_investigation": Operation("Start a persistent investigation of a model against existing sensor observations.",
        record(studyId=RECORD_ID,name={"type":"string","minLength":1,"maxLength":100},
               expression={"type":"string","minLength":1,"maxLength":300},
               nominal={"type":"object","minProperties":1,"maxProperties":6,"additionalProperties":{"type":"number"}},
               tolerance={"type":"number","exclusiveMinimum":0}),
        open_investigation,"draft",record(workflowId=RECORD_ID,nextStep=choice("fit")),
        notes=("Requires a retained sensor study. Tolerance uses the sensor's declared units.",)),
    "start_digitization": Operation("Start evidence fusion and equipment digitization from registered stationary scans.",
        record(name={"type":"string","minLength":1,"maxLength":100},
               entityIds={"type":"array","minItems":2,"maxItems":4,"uniqueItems":True,"items":ID},
               voxelM={"type":"number","x-unit":"m","minimum":.0001,"maximum":1},
               overlapDistanceM={"type":"number","x-unit":"m","minimum":.0001,"maximum":1}),
        open_digitization,"draft",record(workflowId=RECORD_ID,nextStep=choice("fuse")),
        notes=("Needs distinct metric scans of stationary equipment with compatible registration and overlap.",)),
    "advance_research": Operation("Run the next validated fit, holdout check, fusion, or bounds recovery.",
        record(workflowId=RECORD_ID,expectedStep=choice("fit","validate","fuse","digitize")),
        advance_research,"draft",record(workflowId=RECORD_ID,nextStep={"enum":["validate","digitize",None]},research=OBJECT)),
    "place_digitized_equipment": Operation("Place the completed equipment bounds as an editable model with source lineage.",
        record(workflowId=RECORD_ID),place_digitized_equipment,"draft",
        notes=("Requires completed fusion and bounds recovery. Function and unmeasured properties remain unknown.",)),
    "fit_sphere": Operation("Fit and place an editable sphere from a registered metric point cloud.",
        record(cloudId=ID,id=ID,name=VIEW_SCHEMA["properties"]["name"],
               toleranceM={"type":"number","minimum":1e-6,"maximum":.5,"x-unit":"m"}),
        fit_sphere_object,"draft",notes=("Requires non-planar coverage and held-out shape agreement.",)),
}
OPERATIONS.update({name:Operation(tool.description,tool.schema,construction(name),"draft",
                                 record(changes=OBJECT,createdEntityIds={"type":"array"}))
                   for name,tool in TOOLS.items()})
OPERATIONS.update({name.replace(".","_"):Operation(item.purpose,item.input,scientific(name),
        output={**item.output,"additionalProperties":True},notes=item.assumptions,verify=item.check,
        agent_required=("fluidDensityKgM3","depthM","surfacePressurePa","gravity") if name=="sim.fluidStatics" else (),
        agent_schema=prediction_input(explicit_uncertainty=True) if name=="compare.predictions" else None)
    for name,item in CAPABILITIES.items() if not item.evidence_key})


def catalog(query=""):
    def terms(value):
        value=re.sub(r"([a-z0-9])([A-Z])",r"\1 \2",value)
        words=re.findall(r"[a-zA-Z][a-zA-Z0-9]+",value.lower())
        geometric_forms={"spherical":"sphere","cylindrical":"cylinder","conical":"cone"}
        return {geometric_forms[word] if word in geometric_forms else
                word[:-3]+"y" if len(word)>4 and word.endswith("ies") else
                word[:-1] if len(word)>4 and word.endswith("s") else word for word in words}

    ignored={"for","the","to","of","in","with","and","use","run","using","on","from","report","result","one"}
    tokens=terms(query)-ignored
    candidates=list(OPERATIONS)
    if not tokens:
        return candidates
    def rank(key):
        tool=OPERATIONS[key]
        fields=terms(" ".join(tool.schema.get("properties",{})))-ignored
        purpose=terms(tool.purpose)-ignored
        return 4*len(terms(key)&tokens)+2*len(purpose&tokens)+len(fields&tokens)
    return sorted(candidates,key=rank,reverse=True)


def bounded(value, limit):
    try:
        if len(encode(value))>limit:
            raise OperationError("budget","The data exceeds the operation size limit")
    except (ValueError,TypeError,OverflowError,RecursionError) as exc:
        if isinstance(exc,OperationError):
            raise
        raise OperationError("argument_schema","Use finite, bounded JSON values") from None


def check_nesting(value, depth=0):
    if depth>14:
        raise OperationError("argument_schema","Arguments are nested too deeply")
    if isinstance(value,dict) and "$ref" in value:
        if len(value)!=1:
            raise OperationError("reference","A result reference contains only $ref")
    if isinstance(value,dict):
        for item in value.values():
            check_nesting(item,depth+1)
    elif isinstance(value,list):
        for item in value:
            check_nesting(item,depth+1)


class ProgramDraft:
    def __init__(self,world,completed=None,simulation=None):
        self.engine=AIOrchestrator(WorldSession(copy.deepcopy(world),max_history=1))
        self.completed=dict(completed or {})
        if simulation:
            self.engine.last_simulation=simulation
            self.engine.simulation_digest=self.engine._mechanics_digest()

    @property
    def world(self):
        return self.engine.session.world

    def step(self,name,args,step_id,stop=lambda:False,*,model=False):
        operation=OPERATIONS.get(name)
        if operation is None:
            raise OperationError("unsupported","Discover a supported operation before planning this step")
        bounded(args,MAX_ARGUMENT_BYTES)
        check_nesting(args)
        if name!="run_science_graph":
            trusted={key:(item["result"],OPERATIONS[item["operation"]].output or {})
                     for key,item in self.completed.items()}
            try:
                args=_value(args,operation.schema,trusted,False,[],"args",[])
            except (KeyError,IndexError,TypeError):
                raise OperationError("reference","Reference a field from a completed program step") from None
            except ValueError as exc:
                raise OperationError("argument_schema",str(exc)) from None
        bounded(args,MAX_ARGUMENT_BYTES)
        self.validate(args,operation.model_input() if model else operation.schema)
        original=self.world
        prior_simulation=self.engine.last_simulation
        prior_digest=self.engine.simulation_digest
        self.engine.session.world=copy.deepcopy(original)
        try:
            if stop():
                raise OperationError("cancelled","Cancelled before the operation")
            result=operation.execute(self.engine,args,stop)
            bounded(result,MAX_RESULT_BYTES)
            if operation.output:
                self.validate(result,operation.output,category="output_contract")
            if stop():
                raise OperationError("cancelled","Cancelled before accepting this operation")
        except Exception as exc:
            self.engine.session.world=original
            self.engine.last_simulation=prior_simulation
            self.engine.simulation_digest=prior_digest
            if isinstance(exc,OperationError):
                raise
            if isinstance(exc,jsonschema.ValidationError):
                raise OperationError("argument_schema",exc.message,exc.json_path) from None
            if isinstance(exc,(ValueError,KeyError)):
                raise OperationError("precondition",str(exc)) from None
            if isinstance(exc,(ArithmeticError,RuntimeError)):
                raise OperationError("numerical",str(exc)) from None
            raise
        self.completed[step_id]={"operation":name,"result":result}
        return result

    @staticmethod
    def validate(value,schema,category="argument_schema"):
        error=next(jsonschema.Draft202012Validator(schema).iter_errors(value),None)
        if error:
            raise OperationError(category,error.message,error.json_path)
