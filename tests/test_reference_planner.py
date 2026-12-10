"""Reference-authored plans submitted through the public AI review and execution APIs."""
import json
import math
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from tests import test_studies


class TestReferencePlanner(unittest.TestCase):
    setUp = test_studies.TestStudies.setUp
    call = test_studies.TestStudies.call

    def preview(self, objective, *actions):
        commands = [{"id":f"stage_{i}","action":action,"params":params,
                     **({"dependsOn":[f"stage_{i-1}"]} if i else {})}
                    for i,(action,params) in enumerate(actions)]
        return self.call("/api/plan", {"envelope":{"schema":"rdbg.ai-command.v1","requestId":"reference",
                                                  "summary":objective,"commands":commands}})["plan"]

    def execute(self, objective, *actions):
        results = self.call("/api/execute", self.preview(objective,*actions))["results"]
        self.assertTrue(all(item["status"]=="succeeded" for item in results), results)
        return [item["result"] for item in results]

    def world(self):
        return self.call("/api/world")["world"]

    def test_construct_tubular_load_and_measure_response_after_atomic_rotation(self):
        self.call("/api/world/template", {"template":"empty_grid"})
        self.execute("Suspend a hollow aluminum sleeve from a fixed arm.",
            ("world.construct",{"steps":[
                {"tool":"bodies","args":{"items":[
                    {"id":"fixture","shape":"box","parent":"","dimensions":[.3,.14,.3],"position":[0,3,0],
                     "mass":0,"anchored":True,"material":"steel"},
                    {"id":"sleeve","shape":"tube","parent":"fixture","dimensions":[.07,.05,.16],"position":[.6,2.4,0],
                     "mass":0,"anchored":False,"material":"aluminum"}]}},
                {"tool":"springs","args":{"items":[{"id":"restoring","a":"fixture","b":"sleeve",
                    "stiffness":80,"restLength":.7,"damping":0}]}},
                {"tool":"mechanics","args":{"id":"sleeveMotion","duration":.3,"step":.001}},
                {"tool":"attachProbe","args":{"id":"loadProbe","type":"force_sensor","target":"sleeve",
                                             "resolution":.0001,"uncertainty":0}},
            ]}))
        _, first = self.execute("Measure the restoring force history.",
            ("world.runExperiment",{"experimentId":"sleeveMotion"}),("instruments.sample",{"instrumentId":"loadProbe"}))
        mass = next(item for item in self.world()["entities"] if item["id"]=="sleeve")["dynamics"]["mass"]["value"]
        self.assertAlmostEqual(mass,2700*math.pi*(.07**2-.05**2)*.16)
        quarter = math.sqrt(.5)
        self.execute("Rotate the support assembly a quarter turn about vertical and move it.",
            ("world.compose",{"setAssemblyPoses":[{"id":"fixture","position":[1,3,1],"orientation":[quarter,0,quarter,0]}]}))
        sleeve = next(item for item in self.world()["entities"] if item["id"]=="sleeve")
        for value, expected in zip(sleeve["pose"]["position"],[1,2.4,.4]):
            self.assertAlmostEqual(value,expected)
        _, moved = self.execute("Recheck force magnitude after the rigid relocation.",
            ("world.runExperiment",{"experimentId":"sleeveMotion"}),("instruments.sample",{"instrumentId":"loadProbe"}))
        self.assertEqual([row[-1] for row in first["samples"]], [row[-1] for row in moved["samples"]])
        self.call("/api/execute", {"schema":"rdbg.ai-command.v1","requestId":"direct_edit","summary":"Change gravity",
            "commands":[{"id":"edit","action":"world.setEnvironment","params":{"gravity":[0,-3.71,0]}}]})
        reading = self.call("/api/execute",self.preview("Read latest probe",("instruments.sample",{"instrumentId":"loadProbe"})))["results"][0]
        self.assertEqual(reading["status"],"failed")
        self.assertIn("current world state",reading["error"])

    def test_move_lens_changes_ray_trace_and_rejects_unsupported_alignment(self):
        self.call("/api/world/template", {"template":"empty_grid"})
        records = [{"id":key,"type":kind,"x":x,"height":.065,"angle":0,"focal":.55,"aperture":.24}
                   for key,kind,x in (("emitter","source",-.9),("relay","thin_lens",.07),("target","screen",1.8))]
        _, trace = self.execute("Measure an off-axis ray through a relay onto a fixed screen.",
            ("world.construct",{"steps":[{"tool":"optics","args":{"experimentId":"relayTrace","items":records}}]}),
            ("world.runExperiment",{"experimentId":"relayTrace"}))
        self.assertAlmostEqual(trace["screenHits"][0]["hitY"], .065-(1.8-.07)*.065/.55)
        _, moved = self.execute("Slide the relay by 21 cm and repeat the trace.",
            ("world.construct",{"steps":[{"tool":"translate","args":{"id":"relay","delta":[.21,0,0]}}]}),
            ("world.runExperiment",{"experimentId":"relayTrace"}))
        self.assertAlmostEqual(moved["screenHits"][0]["hitY"], .065-(1.8-.28)*.065/.55)
        before = self.world()
        envelope = {"schema":"rdbg.ai-command.v1","requestId":"unsupported","summary":"Off-axis lens",
                    "commands":[{"id":"shift","action":"world.construct","params":{"steps":[{"tool":"translate",
                        "args":{"id":"relay","delta":[0,.1,0]}}]}}]}
        request = Request(self.base+"/api/plan",data=json.dumps({"envelope":envelope}).encode(),
                          headers={"Content-Type":"application/json"})
        with self.assertRaises(HTTPError) as error:
            urlopen(request,timeout=5)
        self.assertIn("aligned on the X rail",json.load(error.exception)["error"])
        self.assertEqual(self.world(),before)

    def test_unseen_resistor_ladder_rewiring(self):
        resistors = [{"id":key,"type":kind,"n1":a,"n2":b,"value":value} for key,kind,a,b,value in (
            ("supply","V","in","0",7.3),("upper","R","in","mid",120),("lower","R","mid","0",270),
            ("sense","R","mid","tap",390),("return","R","tap","0",510))]
        def run(parts):
            return self.execute("Build or rewire a loaded resistor ladder and solve node voltages.",
                ("world.construct",{"steps":[{"tool":"dcCircuit","args":{
                    "id":"sensorLadder","experimentId":"ladderDC","parts":parts}},
                    {"tool":"voltmeter","args":{"id":"differential","circuit":"sensorLadder","positive":"tap",
                                               "negative":"mid","resolution":1e-9}}]}),
                ("world.runExperiment",{"experimentId":"ladderDC"}),
                ("instruments.sample",{"instrumentId":"differential"}))[1:]
        initial, measurement = run(resistors)
        load = 1/(1/270+1/900)
        self.assertAlmostEqual(initial["nodeVoltages"]["tap"], 7.3*load/(120+load)*510/900)
        self.assertAlmostEqual(measurement["value"],initial["nodeVoltages"]["tap"]-initial["nodeVoltages"]["mid"])
        changed, reading = run([{**item,"n1":"in"} if item["id"]=="sense" else item for item in resistors])
        self.assertAlmostEqual(changed["nodeVoltages"]["tap"], 7.3*510/900)
        self.assertAlmostEqual(reading["value"],changed["nodeVoltages"]["tap"]-changed["nodeVoltages"]["mid"])
        self.assertLess(changed["kclMaxResidualAmps"],1e-10)
