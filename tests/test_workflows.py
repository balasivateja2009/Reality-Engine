import itertools
import json
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from tests import test_studies


class TestResearchWorkflows(unittest.TestCase):
    setUp = test_studies.TestStudies.setUp
    call = test_studies.TestStudies.call
    study = test_studies.TestStudies.study

    def advance(self, key, step):
        return self.call("/api/workflows/advance", {"workflowId": key, "expectedStep": step})["project"]

    def assert_rejected(self, path, body, message):
        with self.assertRaises(HTTPError) as caught:
            urlopen(Request(self.base+path, data=json.dumps(body).encode(),
                            headers={"Content-Type": "application/json"}), timeout=10)
        self.assertEqual(caught.exception.code, 400)
        self.assertIn(message, json.load(caught.exception)["error"])

    def apply(self, action, params):
        plan = {"schema": "rdbg.ai-command.v1", "requestId": "workflow_test", "summary": "Research workflow test",
                "commands": [{"id": "step", "action": action, "params": params}]}
        reviewed = self.engine.validate_planner_output(plan, user_supplied=action=="world.compose")
        outcome = self.call("/api/execute", reviewed)["results"][0]
        self.assertEqual(outcome["status"], "succeeded", outcome)
        return reviewed

    def test_model_fit_survives_reopen_and_validates_via_reviewed_tool(self):
        sensor = self.study("sensor", unit="N", rows=[[i/20, 1.7*i/20+.12] for i in range(18)])["study"]
        project = self.call("/api/workflows/create", {"protocol":"modelInvestigation", "name":"Load response",
            "studyId":sensor["id"], "expression":"gain*x+offset", "nominal":{"gain":1,"offset":0},
            "tolerance":1e-5})["project"]
        key = project["id"]
        self.assertNotIn("pairs", project["inputs"])
        self.assertEqual(project["inputs"]["inputSha256"], sensor["inputSha256"])
        first = self.advance(key, "fit")
        self.assertAlmostEqual(first["steps"][0]["result"]["fit"]["parameters"]["gain"], 1.7)
        self.assert_rejected("/api/workflows/advance", {"workflowId":key, "expectedStep":"fit"}, "step changed")
        saved = self.call("/api/worlds/save", {"filename":"model_session"})["filename"]
        self.call("/api/world/template", {"template":"empty_grid"})
        self.assertEqual(self.call("/api/workflows")["projects"], [])
        self.call("/api/worlds/load", {"filename":saved})
        self.assertEqual(self.call("/api/workflows")["projects"][0]["nextStep"], "validate")
        plan = self.apply("workflow.advance", {"workflowId":key, "expectedStep":"validate"})
        report = self.call("/api/workflows")["projects"][0]["steps"][-1]["result"]
        self.assertEqual(report["decision"], "meets holdout tolerance")
        self.assertEqual(report["unit"], "N")
        self.assertLess(report["holdoutRMSE"], report["tolerance"])
        self.assertTrue(report["recommendedMeasurement"])
        self.assert_rejected("/api/execute", plan, "world changed")

    def test_fuses_metric_scans_and_places_only_the_reviewed_proxy(self):
        points = [list(point) for point in itertools.product([0,.5],[0,.4],[0,.2])]
        camera = {"id":"scan_frame", "kind":"camera", "unit":"m", "calibrated":True,
                  "rotation":[[1,0,0],[0,1,0],[0,0,1]], "origin":[3,2,1]}
        self.apply("world.compose", {"registerPointClouds":[
            {"id":"scan_a", "frame":camera, "points":points},
            {"id":"scan_b", "frame":{**camera,"origin":[3.001,2.001,1.001]}, "points":points},
            {"id":"remote_scan", "frame":{**camera,"origin":[6,3,1]}, "points":points},
        ]})
        options = {"protocol":"equipment", "voxelM":.004, "overlapDistanceM":.01}
        bad = self.call("/api/workflows/create", {**options, "name":"Disconnected scans",
            "entityIds":["scan_a","remote_scan"]})["project"]
        self.assert_rejected("/api/workflows/advance", {"workflowId":bad["id"], "expectedStep":"fuse"}, "overlap")
        self.assertEqual(self.call("/api/workflows")["projects"][0]["steps"], [])
        good = self.call("/api/workflows/create", {**options, "name":"Digitized rig",
            "entityIds":["scan_a","scan_b"]})["project"]
        key = good["id"]
        prior = self.advance(key, "fuse")
        self.assertEqual(prior["steps"][0]["result"]["pairwise"][0]["mutualOverlapFraction"], 1)
        ready = self.advance(key, "digitize")
        self.assertEqual(ready["status"], "ready")
        for found, expected in zip(ready["steps"][-1]["result"]["sizeM"], [.5,.4,.2]):
            self.assertLess(abs(found-expected), .004)
        plan = self.call("/api/workflows/assembly", {"workflowId":key})["plan"]
        self.assertFalse(any(e["name"]=="Digitized rig" for e in self.call("/api/world")["world"]["entities"]))
        self.assertEqual(self.call("/api/execute", plan)["results"][0]["status"], "succeeded")
        proxy = next(x for x in self.call("/api/world")["world"]["entities"] if x["name"]=="Digitized rig")
        self.assertIsNone(proxy["dynamics"]["mass"]["value"])
        self.assertEqual(proxy["geometry"]["type"], "box")
        self.assertEqual(len(proxy["provenance"]["derivedFrom"]), 2)
        self.assert_rejected("/api/workflows/assembly", {"workflowId":key}, "already present")
