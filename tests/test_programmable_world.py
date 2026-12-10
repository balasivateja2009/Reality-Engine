"""Public contract checks for reference programs, repair and local state isolation."""
import json
import hashlib
import tempfile
import threading
import time
import unittest
from itertools import product
from math import exp
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import cv2
import numpy as np

from reality_engine.providers import Connection, ProviderError
from reality_engine.server import create_server


def instruction(step_id, operation, args):
    return {"id":step_id,"operation":operation,"args":args}


def body(key, x):
    return {"id":key,"parent":"","shape":"box","dimensions":[.10,.14,.13],
            "position":[x,.2,0],"mass":0,"anchored":True,"material":"plastic"}


class TestProgrammableWorld(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory=Path(folder.name)
        self.decisions=[]
        self.tool_prompts=[]
        self.tool_modes=[]
        self.allow_fallback=False
        self.entered=threading.Event()
        self.release=threading.Event()
        self.block=False
        def provider(*config):
            return self
        server,_,_=create_server("127.0.0.1",0,folder.name,personal=True,agent_provider_factory=provider)
        worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
        self.addCleanup(worker.join);self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        self.base=f"http://127.0.0.1:{server.server_port}"

    def agent_capabilities(self):
        return {"tools":True,"structured":True,"vision":True,"allowStructuredRepair":self.allow_fallback}

    def agent_turn(self,system,context,tools,**kwargs):
        self.tool_prompts.append(json.loads(context))
        self.tool_modes.append(kwargs["capabilities"]["tools"])
        if self.allow_fallback and kwargs["capabilities"]["tools"]:
            raise ProviderError("Unusable native reply",category="invalid_output")
        if self.block:
            self.entered.set()
            self.release.wait(5)
        selected=self.decisions.pop(0)
        assert selected["operation"] in tools, (selected,list(tools))
        return selected,{"prompt_eval_count":22,"eval_count":8,"wallSeconds":.01}

    def call(self,path,payload=None,expected=200):
        data=json.dumps(payload).encode() if payload is not None else None
        request=Request(self.base+"/api/"+path,data=data,headers={"Content-Type":"application/json"})
        try:
            with urlopen(request,timeout=8) as result:
                self.assertEqual(result.status,expected)
                return json.load(result)
        except HTTPError as result:
            with result:
                payload=json.load(result)
            self.assertEqual(result.code,expected,payload)
            return payload

    def start(self,steps,objective="Prepare a scientific objective"):
        return self.call("agent/start",{"objective":objective,"program":{"schema":"rdbg.program.v1","steps":steps}},202)["task"]

    def settled(self,task):
        until=time.monotonic()+8
        while time.monotonic()<until:
            current=self.call("agent/task?id="+task["id"])["task"]
            if current["status"] not in {"running","queued"}:
                return current
            time.sleep(.025)
        self.fail("Task did not settle")

    def world(self):
        return self.call("world")["world"]

    def test_reference_program_compiles_terminal_graph_verifies_power_and_undo(self):
        parts=[{"id":"cell","mount":"base","type":"source","volts":5.4},
               {"id":"gate","mount":"lever","type":"switch","closed":True},
               {"id":"indicator","mount":"housing","type":"lamp","ohms":8},
               {"id":"trim","mount":"trim","type":"resistor","ohms":2}]
        pin=lambda part,terminal:{"part":part,"terminal":terminal}
        links=[{"a":pin(a,i),"b":pin(b,j)} for a,i,b,j in [
            ("cell","a","gate","a"),("gate","b","indicator","a"),("indicator","b","trim","a"),("trim","b","cell","b")]]
        initial=self.world()
        task=self.settled(self.start([
            instruction("mounts","bodies",{"items":[body(name,x) for x,name in enumerate(("base","lever","housing","trim"))]}),
            instruction("network","wire_circuit",{"id":"signal","experimentId":"signalTest","ground":pin("cell","b"),"parts":parts,"wires":links}),
            instruction("results","run_experiment",{"experimentId":"signalTest"}),
        ],"Build a lamp signal with a controllable series switch and current-limiting resistor."))
        self.assertEqual(task["status"],"ready",task)
        self.assertEqual(self.world(),initial)
        applied=self.call("agent/apply",{"id":task["id"]})
        measured=next(item for item in applied["display"]["devices"] if item["id"]=="indicator")
        self.assertAlmostEqual(measured["powerW"], (5.4/10.01)**2*8)
        self.assertLess(applied["display"]["kclMaxResidualAmps"],1e-10)
        self.assertEqual(len(self.world()["entities"]),4)
        self.assertEqual(self.call("world/undo",{})["world"],initial)

    def test_program_links_computed_results_and_failed_stage_blocks_application(self):
        task=self.settled(self.start([
            instruction("gas","sim_idealGas",{"temperatureK":{"value":26.85,"unit":"degC"},"moles":1,"volumeM3":.025}),
            instruction("pressure","sim_fluidStatics",{"fluidDensityKgM3":900,"depthM":1.2,
                                                      "surfacePressurePa":{"$ref":"gas.pressurePa"}}),
        ],"Use an ideal gas calculation as the boundary condition for a liquid column."))
        self.assertEqual(task["status"],"ready",task)
        result=self.call("agent/apply",{"id":task["id"]})["display"]
        self.assertAlmostEqual(result["absolutePressurePa"],8.314462618*300/.025+900*9.80665*1.2)
        original=self.world()
        mismatch=self.settled(self.start([
            instruction("gas","sim_idealGas",{"temperatureK":300,"moles":1,"volumeM3":.025}),
            instruction("wrong","sim_idealGas",{"temperatureK":{"$ref":"gas.pressurePa"},"moles":1,"volumeM3":.025}),
        ]))
        self.assertEqual(mismatch["status"],"failed")
        self.assertIn("incompatible",mismatch["summary"].lower())
        broken=self.settled(self.start([
            instruction("mass","bodies",{"items":[body("an_part",1)]}),
            instruction("move","translate",{"id":"missing","delta":[1,0,0]}),
        ]))
        self.assertEqual(broken["status"],"failed")
        self.call("agent/apply",{"id":broken["id"]},400)
        self.assertEqual(self.world(),original)
        response=self.call("agent/start",{"objective":"execute unsupported source","program":{"schema":"rdbg.program.v1",
            "steps":[instruction("no","shell",{})]}},400)
        self.assertEqual(response["diagnostic"]["category"],"argument_schema")

    def test_fixture_repairs_and_resumes_without_repeating_accepted_operations(self):
        self.decisions=[
            {"operation":"bodies","args":{"items":[{**body("fixture",1),"dimensions":[.1]}]}},
            {"operation":"bodies","args":{"items":[body("fixture",1)]}},
            {"operation":"inspect_world","args":{}},
            {"operation":"finish","args":{"summary":"Constructed and inspected the anchored body."}},
        ]
        credentials={"provider":"ollama","connection":{"model":"fixture","apiKey":"fake-request-only"}}
        begun=self.call("agent/start",{**credentials,"objective":"Create a rigid body.","maxCalls":2},202)["task"]
        first=self.settled(begun)
        self.assertEqual(first["status"],"paused",first)
        self.assertEqual(first["successfulOperations"],1)
        self.assertEqual(first["metrics"]["repairs"],1)
        self.assertEqual(self.tool_prompts[1]["last"]["repairOnly"],"bodies")
        next_task=self.call("agent/resume",{**credentials,"id":begun["id"]},202)["task"]
        ready=self.settled(next_task)
        self.assertEqual(ready["status"],"ready",ready)
        self.assertEqual(ready["metrics"]["inputTokens"],88)
        self.assertEqual(self.world()["entities"],[])
        self.assertNotIn("fake-request-only", (self.directory/"_tasks"/(begun["id"]+".json")).read_text())
        self.call("agent/apply",{"id":begun["id"]})
        self.assertEqual(next(item for item in self.world()["entities"] if item["id"]=="fixture")["pose"]["position"],[1,.2,0])

    def test_author_defined_phase_portrait_recomputes_from_edited_coefficient(self):
        spec={"id":"exchange","name":"Two coupled concentrations","model":"phasePortrait",
              "rhs":["transfer * (y1 - y0)","transfer * (y0 - y1)"],
              "initial":[.2,1.4],"domain":[0,3],"axes":["Left (mol/L)","Right (mol/L)"],
              "parameters":{"transfer":.55}}
        task=self.settled(self.start([
            instruction("view","define_view",spec),instruction("run","show_view",{"id":"exchange"})
        ]))
        self.assertEqual(task["status"],"ready",task)
        first=self.call("agent/apply",{"id":task["id"]})["display"]
        self.assertTrue(first["verification"]["passed"])
        for left,right in first["rows"]:
            self.assertAlmostEqual(left+right,1.6)
        edit=self.settled(self.start([
            instruction("patch","edit_world",{"upsert":{"visualizations":[{"id":"exchange",
                "parameters":{"transfer":.27}}]}}),
            instruction("run","show_view",{"id":"exchange"})
        ]))
        self.assertEqual(edit["status"],"ready",edit)
        second=self.call("agent/apply",{"id":edit["id"]})["display"]
        self.assertLess(second["rows"][-1][0],first["rows"][-1][0])
        self.assertAlmostEqual(second["rows"][-1][0],.8-.6*exp(-2*.27*3),places=6)

    def test_recover_unnamed_world_and_review_from_new_server(self):
        initial=self.world()
        draft=self.settled(self.start([instruction("body","bodies",{"items":[body("preserved",2)]})]))
        self.assertEqual(draft["status"],"ready")
        server,_,_=create_server("127.0.0.1",0,self.directory,personal=True)
        worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
        self.addCleanup(worker.join);self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        self.base=f"http://127.0.0.1:{server.server_port}"
        self.assertNotEqual(self.world()["id"],initial["id"])
        self.assertIn(initial["id"],[item["id"] for item in self.call("worlds")["recovery"]])
        self.call("worlds/load",{"recoveryId":initial["id"]})
        self.assertEqual(self.world(),initial)
        self.assertEqual(self.call("agent/current")["task"]["id"],draft["id"])
        self.call("agent/apply",{"id":draft["id"]})
        self.assertIn("preserved",[item["id"] for item in self.world()["entities"]])

    def test_cancellation_discards_inflight_stage_and_world_edits_make_draft_stale(self):
        self.block=True
        self.decisions=[{"operation":"bodies","args":{"items":[body("inflight",1)]}}]
        task=self.call("agent/start",{"objective":"Create a rigid body.","provider":"ollama","connection":{}},202)["task"]
        try:
            self.assertTrue(self.entered.wait(3))
            self.assertTrue(self.call("agent/cancel",{"id":task["id"]})["cancelRequested"])
        finally:
            self.release.set()
        cancelled=self.settled(task)
        self.assertEqual(cancelled["status"],"cancelled")
        self.assertEqual(cancelled["successfulOperations"],0)
        original=self.world()["id"]
        complete=self.settled(self.start([instruction("body","bodies",{"items":[body("newPart",2)]})]))
        current=self.call("plan",{"edit":{"name":"Newer user edit"}})["plan"]
        self.call("execute",current)
        self.assertEqual(self.call("agent/apply",{"id":complete["id"]},409)["diagnostic"]["category"],"stale")
        self.assertEqual(self.world()["id"],original)
        self.assertEqual(self.world()["name"],"Newer user edit")

    def test_environmental_bindings_recalculate_for_changed_world(self):
        task=self.settled(self.start([
            instruction("define","define_experiment",{"id":"vented","model":"idealGas",
                "params":{"ambientPressure":True,"ambientTemperature":True,"moles":.45}}),
            instruction("previous","run_experiment",{"experimentId":"vented"}),
            instruction("pressure","edit_world",{"environment":{"pressurePa":50000,"temperatureK":310}}),
            instruction("updated","run_experiment",{"experimentId":"vented"}),
        ]))
        self.assertEqual(task["status"],"ready",task)
        volume=self.call("agent/apply",{"id":task["id"]})["display"]["volumeM3"]
        self.assertAlmostEqual(volume,.45*8.314462618*310/50000)

    def test_program_investigates_existing_sensor_measurements_on_one_draft(self):
        rows=[[i/16,1.19+2.32*i/16] for i in range(18)]
        raw=("time_s,V\n"+"\n".join(f"{time},{voltage}" for time,voltage in rows)).encode()
        upload=Request(self.base+"/api/evidence/attach",data=raw,
                       headers={"X-File-Name":"bench.csv","Content-Type":"text/csv"})
        with urlopen(upload,timeout=8) as response:
            self.assertEqual(response.status,201)
            source=json.load(response)["evidence"]
        self.assertEqual(source["sourceDigest"],hashlib.sha256(raw).hexdigest())
        with urlopen(self.base+"/api/evidence/original?id="+source["id"],timeout=8) as response:
            self.assertEqual(response.read(),raw)
        study=next(item for item in self.world()["investigations"] if item["id"]==source["studyId"])
        task=self.settled(self.start([
            instruction("case","start_investigation",{"studyId":study["id"],"name":"Sensor offset and gain",
                "expression":"offset+gain*x","nominal":{"offset":.8,"gain":2},"tolerance":1e-6}),
            instruction("fit","advance_research",{"workflowId":{"$ref":"case.workflowId"},"expectedStep":"fit"}),
            instruction("validation","advance_research",{"workflowId":{"$ref":"fit.workflowId"},"expectedStep":"validate"}),
        ]))
        self.assertEqual(task["status"],"ready",task)
        self.assertEqual(self.world()["researchProjects"],[])
        result=self.call("agent/apply",{"id":task["id"]})["display"]["research"]
        self.assertLess(result["holdoutRMSE"],1e-8)
        self.assertEqual(result["unit"],"V")
        project=self.world()["researchProjects"][0]
        self.assertEqual(project["inputs"]["inputSha256"],study["inputSha256"])
        self.assertEqual(study["inputs"]["sourceDigest"],source["sourceDigest"])
        self.assertAlmostEqual(project["steps"][0]["result"]["fit"]["parameters"]["gain"],2.32)

    def test_program_digitizes_registered_scans_into_an_evidence_linked_proxy(self):
        points=[list(point) for point in product([0,.64],[0,.28],[0,.42])]
        frame={"id":"camera","kind":"camera","unit":"m","calibrated":True,
               "rotation":[[1,0,0],[0,1,0],[0,0,1]],"origin":[3,1,2]}
        plan=self.call("plan",{"edit":{"registerPointClouds":[
            {"id":"near","frame":frame,"points":points},
            {"id":"far","frame":{**frame,"origin":[3.001,1,2]},"points":points},
        ]}})["plan"]
        self.call("execute",plan)
        task=self.settled(self.start([
            instruction("project","start_digitization",{"name":"Recovered enclosure","entityIds":["near","far"],
                "voxelM":{"value":4,"unit":"mm"},"overlapDistanceM":.01}),
            instruction("fusion","advance_research",{"workflowId":{"$ref":"project.workflowId"},"expectedStep":"fuse"}),
            instruction("bounds","advance_research",{"workflowId":{"$ref":"fusion.workflowId"},"expectedStep":"digitize"}),
            instruction("proxy","place_digitized_equipment",{"workflowId":{"$ref":"bounds.workflowId"}}),
        ]))
        self.assertEqual(task["status"],"ready",task)
        self.assertFalse(any(item["name"]=="Recovered enclosure" for item in self.world()["entities"]))
        self.call("agent/apply",{"id":task["id"]})
        proxy=next(item for item in self.world()["entities"] if item["name"]=="Recovered enclosure")
        self.assertEqual(len(proxy["provenance"]["derivedFrom"]),2)
        self.assertIsNone(proxy["dynamics"]["mass"]["value"])
        for estimate,expected in zip(proxy["geometry"]["size"],(.64,.28,.42)):
            self.assertAlmostEqual(estimate,expected,places=2)

    def test_attached_calibrated_stereo_keeps_original_sources_and_places_metric_points(self):
        width,height,shift=81,49,7
        left=np.random.default_rng(195).integers(0,256,size=(height,width),dtype=np.uint8)
        right=np.pad(left[:,shift:],((0,0),(0,shift)))
        pair=[]
        for name,image in (("left.png",left),("right.png",right)):
            valid,encoded=cv2.imencode(".png",image)
            self.assertTrue(valid)
            upload=Request(self.base+"/api/evidence/attach",data=encoded.tobytes(),
                           headers={"X-File-Name":name,"Content-Type":"image/png"})
            with urlopen(upload,timeout=8) as response:
                pair.append(json.load(response)["evidence"])
        options={"leftId":pair[0]["id"],"rightId":pair[1]["id"],"origin":[0,1,0],"searchPixels":12,
                 "calibration":{"schema":"rdbg.rectified-stereo.v1","rectified":True,
                     "fx":92,"fy":88,"cx":40.5,"cy":24,"baselineMeters":.14}}
        original=self.world()
        self.call("evidence/stereo",{**options,"calibration":{**options["calibration"],"rectified":False}},400)
        self.assertEqual(self.world(),original)
        answer=self.call("evidence/stereo",options,201)
        self.assertGreater(answer["result"]["valid"],60)
        result=next(item for item in self.world()["entities"] if item["id"]==answer["entityId"])
        self.assertEqual(result["geometry"]["type"],"pointCloud")
        self.assertIsNone(result["dynamics"]["mass"]["value"])
        self.assertEqual([item["sourceDigest"] for item in result["provenance"]["sourceImages"]],
                         [item["sourceDigest"] for item in pair])
        self.assertAlmostEqual(result["pose"]["position"][2],-92*.14/7)
        self.assertEqual(self.call("world/undo",{})["world"],original)

    def test_openai_native_tool_message_contract_with_fixture(self):
        with patch("reality_engine.providers._request") as request:
            request.return_value={"choices":[{"finish_reason":"tool_calls","message":{"tool_calls":[{
                "function":{"name":"inspect","arguments":"{}"}}]}}],"usage":{"prompt_tokens":12,"completion_tokens":5}}
            model=Connection("openai",{"apiKey":"fixture-only","model":"fixture-model"})
            decision,metrics=model.agent_turn("Test","Read",{"inspect":("Inspect",{"type":"object"})},
                capabilities={"tools":True},timeout=3)
            self.assertEqual(decision,{"operation":"inspect","args":{}})
            self.assertEqual(metrics["eval_count"],5)
            actual=request.call_args.kwargs["body"]
            self.assertEqual(actual["tools"][0]["function"]["name"],"inspect")
            self.assertFalse(actual["parallel_tool_calls"])

    def test_local_compatible_provider_structured_contract_and_loopback(self):
        with patch("reality_engine.providers._request") as request:
            request.side_effect=[{"data":[{"id":"scientific-local"}]},
                {"choices":[{"finish_reason":"stop","message":{"content":'{"operation":"inspect","args":{}}'}}],
                 "usage":{"prompt_tokens":14,"completion_tokens":7}}]
            connection=Connection("local-chat",{"endpoint":"http://localhost:1234/v1",
                "apiKey":"local-fixture-token","outputMode":"structured"})
            capabilities=connection.agent_capabilities()
            result,metrics=connection.agent_turn("Test","Inspect",
                {"inspect":("Inspect the world",{"type":"object","properties":{}})},capabilities=capabilities,timeout=3)
            self.assertEqual(result,{"operation":"inspect","args":{}})
            self.assertEqual(metrics["eval_count"],7)
            self.assertEqual(request.call_args.args,("http://127.0.0.1:1234","/v1/chat/completions"))
            body=request.call_args.kwargs["body"]
            self.assertIn("max_tokens",body)
            self.assertEqual(body["response_format"]["type"],"json_schema")
            self.assertEqual(request.call_args.kwargs["headers"]["Authorization"],"Bearer local-fixture-token")
        for url in ("https://127.0.0.1:1234","http://example.org:1234","http://127.0.0.1:1234/v2"):
            with self.assertRaisesRegex(ValueError,"local HTTP"):
                Connection("local-chat",{"endpoint":url})

    def test_clarification_reconsiders_a_verified_comparison(self):
        rows=[{"id":"a","predicted":{"value":3.18,"unit":"V","standard":.02},
               "measured":{"value":3.33,"unit":"V","standard":.03}}]
        self.decisions=[{"operation":"compare_predictions","args":{"items":rows}},
                        {"operation":"clarify","args":{"question":"Can you provide the measured voltage?"}},
                        {"operation":"finish","args":{"summary":"Completed the verified comparison."}}]
        task=self.settled(self.call("agent/start",{"objective":"Compare predicted and measured voltage with uncertainty",
                                  "provider":"ollama","connection":{}},202)["task"])
        self.assertEqual(task["status"],"ready",task)
        self.assertEqual(task["attempts"],3)
        self.assertIn("review",{event["kind"] for event in task["events"]})
        self.assertEqual(self.tool_prompts[-1]["last"]["result"]["items"][0]["id"],"a")

    def test_staged_planner_checkpoints_before_resuming_next_operation(self):
        stages=[{"operation":"bodies","goal":"Create the fixed rigid body"},
                {"operation":"translate","goal":"Translate it along x"}]
        self.decisions=[{"operation":"decompose","args":{"stages":stages}},
                        {"operation":"bodies","args":{"items":[body("fixture",1)]}},
                        {"operation":"translate","args":{"id":"fixture","delta":[.25,0,0]}}]
        options={"provider":"ollama","connection":{}}
        begin=self.call("agent/start",{**options,"objective":"Create a rigid body then translate it in metres",
                                      "planningMode":"staged","maxCalls":2},202)["task"]
        paused=self.settled(begin)
        self.assertEqual(paused["status"],"paused",paused)
        self.assertEqual(paused["successfulOperations"],1)
        resume=self.call("agent/resume",{**options,"id":begin["id"]},202)["task"]
        ready=self.settled(resume)
        self.assertEqual(ready["status"],"ready",ready)
        self.assertEqual(ready["attempts"],3)
        self.call("agent/apply",{"id":ready["id"]})
        self.assertEqual(self.world()["entities"][0]["pose"]["position"],[1.25,.2,0])

    def test_attach_requested_evidence_and_resume_without_losing_it(self):
        self.decisions=[{"operation":"clarify","args":{"question":"Attach your observations."}},
                        {"operation":"bodies","args":{"items":[body("fixture",1)]}},
                        {"operation":"finish","args":{"summary":"Prepared the fixture with the observations attached."}}]
        options={"provider":"ollama","connection":{}}
        task=self.settled(self.call("agent/start",{**options,"objective":"Create a fixture body with sensor evidence."},202)["task"])
        self.assertEqual(task["status"],"needs_input",task)
        upload=Request(self.base+"/api/evidence/attach",data=b"time_s,V\n0,1.1\n1,1.2\n2,1.3\n",
                       headers={"X-File-Name":"follow-up.csv","Content-Type":"text/csv"})
        with urlopen(upload,timeout=8) as response:
            source=json.load(response)["evidence"]
        ready=self.settled(self.call("agent/resume",{**options,"id":task["id"],"guidance":"I attached the observations."},202)["task"])
        self.assertEqual(ready["status"],"ready",ready)
        self.call("agent/apply",{"id":task["id"]})
        world=self.world()
        self.assertTrue(any(entity["id"]=="fixture" for entity in world["entities"]))
        self.assertIn(source["id"],[item["id"] for item in world["evidence"]])
        self.assertTrue(self.call("science/journal")["valid"])

    def test_model_fallback_and_duplicate_calculation_preserve_the_computed_result(self):
        self.allow_fallback=True
        calculate={"operation":"sim_fluidStatics","args":{"depthM":.8,"fluidDensityKgM3":1040,
            "gravity":8.2,"surfacePressurePa":91500}}
        self.decisions=[calculate,calculate,{"operation":"finish","args":{"summary":"An unsupported claimed result of one pascal"}}]
        call=self.call("agent/start",{"objective":"Calculate absolute pressure below a stationary fluid surface.",
            "provider":"ollama","connection":{}},202)["task"]
        task=self.settled(call)
        self.assertEqual(task["status"],"ready",task)
        self.assertEqual(self.tool_modes,[True,False,False,False])
        self.assertEqual(task["successfulOperations"],1)
        self.assertEqual(task["metrics"]["repairs"],1)
        self.assertEqual(task["metrics"]["reusedOperations"],1)
        self.assertAlmostEqual(task["resultPreview"]["absolutePressurePa"],98322.4)
        self.assertNotIn("one pascal",task["summary"])

    def test_circuit_heating_matches_loaded_network_and_independent_thermal_balance(self):
        body_spec={"id":"heater","geometry":{"type":"box","size":[.1,.02,.08]},
                   "material":{"preset":"steel"},"dynamics":{"mass":.20},"pose":{"position":[0,.05,0]}}
        network=[{"id":"supply","type":"V","n1":"p","n2":"0","value":12},
                 {"id":"feed","type":"R","n1":"p","n2":"load","value":6},
                 {"id":"other","type":"R","n1":"load","n2":"0","value":12},
                 {"id":"coil","type":"R","n1":"load","n2":"0","value":8,"entityId":"heater"}]
        task=self.settled(self.start([
            instruction("build","edit_world",{"upsert":{"entities":[body_spec],
                "circuits":[{"id":"supplyNetwork","components":network}]}}),
            instruction("bound","bind_circuit_heating",{"id":"heat","name":"Loaded resistor",
                "circuitId":"supplyNetwork","resistorId":"coil","referenceTempK":293.15,"initialTempK":293.15,
                "maxTemperatureK":400,"temperatureCoefficient":0,"heatLossWPerK":.30,"durationSeconds":60}),
            instruction("run","run_experiment",{"experimentId":"heat"}),
        ]))
        self.assertEqual(task["status"],"ready",task)
        result=self.call("agent/apply",{"id":task["id"]})["display"]
        self.assertAlmostEqual(result["openCircuitVoltageV"],8)
        self.assertAlmostEqual(result["sourceResistanceOhm"],4)
        self.assertAlmostEqual(result["finalCurrentA"],2/3)
        mount=next(item for item in self.world()["entities"] if item["id"]=="heater")
        capacity=.20*mount["material"]["specificHeat"]["value"]
        expected=293.15+((2/3)**2*8)/.30*(1-exp(-.30*60/capacity))
        self.assertAlmostEqual(result["finalTemperatureK"],expected,places=5)

        change=self.settled(self.start([
            instruction("edit","edit_world",{"upsert":{"experiments":[{"id":"heat","params":{
                "maxTemperatureK":293.17,"temperatureCoefficient":.004}}]}}),
            instruction("run","run_experiment",{"experimentId":"heat"}),
        ]))
        self.assertEqual(change["status"],"ready",change)
        bounded=self.call("agent/apply",{"id":change["id"]})["display"]
        self.assertTrue(bounded["calibrationLimitReached"])
        self.assertAlmostEqual(bounded["finalTemperatureK"],293.17)
        self.assertLess(bounded["rows"][-1][0],60)
        self.assertLess(bounded["finalCurrentA"],2/3)
