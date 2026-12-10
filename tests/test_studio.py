import json
import math
import unittest
from urllib.request import Request, urlopen
from unittest.mock import patch
from uuid import uuid4

import cv2
import numpy as np
from scipy.constants import electron_mass, elementary_charge, hbar
from scipy.integrate import trapezoid

from tests import test_studies
from reality_engine.providers import Connection


class TestPersonalWorld(unittest.TestCase):
    setUp = test_studies.TestStudies.setUp
    call = test_studies.TestStudies.call

    def review(self, objective, *actions):
        envelope={"schema":"rdbg.ai-command.v1","requestId":uuid4().hex,"summary":objective,"objective":objective,
                  "commands":[{"id":f"step{i}","action":action,"params":params,
                               **({"dependsOn":[f"step{i-1}"]} if i else {})} for i,(action,params) in enumerate(actions)]}
        plan=self.call("/api/plan",{"envelope":envelope,"publish":True})["plan"]
        self.assertEqual(self.call("/api/review/pending")["plan"],plan)
        results=self.call("/api/execute",plan)["results"]
        self.assertTrue(all(item["status"]=="succeeded" for item in results),results)
        self.assertIsNone(self.call("/api/review/pending")["plan"])
        return results[-1]["result"]

    def test_opens_and_closes_authored_switch_and_verifies_power(self):
        self.call("/api/world/template",{"template":"empty_grid"})
        components=[{"id":key,"entityId":key,"type":kind,"n1":a,"n2":b,"value":value,
                     **({"closed":False} if kind=="SW" else {})} for key,kind,a,b,value in (
            ("supply","V","live","0",9.2),("switch","SW","live","load",.12),("lamp","LAMP","load","0",4.7))]
        entities=[{"id":item["id"],"name":item["id"].title(),"isStatic":True,
                   "pose":{"position":[i*.7,.3,0]},"geometry":{"type":"sphere","radius":.15}}
                  for i,item in enumerate(components)]
        change={"entities":entities,"circuits":[{"id":"lighting","components":components}],
                "experiments":[{"id":"testDC","model":"circuitDC","circuitId":"lighting"}]}
        before=self.review("Create a small battery-fed lamp circuit and leave its switch open.",
             ("world.compose",{"upsert":change}),("world.runExperiment",{"experimentId":"testDC"}))
        self.assertEqual(next(d for d in before["devices"] if d["type"]=="LAMP")["powerW"],0)
        components[1]["closed"]=True
        after=self.review("Close the switch and measure the lamp power.",
             ("world.compose",{"upsert":{"circuits":[{"id":"lighting","components":components}]}}),
             ("world.runExperiment",{"experimentId":"testDC"}))
        self.assertAlmostEqual(next(d for d in after["devices"] if d["type"]=="LAMP")["powerW"],(9.2/4.82)**2*4.7)
        self.assertLess(after["kclMaxResidualAmps"],1e-10)
        self.assertEqual(len(self.call("/api/world")["world"]["activity"]),2)

    def test_quantum_probability_energy_and_parameter_change(self):
        self.call("/api/world/template",{"template":"empty_grid"})
        spec={"id":"confined","name":"Confined electron","model":"infiniteWell","widthNm":1.4,"massElectron":1,"state":3}
        result=self.review("Show the third energy state and its position distribution in a 1.4 nm infinite well.",
             ("world.compose",{"upsert":{"visualizations":[spec]}}),("math.visualize",{"id":"confined"}))
        rows=np.asarray(result["rows"])
        self.assertEqual([rows[0,1],rows[-1,1]],[0,0])
        self.assertAlmostEqual(trapezoid(rows[:,2],rows[:,0]),1,places=9)
        energy=9*math.pi**2*hbar*hbar/(2*electron_mass*(1.4e-9)**2*elementary_charge)
        self.assertAlmostEqual(result["levelsEV"][2],energy)
        expanded=self.review("Double the well width while retaining the same state.",
             ("world.compose",{"upsert":{"visualizations":[{"id":"confined","widthNm":2.8}]}}),("math.visualize",{"id":"confined"}))
        self.assertAlmostEqual(expanded["levelsEV"][2],energy/4)

    def test_parameterized_surface_is_a_saved_mathematical_object(self):
        self.call("/api/world/template",{"template":"empty_grid"})
        spec={"id":"saddle","name":"Weighted saddle","model":"surface","expression":"gain*x*y",
              "domain":[-2,2],"secondDomain":[-3,3],"parameters":{"gain":.7}}
        result=self.review("Draw a mixed-product surface over a rectangular domain.",
             ("world.compose",{"upsert":{"visualizations":[spec]}}),("math.visualize",{"id":"saddle"}))
        self.assertEqual(len(result["points"]),49*49)
        self.assertAlmostEqual(result["points"][0][2],4.2)
        new=self.review("Reverse its curvature and recompute.",
             ("world.compose",{"upsert":{"visualizations":[{"id":"saddle","parameters":{"gain":-.2}}]}}),("math.visualize",{"id":"saddle"}))
        self.assertAlmostEqual(new["points"][0][2],-1.2)
        saved=self.call("/api/worlds/save",{"filename":"curvature"})["filename"]
        self.call("/api/world/template",{"template":"empty_grid"})
        restored=self.call("/api/worlds/load",{"filename":saved})["world"]
        self.assertEqual(restored["visualizations"][0]["parameters"],{"gain":-.2})

    def test_attached_observation_generates_editable_proxy_with_independent_measurement(self):
        self.call("/api/world/template",{"template":"empty_grid"})
        pixels=np.full((140,230,3),34,np.uint8)
        cv2.rectangle(pixels,(40,48),(130,102),(206,202,195),-1)
        _, encoded=cv2.imencode(".png",pixels)
        req=Request(self.base+"/api/evidence/attach",data=bytes(encoded),headers={"X-File-Name":"controlled-rig.png"})
        with urlopen(req,timeout=5) as result:
            media=json.load(result)["evidence"]
        with urlopen(self.base+"/api/evidence/original?id="+media["id"],timeout=5) as result:
            self.assertEqual(result.read(),bytes(encoded))
        self.review("Mark a possible support in the controlled image, then place a box using the supplied caliper measurements.",
             ("reconstruct.annotate",{"evidenceId":media["id"],"frame":0,"components":[
                 {"id":"support","name":"Fixture support","bbox":[.17,.34,.4,.4],"shape":"box"}]}),
             ("reconstruct.measuredProxy",{"evidenceId":media["id"],"componentId":"support","id":"proxy",
                  "position":[0,.3,0],"size":[30,18,42],"unit":"cm","measurement":"Independent caliper reference"}))
        world=self.call("/api/world")["world"]
        proxy=next(e for e in world["entities"] if e["id"]=="proxy")
        self.assertEqual(proxy["geometry"]["size"],[.3,.18,.42])
        self.assertIsNone(proxy["dynamics"]["mass"]["value"])
        self.assertEqual(proxy["provenance"]["sourceDigest"],media["sourceDigest"])
        self.assertEqual(world["evidence"][-1]["annotations"]["components"][0]["properties"]["mass"]["status"],"unknown")
        self.review("Move the measured proxy beside the area of interest.",
            ("world.construct",{"steps":[{"tool":"translate","args":{"id":"proxy","delta":[.2,0,0]}}]}))
        replay=self.call("/api/world")["world"]
        self.assertEqual(next(e for e in replay["entities"] if e["id"]=="proxy")["pose"]["position"],[.2,.3,0])
        graph=self.review("Estimate buoyancy if the measured proxy is treated as a closed, fully submerged box.",
             ("science.runGraph",{"schema":"rdbg.science-graph.v1","objective":"Buoyancy for an ideal closed box","nodes":[
                 {"id":"proxy","tool":"world.readEntity","args":{"entityId":"proxy"}},
                 {"id":"load","tool":"sim.fluidStatics","args":{"depthM":.8,"fluidDensityKgM3":998,
                    "submergedVolumeM3":{"$ref":"proxy.geometryVolumeM3"}}}]}))
        load=next(item for item in graph["result"]["nodes"] if item["id"]=="load")
        self.assertAlmostEqual(load["result"]["buoyantForceN"],998*9.80665*.3*.18*.42)

    def test_pending_review_survives_named_reopen_and_can_be_dismissed(self):
        original=self.call("/api/world")["world"]
        envelope={"schema":"rdbg.ai-command.v1","requestId":"unapplied","summary":"Lower gravity","commands":[
            {"id":"one","action":"world.construct","params":{"steps":[{"tool":"setGravity","args":{"gravity":[0,-2,0]}}]}}]}
        review=self.call("/api/plan",{"envelope":envelope,"publish":True})["plan"]
        filename=self.call("/api/worlds/save",{"filename":"pending"})["filename"]
        self.call("/api/world/template",{"template":"empty_grid"})
        self.assertIsNone(self.call("/api/review/pending")["plan"])
        self.call("/api/worlds/load",{"filename":filename})
        self.assertEqual(self.call("/api/review/pending")["plan"],review)
        self.call("/api/review/dismiss",{"requestId":"unapplied"})
        self.assertIsNone(self.call("/api/review/pending")["plan"])
        self.assertEqual(self.call("/api/world")["world"],original)

    @patch("reality_engine.providers._request")
    def test_selected_images_are_formatted_for_each_provider_without_live_inference(self, send):
        send.return_value={"message":{"content":"{}"}}
        local=Connection("ollama",{"model":"vision-test","endpoint":"http://127.0.0.1:11434"})
        local.generate("Observe","Read the selected evidence",{},max_tokens=10,timeout=2,
                       installed_verified=True,image_frames=["test-bytes"])
        self.assertEqual(send.call_args.kwargs["body"]["messages"][1]["images"],["test-bytes"])
        send.return_value={"choices":[{"message":{"content":"{}"}}]}
        hosted=Connection("openai",{"model":"vision-test","apiKey":"test-authentication-placeholder"})
        hosted.plan("Observe","Read the selected evidence",{},image_frames=["test-bytes"])
        self.assertEqual(send.call_args.kwargs["body"]["messages"][1]["content"][1]["image_url"]["url"],
                         "data:image/jpeg;base64,test-bytes")
